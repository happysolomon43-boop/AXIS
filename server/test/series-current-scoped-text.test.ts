import type { Pool } from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { readOwnedCurrentTextScope, type CurrentTextScope, type CurrentTextScopeSource } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { seedVersionAs } from "./seed.js";

const pool = makePool();
const A="usr_acqa", B="usr_acqb", S="ser_acqa", E="ser_acqe", T="ser_acqt", U="ser_acqu";
const K="bk_acqa", J="bk_acqt", C="ch_acqa", D="ch_acqd";
const chapter = {kind:"chapter", chapter_id:C} as const;
const series = {kind:"series"} as const;
const book = {kind:"book", book_id:K} as const;
const draft = {kind:"book-drafts", book_id:K} as const;
const R = (source:CurrentTextScopeSource,text:string) => ({source,status:"read",text});
const N = (source:CurrentTextScopeSource) => ({source,status:"unavailable"});
type Args = (string|number)[];
const kind = (sql:string) => /SELECT src\.book_id/.test(sql) ? "selector" : /SELECT d\.content/.test(sql) ? "Draft" : "Book";
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

async function fixture() {
  for (const [id,owner] of [[S,A],[E,A],[T,A],[U,B]]) {
    await pool.query("INSERT INTO series (id,owner_id,title) VALUES ($1,$2,'Private')",[id,owner]);
  }
  for (const [id,s] of [[K,S],[J,T]]) {
    await pool.query("INSERT INTO books (id,series_id,author_id,ordinal,title) VALUES ($1,$2,$3,1,'Private')",[id,s,A]);
  }
  for (const [id,key] of [[C,"0000000100"],[D,"0000000200"]]) {
    await pool.query("INSERT INTO chapters (id,book_id,order_key) VALUES ($1,$2,$3)",[id,K,key]);
  }
  const version = (c:string,body:string) => seedVersionAs(pool,S,c,body,"draft_edit","chapter.version.append");
  const v1=await version(C,"keeper");
  await version(C,"must not appear");
  const v3=await version(D,"second");
  for (const [c,v] of [[C,v1],[D,v3]]) {
    expect((await pool.query(`INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l)
      SELECT l.series_id,$2,$3,l.l_seq FROM ledger l WHERE l.series_id=$1 AND $3 = ANY(l.target_ids)`,[S,c,v])).rowCount).toBe(1);
  }
  await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,revision,content) VALUES ($1,$2,7,'')",[C,v1]);
  const p = {book_id:K,chapter_id:C,selection:{kind:"draft",base_version_id:v1,revision:7}} as const;
  const q = {book_id:K,chapter_id:C,selection:{kind:"book",version_id:v1}} as const;
  const r = {book_id:K,chapter_id:D,selection:{kind:"book",version_id:v3}} as const;
  return {p,q,r,v1,v3, dp:[S,A,C,v1,7], bq:[S,A,C,v1], br:[S,A,D,v3]};
}
async function snapshot() {
  return (await pool.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(v) ORDER BY chapter_id,version_no) FROM chapter_versions v) AS versions,
    (SELECT jsonb_agg(to_jsonb(d) ORDER BY chapter_id) FROM chapter_drafts d) AS drafts,
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY chapter_id,since_l) FROM chapter_active a) AS active,
    (SELECT jsonb_agg(to_jsonb(l) ORDER BY series_id,l_seq) FROM ledger l) AS ledger`)).rows;
}

test("F68 exact four scope arrays and SQL bindings; refusal, empty, and SELECT-only boundary", async () => {
  const {p,q,r,dp,bq,br} = await fixture();
  const log: [string,Args][]=[];
  const sqls:string[]=[];
  const observed={query:(sql:string,args:Args)=>{log.push([kind(sql),args]); sqls.push(sql); return pool.query(sql,args);}} as unknown as Pool;
  const read=async (s:string,owner:string,scope:CurrentTextScope,expected:unknown,trace:unknown)=>{
    log.length=0; sqls.length=0;
    expect(await readOwnedCurrentTextScope(observed,owner,s,scope)).toStrictEqual(expected);
    expect(log).toStrictEqual(trace);
  };
  const full=[R(p,""),R(q,"keeper"),R(r,"second")];
  const reads=[["Draft",dp],["Book",bq],["Book",br]];
  await read(S,A,chapter,full.slice(0,2),[["selector",[S,A,C]],...reads.slice(0,2)]);
  await read(S,A,draft,[R(p,"")],[["selector",[S,A,K]],reads[0]]);
  await read(E,A,series,[],[["selector",[E,A]]]);
  await read(S,B,series,null,[["selector",[S,B]]]);
  await read("ser_acqmissing",A,series,null,[["selector",["ser_acqmissing",A]]]);
  const before=await snapshot();
  await read(S,A,{kind:"book",book_id:J},null,[["selector",[S,A,J]]]);
  await read(S,A,book,full,[["selector",[S,A,K]],...reads]);
  expect(sqls).toHaveLength(4);
  for (const sql of sqls) {
    // Pinned statements are plain SELECTs (including nested SELECTs), not CTEs.
    expect(sql.trim()).toMatch(/^SELECT\s/i);
    expect(sql).not.toMatch(/;|--|\/\*|\b(?:INSERT|UPDATE|DELETE|MERGE|COPY|CALL|DO|TRUNCATE|ALTER|CREATE|DROP|INTO|LOCK|WITH|nextval|setval|pg_advisory_\w+)\b|\bFOR\s+(?:NO\s+KEY\s+UPDATE|KEY\s+SHARE|UPDATE|SHARE)\b/i);
  }
  expect(await snapshot()).toStrictEqual(before);
  await read(S,A,series,full,[["selector",[S,A]],...reads]);
});

test("F68 rechecks old coordinates after deliberate revision and marker mutation",async()=>{
  const {p,q,dp,bq}=await fixture();
  const log: [string,Args][]=[];
  const observed={query:async(sql:string,args:Args)=>{
    const k=kind(sql); log.push([k,args]);
    const result=await pool.query(sql,args);
    if(k==="selector"){
      expect((await pool.query("UPDATE chapter_drafts SET revision=8,content='new draft' WHERE chapter_id=$1",[C])).rowCount).toBe(1);
      expect((await pool.query(`WITH event AS (
        INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids)
        SELECT $1,COALESCE(max(l_seq),0)+1,'corpus',$3,'chapter.activate',ARRAY[$2::text]
        FROM ledger WHERE series_id=$1 RETURNING series_id,l_seq)
        INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l)
        SELECT series_id,$2,NULL,l_seq FROM event`,[S,C,A])).rowCount).toBe(1);
    }
    return result;
  }} as unknown as Pool;
  expect(await readOwnedCurrentTextScope(observed,A,S,chapter)).toStrictEqual([N(p),N(q)]);
  expect(log).toStrictEqual([["selector",[S,A,C]],["Draft",dp],["Book",bq]]);
});

test("F68 held-first success proves serial reads; failures preserve exact identity and stop",async()=>{
  const {p,q,r,v1,v3,dp,bq}=await fixture();
  const rows=[
    {book_id:K,chapter_id:C,source_kind:"draft",version_id:v1,draft_revision:7},
    {book_id:K,chapter_id:C,source_kind:"book",version_id:v1,draft_revision:null},
    {book_id:K,chapter_id:D,source_kind:"book",version_id:v3,draft_revision:null},
  ];
  const log: [string,Args][]=[];
  const query=vi.fn((sql:string,args:Args)=>{log.push([kind(sql),args]); return Promise.resolve({rows:[] as unknown[]});});
  const observed={query} as unknown as Pool;
  let release!: (value:{rows:{content:string}[]})=>void;
  let entered!:()=>void;
  const held=new Promise<{rows:{content:string}[]}>(resolve=>{ release=resolve; });
  const first=new Promise<void>(resolve=>{ entered=resolve; });
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.resolve({rows:rows.slice(0,2)});});
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); entered(); return held;});
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.resolve({rows:[{content:"keeper"}]});});
  let settled=false;
  const pending=readOwnedCurrentTextScope(observed,A,S,chapter).finally(()=>{settled=true;});
  await first;
  await new Promise<void>(resolve=>setImmediate(resolve));
  try {
    expect(settled).toBe(false);
    expect(log).toStrictEqual([["selector",[S,A,C]],["Draft",dp]]);
  } finally { release({rows:[{content:""}]}); }
  expect(await pending).toStrictEqual([R(p,""),R(q,"keeper")]);
  expect(log).toStrictEqual([["selector",[S,A,C]],["Draft",dp],["Book",bq]]);
  const e1=new Error("selector"), e2=new Error("second reader");
  log.length=0;
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.reject(e1);});
  await expect(readOwnedCurrentTextScope(observed,A,S,chapter)).rejects.toBe(e1);
  expect(log).toStrictEqual([["selector",[S,A,C]]]);
  log.length=0;
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.resolve({rows});});
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.resolve({rows:[{content:""}]});});
  query.mockImplementationOnce((sql,args)=>{log.push([kind(sql),args]); return Promise.reject(e2);});
  await expect(readOwnedCurrentTextScope(observed,A,S,series)).rejects.toBe(e2);
  expect(log).toStrictEqual([["selector",[S,A]],["Draft",dp],["Book",bq]]);
  void r;
});
