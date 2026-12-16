import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createChapter, listRevisionChapters, pullBackChapter, endChapterRevision } from "../api/endpoints";
import { ApiError } from "../api/http";
import type { BookRow, RevisionChapterListItem, PartRow } from "../api/types";
import { copy } from "../copy";
import { AxisMotif, ChevronGlyph } from "../glyphs";
import { canPullBack, canEndRevision, ChapterRow } from "./ChapterRow";
import { useOverlayExit } from "../shell/useOverlayExit";
import { fadeOutDriver } from "../shell/overlayExitMotion";
import { ChapterRangeContext } from "./chapterRange";
import { chapterRowName } from "./format";
import { usePartCatalogue } from "./parts";
import { PartControls } from "./PartControls";
import { PartReasonButton } from "./PartReasonButton";
import { ReasonTooltip } from "../components/ReasonTooltip";
import { getScopeConfirmReason } from "./scopeConfirmReason";

type ChapterList = { state: "loading" | "failed" } | { state: "ready"; items: RevisionChapterListItem[] };
type GroupState = { list: ChapterList; expanded: boolean; adding: boolean; addFailed: boolean; selectedId: string | null };
type Props = {
  book: BookRow; seriesId: string; ownerId: string; visible: boolean; initiallyExpanded: boolean; refreshers: Set<() => void>;
  openChapterId?: string | null; locked?: boolean; isLocked?: () => boolean; onOpenChapter?: (chapterId: string, title?: string) => void; includeOpenChapterTitle?: boolean;
  onChapterPullBackLanded?: (chapterId: string) => void; onConfirmedPullBack?: (seriesId:string,attempt:object)=>void; onChapterRevisionEnded?: (chapterId:string)=>void; refreshToken?: number;
};
export type ToolbarHoldOutcome = "not_dispatched" | "definite_refusal" | "possible_commit";
export type ToolbarPullBackRequest = { bookId: string; chapterId: string; activeId: string };
export type ToolbarAdmission = "available" | "stale_target" | "busy" | "unavailable";
export type ToolbarDispatch = ToolbarAdmission | "hold_refused";
export type ToolbarPullBackPort = {
  start(request: ToolbarPullBackRequest, acquireHold: () => boolean, finishHold: (outcome: ToolbarHoldOutcome) => void): boolean;
  availability(request:ToolbarPullBackRequest):ToolbarAdmission;
  dispatch(request:ToolbarPullBackRequest,acquireHold:()=>boolean,finishHold:(outcome:ToolbarHoldOutcome)=>void):ToolbarDispatch;
  isBusy(): boolean;
  subscribe(listener: () => void): () => void;
  isToolbarAutomatic(chapterId: string): boolean;
};
type Target = { bookId: string; chapterId: string };
type Attempt = Target & { active: string; phase: "posting" | "refreshing" | "settling" | "unsettled" | "checking"; uncertain: boolean;
  kind:"pull"|"end"; origin?:"binder"|"toolbar"; dispatched?:boolean; finishHold?: (outcome: ToolbarHoldOutcome) => void; revisionToken?:string; startSequence:number; epoch: number; initialOpen: string | null; focusRow: boolean; navigated?: boolean };
type Failure = { bookId: string; message: string };

function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export function refusal(error: unknown): { uncertain: boolean; message: string } {
  const message = copy["binder.pullBackFailed"];
  if (!(error instanceof ApiError)) return {uncertain:true,message};
  const details = error.details;
  const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
    record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value,key));
  if (error.status === 409 && error.code === "pull_back_conflict" && exact(details,["reason"])) {
    if (details.reason === "base_choice_required") return {uncertain:false,message:copy["binder.pullBackDivergent"]};
    if (details.reason === "released_book") return {uncertain:false,message:copy["binder.pullBackReleased"]};
    if (details.reason === "active_changed") return {uncertain:false,message:copy["binder.pullBackChanged"]};
  }
  const validation = error.status === 400 && error.code === "validation_failed" &&
    (details === null || (exact(details,["errors"]) && Array.isArray(details.errors) &&
      details.errors.every(e => exact(e,["path","message"]) && typeof e.path === "string" && typeof e.message === "string")));
  const definite = validation || (details === null && (
    (error.status === 401 && error.code === "auth_required") ||
    (error.status === 404 && error.code === "not_found") ||
    (error.status === 409 && error.code === "not_in_book") ||
    (error.status === 413 && error.code === "payload_too_large") ||
    (error.status === 415 && error.code === "unsupported_media_type")));
  return {uncertain:!definite,message};
}
function finishAutomatic(a: Attempt, outcome: ToolbarHoldOutcome) {
  const finish = a.finishHold;
  a.finishHold = undefined;
  finish?.(outcome);
}

function endRefusal(error:unknown):string|null {
  if(!(error instanceof ApiError))return null;
  if(error.status===409&&error.code==="end_revision_conflict"&&record(error.details)&&Object.keys(error.details).length===1){
    if(error.details.reason==="released_book")return copy["binder.endRevisionReleased"];
    if(error.details.reason==="active_changed")return copy["binder.endRevisionActiveChanged"];
    if(error.details.reason==="revision_changed")return copy["binder.endRevisionChanged"];
    return null;
  }
  if((error.status===400&&error.code==="validation_failed")||
    (error.status===401&&error.code==="auth_required")||
    (error.status===404&&error.code==="not_found")||
    (error.status===413&&error.code==="payload_too_large")||
    (error.status===415&&error.code==="unsupported_media_type")||
    (error.status===409&&error.code==="not_in_book"))return copy["binder.endRevisionFailed"];
  return null;
}

export function usePullBackController() {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const overlay = useOverlayExit<Target>(fadeOutDriver);
  const pending = useRef<Attempt | null>(null);
  const published = useRef<Attempt | null>(null);
  const listeners = useRef(new Set<() => void>()).current;
  const groups = useRef(new Map<string, {dispatch:ToolbarPullBackPort["dispatch"]; availability:ToolbarPullBackPort["availability"]; hasChapter:(chapterId:string)=>boolean}>()).current;
  const port: ToolbarPullBackPort = useRef<ToolbarPullBackPort>({
    start(request, acquireHold, finishHold) {
      return port.dispatch(request,acquireHold,finishHold)==="available";
    },
    availability(request) {
      if (!mounted.current || typeof request.bookId !== "string" || request.bookId.length !== 15 ||
          typeof request.chapterId !== "string" || request.chapterId.length !== 15 || typeof request.activeId !== "string" || request.activeId.length !== 16 ||
          !/^bk_[0-9a-f]{12}$/.test(request.bookId) || !/^ch_[0-9a-f]{12}$/.test(request.chapterId) ||
          !/^ver_[0-9a-f]{12}$/.test(request.activeId)) return "unavailable";
      if(pending.current)return "busy";
      for (const [bookId, group] of groups) if (bookId !== request.bookId && group.hasChapter(request.chapterId)) return "unavailable";
      return groups.get(request.bookId)?.availability(request) ?? "unavailable";
    },
    dispatch(request,acquireHold,finishHold) {
      const admission=port.availability(request);
      return admission==="available" ? groups.get(request.bookId)?.dispatch(request,acquireHold,finishHold)??"unavailable" : admission;
    },
    isBusy: () => mounted.current && pending.current !== null,
    subscribe(listener) { if (!mounted.current) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    isToolbarAutomatic(chapterId) {
      const a = published.current;
      return mounted.current && a?.origin === "toolbar" && !!a.finishHold && a.chapterId === chapterId &&
        (a.phase === "posting" || a.phase === "settling");
    }
  }).current;
  const menu = useRef<Target | null>(null);
  const epoch = useRef(0);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (pending.current) finishAutomatic(pending.current,pending.current.dispatched?"possible_commit":"not_dispatched"); pending.current = null; published.current = null; listeners.clear(); menu.current = null; epoch.current++; };
  }, []);
  const closeMenu = useCallback(() => { menu.current = null; if (mounted.current) overlay.close(); }, [overlay.close]);
  const disposeMenu = useCallback(() => { menu.current = null; overlay.dispose(); }, [overlay.dispose]);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const target = menu.current;
      const element = event.target;
      if (!target || !(element instanceof Element)) return;
      const row = element.closest('[data-part="chapter"]');
      if (row?.getAttribute("data-chapter-id") === target.chapterId && element.closest('[data-part="chapter-menu"],[data-part="chapter-menu-trigger"]')) return;
      closeMenu();
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [closeMenu]);
  function change(a: Attempt | null) {
    pending.current = a; published.current = a ? {...a} : null;
    if (mounted.current) { setAttempt(published.current); listeners.forEach(listener => listener()); }
  }
  return {
    attempt, pending, port, groups,
    notifyAvailability() { if(mounted.current && !pending.current) listeners.forEach(listener=>listener()); },
    reserved: () => pending.current !== null && published.current === null, failure, setFailure, menuTarget: overlay.current?.phase === "open" ? overlay.current.payload : null, overlay, menu, epoch, mounted,
    openMenu(target: Target) {
      if (menu.current?.bookId === target.bookId && menu.current.chapterId === target.chapterId) return;
      epoch.current++;
      menu.current = target; overlay.show(target.bookId+":"+target.chapterId,target);
    },
    closeMenu, disposeMenu,
    begin(a: Attempt) { if (!mounted.current || pending.current) return false; setFailure(null); change(a); return true; },
    change,
    end(a: Attempt) { if (pending.current === a) { finishAutomatic(a,a.dispatched?"possible_commit":"not_dispatched"); change(null); } },
  };
}
export const PullBackContext = createContext<ReturnType<typeof usePullBackController> | null>(null);

export function BookGroup({ book, seriesId, ownerId, visible, initiallyExpanded, refreshers, openChapterId = null, locked = false, isLocked, onOpenChapter, includeOpenChapterTitle = false, onChapterPullBackLanded = () => {}, onConfirmedPullBack, onChapterRevisionEnded = () => {}, refreshToken = 0 }: Props) {
  const pullBack = useContext(PullBackContext);
  if (!pullBack) throw new Error("BookGroup requires its Binder controller");
  const controller = useRef(pullBack); controller.current = pullBack;
  const range = useContext(ChapterRangeContext);
  const rangeRef = useRef(range); rangeRef.current = range;
  const [view, setView] = useState<GroupState>({list:{state:"loading"}, expanded:initiallyExpanded, adding:false, addFailed:false, selectedId:null});
  const current = useRef(view);
  const latestRead = useRef(0);
  const generation = useRef(0);
  const admitted = useRef<{sequence:number;items:RevisionChapterListItem[]}|null>(null);
  const invalidThrough = useRef(0);
  const mounted = useRef(false);
  const previousToken = useRef(refreshToken);
  const pendingRefresh = useRef(false);
  const actions = useRef({locked,isLocked,onOpenChapter,openChapterId,onChapterPullBackLanded,onChapterRevisionEnded,status:book.status});
  if (actions.current.openChapterId !== openChapterId) pullBack.epoch.current++;
  actions.current = {locked,isLocked,onOpenChapter,openChapterId,onChapterPullBackLanded,onChapterRevisionEnded,status:book.status};
  const group = useRef<HTMLLIElement>(null);
  const chapterList = useRef<HTMLOListElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const focusAfterRead = useRef<{id:string|null; previous:Element|null} | null>(null);
  const partRowId = useId(), collapseReasonId = useId(), discardReasonId = useId();
  const rangeId = useId(), rangeHeadingId = useId(), rangeStartId = useId(), rangeEndId = useId();
  const rangeOpener = useRef<HTMLButtonElement>(null);
  const rangeSection = useRef<HTMLElement>(null);
  const rangeStart = useRef<HTMLSelectElement>(null);
  const rangeRefresh = useRef<HTMLButtonElement>(null);
  const rangeConfirm = useRef<HTMLButtonElement>(null);
  const rangeConfirmReasonId = useId(), bookConfirmReasonId = useId();
  const focusRangeStart = useRef(false);
  const lastRangeFocus = useRef<HTMLElement|null>(null);
  const activeRange = range?.state?.bookId === book.id ? range.state : null;

  const partScopeId=useId(), partHeadingId=useId();
  const partClear=useRef<HTMLButtonElement>(null);
  const confirmPartFocused=useRef(false);
  const bookScopeId = useId(), bookHeadingId = useId();
  const bookOpener = useRef<HTMLButtonElement>(null);
  const bookSection = useRef<HTMLElement>(null);
  const bookConfirm = useRef<HTMLButtonElement>(null);
  const bookRefresh = useRef<HTMLButtonElement>(null);
  const focusBookConfirm = useRef(false);
  const lastBookFocus = useRef<HTMLElement|null>(null);
  const activeBook = range?.bookState?.bookId === book.id ? range.bookState : null;

  function focusBookOrigin() {
    (bookOpener.current?.isConnected ? bookOpener.current
      : toggleButton.current?.isConnected ? toggleButton.current
      : document.querySelector<HTMLButtonElement>('[data-part="binder-door"]'))?.focus();
  }
  function currentBookIds(): string[] | null {
    const live = current.current;
    if (!rangeRef.current?.scopeVisible || !mounted.current || !live.expanded || live.list.state !== "ready") return null;
    return live.list.items.map(row => row.id);
  }
  function clearBook(returnFocus = true) {
    focusBookConfirm.current = false;
    if (returnFocus) focusBookOrigin();
    rangeRef.current?.clear(book.id);
  }
  function openBook() {
    const ctl = rangeRef.current, ids = currentBookIds();
    if (!ctl || !ids) return;
    if (ctl.bookState?.bookId === book.id) { clearBook(); return; }
    controller.current.disposeMenu();
    focusBookConfirm.current = true;
    ctl.openBook(book.id,ids);
  }
  function confirmBook() {
    const ids = currentBookIds();
    if (ids) void rangeRef.current?.confirmBook(book.id,ids);
  }
  useLayoutEffect(() => {
    if (activeBook && focusBookConfirm.current && bookConfirm.current) {
      focusBookConfirm.current = false;
      bookConfirm.current.focus();
    }
    if (activeBook?.phase === "changed") {
      const previous = lastBookFocus.current;
      if (previous && !previous.isConnected && document.activeElement === document.body) bookRefresh.current?.focus();
    }
    if (!activeBook) { lastBookFocus.current = null; focusBookConfirm.current = false; }
  }, [activeBook]);

  function focusOrigin(opener = true) {
    const button = opener && rangeOpener.current?.isConnected ? rangeOpener.current
      : toggleButton.current?.isConnected ? toggleButton.current
      : document.querySelector<HTMLButtonElement>('[data-part="binder-door"]');
    button?.focus();
  }
  function clearRangeForList() {
    focusRangeStart.current = false;
    focusBookConfirm.current = false;
    if (rangeSection.current?.contains(document.activeElement) || rangeOpener.current === document.activeElement ||
        bookSection.current?.contains(document.activeElement) || bookOpener.current === document.activeElement)
      focusOrigin(false);
    rangeRef.current?.clear(book.id);
  }
  function currentRangeIds(): string[] | null {
    const live = current.current;
    if (!mounted.current || !live.expanded || live.list.state !== "ready" || live.list.items.length === 0) return null;
    return live.list.items.map(row => row.id);
  }
  function clearRange(returnFocus = true) {
    focusRangeStart.current = false;
    if (returnFocus) focusOrigin();
    rangeRef.current?.clear(book.id);
  }
  function openRange() {
    const ctl = rangeRef.current, ids = currentRangeIds();
    if (!ctl || !ids) return;
    if (ctl.state?.bookId === book.id) { clearRange(); return; }
    controller.current.disposeMenu();
    focusRangeStart.current = true;
    ctl.open(book.id,ids,current.current.selectedId);
  }
  function changeRangeEndpoint(which: "start"|"end", id: string) {
    const ids = currentRangeIds();
    if (ids) rangeRef.current?.setEndpoint(book.id,which,id,ids);
  }
  function confirmRange() {
    const ids = currentRangeIds();
    if (ids) void rangeRef.current?.confirm(book.id,ids);
  }
  useLayoutEffect(() => {
    if (activeRange && focusRangeStart.current && rangeStart.current) {
      focusRangeStart.current = false;
      rangeStart.current.focus();
    }
    if (activeRange?.phase === "changed") {
      const previous = lastRangeFocus.current;
      if (previous && !previous.isConnected && document.activeElement === document.body) rangeRefresh.current?.focus();
    }
  }, [activeRange]);
  useLayoutEffect(() => () => {
    if (rangeSection.current?.contains(document.activeElement) || rangeOpener.current === document.activeElement ||
        bookSection.current?.contains(document.activeElement) || bookOpener.current === document.activeElement ||
        (group.current?.contains(document.activeElement)&&document.activeElement?.closest('[data-part="parts"],[data-part="part"]')))
      document.querySelector<HTMLButtonElement>('[data-part="binder-door"]')?.focus();
    rangeRef.current?.clear(book.id);
  }, [book.id]);


  function rowOpen(id: string | null) {
    if (id === null || !current.current.expanded) return null;
    return Array.from(chapterList.current?.querySelectorAll<HTMLButtonElement>('[data-part="chapter-open"]') ?? [])
      .find(button => button.parentElement?.dataset.chapterId === id && !button.closest("[hidden]")) ?? null;
  }
  useLayoutEffect(() => {
    const target = focusAfterRead.current; focusAfterRead.current = null;
    if (!target || (document.activeElement !== document.body && document.activeElement !== target.previous)) return;
    (rowOpen(target.id) ?? toggleButton.current ?? document.querySelector<HTMLButtonElement>('[data-part="binder-door"]'))?.focus();
  });

  const update = useCallback((patch: Partial<GroupState>) => {
    current.current = { ...current.current, ...patch }; setView(current.current);
  }, []);
  function choose(chapterId: string) {
    if (current.current.expanded && current.current.list.state === "ready" && current.current.list.items.some(item => item.id === chapterId)) update({selectedId:chapterId});
  }
  function liveLocked() { return actions.current.isLocked?.() ?? actions.current.locked; }
  function navigate(chapterId: string) {
    const a=actions.current;
    if (liveLocked() || controller.current.reserved() || a.openChapterId === chapterId || !a.onOpenChapter) return;
    controller.current.epoch.current++;
    if (!includeOpenChapterTitle) { a.onOpenChapter(chapterId); return; }
    const list = current.current.list;
    const title = list.state === "ready" ? list.items.find(item => item.id === chapterId)?.title : null;
    a.onOpenChapter(chapterId, title?.trim() || undefined);
  }

  function applyLanding(a: Attempt) {
    const ctl=controller.current;
    if (!mounted.current || !ctl.mounted.current || ctl.pending.current !== a) return;
    if(a.kind==="end"){ actions.current.onChapterRevisionEnded(a.chapterId); return; }
    actions.current.onChapterPullBackLanded(a.chapterId);
    onConfirmedPullBack?.(seriesId,a);
    const live=actions.current;
    if (a.origin !== "toolbar" && current.current.expanded && !liveLocked() && live.openChapterId !== a.chapterId &&
        live.openChapterId === a.initialOpen && ctl.epoch.current === a.epoch && live.onOpenChapter) { a.navigated=true; navigate(a.chapterId); }
  }

  function liveAttempt(a:Attempt){
    const ctl=controller.current;
    return mounted.current && ctl.mounted.current && ctl.pending.current===a;
  }

  function finishEvidence(a:Attempt,items:RevisionChapterListItem[]|null) {
    if(!liveAttempt(a))return;
    const ctl=controller.current;
    const automatic = a.phase === "settling" && !!a.finishHold;
    if (automatic) finishAutomatic(a, a.uncertain ? "possible_commit" : "definite_refusal");
    if (automatic && items !== null) ctl.change(a);
    if(items===null){
      if(a.phase==="refreshing"){ctl.end(a);return;}
      a.phase="unsettled";ctl.change(a);
      if(a.kind==="end")ctl.setFailure({bookId:book.id,message:copy["binder.endRevisionUnconfirmed"]});
      return;
    }
    const focused=document.activeElement;
    const check=group.current?.querySelector('[data-part="pull-back-check"]');
    const item=items.find(x=>x.id===a.chapterId);
    if(a.kind==="end"){
      let message:string|null=copy["binder.endRevisionFailed"];
      if(item){
        if(item.active_version_id!==a.active)message=copy["binder.endRevisionActiveChanged"];
        else if(item.revision_token===a.revisionToken)message=copy["binder.endRevisionStillMarked"];
        else if(item.revision_token!==null)message=copy["binder.endRevisionChanged"];
        else if(item.sync.state==="in_book"||item.sync.state==="edited")message=null;
      }
      ctl.setFailure(message===null?null:{bookId:book.id,message});
      if(message===null)applyLanding(a);
    }else{
      const landed=a.phase!=="refreshing" && a.uncertain && item?.active_version_id===a.active && item.sync.state==="being_revised";
      if(landed){ctl.setFailure(null);applyLanding(a);}
    }
    if(a.navigated)focusAfterRead.current=null;
    else if(check && focused===check)focusAfterRead.current={id:items.some(x=>x.id===a.chapterId)?a.chapterId:null,previous:focused};
    ctl.end(a);
  }

  const read = useCallback(async (blocking:boolean,write?:{failed:boolean;previousCount:number},forAttempt?:Attempt) => {
    const number=++latestRead.current;
    const cut=generation.current;
    if(blocking){
      if(group.current?.contains(document.activeElement)&&document.activeElement?.closest('[data-part="parts"],[data-part="part"]')) toggleButton.current?.focus();
      clearRangeForList();update({list:{state:"loading"}});
    }
    let items:RevisionChapterListItem[]|null=null;
    try{items=(await listRevisionChapters(book.id)).chapters;}catch{/* Preserve last admitted rows for a silent read. */}
    if(!mounted.current)return;
    const ctl=controller.current;
    const previous=current.current;
    const visible=previous.expanded && cut===generation.current && number>invalidThrough.current
      && number>=(admitted.current?.sequence??0) && (Boolean(write)||!previous.adding);
    if(items!==null && visible){
      const nextSelected=items.some(x=>x.id===previous.selectedId)?previous.selectedId:
        items.some(x=>x.id===actions.current.openChapterId)?actions.current.openChapterId:items[0]?.id??null;
      const focused=document.activeElement;
      const row=focused?.closest('[data-part="chapter"]');
      const rowId=row?.getAttribute("data-chapter-id");
      const focusedHere=!!(row&&chapterList.current?.contains(row));
      const target=ctl.overlay.current?.payload;
      if(target?.bookId===book.id&&!items.some(x=>x.id===target.chapterId))ctl.disposeMenu();
      const nextRow=items.find(x=>x.id===rowId);
      if(focusedHere&&(!nextRow||(focused?.matches('[data-part="chapter-pull-back"]')&&(!canPullBack(nextRow)||actions.current.status==="released")))){
        focusAfterRead.current={id:nextRow?.id??nextSelected,previous:focused};
      }
      const old=previous.list;
      const addFailed=write?write.failed&&items.length<=write.previousCount:
        previous.addFailed&&(old.state==="ready"?items.length<=old.items.length:items.length===0);
      if (!items.length && (rangeSection.current?.contains(document.activeElement) || rangeOpener.current === document.activeElement)) focusOrigin(false);
      rangeRef.current?.admitList(book.id,items.map(row=>row.id));
      const openId=actions.current.openChapterId;
      const signature=(rows:RevisionChapterListItem[]|undefined)=>{
        const open=rows?.find(row=>row.id===openId);
        return open ? [open.active_version_id,canPullBack(open)].join(":") : null;
      };
      const changed=signature(admitted.current?.items)!==signature(items);
      admitted.current={sequence:number,items};
      update({list:{state:"ready",items},adding:false,addFailed,selectedId:nextSelected});
      if(changed)ctl.notifyAvailability();
    }else if(items===null&&visible&&(blocking||write)&&number===latestRead.current){
      const focused=document.activeElement;
      if(group.current?.contains(focused)&&focused?.closest('[data-part="parts"],[data-part="part"]'))toggleButton.current?.focus();
      else if(chapterList.current?.contains(focused))focusAfterRead.current={id:null,previous:focused};
      if(ctl.overlay.current?.payload.bookId===book.id)ctl.disposeMenu();
      clearRangeForList();
      update({list:{state:"failed"},adding:false,addFailed:false,selectedId:null});
    }else if(write&&previous.adding){
      update({adding:false});
    }
    if(forAttempt&&liveAttempt(forAttempt)){
      const later=admitted.current;
      if (forAttempt.kind === "end") {
        // Visible-list generation and command evidence have separate lifetimes.
        // A selected settlement read survives collapsing its originating Book.
        const usable = (sequence:number) =>
          sequence > invalidThrough.current && sequence > forAttempt.startSequence;
        finishEvidence(forAttempt,later && later.sequence > number && usable(later.sequence) ? later.items :
          usable(number) ? items : null);
      } else {
        finishEvidence(forAttempt,later&&later.sequence>number?later.items:items);
      }
    }
  },[book.id,update]);

  useEffect(() => {
    mounted.current=true;
    function refresh() {
      const {expanded,adding,list}=current.current;
      if (expanded && !adding && list.state!=="loading") void read(list.state!=="ready");
    }
    refreshers.add(refresh);
    if (current.current.expanded) void read(true);
    return () => {
      mounted.current=false; latestRead.current++; generation.current++; refreshers.delete(refresh);
      const ctl=controller.current;
      if (ctl.overlay.current?.payload.bookId===book.id) ctl.disposeMenu();
      const a=ctl.pending.current;
      if (a?.bookId===book.id) ctl.end(a);
    };
  }, [book.id,read,refreshers]);

  useEffect(() => {
    if (previousToken.current===refreshToken) return;
    previousToken.current=refreshToken;
    const {expanded,adding,list}=current.current;
    if (!expanded || list.state==="loading" ||
        (list.state==="ready" && list.items.length===0 && !rangeRef.current?.hasBookScope(book.id))) return;
    if (adding) {pendingRefresh.current=true;return;}
    void read(list.state!=="ready");
  }, [refreshToken,read]);

  function toggle() {
    const expanded=!current.current.expanded, ctl=controller.current;
    generation.current++;
    if (!expanded) {
      clearRangeForList();
      if (group.current?.querySelector('[data-part="chapters"]')?.contains(document.activeElement)) {
        toggleButton.current?.focus();
      }
      if (ctl.overlay.current?.payload.bookId===book.id) ctl.disposeMenu();
      update({expanded,selectedId:null}); return;
    }
    const list=current.current.list;
    const selectedId=list.state==="ready" ? (list.items.find(x=>x.id===actions.current.openChapterId)?.id ?? list.items[0]?.id ?? null) : null;
    update({expanded,selectedId});
    if (!current.current.adding && !(ctl.pending.current?.bookId===book.id && ["unsettled","checking","settling"].includes(ctl.pending.current.phase))) {
      void read(list.state!=="ready");
    }
  }

  async function addChapter(first: boolean) {
    const {expanded,adding,list}=current.current;
    if (!expanded || adding || liveLocked() || controller.current.reserved() || list.state!=="ready" || (list.items.length===0)!==first) return;
    const previousCount=list.items.length;
    latestRead.current++;
    update({adding:true,addFailed:false});
    let failed=false,created;
    try {created=await createChapter(book.id,"");} catch {failed=true;}
    if (!mounted.current) return;
    if (created) navigate(created.chapter.id);
    // The D30 empty-Book scope must see the admitted post-Add membership.
    // Keep the inherited blocking reconciliation for an unselected empty Book;
    // with a live scope use the same write reconciliation without discarding it.
    await read(first && !rangeRef.current?.hasBookScope(book.id),{failed,previousCount});
    if (!mounted.current || !pendingRefresh.current) return;
    pendingRefresh.current=false;
    const state=current.current;
    if (state.expanded && state.list.state!=="loading") void read(state.list.state!=="ready");
  }

  async function pullBackItem(item: RevisionChapterListItem, fromMenu: boolean) {
    const ctl=controller.current, live=actions.current, list=current.current.list;
    const actual=list.state==="ready"?list.items.find(x=>x.id===item.id):undefined;
    if (!mounted.current || !current.current.expanded || liveLocked() || live.status==="released" || !actual || !canPullBack(actual) || actual.active_version_id===null || (fromMenu && (ctl.menu.current?.bookId!==book.id || ctl.menu.current.chapterId!==actual.id))) return;
    const a:Attempt={bookId:book.id,chapterId:actual.id,active:actual.active_version_id,kind:"pull",origin:"binder",startSequence:latestRead.current,phase:"posting",uncertain:false,
      epoch:ctl.epoch.current,initialOpen:live.openChapterId,focusRow:fromMenu};
    if (!ctl.begin(a)) return;
    if (fromMenu) rowOpen(actual.id)?.focus();
    ctl.closeMenu();
    await dispatchPullBack(a);
  }

  async function dispatchPullBack(a: Attempt) {
    const ctl=controller.current;
    try {
      const result=await pullBackChapter(a.chapterId,a.active);
      if (result.chapter.book_id!==book.id) throw new ApiError(200,"unreadable");
    } catch(error) {
      if (!mounted.current || !ctl.mounted.current || ctl.pending.current!==a) return;
      const {message,uncertain}=refusal(error);
      a.uncertain=uncertain;a.phase="settling";
      ctl.setFailure({bookId:book.id,message});ctl.change(a);
      await read(false,undefined,a);
      return;
    }
    if (!mounted.current || !ctl.mounted.current || ctl.pending.current!==a) return;
    finishAutomatic(a,"possible_commit");
    a.phase="refreshing";ctl.change(a);
    applyLanding(a);
    if (current.current.expanded) await read(false,undefined,a);
    else ctl.end(a);
  }

  const toolbarAvailability=useRef<ToolbarPullBackPort["availability"]>(()=>"unavailable");
  toolbarAvailability.current=request=>{
    const ctl=controller.current,live=actions.current;
    if(!mounted.current||!ctl.mounted.current||request.bookId!==book.id||
        live.openChapterId!==request.chapterId||!["planned","drafting","complete"].includes(live.status))return "unavailable";
    if(ctl.pending.current||liveLocked())return "busy";
    const row=admitted.current?.items.find(x=>x.id===request.chapterId);
    if(row&&row.active_version_id!==request.activeId)return "stale_target";
    if(row&&!canPullBack(row))return "unavailable";
    if(!row&&current.current.expanded)return "unavailable";
    return "available";
  };
  const dispatchToolbar = useRef<ToolbarPullBackPort["dispatch"]>(()=>"unavailable");
  dispatchToolbar.current = (request, acquireHold, finishHold) => {
    const ctl = controller.current, live = actions.current;
    const admission=toolbarAvailability.current(request);
    if(admission!=="available")return admission;
    const a: Attempt = {bookId:book.id,chapterId:request.chapterId,active:request.activeId,
      kind:"pull",origin:"toolbar",startSequence:latestRead.current,phase:"posting",uncertain:false,
      epoch:ctl.epoch.current,initialOpen:live.openChapterId,focusRow:false,finishHold};
    ctl.pending.current = a;
    let acquired = false;
    try { acquired = acquireHold(); } catch { /* roll back the private reservation */ }
    if (!acquired || !liveAttempt(a)) {
      finishAutomatic(a,"not_dispatched");
      if (ctl.pending.current === a) ctl.pending.current = null;
      return "hold_refused";
    }
    a.dispatched = true;
    ctl.setFailure(null);
    ctl.change(a);
    void dispatchPullBack(a);
    return "available";
  };
  useLayoutEffect(() => {
    const groups = controller.current.groups;
    const dispatch: ToolbarPullBackPort["dispatch"] = (...args) => dispatchToolbar.current(...args);
    const availability:ToolbarPullBackPort["availability"]=request=>toolbarAvailability.current(request);
    const entry = {dispatch,availability,hasChapter:(chapterId:string)=>admitted.current?.items.some(row=>row.id===chapterId)??false};
    groups.set(book.id,entry);
    return () => { if (groups.get(book.id) === entry) groups.delete(book.id); };
  },[book.id]);

  async function endRevisionItem(item:RevisionChapterListItem) {
    const ctl=controller.current, live=actions.current, list=current.current.list;
    const actual=list.state==="ready"?list.items.find(x=>x.id===item.id):undefined;
    if(!mounted.current||!current.current.expanded||liveLocked()||live.status==="released"||!actual||
      !canEndRevision(actual)||actual.active_version_id===null||actual.revision_token===null||
      actual.active_version_id!==item.active_version_id||actual.revision_token!==item.revision_token||
      ctl.menu.current?.bookId!==book.id||ctl.menu.current.chapterId!==actual.id)return;
    const a:Attempt={kind:"end",bookId:book.id,chapterId:actual.id,active:actual.active_version_id,revisionToken:actual.revision_token,
      startSequence:latestRead.current,phase:"posting",uncertain:false,epoch:ctl.epoch.current,initialOpen:live.openChapterId,focusRow:true};
    if(!ctl.begin(a))return;
    rowOpen(actual.id)?.focus();
    ctl.closeMenu();
    ctl.setFailure({bookId:book.id,message:copy["binder.endingRevision"]});
    try{
      const result=await endChapterRevision(a.chapterId,book.id,{expected_active_version_id:a.active,expected_revision_token:actual.revision_token});
      if(!liveAttempt(a))return;
      const currentController=controller.current;
      invalidThrough.current=Math.max(invalidThrough.current,latestRead.current);
      const liveList=current.current.list;
      const replace=(items:RevisionChapterListItem[])=>items.map(row=>
        row.id===a.chapterId&&row.active_version_id===a.active&&row.revision_token===a.revisionToken?
          {...row,sync:result.sync,revision_token:null}:row);
      if(admitted.current)admitted.current={...admitted.current,items:replace(admitted.current.items)};
      if(liveList.state==="ready")update({list:{state:"ready",items:replace(liveList.items)}});
      currentController.setFailure(null);
      applyLanding(a);
      currentController.end(a);
      // A concurrent explicit scope refresh may have replaced the ready list
      // with a blocking read. The completion fence invalidated that read, so
      // replace it rather than leaving an expanded Book permanently loading.
      // Ordinary End success with an admitted ready list still makes no GET.
      if(current.current.expanded && current.current.list.state==="loading") void read(true);
    }catch(error){
      if(!liveAttempt(a))return;
      const currentController=controller.current;
      const message=endRefusal(error);
      if(message!==null){
        currentController.setFailure({bookId:book.id,message});
        currentController.end(a);
        if(current.current.expanded)await read(false);
      }else{
        a.uncertain=true;a.phase="settling";
        currentController.setFailure({bookId:book.id,message:copy["binder.checkingEndRevision"]});
        currentController.change(a);
        await read(false,undefined,a);
      }
    }
  }

  function checkAgain() {
    const ctl=controller.current,a=ctl.pending.current;
    if (!mounted.current || a?.bookId!==book.id || a.phase!=="unsettled") return;
    a.phase="checking";ctl.change(a);
    if(a.kind==="end")ctl.setFailure({bookId:book.id,message:copy["binder.checkingEndRevision"]});
    void read(false,undefined,a);
  }

  const {list,expanded,adding,addFailed,selectedId}=view;
  const state=list.state==="ready"&&list.items.length===0?"empty":list.state;
  const rangeEligible = !!range && expanded && list.state === "ready" && list.items.length > 0;
  const visibleRange = rangeEligible ? activeRange : null;
  const rangeStatus = visibleRange === null ? null : visibleRange.phase === "editing"
    ? copy["binder.range.candidateCount"](visibleRange.expectedIds.length)
    : visibleRange.phase === "confirmed"
      ? copy["binder.range.selectedCount"](visibleRange.confirmed!.chapter_ids.length)
      : copy[`binder.range.${visibleRange.phase}`];
  const bookEligible = !!range?.scopeVisible && expanded && list.state === "ready";
  const visibleBook = bookEligible ? activeBook : null;
  const rangeReason = getScopeConfirmReason("range",visibleRange?.phase);
  const bookReason = getScopeConfirmReason("book",visibleBook?.phase);
  const bookStatus = visibleBook === null ? null : visibleBook.phase === "editing"
    ? copy["binder.bookScope.candidateCount"](visibleBook.expectedIds.length)
    : visibleBook.phase === "confirmed"
      ? copy["binder.bookScope.selectedCount"](visibleBook.confirmed!.chapter_ids.length)
      : copy[`binder.bookScope.${visibleBook.phase}`];
  const bookMemberIds = new Set(visibleBook?.phase === "confirmed" ? visibleBook.confirmed?.chapter_ids
    : visibleBook?.phase === "changed" ? [] : visibleBook?.expectedIds);
  const rangeMemberIds = new Set(visibleRange?.phase === "confirmed" ? visibleRange.confirmed?.chapter_ids
    : visibleRange?.phase === "changed" ? [] : visibleRange?.expectedIds);
  const pending=pullBack.attempt;
  const parts = usePartCatalogue({bookId:book.id, seriesId, ownerId, active:visible&&expanded,
    ids:list.state==="ready"?list.items.map(row=>row.id):null,
    busy:adding||locked||pending!==null,
    isBusy:()=>liveLocked()||current.current.adding||controller.current.pending.current!==null,
    getRange:()=>rangeRef.current?.getConfirmed()??null,
    scopeActive:!!(visibleRange||visibleBook), root:group, bookToggle:toggleButton});
  const visiblePart=visible && expanded && range?.scopeVisible && range.partState?.bookId === book.id
    ? range.partState : null;
  const partStatus=visiblePart === null ? null : visiblePart.phase === "editing"
    ? copy["binder.partScope.candidateCount"](visiblePart.expectedIds.length)
    : visiblePart.phase === "confirmed"
      ? copy["binder.partScope.selectedCount"](visiblePart.confirmed!.chapter_ids.length)
      : copy[`binder.partScope.${visiblePart.phase}`];
  const catalogue=parts.catalogue;
  const partMemberIds=new Set(visiblePart?.phase === "changed" ? [] : visiblePart?.expectedIds);
  useLayoutEffect(()=>{
    if (!visible || !expanded || list.state !== "ready" || !catalogue) return;
    rangeRef.current?.admitPartCatalogue(book.id,list.items.map(item=>item.id),catalogue);
  },[visible,expanded,book.id,list,catalogue]);
  useLayoutEffect(()=>{
    if (visiblePart?.phase === "changed" && confirmPartFocused.current) {
      confirmPartFocused.current=false;
      if (document.activeElement === document.body) partClear.current?.focus();
    } else if (!visiblePart) confirmPartFocused.current=false;
  },[visiblePart?.phase]);
  function clearPart(partId:string) {
    const header=Array.from(chapterList.current?.querySelectorAll<HTMLElement>('[data-part="part"]')??[])
      .find(el=>el.dataset.partId===partId);
    const opener=header?.querySelector<HTMLButtonElement>('[data-part="select-part"]');
    rangeRef.current?.clear(book.id);
    (opener?.isConnected ? opener : toggleButton.current)?.focus();
  }

  const memberPart = new Map<string,PartRow>();
  const partMembers = new Map<string,RevisionChapterListItem[]>();
  const firstParts = new Map<string,PartRow>();
  if(parts.catalogue&&list.state==="ready"){
    for(const p of parts.catalogue.parts){
      const first=parts.catalogue.chapter_ids.indexOf(p.first_chapter_id),last=parts.catalogue.chapter_ids.indexOf(p.last_chapter_id);
      const members=list.items.slice(first,last+1);
      firstParts.set(p.first_chapter_id,p);partMembers.set(p.id,members);
      for(const item of members)memberPart.set(item.id,p);
    }
  }
  const desiredHidden=new Set<string>();
  if(!parts.scopeActive)for(const [id,part] of memberPart)if(part.collapsed)desiredHidden.add(id);
  const [admittedHidden,setAdmittedHidden]=useState<Set<string>>(()=>new Set());
  const desiredKey=JSON.stringify([...desiredHidden]);
  const hidden=(id:string)=>desiredHidden.has(id)&&admittedHidden.has(id);
  function partToggle(id:string){
    return Array.from(chapterList.current?.querySelectorAll<HTMLElement>('[data-part="part"]')??[])
      .find(el=>el.dataset.partId===id)?.querySelector<HTMLButtonElement>('[data-part="part-toggle"]')??null;
  }
  function focusVisible(direction:number,index:number){
    if(list.state!=="ready")return;
    for(let n=index+direction;n>=0&&n<list.items.length;n+=direction){
      const candidate=rowOpen(list.items[n].id);
      if(candidate){candidate.focus();return;}
    }
  }
  const partReasonGroup=useId();
  const partReasonsLive=visible&&expanded&&list.state==="ready";
  function renderPart(p:PartRow):ReactNode{
    const members=partMembers.get(p.id)!;
    const collapsed=desiredHidden.has(p.first_chapter_id);
    const toggleReason=parts.partReason(p.id,"set_collapsed");
    const renameReason=parts.partReason(p.id,"rename");
    const ungroupReason=parts.partReason(p.id,"ungroup");
    const action="ax-button ax-button--quiet ax-part__action";
    return <li key={p.id} id={partRowId+"-"+p.id} data-part="part" data-part-id={p.id} className="ax-part">
      <PartReasonButton type="button" data-part="part-toggle" className={action+" ax-part__toggle"} aria-expanded={!collapsed}
        live={partReasonsLive} reasonGroup={partReasonGroup} reason={toggleReason}
        notice={parts.scopeActive ? {id:collapseReasonId,text:copy["binder.parts.clearScope"]}:undefined}
        aria-controls={members.map(item=>partRowId+"-"+item.id).join(" ")} aria-label={(collapsed?"Expand ":"Collapse ")+p.name}
        aria-disabled={!!toggleReason||undefined}
        onClick={()=>parts.toggle(p.id)}>
        {collapsed?<span className="ax-part__chevron" aria-hidden="true"><span className="ax-part__ltr"><ChevronGlyph direction="right"/></span><span className="ax-part__rtl"><ChevronGlyph direction="left"/></span></span>:<ChevronGlyph direction="down"/>}
        <bdi dir="auto">{p.name}</bdi>
      </PartReasonButton>
      <div className="ax-part__counts"><span>{copy["binder.parts.chapters"](members.length)}</span>
        <span>{copy["binder.parts.words"](members.reduce((sum,item)=>sum+BigInt(item.word_count),0n))}</span></div>
      <div className="ax-part__actions">
        <button type="button" className={action} data-part="select-part" aria-label={copy["binder.partScope.openName"](p.name)}
          aria-expanded={visiblePart?.partId === p.id} aria-controls={visiblePart?.partId === p.id ? partScopeId : undefined}
          onClick={()=>{
            const ids=currentBookIds();
            if (ids && catalogue) rangeRef.current?.openPart(book.id,p.id,ids,catalogue);
          }}>{copy["binder.partScope.open"]}</button>
        <PartReasonButton type="button" className={action} data-part="part-rename" aria-label={"Rename "+p.name}
          live={partReasonsLive} reasonGroup={partReasonGroup} reason={renameReason}
          notice={renameReason===copy["binder.parts.discardFirst"]?{id:discardReasonId,text:copy["binder.parts.discardFirst"]}:undefined}
          aria-disabled={!!renameReason||undefined}
          onClick={e=>parts.openRename(p.id,e.currentTarget)}>{copy["binder.parts.rename"]}</PartReasonButton>
        <PartReasonButton type="button" className={action} data-part="part-ungroup" aria-label={"Ungroup "+p.name}
          live={partReasonsLive} reasonGroup={partReasonGroup} reason={ungroupReason}
          aria-disabled={!!ungroupReason||undefined} onClick={()=>parts.ungroup(p.id)}>{copy["binder.parts.ungroup"]}</PartReasonButton>
      </div>
    </li>;
  }
  useLayoutEffect(()=>{
    // Stage hiding until after the stable header is present. A following
    // synchronous layout render sets native hidden/inert on those same rows.
    const newlyHidden=[...desiredHidden].filter(id=>!admittedHidden.has(id));
    const target=controller.current.overlay.current?.payload;
    if(target?.bookId===book.id&&newlyHidden.includes(target.chapterId))controller.current.disposeMenu();
    const focused=document.activeElement;
    const row=focused?.closest<HTMLElement>('[data-part="chapter"]');
    const id=row?.dataset.chapterId;
    if(id&&chapterList.current?.contains(row!)&&newlyHidden.includes(id)){
      const p=memberPart.get(id);
      (p?partToggle(p.id)??toggleButton.current:toggleButton.current)?.focus();
    }
    if(admittedHidden.size!==desiredHidden.size||newlyHidden.length)setAdmittedHidden(new Set(desiredHidden));
  },[desiredKey,admittedHidden]);
  const unsettled=pending?.bookId===book.id&&(pending.phase==="unsettled"||pending.phase==="checking");
  const status=pullBack.failure?.bookId===book.id?pullBack.failure.message:null;
  return (
    <li ref={group} className="ax-binder-book" data-part="book" data-book-id={book.id}>
      <button ref={toggleButton} className="ax-binder-toggle" type="button" data-part="book-toggle" aria-expanded={expanded} onClick={toggle}>
        <ChevronGlyph direction={expanded?"down":"right"}/>{book.title}
      </button>
      <div data-part="chapters" data-state={state} hidden={!expanded}>
        {list.state==="loading" && <p className="ax-status ax-binder-status" role="status" data-part="reading">
          {copy["binder.reading"]}<span data-part="reading-rule" className="ax-reading-rule" aria-hidden="true"/>
        </p>}
        {list.state==="failed" && <div className="ax-status ax-binder-status" role="alert" data-part="read-failure">
          <div>{copy["binder.readFailed"]}</div>
          <button className="ax-button ax-button--secondary" type="button" data-part="try-again" onClick={()=>{if(current.current.list.state==="failed")void read(true);}}>{copy["binder.tryAgain"]}</button>
        </div>}
        {state==="empty" && <div data-part="empty" className="ax-binder-empty">
          <AxisMotif/>
          <button className="ax-button ax-button--secondary ax-button--wide" type="button" data-part="add-first-scene" aria-disabled={adding||locked||undefined} onClick={()=>{void addChapter(true);}}>
            {adding?copy["binder.adding"]:copy["binder.addFirstScene"]}
          </button>
          {addFailed&&<p className="ax-status ax-binder-status" role="alert" data-part="add-failure">{copy["binder.addFailed"]}</p>}
        </div>}
        {rangeEligible && <button ref={rangeOpener} type="button" data-part="select-range"
          className="ax-button ax-button--quiet ax-range__open" aria-expanded={visibleRange !== null}
          aria-controls={visibleRange ? rangeId : undefined} onClick={openRange}>{copy["binder.range.open"]}</button>}
        {visibleRange && list.state === "ready" && <section ref={rangeSection} id={rangeId} data-part="chapter-range"
          className="ax-range" data-state={visibleRange.phase} aria-labelledby={rangeHeadingId}
          onFocusCapture={event => { lastRangeFocus.current = event.target as HTMLElement; }}
          onBlurCapture={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) lastRangeFocus.current = null;
          }}
          onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
              event.ctrlKey || event.metaKey || event.shiftKey || (event.target as Element).closest("select")) return;
            event.preventDefault(); event.stopPropagation(); clearRange();
          }}>
          <h3 className="ax-range__heading" id={rangeHeadingId}>{copy["binder.range.label"]}</h3>
          {visibleRange.phase !== "changed" && <>
            <div className="ax-range__field">
              <label className="ax-range__label" htmlFor={rangeStartId}>{copy["binder.range.start"]}</label>
              <select ref={rangeStart} className="ax-range__select" id={rangeStartId} data-part="range-start"
                value={visibleRange.startId} onChange={event=>changeRangeEndpoint("start",event.currentTarget.value)}>
                {list.items.map((item,index)=><option key={item.id} value={item.id}>{chapterRowName(index+1,item.title)}</option>)}
              </select>
            </div>
            <div className="ax-range__field">
              <label className="ax-range__label" htmlFor={rangeEndId}>{copy["binder.range.end"]}</label>
              <select className="ax-range__select" id={rangeEndId} data-part="range-end"
                value={visibleRange.endId} onChange={event=>changeRangeEndpoint("end",event.currentTarget.value)}>
                {list.items.map((item,index)=><option key={item.id} value={item.id}>{chapterRowName(index+1,item.title)}</option>)}
              </select>
            </div>
          </>}
          <p className="ax-range__status" data-part="range-status"
            role={visibleRange.phase === "failed" || visibleRange.phase === "changed" ? "alert" : "status"}>{rangeStatus}</p>
          <div className="ax-range__actions">
            {visibleRange.phase === "changed" ? <button ref={rangeRefresh} type="button" data-part="range-refresh"
              className="ax-button ax-button--secondary ax-range__action" onClick={()=>{
                if (!currentRangeIds() || rangeRef.current?.state?.bookId !== book.id || rangeRef.current.state.phase !== "changed") return;
                clearRange(false); focusOrigin(false); void read(true);
              }}>{copy["binder.range.refresh"]}</button> :
              <button ref={rangeConfirm} type="button" data-part="range-confirm" className="ax-button ax-button--secondary ax-range__action"
                aria-describedby={rangeReason ? rangeConfirmReasonId : undefined}
                aria-disabled={visibleRange.phase === "checking" || visibleRange.phase === "confirmed" || undefined}
                onClick={confirmRange}>{copy[visibleRange.phase === "failed" ? "binder.range.retry" : "binder.range.confirm"]}</button>}
            {rangeReason && <ReasonTooltip anchor={rangeConfirm} active reason={copy[rangeReason]} descriptionId={rangeConfirmReasonId} />}
            <button type="button" data-part="range-clear" className="ax-button ax-button--quiet ax-range__action"
              onClick={()=>clearRange()}>{copy["binder.range.clear"]}</button>
          </div>
        </section>}
        {bookEligible && <button ref={bookOpener} type="button" data-part="select-book"
          className="ax-button ax-button--quiet ax-range__open" aria-expanded={visibleBook !== null}
          aria-controls={visibleBook ? bookScopeId : undefined} onClick={openBook}>{copy["binder.bookScope.open"]}</button>}
        {visibleBook && <section ref={bookSection} id={bookScopeId} data-part="book-scope"
          className="ax-range" data-state={visibleBook.phase} aria-labelledby={bookHeadingId}
          onFocusCapture={event => { lastBookFocus.current = event.target as HTMLElement; }}
          onBlurCapture={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) lastBookFocus.current = null;
          }}
          onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
              event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault(); event.stopPropagation(); clearBook();
          }}>
          <h3 className="ax-range__heading" id={bookHeadingId}>{copy["binder.bookScope.label"]}</h3>
          <p className="ax-range__status" data-part="book-scope-status"
            role={visibleBook.phase === "failed" || visibleBook.phase === "changed" ? "alert" : "status"}>{bookStatus}</p>
          <div className="ax-range__actions">
            {visibleBook.phase === "changed" ? <button key="refresh" ref={bookRefresh} type="button" data-part="book-scope-refresh"
              className="ax-button ax-button--secondary ax-range__action" onClick={()=>{
                if (!currentBookIds() || rangeRef.current?.bookState?.bookId !== book.id || rangeRef.current.bookState.phase !== "changed") return;
                clearBook(false); focusOrigin(false); void read(true);
              }}>{copy["binder.bookScope.refresh"]}</button> :
              <button key="confirm" ref={bookConfirm} type="button" data-part="book-scope-confirm" className="ax-button ax-button--secondary ax-range__action"
                aria-describedby={bookReason ? bookConfirmReasonId : undefined}
                aria-disabled={visibleBook.phase === "checking" || visibleBook.phase === "confirmed" || undefined}
                onClick={confirmBook}>{copy[visibleBook.phase === "failed" ? "binder.bookScope.retry" : "binder.bookScope.confirm"]}</button>}
            {bookReason && <ReasonTooltip anchor={bookConfirm} active reason={copy[bookReason]} descriptionId={bookConfirmReasonId} />}
            <button type="button" data-part="book-scope-clear" className="ax-button ax-button--quiet ax-range__action"
              onClick={()=>clearBook()}>{copy["binder.bookScope.clear"]}</button>
          </div>
        </section>}
        {visiblePart && <section id={partScopeId} data-part="part-scope"
          className="ax-range ax-part-scope" data-state={visiblePart.phase} aria-labelledby={partHeadingId}>
          <h3 className="ax-range__heading" id={partHeadingId}>{copy["binder.partScope.label"]}<bdi dir="auto">{visiblePart.name}</bdi></h3>
          <p className="ax-range__status" data-part="part-scope-status"
            role={visiblePart.phase === "changed" || visiblePart.phase === "failed" ? "alert" : "status"}>{partStatus}</p>
          <div className="ax-range__actions">
            {visiblePart.phase !== "changed" && <button type="button" data-part="part-scope-confirm"
              className="ax-button ax-button--secondary ax-range__action"
              onFocus={()=>{confirmPartFocused.current=true;}}
              onBlur={()=>{confirmPartFocused.current=false;}}
              aria-disabled={visiblePart.phase === "checking" || visiblePart.phase === "confirmed" || undefined}
              onClick={()=>{
                const ids=currentBookIds();
                if (ids && catalogue) void rangeRef.current?.confirmPart(book.id,ids,catalogue);
              }}>{copy[visiblePart.phase === "failed" ? "binder.partScope.retry" : "binder.partScope.confirm"]}</button>}
            <button ref={partClear} type="button" data-part="part-scope-clear"
              className="ax-button ax-button--quiet ax-range__action"
              onClick={()=>clearPart(visiblePart.partId)}>{copy["binder.partScope.clear"]}</button>
          </div>
        </section>}
        {visible&&expanded&&list.state==="ready"&&parts.state.phase!=="idle"&&<PartControls parts={parts} reasonGroup={partReasonGroup} collapseReasonId={collapseReasonId} discardReasonId={discardReasonId} onRefreshChapters={()=>{if(parts.canRefreshChapters()){toggleButton.current?.focus();void read(true);}}}/>}
        {list.state==="ready"&&state!=="empty"&&<ol ref={chapterList} className="ax-binder-chapter-list" data-part="chapter-list">
          {list.items.flatMap((item,index)=>{
            const p=firstParts.get(item.id);
            const chapter=<ChapterRow key={item.id} item={item} position={index+1} current={item.id===openChapterId}
            rowId={partRowId+"-"+item.id} partMember={memberPart.has(item.id)} partHidden={hidden(item.id)}
            scopeKind={visiblePart ? "part" : visibleBook ? "book" : "range"}
            rangeMember={partMemberIds.has(item.id) && !hidden(item.id) ? visiblePart?.phase === "confirmed" ? "confirmed" : "proposed"
              : bookMemberIds.has(item.id) ? visibleBook?.phase === "confirmed" ? "confirmed" : "proposed"
              : rangeMemberIds.has(item.id) ? visibleRange?.phase === "confirmed" ? "confirmed" : "proposed" : undefined}
            selected={selectedId===item.id} menuOpen={pullBack.menuTarget?.bookId===book.id&&pullBack.menuTarget.chapterId===item.id}
            menuInstance={pullBack.overlay.current?.payload.bookId===book.id&&pullBack.overlay.current.payload.chapterId===item.id?pullBack.overlay.current.instance:undefined}
            attachExitElement={pullBack.overlay.attachExitElement}
            released={book.status==="released"} locked={locked} onSelect={()=>choose(item.id)}
            onMenu={()=>pullBack.openMenu({bookId:book.id,chapterId:item.id})} onDismiss={pullBack.closeMenu}
            onMove={direction=>focusVisible(direction,index)}
            onOpen={()=>navigate(item.id)} onPullBack={fromMenu=>{void pullBackItem(item,fromMenu);}}
            onEndRevision={()=>{void endRevisionItem(item);}}
            operationPending={pending!==null} pendingPullBack={pending?.kind==="pull"?pending.chapterId:null}/>;
            return p?[renderPart(p),chapter]:[chapter];
          })}
        </ol>}
        {state==="ready"&&<>
          <button type="button" data-part="add-chapter" className="ax-button ax-button--secondary" aria-disabled={adding||locked} onClick={()=>{void addChapter(false);}}>
            {adding?copy["binder.adding"]:copy["binder.addChapter"]}
          </button>
          {addFailed&&<p role="alert" data-part="add-failure">{copy["binder.addChapterFailed"]}</p>}
        </>}
      </div>
        {status!==null&&<p className={"ax-binder__pullback-failure"+(unsettled?" ax-binder__pullback-failure--unsettled":"")} data-part="pull-back-failure" role="status">{status}</p>}
        {unsettled&&<button className="ax-button ax-button--quiet ax-binder__pullback-check" data-part="pull-back-check" type="button" aria-disabled={pending?.phase==="checking"||undefined} onClick={checkAgain}>{copy["binder.pullBackCheck"]}</button>}
    </li>
  );
}
