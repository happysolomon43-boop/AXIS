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

const notes = [
  "Draft head is a server snapshot; it may differ from the open editor.",
  "Draft text is not read until it is sent; story effects appear after Send",
  "Reading coverage is unavailable; no story effects checked.",
];
test("AXB-0208 AC1 singleton has both sources, swapped metadata and exact descriptions without new reads", async () => {
  const { calls } = mockApi([...saved, { method: "GET", path: headPath, reply: ok(working) }]);
  mount(true, true);
  expect(screen.getByRole("heading").textContent).toBe("Compare versions and Draft head");
  expect(screen.getByRole("status").textContent).toBe("Opening the saved version and Draft head.");
  expect(within(screen.getByLabelText("Version A")).getAllByRole("option").map(e => e.getAttribute("value"))).toEqual([v1]);
  expect(within(screen.getByLabelText("Version B")).getAllByRole("option").map(e => e.getAttribute("value"))).toEqual(["draft-head"]);
  await screen.findByRole("region", { name: "Text B" });
  expect(chip("B")).toHaveAttribute("data-source-kind", "draft-head");
  expect(chip("B")).toHaveAttribute("data-base-version", v3);
  expect(chip("B")).toHaveAttribute("data-head-revision", "1");
  expect(chip("B")).not.toHaveAttribute("data-version-id");
  expect(chip("B").lastElementChild!.textContent).toBe("Draft head · based on v3 · revision 1");
  expect(region("B")).toHaveAccessibleDescription(notes.join(" "));
  expect(region("A")).not.toHaveAttribute("aria-describedby");
  expect([body("A"), body("B")]).toEqual([rawV1, "Keep my line."]);
  fireEvent.click(button("Swap"));
  expect([body("A"), body("B")]).toEqual(["Keep my line.", rawV1]);
  expect(chip("A")).toHaveAttribute("data-head-revision", "1");
  expect(chip("B")).toHaveAttribute("data-version-id", v1);
  expect(region("A")).toHaveAccessibleDescription(notes.join(" "));
  expect(calls.map(c => c.path)).toEqual([textPath(v1), headPath]);
});

const blocks = [{ ordinal: 1, kind: "heading" as const, text: "Ash", block_uid: null }, { ordinal: 2, kind: "paragraph" as const, text: "Lyra  waits.", block_uid: null }];
test.each([
  [ { ...working, draft: null }, "Draft head · v3 (no separate draft)", "", "changes", null ],
  [ headWith("", []), "Draft head · based on v3 · revision 1", "", "changes", null ],
  [ headWith(rawV1, blocks), "Draft head · based on v3 · revision 1", rawV1, "identical", "The saved version and Draft head have the same text." ],
  [ headWith(rawV2, [{ ...blocks[0] }, { ...blocks[1], text: "Lyra waits." }]), "Draft head · based on v3 · revision 1", rawV2, "spacing", "No word changes. Only spacing differs." ],
] as const)("AXB-0208 AC2 head fallback, empty, identical and spacing", async (snapshot, label, content, diff, summary) => {
  mockApi([...saved, { method: "GET", path: headPath, reply: ok(snapshot) }]);
  mount();
  await screen.findByRole("region", { name: "Text B" });
  expect(chip("B").lastElementChild!.textContent).toBe(label);
  expect(body("B")).toBe(content);
  expect(root()).toHaveAttribute("data-diff", diff);
  if (summary) expect(part("diff-summary")!.textContent).toBe(summary);
  expect(region("B")).toHaveAccessibleDescription(notes.join(" ") + (content === "" ? " Empty draft head" : ""));
  expect(screen.queryByText("Empty draft head") !== null).toBe(content === "");
});

test("AXB-0208 AC3 refresh rereads both, clears old metadata and moves only disappearing focused action", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([...saved, { method: "GET", path: headPath, reply: (_, n) => n ? held.promise : ok(working) }]);
  mount();
  await screen.findByRole("region", { name: "Text B" });
  const refresh = button("Refresh Draft head"); refresh.focus(); fireEvent.click(refresh);
  expect(root()).toHaveAttribute("data-state", "loading");
  expect(screen.getByRole("heading")).toHaveFocus();
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  expect(part("head-disclosure")).toBeNull();
  await waitFor(() => expect(calls).toHaveLength(4));
  await act(async () => held.resolve(ok(h2)));
  expect(body("B")).toBe("Keep my second line.");
  expect(chip("B")).toHaveAttribute("data-head-revision", "2");
  expect(screen.getByRole("heading")).toHaveFocus();
  expect(calls.map(c => c.path)).toEqual([textPath(v1), headPath, textPath(v1), headPath]);
});

test("AXB-0208 AC4 failed head retry and saved-only selection preserve original copy", async () => {
  const held = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([...saved.filter(r => r.path !== textPath(v3)), { method: "GET", path: textPath(v3), reply: () => held.promise },
    { method: "GET", path: headPath, reply: (_, n) => n ? ok(working) : { status: 404, body: { error: { code: "not_found", message: "Chapter not found", details: null } } } }]);
  mount();
  expect((await screen.findByRole("alert")).textContent).toBe("These texts could not be opened.");
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  button("Try again").focus(); fireEvent.click(button("Try again"));
  await screen.findByRole("region", { name: "Text B" });
  expect(screen.getByRole("heading")).toHaveFocus();
  fireEvent.change(screen.getByLabelText("Version B"), { target: { value: v3 } });
  expect(screen.getByRole("status").textContent).toBe("Diffing at ledger 43");
  expect(part("head-disclosure")).toBeNull();
  expect(root()).not.toHaveAttribute("data-head-pair");
  await act(async () => held.resolve(ok(text(v3))));
  await screen.findByRole("region", { name: "Text B" });
  expect(body("B")).toBe("");
  expect(region("B")).toHaveAccessibleDescription("Empty version");
  expect(screen.queryByRole("button", { name: "Refresh Draft head" })).toBeNull();
  expect(within(screen.getByLabelText("Version B")).getByRole("option", { name: "Draft head" })).toBeInTheDocument();
  expect(calls.every(c => c.method === "GET")).toBe(true);
});
