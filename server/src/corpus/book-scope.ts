import { isRangeBookId, isRangeChapterId } from "./chapter-range.js";

export type BookScope = { scope: { books: [string] }; chapter_ids: string[] };

export function resolveBookScope(bookId: string, orderedIds: readonly string[]): BookScope {
  if (!isRangeBookId(bookId) || !Array.isArray(orderedIds)) throw new Error("Invalid book scope catalogue");
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!isRangeChapterId(id) || seen.has(id)) throw new Error("Invalid book scope catalogue");
    seen.add(id);
  }
  return { scope: { books: [bookId] }, chapter_ids: [...orderedIds] };
}
