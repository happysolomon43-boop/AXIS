import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { History } from "../src/history/History";
import { chapter, chapterPath, choices, history, ok, preview, previewPath, rows, v1, v3 } from "./d20Fixtures";
import { deferred, mockApi } from "./helpers";

const path = chapterPath + "/history";
const open = async (id = v1) => {
  await screen.findByRole("button", { name: /Saved/ });
  fireEvent.click(document.querySelector('[data-version-id="' + id + '"] [data-part="version-open"]')!);
};
const head = () => screen.findByRole("button", { name: "Compare with Draft head" });
const routes = [{ method: "GET", path, reply: ok(history) }, { method: "GET", path: previewPath(v1), reply: ok(preview(v1)) }];
const failure = { status: 400, body: { error: { code: "validation_failed", message: "Request validation failed", details: null } } };

test("AXB-0209 AC1/AC4 named filter dispatches full frozen six-field catalogue; ordinary port unchanged", async () => {
  const onCompare = vi.fn(), onCompareHead = vi.fn(() => true);
  const { calls } = mockApi(routes);
  render(<History chapterId={chapter.id} onCompare={onCompare} onCompareHead={onCompareHead} compareEditorAvailable />);
  fireEvent.click(await screen.findByRole("button", { name: "Named" }));
  await open();
  fireEvent.click(await head());
  const args = (onCompareHead.mock.calls as unknown[][])[0];
  expect(args).toEqual([chapter.id, choices, v1]);
  expect(Object.isFrozen(args[1])).toBe(true);
  expect((args[1] as object[]).every(row => Object.isFrozen(row) && Object.keys(row).length === 6)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Compare" }));
  expect(onCompare.mock.calls).toEqual([[chapter.id, choices, v1, v3]]);
  expect(calls.map(c => [c.method, c.path])).toEqual([["GET", path], ["GET", previewPath(v1)]]);
});

test("AXB-0209 AC2 singleton refusal is independent, accessible, focusable and explicitly retriable", async () => {
  const onCompareHead = vi.fn<(...args: unknown[]) => boolean>().mockReturnValueOnce(false).mockReturnValueOnce(true);
  const onCompare = vi.fn(() => true);
  mockApi([{ method: "GET", path, reply: ok({ ...history, versions: [rows[2]] }) }, routes[1]]);
  render(<History chapterId={chapter.id} onCompare={onCompare} onCompareHead={onCompareHead} compareEditorAvailable />);
  await open();
  const button = await head(); fireEvent.click(button);
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAccessibleDescription("Comparison is unavailable right now.");
  expect(screen.getByRole("button", { name: "Compare" })).not.toHaveAttribute("aria-disabled");
  fireEvent.click(button);
  expect(onCompareHead.mock.calls).toEqual([[chapter.id, [choices[2]], v1], [chapter.id, [choices[2]], v1]]);
  expect(onCompare).not.toHaveBeenCalled();
});

test("AXB-0209 AC3 invalid catalogue, unavailable and locked editor and pending Restore cannot dispatch", async () => {
  const onCompareHead = vi.fn(() => true);
  for (const [versions, locked, available] of [
    [[rows[0], rows[1], rows[1], rows[2]], false, true],
    [[rows[0], { ...rows[1], chapter_id: "wrong" }, rows[2]], false, true],
    [[rows[0], { ...rows[1], version_no: 3 }, rows[2]], false, true],
    [rows, true, true], [rows, false, false],
  ] as const) {
    mockApi([{ method: "GET", path, reply: ok({ ...history, versions }) }, routes[1]]);
    const ui = render(<History chapterId={chapter.id} onCompareHead={onCompareHead} locked={locked} compareEditorAvailable={available} />);
    await open(); const button = await head(); button.focus(); fireEvent.click(button);
    expect(button).toHaveFocus(); expect(button).toHaveAccessibleDescription("Comparison is unavailable right now.");
    ui.unmount();
  }
  const held = deferred<typeof failure>();
  const { calls } = mockApi([...routes, { method: "POST", path: chapterPath + "/restore", reply: () => held.promise }]);
  const ui = render(<History chapterId={chapter.id} onCompareHead={onCompareHead} compareEditorAvailable />);
  await open(); const button = await head();
  fireEvent.click(document.querySelector('[data-part="version-restore"]')!);
  expect(button).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(button);
  expect(onCompareHead).not.toHaveBeenCalled();
  expect(calls.filter(c => c.method === "POST")).toHaveLength(1);
  ui.unmount();
  await act(async () => held.resolve(failure));
});

test("AXB-0209 AC3/AC4 omitted port, nonready preview, and synchronous lock guard", async () => {
  const onCompare = vi.fn(() => true), onCompareHead = vi.fn(() => true);
  mockApi(routes);
  const ordinary = render(<History chapterId={chapter.id} onCompare={onCompare} compareEditorAvailable />);
  await open(); fireEvent.click(await screen.findByRole("button", { name: "Compare" }));
  expect(screen.queryByRole("button", { name: "Compare with Draft head" })).toBeNull();
  expect(onCompare.mock.calls).toEqual([[chapter.id, choices, v1, v3]]);
  ordinary.unmount();
  const pending = deferred<ReturnType<typeof ok>>();
  let locked = false;
  mockApi([routes[0], { ...routes[1], reply: () => pending.promise }]);
  render(<History chapterId={chapter.id} onCompareHead={onCompareHead} compareEditorAvailable isLocked={() => locked} />);
  await open();
  expect(screen.queryByRole("button", { name: "Compare with Draft head" })).toBeNull();
  await act(async () => pending.resolve(ok(preview(v1))));
  const button = await head(); locked = true; fireEvent.click(button);
  expect(button).toHaveAccessibleDescription("Comparison is unavailable right now.");
  expect(onCompareHead).not.toHaveBeenCalled();
});

test("AXB-0209 AC3 pending naming and label mutations retain the selected preview but block head launch", async () => {
  const onCompareHead = vi.fn(() => true);
  const seriesId = "ser_000000000001";
  const naming = deferred<typeof failure>();
  const namedRows = rows.map(row => row.id === v3 ? { ...row, can_name_snapshot: true, snapshot: null } : row);
  const api = mockApi([
    { method: "GET", path, reply: ok({ ...history, versions: namedRows }) }, routes[1],
    { method: "POST", path: "/api/series/" + seriesId + "/named-cuts", reply: () => naming.promise },
  ]);
  const first = render(<History chapterId={chapter.id} seriesId={seriesId} onCompareHead={onCompareHead} compareEditorAvailable />);
  await open(); const action = await head();
  fireEvent.click(screen.getByRole("button", { name: "Name this version, version 3" }));
  fireEvent.submit(document.querySelector('[data-part="snapshot-name-form"]')!);
  expect(action).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(action);
  expect(onCompareHead).not.toHaveBeenCalled();
  expect(api.calls.filter(c => c.method === "POST")).toHaveLength(1);
  first.unmount(); await act(async () => naming.resolve(failure));

  const label = deferred<typeof failure>();
  const marker = { snapshot_id: "00000000-0000-4000-8000-000000000001", state_token: "00000000-0000-4000-8000-000000000002", previous_token: null };
  const labelRows = rows.map(row => row.id === v1 ? { ...row, snapshot_lifecycle: marker, can_name_snapshot: false } : { ...row, snapshot_lifecycle: null });
  const api2 = mockApi([
    { method: "GET", path, reply: ok({ ...history, versions: labelRows }) }, routes[1],
    { method: "POST", path: chapterPath + "/versions/" + v1 + "/snapshot-label", reply: () => label.promise },
  ]);
  const second = render(<History chapterId={chapter.id} seriesId={seriesId} onCompareHead={onCompareHead} compareEditorAvailable />);
  await open(); const action2 = await head();
  fireEvent.click(document.querySelector('[data-part="snapshot-remove"]')!);
  expect(action2).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(action2);
  expect(onCompareHead).not.toHaveBeenCalled();
  expect(api2.calls.filter(c => c.method === "POST")).toHaveLength(1);
  second.unmount(); await act(async () => label.resolve(failure));
});
