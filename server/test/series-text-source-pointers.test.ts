import type { Pool } from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { getOwnedCurrentTextSourcePointers, type CurrentTextSourcePointer } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { seedSeries, seedVersionAs } from "./seed.js";

const pool = makePool();
const alice = "usr_alice";
const bob = "usr_bob";
const titleCanary = "PRIVATE TITLE CANARY";
const contentCanary = "Private chapter prose canary.";

beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

async function book(series: string, id: string, ordinal: number, owner: string) {
  await pool.query(
    "INSERT INTO books (id, series_id, title, ordinal, author_id) VALUES ($1,$2,$3,$4,$5)",
    [id, series, titleCanary, ordinal, owner],
  );
}

async function chapter(id: string, bookId: string, key = "0000000100") {
  await pool.query("INSERT INTO chapters (id, book_id, order_key) VALUES ($1,$2,$3)", [id, bookId, key]);
}

function pointer(
  book_id: string, chapter_id: string, draft_base_version_id: string | null = null,
  draft_revision: number | null = null, latest_version_id: string | null = null,
  active_book_version_id: string | null = null,
): CurrentTextSourcePointer {
  return { book_id, chapter_id, draft_base_version_id, draft_revision, latest_version_id, active_book_version_id };
}

const read = (series: string, owner = alice) => getOwnedCurrentTextSourcePointers(pool, owner, series);
const append = (series: string, id: string, n: number) =>
  seedVersionAs(pool, series, id, `${contentCanary} ${n}`, "draft_edit", "chapter.version.append");

test("AXB-0518–0521 distinguish owned empty and owner miss; isolate exact ordered chapters on the same Pool", async () => {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO series (owner_id, title) VALUES ($1,$2), ($1,$3) RETURNING id",
    [alice, titleCanary, "No Books"],
  );
  const selected = rows[0]!.id, emptyBoards = rows[1]!.id;
  const allEmpty = await seedSeries(pool, alice);
  const other = await seedSeries(pool, alice);
  const foreign = await seedSeries(pool, bob);
  const first = "bk_0000000000a3", middle = "bk_0000000000a2", last = "bk_0000000000a1";
  const a = "ch_0000000000a1", b = "ch_0000000000a2", c = "ch_0000000000a3", d = "ch_0000000000a4";
  await book(selected, last, 3, alice);
  await book(selected, middle, 2, alice);
  await book(selected, first, 1, alice);
  await chapter(d, last, "0000000001");
  await chapter(c, first, "0000000200");
  await chapter(b, first);
  await chapter(a, first);
  await chapter("ch_0000000000b1", other.bookId);
  await chapter("ch_0000000000c1", foreign.bookId);
  const version = await append(selected, a, 1);
  const expected = [pointer(first, a, null, null, version), pointer(first, b), pointer(first, c), pointer(last, d)];
  const observed = await read(selected);
  expect(observed).toStrictEqual(expected);
  expect(JSON.stringify(observed)).not.toContain(contentCanary);
  expect(JSON.stringify(observed)).not.toContain(titleCanary);
  expect(await read(selected)).toStrictEqual(expected);
  expect(await read(selected, bob)).toBeNull();
  expect(await read(foreign.seriesId, bob)).toStrictEqual([pointer(foreign.bookId, "ch_0000000000c1")]);
  expect(await read(selected)).toStrictEqual(expected);
  expect(await read(other.seriesId)).toStrictEqual([pointer(other.bookId, "ch_0000000000b1")]);
  expect(await read(foreign.seriesId)).toBeNull();
  expect(await read("ser_0000000000ff")).toBeNull();
  expect(await read(emptyBoards)).toStrictEqual([]);
  expect(await read(allEmpty.seriesId)).toStrictEqual([]);
});

async function snapshot() {
  const { rows } = await pool.query(`
    SELECT (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM series s) AS series,
           (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM books b) AS books,
           (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM chapters c) AS chapters,
           (SELECT jsonb_agg(to_jsonb(v) ORDER BY chapter_id, version_no) FROM chapter_versions v) AS versions,
           (SELECT jsonb_agg(to_jsonb(a) ORDER BY chapter_id, since_l) FROM chapter_active a) AS active,
           (SELECT jsonb_agg(to_jsonb(d) ORDER BY chapter_id) FROM chapter_drafts d) AS drafts,
           (SELECT jsonb_agg(to_jsonb(l) ORDER BY series_id, l_seq) FROM ledger l) AS ledger`);
  return rows;
}

test("AXB-0522 independent exact source tuples, active null marker, real Draft clear/reseed, and no read-side writes", async () => {
  const { seriesId, bookId } = await seedSeries(pool, alice);
  const a = "ch_0000000000a1", b = "ch_0000000000a2", c = "ch_0000000000a3";
  for (const id of [a,b,c]) await chapter(id, bookId);
  const v1 = await append(seriesId, a, 1);
  const v2 = await append(seriesId, a, 2);
  const v3 = await append(seriesId, a, 3);
  const markerVersion = await append(seriesId, c, 1);
  await pool.query(
    "INSERT INTO chapter_active (series_id, chapter_id, version_id, since_l) VALUES ($1,$2,$3,1)",
    [seriesId, a, v1],
  );
  const draft = (base: string, revision: number) => pool.query(
    "INSERT INTO chapter_drafts (chapter_id, base_version, content, revision) VALUES ($1,$2,$3,$4)",
    [a, base, contentCanary, revision],
  );
  const marker = (version: string | null, seq: number) => pool.query(
    "INSERT INTO chapter_active (series_id, chapter_id, version_id, since_l) VALUES ($1,$2,$3,$4)",
    [seriesId, c, version, seq],
  );
  const ledger = (seq: number) => pool.query(
    `INSERT INTO ledger (series_id,l_seq,door,actor,op,target_ids)
     VALUES ($1,$2,'corpus',$3,'chapter.version.append',ARRAY[$4::text])`,
    [seriesId, seq, alice, c],
  );
  await ledger(11);
  await marker(markerVersion, 11);
  await draft(v2, 7);
  const witness = async (first: CurrentTextSourcePointer, activeMarker: string | null) => {
    const before = await snapshot();
    expect(await read(seriesId)).toStrictEqual([first, pointer(bookId,b), pointer(bookId,c,null,null,markerVersion,activeMarker)]);
    expect(await snapshot()).toStrictEqual(before);
  };
  await witness(pointer(bookId,a,v2,7,v3,v1), markerVersion);
  await ledger(12);
  await marker(null, 12);
  await witness(pointer(bookId,a,v2,7,v3,v1), null);
  const v4 = await append(seriesId, a, 4);
  await witness(pointer(bookId,a,null,null,v4,v1), null);
  await draft(v4, 1);
  await witness(pointer(bookId,a,v4,1,v4,v1), null);
});

test("AXB-0522 submits one parameterized read and propagates the original SQL rejection", async () => {
  const failure = new Error("fixture database refusal");
  const query = vi.fn<(sql: string, values: string[]) => Promise<never>>().mockRejectedValue(failure);
  const rejectingPool = { query } as unknown as Pool;
  await expect(getOwnedCurrentTextSourcePointers(rejectingPool, alice, "ser_000000000001")).rejects.toBe(failure);
  expect(query).toHaveBeenCalledTimes(1);
  const [sql, values] = query.mock.calls[0]!;
  expect(values).toEqual(["ser_000000000001", alice]);
  expect(sql).toMatch(/^SELECT\b/);
  expect(sql).toMatch(/WHERE s\.id = \$1 AND s\.owner_id = \$2/);
  expect(sql).not.toMatch(/;|\b(?:content|title|text_hash|hints_hash|blocks|INSERT|UPDATE|DELETE)\b/i);
  expect(sql).not.toContain(alice);
  expect(sql).not.toContain(values[0]);
});
