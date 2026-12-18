import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { History } from "../src/history/History";
import { reply } from "./d06.fixtures";
import { deferred, mockApi } from "./helpers";
import { chapterA, historyPath, versionPath } from "./historyFixtures";
import { a, b, day21, G, preview, zone } from "./historyCheckpointDayFixtures";

test("AXB-0483: a folded day cannot reopen its pending preview or publish from that receipt", async () => {
  const held = deferred<ReturnType<typeof reply>>();
  const { calls } = mockApi([{ method: "GET", path: historyPath, reply: reply(G) },
    { method: "GET", path: versionPath(a), reply: () => held.promise },
    { method: "GET", path: versionPath(b), reply: reply(preview(b)) }]);
  const ui = render(<History chapterId={chapterA.id} timeZone={zone} />);
  const day = await screen.findByRole("button", { name: day21 });
  const row = (id: string) => ui.container.querySelector<HTMLElement>(`[data-version-id="${id}"]`)!;
  calls.length = 0;
  fireEvent.click(day);
  fireEvent.click(row(a).querySelector('[data-part="version-open"]')!);
  expect(row(a).querySelector('[data-part="version-detail"]')).toHaveAttribute("data-state", "loading");
  fireEvent.click(day);
  await act(async () => held.resolve(reply(preview(a))));
  expect(day).toHaveAttribute("aria-expanded", "false");
  expect(row(a)).not.toBeVisible();
  expect(ui.container.querySelector('[data-part="version-detail"]')).toBeNull();
  expect(screen.queryByText("Only A")).toBeNull();
  expect(screen.queryAllByRole("status").every(status => !status.textContent)).toBe(true);
  fireEvent.click(day);
  fireEvent.click(row(b).querySelector('[data-part="version-open"]')!);
  expect(await within(row(b)).findByText("Only B")).toBeVisible();
  expect(screen.queryByText("Only A")).toBeNull();
  expect(calls.map(({ method, path }) => [method, path])).toEqual([["GET", versionPath(a)], ["GET", versionPath(b)]]);
});
