import { expect, test } from "vitest";
import { checkpointDays } from "../src/history/checkpointDays";
import { a, b, d, G, zone } from "./historyCheckpointDayFixtures";

test("AXB-0478 preserves first accepted IDs, original order and New York civil days", () => {
  const rows = Object.freeze(G.versions.map(item => Object.freeze(item)));
  expect(checkpointDays(rows, zone)).toEqual([
    { key: "2026-10-21", label: "21 Oct 2026", firstIndex: 0, members: [{ id: a, index: 0 }, { id: b, index: 2 }] },
    { key: "2026-10-20", label: "20 Oct 2026", firstIndex: 3, members: [{ id: d, index: 3 }] },
  ]);
  expect(checkpointDays(rows, "UTC")[0]?.key).toBe("2026-10-22");
  expect(checkpointDays(rows, "Invalid/Zone")).toEqual(checkpointDays(rows));
  expect(checkpointDays([{ ...rows[0], source: "send" }, { ...rows[2], at:"bad" }, rows[0], rows[2]], zone)).toEqual([]);
});

test("noncanonical, absent, non-string, offset and impossible timestamps remain ungrouped", () => {
  for (const at of [undefined, null, 123, {}, "", "bad", "2026-10-22T00:30:00Z", "2026-10-22T00:30:00.000+00:00",
    "2026-10-22T00:30:00.000z", "2026-02-30T00:30:00.000Z", "2026-01-01T24:00:00.000Z",
    "2026-01-01T00:00:60.000Z", "+010000-01-01T00:00:00.000Z"]) {
    expect(checkpointDays([{ id: "bad", at, source: "checkpoint" }], "UTC"), JSON.stringify(at)).toEqual([]);
  }
});
