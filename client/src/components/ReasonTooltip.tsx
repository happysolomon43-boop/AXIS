import "./reason-tooltip.css";
import { useLayoutEffect, useRef, type RefObject, type ReactElement } from "react";
import { createPortal } from "react-dom";

type Props = { anchor: RefObject<HTMLElement>; active: boolean; reason: string; descriptionId: string; group?: string };
const visibleGroups = new Map<string, () => void>();

export function ReasonTooltip({ anchor, active, reason, descriptionId, group }: Props): ReactElement | null {
  const tipRef = useRef<HTMLDivElement>(null);
  const reposition = useRef<() => void>(() => {});
  const binding = useRef<{ el: HTMLElement; tip: HTMLDivElement; id: string; group?: string; cleanup: () => void } | null>(null);
  useLayoutEffect(() => {
    const el = anchor.current, tip = tipRef.current;
    if (binding.current && (!active || binding.current.el !== el || binding.current.tip !== tip || binding.current.id !== descriptionId || binding.current.group !== group)) {
      binding.current.cleanup(); binding.current = null;
    }
    if (!active || !el || !tip || binding.current) return;
    let dwell: number | undefined, grace: number | undefined;
    let triggerHover = false, tipHover = false, focused = document.activeElement === el;
    let touch: number | null = null, held = false, touchFocus = false;
    let dismissed = false;
    const token = (name: string, fallback: number) => {
      const value = parseFloat(getComputedStyle(el).getPropertyValue(name));
      return Number.isFinite(value) ? value : fallback;
    };
    // Production CSS minification may express 500ms as .5s and 120ms
    // as .12s. Custom properties preserve their units; do not parse them
    // as bare numbers when scheduling a browser timer.
    const duration = (name: string, fallback: number) => {
      const value = getComputedStyle(el).getPropertyValue(name).trim();
      const match = /^(\d+(?:\.\d+)?|\.\d+)(ms|s)$/.exec(value);
      if (!match) return fallback;
      const milliseconds = Number(match[1]) * (match[2] === "s" ? 1000 : 1);
      return Number.isFinite(milliseconds) ? milliseconds : fallback;
    };
    const cancelDwell = () => { window.clearTimeout(dwell); dwell = undefined; };
    const cancelGrace = () => { window.clearTimeout(grace); grace = undefined; };
    function hide() {
      if (group !== undefined && visibleGroups.get(group) === dismiss) visibleGroups.delete(group);
      tip!.hidden = true;
    }
    function dismiss() {
      cancelDwell(); cancelGrace(); touch = null; held = false; touchFocus = false; dismissed = true; triggerHover = false; tipHover = false;
      hide();
    }
    function place() {
      const v = window.visualViewport;
      const left = v?.offsetLeft ?? 0, top = v?.offsetTop ?? 0;
      const width = v?.width ?? document.documentElement.clientWidth ?? window.innerWidth;
      const height = v?.height ?? document.documentElement.clientHeight ?? window.innerHeight;
      const right = left + (width || window.innerWidth), bottom = top + (height || window.innerHeight);
      const r = el!.getBoundingClientRect();
      if (!el!.isConnected || (r.width > 0 && (r.right <= left || r.left >= right)) || (r.height > 0 && (r.bottom <= top || r.top >= bottom))) {
        dismiss(); return;
      }
      if (tip!.hidden) return;
      const inset = token("--ax-space-3", 8);
      const maxWidth = Math.max(0, right-left-2*inset), maxHeight = Math.max(0, bottom-top-2*inset);
      tip!.style.maxInlineSize = Math.min(260, maxWidth) + "px";
      tip!.style.maxBlockSize = maxHeight + "px";
      const direction = getComputedStyle(el!).direction;
      tip!.style.direction = direction;
      const leaf = el!.closest(".ax-draft")?.querySelector(".ax-leaf");
      const paper = leaf && getComputedStyle(leaf).getPropertyValue("--ax-page-paper").trim();
      if (paper) tip!.style.setProperty("--ax-tooltip-paper", paper);
      const box = tip!.getBoundingClientRect();
      const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
      const x = clamp((r.left+r.right-box.width)/2, left+inset, right-inset-box.width);
      const above = r.top-inset-box.height;
      const y = clamp(above >= top+inset ? above : r.bottom+inset, top+inset, bottom-inset-box.height);
      tip!.style.insetInlineStart = (direction === "rtl" ? (document.documentElement.clientWidth || window.innerWidth)-x-box.width : x) + "px";
      tip!.style.insetBlockStart = y + "px";
    }
    function show() {
      cancelDwell(); cancelGrace();
      if (dismissed) return;
      if (group !== undefined) {
        const previous = visibleGroups.get(group);
        if (previous && previous !== dismiss) previous();
        visibleGroups.set(group, dismiss);
      }
      tip!.hidden = false;
      place();
    }
    function startDwell() {
      cancelDwell(); cancelGrace();
      dwell = window.setTimeout(() => {
        dwell = undefined;
        if (touch !== null) held = true;
        show();
      }, duration("--ax-dwell-tooltip", 500));
    }
    function maybeLeave() {
      if (held || focused || triggerHover || tipHover) return;
      cancelDwell(); cancelGrace();
      grace = window.setTimeout(() => { grace = undefined; if (!held && !focused && !triggerHover && !tipHover) hide(); },
        duration("--ax-dur-hover", 120));
    }
    const coarse = (e: PointerEvent) => e.pointerType === "touch" || e.pointerType === "pen" ||
      (e.pointerType !== "mouse" && window.matchMedia?.("(pointer: coarse)").matches);
    function enter(e: PointerEvent) {
      if (coarse(e)) return;
      triggerHover = true; dismissed = false; cancelGrace();
      if (tip!.hidden) startDwell();
    }
    function cancelTouch() {
      touch = null; cancelDwell(); touchFocus = false;
    }
    function leave(e: PointerEvent) {
      triggerHover = false;
      if (touch === e.pointerId && !held) cancelTouch();
      if (!coarse(e)) maybeLeave();
    }
    function focus(e: FocusEvent) {
      focused = true;
      // Touch compatibility focus can occur in a later task, after pointerup
      // and before the native click. No timer may convert it to fresh intent.
      const touchGenerated = (e as FocusEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null })
        .sourceCapabilities?.firesTouchEvents;
      if (touch !== null || touchFocus || touchGenerated) { touchFocus = false; return; }
      dismissed = false; show();
    }
    function blur() { focused = false; dismiss(); }
    function down(e: PointerEvent) {
      if (!coarse(e)) { touchFocus = false; return; }
      if (e.button !== 0) return;
      touch = e.pointerId; held = false; dismissed = false; touchFocus = true;
      hide();
      startDwell();
    }
    function move(e: PointerEvent) {
      if (touch !== e.pointerId || held) return;
      const r = el!.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
        cancelTouch();
      }
    }
    function up(e: PointerEvent) {
      if (touch !== e.pointerId) return;
      // Preserve the suppression through the subsequent compatibility focus/click.
      touch = null;
      if (!held) cancelDwell();
    }
    function canceled(e: PointerEvent) {
      if (touch !== e.pointerId) return;
      if (held) { touch = null; touchFocus = false; }
      else cancelTouch();
    }
    function clicked() { touchFocus = false; }
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !el!.contains(e.target) && !tip!.contains(e.target)) dismiss();
    }
    function escape(e: KeyboardEvent) { if (e.key === "Escape") dismiss(); else touchFocus = false; }
    function tipEnter() { tipHover = true; cancelGrace(); }
    function tipLeave() { tipHover = false; maybeLeave(); }
    el.addEventListener("pointerenter", enter); el.addEventListener("pointerleave", leave);
    el.addEventListener("focus", focus); el.addEventListener("blur", blur);
    el.addEventListener("pointerdown", down); el.addEventListener("click", clicked);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true); document.addEventListener("pointercancel", canceled, true);
    document.addEventListener("pointerdown", outside, true); document.addEventListener("keydown", escape, true);
    tip.addEventListener("pointerenter", tipEnter); tip.addEventListener("pointerleave", tipLeave);
    window.addEventListener("blur", dismiss); window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place); window.visualViewport?.addEventListener("scroll", place);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(el); observer?.observe(tip);
    const removal = new MutationObserver(() => {
      if (!el.isConnected) { binding.current?.cleanup(); binding.current = null; }
      else place();
    });
    removal.observe(document.body, { childList: true, subtree: true });
    removal.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "dir"] });
    const leaf = el.closest(".ax-draft")?.querySelector(".ax-leaf");
    if (leaf) removal.observe(leaf, { attributes: true, attributeFilter: ["data-theme", "data-profile"] });
    reposition.current = place;
    const cleanup = () => {
      dismiss(); observer?.disconnect(); removal.disconnect(); reposition.current = () => {};
      el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focus", focus); el.removeEventListener("blur", blur); el.removeEventListener("pointerdown", down); el.removeEventListener("click", clicked);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true); document.removeEventListener("pointercancel", canceled, true);
      document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true);
      tip.removeEventListener("pointerenter", tipEnter); tip.removeEventListener("pointerleave", tipLeave);
      window.removeEventListener("blur", dismiss); window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place); window.visualViewport?.removeEventListener("scroll", place);
    };
    binding.current = { el, tip, id: descriptionId, group, cleanup };
    if (focused) show();
    else if (window.matchMedia?.("(hover: hover) and (pointer: fine)").matches && el.matches(":hover")) {
      triggerHover = true; startDwell();
    } else place();
  });
  useLayoutEffect(() => () => { binding.current?.cleanup(); binding.current = null; }, []);
  useLayoutEffect(() => reposition.current(), [reason]);
  return active ? createPortal(<div ref={tipRef} role="tooltip" id={descriptionId} className="ax-tooltip" hidden>{reason}</div>, document.body) : null;
}
