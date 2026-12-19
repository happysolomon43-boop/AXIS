import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { chapterPath, ok, proofRoutes, rawV2, text, textPath, v1, v2, working } from "./d20Fixtures";
import { compareEntry, liveView, openDraft, recordEditor } from "./d20Ui";
import { deferred, mockBinderApi as mockApi, treeA } from "./helpers";

vi.mock("../src/editor/Editor", async (original) => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view); props.onReady?.(view);
  }} /> };
});

test("AXB-0211 AC2 one delayed obsolete head reply cannot publish, move the Draft or cause a mutation", async () => {
  const delayed = deferred<ReturnType<typeof ok>>();
  const path = chapterPath + "/working-state?view=editor-lineage";
  const h2 = { ...working, draft: { ...working.draft!, revision: 2, content: "Keep my second line.",
    blocks: [{ ordinal: 1, kind: "paragraph" as const, text: "Keep my second line.", block_uid: null }] } };
  let pending = 0;
  const { calls } = mockApi([
    { method: "GET", path, reply: (_, n) => {
      if (n === 0) return ok(working);
      if (n === 1) { pending++; return delayed.promise.finally(() => { pending--; }); }
      return ok(h2);
    }},
    ...proofRoutes.filter(route => route.path !== path),
    { method: "GET", path: textPath(v1), reply: ok(text(v1)) },
    { method: "GET", path: textPath(v2), reply: ok(text(v2)) },
  ]);
  const ui = render(<Shell tree={treeA} />);
  try {
    const editor = await openDraft(ui.container);
    act(() => editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 8, 2))));
    const { doc, selection } = editor.state;
    await compareEntry(ui.container);
    const start = calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Compare with Draft head" }));
    expect(screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" })).toHaveFocus();
    await waitFor(() => expect(calls.slice(start).map(c => c.path)).toEqual([textPath(v1), path]));
    expect(pending).toBe(1);
    expect(screen.queryAllByRole("region").filter(el=>el.getAttribute("data-part")!=="parts")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Version A"), { target: { value: v2 } });
    await screen.findByRole("region", { name: "Text A" });
    const verify = () => {
      expect(screen.getByRole("region", { name: "Text A" }).firstElementChild!.textContent).toBe(rawV2);
      expect(screen.getByRole("region", { name: "Text B" }).firstElementChild!.textContent).toBe("Keep my second line.");
      const chip = screen.getByRole("group", { name: "Side B" });
      expect(chip).toHaveAttribute("data-head-revision", "2");
      expect(chip).not.toHaveAttribute("data-version-id");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(ui.container.querySelector('[data-surface="compare"]')).toHaveAttribute("data-state", "ready");
    };
    verify();
    await act(async () => delayed.resolve(ok(working)));
    verify();
    expect(pending).toBe(0);
    expect(calls.slice(start).map(c => [c.method, c.path, c.body])).toEqual([
      ["GET", textPath(v1), undefined], ["GET", path, undefined], ["GET", textPath(v2), undefined], ["GET", path, undefined],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" }));
    expect(liveView(ui.container)).toBe(editor);
    expect(editor.state.doc).toBe(doc);
    expect(editor.state.selection.eq(selection)).toBe(true);
    expect(editor.dom).toHaveFocus();
    expect(calls.slice(start)).toHaveLength(4);
    expect(calls.every(c => c.method === "GET")).toBe(true);
  } finally {
    ui.unmount(); delayed.resolve(ok(working));
  }
  expect(pending).toBe(0);
});
