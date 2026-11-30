import { readFileSync } from "node:fs";
import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { copy } from "../src/copy";
import { v1,v2,v3 } from "./d20Fixtures";
import { V1,V2,K1,K2,K6,K7,kIds,mountPair,source,part,assertUnmarkedNode } from "./diffFixtures";

const runs=(side:"A"|"B")=>[...source(side).querySelectorAll('[data-part="change-run"]')];
test("AXB-0200 AC1 exact removed run and empty side",async()=>{
  const {page}=await mountPair(v1,v3);
  expect(page).toHaveAttribute("data-diff","changes");
  expect(part(page,"diff-summary").textContent).toBe("1 change");
  expect(runs("A")).toHaveLength(1);
  expect(runs("A")[0].matches('del[data-change="0"][data-kind="removed"]')).toBe(true);
  expect(runs("A")[0].textContent).toBe("# Ash\r\n\r\nLyra  waits.");
  expect(source("A").textContent).toBe(V1);expect(source("B").textContent).toBe("");
  expect(runs("B")).toHaveLength(0);
});
test("AXB-0200 AC2 spacing, identical, literal markup and empty identical exact node invariant",async()=>{
  const literal="<b> Raw & unchanged </b>\r\n";
  for(const [a,b,bodyA,bodyB,state,summary] of [
    [v1,v2,V1,V2,"spacing",copy["compare.diffSpacing"]],
    [kIds[1],kIds[2],K2,K2,"identical",copy["compare.diffIdentical"]],
    [kIds[1],kIds[2],literal,literal,"identical",copy["compare.diffIdentical"]],
    [kIds[1],kIds[2],"","","identical",copy["compare.diffIdentical"]],
  ]){
    const ui=await mountPair(a,b,{[a]:bodyA,[b]:bodyB});
    expect(ui.page).toHaveAttribute("data-diff",state);
    expect(part(ui.page,"diff-summary").textContent).toBe(summary);
    expect(ui.page.querySelector('[data-part="change-run"],[data-part="previous-change"],[data-part="next-change"]')).toBeNull();
    assertUnmarkedNode("A",bodyA);assertUnmarkedNode("B",bodyB);
    expect(source("A").querySelector("b")).toBeNull();expect(source("B").querySelector("b")).toBeNull();
    ui.unmount();
  }
});
test("AXB-0200 AC3 replacements and request-free Swap",async()=>{
  const {page,calls}=await mountPair(kIds[0],kIds[1]);
  expect(page).toHaveAttribute("data-diff","changes");expect(part(page,"diff-summary").textContent).toBe("2 changes");
  for(const [side,words,body] of [["A",["cat","mat."],K1],["B",["dog","rug."],K2]] as const){
    expect(runs(side).map((e,i)=>[e.matches('mark[data-kind="replaced"][data-change="'+i+'"]'),e.textContent])).toEqual(words.map(w=>[true,w]));
    expect(source(side).textContent).toBe(body);
  }
  expect(calls).toHaveLength(2);
  fireEvent.click(screen.getByRole("button",{name:"Swap"}));
  expect(runs("A").map(e=>e.textContent)).toEqual(["dog","rug."]);
  expect(runs("B").map(e=>e.textContent)).toEqual(["cat","mat."]);
  expect(source("A").textContent).toBe(K2);expect(source("B").textContent).toBe(K1);
  expect(calls).toHaveLength(2);
});
test("AXB-0200 AC4 too-large text stays literal and exact",async()=>{
  const {page}=await mountPair(kIds[5],kIds[6]);
  expect(page).toHaveAttribute("data-diff","too-large");
  expect(part(page,"diff-summary").textContent).toBe(copy["compare.diffTooLarge"]);
  assertUnmarkedNode("A",K6);assertUnmarkedNode("B",K7);
  expect(page.querySelector('[data-part="change-run"]')).toBeNull();
});
const partA="[data-surface=\"compare\"], [data-surface=\"compare\"] * { scroll-behavior: auto; }\n[data-surface=\"compare\"] .ax-compare-diff__bar { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--ax-space-3); row-gap: var(--ax-space-3); min-block-size: var(--ax-size-row); margin-block-end: var(--ax-space-4); }\n[data-surface=\"compare\"] .ax-compare-diff__summary { flex: 1 1 auto; min-inline-size: 0; margin: 0; color: var(--ax-color-text-primary); font-family: var(--ax-type-family-chrome); font-size: 0.875rem; line-height: 1.25rem; font-weight: 400; overflow-wrap: anywhere; }\n[data-surface=\"compare\"][data-diff=\"too-large\"] .ax-compare-diff__summary, [data-surface=\"compare\"][data-diff=\"failed\"] .ax-compare-diff__summary { font-weight: 600; }\n[data-surface=\"compare\"] [data-part=\"change-run\"] { background-color: transparent; color: inherit; font-style: normal; font-weight: inherit; text-decoration-line: underline; text-decoration-style: solid; text-decoration-thickness: 2px; text-decoration-color: currentColor; text-underline-offset: 3px; }\n@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__summary { flex-basis: 100%; font-size: 0.9375rem; line-height: 1.375rem; } }\n@media (forced-colors: active) { [data-surface=\"compare\"] [data-part=\"change-run\"] { text-decoration-color: CanvasText; } }\n";
const norm=(s:string)=>s.trim().replace(/\s+/g," ");
test("AXB-0200 AC5 scoped Part A drawing, direct sibling and five-state styling",async()=>{
  const css=readFileSync("src/styles/compare-diff.css","utf8");
  expect(norm(css).startsWith(norm(partA))).toBe(true);
  // Part A is exact; the final full-sheet restrictions are checked in AXB-0204.
  expect(partA).not.toMatch(/line-through|@keyframes|(?:[;{]\s*)(?:animation|transform|opacity|filter|text-shadow|box-shadow|content|border-left|border-right|margin-left|margin-right|padding-left|padding-right|left|right|height|block-size|transition)\s*:/g);
  for(const [a,b] of [[kIds[0],kIds[1]],[kIds[1],kIds[2]],[v1,v2],[kIds[5],kIds[6]]]){
    const ui=await mountPair(a,b),bar=part(ui.page,"diff-bar"),summary=part(ui.page,"diff-summary");
    expect(ui.page.querySelectorAll('[data-part="diff-bar"]')).toHaveLength(1);
    expect(bar.tagName).toBe("DIV");expect(bar).toHaveClass("ax-compare-diff__bar");
    expect(bar.firstElementChild).toBe(summary);expect(summary.tagName).toBe("P");
    expect(summary).toHaveClass("ax-compare-diff__summary");expect(summary).not.toHaveAttribute("role");expect(summary).not.toHaveAttribute("aria-live");
    expect(bar.previousElementSibling).toBe(ui.page.firstElementChild);
    expect(bar.nextElementSibling).toBe(part(ui.page,"panels"));
    expect(ui.page.lastElementChild).toBe(part(ui.page,"panels"));ui.unmount();
  }
});
