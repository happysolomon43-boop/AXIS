import type { ChapterHistory, HistoryItem, VersionText } from "../src/api/types";
import { chapterA, histA } from "./historyFixtures";
const id = (letter: string) => "ver_00000000000" + letter;
export const [a, c, b, d, e, f] = ["a", "c", "b", "d", "e", "f"].map(id);
const source = ["checkpoint", "draft_edit", "checkpoint", "checkpoint", "checkpoint", "send"] as const;
const dates = ["2026-10-22T00:30:00.000Z", "2026-10-22T00:10:00.000Z", "2026-10-21T23:30:00.000Z",
  "2026-10-21T00:15:00.000Z", "bad", "2026-10-20T20:00:00.000Z"];
export const rows: HistoryItem[] = [a, c, b, d, e, f].map((id, i) => ({
  ...histA, id, source: source[i], at: dates[i], version_no: 6 - i, l_seq: 6 - i,
  parent_version: [c, b, d, e, f, null][i], can_name_snapshot: false, snapshot_lifecycle: null,
  snapshot: i === 0 ? { chapter_id: chapterA.id, version_id: a, kind: "snapshot", name: "Before restore",
    l_seq: 6, pack_pins: {}, created_at: dates[0] } : null,
}));
export const G: ChapterHistory = { chapter: chapterA, active_version_id: f, versions: [...rows, rows[2]] };
export const GCompare: ChapterHistory = { ...G, versions: rows.filter(row => row.id !== e) };
export const zone = "America/New_York";
export const day21 = "Checkpoints — 21 Oct 2026 (2)";
export const day20 = "Checkpoints — 20 Oct 2026 (1)";
export function preview(id: string): VersionText {
  const { at, word_count, can_name_snapshot, snapshot_lifecycle, snapshot, ...version } = rows.find(row => row.id === id)!;
  return { chapter: chapterA, version, blocks: [{ ordinal: 1, kind: "paragraph", text: "Only " + id.at(-1)?.toUpperCase() }] };
}
