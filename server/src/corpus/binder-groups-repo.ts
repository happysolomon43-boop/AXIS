import type { Pool, PoolClient } from "pg";
import { transaction, readOnlyTransaction } from "../db/transaction.js";
import { findOwnedBook } from "./repo.js";
import { buildPartCatalogue, planPartChange, type PartCatalogue, type PartChange, type PartRow, type PartConflictReason } from "./binder-groups.js";

export type PartResult = { kind: "ok"; catalogue: PartCatalogue } | { kind: "book_not_found" } |
  { kind: "chapter_not_found" } | { kind: "part_not_found" } | { kind: "conflict"; reason: PartConflictReason };

type OwnedBook = { id: string; series_id: string };
const invalid = (): never => { throw new Error("Invalid Part catalogue"); };

async function readCatalogue(client: PoolClient, book: OwnedBook) {
  const revision = await client.query<{ parts_revision: string }>("SELECT parts_revision FROM books WHERE id=$1", [book.id]);
  if (revision.rowCount !== 1 || !revision.rows[0]) return invalid();
  const ids = await client.query<{ id: string }>('SELECT id FROM chapters WHERE book_id=$1 ORDER BY order_key COLLATE "C" ASC,id COLLATE "C" ASC', [book.id]);
  const groups = await client.query<PartRow & { series_id: string; book_id: string }>(
    "SELECT id,name,first_chapter_id,last_chapter_id,collapsed,series_id,book_id FROM binder_groups WHERE book_id=$1", [book.id]);
  const rows = groups.rows.map(({ series_id, book_id, ...row }) => {
    if (series_id !== book.series_id || book_id !== book.id) return invalid();
    return row;
  });
  const partsRevision = revision.rows[0].parts_revision;
  return { revision: partsRevision, catalogue: buildPartCatalogue(book.id, partsRevision, ids.rows.map(row => row.id), rows) };
}

export function readOwnedPartCatalogue(pool: Pool, ownerId: string, bookId: string): Promise<PartResult> {
  return transaction<PartResult>(pool, readOnlyTransaction, async client => {
    const book = await findOwnedBook(client, ownerId, bookId);
    if (!book) return { kind: "book_not_found" };
    return { kind: "ok", catalogue: (await readCatalogue(client, book)).catalogue };
  });
}

export function changeOwnedPartCatalogue(pool: Pool, ownerId: string, bookId: string, change: PartChange): Promise<PartResult> {
  return transaction<PartResult>(pool, "BEGIN", async client => {
    const admitted = await client.query<{ series_id: string }>(
      "SELECT s.id AS series_id FROM series s JOIN books b ON b.series_id=s.id WHERE b.id=$1 AND s.owner_id=$2 FOR NO KEY UPDATE OF s",
      [bookId, ownerId]);
    if (admitted.rowCount === 0) return { kind: "book_not_found" };
    if (admitted.rowCount !== 1 || !admitted.rows[0]) return invalid();
    const book = await findOwnedBook(client, ownerId, bookId);
    if (!book || book.series_id !== admitted.rows[0].series_id || book.id !== bookId) return invalid();

    const current = await readCatalogue(client, book);
    const plan = planPartChange(current.catalogue, change);
    if (plan.kind === "no_change") return { kind: "ok", catalogue: current.catalogue };
    if (plan.kind !== "apply") return plan;

    const next = plan.change;
    let count: number | null;
    if (next.action === "create") {
      const result = await client.query<{ id: string }>(
        "INSERT INTO binder_groups(series_id,book_id,name,first_chapter_id,last_chapter_id,collapsed) VALUES($1,$2,$3,$4,$5,false) RETURNING id",
        [book.series_id, book.id, next.name, next.first_chapter_id, next.last_chapter_id]);
      if (result.rows.length !== 1 || !result.rows[0]?.id) return invalid();
      count = result.rowCount;
    } else if (next.action === "rename") {
      count = (await client.query("UPDATE binder_groups SET name=$3 WHERE book_id=$1 AND id=$2", [book.id, next.part_id, next.name])).rowCount;
    } else if (next.action === "set_collapsed") {
      count = (await client.query("UPDATE binder_groups SET collapsed=$3 WHERE book_id=$1 AND id=$2", [book.id, next.part_id, next.collapsed])).rowCount;
    } else {
      count = (await client.query("DELETE FROM binder_groups WHERE book_id=$1 AND id=$2", [book.id, next.part_id])).rowCount;
    }
    if (count !== 1) return invalid();
    const rotated = await client.query<{ parts_revision: string }>(
      "UPDATE books SET parts_revision=gen_random_uuid() WHERE id=$1 AND series_id=$2 RETURNING parts_revision",
      [book.id, book.series_id]);
    if (rotated.rowCount !== 1 || !rotated.rows[0] || rotated.rows[0].parts_revision === current.revision) return invalid();
    const result = await readCatalogue(client, book);
    if (result.revision !== rotated.rows[0].parts_revision) return invalid();
    return { kind: "ok", catalogue: result.catalogue };
  });
}
