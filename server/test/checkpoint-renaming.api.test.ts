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
test.each(["restore","keep-mine"] as const)("AXB-0215 AC1: %s checkpoint replacement, normalized replay, exact saved state",async kind=>{
  const {id,v,original}=await checkpoint(kind);
  const old=await remove(id,v),before=await protectedState(),prior=await markers();
  const result=await f.name(id,v,"  Revised\tcheckpoint  ");
  expect(result.statusCode,result.body).toBe(201);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.json().snapshot).toEqual({...original.snapshot,name:"Revised checkpoint",created_at:expect.any(String)});
  const now=await row(id,v);expect(now.snapshot).toEqual(result.json().snapshot);
  expect(now.snapshot_lifecycle).toEqual({snapshot_id:expect.any(String),state_token:expect.any(String),previous_token:null});
  expect(now.snapshot_lifecycle!.snapshot_id).not.toBe(original.snapshot_lifecycle!.snapshot_id);
  expect(now.snapshot_lifecycle!.state_token).not.toBe(old.removed.snapshot_lifecycle.state_token);
  expect(await markers()).toEqual([expect.objectContaining({removed_name_hash:null,removed_created_at:null,previous_token:null})]);
  expect(await markers()).not.toEqual(prior);
  const replay=await f.name(id,v,"Revised checkpoint");expect(replay.statusCode).toBe(200);expect(replay.json()).toEqual(result.json());
  for(const body of [old.body,old.undo]){const stale=await action(id,v,body);expect(stale.statusCode).toBe(409);expect(stale.json().error.details).toEqual({reason:"snapshot_changed"});}
  expect(await protectedState()).toEqual(before);
});
test("AXB-0215 AC2: UTC default, negative sources, empty and released precedence, owner scope",async()=>{
  const r=await checkpoint("restore",true);await remove(r.id,r.v);
  const defaulted=await f.name(r.id,r.v);expect(defaulted.statusCode,defaulted.body).toBe(201);expect(defaulted.json().snapshot.name).toBe("Chapter 1 · 2026-11-16 · Competing head");
  const x=await checkpoint();await remove(x.id,x.v);
  const before=await protectedState();
  const forbidden=await f.app.inject({method:"POST",url:f.path,headers:bob,payload:f.payload(x.id,x.v,"Revised checkpoint")});
  expect(forbidden.statusCode).toBe(404);expect(await protectedState()).toEqual(before);
  for(const kind of ["never","unsupported","empty"] as const){
    const s=await seeded(kind);if(kind!=="never")await remove(s.id,s.v);
    const pre=await protectedState(),names=await labels(pool),life=await markers();
    const denied=await f.name(s.id,s.v,"Revised checkpoint");
    expect(denied.statusCode,denied.body).toBe(400);expect(denied.json()).toEqual({error:{code:"validation_failed",message:"Request validation failed",details:{errors:[{path:"/version_id",message:kind==="empty"?"nothing to capture":"select a version created by Save"}]}}});
    expect(await protectedState()).toEqual(pre);expect(await labels(pool)).toEqual(names);expect(await markers()).toEqual(life);
  }
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);
  const released=await f.name(x.id,x.v,"Revised checkpoint");expect(released.statusCode).toBe(409);expect(released.json().error.details).toEqual({reason:"released_book"});
  const replay=await f.name(r.id,r.v);expect(replay.statusCode).toBe(200);expect(replay.json()).toEqual(defaulted.json());
});
test.each([false,true])("AXB-0215 AC3: simultaneous names (same=%s) serialize",async same=>{
  const {id,v}=await checkpoint();await remove(id,v);
  const before=await protectedState();
  const both=await Promise.all([f.name(id,v,"Revised checkpoint"),f.name(id,v,same?"  Revised\tcheckpoint  ":"Other checkpoint")]);
  expect(both.map(r=>r.statusCode).sort()).toEqual(same?[200,201]:[201,409]);
  if(same)expect(both[0]!.json()).toEqual(both[1]!.json());
  else expect(both.find(r=>r.statusCode===409)!.json().error.details).toEqual({reason:"name_exists"});
  expect(await labels(pool)).toHaveLength(1);expect(await protectedState()).toEqual(before);
});
test.each([false,true])("AXB-0215 AC3: Undo versus naming, Undo first=%s",async undoFirst=>{
  const {id,v}=await checkpoint(),old=await remove(id,v);
  const before=await protectedState();
  let entered!:()=>void,release!:()=>void;
  const acquired=new Promise<void>(r=>{entered=r;}),held=new Promise<void>(r=>{release=r;});
  const gated=proxyApp(async(sql,next)=>{const result=await next();if(/FOR NO KEY UPDATE/i.test(sql)){entered();await held;}return result;});
  try{
    const first=undoFirst?action(id,v,old.undo,gated):f.name(id,v,"Revised checkpoint",gated);
    await acquired;
    const second=undoFirst?f.name(id,v,"Revised checkpoint"):action(id,v,old.undo);
    release();
    const [a,b]=await Promise.all([first,second]);
    expect([a.statusCode,b.statusCode]).toEqual(undoFirst?[200,409]:[201,409]);
    expect(b.json().error.details).toEqual({reason:undoFirst?"name_exists":"snapshot_changed"});
    expect((await row(id,v)).snapshot?.name).toBe(undoFirst?"Before restore":"Revised checkpoint");
    expect(await protectedState()).toEqual(before);
  }finally{release();await gated.close();}
});
test("AXB-0215 AC4: same-text replacement cannot revive old capture identity",async()=>{
  const {id,v,result,original}=await checkpoint();
  const url="/chapters/"+id+"/snapshots",payload={request_id:randomUUID(),content:"Competing head",base_version:result.version.id,base_revision:0};
  const captured=await f.app.inject({method:"POST",url,headers:alice,payload});expect(captured.statusCode,captured.body).toBe(201);
  expect(captured.json().capture.snapshot).toEqual(original.snapshot);
  const old=await remove(id,v),before=await protectedState();
  expect((await f.name(id,v,original.snapshot!.name)).statusCode).toBe(201);
  for(const req of [f.app.inject({method:"GET",url:url+"/"+payload.request_id,headers:alice}),f.app.inject({method:"POST",url,headers:alice,payload})]){
    const refused=await req;expect(refused.statusCode,refused.body).toBe(409);expect(refused.json()).toEqual({error:{code:"snapshot_conflict",message:"Snapshot name was removed",details:{reason:"snapshot_removed"}}});
  }
  expect((await action(id,v,old.undo)).statusCode).toBe(409);expect(await protectedState()).toEqual(before);
});
