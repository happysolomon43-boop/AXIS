import type { Pool } from "pg";
import { readOnlyTransaction, transaction } from "../db/transaction.js";
import { findOwnedBook } from "./repo.js";
import { resolveChapterRange, type ChapterRange } from "./chapter-range.js";

type Result = { kind: "book_not_found" } | { kind: "chapter_not_found" } | { kind: "ok"; range: ChapterRange };

export function readOwnedChapterRange(pool: Pool, ownerId: string, bookId: string, startId: string, endId: string): Promise<Result> {
  return transaction<Result>(pool, readOnlyTransaction, async client => {
    const book = await findOwnedBook(client, ownerId, bookId);
    if (!book) return { kind: "book_not_found" };
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM chapters WHERE book_id=$1 ORDER BY order_key COLLATE "C" ASC,id COLLATE "C" ASC', [bookId]);
    const range = resolveChapterRange(bookId, rows.map(row => row.id), startId, endId);
    return range ? { kind: "ok", range } : { kind: "chapter_not_found" };
  });
}
