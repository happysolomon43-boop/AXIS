import "./open.css";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { copy } from "../copy";
import type { ChapterListItem, RevisionChapterListItem } from "../api/types";
import { OverflowGlyph } from "../glyphs";
import { ReasonTooltip } from "../components/ReasonTooltip";
import { chapterMenuReasons } from "./chapterMenuReason";
import { chapterRowName, formatWordCount, syncChip } from "./format";

export function canPullBack(item: ChapterListItem): boolean {
  return item.active_version_id !== null && (item.sync?.state === "in_book" || item.sync?.state === "edited");
}

export function canEndRevision(item:ChapterListItem):item is RevisionChapterListItem {
  return item.active_version_id!==null&&item.sync?.state==="being_revised"&&"revision_token" in item&&typeof item.revision_token==="string";
}

export function ChapterRow({ item, position, current = false, locked = false, onOpen, onPullBack, onEndRevision, pendingPullBack, operationPending = false,
  selected = false, menuOpen = false, menuInstance, attachExitElement, released = false, onSelect, onMenu, onDismiss, onMove, rangeMember, scopeKind = "range", rowId, partMember=false, partHidden=false }: {
  rowId?: string; partMember?: boolean; partHidden?: boolean;
  rangeMember?: "proposed" | "confirmed";
  scopeKind?: "range" | "book" | "part";
  item: ChapterListItem; position: number; current?: boolean; locked?: boolean; onOpen?: () => void;
  onPullBack?: (fromMenu: boolean) => void; onEndRevision?:()=>void; operationPending?:boolean; pendingPullBack?: string | null; selected?: boolean; menuOpen?: boolean; menuInstance?:number; attachExitElement?:(element:HTMLElement|null)=>void; released?: boolean;
  onSelect?: () => void; onMenu?: () => void; onDismiss?: () => void; onMove?: (direction: number) => void;
}) {
  const rangeMarkerId = useId();
  const menuReasonGroup = useId();
  const openAction = useRef<HTMLButtonElement>(null);
  const pullBackAction = useRef<HTMLButtonElement>(null);
  const endAction = useRef<HTMLButtonElement>(null);
  const chip = syncChip(item);
  const name = chapterRowName(position, item.title);
  const menuLabel = copy["binder.menuPrefix"] + name;
  const eligible = !released && canPullBack(item);
  const endEligible = !released && canEndRevision(item);
  const pullBackInert = locked || operationPending || Boolean(pendingPullBack);
  const row = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement|null>(null);
  const [roving, setRoving] = useState(0);
  const shown = menuOpen || menuInstance !== undefined;
  const exiting = shown && !menuOpen;
  const command = useRef({eligible,endEligible,pullBackInert,current,locked});
  if(menuOpen)command.current={eligible,endEligible,pullBackInert,current,locked};
  const displayed = exiting ? command.current : {eligible,endEligible,pullBackInert,current,locked};
  const reasons = chapterMenuReasons({ live: menuOpen && !partHidden, current, locked,
    pending: operationPending || Boolean(pendingPullBack), canPullBack: eligible, canEnd: endEligible });
  const description = (action: keyof typeof reasons) => reasons[action] ? menuReasonGroup + "-" + action : undefined;
  function attach(node: HTMLDivElement|null) {
    menu.current=node;
    if(node){
      node.inert=exiting;
      if(exiting)node.setAttribute("inert","");
      else node.removeAttribute("inert");
    }
    attachExitElement?.(node);
  }
  useLayoutEffect(() => {
    if (!menuOpen) return;
    setRoving(0);
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [menuOpen]);
  useLayoutEffect(() => {
    if (!menuOpen || eligible || endEligible || roving === 0) return;
    setRoving(0);
    if (document.activeElement === document.body) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [eligible, endEligible, menuOpen, roving]);

  useLayoutEffect(()=>{
    if(!row.current)return;
    row.current.inert=partHidden;
    if(partHidden)row.current.setAttribute("inert","");else row.current.removeAttribute("inert");
  },[partHidden]);

  function openMenu() {
    if(partHidden)return;
    onSelect?.();
    if (!menuOpen) onMenu?.();
  }
  function navigate() {
    if(partHidden)return;
    onSelect?.();
    if (locked || current) return;
    if(menuOpen)opener.current?.focus();
    onDismiss?.();
    onOpen?.();
  }
  function menuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== "Tab")) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); opener.current?.focus(); onDismiss?.();
    } else if (event.key === "Tab") {
      // Resume ordinary tab order relative to the trigger, skipping the transient menu.
      const controls = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, [tabindex], [contenteditable="true"]'))
        .filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[hidden]") && !el.closest('[data-part="chapter-menu"]'));
      const i = controls.indexOf(trigger.current!);
      const next = controls[i + (event.shiftKey ? -1 : 1)];
      if (next) { event.preventDefault(); next.focus(); }
      else trigger.current?.focus();
      onDismiss?.();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const target = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
        (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[target]?.focus();
    }
  }
  const marker = rangeMember ? <>
    <svg aria-hidden="true" focusable="false" viewBox="0 0 16 1">
      <path d="M0 .5H16" stroke="currentColor" strokeWidth={1} fill="none" strokeLinecap="butt" strokeDasharray={rangeMember === "proposed" ? "4 3" : undefined}/>
    </svg>
    {copy[scopeKind === "book"
      ? rangeMember === "proposed" ? "binder.bookScope.proposedMember" : "binder.bookScope.confirmedMember"
      : scopeKind === "part" ? rangeMember === "proposed" ? "binder.partScope.proposedMember" : "binder.partScope.confirmedMember"
      : rangeMember === "proposed" ? "binder.range.proposedMember" : "binder.range.confirmedMember"]}
  </> : null;
  return <>
    <li ref={row} id={rowId} hidden={partHidden} data-part-member={partMember?"true":undefined} className="ax-binder-chapter ax-binder__selectable" data-part="chapter" data-chapter-id={item.id}
      data-selected={selected ? "true" : "false"} data-range-member={scopeKind === "part" ? undefined : rangeMember} aria-label={name}
      onContextMenu={event => { if((event.target as Element).closest('[data-part="chapter-menu"]'))return; event.preventDefault(); openMenu(); }}
      onClick={event => { if (event.button === 0 && !(event.target as Element).closest('button,[data-part="chapter-menu"]')) navigate(); }}>
      {selected && <span className="ax-binder__selected-rule" data-part="selected-rule" aria-hidden="true" />}
      <span className="ax-binder-numeral" data-part="numeral">{position}</span>
      {item.title !== null && (
        <span className="ax-binder-chapter-title" data-part="title" title={item.title}>{item.title}</span>
      )}
      <span className="ax-binder-count" data-part="count">{formatWordCount(item.word_count)}</span>
      {chip !== null && <span className="ax-binder-chip ax-binder__sync" data-part="chip">{chip}</span>}
      <button ref={trigger} className="ax-button ax-button--quiet ax-binder__menu-trigger" type="button"
        data-part="chapter-menu-trigger" aria-label={menuLabel} aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={openMenu}><OverflowGlyph /></button>
      {shown && <div key={menuInstance??0} ref={attach} className="ax-binder__menu" data-part="chapter-menu" role={menuOpen?"menu":undefined} aria-label={menuOpen?menuLabel:undefined} aria-hidden={exiting?true:undefined}
        onKeyDown={menuOpen?menuKey:undefined}>
        <button ref={openAction} type="button" className="ax-binder__menu-item" aria-describedby={description("open")} role={menuOpen?"menuitem":undefined} tabIndex={menuOpen&&roving === 0 ? 0 : -1}
          aria-disabled={displayed.current || displayed.locked || undefined} onFocus={menuOpen?()=>setRoving(0):undefined} onClick={menuOpen?navigate:undefined}>{copy["binder.menuOpen"]}</button>
        {displayed.eligible && <button ref={pullBackAction} type="button" className="ax-binder__menu-item" aria-describedby={description("pullBack")} role={menuOpen?"menuitem":undefined} tabIndex={menuOpen&&roving === 1 ? 0 : -1}
          aria-disabled={displayed.pullBackInert || undefined} onFocus={menuOpen?()=>setRoving(1):undefined}
          onClick={menuOpen?()=> { if (!pullBackInert) onPullBack?.(true); }:undefined}>{copy["binder.menuPullBack"]}</button>}
        {displayed.endEligible && <button ref={endAction} type="button" className="ax-binder__menu-item" aria-describedby={description("end")} data-part="chapter-end-revision"
          role={menuOpen?"menuitem":undefined} tabIndex={menuOpen&&roving===1?0:-1}
          aria-disabled={displayed.pullBackInert||undefined} onFocus={menuOpen?()=>setRoving(1):undefined}
          onClick={menuOpen?()=>{if(!pullBackInert)onEndRevision?.();}:undefined}>{copy["binder.endRevision"]}</button>}
      </div>}
      {eligible && (
        <button className="ax-button ax-button--quiet ax-binder__pullback" type="button" data-part="chapter-pull-back"
          aria-label={copy["binder.pullBackPrefix"] + " " + name}
          aria-disabled={pullBackInert || undefined} onClick={() => { if (!pullBackInert) onPullBack?.(false); }}>
          {pendingPullBack === item.id ? copy["binder.pullingBack"] : copy["binder.pullBack"]}
        </button>
      )}
      <button ref={opener} type="button" data-part="chapter-open" aria-label={copy["binder.openPrefix"] + " " + name}
        aria-describedby={rangeMember ? rangeMarkerId : undefined}
        data-selected={selected ? "true" : "false"} aria-current={current ? "true" : undefined} aria-disabled={locked}
        onFocus={onSelect} onClick={navigate}
        onKeyDown={event => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if ((!event.shiftKey && event.key === "ContextMenu") || (event.shiftKey && event.key === "F10")) {
            event.preventDefault(); event.stopPropagation(); openMenu();
          } else if (!event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault(); event.stopPropagation(); onMove?.(event.key === "ArrowUp" ? -1 : 1);
          }
        }}>
        {current && <span data-part="current-mark" aria-hidden="true" />}
      </button>
      {rangeMember && (scopeKind === "part"
        ? <span id={rangeMarkerId} data-part-member={rangeMember} data-part="part-member" className="ax-range__member ax-part-scope__member">{marker}</span>
        : <span id={rangeMarkerId} data-part="range-member" className="ax-range__member">{marker}</span>)}
    </li>
    {reasons.open && <ReasonTooltip anchor={openAction} active reason={copy[reasons.open]}
      descriptionId={menuReasonGroup + "-open"} group={menuReasonGroup} />}
    {reasons.pullBack && <ReasonTooltip anchor={pullBackAction} active reason={copy[reasons.pullBack]}
      descriptionId={menuReasonGroup + "-pullBack"} group={menuReasonGroup} />}
    {reasons.end && <ReasonTooltip anchor={endAction} active reason={copy[reasons.end]}
      descriptionId={menuReasonGroup + "-end"} group={menuReasonGroup} />}
  </>;
}
