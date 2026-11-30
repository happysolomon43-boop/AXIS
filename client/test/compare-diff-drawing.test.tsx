import { readFileSync } from "node:fs";
import { fireEvent } from "@testing-library/react";
import { expect, test } from "vitest";
import { copy } from "../src/copy";
import { kIds, mountPair, part, recordScrolling } from "./diffFixtures";

// Authorized DV26-13 Part B responsive correction; all prior rules remain exact.
const expected="[data-surface=\"compare\"], [data-surface=\"compare\"] * { scroll-behavior: auto; }\n[data-surface=\"compare\"] .ax-compare-diff__bar { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--ax-space-3); row-gap: var(--ax-space-3); min-block-size: var(--ax-size-row); margin-block-end: var(--ax-space-4); }\n[data-surface=\"compare\"] .ax-compare-diff__summary { flex: 1 1 auto; min-inline-size: 0; margin: 0; color: var(--ax-color-text-primary); font-family: var(--ax-type-family-chrome); font-size: 0.875rem; line-height: 1.25rem; font-weight: 400; overflow-wrap: anywhere; }\n[data-surface=\"compare\"][data-diff=\"too-large\"] .ax-compare-diff__summary, [data-surface=\"compare\"][data-diff=\"failed\"] .ax-compare-diff__summary { font-weight: 600; }\n[data-surface=\"compare\"] [data-part=\"change-run\"] { background-color: transparent; color: inherit; font-style: normal; font-weight: inherit; text-decoration-line: underline; text-decoration-style: solid; text-decoration-thickness: 2px; text-decoration-color: currentColor; text-underline-offset: 3px; }\n@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__summary { flex-basis: 100%; font-size: 0.9375rem; line-height: 1.375rem; } }\n@media (forced-colors: active) { [data-surface=\"compare\"] [data-part=\"change-run\"] { text-decoration-color: CanvasText; } }\n[data-surface=\"compare\"] .ax-compare-diff__button { block-size: auto; min-block-size: var(--ax-size-row); min-inline-size: 0; max-inline-size: 100%; white-space: normal; overflow-wrap: anywhere; transition: none; }\n[data-surface=\"compare\"] .ax-compare-diff__position { margin: 0; color: var(--ax-color-text-secondary); font-family: var(--ax-type-family-chrome); font-size: 0.8125rem; line-height: 1.125rem; font-weight: 400; font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere; }\n[data-surface=\"compare\"] [data-part=\"change-run\"][aria-current=\"true\"] { outline: 2px solid var(--ax-color-focus); outline-offset: 2px; }\n@media (pointer: coarse) { [data-surface=\"compare\"] .ax-compare-diff__bar { min-block-size: var(--ax-size-hit-touch); } [data-surface=\"compare\"] .ax-compare-diff__button { min-block-size: var(--ax-size-hit-touch); } }\n@media (forced-colors: active) { [data-surface=\"compare\"] [data-part=\"change-run\"][aria-current=\"true\"] { outline-color: CanvasText; } }\n@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__button { flex: 1 1 0; align-self: stretch; } [data-surface=\"compare\"] .ax-compare-diff__position { flex: 0 0 100%; min-inline-size: 0; } }\n";
const normalize=(s:string)=>s.trim().replace(/\s+/g," ");
test("AXB-0203 AC1 exact secondary native buttons, copy and order",async()=>{
  const {page}=await mountPair(kIds[0],kIds[1]);
  const bar=part(page,"diff-bar");
  expect([...bar.children].map(e=>e.getAttribute("data-part"))).toEqual(["diff-summary","previous-change","next-change"]);
  for(const [name,label] of [["previous-change",copy["compare.previousChange"]],["next-change",copy["compare.nextChange"]]]){
    const b=part(page,name);expect(b.tagName).toBe("BUTTON");expect(b).toHaveAttribute("type","button");
    expect(b).toHaveClass("ax-button","ax-button--secondary","ax-compare-diff__button");
    expect(b.textContent).toBe(label);expect(b).toHaveAccessibleName(label);expect(b).toBeEnabled();
    expect(b).not.toHaveAttribute("aria-disabled");expect(b).not.toHaveAttribute("title");
  }
  expect(part(page,"change-position")).toBeNull();
});
test("AXB-0203 AC2 current outline binding, position class and retained focus",async()=>{
  const scroll=recordScrolling();
  try{
    const {page}=await mountPair(kIds[0],kIds[1]),button=part(page,"next-change");
    button.focus();fireEvent.click(button);
    expect(part(page,"change-position")).toHaveClass("ax-compare-diff__position");
    expect(part(page,"change-position").textContent).toBe("Change 1 of 2");
    expect(part(page,"change-position")).toHaveAttribute("role","status");
    expect([...part(page,"diff-bar").children].map(e=>e.getAttribute("data-part"))).toEqual(["diff-summary","previous-change","next-change","change-position"]);
    expect([...page.querySelectorAll('[aria-current="true"]')]).toEqual([...page.querySelectorAll('[data-part="change-run"][data-change="0"]')]);
    expect(button).toHaveFocus();expect(scroll.calls).toHaveLength(2);
  }finally{scroll.restore();}
});
test("AXB-0203 AC3 exact DV26-13 and scoped cancellation, media and inherited specificity",()=>{
  const css=readFileSync("src/styles/compare-diff.css","utf8"),base=readFileSync("src/styles/base.css","utf8");
  expect(normalize(css)).toBe(normalize(expected));
  expect(css).toContain('[data-part="change-run"][aria-current="true"] { outline: 2px solid var(--ax-color-focus); outline-offset: 2px; }');
  expect(css).toContain('font-size: 0.8125rem; line-height: 1.125rem; font-weight: 400; font-variant-numeric: tabular-nums lining-nums');
  expect(css).toContain('@media (pointer: coarse) { [data-surface="compare"] .ax-compare-diff__bar { min-block-size: var(--ax-size-hit-touch); } [data-surface="compare"] .ax-compare-diff__button { min-block-size: var(--ax-size-hit-touch); } }');
  expect(css.match(/@media \(forced-colors: active\)/g)).toHaveLength(2);
  expect(css.match(/CanvasText/g)).toHaveLength(2);
  const selector='[data-surface="compare"] .ax-compare-diff__button';
  const reset=css.split(selector+" {")[1].split("}")[0];
  expect(reset.match(/(?:^|[;])\s*block-size: auto;/g)).toHaveLength(1);
  expect(reset.match(/(?:^|[;])\s*transition: none;/g)).toHaveLength(1);
  const propertyNames=[...css.matchAll(/(?:[;{])\s*([\w-]+)\s*:/g)].map(m=>m[1]);
  expect(propertyNames.filter(p=>p==="block-size"||p.startsWith("transition"))).toEqual(["block-size","transition"]);
  expect(propertyNames.some(p=>/^(animation|transform|opacity)/.test(p))).toBe(false);
  expect(base).toMatch(/\.ax-button\s*\{[^}]*block-size:\s*32px;[^}]*transition:\s*background-color var\(--ax-dur-hover\) var\(--ax-ease-state\);/);
  expect(base).toMatch(/@media \(pointer: coarse\) \{\s*\.ax-button, \.ax-input \{ block-size: var\(--ax-size-hit-touch\);/);
  // The scoped selector has two class/attribute components; each inherited button selector has one.
  expect((selector.match(/\[[^\]]+\]|\.[\w-]+/g)||[]).length).toBe(2);
  expect((".ax-button".match(/\.[\w-]+/g)||[]).length).toBe(1);
});

test("DV26-7 authorized responsive controls share one row with a separate position row",()=>{
  const css=readFileSync("src/styles/compare-diff.css","utf8");
  expect(css).toContain("@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__button { flex: 1 1 0; align-self: stretch; } [data-surface=\"compare\"] .ax-compare-diff__position { flex: 0 0 100%; min-inline-size: 0; } }");
  expect(css.match(/flex: 1 1 0;/g)).toHaveLength(1);
  expect(css.match(/flex: 0 0 100%;/g)).toHaveLength(1);
});
