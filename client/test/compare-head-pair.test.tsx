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

test("AXB-0207 AC1–AC2 saved sides publish atomically, fail once and retry", async () => {
  const first = deferred<ReturnType<typeof ok>>(), second = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    { method: "GET", path: textPath(v1), reply: (_, n) => n ? ok(text(v1)) : first.promise },
    { method: "GET", path: textPath(v3), reply: (_, n) => n ? ok(text(v3)) : second.promise },
  ]);
  mount(false);
  await waitFor(() => expect(calls).toHaveLength(2));
  await act(async () => first.resolve(ok(text(v1))));
  expect(root()).toHaveAttribute("data-state", "loading");
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  await act(async () => second.resolve({ status: 500, body: { error: { code: "internal", message: "Internal error", details: null } } }));
  expect(root()).toHaveAttribute("data-state", "failed");
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  expect(screen.getByRole("alert").textContent).toBe("These versions could not be opened.");
  fireEvent.click(button("Try again"));
  await screen.findByRole("region", { name: "Text A" });
  expect([body("A"), body("B")]).toEqual([rawV1, ""]);
  expect(calls.map(c => c.path)).toEqual([textPath(v1), textPath(v3), textPath(v1), textPath(v3)]);
});

test("AXB-0207 AC3–AC4 old generation ignored; ready Swap exchanges complete sources", async () => {
  const first = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    { method: "GET", path: textPath(v1), reply: () => first.promise },
    ...saved.filter(r => r.path !== textPath(v1)),
  ]);
  mount(false);
  await waitFor(() => expect(calls).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("Version A"), { target: { value: v2 } });
  await screen.findByRole("region", { name: "Text A" });
  await act(async () => first.resolve(ok(text(v1))));
  expect([body("A"), body("B"), root().getAttribute("data-state")]).toEqual([rawV2, "", "ready"]);
  fireEvent.click(button("Next change"));
  expect(part("change-position")).not.toBeNull();
  fireEvent.click(button("Swap"));
  expect([body("A"), body("B"), chip("A").getAttribute("data-version-id"), chip("B").getAttribute("data-version-id"), calls.length]).toEqual(["", rawV2, v3, v2, 4]);
  expect(part("change-position")).toBeNull();
  expect(root().querySelectorAll('[aria-current="true"]')).toHaveLength(0);
});

test("head pair waits for both sources, obsolete rejection cannot affect current ready pair", async () => {
  const held = deferred<ReturnType<typeof ok>>(), current = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([...saved, { method: "GET", path: headPath, reply: (_, n) => n ? current.promise : held.promise }]);
  mount();
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("Version A"), { target: { value: v2 } });
  await waitFor(() => expect(calls).toHaveLength(4));
  await act(async () => current.resolve(ok(h2)));
  expect([body("A"), body("B")]).toEqual([rawV2, "Keep my second line."]);
  await act(async () => held.resolve({ status: 500, body: null }));
  expect(root()).toHaveAttribute("data-state", "ready");
  expect(chip("B")).toHaveAttribute("data-head-revision", "2");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("BC4 non-ready Swap and retry create ordered fresh attempts; same, opposite and unknown selections are inert", async () => {
  const obsolete = deferred<ReturnType<typeof ok>>(), pending = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    { method: "GET", path: textPath(v1), reply: (_, n) => n === 1 ? pending.promise : ok(text(v1)) },
    { method: "GET", path: headPath, reply: (_, n) => n === 0 ? obsolete.promise : n === 1 ? { status: 500, body: null } : ok(h2) },
  ]);
  mount(true, true);
  await waitFor(() => expect(calls).toHaveLength(2));
  const a = screen.getByLabelText("Version A"), b = screen.getByLabelText("Version B");
  fireEvent.change(a, { target: { value: v1 } });
  expect(calls).toHaveLength(2);
  fireEvent.click(button("Swap"));
  await screen.findByRole("alert");
  expect(screen.queryAllByRole("region")).toHaveLength(0);
  expect(calls.map(c => c.path)).toEqual([textPath(v1), headPath, headPath, textPath(v1)]);
  fireEvent.click(button("Swap"));
  await screen.findByRole("region", { name: "Text A" });
  expect([body("A"), body("B")]).toEqual([rawV1, "Keep my second line."]);
  await act(async () => { obsolete.resolve(ok(working)); pending.resolve(ok(text(v1))); });
  expect([body("A"), body("B")]).toEqual([rawV1, "Keep my second line."]);
  expect(calls.map(c => c.path)).toEqual([textPath(v1), headPath, headPath, textPath(v1), textPath(v1), headPath]);
});
