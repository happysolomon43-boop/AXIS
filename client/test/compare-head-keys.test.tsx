import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { ComparePage } from "../src/history/ComparePage";
import { chapter, chapterPath, choices, ok, text, textPath, v1, v2, v3, working } from "./d20Fixtures";
import { K1, K2, K3, kIds, mountPair, part, recordScrolling, root } from "./diffFixtures";
import { deferred, mockApi } from "./helpers";
const headPath = chapterPath + "/working-state?view=editor-lineage";
const snapshot = { ...working, draft: { ...working.draft!, content: K2, blocks: [{ ordinal: 1, kind: "paragraph" as const, text: K2, block_uid: null }] } };
function chord(target: EventTarget, init: KeyboardEventInit, altGraph = false, prevented = false) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init });
  if (altGraph) Object.defineProperty(event, "getModifierState", { value: (key: string) => key === "AltGraph" });
  if (prevented) event.preventDefault();
  act(() => { target.dispatchEvent(event); });
  return event;
}
function step(page: ParentNode, index: number) {
  expect(part(page, "change-position").textContent).toBe("Change " + (index + 1) + " of 2");
  expect([...page.querySelectorAll('[aria-current="true"]')]).toEqual([...page.querySelectorAll('[data-part="change-run"][data-change="' + index + '"]')]);
}
async function mountHead() {
  const { calls } = mockApi([
    { method: "GET", path: textPath(v1), reply: ok(text(v1, K1)) },
    { method: "GET", path: textPath(v2), reply: ok(text(v2, K1)) },
    { method: "GET", path: headPath, reply: ok(snapshot) },
  ]);
  const ui = render(<ComparePage chapterId={chapter.id} versions={choices} a={v1} b="draft-head" headEnabled />);
  await screen.findByRole("region", { name: "Text A" });
  return { ...ui, calls, page: root(ui.container) };
}
test.each([false, true])("AXB-0212 AC1 F7 and alternatives wrap with exact scroll and focus, head mode %s", async head => {
  const scroll = recordScrolling();
  const ui = head ? await mountHead() : await mountPair(kIds[0], kIds[1]);
  try {
    const page = ui.page, region = screen.getByRole("region", { name: "Text A" }); region.focus();
    expect(chord(region, { key: "F7" }).defaultPrevented).toBe(true); step(page, 0);
    expect(chord(region, { key: "F7", shiftKey: true }).defaultPrevented).toBe(true); step(page, 1);
    expect(chord(region, { code: "ArrowDown", ctrlKey: true, altKey: true }).defaultPrevented).toBe(true); step(page, 0);
    expect(chord(region, { code: "ArrowUp", metaKey: true, altKey: true }).defaultPrevented).toBe(true); step(page, 1);
    expect(region).toHaveFocus();
    expect(scroll.calls.map(c => c.text)).toEqual(["cat", "dog", "mat.", "rug.", "cat", "dog", "mat.", "rug."]);
    expect(scroll.calls.every(c => JSON.stringify(c.options) === JSON.stringify({ block: "center", inline: "nearest" }))).toBe(true);
    fireEvent.click(part(page, "swap"));
    expect(part(page, "change-position")).toBeNull();
    expect(page.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
    expect(ui.calls).toHaveLength(2);
    expect(chord(region, { key: "F7" }).defaultPrevented).toBe(true); step(page, 0);
    if (head) {
      fireEvent.click(part(page, "refresh-head"));
      expect(part(page, "change-position")).toBeNull();
      await screen.findByRole("region", { name: "Text A" });
      expect(part(page, "change-position")).toBeNull();
      expect(ui.calls).toHaveLength(4);
    }
    expect(ui.calls.every(c => c.method === "GET")).toBe(true);
  } finally { ui.unmount(); scroll.restore(); }
});
test("AXB-0212 AC2 rejected keys, native fields, nonchanges and disposed listener", async () => {
  const ui = await mountHead(), page = ui.page;
  const region = screen.getByRole("region", { name: "Text A" });
  const foreign = document.createElement("div"); document.body.append(foreign);
  const input = document.createElement("input"), textarea = document.createElement("textarea"); page.append(input, textarea);
  try {
    for (const [target, init, altGraph] of [
      [region, { key: "F7", isComposing: true }, false], [region, { key: "F7" }, true],
      [region, { key: "F7", ctrlKey: true }, false], [region, { key: "F7", metaKey: true }, false],
      [region, { key: "F7", altKey: true }, false], [region, { code: "ArrowDown", altKey: true }, false],
      [region, { code: "ArrowUp", ctrlKey: true, altKey: true, shiftKey: true }, false],
      [region, { code: "ArrowDown", ctrlKey: true, altKey: true, isComposing: true }, false],
      [part(page, "select-a"), { key: "F7" }, false], [input, { key: "F7" }, false],
      [textarea, { key: "F7" }, false], [foreign, { key: "F7" }, false], [window, { key: "F7" }, false],
    ] as const) {
      expect(chord(target, init, altGraph).defaultPrevented).toBe(false);
      expect(part(page, "change-position")).toBeNull();
    }
    chord(region, { key: "F7" }, false, true); expect(part(page, "change-position")).toBeNull();
    fireEvent.click(part(page, "previous-change")); step(page, 1);
    fireEvent.click(part(page, "next-change")); step(page, 0);
  } finally { input.remove(); textarea.remove(); foreign.remove(); ui.unmount(); }
  expect(chord(document.body, { key: "F7" }).defaultPrevented).toBe(false);
  const identical = await mountPair(kIds[1], kIds[2]);
  expect(chord(document.body, { key: "F7" }).defaultPrevented).toBe(false);
  identical.unmount();
  const held = deferred<ReturnType<typeof ok>>();
  mockApi([{ method: "GET", path: textPath(v1), reply: () => held.promise }, { method: "GET", path: headPath, reply: ok(snapshot) }]);
  const loading = render(<ComparePage chapterId={chapter.id} versions={choices} a={v1} b="draft-head" headEnabled />);
  expect(chord(document.body, { key: "F7" }).defaultPrevented).toBe(false);
  await act(async () => held.resolve({ status: 500, body: null }));
  await screen.findByRole("alert");
  expect(chord(document.body, { key: "F7" }).defaultPrevented).toBe(false);
  loading.unmount();
  render(<ComparePage chapterId={chapter.id} versions={choices.slice(-1)} a={v1} b={null} />);
  expect(chord(document.body, { key: "F7" }).defaultPrevented).toBe(false);
});
