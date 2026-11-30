import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { StrictMode } from "react";
import { ComparePage } from "../src/history/ComparePage";
import { chapter, chapterPath, choices, ok, rawV1, rawV2, text, textPath, v1, v2, v3, working } from "./d20Fixtures";
import { deferred, mockApi } from "./helpers";
const headPath = chapterPath + "/working-state?view=editor-lineage";
const region = (side: string) => screen.getByRole("region", { name: "Text " + side });
const body = (side: string) => region(side).firstElementChild!.textContent;
const chip = (side: string) => screen.getByRole("group", { name: "Side " + side });
const button = (name: string) => screen.getByRole("button", { name });
const root = () => document.querySelector('[data-surface="compare"]')!;
const part = (name: string) => root().querySelector<HTMLElement>('[data-part="' + name + '"]');
const saved = [v1, v2, v3].map(id => ({ method: "GET", path: textPath(id), reply: ok(text(id)) }));
const h2 = { ...working, draft: { ...working.draft!, revision: 2, content: "Keep my second line.", blocks: [{ ordinal: 1, kind: "paragraph" as const, text: "Keep my second line.", block_uid: null }] } };
const headWith = (content: string, blocks: NonNullable<typeof working.draft>["blocks"]) => ({ ...working, draft: { ...working.draft!, content, blocks } });
function mount(headEnabled = true, singleton = false) {
  return render(<StrictMode><ComparePage chapterId={chapter.id} versions={singleton ? choices.filter(c => c.id === v1) : choices} a={v1} b={headEnabled ? "draft-head" : singleton ? null : v3} timeZone="UTC" headEnabled={headEnabled} /></StrictMode>);
}

import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { K6, K7 } from "./diffFixtures";
import * as diff from "../src/history/wordDiff";

test("AXB-0208 AC5 head ready disclosure order, classes, exact IDs and native controls", async () => {
  mockApi([...saved, { method: "GET", path: headPath, reply: ok(working) }]);
  mount();
  expect(root()).toHaveAttribute("data-head-pair", "true");
  expect(part("head-disclosure")).toBeNull();
  await screen.findByRole("region", { name: "Text B" });
  const disclosure = part("head-disclosure")!;
  expect(disclosure.parentElement).toBe(part("diff-bar"));
  expect(disclosure.parentElement!.lastElementChild).toBe(disclosure);
  expect(disclosure).toHaveClass("ax-compare-head__disclosure");
  expect(disclosure.parentElement).toHaveClass("ax-compare-diff__bar", "ax-compare-head__bar");
  expect([...disclosure.children].map(e => e.getAttribute("data-part"))).toEqual(["head-snapshot-note", "head-read-note", "head-coverage-note", "refresh-head"]);
  const notes = [...disclosure.querySelectorAll("p")];
  expect(notes.every(e => e.id && e.classList.contains("ax-compare-head__note") && !e.hasAttribute("role"))).toBe(true);
  expect(notes[2]).toHaveClass("ax-compare-head__coverage");
  expect(region("B").getAttribute("aria-describedby")).toBe(notes.map(e => e.id).join(" "));
  const refresh = part("refresh-head")!;
  expect(refresh).toHaveClass("ax-button", "ax-button--secondary", "ax-compare-head__refresh");
  expect(refresh).toHaveAttribute("type", "button");
  expect(refresh).not.toHaveAttribute("tabindex");
  expect(root().querySelectorAll('[role="region"]')).toHaveLength(2);
  expect(root().querySelector('[data-part="change-run"]')).toBeInTheDocument();
  fireEvent.click(button("Next change"));
  expect(disclosure.previousElementSibling).toBe(part("change-position"));
});

test("AXB-0208 AC5 too-large and derivation failure keep exact unmarked bodies and limitations", async () => {
  mockApi([{ method: "GET", path: textPath(v1), reply: ok(text(v1, K6)) }, { method: "GET", path: headPath, reply: ok(headWith(K7, [{ ordinal: 1, kind: "paragraph", text: K7, block_uid: null }])) }]);
  const first = mount();
  await screen.findByRole("region", { name: "Text A" });
  expect(root()).toHaveAttribute("data-diff", "too-large");
  expect(part("diff-summary")!.textContent).toBe("These texts differ too much to mark word by word. The text is shown unmarked.");
  expect([body("A"), body("B")]).toEqual([K6, K7]);
  expect(root().querySelectorAll('[data-part="change-run"]')).toHaveLength(0);
  expect(part("head-coverage-note")).toBeInTheDocument();
  first.unmount();
  const spy = vi.spyOn(diff, "diffWordTokens").mockImplementation(() => { throw new Error("fixture derivation failure"); });
  try {
    mockApi([...saved, { method: "GET", path: headPath, reply: ok(working) }]);
    mount();
    await screen.findByRole("region", { name: "Text B" });
    expect(root()).toHaveAttribute("data-diff", "failed");
    expect([body("A"), body("B")]).toEqual([rawV1, "Keep my line."]);
    expect(root().querySelectorAll('[data-part="change-run"]')).toHaveLength(0);
    expect(part("head-coverage-note")).toBeInTheDocument();
  } finally { spy.mockRestore(); }
});

test("DV27-4 scoped head styles, inherited import order, wrap, touch, and system colours", () => {
  const css = readFileSync("src/styles/compare-head.css", "utf8");
  const source = readFileSync("src/history/ComparePage.tsx", "utf8");
  expect(source).toContain('import "../styles/compare-diff.css";\nimport "../styles/compare-head.css";');
  for (const selector of css.matchAll(/(?:^|[{}])\s*([^{}@][^{}]*)\{/gm)) {
    if (selector[1].trim().startsWith("@")) continue;
    expect(selector[1].trim()).toContain('[data-surface="compare"][data-head-pair="true"]');
  }
  for (const required of ["max-inline-size: var(--ax-compare-measure)", "flex: 0 0 100%", "border-block-end: 2px dashed var(--ax-color-border-control)", "min-block-size: var(--ax-size-hit-touch)", "overflow-wrap: anywhere", "border-block-end-color: CanvasText", "outline: 2px solid CanvasText", "@media (max-width: 767px)"]) expect(css).toContain(required);
});
