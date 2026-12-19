import { reportFailure } from "../logging.js";
import type { Pool } from "pg";

export type SeriesRow = {
  id: string;
  owner_id: string;
  title: string;
  genre_rubric_id: string | null;
  foundation: object;
};

export type BookRow = {
  id: string;
  series_id: string;
  title: string;
  ordinal: number;
  label: string | null;
  status: "planned" | "drafting" | "complete" | "released";
  author_id: string;
  language: string;
};

export type SeriesTree = { series: SeriesRow; books: BookRow[] };

const seriesColumns = "id, owner_id, title, genre_rubric_id, foundation";
const bookColumns = "id, series_id, title, ordinal, label, status, author_id, language";

export async function listSeries(pool: Pool, ownerId: string): Promise<SeriesRow[]> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query<SeriesRow>(
      `SELECT ${seriesColumns} FROM series WHERE owner_id = $1
       ORDER BY title COLLATE "C" ASC, id COLLATE "C" ASC`,
      [ownerId],
    );
    await client.query("COMMIT");
    return rows;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      reportFailure("database_rollback_failed", rollbackError);
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export async function createSeriesWithFirstBook(
  pool: Pool,
  ownerId: string,
  title: string,
  bookTitle: string,
): Promise<SeriesTree> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query("BEGIN");
    const { rows: [series] } = await client.query<SeriesRow>(
      `INSERT INTO series (owner_id, title)
       VALUES ($1, $2) RETURNING ${seriesColumns}`,
      [ownerId, title],
    );
    if (!series) throw new Error("Series insert returned no row");

    const { rows: [book] } = await client.query<BookRow>(
      `INSERT INTO books (series_id, title, ordinal, author_id)
       VALUES ($1, $2, 1, $3) RETURNING ${bookColumns}`,
      [series.id, bookTitle, ownerId],
    );
    if (!book) throw new Error("Book insert returned no row");

    await client.query("COMMIT");
    return { series, books: [book] };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      reportFailure("database_rollback_failed", rollbackError);
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export async function getSeriesTree(
  pool: Pool,
  ownerId: string,
  seriesId: string,
): Promise<SeriesTree | null> {
  const { rows: [series] } = await pool.query<SeriesRow>(
    `SELECT ${seriesColumns} FROM series WHERE id = $1 AND owner_id = $2`,
    [seriesId, ownerId],
  );
  if (!series) return null;

  const { rows: books } = await pool.query<BookRow>(
    `SELECT ${bookColumns} FROM books WHERE series_id = $1 ORDER BY ordinal ASC`,
    [seriesId],
  );
  return { series, books };
}

export type CurrentTextSourcePointer = {
  book_id: string;
  chapter_id: string;
  draft_base_version_id: string | null;
  draft_revision: number | null;
  latest_version_id: string | null;
  active_book_version_id: string | null;
};

type OwnedPointerRow = {
  [K in keyof CurrentTextSourcePointer]: CurrentTextSourcePointer[K] | null;
};

function isChapterPointer(row: OwnedPointerRow): row is CurrentTextSourcePointer {
  return row.chapter_id !== null;
}

export async function getOwnedCurrentTextSourcePointers(
  pool: Pool,
  ownerId: string,
  seriesId: string,
): Promise<CurrentTextSourcePointer[] | null> {
  const { rows } = await pool.query<OwnedPointerRow>(
    `SELECT b.id AS book_id, c.id AS chapter_id,
            d.base_version AS draft_base_version_id, d.revision AS draft_revision,
            latest.id AS latest_version_id, active.version_id AS active_book_version_id
     FROM series s
     LEFT JOIN books b ON b.series_id = s.id
     LEFT JOIN chapters c ON c.book_id = b.id
     LEFT JOIN chapter_drafts d ON d.chapter_id = c.id
     LEFT JOIN LATERAL (
       SELECT v.id FROM chapter_versions v
       WHERE v.chapter_id = c.id AND v.series_id = s.id
       ORDER BY v.version_no DESC LIMIT 1
     ) latest ON TRUE
     LEFT JOIN LATERAL (
       SELECT a.version_id FROM chapter_active a
       WHERE a.chapter_id = c.id AND a.series_id = s.id
       ORDER BY a.since_l DESC LIMIT 1
     ) active ON TRUE
     WHERE s.id = $1 AND s.owner_id = $2
     ORDER BY b.ordinal ASC, b.id COLLATE "C" ASC,
              c.order_key COLLATE "C" ASC, c.id COLLATE "C" ASC`,
    [seriesId, ownerId],
  );
  return rows.length === 0 ? null : rows.filter(isChapterPointer);
}

export type CurrentChapterTextSelection =
  | { kind: "draft"; base_version_id: string; revision: number }
  | { kind: "book"; version_id: string };

export async function getOwnedCurrentChapterText(
  pool: Pool, ownerId: string, seriesId: string, chapterId: string,
  selection: CurrentChapterTextSelection,
): Promise<string | null> {
  if (selection.kind === "draft") {
    if (!Number.isInteger(selection.revision) || selection.revision < 1 || selection.revision > 2147483647) return null;
    const { rows } = await pool.query<{ content: string }>(
      `SELECT d.content AS content
       FROM chapters c
       JOIN books b ON b.id = c.book_id
       JOIN series s ON s.id = b.series_id
       JOIN chapter_drafts d ON d.chapter_id = c.id AND d.base_version = $4 AND d.revision = $5
       JOIN chapter_versions v ON v.id = d.base_version AND v.chapter_id = c.id AND v.series_id = s.id
       WHERE s.id = $1 AND s.owner_id = $2 AND c.id = $3`,
      [seriesId, ownerId, chapterId, selection.base_version_id, selection.revision],
    );
    return rows[0]?.content ?? null;
  }

  const { rows } = await pool.query<{ content: string }>(
    `SELECT v.content AS content
     FROM chapters c
     JOIN books b ON b.id = c.book_id
     JOIN series s ON s.id = b.series_id
     JOIN LATERAL (
       SELECT a.version_id FROM chapter_active a
       WHERE a.chapter_id = c.id AND a.series_id = s.id
       ORDER BY a.since_l DESC LIMIT 1
     ) active ON TRUE
     JOIN chapter_versions v ON v.id = active.version_id AND v.id = $4
       AND v.chapter_id = c.id AND v.series_id = s.id
     WHERE s.id = $1 AND s.owner_id = $2 AND c.id = $3`,
    [seriesId, ownerId, chapterId, selection.version_id],
  );
  return rows[0]?.content ?? null;
}
