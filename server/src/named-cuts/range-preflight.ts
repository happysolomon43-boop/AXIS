import type { Pool } from "pg";
import { findOwnedBook } from "../corpus/repo.js";
import { isRangeBookId, isRangeChapterId, resolveChapterRange } from "../corpus/chapter-range.js";
import { readOnlyTransaction, transaction } from "../db/transaction.js";

export const maxNamedSnapshotRangeChapters = 128;
type ScopeMember = Readonly<{ chapter_id: string; version_id: string }>;

type UnavailableReason = "size" | "released_book" | "no_version" | "dirty_draft" | "blank_version";
export type NamedSnapshotRangeCandidate =
  | Readonly<{ kind: "unavailable"; reason: UnavailableReason }>
  | Readonly<{ kind: "candidate"; book_id: string; series_id: string; l_seq: string; members: readonly ScopeMember[] }>;

const unavailable = (reason: UnavailableReason): NamedSnapshotRangeCandidate => ({ kind: "unavailable", reason });

// A point-in-time owner check, not a capability or a stored capture.
// The future writer must recheck the complete candidate under the Series lock.
export async function readNamedSnapshotRangeCandidate(
  pool: Pool, actorId: string, bookId: string, first: string, last: string,
): Promise<NamedSnapshotRangeCandidate | null> {
  if (!isRangeBookId(bookId) || !isRangeChapterId(first) || !isRangeChapterId(last)) return null;
  return transaction(pool, readOnlyTransaction, async (client) => {
    const owned = await findOwnedBook(client, actorId, bookId);
    if (!owned) return null;
    const { rows: [book] } = await client.query<{ status: string }>("SELECT status FROM books WHERE id = $1", [bookId]);
    if (!book) throw new Error("Missing owned snapshot Book");
    const { rows: chapterRows } = await client.query<{ id: string }>(
      'SELECT id FROM chapters WHERE book_id=$1 ORDER BY order_key COLLATE "C", id COLLATE "C"', [bookId],
    );
    const scope = resolveChapterRange(bookId, chapterRows.map(r => r.id), first, last);
    if (!scope) return null;
    if (scope.chapter_ids.length < 2 || scope.chapter_ids.length > maxNamedSnapshotRangeChapters) return unavailable("size");
    if (book.status === "released") return unavailable("released_book");
    const { rows } = await client.query<{ chapter_id: string; version_id: string | null; dirty: boolean; blank: boolean }>(
      `SELECT sel.chapter_id, v.id AS version_id,
              d.chapter_id IS NOT NULL AND (d.base_version IS DISTINCT FROM v.id OR
                convert_to(d.content,'UTF8') IS DISTINCT FROM convert_to(v.content,'UTF8')) AS dirty,
              NOT EXISTS (SELECT 1 FROM blocks b WHERE b.version_id=v.id
                AND b.kind IN ('heading','paragraph') AND axis_word_count(b.text)>0) AS blank
       FROM unnest($1::text[]) WITH ORDINALITY AS sel(chapter_id,ordinal)
       LEFT JOIN LATERAL (
         SELECT id,content,series_id FROM chapter_versions WHERE chapter_id=sel.chapter_id
         ORDER BY version_no DESC LIMIT 1
       ) v ON v.series_id=$2
       LEFT JOIN chapter_drafts d ON d.chapter_id=sel.chapter_id
       ORDER BY sel.ordinal`,
      [scope.chapter_ids, owned.series_id],
    );
    if (rows.length !== scope.chapter_ids.length) throw new Error("Incomplete snapshot range preflight");
    if (rows.some(r => r.version_id === null)) return unavailable("no_version");
    if (rows.some(r => r.dirty)) return unavailable("dirty_draft");
    if (rows.some(r => r.blank)) return unavailable("blank_version");
    const { rows: [coordinate] } = await client.query<{ l_seq: string | null }>(
      "SELECT max(l_seq)::text AS l_seq FROM ledger WHERE series_id=$1", [owned.series_id],
    );
    if (!coordinate?.l_seq || !/^[1-9][0-9]*$/.test(coordinate.l_seq)) throw new Error("Missing snapshot range coordinate");
    return {
      kind: "candidate", book_id: bookId, series_id: owned.series_id, l_seq: coordinate.l_seq,
      members: rows.map(({ chapter_id, version_id }) => ({ chapter_id, version_id: version_id! })),
    };
  });
}
