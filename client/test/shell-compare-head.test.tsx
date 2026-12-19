import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { redoDepth, undo, undoDepth } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { binderChapter, chapter, chapterPath, head, ok, proofRoutes, text, textPath, v1, working } from "./d20Fixtures";
import { compareEntry, liveView, openDraft, recordEditor, part } from "./d20Ui";
import { chaptersPath, deferred, mockBinderApi as mockApi, treeA } from "./helpers";

vi.mock("../src/editor/Editor", async (original) => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view); props.onReady?.(view);
  }} /> };
});
const path = chapterPath + "/working-state?view=editor-lineage";
const routes = [...proofRoutes, { method: "GET", path: textPath(v1), reply: ok(text(v1)) }];
const page = () => document.querySelector<HTMLElement>('[data-region="page"]');
const heading = () => screen.getByRole("heading", { name: "Compare versions and Draft head" });
async function entry(container: ParentNode) {
  await compareEntry(container);
  return screen.getByRole("button", { name: "Compare with Draft head" });
}

test("AXB-0210 AC1/AC4 same mounted Draft, backwards selection, history and scroll survive launch and Back", async () => {
  const { calls } = mockApi(routes);
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container);
  act(() => {
    view.dispatch(view.state.tr.insertText("x", 2));
    undo(view.state, view.dispatch);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 8, 2)));
    view.focus();
  });
  const { doc, selection } = view.state;
  const history = [undoDepth(view.state), redoDepth(view.state)];
  expect(history[1]).toBeGreaterThan(0);
  const draftHost = part(ui.container, "draft-host"), main = draftHost.parentElement!;
  main.scrollTop = 73;
  const launch = await entry(ui.container);
  fireEvent.click(launch);
  expect(screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" })).toHaveFocus();
  expect(draftHost).toHaveAttribute("hidden");
  expect(page()).toHaveClass("ax-compare-host", "ax-leaf");
  expect(page()?.firstElementChild).toHaveClass("ax-compare-host__header");
  expect(main.firstElementChild).toBe(draftHost);
  expect(main.scrollTop).toBe(0);
  expect(screen.queryByRole("textbox", { name: "Chapter text" })).toBeNull();
  await screen.findByRole("region", { name: "Text B" });
  expect(screen.getByRole("region", { name: "Text B" }).textContent).toBe(head);
  const back = screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" });
  expect(back).toHaveClass("ax-compare-host__back");
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 4))));
  main.scrollTop = 19;
  fireEvent.keyDown(back, { key: "Escape" });
  expect(page()).toBeNull(); expect(draftHost).not.toHaveAttribute("hidden");
  expect(main.scrollTop).toBe(73);
  expect(liveView(ui.container)).toBe(view);
  expect(view.state.doc).toBe(doc);
  expect(view.state.selection.eq(selection)).toBe(true);
  expect([undoDepth(view.state), redoDepth(view.state)]).toEqual(history);
  expect(view.dom).toHaveFocus();
  expect(calls.filter(c => c.path === path)).toHaveLength(2);
  expect(calls.every(c => c.method === "GET")).toBe(true);
});

test("AXB-0210 AC2 refuses missing, composing and locked editor without comparison reads", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([{ method: "GET", path, reply: () => held.promise }, ...routes]);
  const ui = render(<Shell tree={treeA} />);
  fireEvent.click(await screen.findByRole("button", { name: /Open Chapter 1/ }));
  const button = await entry(ui.container);
  button.focus(); fireEvent.click(button);
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveFocus(); expect(page()).toBeNull();
  await act(async () => held.resolve(ok(working)));
  const view = liveView(ui.container);
  expect(button).not.toHaveAttribute("aria-disabled");
  fireEvent.compositionStart(view.dom); fireEvent.click(button);
  expect(button).toHaveAttribute("aria-disabled", "true"); expect(page()).toBeNull();
  fireEvent.compositionEnd(view.dom);
  act(() => view.dispatch(view.state.tr.insertText("x", 2)));
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-disabled", "true"); expect(page()).toBeNull();
  expect(calls.filter(c => c.path.endsWith("/text") || c.method !== "GET")).toEqual([]);
  expect(calls.filter(c => c.path === path)).toHaveLength(1);
});

test("AXB-0210 AC2 pending restore and duplicate activation cannot start a new pair", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([...routes, { method: "POST", path: chapterPath + "/restore", reply: () => held.promise }]);
  const ui = render(<Shell tree={treeA} />);
  await openDraft(ui.container);
  const button = await entry(ui.container);
  fireEvent.click(part(ui.container, "version-restore"));
  fireEvent.click(button);
  expect(page()).toBeNull();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(calls.filter(c => c.path.endsWith("/text"))).toHaveLength(0);
  expect(calls.filter(c => c.path === path)).toHaveLength(1);
  ui.unmount();
  await act(async () => held.resolve({ status: 400, body: { error: { code: "validation_failed", message: "Request validation failed", details: null } } }));
  const api = mockApi(routes);
  const next = render(<Shell tree={treeA} />);
  await openDraft(next.container);
  const again = await entry(next.container);
  act(() => { fireEvent.click(again); fireEvent.click(again); });
  await screen.findByRole("region", { name: "Text A" });
  expect(api.calls.filter(c => c.path.endsWith("/text"))).toHaveLength(1);
  expect(api.calls.filter(c => c.path === path)).toHaveLength(2);
});

test("AXB-0210 AC3 Page key ownership and Escape return without Save/Send", async () => {
  const { calls } = mockApi(routes);
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container);
  fireEvent.click(await entry(ui.container));
  await screen.findByRole("region", { name: "Text A" });
  expect(fireEvent.keyDown(heading(), { code: "KeyS", ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(heading(), { code: "Enter", ctrlKey: true, shiftKey: true })).toBe(true);
  expect(fireEvent.keyDown(heading(), { code: "KeyS", metaKey: true })).toBe(true);
  expect(fireEvent.keyDown(heading(), { code: "Enter", metaKey: true, shiftKey: true })).toBe(true);
  const select = screen.getByRole("combobox", { name: "Version A" });
  select.addEventListener("keydown", event => event.preventDefault(), { once: true });
  fireEvent.keyDown(select, { key: "Escape" }); expect(page()).not.toBeNull();
  fireEvent.keyDown(heading(), { key: "Escape" });
  expect(page()).toBeNull(); expect(view.dom).toHaveFocus(); expect(liveView(ui.container)).toBe(view);
  expect(calls.filter(c => c.method !== "GET")).toEqual([]);
  fireEvent.click(await entry(ui.container)); fireEvent.click(part(ui.container, "history-door"));
  expect(page()).toBeNull(); expect(document.querySelector('[data-region="drawer"]')).toHaveFocus();
});

test("head Page chapter switch ignores late snapshot and returns only to current chapter", async () => {
  const other = { ...chapter, id: "ch_000000000002", order_key: "0000002000" };
  const otherState = { ...working, chapter: other, version: { ...working.version!, chapter_id: other.id } };
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    { method: "GET", path: chaptersPath, reply: ok({ chapters: [binderChapter, { ...binderChapter, ...other, title: "Beyond the ash" }] }) },
    { method: "GET", path, reply: (_, n) => n ? held.promise : ok(working) },
    { method: "GET", path: "/api/chapters/" + other.id + "/working-state?view=editor-lineage", reply: ok(otherState) },
    ...routes,
  ]);
  const ui = render(<Shell tree={treeA} />);
  const old = await openDraft(ui.container);
  fireEvent.click(await entry(ui.container));
  await waitFor(() => expect(calls.filter(c => c.path === path)).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: /Open Chapter 2/ }));
  await screen.findByRole("textbox", { name: "Chapter text" });
  const current = liveView(ui.container), selection = current.state.selection;
  expect(old.isDestroyed).toBe(true);
  await act(async () => held.resolve(ok(working)));
  expect(page()).toBeNull(); expect(current.dom).toHaveFocus();
  expect(liveView(ui.container)).toBe(current); expect(current.state.selection).toBe(selection);
});
