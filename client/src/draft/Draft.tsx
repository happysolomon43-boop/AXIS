import "./draft.css";
import "./autosave.css";
import { DeviceDraftRecovery, DeviceDraftRisk } from "./DeviceDraftRecovery";
import { createDeviceDraftEpisode } from "./deviceDraftEpisode";
import { deviceScope } from "./deviceDraftRecord";
import "./conflict.css";
import "../styles/binder-sync.css";
import "../styles/draft-snapshot.css";
import "../styles/draft-identity.css";
import "../styles/draft-pullback.css";
import type { ToolbarPullBackRequest, ToolbarHoldOutcome, ToolbarPullBackPort, ToolbarDispatch } from "../binder/BookGroup";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyEvent } from "react";
import type { Node } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { captureSnapshot, getSnapshotCapture, getEditorLineageState, getDraftSync, getWriteReceipt, isDefiniteWriteFailure, putEditorDraft, writeChapter, editorDraftBody, EDITOR_DRAFT_BODY_LIMIT, validStoredContent } from "../api/endpoints";
import { ApiError } from "../api/http";
import type { CaptureRequest, CaptureResult, ChapterSync, EditorLineageState, EditorDocument, ParagraphLineageRecord, WriteOperation, WriteRequest, WriteResult } from "../api/types";
import { syncChip } from "../binder/format";
import { copy } from "../copy";
import { Editor } from "../editor/Editor";
import type { AppliedTheme } from "../settings/deviceAppearance";
import { ReasonTooltip } from "../components/ReasonTooltip";
import { blocksFromServed, blocksFromEditorDocument, blocksToDoc, editorDocumentToDoc, docToEditorDocument, sameEditorDocument, docToBlocks, serializeBlocks, sameContentDoc, type EditorBlock } from "../editor/model";
import { createParagraphIdentity, type DraftIdentityOptions } from "../editor/paragraphIdentity";
import { sameLineage } from "../editor/paragraphLineage";
import { fireAt } from "./autosave";
import { revision as validRevision, versionId } from "../api/validation";

import type { DraftFullscreenAction } from "../shell/browserFullscreen";

type Props = {
  fullscreenAction?: DraftFullscreenAction;
  chapterId: string;
  appearanceTheme?: AppliedTheme;
  appearanceSize?: number;
  toolbarPullBackAvailable?: boolean;
  toolbarPullBackBusy?: boolean;
  toolbarPullBackAutomatic?: boolean;
  toolbarPullBackBookAvailable?: (bookId: string) => boolean;
  toolbarPullBackRestoreBusy?: boolean;
  toolbarPullBackAdmission?:ToolbarPullBackPort["availability"];
  onToolbarPullBack?: ToolbarPullBackPort["start"] | ToolbarPullBackPort["dispatch"];
  reloadToken?: number;
  restoredVersionId?: string;
  onDocumentChange?: () => void;
  syncRefreshToken?: number;
  pullBackMetadataToken?:number;
  pullBackMetadataToolbarOrigin?:boolean;
  onLockChange: (locked: boolean) => void;
  onWritten: () => void;
  onEditorReady?: (view: EditorView) => void;
  onEditorDispose?: (view: EditorView) => void;
  pageOwnsText?: () => boolean;
};
type Write = { kind: Exclude<WriteOperation, "restore">; doc: Node; lineage: ParagraphLineageRecord[]; request: WriteRequest; book: string };
type Coordinates = Pick<WriteRequest, "base_version" | "base_revision">;
type Phase = "saving" | "sending" | "checking" | "write-failed" | "check-failed" | "reloading";
type Ready = {
  state: "ready";
  blocks: EditorBlock[];
  draftIdentity: DraftIdentityOptions;
  restoredLineage: ParagraphLineageRecord[];
  lineage: ParagraphLineageRecord[];
  confirmedLineage: ParagraphLineageRecord[];
  preparedDocument: Node;
  confirmedEditorDocument: EditorDocument;
  baselineDoc: Node;
  baselineLineage: ParagraphLineageRecord[];
  headProofRevoked: boolean;
  toolbarHold: boolean;
  baselineRaw: string;
  persistedRaw: string | null;
  capturing: boolean;
  doc: Node;
  loadedVersionId: string;
  bookId: string;
  conflictBase: Coordinates | null;
  competingDraft: boolean;
  activeVersionId: string | null;
  sync: ChapterSync | undefined;
  phase: Phase | null;
  write: Write | null;
  outcome: "saved" | "sent" | null;
  headRevision: number;
  persistedDoc: Node | null;
  autosaveInFlight: boolean;
  stopped: boolean;
  reloadFailed: boolean;
  editorKey: number;
  lastChangeAt: number;
  dirtySince: number;
  lastPutStartAt: number | null;
  failedAt: number | null;
  rejectedAutosaveBody: string | null;
};
type Snapshot = { state: "loading" } | { state: "failed" } | Ready;
type CapturePhase = "idle" | "taking" | "checking" | "unknown" | "manual";
type CaptureUI = { form: boolean; name: string; phase: CapturePhase; status: string; failure: string; invalid: boolean; conflict: boolean };
type CaptureAttempt = { number: number; doc: Node; lineage: ParagraphLineageRecord[]; name?: string; body: CaptureRequest | null; end: () => void };
const initialCapture: CaptureUI = { form:false, name:"", phase:"idle", status:"", failure:"", invalid:false, conflict:false };
function captureEligible(s: Snapshot): s is Ready { return s.state === "ready" && s.phase === null && !s.stopped && !s.capturing && !s.toolbarHold; }
function detailsObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function hasDetail(error: ApiError, path: string, message?: string) {
  const errors = detailsObject(error.details)?.errors;
  return Array.isArray(errors) && errors.some(item => {
    const e = detailsObject(item); return e?.path === path && (message === undefined || e.message === message);
  });
}

function textDirty(s: Ready) { return !sameContentDoc(s.doc,s.baselineDoc); }
function dirty(s: Ready) { return !s.doc.eq(s.baselineDoc) || !sameLineage(s.lineage,s.baselineLineage); }
// D25 strengthens the toolbar-origin metadata boundary to exact pairs.
 // The existing Binder-origin D18/D19 text-clean metadata admission is retained.
function metadataDirty(s: Ready, toolbarOrigin: boolean) {
  return s.headProofRevoked || (toolbarOrigin ? dirty(s) : textDirty(s));
}
function exactAcknowledgedPair(s: Ready) { return s.persistedDoc !== null && s.doc.eq(s.persistedDoc) && sameLineage(s.lineage,s.confirmedLineage); }
function kept(s: Ready) { return !s.headProofRevoked && exactAcknowledgedPair(s); }
// A revoked proof may be repaired only by a coherent exact-pair read.
function canVerifyBase(s: Ready, toolbarOrigin: boolean) {
  // An automatic toolbar landing revokes its captured proof before notice.
  // Manual settlement after a later acknowledged PUT must not revoke that
  // newer proof, nor adopt coordinates from an unrelated episode.
  return !metadataDirty(s, toolbarOrigin) ||
    (dirty(s) && exactAcknowledgedPair(s) && (!toolbarOrigin || s.headProofRevoked));
}
function due(s: Ready) { return s.headProofRevoked || !sameEditorDocument(docToEditorDocument(s.doc), s.confirmedEditorDocument) || !sameLineage(s.lineage,s.confirmedLineage); }
function rawForDoc(s: Ready, doc: Node) {
  return s.persistedDoc && sameContentDoc(doc, s.persistedDoc) && s.persistedRaw !== null ? s.persistedRaw :
    sameContentDoc(doc, s.baselineDoc) ? s.baselineRaw : serializeBlocks(docToBlocks(doc));
}
function autosavePayload(s:Ready) {
  const doc = s.doc;
  const document = docToEditorDocument(doc);
  const lineage = s.lineage.map(r=>({...r}));
  // A structural return to the saved text after an admitted different head
  // uses the new serialization; a lineage-only difference keeps its raw companion.
  const content = !sameLineage(lineage,s.confirmedLineage) && s.persistedDoc &&
    !sameContentDoc(doc,s.persistedDoc) ? serializeBlocks(docToBlocks(doc)) : rawForDoc(s,doc);
  const body=editorDraftBody(content,s.loadedVersionId,s.headRevision,document,lineage);
  return {doc,document,lineage,content,serialized:JSON.stringify(body)};
}
function fitsLogicalDraftLimits(payload: ReturnType<typeof autosavePayload>) {
  if (!validStoredContent(payload.content) || payload.document.length < 1 ||
      payload.document.length > 1_000_000 || payload.lineage.length > 1_000_000) return false;
  let units = 0;
  for (const item of payload.document) {
    if (!validStoredContent(item.text)) return false;
    units += item.text.length;
  }
  // A UTF-16 unit count within the bound also proves the scalar count fits.
  if (units <= 1_000_000) return true;
  let scalars = 0;
  for (const item of payload.document) {
    for (const _scalar of item.text) if (++scalars > 1_000_000) return false;
  }
  return true;
}
function encodedDraftSize(payload:ReturnType<typeof autosavePayload>) {
  return new TextEncoder().encode(payload.serialized).byteLength;
}
function locked(s: Snapshot) {
  return s.state === "ready" && (s.toolbarHold || s.capturing || s.phase !== null || s.autosaveInFlight || due(s) || (dirty(s) && !kept(s)));
}
function busy(s: Ready) {
  return s.toolbarHold || s.capturing || s.phase === "saving" || s.phase === "sending" || s.phase === "checking" || s.phase === "reloading";
}
function conflictBase(error: unknown): Coordinates | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "conflict") return null;
  const details = detailsObject(error.details);
  if ((details?.reason !== "version" && details?.reason !== "revision") ||
      !versionId(details.current_version) || !validRevision(details.current_revision)) return null;
  return { base_version: details.current_version, base_revision: details.current_revision };
}
function writeBase(result: WriteResult): Coordinates {
  return { base_version: result.current.version_id, base_revision: result.current.revision };
}
function keepMineActive(s: Ready) {
  return s.stopped && (s.phase === null || s.phase === "write-failed") && !s.capturing && !s.competingDraft && dirty(s);
}
function active(s: Ready, kind: Write["kind"]) {
  return !s.stopped && !busy(s) && s.phase !== "check-failed" && (textDirty(s) || (kind === "send" && s.activeVersionId !== s.loadedVersionId));
}

function autosaveStatus(s: Ready) {
  if (s.stopped) return "stopped";
  if (s.autosaveInFlight) return "saving";
  if (due(s)) return s.failedAt === null ? "pending" : "failed";
  return textDirty(s) && kept(s) ? "saved" : "idle";
}

function fromRead(detail: EditorLineageState): Ready {
  const { draft, sync } = detail;
  if (detail.version === null) {
    // A real blank chapter has a first version. A versionless read cannot supply a guarded write base.
    throw new Error("Draft and chapter versions do not match");
  }
  const served = blocksFromServed(detail.blocks);
  if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error("Secure identity allocation unavailable");
  const restored = detail.editor_document;
  const blocks = restored ? blocksFromEditorDocument(restored) : draft === null ? served : blocksFromServed(draft.blocks);
  const immutableDoc = blocksToDoc(served);
  const restoredLineage=detail.paragraph_lineage??[];
  const allocateUuid=()=>globalThis.crypto.randomUUID();
  // Preflight allocation before publishing a ready Draft, retaining the D21 read-failure boundary.
  const preflight=createParagraphIdentity({mode:"draft",allocateUuid,restoredParagraphIds:restored?.map(item=>item.paragraph_id)??[],restoredLineage});
  const doc=preflight.initialize(restored?editorDocumentToDoc(restored):blocksToDoc(blocks));
  const confirmedEditorDocument=docToEditorDocument(doc);
  const draftIdentity:DraftIdentityOptions={mode:"draft",allocateUuid,restoredParagraphIds:confirmedEditorDocument.map(item=>item.paragraph_id)};
  const baselineDoc = draft === null || (detail.blocks.length === 0 && sameContentDoc(doc,immutableDoc)) ? doc : immutableDoc;
  return {
    state: "ready", blocks, baselineDoc, baselineLineage:[], headProofRevoked:false, toolbarHold:false, doc, draftIdentity, preparedDocument: doc, confirmedEditorDocument, loadedVersionId: detail.version.id,
    restoredLineage, lineage:restoredLineage, confirmedLineage:restoredLineage,
    bookId: detail.chapter.book_id, conflictBase: null, competingDraft: false,
    baselineRaw: detail.version.content, persistedRaw: draft?.content ?? null, capturing: false,
    activeVersionId: detail.active_version_id, sync, phase: null, write: null, outcome: null,
    headRevision: draft?.revision ?? 0, persistedDoc: draft === null ? null : doc,
    autosaveInFlight: false, stopped: false, reloadFailed: false, editorKey: 0,
    lastChangeAt: 0, dirtySince: 0,
    lastPutStartAt: null, failedAt: null, rejectedAutosaveBody:null,
  };
}

export function Draft({ chapterId, appearanceTheme, appearanceSize, reloadToken = 0, restoredVersionId, syncRefreshToken = 0, pullBackMetadataToken = syncRefreshToken, pullBackMetadataToolbarOrigin = false, onLockChange, onWritten, onEditorReady, onEditorDispose, onDocumentChange, pageOwnsText, fullscreenAction, toolbarPullBackAvailable = false, toolbarPullBackBusy = false, toolbarPullBackAutomatic = false, toolbarPullBackBookAvailable, toolbarPullBackRestoreBusy = false, toolbarPullBackAdmission, onToolbarPullBack }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ state: "loading" });
  const [identityFailed, setIdentityFailed] = useState(false);
  const current = useRef(snapshot);
  const [captureUI, setCaptureUI] = useState<CaptureUI>(initialCapture);
  const captureCurrent = useRef(captureUI);
  const captureAttempt = useRef<CaptureAttempt | null>(null);
  const captureRoot = useRef<HTMLElement | null>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const snapshotButton = useRef<HTMLButtonElement>(null);
  const snapshotSubmit = useRef<HTMLButtonElement>(null);
  const snapshotCancel = useRef<HTMLButtonElement>(null);
  const tooltipId = useId();
  const snapshotForm = useRef<HTMLFormElement>(null);
  const snapshotName = useRef<HTMLInputElement | null>(null);
  const nameAdmission = useRef<{ input: HTMLInputElement; generation: number; active: boolean;
    armed: boolean; ended: boolean; blockedKey: string | null; left: boolean } | null>(null);
  const bindSnapshotName = useCallback((input: HTMLInputElement | null) => {
    snapshotName.current = input;
    nameAdmission.current = input === null ? null : {
      input, generation: generation.current, active: false, armed: true, ended: false, blockedKey: null, left: false,
    };
  }, []);
  const snapshotCheck = useRef<HTMLButtonElement>(null);
  const snapshotReturn = useRef<HTMLButtonElement>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const writeCheckButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const pullBackButton = useRef<HTMLButtonElement | null>(null);
  const pullBackFocusLost = useRef(false);
  const hold = useRef<object | null>(null);
  const pullBackProps = useRef({toolbarPullBackAvailable,toolbarPullBackBusy,toolbarPullBackBookAvailable,toolbarPullBackRestoreBusy,toolbarPullBackAdmission,onToolbarPullBack,pageOwnsText});
  pullBackProps.current = {toolbarPullBackAvailable,toolbarPullBackBusy,toolbarPullBackBookAvailable,toolbarPullBackRestoreBusy,toolbarPullBackAdmission,onToolbarPullBack,pageOwnsText};
  const [pullBackFeedback,setPullBackFeedback]=useState<{request:ToolbarPullBackRequest;result:Exclude<ToolbarDispatch,"available">}|null>(null);
  const attachPullBack = useCallback((node: HTMLButtonElement | null) => {
    if (!node && pullBackButton.current === document.activeElement) pullBackFocusLost.current = true;
    pullBackButton.current = node;
  }, []);
  const sendButton = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const focusRequest = useRef<{ previous: Element | null; target: "input" | "snapshot" | "check" | "reload" | "save" | "send" } | null>(null);
  function changeCapture(next: CaptureUI) {
    captureCurrent.current = next;
    setCaptureUI(next);
  }
  function formFocus(target: "snapshot" | "check" | "reload") {
    const previous = document.activeElement;
    if (snapshotForm.current?.contains(previous) || previous === snapshotCheck.current || previous === snapshotReturn.current ||
      (target === "reload" && previous === snapshotButton.current)) {
      focusRequest.current = { previous, target };
    }
  }
  useLayoutEffect(() => {
    const move = focusRequest.current;
    focusRequest.current = null;
    if (!move || !mounted.current || pageOwnsText?.()) return;
    if (document.activeElement !== move.previous && document.activeElement !== document.body) return;
    const target = move.target === "input" ? snapshotName.current : move.target === "check" ? snapshotCheck.current :
      move.target === "reload" ? reloadButton.current : move.target === "save" ? saveButton.current :
      move.target === "send" ? sendButton.current : snapshotButton.current ?? reloadButton.current;
    target?.focus();
  });

  // Keep autosave's existing scheduling independent of sync-only changes.
  const ordinarySnapshot = useRef(snapshot);
  const autosaveBasis = ordinarySnapshot.current;
  const ordinary = useRef({ generation: 0, active: 0 });
  const baseGeneration = useRef(0);
  const handledBaseToken = useRef(pullBackMetadataToken);
  const latestBaseToken=useRef(pullBackMetadataToken);
  latestBaseToken.current=pullBackMetadataToken;
  const latestSyncToken = useRef(syncRefreshToken);
  const handledSyncToken = useRef(syncRefreshToken);
  const syncInFlight = useRef<{ token: number; generation: number } | null>(null);
  const [syncWake, setSyncWake] = useState(0);
  const callbacks = useRef({ onLockChange, onWritten, onEditorReady, onEditorDispose, pageOwnsText });
  callbacks.current = { onLockChange, onWritten, onEditorReady, onEditorDispose, pageOwnsText };
  const generation = useRef(0);
  const device = useRef<{ number: number; scope: NonNullable<ReturnType<typeof deviceScope>>;
    episode: ReturnType<typeof createDeviceDraftEpisode> } | null>(null);
  const [deviceTick, setDeviceTick] = useState(0);
  const deviceIme = useRef<{ view: EditorView; chapter: string; generation: number; nativeActive: boolean;
    endPending: boolean; epoch: number; frame: number | null; schedule: () => void; rebind: () => void; clean: () => void } | null>(null);
  const [admissionTick, wakeAdmission] = useState(0);
  const [compositionRefusal, setCompositionRefusal] = useState(false);
  const lastFinalRisk = useRef<{ generation: number; payload: ReturnType<typeof autosavePayload>; oversized: boolean } | null>(null);
  const deferredRejection = useRef<{ generation: number; body: string; failedAt: number } | null>(null);
  const leaveDevice = useCallback(() => {
    device.current?.episode.dispose();
    device.current = null;
  }, []);
  const admitDevice = useCallback((detail: EditorLineageState, number: number, expectedBook?: string) => {
    const scope = deviceScope(detail, chapterId, expectedBook);
    if (scope === null) return;
    const episode = createDeviceDraftEpisode(scope, () => {
      if (mounted.current && device.current?.number === number && generation.current === number) {
        setDeviceTick(value => value + 1);
      }
    });
    device.current = { number, scope, episode };
  }, [chapterId]);
  const mounted = useRef(false);
  const editor = useRef<EditorView | null>(null);
  const lineageReader=useRef<(()=>ParagraphLineageRecord[])|null>(null);
  const canWriteDraft = useCallback((ready: Ready) => {
    const live = deviceIme.current;
    const view = editor.current;
    return mounted.current && live !== null && view !== null && live.view === view &&
      !view.isDestroyed && live.chapter === chapterId && live.generation === generation.current &&
      !live.nativeActive && !live.endPending && !view.composing &&
      ready.doc.eq(view.state.doc) && !!lineageReader.current && sameLineage(ready.lineage, lineageReader.current());
  }, [chapterId]);
  const refocus = useRef(false);
  const focusOnReady = useRef(true);
  const lastReloadToken = useRef(reloadToken);
  const failedKind = useRef<Write["kind"]>("save");
  const checkingWriteAgain = useRef(false);
  const pendingAutosave = useRef<Promise<boolean> | null>(null);

  const unloadGuard = useCallback((event: BeforeUnloadEvent) => {
    if (locked(current.current)) { event.preventDefault(); event.returnValue = ""; }
  }, []);
  const update = useCallback((next: Snapshot) => {
    if (!mounted.current) return;
    const oldLock = locked(current.current);
    current.current = next;
    ordinarySnapshot.current = next;
    setSnapshot(next);
    const newLock = locked(next);
    if (oldLock !== newLock) {
      if (newLock) window.addEventListener("beforeunload",unloadGuard);
      else window.removeEventListener("beforeunload",unloadGuard);
      callbacks.current.onLockChange(newLock);
    }
  }, [unloadGuard]);

  const isCurrent = useCallback((number: number) => mounted.current && number === generation.current, []);

  const beginOrdinary = useCallback(() => {
    const activity = ordinary.current;
    activity.generation++;
    baseGeneration.current++;
    activity.active++;
    return () => {
      activity.active--;
      if (mounted.current && ordinary.current === activity) setSyncWake((n) => n + 1);
    };
  }, []);

  useLayoutEffect(() => {
    latestSyncToken.current = Math.max(latestSyncToken.current, syncRefreshToken);
  }, [syncRefreshToken]);

  const read = useCallback(async () => {
    const end = beginOrdinary();
    const number = ++generation.current;
    lastFinalRisk.current = null;
    deferredRejection.current = null;
    setCompositionRefusal(false);
    leaveDevice();
    captureCurrent.current = initialCapture;
    setCaptureUI(initialCapture);
    setIdentityFailed(false);
    update({ state: "loading" });
    try {
      const detail = await getEditorLineageState(chapterId);
      if (isCurrent(number)) {
        const next = fromRead(detail);
        admitDevice(detail, number);
        update(next);
      }
    } catch {
      if (isCurrent(number)) update({ state: "failed" });
    } finally {
      end();
    }
  }, [chapterId, isCurrent, update, beginOrdinary, admitDevice, leaveDevice]);

  useEffect(() => {
    mounted.current = true;
    void read();
    return () => {
      mounted.current = false;
      window.removeEventListener("beforeunload",unloadGuard);
      leaveDevice();
      deviceIme.current?.clean();
      deviceIme.current = null;
      lastFinalRisk.current = null;
      deferredRejection.current = null;
      nameAdmission.current = null;
      generation.current++;
      baseGeneration.current++;
      ordinary.current = { generation: 0, active: 0 };
      syncInFlight.current = null;
      pendingAutosave.current = null;
      captureAttempt.current = null;
      hold.current = null;
      captureCurrent.current = initialCapture;
      focusRequest.current = null;
      editor.current = null;
      lineageReader.current=null;
      refocus.current = false;
      focusOnReady.current = true;
    };
  }, [read,unloadGuard,leaveDevice]);

  useEffect(() => {
    const snapshot = autosaveBasis;
    if (snapshot.state !== "ready" || !due(snapshot) || snapshot.stopped || busy(snapshot) || snapshot.autosaveInFlight) {
      return;
    }

    if (!canWriteDraft(snapshot)) return;
    if (snapshot.rejectedAutosaveBody !== null && autosavePayload(snapshot).serialized === snapshot.rejectedAutosaveBody) return;
    const book = snapshot.bookId;
    const number = generation.current;
    const timer = window.setTimeout(() => {
      if (!isCurrent(number) || ordinarySnapshot.current !== snapshot || current.current.state !== "ready" ||
          !canWriteDraft(snapshot)) return;
      const payload=autosavePayload(snapshot);
      const {doc:docSent,document:documentSent,lineage:lineageSent,content,serialized}=payload;
      if (!fitsLogicalDraftLimits(payload) || encodedDraftSize(payload) > EDITOR_DRAFT_BODY_LIMIT) {
        update({...current.current,rejectedAutosaveBody:serialized,failedAt:Date.now()});
        return;
      }
      const end = beginOrdinary();
      // The previous guarded reply may have advanced the base for an
      // already-finalized edit. Keep that exact current body before dispatch.
      stageDevice(snapshot, editor.current);
      const localAck = device.current?.number === number ? device.current.episode.ticket(serialized) : null;
      let exactOwnReply = false;
      const baseVersion = snapshot.loadedVersionId;
      const baseRevision = snapshot.headRevision;
      update({ ...current.current, autosaveInFlight: true, lastPutStartAt: Date.now() });

      pendingAutosave.current = saveDraft().finally(end);
      async function saveDraft() {
        let revision: number | null = null;
        let conflict: Coordinates | null = null;
        let stale = false;
        let sizeRejected = false;
        let syncReply: ChapterSync | undefined;
        try {
          const result = await putEditorDraft(chapterId, book, content, baseVersion, baseRevision, documentSent, lineageSent);
          if (result.chapter?.id === chapterId && result.chapter.book_id === book &&
              result.base_version === baseVersion && result.revision === baseRevision + 1 && validRevision(result.revision)) {
            revision = result.revision;
            exactOwnReply = true;
            syncReply = result.sync;
          }
        } catch (error) {
          if (!isCurrent(number)) return false;
          if (error instanceof ApiError && error.status === 413) {
            sizeRejected = error.code === "payload_too_large" && error.details === null;
            // An unclassified proxy response is not a definitive refusal.
            // Only coherent exact guarded state can confirm a landed write.
            if (!sizeRejected) {
              try {
                const head = await getEditorLineageState(chapterId,book);
                const {draft}=head;
                if (head.version?.id===baseVersion && draft!==null && draft.base_version===baseVersion &&
                    draft.revision===baseRevision+1 && draft.content===content && head.editor_document!==null &&
                    sameEditorDocument(head.editor_document,documentSent) && sameLineage(head.paragraph_lineage,lineageSent)) {
                  revision=draft.revision;syncReply=head.sync;exactOwnReply=true;
                }
              } catch { /* Keep the unconfirmed pair and the ordinary failure schedule. */ }
            }
          } else if (error instanceof ApiError && error.status === 409 && error.code === "conflict") {
            stale = true;
            conflict = conflictBase(error);
            try {
              const head = await getEditorLineageState(chapterId, book);
              syncReply = head.sync;
              const { draft } = head;
              if (head.version) conflict = { base_version: head.version.id, base_revision: draft?.revision ?? 0 };
              if (draft !== null && draft.content === content && draft.base_version === baseVersion &&
                  head.editor_document !== null && sameEditorDocument(head.editor_document, documentSent) &&
                  sameLineage(head.paragraph_lineage,lineageSent)) {
                revision = draft.revision;
              }
            } catch {
              // A failed adoption read leaves the conflict unresolved.
            }
          }
        }

        const s = current.current;
        if (!isCurrent(number) || s.state !== "ready") return false;
        pendingAutosave.current = null;
        const now = Date.now();
        // Check again may have found a landed write while this request was in flight.
        if (s.loadedVersionId !== baseVersion) {
          update({ ...s, autosaveInFlight: false });
          return false;
        }
        const settled = { ...s, autosaveInFlight: false, sync: syncReply ?? s.sync };
        if (revision !== null) {
          if (exactOwnReply) localAck?.();
          const saved = { ...settled, headRevision: revision, persistedDoc: docSent, persistedRaw: content, confirmedEditorDocument: documentSent, confirmedLineage:lineageSent, headProofRevoked:false, failedAt: null, rejectedAutosaveBody:null };
          const follow = due(saved) ? { ...saved, dirtySince: now } : saved;
          update(follow);
          // Rebind pending finalized editor state to the newly verified base;
          // the older proof above remains fenced to its own sequence.
          stageDevice(follow, editor.current);
        } else if (stale) {
          update({ ...settled, stopped: true, conflictBase: conflict, persistedDoc: null, persistedRaw: null });
        } else if (sizeRejected) {
          const finalized = canWriteDraft(settled);
          deferredRejection.current = finalized ? null : { generation: number, body: serialized, failedAt: now };
          update({...settled,rejectedAutosaveBody:serialized,
            failedAt:!finalized || autosavePayload(settled).serialized===serialized ? now : null});
        } else {
          update({ ...settled, failedAt: now });
        }
        // An exact coherent read proves the same guarded write state as a valid acknowledgement.
        return revision !== null;
      }
    }, Math.max(0, fireAt(snapshot) - Date.now()));

    return () => window.clearTimeout(timer);
  }, [chapterId, isCurrent, autosaveBasis, update, beginOrdinary, canWriteDraft, admissionTick]);

  function beginBusy(s: Ready, phase: Phase, write: Write | null, restoreFocus = true) {
    if (editor.current) {
      refocus.current = restoreFocus && editor.current.hasFocus();
      editor.current.setProps({ editable: () => false });
    }
    update({ ...s, phase, write, outcome: null });
  }

  function finishBusy() {
    const view = editor.current;
    if (view) {
      view.setProps({ editable: () => true });
      if (!callbacks.current.pageOwnsText?.() && refocus.current && (document.activeElement === document.body || view.hasFocus())) view.focus();
    }
    refocus.current = false;
  }

  function settle(number: number, write: Write, result: WriteResult) {
    if (!isCurrent(number) || current.current.state !== "ready") return;
    const s = current.current;
    const outcome = write.kind === "send" ? "sent" : "saved";
    const live = result.current;
    const matches = live.version_id === result.version.id && live.revision === 0;
    const previous = document.activeElement;
    if (previous === writeCheckButton.current) {
      focusRequest.current = { previous, target: matches ? (write.kind === "send" ? "send" : "save") : "reload" };
    }
    update(matches ? {
      ...s, loadedVersionId: result.version.id, activeVersionId: live.active_version_id, sync: live.sync,
      baselineDoc: write.doc, baselineLineage:write.lineage, headProofRevoked:false, baselineRaw: write.request.content, confirmedEditorDocument: docToEditorDocument(write.doc), confirmedLineage:write.lineage, phase: null, write: null, outcome,
      headRevision: 0, persistedDoc: null, persistedRaw: null, stopped: false, conflictBase: null,
      competingDraft: false, reloadFailed: false, failedAt: null, lastPutStartAt: null, rejectedAutosaveBody:null,
    } : { ...s, phase: null, write: null, outcome, stopped: true, conflictBase: writeBase(result),
      competingDraft: false, persistedDoc: null, persistedRaw: null });
    finishBusy();
    if (isCurrent(number)) callbacks.current.onWritten();
  }

  async function check(number: number, write: Write) {
    if (!isCurrent(number) || current.current.state !== "ready") return;
    update({ ...current.current, phase: "checking", write });
    let result: WriteResult | null = null;
    try {
      result = await getWriteReceipt({ chapter: chapterId, book: write.book, operation: write.kind,
        requestId: write.request.request_id, parent: write.request.parent_version });
    } catch { /* The attempted write remains unconfirmed. */ }
    if (!isCurrent(number) || current.current.state !== "ready") return;
    if (result) settle(number, write, result);
    else {
      update({ ...current.current, phase: "check-failed" });
      finishBusy();
    }
  }

  async function start(kind: Write["kind"], deliberate = false) {
    const s = current.current;
    const keepMine = kind === "keep_mine";
    if (!mounted.current || s.state !== "ready" || !(keepMine ? keepMineActive(s) : active(s, kind))) return;
    if (!canWriteDraft(s)) {
      if (deliberate) setCompositionRefusal(true);
      return;
    }
    changeCapture(initialCapture);
    failedKind.current = kind;
    const doc = s.doc;
    const lineage=s.lineage.map(r=>({...r}));
    const content = serializeBlocks(docToBlocks(doc));
    const number = generation.current;
    const end = beginOrdinary();
    try {
      beginBusy(s, kind === "send" ? "sending" : "saving", null);
      const pending = pendingAutosave.current;
      const autosaved = pending === null || await pending;
      if (!isCurrent(number) || current.current.state !== "ready") return;
      const latest = current.current;
      if (!keepMine && (!autosaved || latest.stopped)) {
        update({ ...latest, phase: latest.stopped ? null : "write-failed" });
        finishBusy();
        return;
      }
      if (keepMine && latest.conflictBase === null) {
        // Establish the coordinates first. The next explicit choice can use them.
        try {
          const result = await getEditorLineageState(chapterId, latest.bookId);
          if (isCurrent(number) && result.version && current.current.state === "ready") {
            update({ ...current.current, phase: null,
              conflictBase: { base_version: result.version.id, base_revision: result.draft?.revision ?? 0 } });
          }
        } catch { /* Reload and clipboard remain available. */ }
        if (isCurrent(number) && current.current.state === "ready") {
          update({ ...current.current, phase: null });
          finishBusy();
        }
        return;
      }
      const base = keepMine ? latest.conflictBase! : {
        base_version: latest.loadedVersionId, base_revision: latest.headRevision,
      };
      let requestId: string;
      try { requestId = globalThis.crypto.randomUUID(); }
      catch {
        update({ ...latest, phase: "write-failed" });
        finishBusy();
        return;
      }
      const request = { ...base, request_id: requestId, parent_version: s.loadedVersionId, content };
      const write = { kind, doc, lineage, request, book: s.bookId };
      update({ ...latest, write });
      let result: WriteResult;
      try {
        result = await writeChapter(chapterId, s.bookId, kind, request);
      } catch (error) {
        if (!isCurrent(number) || current.current.state !== "ready") return;
        const live = current.current;
        if (error instanceof ApiError && error.status === 409 && error.code === "conflict") {
          update({ ...live, phase: null, write: null, stopped: true, conflictBase: conflictBase(error),
            competingDraft: false, persistedDoc: null, persistedRaw: null });
          finishBusy();
        } else if (isDefiniteWriteFailure(error)) {
          const competingDraft = error instanceof ApiError && error.code === "write_conflict"
            && detailsObject(error.details)?.reason === "draft_preserved";
          update({ ...live, phase: competingDraft ? null : "write-failed", competingDraft });
          finishBusy();
        } else await check(number, write);
        return;
      }
      settle(number, write, result);
    } finally {
      end();
    }
  }

  function checkAgain() {
    const s = current.current;
    if (s.state !== "ready" || s.toolbarHold || s.capturing || s.phase !== "check-failed" || s.write === null) return;
    changeCapture(initialCapture);
    const number = generation.current;
    const end = beginOrdinary();
    checkingWriteAgain.current = true;
    beginBusy(s, "checking", s.write);
    void check(number, s.write).finally(() => { checkingWriteAgain.current = false; end(); });
  }

  async function reloadLatest(inPlace = false) {
    const s = current.current;
    if (!mounted.current || s.state !== "ready") return;
    if (inPlace) {
      if (s.stopped || locked(s) || s.autosaveInFlight) return;
    } else if (!s.stopped || busy(s)) {
      return;
    }
    if (captureCurrent.current.form && captureCurrent.current.phase === "idle") changeCapture({ ...captureCurrent.current, form:false, name:"", invalid:false, failure:"" });
    const end = beginOrdinary();
    const number = ++generation.current;
    lastFinalRisk.current = null;
    deferredRejection.current = null;
    setCompositionRefusal(false);
    leaveDevice();
    beginBusy({ ...s, reloadFailed: false }, "reloading", s.write, !inPlace);
    try {
      const detail = await getEditorLineageState(chapterId, s.bookId);
      if (!isCurrent(number)) return;
      if (inPlace && restoredVersionId !== undefined && (detail.version?.id !== restoredVersionId || detail.draft !== null)) {
        throw new Error("Restored Draft has advanced");
      }
      const next = fromRead(detail);
      refocus.current = false;
      focusOnReady.current = !inPlace;
      const ui = captureCurrent.current;
      changeCapture({ ...initialCapture, status:ui.status, failure:ui.failure === copy["draft.snapshot.unconfirmed"] ? ui.failure : "" });
      setIdentityFailed(false);
      admitDevice(detail, number, s.bookId);
      update({ ...next, editorKey: number });
    } catch {
      if (!isCurrent(number)) return;
      deviceIme.current?.rebind();
      update({ ...s, stopped: true, reloadFailed: true });
      finishBusy();
    } finally {
      end();
    }
  }

  useEffect(() => {
    if (lastReloadToken.current === reloadToken) return;
    lastReloadToken.current = reloadToken;
    void reloadLatest(true);
  }, [reloadToken, reloadLatest]);

  useEffect(() => {
    const token = latestSyncToken.current;
    const s = current.current;
    const activity = ordinary.current;
    if (!mounted.current || token <= handledSyncToken.current || syncInFlight.current !== null
        || activity.active !== 0 || snapshot.state !== "ready" || snapshot.phase !== null || snapshot.stopped
        || s.state !== "ready" || s.phase !== null || s.stopped) return;
    const attempt = { token, generation: activity.generation };
    syncInFlight.current = attempt;
    async function refresh() {
      let sync: ChapterSync | null = null;
      try {
        sync = await getDraftSync(chapterId);
      } catch {
        // A current failed metadata read is handled without changing the Draft.
      }
      if (syncInFlight.current !== attempt) return;
      syncInFlight.current = null;
      if (!mounted.current || ordinary.current !== activity) return;
      if (latestSyncToken.current === attempt.token && activity.generation === attempt.generation) {
        handledSyncToken.current = attempt.token;
        const latest = current.current;
        if (sync !== null && latest.state === "ready") {
          const next = { ...latest, sync };
          current.current = next;
          setSnapshot(next);
        }
      }
      setSyncWake((n) => n + 1);
    }
    void refresh();
  }, [chapterId, snapshot, syncRefreshToken, syncWake]);

  // The chip projection and the base check are independent. An idle editor
  // can adopt clean metadata or prove an exact carried-forward pair; no
  // different or unacknowledged local pair may acquire new guarded coordinates.
  useEffect(() => {
    const token = latestBaseToken.current;
    const toolbarOrigin = pullBackMetadataToolbarOrigin;
    if (token <= handledBaseToken.current) return;
    handledBaseToken.current = token;
    const s = current.current;
    const view = editor.current;
    if (!mounted.current || !view || s.state !== "ready" || !canVerifyBase(s,toolbarOrigin) || s.toolbarHold || s.phase !== null ||
        s.stopped || s.capturing || s.autosaveInFlight || ordinary.current.active !== 0) return;
    const doc = view.state.doc;
    const raw = s.persistedDoc && sameContentDoc(s.doc, s.persistedDoc) && s.persistedRaw !== null ? s.persistedRaw : s.baselineRaw;
    const original = s.doc, number = generation.current, checkGeneration = baseGeneration.current;
    const activity = ordinary.current;
    const currentAttempt = () => {
      const live = current.current;
      return mounted.current && generation.current === number && editor.current === view &&
        view.state.doc === doc && baseGeneration.current === checkGeneration &&
        latestBaseToken.current === token && ordinary.current === activity && activity.active === 0 &&
        live.state === "ready" && live.doc === original && canVerifyBase(live,toolbarOrigin) && live.phase === null &&
        !live.stopped && !live.toolbarHold && !live.capturing && !live.autosaveInFlight &&
        (live.persistedDoc && sameContentDoc(live.doc, live.persistedDoc) && live.persistedRaw !== null ? live.persistedRaw : live.baselineRaw) === raw;
    };
    const book = s.bookId;
    async function verifyBase() {
      try {
        const detail = await getEditorLineageState(chapterId, book);
        if (!currentAttempt() || detail.version === null) return;
        const live = current.current;
        if (live.state !== "ready") return;
        const differentPair = detail.draft !== null && (detail.draft.content !== raw ||
          detail.editor_document === null || !sameEditorDocument(detail.editor_document, live.confirmedEditorDocument) ||
          !sameLineage(detail.paragraph_lineage,live.confirmedLineage));
        // A current coherent read can disprove the acknowledgement without
        // supplying a safe write base for the mounted structured document.
        if (dirty(live) && exactAcknowledgedPair(live)) {
          if (detail.draft === null || differentPair) {
            if (!live.headProofRevoked) update({...live,headProofRevoked:true});
            return;
          }
          // Only the exact confirmed document and lineage on the coherent new
          // base can replace revoked guards. Never rebase a different local pair.
          if (detail.version.content !== raw || detail.draft.base_version !== detail.version.id) return;
          update({...live, loadedVersionId:detail.version.id, activeVersionId:detail.active_version_id,
            headRevision:detail.draft.revision, baselineRaw:raw,
            ...(textDirty(live) ? {baselineDoc:blocksToDoc(blocksFromServed(detail.blocks)),baselineLineage:[]} : {}),
            persistedDoc:live.doc,persistedRaw:raw,headProofRevoked:false,
            failedAt:null,rejectedAutosaveBody:null});
          return;
        }
        if (detail.version.content !== raw || differentPair) return;
        const next = { ...live, loadedVersionId: detail.version.id, activeVersionId: detail.active_version_id,
          headRevision: detail.draft?.revision ?? 0, baselineRaw: raw,
          persistedDoc: detail.draft === null ? null : live.doc, persistedRaw: detail.draft === null ? null : raw };
        // Keep the editor mounted and publish any durability/lock transition.
        update(next);
      } catch { /* Background verification leaves the previous guards intact. */ }
    }
    void verifyBase();
  }, [chapterId, pullBackMetadataToken, pullBackMetadataToolbarOrigin]);

  // A stopped ordinary autosave dismisses an idle capture form.
  useLayoutEffect(() => {
    if (snapshot.state === "ready" && snapshot.stopped && captureCurrent.current.form && captureCurrent.current.phase === "idle") {
      formFocus("reload");
      changeCapture({ ...captureCurrent.current, form:false, name:"", invalid:false, failure:"" });
    }
  }, [snapshot]);

  function openSnapshot() {
    if (!captureEligible(current.current) || captureCurrent.current.form) return;
    const previous = document.activeElement;
    focusRequest.current = { previous, target:"input" };
    changeCapture({ ...initialCapture, form:true, status:captureCurrent.current.status });
  }
  function closeSnapshot() {
    if (!captureCurrent.current.form || captureCurrent.current.phase !== "idle") return;
    formFocus("snapshot");
    changeCapture({ ...initialCapture, status:captureCurrent.current.status });
  }
  function editName(name: string) {
    const ui=captureCurrent.current;
    if (ui.phase !== "idle") return;
    changeCapture({ ...ui, name, invalid:false, failure:ui.invalid ? "" : ui.failure });
  }
  function liveCapture(a: CaptureAttempt) {
    return captureAttempt.current === a && isCurrent(a.number) && current.current.state === "ready";
  }
  function releaseCapture(a: CaptureAttempt, next: Ready, ui: CaptureUI) {
    if (!liveCapture(a)) return;
    captureAttempt.current = null;
    changeCapture(ui);
    update({ ...next, capturing:false });
    editor.current?.setProps({ editable: () => true });
    a.end();
  }
  function captureFailure(a: CaptureAttempt, failure: string, invalid = false, conflict = false) {
    if (!liveCapture(a) || current.current.state !== "ready") return;
    const s=current.current;
    if (conflict) formFocus("reload");
    const ui=captureCurrent.current;
    releaseCapture(a, conflict ? { ...s, stopped:true } : s,
      { ...ui, form:conflict ? false : ui.form, phase:"idle", status:"", failure, invalid, conflict });
  }
  function confirmCapture(a: CaptureAttempt, result: CaptureResult) {
    if (!liveCapture(a) || current.current.state !== "ready" || !a.body) return;
    const s=current.current;
    formFocus(result.draft_current ? "snapshot" : "reload");
    let next: Ready = s;
    if (result.draft_current) {
      next = { ...s, activeVersionId:result.active_version_id, sync:result.sync };
      if (result.created_version) next = { ...next, loadedVersionId:result.version.id, baselineDoc:a.doc, baselineLineage:a.lineage, headProofRevoked:false, baselineRaw:a.body.content, confirmedEditorDocument:docToEditorDocument(a.doc),confirmedLineage:a.lineage,
        headRevision:0, persistedDoc:null, persistedRaw:null, failedAt:null, lastPutStartAt:null, outcome:null };
    } else next = { ...s, stopped:true };
    releaseCapture(a,next,{ ...initialCapture, status:copy["draft.snapshot.saved"], failure:result.draft_current ? "" : copy["draft.snapshot.conflict"], conflict:!result.draft_current });
    if (isCurrent(a.number)) callbacks.current.onWritten();
  }
  async function lookupCapture(a: CaptureAttempt, manual = false) {
    if (!liveCapture(a) || !a.body) return;
    changeCapture({ ...captureCurrent.current, phase:manual ? "manual" : "checking", status:copy["draft.snapshot.checking"], failure:"" });
    let result: CaptureResult | null = null;
    try { result=await getSnapshotCapture(chapterId,a.body.request_id); } catch { /* absence and errors are unconfirmed */ }
    if (!liveCapture(a)) return;
    if (result) { confirmCapture(a,result); return; }
    const previous=document.activeElement;
    // Only controls that disappear hand focus to Check again. The name survives.
    if (snapshotForm.current?.contains(previous) && previous !== snapshotName.current)
      focusRequest.current={ previous,target:"check" };
    changeCapture({ ...captureCurrent.current, phase:"unknown", status:"", failure:copy["draft.snapshot.unconfirmed"] });
  }
  function checkSnapshotAgain() {
    const a=captureAttempt.current;
    if (!a || captureCurrent.current.phase !== "unknown") return;
    void lookupCapture(a,true);
  }
  function returnToDraft() {
    const a=captureAttempt.current;
    if (!a || !liveCapture(a) || captureCurrent.current.phase !== "unknown" || current.current.state !== "ready") return;
    formFocus("reload");
    releaseCapture(a,{ ...current.current, stopped:true },{ ...initialCapture, failure:copy["draft.snapshot.unconfirmed"] });
  }
  function liveName(input: HTMLInputElement) {
    const name = nameAdmission.current;
    return name?.input === input && name.generation === generation.current &&
      captureCurrent.current.form ? name : null;
  }

  function keyOnName(event: ReactKeyEvent<HTMLInputElement>) {
    const name = liveName(event.currentTarget);
    if (!name || captureCurrent.current.phase !== "idle" || (event.key !== "Enter" && event.key !== "Escape")) return;
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (name.active || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !name.armed) {
      name.blockedKey = event.key;
      return;
    }
    event.preventDefault();
    if (event.key === "Enter") void startSnapshot(true, true);
    else closeSnapshot();
  }

  async function startSnapshot(fromForm = false, deliberate = false) {
    const s=current.current, ui=captureCurrent.current;
    if (!mounted.current || !captureEligible(s) || ui.phase !== "idle" || fromForm !== ui.form) return;
    if (fromForm) {
      const input = snapshotName.current;
      const name = input && liveName(input);
      if (!input || !name || name.active || input.value !== ui.name) return;
    }
    if (!canWriteDraft(s)) {
      if (deliberate) setCompositionRefusal(true);
      return;
    }
    const a: CaptureAttempt = { number:generation.current, doc:s.doc, lineage:s.lineage.map(r=>({...r})), name:fromForm && ui.name !== "" ? ui.name : undefined, body:null, end:beginOrdinary() };
    captureAttempt.current=a;
    changeCapture({ ...ui, phase:"taking", status:copy["draft.snapshot.taking"], failure:"", invalid:false, conflict:false });
    editor.current?.setProps({ editable:() => false });
    update({ ...s, capturing:true, outcome:null });
    const pending=pendingAutosave.current;
    if (pending) {
      await pending;
      if (!liveCapture(a) || current.current.state !== "ready") return;
      const latest=current.current;
      if (latest.stopped) {
        formFocus("reload");
        releaseCapture(a,latest,{ ...initialCapture });
        return;
      }
      if (latest.failedAt !== null || latest.persistedDoc === null || latest.headRevision === 0) {
        captureFailure(a,copy["draft.snapshot.finishDraft"]); return;
      }
    }
    if (!liveCapture(a) || current.current.state !== "ready") return;
    const confirmed=current.current;
    let requestId: string;
    try { requestId=globalThis.crypto.randomUUID(); }
    catch { captureFailure(a,copy["draft.snapshot.startFailed"]); return; }
    const content=confirmed.persistedDoc && sameContentDoc(a.doc, confirmed.persistedDoc) && confirmed.persistedRaw !== null ? confirmed.persistedRaw :
      sameContentDoc(a.doc, confirmed.baselineDoc) ? confirmed.baselineRaw : serializeBlocks(docToBlocks(a.doc));
    a.body={ request_id:requestId, content, base_version:confirmed.loadedVersionId, base_revision:confirmed.headRevision, ...(a.name === undefined ? {} : { name:a.name }) };
    let result: CaptureResult | null;
    try { result=await captureSnapshot(chapterId,a.body); }
    catch(error) {
      if (!liveCapture(a)) return;
      if (error instanceof ApiError) {
        const details=detailsObject(error.details);
        const reason=details?.reason;
        if (error.status === 400 && error.code === "validation_failed" && hasDetail(error,"/name")) {
          captureFailure(a,copy["draft.snapshot.invalid"],fromForm); return;
        }
        if (error.status === 400 && error.code === "validation_failed" && hasDetail(error,"/content","nothing to capture")) {
          captureFailure(a,copy["draft.snapshot.empty"]); return;
        }
        if (error.status === 409 && error.code === "conflict" && (reason === "version" || reason === "revision") && typeof details?.current_version === "string" && /^ver_[0-9a-f]{12}$/.test(details.current_version) && typeof details.current_revision === "number" && Number.isInteger(details.current_revision) && details.current_revision >= 0) {
          captureFailure(a,copy["draft.snapshot.conflict"],false,true); return;
        }
        if (error.status === 409 && error.code === "snapshot_conflict") {
          const failure=reason === "name_exists" ? copy["draft.snapshot.nameExists"] :
            reason === "released_book" ? copy["draft.snapshot.released"] : reason === "scene_hints" ? copy["draft.snapshot.hints"] :
            reason === "request_mismatch" ? copy["draft.snapshot.failed"] : null;
          if (failure) { captureFailure(a,failure); return; }
        }
        if ((error.status === 400 && error.code === "validation_failed") || (error.status === 401 && error.code === "auth_required") ||
          (error.status === 404 && error.code === "not_found") || (error.status === 413 && error.code === "payload_too_large") ||
          (error.status === 415 && error.code === "unsupported_media_type")) {
          captureFailure(a,copy["draft.snapshot.failed"]); return;
        }
      }
      await lookupCapture(a); return;
    }
    if (!liveCapture(a)) return;
    if (result) confirmCapture(a,result);
    else await lookupCapture(a);
  }

  function pullBackVisible(s: Ready) {
    const p = pullBackProps.current;
    return (p.toolbarPullBackBookAvailable?.(s.bookId) ?? p.toolbarPullBackAvailable) &&
      !p.pageOwnsText?.() && s.activeVersionId !== null && (s.sync?.state === "in_book" || s.sync?.state === "edited");
  }
  function ordinaryPullBackGuard(s: Ready) {
    return !s.toolbarHold && !s.stopped && !locked(s) && !due(s) && (!dirty(s) || kept(s)) &&
      !captureCurrent.current.form && captureCurrent.current.phase === "idle" &&
      !pullBackProps.current.toolbarPullBackRestoreBusy && ordinary.current.active === 0 &&
      !!editor.current && editor.current.editable && !editor.current.composing;
  }
  function sameToolbarTarget(a:ToolbarPullBackRequest,b:ToolbarPullBackRequest){
    return a.bookId===b.bookId&&a.chapterId===b.chapterId&&a.activeId===b.activeId;
  }
  function toolbarReason(result:Exclude<ToolbarDispatch,"available">) {
    return result==="stale_target"?copy["binder.pullBackChanged"]:result==="busy"?copy["draft.pullBackReason.gate"]:
      result==="hold_refused"?copy["draft.pullBackReason.busy"]:copy["draft.pullBackReason.unavailable"];
  }
  function refuseToolbar(request:ToolbarPullBackRequest,result:Exclude<ToolbarDispatch,"available">){
    if(!mounted.current)return;
    setPullBackFeedback({request,result});
  }
  function startToolbarPullBack() {
    const initial = current.current, props = pullBackProps.current;
    if (!mounted.current || initial.state !== "ready" || !pullBackVisible(initial) ||
        !ordinaryPullBackGuard(initial) || !props.toolbarPullBackAvailable || props.toolbarPullBackBusy || !props.onToolbarPullBack ||
        initial.activeVersionId === null) return;
    const request: ToolbarPullBackRequest = { bookId:initial.bookId, chapterId, activeId:initial.activeVersionId };
    const admission=props.toolbarPullBackAdmission?.(request)??"available";
    if(admission!=="available"){refuseToolbar(request,admission);return;}
    setPullBackFeedback(null);
    const identity = {};
    const number = generation.current;
    let capturedDirtyKept = false;
    let endHold: (() => void) | undefined;
    function acquireHold() {
      const live = current.current;
      if (!isCurrent(number) || hold.current || live.state !== "ready" || live.bookId !== request.bookId ||
          live.activeVersionId !== request.activeId || !pullBackVisible(live) || !ordinaryPullBackGuard(live)) return false;
      capturedDirtyKept = dirty(live) && kept(live);
      hold.current = identity;
      endHold = beginOrdinary();
      editor.current?.setProps({editable:() => false});
      update({...live,toolbarHold:true});
      return true;
    }
    function finishHold(outcome: ToolbarHoldOutcome) {
      if (!isCurrent(number) || hold.current !== identity) return;
      hold.current = null;
      const live = current.current;
      if (live.state !== "ready") return;
      editor.current?.setProps({editable:() => !busy({...live,toolbarHold:false})});
      update({...live,toolbarHold:false,headProofRevoked:live.headProofRevoked || (capturedDirtyKept && outcome === "possible_commit")});
      endHold?.();
    }
    const result=props.onToolbarPullBack(request,acquireHold,finishHold);
    if(result!==true&&result!=="available")refuseToolbar(request,result===false?"hold_refused":result);
  }

  useLayoutEffect(() => {
    if (!pullBackFocusLost.current) return;
    pullBackFocusLost.current = false;
    if (!mounted.current || pageOwnsText?.() || document.activeElement !== document.body) return;
    if (editor.current && !editor.current.isDestroyed && editor.current.editable) editor.current.focus();
    else saveButton.current?.focus();
  });

  function stageDevice(s: Ready, view: EditorView | null) {
    const local = device.current;
    if (local?.number !== generation.current || !view || view.isDestroyed || !view.editable ||
        editor.current !== view || !canWriteDraft(s) || !due(s)) return;
    local.episode.stage(autosavePayload(s).serialized);
  }

  function watchDeviceIme(view: EditorView) {
    deviceIme.current?.clean();
    const state: NonNullable<typeof deviceIme.current> = {
      view, chapter: chapterId, generation: generation.current, nativeActive: false,
      endPending: false, epoch: 0, frame: null, schedule: () => {}, rebind: () => {}, clean: () => {},
    };
    const live = () => deviceIme.current === state && editor.current === view &&
      state.generation === generation.current && state.chapter === chapterId && !view.isDestroyed;
    const cancelFrame = () => {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
    };
    state.schedule = () => {
      if (!live() || !state.endPending || state.nativeActive || state.frame !== null) return;
      const epoch = state.epoch;
      state.frame = requestAnimationFrame(() => {
        if (!live() || state.epoch !== epoch || state.nativeActive || !state.endPending) return;
        state.frame = null;
        if (view.composing) { state.schedule(); return; }
        const latest = current.current;
        if (latest.state !== "ready" || !latest.doc.eq(view.state.doc) ||
          !lineageReader.current || !sameLineage(latest.lineage, lineageReader.current())) return;
        state.endPending = false;
        const rejected = deferredRejection.current;
        deferredRejection.current = null;
        if (rejected?.generation === state.generation && latest.rejectedAutosaveBody === rejected.body &&
            latest.failedAt === rejected.failedAt && autosavePayload(latest).serialized !== rejected.body) {
          update({ ...latest, failedAt: null });
        }
        if (current.current.state === "ready") stageDevice(current.current, view);
        setCompositionRefusal(false);
        wakeAdmission(count => count + 1);
      });
    };
    const start = () => {
      if (!live()) return;
      state.epoch++;
      state.nativeActive = true;
      state.endPending = false;
      cancelFrame();
      wakeAdmission(count => count + 1);
    };
    const end = () => {
      if (!live()) return;
      state.nativeActive = false;
      state.endPending = true;
      state.schedule();
    };
    state.rebind = () => {
      cancelFrame();
      state.epoch++;
      state.generation = generation.current;
      state.schedule();
    };
    state.clean = () => {
      state.epoch++;
      view.dom.removeEventListener("compositionstart", start, true);
      view.dom.removeEventListener("compositionend", end, true);
      cancelFrame();
    };
    view.dom.addEventListener("compositionstart", start, true);
    view.dom.addEventListener("compositionend", end, true);
    deviceIme.current = state;
  }

  function docChange(doc: Node) {
    baseGeneration.current++;
    const s = current.current;
    if (s.state !== "ready" || busy(s)) return;
    onDocumentChange?.();
    const now = Date.now();
    setIdentityFailed(false);
    const readLineage=lineageReader.current;
    if(!readLineage)throw new Error("Missing mounted identity reader");
    const lineage=readLineage();
    if (s.doc.eq(doc) && sameLineage(s.lineage,lineage)) {
      const next = { ...s, doc, lineage };
      current.current = next;
      ordinarySnapshot.current = next;
      setSnapshot(next);
      deviceIme.current?.schedule();
      return;
    }
    const next = { ...s, doc, lineage, lastChangeAt: now, outcome: null };
    update(!due(s) && due(next) ? { ...next, dirtySince: now } : next);
    stageDevice(next, editor.current);
    deviceIme.current?.schedule();
  }

  async function copyChapter() {
    const s = current.current;
    if (s.state !== "ready") return;
    try { await navigator.clipboard.writeText(serializeBlocks(docToBlocks(s.doc))); } catch { /* clipboard unavailable */ }
  }

  const isReady = snapshot.state === "ready";
  const isBusy = isReady && busy(snapshot);

  const actions = useRef({ start, startSnapshot, canWriteDraft });
  actions.current = { start, startSnapshot, canWriteDraft };
  const finalizedRisk = snapshot.state === "ready" && autosaveStatus(snapshot) === "failed" &&
    canWriteDraft(snapshot) ? autosavePayload(snapshot) : null;
  const finalizedOversized = snapshot.state === "ready" && finalizedRisk !== null &&
    finalizedRisk.serialized === snapshot.rejectedAutosaveBody &&
    (!fitsLogicalDraftLimits(finalizedRisk) || encodedDraftSize(finalizedRisk) > EDITOR_DRAFT_BODY_LIMIT);
  useLayoutEffect(() => {
    if (snapshot.state === "ready" && !snapshot.autosaveInFlight && canWriteDraft(snapshot)) {
      lastFinalRisk.current = finalizedRisk === null ? null : {
        generation: generation.current, payload: finalizedRisk, oversized: finalizedOversized,
      };
    }
  }, [snapshot, canWriteDraft, finalizedRisk, finalizedOversized]);
  useEffect(() => {
    function chord(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || callbacks.current.pageOwnsText?.() ||
          event.ctrlKey === event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [role=textbox], [contenteditable]:not([contenteditable=false])") &&
          !editor.current?.dom.contains(target)) return;
      const s = current.current;
      if (s.state !== "ready" || !actions.current.canWriteDraft(s)) return;
      if (event.code === "KeyS" && !event.shiftKey) {
        event.preventDefault();
        if (!event.repeat) void actions.current.startSnapshot();
      } else if (event.code === "Enter" && event.shiftKey) {
        event.preventDefault();
        if (!event.repeat) void actions.current.start("send");
      }
    }
    window.addEventListener("keydown", chord);
    return () => window.removeEventListener("keydown", chord);
  }, []);

  if (snapshot.state === "loading") return (
    <section className="ax-draft" data-surface="draft" data-state="loading" data-autosave="idle">
      <p className="ax-status" role="status" data-part="reading">{copy["draft.opening"]}</p>
      <span className="ax-reading-rule" aria-hidden="true" />
      <p className="ax-draft__snapshot-status" role="status" aria-live="polite" aria-atomic="true" data-part="snapshot-status" />
    </section>
  );
  if (snapshot.state === "failed") return (
    <section className="ax-draft" data-surface="draft" data-state="failed" data-autosave="idle">
      <div role="alert" data-part="read-failure">
        <div>{copy["draft.openFailed"]}</div>
        <button type="button" className="ax-button ax-button--secondary" data-part="try-again"
          onClick={() => { if (current.current.state === "failed") void read(); }}>{copy["draft.tryAgain"]}</button>
      </div>
      <p className="ax-draft__snapshot-status" role="status" aria-live="polite" aria-atomic="true" data-part="snapshot-status" />
    </section>
  );

  const s = snapshot;
  const ui=captureUI;
  const snapshotActive=captureEligible(s) && !ui.form;
  const pendingCapture=ui.phase !== "idle";
  const checkingManually=ui.phase === "manual";
  const recovery=ui.phase === "unknown" || checkingManually;
  const captureReason = ui.phase === "manual" || ui.phase === "checking" ? copy["draft.snapshotReason.checking"]
    : ui.phase === "taking" ? copy["draft.snapshotReason.taking"]
    : ui.phase === "unknown" ? copy["draft.snapshotReason.unconfirmed"] : "";
  const launchReason = captureReason || (ui.form ? copy["draft.snapshotReason.formOpen"] : "");
  const reasonId = (part: string, inactive: boolean) => inactive ? tooltipId + "-" + part : undefined;
  const state = s.phase ?? (s.stopped ? "conflict" : (textDirty(s) || s.headProofRevoked) ? "unsaved" : "clean");
  const showConflict = s.stopped && (s.phase === null || s.phase === "reloading" || s.phase === "write-failed");
  const autosave = !canWriteDraft(s) && !s.stopped && !s.autosaveInFlight && s.failedAt !== null
    ? "failed" : autosaveStatus(s);
  const local = device.current?.number === generation.current ? device.current : null;
  const atRisk = autosave === "failed";
  const priorRisk = lastFinalRisk.current?.generation === generation.current ? lastFinalRisk.current : null;
  const riskPayload = atRisk ? finalizedRisk ?? priorRisk?.payload ?? null : null;
  const deviceKept = riskPayload !== null && local?.episode.kept(riskPayload.serialized) === true;
  const oversizedUnkept = riskPayload !== null && (finalizedRisk !== null ? finalizedOversized : priorRisk?.oversized === true);
  const saveActive = active(s, "save");
  const sendActive = active(s, "send");
  const pullBackShown = pullBackVisible(s);
  const toolbarTarget=s.activeVersionId===null?null:{bookId:s.bookId,chapterId,activeId:s.activeVersionId};
  const toolbarAdmission=toolbarTarget?toolbarPullBackAdmission?.(toolbarTarget)??"available":"unavailable";
  const toolbarFeedback=toolbarTarget&&pullBackFeedback&&sameToolbarTarget(toolbarTarget,pullBackFeedback.request)?pullBackFeedback.result:null;
  const pullBackBlocked = toolbarPullBackAutomatic || !ordinaryPullBackGuard(s) || toolbarPullBackBusy || !toolbarPullBackAvailable || !onToolbarPullBack || toolbarAdmission!=="available";
  const pullBackReason = toolbarPullBackAutomatic ? copy["binder.pullingBack"] : s.stopped ? copy["draft.pullBackReason.conflict"] :
    dirty(s) && !kept(s) ? copy["draft.pullBackReason.unkept"] : due(s) || s.autosaveInFlight ? copy["draft.pullBackReason.autosave"] :
    !ordinaryPullBackGuard(s) ? copy["draft.pullBackReason.busy"] : toolbarPullBackBusy ? copy["draft.pullBackReason.gate"] :
    toolbarAdmission!=="available"?toolbarReason(toolbarAdmission):toolbarFeedback?toolbarReason(toolbarFeedback):copy["draft.pullBackReason.unavailable"];
  const chip = syncChip({ version_id: s.loadedVersionId, active_version_id: s.activeVersionId, sync: s.sync });
  const recoveryWrite = s.phase === "check-failed" || (s.phase === "checking" && s.write !== null && checkingWriteAgain.current);
  const failure = s.phase === "write-failed" || recoveryWrite;
  const outcome = state === "clean" || state === "conflict" ? s.outcome : null;
  const showCompositionRefusal = compositionRefusal && !showConflict && !isBusy && !failure &&
    autosave !== "failed" && autosave !== "saving" && !ui.failure && ui.phase === "idle" && !recovery;
  const status = showCompositionRefusal ? "Finish composing, then try again." : state === "unsaved" && (dirty(s) && !kept(s)) ? copy["draft.unsaved"] : state === "saving" ? copy["draft.saving"]
    : state === "sending" ? copy["draft.sending"] : state === "checking" ? copy["draft.checking"]
    : state === "reloading" && s.stopped ? copy["draft.reloading"] : outcome === "saved" ? copy["draft.saved"] : outcome === "sent" ? copy["draft.sent"] : "";
  return (
    <section ref={captureRoot} className="ax-draft" data-surface="draft" data-state={state} data-autosave={autosave}>
      <div className="ax-draft-head" data-part="draft-head">
        <div className="ax-toolbar ax-draft__snapshot-toolbar" data-part="toolbar" role="group">
          {chip !== null && <span className="ax-binder__sync" data-part="version-chip">{chip}</span>}
          <span className="ax-autosave" data-part="autosave" role="status" id={riskPayload && oversizedUnkept ? inputId+"-device-capacity" : undefined} hidden={!!riskPayload} aria-hidden={riskPayload ? true : undefined}>
            {autosave !== "idle" && autosave !== "saved" &&
              <span className="ax-autosave__dot" data-part="autosave-dot" aria-hidden="true" />}
            {autosave === "failed" ? copy[oversizedUnkept ? "draft.capacityUnkept" : "draft.autosaveFailed"] : null}
          </span>
          {pullBackShown && <button type="button" ref={attachPullBack} data-part="draft-pull-back"
            className="ax-button ax-button--quiet ax-draft__pullback" aria-disabled={pullBackBlocked}
            aria-describedby={pullBackBlocked ? tooltipId+"-pull-back" : undefined} onClick={startToolbarPullBack}>
            <span className="ax-draft__pullback-size" aria-hidden="true">{copy["draft.pullBack"]}</span>
            <span className="ax-draft__pullback-size" aria-hidden="true">{copy["binder.pullingBack"]}</span>
            <span>{toolbarPullBackAutomatic ? copy["binder.pullingBack"] : copy["draft.pullBack"]}</span>
          </button>}
          {s.phase === null && !s.stopped && <button ref={snapshotButton} className="ax-button ax-button--quiet ax-draft__snapshot" type="button" data-part="snapshot" aria-disabled={!snapshotActive} aria-describedby={reasonId("launch", !snapshotActive)}
            onClick={openSnapshot}><span>{copy["draft.snapshot.action"]}</span></button>}
          {fullscreenAction && <button type="button" ref={fullscreenButton} data-part="draft-fullscreen"
            className="ax-button ax-button--quiet ax-draft__fullscreen" aria-pressed={fullscreenAction.pressed}
            aria-disabled={fullscreenAction.pending || fullscreenAction.foreign}
            aria-describedby={fullscreenAction.foreign ? tooltipId + "-fullscreen" : undefined}
            onClick={() => { if (mounted.current && !pageOwnsText?.()) fullscreenAction.activate(); }}>
            <span className="ax-draft__fullscreen-label">
              <span className="ax-draft__fullscreen-text">{copy["draft.fullscreen"]}</span>
              {fullscreenAction.pressed && <span aria-hidden="true" data-part="draft-fullscreen-indicator" className="ax-draft__fullscreen-indicator" />}
            </span>
          </button>}
          <button type="button" ref={saveButton} className="ax-button ax-button--secondary" data-part="save" aria-disabled={!saveActive}
            onClick={() => { void start("save", true); }}>{copy["draft.save"]}</button>
          <button type="button" ref={sendButton} className={`ax-button ax-button--${sendActive ? "primary" : "secondary"}`} data-part="send"
            aria-disabled={!sendActive} onClick={() => { void start("send", true); }}>{copy["draft.send"]}</button>
        </div>
        {ui.form && <form ref={snapshotForm} className="ax-draft__snapshot-form" data-part="snapshot-form" onSubmit={event => { event.preventDefault(); }}
          onKeyDown={event => {
            if (event.target === snapshotName.current || event.key !== "Escape" || pendingCapture || event.defaultPrevented ||
                event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault(); event.stopPropagation(); closeSnapshot();
          }}>
          <div className="ax-field">
          <label className="ax-field-label" htmlFor={inputId}>{copy["draft.snapshot.label"]}</label>
          <input className="ax-input ax-draft__snapshot-input" ref={bindSnapshotName} id={inputId} data-part="snapshot-name" dir="auto" value={ui.name} readOnly={pendingCapture || s.toolbarHold}
            aria-describedby={inputId+"-hint"+(ui.invalid ? " "+inputId+"-failure" : "")} aria-invalid={ui.invalid || undefined}
            onChange={event=>editName(event.target.value)}
            onCompositionStartCapture={event => {
              const name = liveName(event.currentTarget);
              if (name) Object.assign(name, { active: true, armed: false, ended: false, blockedKey: null, left: false });
            }}
            onCompositionEndCapture={event => {
              const name = liveName(event.currentTarget);
              if (name?.active) Object.assign(name, { active: false, ended: true });
            }}
            onKeyDown={keyOnName}
            onKeyUp={event => {
              const name = liveName(event.currentTarget);
              if (name?.ended && !name.active && !event.nativeEvent.isComposing &&
                  (name.blockedKey === event.key || event.nativeEvent.keyCode !== 229) &&
                  document.activeElement === event.currentTarget) {
                name.armed = true; name.blockedKey = null;
              }
            }}
            onBlur={event => {
              const name = liveName(event.currentTarget);
              if (name?.ended && !name.active && event.relatedTarget) name.left = true;
            }}
            onFocus={event => {
              const name = liveName(event.currentTarget);
              if (name?.ended && !name.active && name.left) { name.armed = true; name.left = false; }
            }} />
          <p className="ax-draft__snapshot-hint" id={inputId+"-hint"}>{copy["draft.snapshot.hint"]}</p>
          {ui.invalid && <p className="ax-draft__snapshot-failure" id={inputId+"-failure"} role="alert" data-part="snapshot-failure"><span className="ax-draft__snapshot-error-mark" aria-hidden="true" /><span>{ui.failure}</span></p>}
          </div>
          {!recovery && <div className="ax-draft__snapshot-actions">
            <button className="ax-button ax-button--secondary ax-draft__snapshot-button" type="button" onClick={() => { void startSnapshot(true, true); }} ref={snapshotSubmit} data-part="snapshot-submit" aria-disabled={pendingCapture || s.toolbarHold} aria-describedby={reasonId("submit", pendingCapture)}><span>{copy["draft.snapshot.submit"]}</span></button>
            <button className="ax-button ax-button--quiet ax-draft__snapshot-button" type="button" ref={snapshotCancel} data-part="snapshot-cancel" aria-disabled={pendingCapture} aria-describedby={reasonId("cancel", pendingCapture)} onClick={closeSnapshot}><span>{copy["draft.snapshot.cancel"]}</span></button>
          </div>}
        </form>}
        <p className="ax-draft-status" role="status" data-part="status" data-outcome={outcome ?? undefined}>{status}</p>
        {showConflict && <div className="ax-banner" role="alert" data-part="conflict">
          {!ui.conflict && <p className="ax-banner__lead">{copy[s.competingDraft ? "draft.competingDraft" : "draft.conflict"]}</p>}
          <button type="button" className="ax-button ax-button--secondary" ref={reloadButton} data-part="reload-latest" aria-disabled={isBusy}
            onClick={() => { void reloadLatest(); }}>{copy["draft.reloadLatest"]}</button>
          <button type="button" className="ax-button ax-button--secondary" data-part="keep-mine" aria-disabled={!keepMineActive(s)}
            onClick={() => { void start("keep_mine", true); }}>{copy["draft.keepMine"]}</button>
          <button type="button" className="ax-button ax-button--secondary" data-part="conflict-copy"
            onClick={() => { void copyChapter(); }}>{copy["draft.copyChapter"]}</button>
          {s.reloadFailed && <p className="ax-banner__note" role="alert" data-part="reload-failure">{copy["draft.reloadFailed"]}</p>}
        </div>}
        {failure && <div className="ax-banner" role="alert" data-part="write-failure">
          {!recoveryWrite && <span className="ax-banner__mark" data-part="not-saved-mark">{copy["draft.notSaved"]}</span>}
          <p>{copy[recoveryWrite ? "draft.writeUnconfirmed" : s.write?.kind === "send" || failedKind.current === "send" ? "draft.sendFailed" : "draft.saveFailed"]}</p>
          {!kept(s) && <p data-part="only-here">{copy["draft.onlyHere"]}</p>}
          <button type="button" className="ax-button ax-button--secondary" data-part="copy-chapter"
            onClick={() => { void copyChapter(); }}>{copy["draft.copyChapter"]}</button>
          {recoveryWrite && <button type="button" className="ax-button ax-button--secondary" data-part="check-again" ref={writeCheckButton}
            aria-disabled={s.phase === "checking"} onClick={checkAgain}>{copy["draft.checkAgain"]}</button>}
        </div>}
        <div className="ax-draft__snapshot-feedback">
          <p className="ax-draft__snapshot-status" role="status" aria-live="polite" aria-atomic="true" data-part="snapshot-status">{ui.status}</p>
          {ui.failure && !ui.invalid && <p className="ax-draft__snapshot-failure" role="alert" data-part="snapshot-failure">{ui.failure}</p>}
          {recovery && <div className="ax-draft__snapshot-actions">
            <button ref={snapshotCheck} className="ax-button ax-button--secondary ax-draft__snapshot-button" type="button" data-part="snapshot-check-again" aria-disabled={checkingManually} aria-describedby={reasonId("check", checkingManually)} onClick={checkSnapshotAgain}><span>{copy["draft.snapshot.checkAgain"]}</span></button>
            <button ref={snapshotReturn} className="ax-button ax-button--quiet ax-draft__snapshot-button" type="button" data-part="snapshot-return" aria-disabled={checkingManually} aria-describedby={reasonId("return", checkingManually)} onClick={returnToDraft}><span>{copy["draft.snapshot.return"]}</span></button>
          </div>}
        </div>
      </div>
      {fullscreenAction?.foreign && <ReasonTooltip anchor={fullscreenButton} active
        reason={copy["draft.fullscreenForeign"]} descriptionId={tooltipId + "-fullscreen"} />}
      {pullBackShown && pullBackBlocked && <ReasonTooltip anchor={pullBackButton} active reason={pullBackReason} descriptionId={tooltipId+"-pull-back"} />}
      {s.phase === null && !s.stopped && !snapshotActive && <ReasonTooltip anchor={snapshotButton} active reason={launchReason} descriptionId={tooltipId+"-launch"} />}
      {ui.form && !recovery && pendingCapture && <>
        <ReasonTooltip anchor={snapshotSubmit} active reason={captureReason} descriptionId={tooltipId+"-submit"} />
        <ReasonTooltip anchor={snapshotCancel} active reason={captureReason} descriptionId={tooltipId+"-cancel"} />
      </>}
      {checkingManually && <>
        <ReasonTooltip anchor={snapshotCheck} active reason={captureReason} descriptionId={tooltipId+"-check"} />
        <ReasonTooltip anchor={snapshotReturn} active reason={captureReason} descriptionId={tooltipId+"-return"} />
      </>}
      {riskPayload && <DeviceDraftRisk kept={deviceKept} text={riskPayload.content} descriptionId={oversizedUnkept ? inputId+"-device-capacity" : undefined} />}
      {local && <DeviceDraftRecovery key={local.number} scope={local.scope} tick={deviceTick}
        owns={local.episode.owns} fallbackFocus={() => { if (!callbacks.current.pageOwnsText?.()) editor.current?.focus(); }} />}
      <div className="ax-draft-page" data-part="page">
        <Editor key={s.editorKey} blocks={s.blocks} appearanceTheme={appearanceTheme} appearanceSize={appearanceSize} draftIdentity={s.draftIdentity} preparedDocument={s.preparedDocument} restoredLineage={s.restoredLineage}
          onLineageReader={read=>{const live=current.current;if(live.state==="ready"&&live.editorKey===s.editorKey)lineageReader.current=read;}} onIdentityFailure={() => setIdentityFailed(true)} editable={!isBusy} onDocChange={docChange} onReady={(view) => {
          editor.current = view;
          watchDeviceIme(view);
          const loaded = current.current;
          if (loaded.state === "ready" && loaded.editorKey === s.editorKey) {
            const next = { ...loaded, doc: view.state.doc };
            current.current = next;
            ordinarySnapshot.current = next;
            setSnapshot(next);
          }
          if (focusOnReady.current && !callbacks.current.pageOwnsText?.()) view.focus();
          focusOnReady.current = true;
          callbacks.current.onEditorReady?.(view);
        }} onDispose={(view) => {
          if (editor.current === view) {
            deviceIme.current?.clean(); deviceIme.current = null;
            lastFinalRisk.current = null; deferredRejection.current = null;
            if (mounted.current) setCompositionRefusal(false);
            editor.current = null; lineageReader.current = null;
          }
          callbacks.current.onEditorDispose?.(view);
        }} />
      </div>
      {identityFailed && <p data-part="editor-identity-failure" className="ax-draft__identity-failure" role="alert" aria-live="polite" aria-atomic="true">{copy["draft.identityFailed"]}</p>}
    </section>
  );
}
