import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { redoDepth, undo, undoDepth } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import { Schema } from "prosemirror-model";
import { EditorView } from "prosemirror-view";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { binderChapter, chapter, chapterPath, head, history, ok, preview, proofRoutes, text, textPath, v1, v3, working } from "./d20Fixtures";
import { compareEntry, liveView, openDraft, recordEditor, part } from "./d20Ui";
import { chaptersPath, deferred, mockBinderApi as mockApi, treeA } from "./helpers";

let attachReplacement: ((view: EditorView) => void) | undefined;
vi.mock("../src/editor/Editor", async (original) => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view);
    attachReplacement = props.onReady;
    props.onReady?.(view);
  }} /> };
});

const pairReads = [
  { method: "GET", path: textPath(v1), reply: ok(text(v1)) },
  { method: "GET", path: textPath(v3), reply: ok(text(v3)) },
];
const page = () => document.querySelector<HTMLElement>('[data-region="page"]');
const drawer = () => document.querySelector<HTMLElement>('[data-region="drawer"]');
const heading = () => screen.getByRole("heading", { name: "Compare versions" });

test("AC1 keeps the same Draft, backwards selection, document, undo history and scroll position", async () => {
  const second = "Second paragraph.";
  const two = { ...working, draft: { ...working.draft!, content: `${head}\n\n${second}`, blocks: [
    ...working.draft!.blocks, { ordinal: 2, kind: "paragraph", text: second, block_uid: null },
  ] } };
  const { calls } = mockApi([{ method: "GET", path: chapterPath + "/working-state?view=editor-lineage", reply: ok(two) }, ...proofRoutes, ...pairReads]);
  const { container } = render(<Shell tree={treeA} />);
  const view = await openDraft(container);
  act(() => {
    view.dispatch(view.state.tr.insertText("x", 2));
    undo(view.state, view.dispatch);
    const pos = view.state.doc.firstChild!.nodeSize;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 8, pos + 2)));
    view.focus();
  });
  const { doc, selection } = view.state;
  const history = [undoDepth(view.state), redoDepth(view.state)];
  expect(history[1]).toBeGreaterThan(0);
  const draftHost = part(container, "draft-host");
  const main = draftHost.parentElement!;
  main.scrollTop = 73;
  const compare = await compareEntry(container);
  fireEvent.click(compare);
  expect(screen.getByRole("button", { name: "Back to Ashfall, paragraph 2" })).toHaveFocus();
  expect(drawer()).toBeNull();
  expect(main.firstElementChild).toBe(draftHost);
  expect(draftHost.nextElementSibling).toBe(page());
  expect(draftHost).toHaveAttribute("hidden");
  expect(draftHost).not.toHaveAttribute("inert");
  expect(draftHost).not.toHaveAttribute("aria-hidden");
  expect(draftHost).not.toHaveAttribute("style");
  expect(page()).toHaveClass("ax-compare-host");
  expect(page()?.firstElementChild).toHaveClass("ax-compare-host__header");
  expect(page()?.lastElementChild).toHaveAttribute("data-surface", "compare");
  const back = screen.getByRole("button", { name: "Back to Ashfall, paragraph 2" });
  expect(back).toHaveClass("ax-compare-host__back");
  expect(back).toHaveAttribute("data-part", "compare-back");
  expect(back.firstElementChild).toHaveAttribute("aria-hidden", "true");
  expect(back.firstElementChild).toHaveAttribute("width", "16");
  expect(main.scrollTop).toBe(0);
  await screen.findByRole("region", { name: "Text A" });
  main.scrollTop = 19;
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, selection.head))));
  const dispatch = vi.spyOn(view, "dispatch");
  fireEvent.click(back);
  expect(dispatch).toHaveBeenCalledTimes(1);
  const transaction = dispatch.mock.calls[0][0];
  expect(transaction.steps).toEqual([]);
  expect(transaction.selection).toBe(selection);
  expect(transaction.getMeta("addToHistory")).toBe(false);
  dispatch.mockRestore();
  expect(page()).toBeNull();
  expect(main.firstElementChild).toBe(draftHost);
  expect(draftHost).not.toHaveAttribute("hidden");
  expect(main.scrollTop).toBe(73);
  expect(liveView(container)).toBe(view);
  expect(view.state.doc).toBe(doc);
  expect([view.state.selection.anchor, view.state.selection.head]).toEqual([selection.anchor, selection.head]);
  expect([undoDepth(view.state), redoDepth(view.state)]).toEqual(history);
  expect(view.dom).toHaveFocus();
  expect(calls.every(call => call.method === "GET")).toBe(true);
});

test("AC2 live guards reject composition, absent view and locked Draft before any comparison read", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([{ method: "GET", path: chapterPath + "/working-state?view=editor-lineage", reply: () => held.promise }, ...proofRoutes]);
  const { container } = render(<Shell tree={treeA} />);
  fireEvent.click(await screen.findByRole("button", { name: /Open Chapter 1/ }));
  const compare = await compareEntry(container);
  compare.focus();
  fireEvent.click(compare);
  expect(compare).toHaveFocus();
  expect(compare).toHaveAttribute("aria-disabled", "true");
  expect(page()).toBeNull();

  await act(async () => held.resolve(ok(working)));
  const view = liveView(container);
  expect(compare).not.toHaveAttribute("aria-disabled");
  fireEvent.compositionStart(view.dom);
  compare.focus();
  fireEvent.click(compare);
  expect(compare).toHaveAttribute("aria-disabled", "true");
  expect(compare).toHaveFocus();
  expect(page()).toBeNull();
  fireEvent.compositionEnd(view.dom);
  expect(compare).not.toHaveAttribute("aria-disabled");
  act(() => view.dispatch(view.state.tr.insertText("x", 2)));
  fireEvent.click(compare);
  expect(compare).toHaveAttribute("aria-disabled", "true");
  expect(page()).toBeNull();
  expect(calls.filter(call => call.path.endsWith("/text") || call.method !== "GET")).toEqual([]);
  expect(view.state.doc.textContent).toBe("Kxeep my line.");
});

test("AC3 Page keys never run Draft commands and Escape and the History door return to the correct focus", async () => {
  const { calls } = mockApi([...proofRoutes, ...pairReads]);
  const { container } = render(<Shell tree={treeA} />);
  const view = await openDraft(container);
  fireEvent.click(await compareEntry(container));
  await screen.findByRole("region", { name: "Text A" });
  expect(fireEvent.keyDown(heading(), { code: "KeyS", ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(heading(), { code: "Enter", ctrlKey: true, shiftKey: true })).toBe(true);
  const select = screen.getByRole("combobox", { name: "Version A" });
  select.addEventListener("keydown", event => event.preventDefault(), { once: true });
  fireEvent.keyDown(select, { key: "Escape" });
  expect(page()).not.toBeNull();
  const back = screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" });
  fireEvent.keyDown(back, { key: "Escape", isComposing: true });
  expect(page()).not.toBeNull();
  fireEvent.keyDown(back, { key: "Escape" });
  expect(page()).toBeNull();
  expect(view.dom).toHaveFocus();
  expect(part(container, "draft-host")).not.toHaveAttribute("hidden");

  fireEvent.click(await compareEntry(container));
  fireEvent.click(part(container, "history-door"));
  expect(page()).toBeNull();
  expect(drawer()).toHaveFocus();
  expect(view.dom).not.toHaveFocus();
  expect(calls.every(call => call.method === "GET")).toBe(true);
});

test("AC4 an accepted chapter switch discards the read and leaves the next chapter's editor in focus", async () => {
  const other = { ...chapter, id: "ch_000000000002", order_key: "0000002000" };
  const next = { ...working, chapter: other, version: { ...working.version!, chapter_id: other.id } };
  const pending = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    { method: "GET", path: chaptersPath, reply: ok({ chapters: [binderChapter, { ...binderChapter, ...other, title: "Beyond the ash" }] }) },
    { method: "GET", path: `/api/chapters/${other.id}/working-state?view=editor-lineage`, reply: ok(next) },
    { method: "GET", path: textPath(v1), reply: () => pending.promise },
    ...proofRoutes, pairReads[1],
  ]);
  const { container } = render(<Shell tree={treeA} />);
  const old = await openDraft(container);
  fireEvent.click(await compareEntry(container));
  expect(await screen.findByText("Comparing versions…")).toHaveAttribute("role","status");
  await waitFor(() => expect(calls.some(call => call.path === textPath(v1))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: /Open Chapter 2/ }));
  await screen.findByRole("textbox", { name: "Chapter text" });
  const current = liveView(container);
  expect(current).not.toBe(old);
  expect(old.isDestroyed).toBe(true);
  expect(current.dom).toHaveFocus();
  const selection = current.state.selection;
  await act(async () => pending.resolve(ok(text(v1))));
  expect(page()).toBeNull();
  expect(drawer()).toBeNull();
  expect(liveView(container)).toBe(current);
  expect(current.state.selection).toBe(selection);
  expect(current.dom).toHaveFocus();
  expect(screen.queryByRole("region", { name: "Text A" })).toBeNull();
});

test("AXB-0488 uses the neutral name when the admitted chapter has no title", async () => {
  mockApi([
    { method: "GET", path: chaptersPath, reply: ok({ chapters: [{ ...binderChapter, title: null }] }) },
    ...proofRoutes, ...pairReads,
  ]);
  const { container } = render(<Shell tree={treeA} />);
  await openDraft(container);
  fireEvent.click(await compareEntry(container));
  const back = await screen.findByRole("button", { name: "Back to text" });
  expect(back.textContent).toBe("Back to text");
  expect(back).toHaveAttribute("aria-label", "Back to text");
  expect(back.parentElement?.querySelector('[data-part="compare-back-context"]')).toBeNull();
});

test("AXB-0499 retired A cannot move or focus either Draft; B recovers its own opening selection", async () => {
  const other = { ...chapter, id: "ch_000000000002", order_key: "0000002000" };
  const nextBase = "/api/chapters/" + other.id;
  const nextIds = new Map([[v1, "ver_000000000011"], [history.active_version_id!, "ver_000000000012"], [v3, "ver_000000000013"]]);
  const B1 = nextIds.get(v1)!, B2 = nextIds.get(history.active_version_id!)!, B3 = nextIds.get(v3)!;
  const nextVersion = <T extends { id: string; chapter_id: string; parent_version: string | null }>(row: T) => ({
    ...row, id: nextIds.get(row.id)!, chapter_id: other.id,
    parent_version: row.parent_version ? nextIds.get(row.parent_version)! : null,
  });
  const a = [deferred<ReturnType<typeof ok>>(), deferred<ReturnType<typeof ok>>()];
  const b = [deferred<ReturnType<typeof ok>>(), deferred<ReturnType<typeof ok>>()];
  const blocks = Array.from({ length: 14 }, (_, index) => ({
    ordinal: index + 1, kind: "paragraph" as const, text: "Paragraph " + (index + 1), block_uid: null,
  }));
  const draft = { ...working.draft!, blocks, content: blocks.map(row => row.text).join("\n\n") };
  const next = { ...working, active_version_id: B2, draft: { ...draft, base_version: B3 }, chapter: other, version: nextVersion(working.version!) };
  const paths = [textPath(v1), textPath(v3), nextBase + "/versions/" + B1 + "/text", nextBase + "/versions/" + B3 + "/text"];
  const { allCalls } = mockApi([
    { method: "GET", path: chaptersPath, reply: ok({ chapters: [
      { ...binderChapter, title: "River Gate" }, { ...binderChapter, ...other, title: "Wood Hall", version_id: B3, active_version_id: B2 },
    ] }) },
    { method: "GET", path: chapterPath + "/working-state?view=editor-lineage", reply: ok({ ...working, draft }) },
    { method: "GET", path: nextBase + "/working-state?view=editor-lineage", reply: ok(next) },
    { method: "GET", path: nextBase + "/history", reply: ok({ ...history, chapter: other, active_version_id: B2, versions: history.versions.map(v => ({ ...nextVersion(v), snapshot: v.snapshot ? { ...v.snapshot, chapter_id: other.id, version_id: nextIds.get(v.id)! } : null })) }) },
    { method: "GET", path: nextBase + "/versions/" + B1, reply: ok({ ...preview(v1), chapter: other, version: nextVersion(preview(v1).version) }) },
    ...paths.map((path, i) => ({ path, method: "GET", reply: () => [...a, ...b][i].promise })),
    ...proofRoutes,
  ]);
  const { container, unmount } = render(<Shell tree={treeA} />);
  function select(view: EditorView, anchor: number, head: number) {
    act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head))));
    return view.state.selection;
  }
  const old = await openDraft(container);
  const oldSelection = select(old, 8, 2);
  fireEvent.click(await compareEntry(container));
  await screen.findByRole("button", { name: "Back to River Gate, paragraph 1" });
  const reads = () => allCalls.filter(call => /^\/api\/chapters\/[^/]+\/versions\/[^/]+\/text$/.test(call.path))
    .map(call => [call.method, call.path, call.body]);
  const expectedReads = paths.map(path => ["GET", path, undefined]);
  await waitFor(() => expect(reads()).toEqual(expectedReads.slice(0, 2)));
  const oldDocument = old.state.doc;
  const oldFocus = vi.spyOn(old, "focus"), oldDispatch = vi.spyOn(old, "dispatch");
  fireEvent.click(screen.getByRole("button", { name: /Open Chapter 2/ }));
  await waitFor(() => expect(liveView(container)).not.toBe(old));
  const current = liveView(container);
  const selection = select(current, 7, 3);
  const currentDocument = current.state.doc;
  fireEvent.click(part(container, "history-door"));
  const nextRow = `[data-version-id="${B1}"] [data-part=version-open]`;
  await waitFor(() => expect(container.querySelector(nextRow)).toBeInTheDocument());
  fireEvent.click(container.querySelector(nextRow)!);
  fireEvent.click(await screen.findByRole("button", { name: "Compare" }));
  const currentBack = await screen.findByRole("button", { name: "Back to Wood Hall, paragraph 1" });
  await waitFor(() => expect(reads()).toEqual(expectedReads));
  oldFocus.mockClear();
  oldDispatch.mockClear();
  await act(async () => { a[0].resolve(ok(text(v1))); a[1].resolve(ok(text(v3))); });
  expect(old.state.selection.eq(oldSelection)).toBe(true);
  expect(old.state.doc).toBe(oldDocument);
  expect(oldFocus).not.toHaveBeenCalled();
  expect(oldDispatch).not.toHaveBeenCalled();
  expect(currentBack).toHaveFocus();
  expect(screen.getByRole("button", { name: "Back to Wood Hall, paragraph 1" })).toBe(currentBack);
  expect(screen.queryByRole("button", { name: "Back to River Gate, paragraph 1" })).toBeNull();
  expect(page()?.querySelectorAll('[data-part="compare-back"]')).toHaveLength(1);
  expect(screen.getByText("Comparing versions…")).toHaveAttribute("role", "status");
  expect(screen.queryByRole("region", { name: "Text A" })).toBeNull();
  select(current, 4, 4);
  await act(async () => {
    b[0].resolve(ok({ ...text(v1), chapter_id: other.id, version_id: B1 }));
    b[1].resolve(ok({ ...text(v3), chapter_id: other.id, version_id: B3 }));
  });
  await screen.findByRole("region", { name: "Text A" });
  fireEvent.keyDown(currentBack, { key: "Escape" });
  expect(page()).toBeNull();
  expect(liveView(container)).toBe(current);
  expect(current.dom).toHaveFocus();
  expect(current.state.selection.eq(selection)).toBe(true);
  expect(current.state.doc).toBe(currentDocument);
  expect(old.state.selection.eq(oldSelection)).toBe(true);
  expect(old.state.doc).toBe(oldDocument);
  expect(oldFocus).not.toHaveBeenCalled();
  expect(oldDispatch).not.toHaveBeenCalled();
  oldFocus.mockRestore();
  oldDispatch.mockRestore();
  await act(async () => unmount());
  expect(reads()).toEqual(expectedReads);
  expect(allCalls.every(call => call.method === "GET")).toBe(true);
});

test("AXB-0487 captures the named place at admission, not the subsequent live selection", async () => {
  const blocks = Array.from({ length: 14 }, (_, index) => ({
    ordinal: index + 1, kind: "paragraph" as const, text: "Paragraph " + (index + 1), block_uid: null,
  }));
  const draft = { ...working.draft!, blocks, content: blocks.map(row => row.text).join("\n\n") };
  mockApi([
    { method: "GET", path: chaptersPath, reply: ok({ chapters: [{ ...binderChapter, title: "River Gate" }] }) },
    { method: "GET", path: chapterPath + "/working-state?view=editor-lineage", reply: ok({ ...working, draft }) },
    ...proofRoutes, ...pairReads,
  ]);
  const { container } = render(<Shell tree={treeA} />);
  const view = await openDraft(container);
  const pos = Array.from({ length: 13 }, (_, i) => view.state.doc.child(i).nodeSize).reduce((a,b) => a+b, 1);
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos))));
  fireEvent.click(await compareEntry(container));
  const back = await screen.findByRole("button",{name:"Back to River Gate, paragraph 14"});
  expect(back).toHaveAttribute("aria-label", "Back to River Gate, paragraph 14");
  expect(back.nextElementSibling).toHaveTextContent(/^River Gate$/);
  expect(back.nextElementSibling).toHaveAttribute("aria-hidden", "true");
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))));
  await screen.findByRole("region", { name: "Text A" });
  const versionA = screen.getByLabelText("Version A");
  expect(versionA).toHaveValue(v1);
  fireEvent.click(screen.getByRole("button", { name: "Swap" }));
  expect(versionA).toHaveValue(v3);
  expect(screen.getByRole("button", { name: "Back to River Gate, paragraph 14" })).toBe(back);
  fireEvent.click(back);
  expect(view.dom).toHaveFocus();
  expect(view.state.selection.head).toBe(pos);
});

test("AXB-0495 AC3 sends no return transaction when the opening selection already matches", async () => {
  mockApi([...proofRoutes, ...pairReads]);
  const { container } = render(<Shell tree={treeA} />);
  const view = await openDraft(container);
  fireEvent.click(await compareEntry(container));
  const selection = view.state.selection;
  const dispatch = vi.spyOn(view, "dispatch");
  fireEvent.click(part(container, "compare-back"));
  expect(dispatch).not.toHaveBeenCalled();
  expect(view.state.selection).toBe(selection);
  dispatch.mockRestore();
});

test.each([false, true])("AXB-0498 returns native stored marks for range=%s", async range => {
  const { calls } = mockApi([...proofRoutes, ...pairReads]);
  const { container } = render(<Shell tree={treeA} />);
  const view = await openDraft(container);
  // Draft does not expose mark editing. Verify the restoration aperture
  // using the same real view and a test-only compatible schema, before capture.
  expect(view.state.schema.marks.em).toBeUndefined();
  const original = view.state;
  const schema = new Schema({
    nodes: original.schema.spec.nodes,
    marks: { em: { toDOM: () => ["em", 0] } },
  });
  const markedDoc = schema.nodeFromJSON(original.doc.toJSON());
  act(() => view.updateState(EditorState.create({ doc: markedDoc, plugins: original.plugins })));
  expect(view.state.doc.toJSON()).toEqual(original.doc.toJSON());
  const mark = schema.marks.em.create();
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range ? 8 : 3, range ? 2 : 3))));
  const opening = view.state.selection, doc = view.state.doc;
  fireEvent.click(await compareEntry(container));
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 5)).setStoredMarks([mark])));
  expect(view.state.storedMarks?.map(m => m.type.name)).toEqual(["em"]);
  fireEvent.click(part(container, "compare-back"));
  expect(view.state.selection.eq(opening)).toBe(true);
  expect(view.state.storedMarks).toEqual(range ? null : [mark]);
  expect(view.state.doc).toBe(doc);
  expect(calls.every(c => c.method === "GET")).toBe(true);
});

test.each(["doc", "replacement", "detach", "shell-compose", "view-compose", "History", "Pad"] as const)(
  "AXB-0498 invalid or non-user return %s never replays opening coordinates", async branch => {
    mockApi([...proofRoutes, ...pairReads]);
    const { container } = render(<Shell tree={treeA} />);
    const original = await openDraft(container);
    const select = (view: EditorView, a: number, h = a) =>
      view.state.tr.setSelection(TextSelection.create(view.state.doc, a, h));
    act(() => original.dispatch(select(original, 8, 2)));
    fireEvent.click(await compareEntry(container));
    act(() => original.dispatch(select(original, 5)));
    const before = original.state.selection;
    const old = vi.spyOn(original, "dispatch");
    let replacement: EditorView | undefined, parent: HTMLElement | null = null, composing: {mockRestore():void} | undefined;
    try {
      if (branch === "doc") {
        act(() => {
          const changed = original.state.apply(original.state.tr.insertText("x", 2));
          const state = changed.apply(changed.tr.setSelection(TextSelection.create(changed.doc, 3)));
          original.updateState(state);
        });
      } else if (branch === "replacement") {
        const mount = document.createElement("div");
        original.dom.parentElement!.append(mount);
        replacement = new EditorView({ mount }, { state: original.state });
        act(() => attachReplacement!(replacement!));
      } else if (branch === "detach") {
        parent = original.dom.parentElement;
        original.dom.remove();
      } else if (branch === "shell-compose") {
        fireEvent.compositionStart(original.dom);
        composing = vi.spyOn(original, "composing", "get").mockReturnValue(false);
      } else if (branch === "view-compose") {
        composing = vi.spyOn(original, "composing", "get").mockReturnValue(true);
      }
      const witness = replacement ? vi.spyOn(replacement, "dispatch") : null;
      if (branch === "doc" || branch === "replacement") fireEvent.keyDown(part(container, "compare-back"), { key: "Escape" });
      else if (branch === "History" || branch === "Pad") fireEvent.click(part(container, branch === "History" ? "history-door" : "pad-door"));
      else fireEvent.click(part(container, "compare-back"));
      expect(page()).toBeNull();
      expect(old).not.toHaveBeenCalled();
      if (branch === "doc") expect(original.state.selection.head).toBe(3);
      else expect(original.state.selection).toBe(before);
      if (branch === "replacement") {
        expect(witness).not.toHaveBeenCalled();
        expect(replacement?.state.selection.head).toBe(5);
        expect(replacement?.dom).toHaveFocus();
      }
      if (branch === "detach") expect(part(container, "history-door")).toHaveFocus();
      if (branch === "History" || branch === "Pad") expect(original.dom).not.toHaveFocus();
    } finally {
      composing?.mockRestore();
      if (branch === "shell-compose") fireEvent.compositionEnd(original.dom);
      if (branch === "replacement") {
        act(() => attachReplacement!(original));
        replacement?.destroy();
        replacement?.dom.remove();
      }
      if (parent) parent.append(original.dom);
      old.mockRestore();
    }
  },
);

test("AXB-0497 pair settlement and selection do not re-focus Back", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  mockApi([...proofRoutes,
    { ...pairReads[0], reply: () => held.promise }, pairReads[1],
    { method: "GET", path: textPath(history.active_version_id!), reply: ok(text(history.active_version_id!)) },
  ]);
  const { container } = render(<Shell tree={treeA} />);
  await openDraft(container);
  fireEvent.click(await compareEntry(container));
  expect(part(container, "compare-back")).toHaveFocus();
  const pair = screen.getByRole("combobox", { name: "Version A" });
  pair.focus();
  await act(async () => held.resolve(ok(text(v1))));
  await screen.findByRole("region", { name: "Text A" });
  expect(pair).toHaveFocus();
  fireEvent.change(pair, { target: { value: history.active_version_id! } });
  await screen.findByRole("region", { name: "Text A" });
  expect(pair).toHaveFocus();
});
