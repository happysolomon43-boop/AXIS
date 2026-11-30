import type { WordToken } from "./wordTokens";
import type { ChangeKind, WordChange } from "./wordDiff";

export type DiffSide = "a" | "b";
export type DiffSegmentKind = "plain" | ChangeKind;
export type DiffSegment = { kind: DiffSegmentKind; change: number | null; start: number; end: number };

export function segmentsForSide(text: string, tokens: readonly WordToken[], changes: readonly WordChange[], side: DiffSide): DiffSegment[] {
  const segments: DiffSegment[] = [];
  let cursor = 0;
  changes.forEach((item, index) => {
    const start = side === "a" ? item.aStart : item.bStart;
    const end = side === "a" ? item.aEnd : item.bEnd;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > tokens.length) {
      throw new RangeError("Change range is outside the tokens");
    }
    if (start === end) return;
    const first = tokens[start].start, last = tokens[end - 1].end;
    if (first < cursor || last <= first || last > text.length) throw new RangeError("Invalid change span");
    if (first > cursor) segments.push({ kind: "plain", change: null, start: cursor, end: first });
    segments.push({ kind: item.kind, change: index, start: first, end: last });
    cursor = last;
  });
  if (cursor < text.length) segments.push({ kind: "plain", change: null, start: cursor, end: text.length });
  return segments;
}

export function stepChange(current: number | null, count: number, direction: "next" | "previous"): number | null {
  if (count <= 0) return null;
  if (current === null || !Number.isInteger(current) || current < 0 || current >= count) {
    return direction === "next" ? 0 : count - 1;
  }
  return direction === "next" ? (current + 1) % count : (current + count - 1) % count;
}

function comma(value: number): string { return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
export function changesLabel(count: number): string { return comma(count) + (count === 1 ? " change" : " changes"); }
export function changePositionLabel(index: number, count: number): string { return "Change " + comma(index + 1) + " of " + comma(count); }
