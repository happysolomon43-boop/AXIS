import type { Pool } from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { getOwnedCurrentChapterText, getOwnedCurrentTextScope, type CurrentTextScope, type CurrentTextScopeSource } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { seedVersionAs } from "./seed.js";

const pool = makePool();
const A = "usr_scopea", B = "usr_scopeb";
const A11 = "bk_0000000000a1", A12 = "bk_0000000000a2", A13 = "bk_0000000000a3";
const A21 = "bk_0000000000a4", B11 = "bk_0000000000b1";
const [C1,C2,C3,C4,C5,C6] = ["a1","a2","a3","a4","a5","b1"].map(x => "ch_0000000000" + x) as [string,string,string,string,string,string];
const chapter = (chapter_id: string): CurrentTextScope => ({kind:"chapter", chapter_id});
const book = (book_id: string): CurrentTextScope => ({kind:"book", book_id});
const drafts = (book_id: string): CurrentTextScope => ({kind:"book-drafts", book_id});
const series = {kind:"series"} as const;
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

async function fixture(tied = false) {
  const makeSeries = async (owner: string) => (await pool.query<{id:string}>(
    "INSERT INTO series (owner_id,title) VALUES ($1,'Private title') RETURNING id",[owner])).rows[0]!.id;
  const A1 = await makeSeries(A), A2 = await makeSeries(A), B1 = await makeSeries(B), E1 = await makeSeries(A);
  for (const row of [[A12,A1,tied ? 1 : 2,A],[A11,A1,1,B],[A13,A1,3,A],[A21,A2,1,A],[B11,B1,1,B]]) {
    await pool.query("INSERT INTO books (id,series_id,ordinal,author_id,title) VALUES ($1,$2,$3,$4,'Private book')",row);
  }
  for (const row of [[C2,A11,tied ? "0000000100" : "0000000200"],[C1,A11,"0000000100"],
    [C3,A12,"0000000100"],[C4,A12,"0000000200"],[C5,A21,"0000000100"],[C6,B11,"0000000100"]]) {
    await pool.query("INSERT INTO chapters (id,book_id,order_key) VALUES ($1,$2,$3)",row);
  }
  const append = (s:string,c:string,n:number) => seedVersionAs(pool,s,c,"Private body " + n,"draft_edit","chapter.version.append");
  const initial = (s:string,c:string,v:string) => pool.query(
    "INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l) SELECT l.series_id,$2,$3,l.l_seq FROM ledger l WHERE l.series_id=$1 AND $3 = ANY(l.target_ids)",[s,c,v]);
  const withdraw = (s:string,c:string) => pool.query(`
    WITH event AS (
      INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids)
      SELECT $1,COALESCE(max(l_seq),0)+1,'corpus',$3,'chapter.activate',ARRAY[$2::text]
      FROM ledger WHERE series_id=$1 RETURNING series_id,l_seq
    )
    INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l)
    SELECT series_id,$2,NULL,l_seq FROM event`,[s,c,A]);
  const v11 = await append(A1,C1,11), v21 = await append(A1,C2,21);
  await append(A1,C2,22);
  const v31 = await append(A1,C3,31), v5 = await append(A2,C5,5), v6 = await append(B1,C6,6);
  for (const [s,c,v] of [[A1,C1,v11],[A1,C2,v21],[A1,C3,v31],[A2,C5,v5],[B1,C6,v6]] as const) {
    expect((await initial(s,c,v)).rowCount).toBe(1);
  }
  await withdraw(A1,C3);
  for (const row of [[C1,v11,7],[C3,v31,1]]) {
    await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,revision,content) VALUES ($1,$2,$3,'Private Draft body')",row);
  }
  const p: CurrentTextScopeSource = {book_id:A11,chapter_id:C1,selection:{kind:"draft",base_version_id:v11,revision:7}};
  const q: CurrentTextScopeSource = {book_id:A11,chapter_id:C1,selection:{kind:"book",version_id:v11}};
  const r: CurrentTextScopeSource = {book_id:A11,chapter_id:C2,selection:{kind:"book",version_id:v21}};
  const t: CurrentTextScopeSource = {book_id:A12,chapter_id:C3,selection:{kind:"draft",base_version_id:v31,revision:1}};
  return {A1,E1,p,q,r,t,v11,withdraw};
}

async function snapshot() {
  return (await pool.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM books b) AS books,
    (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM chapters c) AS chapters,
    (SELECT jsonb_agg(to_jsonb(v) ORDER BY chapter_id,version_no) FROM chapter_versions v) AS versions,
    (SELECT jsonb_agg(to_jsonb(d) ORDER BY chapter_id) FROM chapter_drafts d) AS drafts,
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY chapter_id,since_l) FROM chapter_active a) AS active,
    (SELECT jsonb_agg(to_jsonb(l) ORDER BY series_id,l_seq) FROM ledger l) AS ledger`)).rows;
}

test.each([false,true])("exact owned scope and hierarchy receipts (tied=%s)", async tied => {
  const {A1,E1,p,q,r,t,v11,withdraw} = await fixture(tied);
  const sqls: string[] = [];
  const observed = {query: (sql:string,args:string[]) => { sqls.push(sql); return pool.query(sql,args); }} as unknown as Pool;
  const witness = async (s:string, scope:CurrentTextScope, expected:CurrentTextScopeSource[] | null, owner=A) => {
    const before = await snapshot();
    expect(await getOwnedCurrentTextScope(observed,owner,s,scope)).toStrictEqual(expected);
    expect(await snapshot()).toStrictEqual(before);
  };
  await witness(A1,series,[p,q,r,t]);
  expect(sqls[0]!.replace(/\s+/g," ")).toMatch(/ORDER BY src\.book_ordinal ASC, src\.book_id COLLATE "C" ASC, src\.chapter_order_key COLLATE "C" ASC, src\.chapter_id COLLATE "C" ASC, src\.layer_order ASC$/);
  await witness(A1,chapter(C1),[p,q]);
  await witness(A1,drafts(A11),[p]);
  await witness(A1,book(A21),null); // Isolated same-owner wrong-Series probe, then unchanged control.
  await witness(A1,book(A11),[p,q,r]);
  await witness(A1,drafts(A21),null);
  await witness(A1,chapter(C4),[]);
  await witness(A1,book(A13),[]);
  await witness(A1,drafts(A13),[]);
  await witness(E1,series,[]);
  await witness(A1,chapter(C5),null);
  await witness(A1,chapter(C6),null);
  await witness(A1,series,null,B);
  await witness(A1,book(A11),null,B);
  await witness(A1,chapter("ch_0000000000ff"),null);
  await witness("ser_0000000000ff",series,null);
  await withdraw(A1,C1);
  await pool.query("UPDATE chapter_drafts SET revision=8 WHERE chapter_id=$1",[C1]);
  const advanced = {...p,selection:{kind:"draft",base_version_id:v11,revision:8}} as const;
  await witness(A1,chapter(C1),[advanced]);
  await witness(A1,series,[advanced,r,t]);
  expect(await getOwnedCurrentChapterText(pool,A,A1,C1,q.selection)).toBeNull();
  // Withdraw the very chapter whose active version predates a newer immutable.
  await withdraw(A1,C2);
  await witness(A1,chapter(C2),[]);
  await witness(A1,series,[advanced,t]);
});

test("bound SQL receipts cover all pre-mapping SELECT lists and preserve failure identity",async () => {
  const query = vi.fn().mockResolvedValue({rows:[]});
  const call = (s:CurrentTextScope) => getOwnedCurrentTextScope({query} as unknown as Pool,A,"series-id",s);
  for (const s of [chapter("target-id"),drafts("target-id"),book("target-id"),series]) {
    query.mockClear();
    await expect(call(s)).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql,args] = query.mock.calls[0] as [string,string[]];
    expect(args).toEqual(s.kind === "series" ? ["series-id",A] : ["series-id",A,"target-id"]);
    expect(sql).not.toMatch(/target-id|series-id|;|\b(?:INSERT|UPDATE|DELETE)\b/i);
    const allowed = [
      "src.book_id, src.chapter_id, src.source_kind, src.version_id, src.draft_revision",
      "b.id AS book_id, c.id AS chapter_id, b.ordinal AS book_ordinal, c.order_key AS chapter_order_key, coord.source_kind, coord.version_id, coord.draft_revision, coord.layer_order",
      "'draft' AS source_kind, v.id AS version_id, d.revision AS draft_revision, 0 AS layer_order",
      ...(s.kind === "book-drafts" ? [] : ["'book', v.id, NULL, 1","a.version_id"]),
    ];
    const projections = [...sql.matchAll(/\bSELECT\s+([\s\S]*?)\s+FROM\b/gi)].map(m => m[1]!.replace(/\s+/g," ").trim());
    expect(projections).toStrictEqual(allowed);
    expect(projections.length).toBe([...sql.matchAll(/\bSELECT\b/gi)].length);
  }
  query.mockClear().mockResolvedValueOnce({rows:[{book_id:null,chapter_id:null,source_kind:null,version_id:null,draft_revision:null}]});
  await expect(call(series)).resolves.toStrictEqual([]);
  const error = new Error("scope query failed");
  query.mockClear().mockRejectedValueOnce(error);
  await expect(call(series)).rejects.toBe(error);
  expect(query).toHaveBeenCalledTimes(1);
  // @ts-expect-error Chapter scope requires its exact ID.
  const noChapter: CurrentTextScope = {kind:"chapter"};
  // @ts-expect-error Book scope requires its exact ID.
  const noBook: CurrentTextScope = {kind:"book"};
  // @ts-expect-error Drafts-only Book scope also requires its ID.
  const noDraftBook: CurrentTextScope = {kind:"book-drafts"};
  // @ts-expect-error Series scope does not carry a subordinate ID.
  const wide: CurrentTextScope = {kind:"series",book_id:"b"};
  // @ts-expect-error Latest is not a coordinate.
  const latest: CurrentTextScopeSource = {book_id:"b",chapter_id:"c",selection:{kind:"latest",version_id:"v"}};
  // @ts-expect-error Projection does not carry content.
  const hasBody: CurrentTextScopeSource = {book_id:"b",chapter_id:"c",selection:{kind:"book",version_id:"v"},content:"body"};
  void [noChapter,noBook,noDraftBook,wide,latest,hasBody];
});
