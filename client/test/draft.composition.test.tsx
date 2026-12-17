import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import type { EditorView } from "prosemirror-view";
import { Draft } from "../src/draft/Draft";
import { workingRead } from "./writeFixtures";
import { afterEach, expect, test, vi } from "vitest";
import type { CaptureRequest } from "../src/api/types";
import { advance, chapterA, draftNone, edit, fakeClock, mountDraft, putOk } from "./draftFixtures";
import { detailText, reply } from "./d06.fixtures";
import { deferred, mockApi } from "./helpers";
import { capturePath, captureReply } from "./snapshotCaptureFixtures";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function frames() {
  const frame = new Map<number, FrameRequestCallback>();
  const all = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame.set(++id, callback);
    all.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => { frame.delete(key); });
  return {
    queued: () => Array.from(frame.keys()),
    run: (key: number) => act(() => { frame.delete(key); all.get(key)?.(0); }),
    flush: () => act(() => {
      const current = [...frame.values()];
      frame.clear();
      current.forEach(callback => callback(0));
    }),
  };
}

test("D55 Draft composition preserves edits and delays eligible autosave without replaying Save", async () => {
  const ui = mountDraft({ put: reply(putOk(1)) });
  await ui.loaded();
  const raf = frames();
  fakeClock();
  const editor = ui.part("editor");
  fireEvent.compositionStart(editor);
  edit(ui.view(), "中文");
  expect(editor).toHaveFocus();
  expect(editor).toHaveTextContent("中文");
  fireEvent.click(ui.part("save"));
  expect(ui.part("status")).toHaveTextContent("Finish composing, then try again.");
  fireEvent.keyDown(editor, { code: "Enter", ctrlKey: true, shiftKey: true, isComposing: true });
  await advance(3000);
  expect(ui.puts()).toHaveLength(0);
  expect(ui.calls.filter(call => call.method === "POST")).toHaveLength(0);
  fireEvent.compositionEnd(editor);
  await advance(1);
  expect(ui.puts()).toHaveLength(0);
  raf.flush();
  await advance(1);
  expect(ui.puts()).toHaveLength(1);
  expect(ui.puts()[0].body).toMatchObject({ content: expect.stringContaining("中文") });
  expect(ui.calls.filter(call => call.method === "POST")).toHaveLength(0);
  expect(ui.part("status")).not.toHaveTextContent("Finish composing, then try again.");
});

test("D55 an older reconcile frame cannot settle a restarted composition", async () => {
  const ui = mountDraft({ put: reply(putOk(1)) });
  await ui.loaded();
  const raf = frames();
  fakeClock();
  const editor = ui.part("editor");
  fireEvent.compositionStart(editor);
  edit(ui.view());
  fireEvent.compositionEnd(editor);
  const [stale] = raf.queued();
  expect(stale).toBeDefined();
  fireEvent.compositionStart(editor);
  edit(ui.view(), "new");
  raf.run(stale);
  await advance(5000);
  expect(ui.puts()).toHaveLength(0);
  fireEvent.compositionEnd(editor);
  raf.flush();
  await advance(1);
  expect(ui.puts()).toHaveLength(1);
  expect(ui.puts()[0].body).toMatchObject({ content: expect.stringContaining("new") });
});

test("D55 a definite older 413 is visible but does not fabricate a composing recovery tuple", async () => {
  const pending = deferred<ReturnType<typeof reply>>();
  const ui = mountDraft({ put: (_, n) => n === 0 ? pending.promise : reply(putOk(1)) });
  await ui.loaded();
  const raf = frames();
  fakeClock();
  const editor = ui.part("editor");
  edit(ui.view(), "P");
  await advance(2000);
  expect(ui.puts()).toHaveLength(1);
  fireEvent.compositionStart(editor);
  edit(ui.view(), "Q");
  await act(async () => pending.resolve(reply({ error: { code: "payload_too_large", message: "", details: null } }, 413)));
  expect(ui.root).toHaveAttribute("data-autosave", "failed");
  expect(ui.part("autosave")).toHaveTextContent("The draft could not be saved.");
  await advance(32000);
  expect(ui.puts()).toHaveLength(1);
  fireEvent.compositionEnd(editor);
  raf.flush();
  await advance(1);
  expect(ui.puts()).toHaveLength(2);
  expect(ui.puts()[1].body).toMatchObject({ content: expect.stringContaining("PQ") });
});

test("D55 Snapshot name composition doesn't submit or close; a fresh matching activation writes once", async () => {
  const ui = mountDraft({ writes: [{ method: "POST", path: capturePath, reply: call => captureReply(call.body as CaptureRequest) }] });
  await ui.loaded();
  fireEvent.click(ui.part("snapshot"));
  const name = ui.part<HTMLInputElement>("snapshot-name");
  const form = ui.part("snapshot-form");
  const write = () => ui.calls.filter(call => call.method === "POST");
  expect(ui.part("snapshot-submit")).toHaveAttribute("type", "button");
  fireEvent.change(name, { target: { value: "old" } });
  fireEvent.compositionStart(name);
  fireEvent.change(name, { target: { value: "中" } });
  expect(fireEvent.keyDown(name, { key: "Escape", isComposing: true, cancelable: true })).toBe(true);
  expect(fireEvent.keyDown(name, { key: "Enter", isComposing: true, cancelable: true })).toBe(true);
  fireEvent.submit(form);
  fireEvent.click(ui.part("snapshot-submit"));
  expect(write()).toHaveLength(0);
  expect(name).toHaveFocus();
  fireEvent.compositionEnd(name);
  fireEvent.keyDown(name, { key: "Enter" });
  expect(write()).toHaveLength(0);
  fireEvent.keyUp(name, { key: "Enter" });
  name.value = "中文"; // DOM value published to React only in the next change event.
  fireEvent.click(ui.part("snapshot-submit"));
  expect(write()).toHaveLength(0);
  fireEvent.change(name, { target: { value: "中文!" } });
  fireEvent.change(name, { target: { value: "中文" } });
  await act(async () => { fireEvent.keyDown(name, { key: "Enter", cancelable: true }); });
  expect(write()).toHaveLength(1);
  expect(write()[0].body).toMatchObject({ name: "中文" });
});

test("D55 stale eligible A timer cannot write after the inherited clean chapter change", async () => {
  const chapterB = { ...chapterA, id: "ch_00000000000b" };
  const path = (id: string) => "/api/chapters/" + id;
  const toResponse = (chapter: typeof chapterA) =>
    [reply({ ...detailText, chapter, version: { ...detailText.version!, chapter_id: chapter.id } }), reply({ ...draftNone, chapter })] as const;
  const [aChapter, aDraft] = toResponse(chapterA);
  const [bChapter, bDraft] = toResponse(chapterB);
  const { calls } = mockApi([
    workingRead(path(chapterA.id), aChapter, aDraft),
    workingRead(path(chapterB.id), bChapter, bDraft),
    { method: "PUT", path: path(chapterA.id) + "/draft", reply: reply(putOk(1)) },
    { method: "PUT", path: path(chapterB.id) + "/draft", reply: reply({ ...putOk(1), chapter: chapterB }) },
  ]);
  let view: EditorView;
  const props = { onLockChange: vi.fn(), onWritten: vi.fn(),
    onEditorReady: (mounted: EditorView) => { view = mounted; } };
  const ui = render(createElement(Draft, { ...props, chapterId: chapterA.id, key: chapterA.id }));
  await waitFor(() => expect(ui.container.querySelector("[data-part=editor]")).toBeTruthy());
  fakeClock();
  const held: (() => void)[] = [];
  const original = window.setTimeout.bind(window);
  const spy = vi.spyOn(window, "setTimeout").mockImplementation((callback, delay, ...args) => {
    if (typeof callback === "function" && delay === 2000) held.push(() => callback(...args));
    return original(callback, delay, ...args);
  });
  const mountedA = view!;
  const aOriginal = mountedA.state.doc;
  edit(mountedA, "A candidate");
  expect(held).toHaveLength(1);
  act(() => mountedA.dispatch(mountedA.state.tr.replaceWith(0, mountedA.state.doc.content.size, aOriginal.content)));
  expect(ui.container.querySelector("[data-surface=draft]")).toHaveAttribute("data-state", "clean");
  spy.mockRestore();
  vi.useRealTimers();
  ui.rerender(createElement(Draft, { ...props, chapterId: chapterB.id, key: chapterB.id }));
  await waitFor(() => expect(view!).not.toBe(mountedA));
  fakeClock();
  edit(view!, "B candidate");
  act(() => held[0]());
  await advance(2000);
  const writes = calls.filter(call => call.method === "PUT");
  expect(writes.map(write => write.path)).toEqual([path(chapterB.id) + "/draft"]);
  expect(writes[0].body).toMatchObject({ content: expect.stringContaining("B candidate") });
});
