import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import type { Pool, PoolClient } from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { ChapterHistory } from "../src/corpus/repo.js";
import type { WriteResult } from "../src/writes/receipts.js";
import { insertCheckpointLabel } from "../src/named-cuts/checkpoint-label.js";
import { makePool, resetDb, observedWriteGuard } from "./helpers.js";
import { alice, bob, fixture, labels, state } from "./namedCutsFixtures.js";
import { seedVersionAs } from "./seed.js";
const pool=makePool();
let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async()=>{await resetDb(pool); f=await fixture(pool);});
afterEach(async()=>{await f.app.close(); await resetDb(pool);});
afterAll(()=>pool.end());
const markers=async()=> (await pool.query("SELECT *,removed_created_at::text AS exact_stamp FROM snapshot_label_lifecycles ORDER BY chapter_id,version_id")).rows;
const protectedState=async()=>({state:await state(pool),writes:(await pool.query("SELECT * FROM chapter_write_receipts ORDER BY chapter_id,request_id")).rows,captures:(await pool.query("SELECT * FROM snapshot_capture_requests ORDER BY chapter_id,request_id")).rows});
async function row(id:string,v:string){
  const r=await f.history(id); expect(r.statusCode,r.body).toBe(200);
  const found=r.json<ChapterHistory>().versions.find(x=>x.id===v);
  if(!found)throw new Error("missing version"); return found;
}
function action(id:string,v:string,body:object,app:FastifyInstance=f.app){
  return app.inject({method:"POST",url:"/chapters/"+id+"/versions/"+v+"/snapshot-label",headers:alice,payload:body});
}
async function remove(id:string,v:string){
  const original=await row(id,v); if(!original.snapshot||!original.snapshot_lifecycle)throw new Error("missing original");
  const body={action:"remove",snapshot_id:original.snapshot_lifecycle.snapshot_id,expected_token:original.snapshot_lifecycle.state_token};
  const r=await action(id,v,body);expect(r.statusCode,r.body).toBe(200);
  const removed=r.json();
  const undo={action:"undo",snapshot_id:body.snapshot_id,expected_token:removed.snapshot_lifecycle.state_token,name:original.snapshot.name};
  return {original,body,removed,undo};
}
async function checkpoint(kind:"restore"|"keep-mine"="restore",fixed=false){
  const a=await f.create("Initial text"),id=a.chapter.id;
  const b=await f.write(id,"Base text");
  expect((await f.head(id,b.version.id,"Competing head")).statusCode).toBe(200);
  const response=await f.app.inject({method:"POST",url:"/chapters/"+id+"/"+kind,headers:alice,payload:kind==="restore"?{request_id:randomUUID(),version_id:a.version.id}:{content:"Retained writer text",parent_version:a.version.id,...await observedWriteGuard(pool,id)}});
  expect(response.statusCode,response.body).toBe(201);
  const result=response.json<WriteResult>(),v=result.checkpoint_version_id;
  if(!v)throw new Error("missing checkpoint");
  if(fixed){
    const c=await pool.connect();
    try{await c.query("BEGIN");await c.query("ALTER TABLE ledger DISABLE TRIGGER ledger_immutable");await c.query("UPDATE ledger SET at=$1 WHERE series_id=$2 AND l_seq=(SELECT l_seq FROM chapter_versions WHERE id=$3)",["2026-11-16T23:30:00.000Z",f.seriesId,v]);await c.query("ALTER TABLE ledger ENABLE TRIGGER ledger_immutable");await c.query("COMMIT");}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
  }
  const original=await row(id,v);expect(original.source).toBe("checkpoint");
  expect(original.snapshot?.name).toBe(kind==="restore"?"Before restore":"Before conflict resolution");
  const ledger=(await pool.query("SELECT op,target_ids FROM ledger WHERE series_id=$1 AND l_seq=$2",[f.seriesId,original.l_seq])).rows[0];
  expect(ledger.op).toBe(kind==="restore"?"chapter.checkpoint":"chapter.keep_mine.checkpoint");expect(ledger.target_ids).toContain(v);
  return {id,v,result,original};
}
async function seeded(kind:"never"|"unsupported"|"empty"){
  const id=(await f.create("Initial text")).chapter.id;
  const v=await seedVersionAs(pool,f.seriesId,id,kind==="empty"?"---":kind==="never"?"Never labelled":"Unsupported checkpoint","checkpoint",kind==="unsupported"?"chapter.version.append":"chapter.checkpoint");
  if(kind!=="never"){
    const c=await pool.connect();
    try{await c.query("BEGIN");await insertCheckpointLabel(c,{id,series_id:f.seriesId},v,"restore");await c.query("COMMIT");}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
  }
  return {id,v};
}
function proxyApp(inject:(sql:string,next:()=>Promise<any>)=>Promise<any>){
  const proxy={query:pool.query.bind(pool),connect:async()=>{
    const c=await pool.connect();
    return {query:(sql:string,params?:unknown[])=>inject(sql,()=>c.query(sql,params)),release:c.release.bind(c)} as unknown as PoolClient;
  }} as unknown as Pool;
  return buildApp({pool:proxy});
}
const internal={error:{code:"internal",message:"Internal error",details:null}};
import { snapshotNamingSourceSql, snapshotNamingEligibleSql } from "../src/named-cuts/eligibility.js";
test("AXB-0214 AC1: fixed SQL source provenance truth matrix",async()=>{
  const sql="WITH cases(n,source,op,target_ids,removed_name_hash,removed_created_at) AS (VALUES "+
    "(1,'draft_edit','chapter.version.append',ARRAY['v']::text[],NULL::text,NULL::timestamptz),"+
    "(2,'checkpoint','chapter.checkpoint',ARRAY['v'],'hash',now()),"+
    "(3,'checkpoint','chapter.keep_mine.checkpoint',ARRAY['v'],'hash',now()),"+
    "(4,'checkpoint','chapter.checkpoint',ARRAY['v'],NULL,NULL),"+
    "(5,'checkpoint','chapter.keep_mine.checkpoint',ARRAY['v'],NULL,NULL),"+
    "(6,'checkpoint','chapter.version.append',ARRAY['v'],'hash',now()),"+
    "(7,'checkpoint','chapter.checkpoint',ARRAY[NULL]::text[],'hash',now()),"+
    "(8,'restore','chapter.checkpoint',ARRAY['v'],'hash',now())) "+
    "SELECT "+snapshotNamingSourceSql+" AS eligible FROM cases CROSS JOIN LATERAL (SELECT 'v'::text AS id,cases.source) v CROSS JOIN LATERAL (SELECT cases.op,cases.target_ids) l CROSS JOIN LATERAL (SELECT cases.removed_name_hash,cases.removed_created_at) sl ORDER BY cases.n";
  expect((await pool.query(sql)).rows.map(x=>x.eligible)).toEqual([true,true,true,false,false,false,false,false]);
});
test("AXB-0214 AC2: real stored-state eligibility",async()=>{
  const evaluate=async(v:string)=> (await pool.query("SELECT "+snapshotNamingEligibleSql+" AS eligible FROM chapter_versions v JOIN ledger l ON l.series_id=v.series_id AND l.l_seq=v.l_seq JOIN chapters c ON c.id=v.chapter_id JOIN books book ON book.id=c.book_id LEFT JOIN named_cuts nc ON nc.chapter_id=v.chapter_id AND nc.version_id=v.id LEFT JOIN snapshot_label_lifecycles sl ON sl.chapter_id=v.chapter_id AND sl.version_id=v.id WHERE v.id=$1",[v])).rows[0].eligible;
  const id=(await f.create()).chapter.id,s=(await f.write(id,"The bell rang.")).version.id;
  const values=[await evaluate(s)];
  const r=await checkpoint(),k=await checkpoint("keep-mine");
  values.push(await evaluate(r.v));await remove(r.id,r.v);values.push(await evaluate(r.v));
  values.push(await evaluate(k.v));await remove(k.id,k.v);values.push(await evaluate(k.v));
  for(const kind of ["never","unsupported","empty"] as const){
    const x=await seeded(kind);if(kind!=="never")await remove(x.id,x.v);values.push(await evaluate(x.v));
  }
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);values.splice(5,0,await evaluate(r.v));
  expect(values).toEqual([true,false,true,false,true,false,false,false,false]);
});
