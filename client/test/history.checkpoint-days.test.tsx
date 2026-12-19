import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { History, type RestoreAttempt } from "../src/history/History";
import { reply } from "./d06.fixtures";
import { mockApi, seriesA } from "./helpers";
import { chapterA, historyPath, versionPath } from "./historyFixtures";
import { a, b, c, d, e, f, day20, day21, G, GCompare, preview, rows, zone } from "./historyCheckpointDayFixtures";

test("the checkpoint day label scopes tabular lining numerals to its existing text", () => {
  const css = readFileSync("src/history/history.css", "utf8");
  expect(css.match(/\.ax-history__checkpoint-day-label \{([^}]+)\}/)?.[1])
    .toContain("font-variant-numeric: tabular-nums lining-nums;");
});

const row = (id: string) => document.querySelector<HTMLElement>(`[data-version-id="${id}"]`)!;
const open = (id: string) => fireEvent.click(row(id).querySelector('[data-part="version-open"]')!);
const visible = () => [...document.querySelectorAll<HTMLElement>("[data-version-id]:not([hidden])")].map(el => el.dataset.versionId);
const filter = (name: "Named" | "All") => screen.getByRole("button", { name });
const props = { chapterId: chapterA.id, timeZone: zone };
const list = { method: "GET", path: historyPath, reply: reply(G) };
const previewRow = (id: string) => ({ method: "GET", path: versionPath(id), reply: reply(preview(id)) });

test("AXB-0479/0480: native Enter/Space, stable exact aria-controls, preserved Named and no transport", async () => {
  const { calls } = mockApi([list]);
  render(<History {...props} />);
  const day = await screen.findByRole("button", { name: day21 });
  expect(visible()).toEqual([c, e, f]);
  expect(within(row(a)).queryByRole("button")).toBeNull();
  const ids = [row(a).id, row(b).id];
  expect(ids.every(Boolean)).toBe(true);
  expect(day).toHaveAttribute("aria-controls", ids.join(" "));
  day.focus();
  const user = userEvent.setup();
  await user.keyboard(" ");
  expect(day).toHaveFocus();
  expect(visible()).toEqual([a, c, b, e, f]);
  await user.keyboard("{Enter}");
  expect(day).toHaveFocus();
  expect(day).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{Enter}");
  fireEvent.click(filter("Named"));
  expect(screen.queryByRole("button", { name: /Checkpoints —/ })).toBeNull();
  expect(visible()).toEqual([a]);
  expect(within(row(a)).getByText("Before restore")).toBeVisible();
  fireEvent.click(filter("All"));
  expect(screen.getByRole("button", { name: day21 })).toHaveAttribute("aria-expanded", "true");
  expect([row(a).id, row(b).id]).toEqual(ids);
  expect(calls.map(x => [x.method, x.path])).toEqual([["GET", historyPath]]);
});

test("a selected Named checkpoint reveals only its formerly closed day on returning to All", async () => {
  mockApi([list, previewRow(a)]);
  render(<History {...props} />);
  await screen.findByRole("button", { name: day21 });
  fireEvent.click(filter("Named"));
  open(a);
  expect(await within(row(a)).findByText("Only A")).toBeVisible();
  fireEvent.click(filter("All"));
  expect(screen.getByRole("button", { name: day21 })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: day20 })).toHaveAttribute("aria-expanded", "false");
  expect(within(row(a)).getByText("Only A")).toBeVisible();
});

test("AXB-0480: the existing name form guards a focusable fold and never replays it", async () => {
  const { calls } = mockApi([{ ...list, reply: reply({ ...G, versions:
    G.versions.map(row => row.id === b ? { ...row, can_name_snapshot: true } : row) }) }]);
  render(<History {...props} seriesId={seriesA.id} />);
  const day = await screen.findByRole("button", { name: day21 });
  fireEvent.click(day);
  fireEvent.click(within(row(b)).getByRole("button", { name: "Name this version, version 4" }));
  expect(day).toHaveAttribute("aria-disabled", "true");
  day.focus();
  await userEvent.setup().keyboard("{Enter}");
  expect(day).toHaveFocus();
  expect(day).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(document.querySelector('[data-part="snapshot-name-cancel"]')!);
  expect(day).not.toHaveAttribute("aria-disabled");
  expect(day).toHaveAttribute("aria-expanded", "true");
  expect(calls).toHaveLength(1);
});

test.each([false, true])("AXB-0481: folded members stay in the real Compare catalogue (head=%s)", async head => {
  const compare = vi.fn<NonNullable<Parameters<typeof History>[0]["onCompare"]>>(() => true);
  const compareHead = vi.fn<NonNullable<Parameters<typeof History>[0]["onCompareHead"]>>(() => true);
  mockApi([{ ...list, reply: reply(GCompare) }, previewRow(c), previewRow(a)]);
  render(<History {...props} onCompare={compare} onCompareHead={compareHead} compareEditorAvailable />);
  const day = await screen.findByRole("button", { name: day21 });
  open(c);
  fireEvent.click(await screen.findByRole("button", { name: head ? "Compare with Draft head" : "Compare" }));
  const selected = head ? compareHead.mock.calls[0] : compare.mock.calls[0];
  expect(selected[0]).toBe(chapterA.id);
  expect(selected[1].map(v => v.id)).toEqual([a, c, b, d, f]);
  expect(Object.isFrozen(selected[1])).toBe(true);
  expect(selected.slice(2)).toEqual(head ? [c] : [c, a]);
  fireEvent.click(day);
  open(a);
  expect(await within(row(a)).findByText("Only A")).toBeVisible();
  expect(within(row(a)).queryByRole("button", { name: "Restore this version" })).toBeNull();
});

test("AXB-0482: accepted refresh retains other expansion, prunes vanished keys and falls back from removed focus", async () => {
  const other = { ...chapterA, id: "ch_00000000000b" };
  const successor = { ...rows[3], at:"2026-10-23T18:00:00.000Z" };
  mockApi([{ ...list, reply: (_, n) => reply(n === 1 ? { ...G, versions: G.versions.map(v => v.id === d ? successor : v) } : G) },
    { method:"GET", path:"/api/chapters/" + other.id + "/history", reply:reply({ ...G, chapter:other,
      versions:G.versions.map(row => ({ ...row, chapter_id:other.id, snapshot:null })) }) }]);
  const ui = render(<History {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: day21 }));
  fireEvent.click(screen.getByRole("button", { name: day20 }));
  ui.rerender(<History {...props} refreshToken={1} />);
  expect(await screen.findByRole("button", { name:"Checkpoints — 23 Oct 2026 (1)" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: day21 })).toHaveAttribute("aria-expanded", "true");
  expect(filter("All")).toHaveFocus();
  ui.rerender(<History {...props} refreshToken={2} />);
  expect(await screen.findByRole("button", { name: day20 })).toHaveAttribute("aria-expanded", "false");
  ui.rerender(<History {...props} chapterId={other.id} />);
  expect(await screen.findByRole("button", { name: day21 })).toHaveAttribute("aria-expanded", "false");
});

test("fresh mount hydrates only its current exact Restore owner group", async () => {
  const pending = new Map<string, RestoreAttempt>([[chapterA.id, { id:b, requestId:"held",
    book:chapterA.book_id, notify:() => "kept" }]]);
  mockApi([list]);
  render(<History {...props} pendingRestores={pending} />);
  const day = await screen.findByRole("button", { name: day21 });
  expect(day).toHaveAttribute("aria-expanded", "true");
  expect(day).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: day20 })).toHaveAttribute("aria-expanded", "false");
});

test("zone change protects the focused member, never taking outside focus", async () => {
  mockApi([list]);
  const view = (timeZone: string) => <><button>Outside</button><History {...props} timeZone={timeZone} /></>;
  const ui = render(view(zone));
  fireEvent.click(await screen.findByRole("button", { name: day21 }));
  const opener = within(row(a)).getByRole("button");
  opener.focus();
  ui.rerender(view("UTC"));
  expect(screen.getByRole("button", { name:"Checkpoints — 22 Oct 2026 (1)" })).toHaveAttribute("aria-expanded", "true");
  expect(opener).toHaveFocus();
  const outside = screen.getByRole("button", { name:"Outside" });
  outside.focus();
  ui.rerender(view(zone));
  expect(outside).toHaveFocus();
});

test("selection follows a moved checkpoint and the same surviving group and member identities stay stable", async () => {
  const changed = { ...G, versions: G.versions.filter(v => v.id !== a && v.id !== b).concat(rows[0], rows[2])
    .map(v => v.id === a ? { ...v, at:"2026-10-23T18:00:00.000Z" } : v) };
  mockApi([{ ...list, reply: (_, n) => reply(n === 1 ? changed : G) }, previewRow(a)]);
  const ui = render(<History {...props} />);
  const retainedDay = await screen.findByRole("button", { name: day21 });
  fireEvent.click(retainedDay);
  open(a);
  expect(await within(row(a)).findByText("Only A")).toBeVisible();
  const oldMember = row(a), memberAnchor = oldMember.id;
  ui.rerender(<History {...props} refreshToken={1} />);
  const destination = await screen.findByRole("button", { name:"Checkpoints — 23 Oct 2026 (1)" });
  expect(destination).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name:"Checkpoints — 21 Oct 2026 (1)" })).toBe(retainedDay);
  expect(retainedDay).toHaveAttribute("aria-expanded", "true");
  expect(row(a)).toBe(oldMember);
  expect(row(a)).toHaveAttribute("id",memberAnchor);
  expect(within(oldMember).getByText("Only A")).toBeVisible();
});

test("a hydrated owner outside the accepted catalogue never reveals a different chapter's row", async () => {
  const pending = new Map<string, RestoreAttempt>([["ch_00000000000b", { id:b, requestId:"held",
    book:chapterA.book_id, notify:() => "kept" }]]);
  mockApi([list]);
  render(<History {...props} pendingRestores={pending} />);
  expect(await screen.findByRole("button", { name:day21 })).toHaveAttribute("aria-expanded","false");
  expect(screen.getByRole("button", { name:day20 })).toHaveAttribute("aria-expanded","false");
});

test("focus fallback uses the immediately previous committed day after a focused member moves and then disappears", async () => {
  const moved = { ...G, versions:G.versions.map(v => v.id === a ? { ...v, at: rows[3].at } : v) };
  const deleted = { ...moved, versions:moved.versions.filter(v => v.id !== a) };
  mockApi([{ ...list, reply: (_, n) => reply([G,moved,deleted][n]) }]);
  const ui = render(<History {...props} />);
  const x = await screen.findByRole("button", { name: day21 });
  fireEvent.click(x);
  const focus = within(row(a)).getByRole("button");
  focus.focus();
  ui.rerender(<History {...props} refreshToken={1} />);
  const y = await screen.findByRole("button", { name:"Checkpoints — 20 Oct 2026 (2)" });
  expect(y).toHaveAttribute("aria-expanded","true");
  expect(focus).toHaveFocus();
  ui.rerender(<History {...props} refreshToken={2} />);
  expect(await screen.findByRole("button", { name:day20 })).toBe(y);
  expect(screen.getByRole("button", { name:"Checkpoints — 21 Oct 2026 (1)" })).toBe(x);
  expect(row(a)).not.toBeInTheDocument();
  expect(y).toHaveFocus();
});

test("owned IDs are stable and injective even for accepted whitespace, escape-like text and lone surrogate IDs", async () => {
  const accepted = ["ver spaced", "ver%0020spaced", "ver\ud800", "ver spaced\t"];
  const unusuallyNamed = { ...G, versions:accepted.map(id => ({ ...rows[3], id })) };
  const grown = { ...unusuallyNamed, versions:[{...rows[3],id:d}, ...unusuallyNamed.versions] };
  mockApi([{ ...list, reply: (_, n) => reply(n === 0 ? unusuallyNamed : grown) }]);
  const ui = render(<History {...props} />);
  const day = await screen.findByRole("button", { name:"Checkpoints — 20 Oct 2026 (4)" });
  const controls = day.getAttribute("aria-controls")!.split(/\s+/);
  expect(controls).toHaveLength(4);
  expect(new Set(controls).size).toBe(4);
  expect(controls.map(id => document.getElementById(id)?.dataset.versionId)).toEqual(accepted);
  ui.rerender(<History {...props} refreshToken={1} />);
  expect(await screen.findByRole("button", { name:"Checkpoints — 20 Oct 2026 (5)" })).toBe(day);
  const next = day.getAttribute("aria-controls")!.split(/\s+/);
  expect(next.slice(1)).toEqual(controls);
  expect(document.getElementById(next[0])?.dataset.versionId).toBe(d);
});
