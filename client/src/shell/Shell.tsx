import "./shell.css";
import "./fullscreen.css";
import { useBrowserFullscreen } from "./browserFullscreen";
import "../styles/compare.css";
import type { EditorView } from "prosemirror-view";
import { TextSelection, type EditorState } from "prosemirror-state";
import { CommandsPalette } from "../settings/CommandsPalette";
import { SettingsPage } from "../settings/SettingsPage";
import { useDeviceAppearance } from "../settings/useDeviceAppearance";
import { CompletionToasts } from "../toast/CompletionToasts";
import { createCompletionToasts } from "../toast/completionToasts";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { SeriesTree } from "../api/types";
import { Binder } from "../binder/Binder";
import type { ToolbarPullBackPort } from "../binder/BookGroup";
import { copy } from "../copy";
import { compareReturnCaption, compareReturnPlace, type ReturnPlace } from "../history/compareReturnPlace";
import { Draft } from "../draft/Draft";
import { AxisMark, BinderGlyph, ChevronGlyph } from "../glyphs";
import { ComparePage, type CompareChoice } from "../history/ComparePage";
import { chooseCompareHeadPair } from "../history/comparePair";
import { versionId } from "../api/validation";
import { History, type OnRestored, type RestoreAttempt } from "../history/History";
import { Drawer } from "./Drawer";
import { Pad } from "../pad/Pad";

type LiveEditor = { chapterId: string; view: EditorView; composing: boolean; detach: () => void };
type SettingsAnchor = {
  chapterId: string;
  title: string;
  label: string;
  view: EditorView;
  doc: EditorState["doc"];
  selection: EditorState["selection"];
  scrollTop: number;
  origin: HTMLElement | null;
};
type SettingsSession = { mode: "commands" | "settings"; anchor: SettingsAnchor };

type CompareOpening = Readonly<{
  view: EditorView;
  doc: EditorState["doc"];
  selection: EditorState["selection"];
}>;

type CompareSession = {
  launch: number;
  chapterId: string;
  versions: readonly CompareChoice[];
  a: string;
  b: string | null;
  headEnabled: boolean;
  returnPlace: ReturnPlace;
  scrollTop: number;
  opening: CompareOpening;
};

function currentBlock(view: EditorView): number {
  const { doc, selection } = view.state;
  return Math.min(doc.resolve(selection.head).index(0) + 1, doc.childCount) || 1;
}

function usePageAppearance(view: EditorView | undefined) {
  const leaf = view?.dom.closest<HTMLElement>(".ax-leaf");
  const [appearance, setAppearance] = useState({ theme: "light", profile: "literary" });
  useLayoutEffect(() => {
    if (!leaf) return;
    function update() {
      setAppearance({ theme: leaf?.dataset.theme ?? "light", profile: leaf?.dataset.profile ?? "literary" });
    }
    update();
    const observer = new MutationObserver(update);
    observer.observe(leaf, { attributes: true, attributeFilter: ["data-theme", "data-profile"] });
    return () => observer.disconnect();
  }, [leaf]);
  return appearance;
}

export function Shell({ tree }: { tree: SeriesTree }) {
  return <MountedShell key={tree.series.owner_id} tree={tree} />;
}

function MountedShell({ tree }: { tree: SeriesTree }) {
  const [shown, setShown] = useState(true);
  const appearancePreference = useDeviceAppearance();
  const commandsButton = useRef<HTMLButtonElement>(null);
  const shellHost = useRef<HTMLDivElement>(null);
  const toastSeries=useRef(tree.series.id);
  toastSeries.current=tree.series.id;
  const toasts=useMemo(createCompletionToasts,[tree.series.id]);
  const chapterTitle = useRef("");
  const [settingsSession, setSettingsSession] = useState<SettingsSession | null>(null);
  const settingsSessionRef = useRef<SettingsSession | null>(null);
  const settingsReturn = useRef<SettingsSession | null>(null);
  const [openChapterId, setOpenChapterId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyDoor = useRef<HTMLButtonElement>(null);
  const [padSeries,setPadSeries] = useState<string|null>(null);
  useLayoutEffect(() => {
    setPadSeries(current => current === tree.series.id ? current : null);
  },[tree.series.id]);
  const padDoor = useRef<HTMLButtonElement>(null);
  const padId = useId();
  const padOpen = padSeries === tree.series.id && settingsSession === null && !historyOpen;
  const [locked, setLocked] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);
  const [reload, setReload] = useState<{ token: number; version?: string }>({ token: 0 });
  const documentChanges = useRef(0);
  const pendingRestores = useRef(new Map<string, RestoreAttempt>());
  const [syncRefreshToken, setSyncRefreshToken] = useState(0);
  const [pullBackMetadataToken,setPullBackMetadataToken]=useState(0);
  const [pullBackMetadataToolbarOrigin,setPullBackMetadataToolbarOrigin]=useState(false);
  const toolbarOrigin = useRef<string|null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const lockedRef = useRef(false);
  const binderPort = useRef<ToolbarPullBackPort | null>(null);
  const [, wakeToolbar] = useState(0);
  const toolbarWake = useCallback(() => { if (mounted.current) wakeToolbar(n => n+1); }, []);
  useLayoutEffect(() => {
    const port = binderPort.current;
    if (!port) return;
    const unsubscribe = port.subscribe(() => { if (!port.isBusy()) toolbarOrigin.current=null; toolbarWake(); });
    toolbarWake();
    return unsubscribe;
  }, [toolbarWake]);
  const openChapterIdRef = useRef<string | null>(null);

  const textRegion = useRef<HTMLElement>(null);
  const pageHost = useRef<HTMLDivElement>(null);
  const editorRef = useRef<LiveEditor | null>(null);
  const [editor, setEditor] = useState<LiveEditor | null>(null);
  const [session, setSession] = useState<CompareSession | null>(null);
  const sessionRef = useRef<CompareSession | null>(null);
  const launch = useRef(0);
  const returning = useRef<{ session: CompareSession; focusEditor: boolean } | null>(null);
  const appearance = usePageAppearance(session ? editor?.view : undefined);

  const compareLaunch = session?.launch;
  useLayoutEffect(() => {
    const host = pageHost.current;
    if (compareLaunch === undefined || !host || typeof window.matchMedia !== "function") return;
    const quietQueries = [
      window.matchMedia("(prefers-reduced-motion: reduce)"),
      window.matchMedia("(forced-colors: active)"),
    ];
    const disarm = (event?: MediaQueryListEvent) => {
      if (event?.matches || quietQueries.some(query => query.matches)) host.dataset.compareEntryQuiet = "true";
    };
    disarm();
    for (const query of quietQueries) query.addEventListener("change", disarm);
    return () => {
      for (const query of quietQueries) query.removeEventListener("change", disarm);
    };
  }, [compareLaunch]);

  function onEditorReady(chapterId: string, view: EditorView) {
    if (openChapterIdRef.current !== chapterId) return;
    editorRef.current?.detach();
    function composition(composing: boolean) {
      const current = editorRef.current;
      if (current?.view !== view) return;
      const next = { ...current, composing };
      editorRef.current = next;
      setEditor(next);
    }
    const onStart = () => composition(true);
    const onEnd = () => composition(false);
    view.dom.addEventListener("compositionstart", onStart);
    view.dom.addEventListener("compositionend", onEnd);
    const next = { chapterId, view, composing: false, detach() {
      view.dom.removeEventListener("compositionstart", onStart);
      view.dom.removeEventListener("compositionend", onEnd);
    } };
    editorRef.current = next;
    setEditor(next);
  }

  function onEditorDispose(view: EditorView) {
    const current = editorRef.current;
    if (current?.view !== view) return;
    current.detach();
    editorRef.current = null;
    if (mounted.current) setEditor(null);
  }

  function openCompare(chapterId: string, versions: readonly CompareChoice[], a: string, b: string | null, headEnabled = false) {
    const live = editorRef.current;
    if (!mounted.current || openChapterIdRef.current !== chapterId || live?.chapterId !== chapterId
      || live.view.isDestroyed || !live.view.dom.isConnected || !textRegion.current?.contains(live.view.dom)
      || sessionRef.current || settingsSessionRef.current || lockedRef.current || live.composing || live.view.composing
      || (headEnabled && pendingRestores.current.has(chapterId))) return false;

    const { doc, selection } = live.view.state;
    const next: CompareSession = { launch: ++launch.current, chapterId, versions, a, b, headEnabled,
      returnPlace: compareReturnPlace(chapterTitle.current, currentBlock(live.view)),
      scrollTop: textRegion.current.scrollTop, opening: { view: live.view, doc, selection } };
    sessionRef.current = next;
    setSession(next);
    setHistoryOpen(false);
    return true;
  }

  function openCompareHead(chapterId: string, versions: readonly CompareChoice[], selected: string) {
    if (openChapterIdRef.current !== chapterId || pendingRestores.current.has(chapterId) ||
        !versionId(selected) || !versions.some(choice => choice.id === selected && choice.chapter_id === chapterId)) return false;
    const pair = chooseCompareHeadPair(versions.map(choice => choice.id), selected);
    if (!pair) return false;
    return openCompare(chapterId, versions, pair.a, pair.b, true);
  }

  function closeCompare(focusEditor: boolean) {
    if (!sessionRef.current) return;
    returning.current = { session: sessionRef.current, focusEditor };
    sessionRef.current = null;
    setSession(null);
  }

  useLayoutEffect(() => {
    if (session) {
      if (textRegion.current) textRegion.current.scrollTop = 0;
      pageHost.current?.querySelector<HTMLButtonElement>('[data-part="compare-back"]')?.focus({ preventScroll: true });
      return;
    }
    const back = returning.current;
    returning.current = null;
    if (!back || back.session.chapterId !== openChapterIdRef.current) return;
    const room = textRegion.current;
    if (!back.focusEditor) {
      if (room) room.scrollTop = back.session.scrollTop;
      return;
    }
    const current = editorRef.current;
    if (current?.chapterId === back.session.chapterId && !current.view.isDestroyed &&
        current.view.dom.isConnected && room?.contains(current.view.dom)) {
      const { view } = current;
      const { opening } = back.session;
      const { doc, selection, storedMarks } = view.state;
      if (view === opening.view && doc === opening.doc && !current.composing && !view.composing &&
          !selection.eq(opening.selection)) {
        const tr = view.state.tr.setSelection(opening.selection).setMeta("addToHistory", false);
        const caret = opening.selection instanceof TextSelection ? opening.selection.$cursor : null;
        if (caret && storedMarks !== null) tr.setStoredMarks(caret.parent.type.allowedMarks(storedMarks));
        view.dispatch(tr);
      }
      view.focus();
    } else {
      historyDoor.current?.focus({ preventScroll: true });
    }
    if (room) room.scrollTop = back.session.scrollTop;
  }, [session]);

  const pageOwnsText = useCallback(() => sessionRef.current !== null || settingsSessionRef.current !== null, []);
  const fullscreen = useBrowserFullscreen(document, session !== null || settingsSession !== null ? null : openChapterId,
    () => mounted.current && openChapterIdRef.current !== null && !pageOwnsText());

  function admittedSettingsEditor() {
    const live = editorRef.current;
    if (!mounted.current || !live || live.chapterId !== openChapterIdRef.current || live.view.isDestroyed ||
        !live.view.dom.isConnected || !textRegion.current?.contains(live.view.dom) || sessionRef.current ||
        historyOpen || lockedRef.current || live.composing || live.view.composing ||
        pendingRestores.current.has(live.chapterId) || binderPort.current?.isBusy()) return null;
    return live;
  }

  function setAppearanceSession(next: SettingsSession | null) {
    settingsSessionRef.current = next;
    setSettingsSession(next);
  }

  function openCommands(origin: HTMLElement | null) {
    if (settingsSessionRef.current) return false;
    const target = admittedSettingsEditor();
    const room = textRegion.current;
    if (!target || !room) return false;
    const title = chapterTitle.current;
    const anchor: SettingsAnchor = {
      chapterId: target.chapterId, title, view: target.view,
      label: title ? "Back to " + title + ", paragraph " + currentBlock(target.view) : "Back to text",
      doc: target.view.state.doc, selection: target.view.state.selection,
      scrollTop: room.scrollTop, origin,
    };
    setAppearanceSession({ mode: "commands", anchor });
    return true;
  }

  function chooseSettings() {
    const pending = settingsSessionRef.current;
    const live = admittedSettingsEditor();
    if (pending?.mode !== "commands" || live?.view !== pending.anchor.view) return false;
    appearancePreference.clearSuccess();
    // At narrow widths the existing Binder is a floating overlay; expose the Page
    // underneath it while leaving the Binder door available to reopen or navigate.
    if (window.innerWidth < 1024 && current.current) {
      current.current = false;
      setShown(false);
    }
    setAppearanceSession({ mode: "settings", anchor: pending.anchor });
    return true;
  }

  function dismissSettings() {
    const active = settingsSessionRef.current;
    if (!active) return;
    settingsReturn.current = active;
    setAppearanceSession(null);
  }

  useLayoutEffect(() => {
    if (settingsSession?.mode === "settings") {
      if (textRegion.current) textRegion.current.scrollTop = 0;
      return;
    }
    if (settingsSession) return;
    const back = settingsReturn.current;
    settingsReturn.current = null;
    if (!back || openChapterIdRef.current !== back.anchor.chapterId) return;
    const anchor = back.anchor;
    if (back.mode === "commands" && anchor.origin?.isConnected && !anchor.view.dom.contains(anchor.origin)) {
      anchor.origin.focus({ preventScroll: true });
      return;
    }
    const live = editorRef.current;
    if (live?.view === anchor.view && !live.view.isDestroyed && live.view.dom.isConnected) {
      if (live.view.state.doc === anchor.doc && !live.view.state.selection.eq(anchor.selection)) {
        live.view.dispatch(live.view.state.tr.setSelection(anchor.selection));
      }
      live.view.focus();
      if (textRegion.current) textRegion.current.scrollTop = anchor.scrollTop;
    } else {
      (commandsButton.current ?? door.current)?.focus({ preventScroll: true });
    }
  }, [settingsSession]);

  useEffect(() => {
    function commandKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || event.defaultPrevented || event.repeat || event.shiftKey ||
          event.altKey || event.ctrlKey === event.metaKey || event.isComposing || event.keyCode === 229) return;
      const origin = event.target instanceof HTMLElement ? event.target : null;
      if (!origin || !shellHost.current?.contains(origin)) return;
      if (origin.closest("input,select,textarea,button,[contenteditable]:not([contenteditable=false])") &&
          !editorRef.current?.view.dom.contains(origin)) return;
      if (openCommands(origin)) event.preventDefault();
    }
    window.addEventListener("keydown", commandKey);
    return () => window.removeEventListener("keydown", commandKey);
  });
  const bookAvailable = (bookId:string) => tree.books.some(book => book.id === bookId && ["planned","drafting","complete"].includes(book.status));
  const toolbarAdmission:ToolbarPullBackPort["availability"]=request=>{
    const live=editorRef.current,port=binderPort.current;
    if(!mounted.current||!port||sessionRef.current||settingsSessionRef.current||openChapterIdRef.current!==request.chapterId||
        live?.chapterId!==request.chapterId||live.view.isDestroyed||!live.view.dom.isConnected||!bookAvailable(request.bookId))return "unavailable";
    if(lockedRef.current||live.composing||live.view.composing||pendingRestores.current.has(request.chapterId))return "busy";
    return port.availability(request);
  };
  const startToolbarPullBack: ToolbarPullBackPort["dispatch"] = (request, acquireHold, finishHold) => {
    const admission=toolbarAdmission(request);
    if(admission!=="available")return admission;
    const live=editorRef.current!,port=binderPort.current!;
    const priorOrigin = toolbarOrigin.current;
    toolbarOrigin.current=request.chapterId;
    const accepted = port.dispatch(request, () => {
      if (!mounted.current || binderPort.current !== port || sessionRef.current || settingsSessionRef.current || lockedRef.current ||
          editorRef.current !== live || openChapterIdRef.current !== request.chapterId ||
          pendingRestores.current.has(request.chapterId) || !bookAvailable(request.bookId)) return false;
      return acquireHold();
    }, finishHold);
    if (accepted!=="available") toolbarOrigin.current=priorOrigin;
    return accepted;
  };
  const compareEditorAvailable = editor !== null && editor.chapterId === openChapterId
    && !editor.view.isDestroyed && editor.view.dom.isConnected && !locked && !editor.composing && !session && !settingsSession;

  const onLockChange = useCallback((value: boolean) => {
    lockedRef.current = value;
    setLocked(value);
  }, []);
  const onOpenChapter = useCallback((id: string, title?: string) => {
    if (lockedRef.current || openChapterIdRef.current === id) return;
    documentChanges.current++;
    sessionRef.current = null;
    returning.current = null;
    setSession(null);
    settingsSessionRef.current = null;
    settingsReturn.current = null;
    setSettingsSession(null);
    chapterTitle.current = title ?? "";
    openChapterIdRef.current = id;
    setOpenChapterId(id);
    onLockChange(false);
  }, [onLockChange]);
  const onChapterPullBackLanded = useCallback((chapterId: string) => {
    if (mounted.current && openChapterIdRef.current === chapterId) {
      setSyncRefreshToken((token) => token + 1);
      setPullBackMetadataToolbarOrigin(toolbarOrigin.current===chapterId);
      setPullBackMetadataToken(token=>token+1);
    }
  }, []);
  const onConfirmedPullBack=useCallback((seriesId:string,attempt:object)=>{
    if(mounted.current&&seriesId===toastSeries.current&&seriesId===tree.series.id)
      toasts.show(attempt,copy["binder.pullBackConfirmedToast"]);
  },[toasts,tree.series.id]);
  const onChapterRevisionEnded=useCallback((chapterId:string)=>{
    if(mounted.current&&openChapterIdRef.current===chapterId)setSyncRefreshToken(token=>token+1);
  },[]);
  const onWritten = useCallback(() => {
    setRefreshToken((token) => token + 1);
    setHistoryRefreshToken((token) => token + 1);
  }, []);
  const current = useRef(true);
  const door = useRef<HTMLButtonElement>(null);
  const binder = useRef<HTMLElement>(null);
  const binderId = useId();

  const toggleBinder = useCallback(() => {
    current.current = !current.current;
    if (!current.current && binder.current?.contains(document.activeElement)) {
      door.current?.focus();
    }
    setShown(current.current);
  }, []);

  function closeHistory() {
    setHistoryOpen(false);
    historyDoor.current?.focus();
  }

  function startRestore(chapterId: string): OnRestored {
    const changes = documentChanges.current;
    return (outcome) => {
      if (!mounted.current) return "kept";
      setRefreshToken((token) => token + 1);
      if (openChapterIdRef.current !== chapterId) return "kept";
      if (lockedRef.current || changes !== documentChanges.current || !outcome.draft_current) return "kept";

      setReload((previous) => ({ token: previous.token + 1, version: outcome.version_id }));
      return "applied";
    };
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (openChapterIdRef.current === null && !pageOwnsText() && event.code === "KeyS" && !event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey)) event.preventDefault();
      if (event.code === "Backslash" && event.shiftKey && (event.ctrlKey || event.metaKey) && !event.altKey) {
        event.preventDefault();
        toggleBinder();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pageOwnsText, toggleBinder]);

  return (
    <div ref={shellHost} className="ax-shell" data-surface="shell">
      <header className="ax-strip" data-region="top-strip">
        <span className="ax-wordmark" data-part="wordmark">
          <AxisMark />
          {copy["shell.wordmark"]}
        </span>
        <button
          className="ax-door"
          type="button"
          data-part="binder-door"
          aria-label={copy["shell.binderDoor"]}
          aria-pressed={shown}
          aria-controls={binderId}
          title={copy["shell.binderDoorHint"]}
          ref={door}
          onClick={toggleBinder}
        >
          <BinderGlyph />
          {shown && <span className="ax-door-underline" data-part="door-underline" aria-hidden="true" />}
        </button>
        {((admittedSettingsEditor() && !settingsSession) || settingsSession?.mode === "commands") &&
          <button ref={commandsButton} type="button" className="ax-button ax-button--quiet ax-commands-launch"
            aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={event => openCommands(event.currentTarget)}>
            Commands
          </button>}
        <button ref={padDoor} type="button" data-part="pad-door"
          className="ax-door ax-pad-door" aria-expanded={padOpen} aria-controls={padId}
          aria-disabled={settingsSession ? true : undefined} onClick={()=>{
            if (settingsSessionRef.current) return;
            if (padOpen) setPadSeries(null);
            else {
              closeCompare(false);
              setHistoryOpen(false);
              setPadSeries(tree.series.id);
            }
          }}>Pad{padOpen && <span className="ax-door-underline" aria-hidden="true" />}</button>
        {openChapterId !== null && <button ref={historyDoor} type="button" className="ax-history-door" data-part="history-door"
          aria-expanded={historyOpen} aria-disabled={settingsSession ? true : undefined} onClick={() => {
            if (settingsSessionRef.current) return;
            if (historyOpen) closeHistory();
            else {
              closeCompare(false);
              setPadSeries(null);
              setHistoryOpen(true);
            }
          }}>
          {copy["shell.historyDoor"]}
          {historyOpen && <span className="ax-history-door__underline" data-part="history-door-underline" aria-hidden="true" />}
        </button>}
      </header>
      <aside className="ax-binder-region" data-region="binder" aria-label={copy["shell.binderRegion"]}
        id={binderId} ref={binder} hidden={!shown}>
        <Binder portRef={binderPort} tree={tree} openChapterId={openChapterId} locked={locked} isLocked={() => lockedRef.current} visible={shown} onOpenChapter={onOpenChapter} includeOpenChapterTitle onChapterPullBackLanded={onChapterPullBackLanded} onConfirmedPullBack={onConfirmedPullBack} onChapterRevisionEnded={onChapterRevisionEnded} refreshToken={refreshToken} />
      </aside>
      <main ref={textRegion} className="ax-text-region" data-region="text" aria-label={copy["shell.textRegion"]}>
        {openChapterId !== null && <div id="axis-draft" data-part="draft-host" hidden={session !== null || settingsSession?.mode === "settings"}>
          <Draft key={openChapterId} chapterId={openChapterId} appearanceTheme={appearancePreference.theme} appearanceSize={appearancePreference.size}
            toolbarPullBackAvailable={binderPort.current !== null && !session} toolbarPullBackBookAvailable={bookAvailable} toolbarPullBackAdmission={toolbarAdmission}
            toolbarPullBackBusy={binderPort.current?.isBusy()} toolbarPullBackAutomatic={binderPort.current?.isToolbarAutomatic(openChapterId)}
            toolbarPullBackRestoreBusy={pendingRestores.current.has(openChapterId)} onToolbarPullBack={startToolbarPullBack} reloadToken={reload.token} restoredVersionId={reload.version}
            onDocumentChange={() => { documentChanges.current++; }} syncRefreshToken={syncRefreshToken} pullBackMetadataToken={pullBackMetadataToken} pullBackMetadataToolbarOrigin={pullBackMetadataToolbarOrigin} onLockChange={onLockChange} onWritten={onWritten}
            onEditorReady={view => onEditorReady(openChapterId, view)} onEditorDispose={onEditorDispose} pageOwnsText={pageOwnsText} fullscreenAction={fullscreen.action} />
        </div>}
        {session && <div key={session.launch} ref={pageHost} className="ax-compare-host ax-leaf" data-region="page" data-compare-entry="true"
          data-theme={appearance.theme} data-profile={appearance.profile}
          style={{ "--ax-page-size": appearancePreference.size + "px" } as CSSProperties} onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
            const target = event.target;
            if (target instanceof HTMLSelectElement && globalThis.CSS?.supports?.("selector(select:open)") && target.matches(":open")) return;
            event.preventDefault();
            closeCompare(true);
          }}>
          {(() => {
            const { full, compact } = compareReturnCaption(session.returnPlace);
            return <div className="ax-compare-host__header" data-return-caption={compact ? "named" : undefined}>
              <button type="button" data-part="compare-back" className="ax-compare-host__back" aria-label={full} onClick={() => closeCompare(true)}>
                <ChevronGlyph direction="left" size={16} />
                {compact ? <>
                  <span data-part="compare-back-full">{full}</span>
                  <span data-part="compare-back-compact">{compact.action}</span>
                </> : full}
              </button>
              {compact && <span data-part="compare-back-context" aria-hidden="true">{compact.chapter}</span>}
            </div>;
          })()}
          <ComparePage key={session.launch} chapterId={session.chapterId} versions={session.versions} a={session.a} b={session.b} headEnabled={session.headEnabled} />
        </div>}
        {settingsSession?.mode === "settings" && <SettingsPage chapterTitle={settingsSession.anchor.title}
          returnLabel={settingsSession.anchor.label} appearance={appearancePreference} onReturn={dismissSettings} />}
      </main>
      <p className="ax-shell__fullscreen-status" data-part="draft-fullscreen-status" role="status"
        aria-live="polite" aria-atomic="true" data-theme={appearancePreference.theme}>{fullscreen.notice}</p>
      {settingsSession?.mode === "commands" && <CommandsPalette onDismiss={dismissSettings} onSettings={chooseSettings} />}
      {historyOpen && openChapterId !== null &&
        <Drawer title={copy["history.title"]} onClose={closeHistory}>
          <History key={openChapterId} seriesId={tree.series.id} chapterId={openChapterId} refreshToken={historyRefreshToken + pullBackMetadataToken} locked={locked}
            onCompare={openCompare} onCompareHead={openCompareHead} compareEditorAvailable={compareEditorAvailable}
            pendingRestores={pendingRestores.current} onRestoreActivityChange={toolbarWake} isLocked={() => lockedRef.current} onRestoreStart={() => startRestore(openChapterId)} />
        </Drawer>}
      <CompletionToasts store={toasts} />
      <Pad key={tree.series.id} seriesId={tree.series.id} id={padId} open={padOpen}
        theme={appearancePreference.theme} onClose={()=>{setPadSeries(null);padDoor.current?.focus();}} />
    </div>
  );
}
