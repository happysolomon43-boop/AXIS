export type ChapterRange = {
  scope: { books: [string]; chapters: { from: string; to: string } };
  chapter_ids: string[];
};

const canonical = (id: unknown, pattern: RegExp): id is string =>
  typeof id === "string" && id.length === 15 && pattern.test(id);
export const isRangeBookId = (id: unknown): id is string => canonical(id, /^bk_[0-9a-f]{12}$/);
export const isRangeChapterId = (id: unknown): id is string => canonical(id, /^ch_[0-9a-f]{12}$/);

export function resolveChapterRange(bookId: string, orderedIds: readonly string[], startId: string, endId: string): ChapterRange | null {
  if (!isRangeBookId(bookId)) throw new Error("Invalid chapter range catalogue");
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!isRangeChapterId(id) || seen.has(id)) throw new Error("Invalid chapter range catalogue");
    seen.add(id);
  }
  if (!isRangeChapterId(startId) || !isRangeChapterId(endId)) return null;
  const start = orderedIds.indexOf(startId), end = orderedIds.indexOf(endId);
  if (start < 0 || end < 0) return null;
  const chapter_ids = orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1);
  return { scope: { books: [bookId], chapters: { from: chapter_ids[0]!, to: chapter_ids[chapter_ids.length - 1]! } }, chapter_ids };
}
