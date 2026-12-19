import {createHash} from "node:crypto";
import {buildNfcProjection} from "../src/corpus/nfc-projection.js";
import type { Pool } from "pg";
import { afterAll, beforeEach, expect, test } from "vitest";
import { readOwnedCurrentTextScope, type CurrentTextScope, type CurrentTextScopeSource, type CurrentScopedTextOutcome } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { seedVersionAs } from "./seed.js";

const pool = makePool();
const A="usr_nfc69a", B="usr_nfc69b", S="ser_nfc69a", E="ser_nfc69e";
const K="bk_nfc69a", C="ch_nfc69a", D="ch_nfc69d";
const chapter={kind:"chapter",chapter_id:C} as const;
const series={kind:"series"} as const;
const rawDraft="🪶 cafe\u0301 שלום 羽", rawBook="🪶 café שלום 羽", rawD="Ａ yes yes";
const digest=(text:string)=>createHash("sha256").update(text,"utf8").digest("hex");
const projection=(outcome:CurrentScopedTextOutcome)=>outcome.status==="read"?buildNfcProjection(outcome.text):null;
const R = (source:CurrentTextScopeSource,text:string) => ({source,status:"read",text});
type Args = (string|number)[];
const kind = (sql:string) => /SELECT src\.book_id/.test(sql) ? "selector" : /SELECT d\.content/.test(sql) ? "Draft" : "Book";
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

async function fixture() {
  for (const [id,owner] of [[S,A],[E,A]]) {
    await pool.query("INSERT INTO series (id,owner_id,title) VALUES ($1,$2,'Private')",[id,owner]);
  }
  for (const [id,s] of [[K,S]]) {
    await pool.query("INSERT INTO books (id,series_id,author_id,ordinal,title) VALUES ($1,$2,$3,1,'Private')",[id,s,A]);
  }
  for (const [id,key] of [[C,"0000000100"],[D,"0000000200"]]) {
    await pool.query("INSERT INTO chapters (id,book_id,order_key) VALUES ($1,$2,$3)",[id,K,key]);
  }
  const version = (c:string,body:string) => seedVersionAs(pool,S,c,body,"draft_edit","chapter.version.append");
  const v1=await version(C,rawBook);
  await version(C,"never");
  const v3=await version(D,rawD);
  for (const [c,v] of [[C,v1],[D,v3]]) {
    expect((await pool.query(`INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l)
      SELECT l.series_id,$2,$3,l.l_seq FROM ledger l WHERE l.series_id=$1 AND $3 = ANY(l.target_ids)`,[S,c,v])).rowCount).toBe(1);
  }
  await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,revision,content) VALUES ($1,$2,7,$3)",[C,v1,rawDraft]);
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

test("F69 exact acquired raw text and detached NFC quote interoperability",async()=>{
  const {p,q,r,dp,bq,br}=await fixture();
  const trace: [string,Args][]=[];
  const capture={query:(sql:string,args:Args)=>{
    expect(sql.trim()).toMatch(/^SELECT\s/i);
    expect(sql).not.toMatch(/;|--|\/\*|\b(?:INSERT|UPDATE|DELETE|MERGE|COPY|CALL|DO|TRUNCATE|ALTER|CREATE|DROP|INTO|LOCK|WITH|nextval|setval|pg_advisory_\w+)\b|\bFOR\s+(?:NO\s+KEY\s+UPDATE|KEY\s+SHARE|UPDATE|SHARE)\b/i);
    trace.push([kind(sql),args]);
    return pool.query(sql,args);
  }} as unknown as Pool;
  const read=async(owner:string,s:string,scope:CurrentTextScope,expected:unknown,bindings:unknown)=>{
    trace.length=0;
    const value=await readOwnedCurrentTextScope(capture,owner,s,scope);
    expect(value).toStrictEqual(expected);
    expect(trace).toStrictEqual(bindings);
    return value;
  };
  const pair=[R(p,rawDraft),R(q,rawBook)];
  const pairTrace=[["selector",[S,A,C]],["Draft",dp],["Book",bq]];
  const before=await snapshot();
  const acquired=await read(A,S,chapter,pair,pairTrace);
  const all=await read(A,S,series,[...pair,R(r,rawD)],[["selector",[S,A]],["Draft",dp],["Book",bq],["Book",br]]);
  const quoteHash="850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e";
  const nfcHash="7c2bb63abd8f17ded8f8f63788568912e1dee6001b697ffc76106299bad26f64";
  const expectedRaw=["6a836dc2a85766f4d2b26d282834b7584c3de5a55a85ab6a35072f5c469a9642",nfcHash];
  for(const [i,outcome] of acquired!.entries()){
    if(outcome.status!=="read") throw new Error("expected acquired body");
    const rawQuote=i===0?"cafe\u0301":"café",end=i===0?7:6;
    const view=projection(outcome);
    expect(view?.nfc).toBe(rawBook);
    expect(digest(view!.nfc)).toBe(nfcHash);
    expect(digest(outcome.text)).toBe(expectedRaw[i]);
    expect([...outcome.text].slice(2,end).join("")).toBe(rawQuote);
    expect(outcome.text.indexOf(rawQuote)).toBe(3);
    expect(view?.verifyUniqueQuote("café")).toStrictEqual({start:2,end,quote_text:rawQuote,quote_hash:quoteHash});
  }
  expect(digest("café")).toBe(quoteHash);
  const d=projection(all![2]!);
  expect(d?.nfc).toBe(rawD);
  expect(d?.verifyUniqueQuote("Ａ")).toMatchObject({start:0,end:1,quote_text:"Ａ"});
  for(const absentOrAmbiguous of ["A","ａ","yes"]) expect(d?.verifyUniqueQuote(absentOrAmbiguous)).toBeNull();
  expect(projection({source:p,status:"unavailable"})).toBeNull();
  expect(acquired).toStrictEqual(pair);
  expect(await read(A,E,series,[],[["selector",[E,A]]])).toEqual([]);
  expect(await read(B,S,series,null,[["selector",[S,B]]])).toBeNull();
  expect(await read(B,S,chapter,null,[["selector",[S,B,C]]])).toBeNull();
  await read(A,S,chapter,pair,pairTrace);
  expect(await snapshot()).toStrictEqual(before);
});
