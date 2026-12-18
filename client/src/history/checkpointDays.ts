import { formatVersionDate } from "./historyFormat";

type Member = { id: string; index: number };
type Day = { key: string; label: string; firstIndex: number; members: readonly Member[] };

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function checkpointDays(rows: readonly { id: string; source: string; at?: unknown }[], timeZone?: string): Day[] {
  const seen = new Set<string>();
  const days = new Map<string, Day & { members: Member[] }>();
  rows.forEach((row, index) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    if (row.source !== "checkpoint" || typeof row.at !== "string" || row.at.length !== 24 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.at)) return;
    const at = new Date(row.at);
    if (!Number.isFinite(at.getTime()) || at.toISOString() !== row.at) return;
    const pieces = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{1,4}) \d{2}:\d{2}$/.exec(formatVersionDate(row.at, timeZone));
    if (!pieces) return;
    const [, day, name, year] = pieces;
    const month = months.indexOf(name) + 1;
    if (!month) return;
    const key = year.padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + day.padStart(2, "0");
    let bucket = days.get(key);
    if (!bucket) {
      bucket = { key, label: `${day} ${name} ${year}`, firstIndex: index, members: [] };
      days.set(key, bucket);
    }
    bucket.members.push({ id: row.id, index });
  });
  return [...days.values()];
}
