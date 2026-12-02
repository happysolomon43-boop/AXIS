import type { Pool } from "pg";
import { readOnlyTransaction, transaction } from "../db/transaction.js";
import { findOwnedBook } from "./repo.js";
import { resolveBookScope, type BookScope } from "./book-scope.js";

type Result = { kind: "book_not_found" } | { kind: "ok"; selection: BookScope };

export function readOwnedBookScope(pool: Pool, ownerId: string, bookId: string): Promise<Result> {
  return transaction<Result>(pool, readOnlyTransaction, async client => {
    const book = await findOwnedBook(client, ownerId, bookId);
    if (!book) return { kind: "book_not_found" };
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM chapters WHERE book_id=$1 ORDER BY order_key COLLATE "C" ASC,id COLLATE "C" ASC', [bookId]);
    return { kind: "ok", selection: resolveBookScope(bookId, rows.map(row => row.id)) };
  });
}
