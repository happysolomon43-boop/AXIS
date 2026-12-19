import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { redoDepth, undo, undoDepth } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { chapterPath, head, ok, proofRoutes, rawV1, text, textPath, v1, v3 } from "./d20Fixtures";
import { compareEntry, liveView, openDraft, part, recordEditor } from "./d20Ui";
import { deferred, mockBinderApi as mockApi, treeA } from "./helpers";

vi.mock("../src/editor/Editor", async original => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view); props.onReady?.(view);
  }} /> };
});

test("AXB-0467 BC58-3: abandoned saved responses do not take the fresh head Page or its preserved Draft", async () => {
  const heldA = deferred<ReturnType<typeof ok>>(), heldB = deferred<ReturnType<typeof ok>>();
  const workingPath = chapterPath + "/working-state?view=editor-lineage";
  const selector = '.ax-compare-host[data-compare-entry="true"]';
  const target = () => document.querySelector<HTMLElement>(selector);
  const count = () => document.querySelectorAll(selector).length;
  const { calls } = mockApi([
    ...proofRoutes.map(route => route.path === workingPath ? { ...route, reply: (_: unknown, n: number) => {
      expect(n).toBeLessThan(2);
      return route.reply;
    } } : route),
    { method: "GET", path: textPath(v1), reply: (_, n) => {
      expect(n).toBeLessThan(2);
      return n === 0 ? heldA.promise : ok(text(v1));
    } },
    { method: "GET", path: textPath(v3), reply: (_, n) => {
      expect(n).toBe(0);
      return heldB.promise;
    } },
  ]);
  const admittedReads = (start: number, end = calls.length) => calls.slice(start, end)
    .filter(c => c.path === workingPath || c.path.includes("/text")).map(c => [c.method, c.path]).sort();
  const writeTrace = () => calls.filter(c => c.method !== "GET");
  const savedPair = [textPath(v1), textPath(v3)].map(path => ["GET", path]).sort();
  const headPair = [textPath(v1), workingPath].map(path => ["GET", path]).sort();
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container), draft = part(ui.container, "draft-host"), main = draft.parentElement!;
  act(() => {
    view.dispatch(view.state.tr.insertText("x", 2));
    undo(view.state, view.dispatch);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 8, 2)));
    view.focus();
  });
  const doc = view.state.doc;
  expect([doc.textContent, undoDepth(view.state), redoDepth(view.state)]).toEqual([head, 0, 1]);
  main.scrollTop = 73;
  const saved = await compareEntry(ui.container);
  saved.focus();
  const start = calls.length;
  fireEvent.click(saved);
  const old = target(), firstBack = screen.getByRole("button", {name: "Back to Ashfall, paragraph 1"});
  expect(old).not.toBeNull();
  expect(draft).toHaveAttribute("hidden");
  expect(draft).toContainElement(view.dom);
  expect(firstBack).toHaveFocus();
  await waitFor(() => expect(admittedReads(start)).toEqual(savedPair));
  const end = calls.length;
  fireEvent.keyDown(firstBack, { key: "Escape" });
  expect(old?.isConnected).toBe(false);
  expect(count()).toBe(0);
  expect(view.dom).toHaveFocus();
  expect(main.scrollTop).toBe(73);
  await compareEntry(ui.container);
  const fresh = screen.getByRole("button", { name: "Compare with Draft head" });
  fresh.focus();
  const nextStart = calls.length;
  fireEvent.click(fresh);
  const current = target(), currentBack = screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" });
  expect(current).not.toBeNull();
  expect(current).not.toBe(old);
  await screen.findByRole("region", { name: "Text A" });
  expect(admittedReads(nextStart)).toEqual(headPair);
  const body = (name: string) => screen.getByRole("region", { name }).textContent;
  expect([body("Text A"), body("Text B")]).toEqual([rawV1, head]);
  await act(async () => { heldA.resolve(ok(text(v1))); heldB.resolve(ok(text(v3))); });
  const k = [target(), count(), body("Text A"), body("Text B"), document.activeElement,
    [admittedReads(start, end), admittedReads(nextStart)], writeTrace()];
  expect(current?.isConnected).toBe(true);
  expect(target()).toBe(current);
  expect(k).toEqual([current, 1, rawV1, head, currentBack, [savedPair, headPair], []]);
  const beforeBack = calls.length;
  fireEvent.click(part(current!, "compare-back"));
  const returned = liveView(ui.container);
  const j = [count(), part(ui.container, "draft-host"), returned, returned.state.doc,
    returned.state.selection.anchor, returned.state.selection.head, undoDepth(returned.state), redoDepth(returned.state),
    returned.state.doc.textContent, document.activeElement, main.scrollTop, admittedReads(beforeBack), writeTrace()];
  expect(j).toEqual([0, draft, view, doc, 8, 2, 0, 1, head, view.dom, 73, [], []]);
  expect(returned).toBe(view);
  expect(returned.state.doc).toBe(doc);
  expect(part(ui.container, "draft-host")).toBe(draft);
  expect(calls.filter(c => c.path === workingPath)).toHaveLength(2);
  ui.unmount();
});
