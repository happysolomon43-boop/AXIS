import type { Pool } from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { getOwnedCurrentChapterText, type CurrentChapterTextSelection } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { seedSeries, seedVersionAs } from "./seed.js";

const pool = makePool();
const alice = "usr_alice", bob = "usr_bob";
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

const draft = (base_version_id: string, revision: number): CurrentChapterTextSelection =>
  ({ kind: "draft", base_version_id, revision });
const book = (version_id: string): CurrentChapterTextSelection => ({ kind: "book", version_id });

async function fixture(owner: string, chapter: string) {
  const { seriesId, bookId } = await seedSeries(pool, owner);
  await pool.query("INSERT INTO chapters (id,book_id,order_key) VALUES ($1,$2,'0000000100')", [chapter, bookId]);
  const append = (content: string) => seedVersionAs(pool, seriesId, chapter, content, "draft_edit", "chapter.version.append");
  const first = await append("Book α");
  const latest = await append("Immutable only");
  const setDraft = (base: string, rev: number, content: string) => pool.query(
    "INSERT INTO chapter_drafts (chapter_id,base_version,revision,content) VALUES ($1,$2,$3,$4)", [chapter,base,rev,content]);
  const marker = (version: string | null, seq: number) => pool.query(
    "INSERT INTO chapter_active (series_id,chapter_id,version_id,since_l) VALUES ($1,$2,$3,$4)", [seriesId,chapter,version,seq]);
  await marker(first, 1);
  const body = "  水 e\u0301\nline  ";
  await setDraft(latest, 7, body);
  return { seriesId, chapter, first, latest, body, append, setDraft, marker, bookId };
}

async function snapshot() {
  return (await pool.query(`
    SELECT (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM chapters c) AS chapters,
           (SELECT jsonb_agg(to_jsonb(v) ORDER BY chapter_id, version_no) FROM chapter_versions v) AS versions,
           (SELECT jsonb_agg(to_jsonb(a) ORDER BY chapter_id, since_l) FROM chapter_active a) AS active,
           (SELECT jsonb_agg(to_jsonb(d) ORDER BY chapter_id) FROM chapter_drafts d) AS drafts,
           (SELECT jsonb_agg(to_jsonb(l) ORDER BY series_id, l_seq) FROM ledger l) AS ledger`)).rows;
}

async function witness(owner: string, series: string, chapter: string, selection: CurrentChapterTextSelection, expected: string | null) {
  const before = await snapshot();
  expect(await getOwnedCurrentChapterText(pool, owner, series, chapter, selection)).toBe(expected);
  expect(await snapshot()).toStrictEqual(before);
}

test("AXB-0527–0529 exact source, owner and Series, bytes and nondiagnostic null", async () => {
  const a = await fixture(alice, "ch_0000000000a1");
  const same = await fixture(alice, "ch_0000000000a2");
  const foreign = await fixture(bob, "ch_0000000000b1");
  await pool.query("INSERT INTO chapters (id,book_id,order_key) VALUES ('ch_0000000000a3',$1,'0000000200')", [a.bookId]);
  const x = (selection: CurrentChapterTextSelection, expected: string | null) => witness(alice, a.seriesId, a.chapter, selection, expected);
  await x(draft(a.latest, 7), a.body);
  await x(book(a.first), "Book α");
  await x(draft(a.first, 7), null);
  await x(draft(a.latest, 8), null);
  await x(book(a.latest), null);
  for (const f of [same, foreign]) for (const s of [draft(f.latest, 7), book(f.first)]) {
    await witness(alice, a.seriesId, f.chapter, s, null);
    if (f === foreign) await witness(alice, f.seriesId, f.chapter, s, null);
  }
  for (const s of [draft(a.latest, 7), book(a.first)]) await witness(alice, a.seriesId, "ch_0000000000ff", s, null);
  await pool.query("UPDATE chapter_drafts SET content='', revision=8 WHERE chapter_id=$1", [a.chapter]);
  await x(draft(a.latest, 8), "");
});

test("AXB-0530–0531 reject stale pairs across Draft advance, clear, reseed and Book replacement without writes", async () => {
  const a = await fixture(alice, "ch_0000000000a1");
  const x = (selection: CurrentChapterTextSelection, expected: string | null) => witness(alice, a.seriesId, a.chapter, selection, expected);
  await x(draft(a.latest, 7), a.body);
  await pool.query("UPDATE chapter_drafts SET content=$2, revision=8 WHERE chapter_id=$1", [a.chapter,"New draft"]);
  await x(draft(a.latest, 7), null);
  await x(draft(a.latest, 8), "New draft");
  const replacement = await a.append("New immutable");
  expect((await pool.query("SELECT 1 FROM chapter_drafts WHERE chapter_id=$1", [a.chapter])).rows).toEqual([]);
  await x(draft(a.latest, 8), null);
  await a.setDraft(replacement, 1, "Reseeded draft");
  await x(draft(a.latest, 8), null);
  await x(draft(replacement, 1), "Reseeded draft");
  await x(book(a.first), "Book α");
  await a.marker(null, 2);
  await x(book(a.first), null);
  await x(book(replacement), null);
  await a.marker(a.latest, 3);
  await x(book(a.first), null);
  await x(book(a.latest), "Immutable only");
  await x(book(replacement), null);
});

test("AXB-0526/0528/0530 one parameterized query per branch; zero invalid; original error", async () => {
  const failure = new Error("fixture query failure");
  const query = vi.fn().mockRejectedValue(failure);
  const p = { query } as unknown as Pool;
  const x = (s: CurrentChapterTextSelection) => getOwnedCurrentChapterText(p,alice,"series","chapter",s);
  for (const revision of [0,-1,1.5,2147483648,NaN,Infinity]) await expect(x(draft("version",revision))).resolves.toBeNull();
  expect(query).not.toHaveBeenCalled();
  for (const [selection, values] of [[draft("version",7),["series",alice,"chapter","version",7]], [book("version"),["series",alice,"chapter","version"]]] as const) {
    query.mockClear();
    await expect(x(selection)).rejects.toBe(failure);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, args] = query.mock.calls[0]!;
    expect(sql).toMatch(/^SELECT\b/);
    expect(sql).not.toMatch(/;|\b(?:INSERT|UPDATE|DELETE)\b/i);
    expect(args).toEqual(values);
  }
  // @ts-expect-error exact Draft selection requires a revision.
  const noRevision: CurrentChapterTextSelection = { kind: "draft", base_version_id: "v" };
  // @ts-expect-error exact Book selection requires its version.
  const noVersion: CurrentChapterTextSelection = { kind: "book" };
  // @ts-expect-error latest immutable isn't a supported selection.
  const latest: CurrentChapterTextSelection = { kind: "latest", version_id: "v" };
  void [noRevision, noVersion, latest];
});
