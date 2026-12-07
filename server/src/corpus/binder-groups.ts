import { createHash } from "node:crypto";
import { isRangeBookId, isRangeChapterId, resolveChapterRange } from "./chapter-range.js";

export type PartRow = { id: string; name: string; first_chapter_id: string; last_chapter_id: string; collapsed: boolean };
export type PartCatalogue = { book_id: string; chapter_ids: string[]; token: string; parts: PartRow[] };
export type PartChange =
  | { base_token: string; action: "create"; name: string; first_chapter_id: string; last_chapter_id: string }
  | { base_token: string; action: "rename"; part_id: string; name: string }
  | { base_token: string; action: "set_collapsed"; part_id: string; collapsed: boolean }
  | { base_token: string; action: "ungroup"; part_id: string };
export type PartConflictReason = "catalogue_changed" | "invalid_bounds" | "overlap";
export type PartPlan = { kind: "apply"; change: PartChange } | { kind: "no_change" } |
  { kind: "chapter_not_found" } | { kind: "part_not_found" } | { kind: "conflict"; reason: PartConflictReason };
export type PartValidation = { kind: "ok"; change: PartChange } | { kind: "invalid"; error: { path: string; message: string } };

const exact = (value: unknown, length: number, pattern: RegExp): value is string =>
  typeof value === "string" && value.length === length && pattern.test(value);
export const isPartId = (value: unknown): value is string => exact(value, 17, /^part_[0-9a-f]{12}$/);
const isToken = (value: unknown): value is string => exact(value, 64, /^[0-9a-f]{64}$/);
const isRevision = (value: unknown): value is string => exact(value, 36, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const nameValue = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length && [...name].length <= 200 && !/[\u0000\r\n\uD800-\uDFFF]/u.test(name) ? name : null;
};
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: readonly string[]): boolean =>
  Object.keys(value).length === expected.length && expected.every(key => Object.prototype.hasOwnProperty.call(value, key));
const badCatalogue = (): never => { throw new Error("Invalid Part catalogue"); };

export function buildPartCatalogue(bookId: string, revision: string, orderedIds: readonly string[], rows: readonly PartRow[]): PartCatalogue {
  if (!isRangeBookId(bookId) || !isRevision(revision) || !Array.isArray(orderedIds) || !Array.isArray(rows)) badCatalogue();
  const indices = new Map<string, number>();
  for (const id of orderedIds) {
    if (!isRangeChapterId(id) || indices.has(id)) badCatalogue();
    indices.set(id, indices.size);
  }
  const partIds = new Set<string>();
  const intervals: { row: PartRow; first: number; last: number }[] = [];
  for (const row of rows) {
    if (!object(row) || !keys(row, ["id", "name", "first_chapter_id", "last_chapter_id", "collapsed"]) ||
      !isPartId(row.id) || partIds.has(row.id) || nameValue(row.name) === null || nameValue(row.name) !== row.name ||
      !isRangeChapterId(row.first_chapter_id) || !isRangeChapterId(row.last_chapter_id) || typeof row.collapsed !== "boolean") badCatalogue();
    const first = indices.get(row.first_chapter_id), last = indices.get(row.last_chapter_id);
    if (first === undefined || last === undefined || first > last) badCatalogue();
    partIds.add(row.id);
    intervals.push({ row: { id: row.id, name: row.name, first_chapter_id: row.first_chapter_id, last_chapter_id: row.last_chapter_id, collapsed: row.collapsed }, first: first!, last: last! });
  }
  intervals.sort((a, b) => a.first - b.first);
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i]!.first <= intervals[i - 1]!.last) badCatalogue();
  }
  const chapter_ids = [...orderedIds];
  const token = createHash("sha256").update(JSON.stringify([revision, chapter_ids]), "utf8").digest("hex");
  return { book_id: bookId, chapter_ids, token, parts: intervals.map(interval => interval.row) };
}

const invalid = (path: string, message: string): PartValidation => ({ kind: "invalid", error: { path, message } });
const exactObject = () => invalid("", "must be an exact Part change object");
const nameError = () => invalid("/name", "must be 1 to 200 characters on one line and must not contain NUL or unpaired surrogates");
export function validatePartChange(value: unknown): PartValidation {
  if (!object(value)) return exactObject();
  const action = value.action;
  if (action !== "create" && action !== "rename" && action !== "set_collapsed" && action !== "ungroup")
    return invalid("/action", "must be create, rename, set_collapsed or ungroup");
  const fields = action === "create" ? ["name", "first_chapter_id", "last_chapter_id"] :
    action === "rename" ? ["part_id", "name"] : action === "set_collapsed" ? ["part_id", "collapsed"] : ["part_id"];
  if (!keys(value, ["base_token", "action", ...fields])) return exactObject();
  const base_token = value.base_token;
  if (!isToken(base_token)) return invalid("/base_token", "must be a Part catalogue token");
  if (action === "create") {
    const name = nameValue(value.name);
    if (name === null) return nameError();
    if (!isRangeChapterId(value.first_chapter_id)) return invalid("/first_chapter_id", "must be a chapter ID");
    if (!isRangeChapterId(value.last_chapter_id)) return invalid("/last_chapter_id", "must be a chapter ID");
    return { kind: "ok", change: { base_token, action, name, first_chapter_id: value.first_chapter_id, last_chapter_id: value.last_chapter_id } };
  }
  const part_id = value.part_id;
  if (!isPartId(part_id)) return invalid("/part_id", "must be a Part ID");
  if (action === "rename") {
    const name = nameValue(value.name);
    return name === null ? nameError() : { kind: "ok", change: { base_token, action, part_id, name } };
  }
  if (action === "set_collapsed") {
    if (typeof value.collapsed !== "boolean") return invalid("/collapsed", "must be a boolean");
    return { kind: "ok", change: { base_token, action, part_id, collapsed: value.collapsed } };
  }
  return { kind: "ok", change: { base_token, action, part_id } };
}

export function planPartChange(catalogue: PartCatalogue, change: PartChange): PartPlan {
  if (change.base_token !== catalogue.token) return { kind: "conflict", reason: "catalogue_changed" };
  if (change.action === "create") {
    const range = resolveChapterRange(catalogue.book_id, catalogue.chapter_ids, change.first_chapter_id, change.last_chapter_id);
    if (!range) return { kind: "chapter_not_found" };
    if (range.scope.chapters.from !== change.first_chapter_id) return { kind: "conflict", reason: "invalid_bounds" };
    const first = catalogue.chapter_ids.indexOf(change.first_chapter_id);
    const last = catalogue.chapter_ids.indexOf(change.last_chapter_id);
    if (catalogue.parts.some(part => catalogue.chapter_ids.indexOf(part.first_chapter_id) <= last &&
      catalogue.chapter_ids.indexOf(part.last_chapter_id) >= first)) return { kind: "conflict", reason: "overlap" };
  } else {
    const part = catalogue.parts.find(row => row.id === change.part_id);
    if (!part) return { kind: "part_not_found" };
    if ((change.action === "rename" && part.name === change.name) ||
        (change.action === "set_collapsed" && part.collapsed === change.collapsed)) return { kind: "no_change" };
  }
  return { kind: "apply", change: { ...change } };
}
