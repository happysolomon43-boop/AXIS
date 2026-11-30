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
test.each(["restore","keep-mine"] as const)("AXB-0217 AC1/2: %s Remove returns post-transition state; replay and Undo",async kind=>{
  const {id,v,original}=await checkpoint(kind),before=await protectedState(),old=await remove(id,v);
  expect(old.removed.can_name_snapshot).toBe(true);expect(old.removed.snapshot).toBeNull();
  const replay=await action(id,v,old.body);expect(replay.statusCode).toBe(200);expect(replay.json()).toEqual(old.removed);
  const undone=await action(id,v,old.undo);expect(undone.statusCode).toBe(200);expect(undone.json().snapshot).toEqual(original.snapshot);expect(undone.json().can_name_snapshot).toBe(false);
  expect(undone.json().snapshot_lifecycle.snapshot_id).toBe(original.snapshot_lifecycle!.snapshot_id);
  const again=await action(id,v,old.undo);expect(again.statusCode).toBe(200);expect(again.json()).toEqual(undone.json());
  expect(await protectedState()).toEqual(before);
});
test("AXB-0217 AC3: release and negative checkpoints do not gain permission; Save unchanged",async()=>{
  const r=await checkpoint(),old=await remove(r.id,r.v);
  const values=[];
  for(const kind of ["unsupported","empty"] as const){const x=await seeded(kind);values.push((await remove(x.id,x.v)).removed.can_name_snapshot);}
  const id=(await f.create()).chapter.id,v=(await f.write(id,"The bell rang.")).version.id;
  expect((await f.name(id,v,"Save")).statusCode).toBe(201);values.push((await remove(id,v)).removed.can_name_snapshot);
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);
  const replay=await action(r.id,r.v,old.body);expect(replay.statusCode).toBe(200);values.unshift(replay.json().can_name_snapshot);expect(values).toEqual([false,false,false,true]);
  expect((await action(r.id,r.v,old.undo)).statusCode).toBe(200);
});
test("AXB-0217 AC4: failed post-transition eligibility read rolls removal back",async()=>{
  const {id,v,original}=await checkpoint();
  const body={action:"remove",snapshot_id:original.snapshot_lifecycle!.snapshot_id,expected_token:original.snapshot_lifecycle!.state_token};
  const before=await protectedState(),names=await labels(pool),life=await markers();
  let hit=false;const broken=proxyApp(async(sql,next)=>{if(!hit&&/AS eligible/i.test(sql)&&/LEFT JOIN named_cuts nc/i.test(sql)){hit=true;throw new Error("D28 post-transition read failure");}return next();});
  try{const failed=await action(id,v,body,broken);expect(hit).toBe(true);expect(failed.statusCode).toBe(500);expect(failed.json()).toEqual(internal);}finally{await broken.close();}
  expect(await labels(pool)).toEqual(names);expect(await markers()).toEqual(life);expect(await protectedState()).toEqual(before);expect(await row(id,v)).toEqual(original);
  expect((await remove(id,v)).removed.can_name_snapshot).toBe(true);
});
