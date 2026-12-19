import { useLayoutEffect, useRef, useState } from "react";
import { ChevronGlyph } from "../glyphs";
import { compareReturnCaption, fitCompareReturnTitle, type ReturnPlace } from "./compareReturnPlace";

function inlineContent(el: HTMLElement, style: CSSStyleDeclaration) {
  const width = el.getBoundingClientRect().width;
  if (style.boxSizing === "content-box") {
    const cssWidth = parseFloat(style.width);
    if (Number.isFinite(cssWidth)) return cssWidth;
  }
  return width - inlineInsets(style);
}

function inlineInsets(style: CSSStyleDeclaration) {
  return [style.paddingInlineStart, style.paddingInlineEnd, style.borderInlineStartWidth, style.borderInlineEndWidth]
    .reduce((sum, value) => sum + parseFloat(value), 0);
}

const textProperties = ["font-family", "font-size", "font-weight", "font-style", "font-stretch",
  "font-kerning", "font-feature-settings", "font-variation-settings", "letter-spacing",
  "word-spacing", "text-transform", "direction", "writing-mode", "text-orientation"];

export function CompareBack({ place, theme, profile, size, onReturn }: {
  place: ReturnPlace; theme: string; profile: string; size: number; onReturn: () => void;
}) {
  const { full, compact } = compareReturnCaption(place);
  const slot = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(full);
  useLayoutEffect(() => {
    const target = slot.current;
    const button = target?.parentElement;
    const header = button?.parentElement;
    const host = header?.parentElement;
    const glyph = button?.querySelector("svg");
    if (place.kind !== "named" || !target || !button || !header || !host || !glyph) return;
    const doc = target.ownerDocument;
    const win = doc.defaultView;
    const fonts = doc.fonts;
    if (!win || !fonts || typeof fonts.addEventListener !== "function" ||
        typeof ResizeObserver !== "function" || typeof Intl.Segmenter !== "function") return;
    let active = true;
    const current = () => active && slot.current === target && target.isConnected &&
      target.parentElement === button && button.parentElement === header && header.parentElement === host;
    const measure = () => {
      if (!current()) return;
      const hostWidth = inlineContent(host, win.getComputedStyle(host));
      if (!win.matchMedia("(min-width: 760px)").matches || !(hostWidth > 759)) {
        setVisible(full);
        return;
      }
      const buttonStyle = win.getComputedStyle(button);
      const max = buttonStyle.maxInlineSize;
      const budget = (max.endsWith("%") ? parseFloat(max) / 100 : NaN) *
        inlineContent(header, win.getComputedStyle(header)) - glyph.getBoundingClientRect().width -
        parseFloat(buttonStyle.columnGap) - inlineInsets(buttonStyle);
      const specimen = doc.createElement("span");
      specimen.setAttribute("aria-hidden", "true");
      const slotStyle = win.getComputedStyle(target);
      for (const property of textProperties) specimen.style.setProperty(property, slotStyle.getPropertyValue(property));
      Object.assign(specimen.style, { position: "absolute", visibility: "hidden", pointerEvents: "none",
        whiteSpace: "nowrap", inlineSize: "max-content", insetInlineStart: "0", insetBlockStart: "0" });
      header.append(specimen);
      let next = full;
      try {
        next = fitCompareReturnTitle(place, full, budget, value => {
          specimen.textContent = value;
          return specimen.getBoundingClientRect().width;
        });
      } finally { specimen.remove(); }
      if (current()) setVisible(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(header);
    win.addEventListener("resize", measure);
    fonts.addEventListener("loadingdone", measure);
    fonts.addEventListener("loadingerror", measure);
    void fonts.ready.then(measure, measure);
    measure();
    return () => {
      active = false;
      observer.disconnect();
      win.removeEventListener("resize", measure);
      fonts.removeEventListener("loadingdone", measure);
      fonts.removeEventListener("loadingerror", measure);
    };
  }, [place, full, theme, profile, size]);
  return <div className="ax-compare-host__header" data-return-caption={compact ? "named" : undefined}>
    <button type="button" data-part="compare-back" className="ax-compare-host__back" aria-label={full} onClick={onReturn}>
      <ChevronGlyph direction="left" size={16} />
      {compact ? <>
        <span data-part="compare-back-full" ref={slot}>{visible}</span>
        <span data-part="compare-back-compact">{compact.action}</span>
      </> : full}
    </button>
    {compact && <span data-part="compare-back-context" aria-hidden="true">{compact.chapter}</span>}
  </div>;
}
