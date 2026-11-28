import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import { buildApp } from "../src/app.js";
import { makePool, resetDb } from "./helpers.js";
import { foreign, owner, refusal, seedRevision, snapshot, T2, uuid } from "./revisionFixtures.js";
import type { FastifyInstance } from "fastify";

const pool=makePool();
let app:FastifyInstance;
beforeEach(async()=>{await resetDb(pool);app=buildApp({pool});});
afterEach(async()=>{await app.close();await resetDb(pool);});
afterAll(()=>pool.end());

test("AC1: guarded end and replay preserve all manuscript state",async()=>{
  for(const edited of [false,true]){
    await resetDb(pool);
    const f=await seedRevision(pool,app,edited);
    await pool.query("INSERT INTO chapter_pullbacks(chapter_id,book_version) VALUES($1,$2)",[f.y.chapter.id,f.y.version.id]);
    const before=await snapshot(pool);
    const result=await f.end();
    expect(result.statusCode,result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    const reply={chapter:f.c.chapter,active_version_id:f.c.version.id,sync:edited?{state:"edited",same:false}:{state:"in_book",same:true}};
    expect(result.json()).toEqual(reply);
    const after=await snapshot(pool);
    expect(after).toEqual({...before,chapter_pullbacks:before.chapter_pullbacks!.filter((r:any)=>r.chapter_id!==f.c.chapter.id)});
    expect((await f.end()).json()).toEqual(reply);
    expect(await snapshot(pool)).toEqual(after);
    if(!edited){
      expect((await f.pull()).statusCode).toBe(200);
      const token=(await pool.query("SELECT revision_token FROM chapter_pullbacks WHERE chapter_id=$1",[f.c.chapter.id])).rows[0].revision_token;
      expect(token).toMatch(uuid);expect(token).not.toBe(f.guards.expected_revision_token);
      const replacement=await snapshot(pool);
      expect((await f.end()).json()).toEqual(refusal("revision_changed"));
      expect(await snapshot(pool)).toEqual(replacement);
    }
  }
});
test("AC2: released, inactive, active changed, token changed, stale mark",async()=>{
  const f=await seedRevision(pool,app);
  const check=async(body:typeof f.guards,expected:unknown)=>{
    const before=await snapshot(pool);const r=await f.end(body);
    expect(r.statusCode).toBe(409);expect(r.json()).toEqual(expected);expect(await snapshot(pool)).toEqual(before);
  };
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);
  await check({...f.guards,expected_active_version_id:f.y.version.id},refusal("released_book"));
  await pool.query("UPDATE books SET status='drafting' WHERE id=$1",[f.bookId]);
  await check({...f.guards,expected_revision_token:T2},refusal("revision_changed"));
  await check({...f.guards,expected_active_version_id:f.y.version.id},refusal("active_changed"));
  const activate=async(version_id:string|null)=>app.inject({method:"POST",url:f.path+"/activate",headers:owner,payload:{version_id}});
  expect((await activate(null)).statusCode).toBe(200);
  await check(f.guards,{error:{code:"not_in_book",message:"Chapter has no Book version",details:null}});
  expect((await activate(f.latest)).statusCode).toBe(200);
  await check(f.guards,refusal("active_changed"));
  const before=await snapshot(pool);
  const clear=await f.end({...f.guards,expected_active_version_id:f.latest});
  expect(clear.statusCode).toBe(200);expect(clear.json()).toEqual({chapter:f.c.chapter,active_version_id:f.latest,sync:{state:"in_book",same:true}});
  expect(await snapshot(pool)).toEqual(before);
});
test("AC3: auth, validation, parser and owner boundaries precede mutation",async()=>{
  const f=await seedRevision(pool,app);
  const opts={method:"POST" as const,url:f.path+"/end-revision",headers:owner,payload:f.guards};
  const cases=[
    [{...opts,headers:{},payload:{extra:true}},401,"auth_required"],
    [{...opts,headers:foreign},404,"not_found"],
    [{...opts,url:"/chapters/"+"a".repeat(70)+"/end-revision"},404,"not_found"],
    [{...opts,url:"/chapters/"+"a".repeat(101)+"/end-revision"},404,"not_found"],
    [{...opts,payload:undefined},400,"validation_failed"],
    [{...opts,payload:{}},400,"validation_failed"],
    [{...opts,payload:{...f.guards,extra:true}},400,"validation_failed"],
    [{...opts,payload:{...f.guards,expected_revision_token:null}},400,"validation_failed"],
    [{...opts,payload:{...f.guards,expected_active_version_id:"invalid"}},400,"validation_failed"],
    [{...opts,payload:{...f.guards,expected_revision_token:"invalid"}},400,"validation_failed"],
    [{...opts,headers:{...owner,"content-type":"application/json"},payload:"{"},400,"validation_failed"],
    [{...opts,headers:{...owner,"content-type":"text/plain"},payload:"bad"},415,"unsupported_media_type"],
    [{...opts,payload:{...f.guards,expected_revision_token:"x".repeat(1048577)}},413,"payload_too_large"],
  ] as const;
  const before=await snapshot(pool);
  for(const [options,status,code] of cases){
    const r=await app.inject(options);expect(r.statusCode,r.body).toBe(status);expect(r.json().error.code).toBe(code);expect(await snapshot(pool)).toEqual(before);
  }
});
test("AC4: queued stale end cannot delete replacement or follow changed activation",async()=>{
  for(const kind of ["mark","active"] as const){
    await resetDb(pool);const f=await seedRevision(pool,app);
    const locker=await pool.connect();
    let pending:PromiseLike<any>|undefined;
    try{
      await locker.query("BEGIN");
      await locker.query("SELECT id FROM series WHERE id=$1 FOR NO KEY UPDATE",[f.seriesId]);
      const pid=(await locker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      pending=Promise.resolve(f.end());
      let blocked=false;
      const deadline=Date.now()+3000;
      while(Date.now()<deadline){
        const r=await locker.query("SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))",[pid]);
        if(r.rowCount){blocked=true;break;}
      }
      expect(blocked).toBe(true);
      if(kind==="mark"){
        await locker.query("DELETE FROM chapter_pullbacks WHERE chapter_id=$1",[f.c.chapter.id]);
        await locker.query("INSERT INTO chapter_pullbacks(chapter_id,book_version) VALUES($1,$2)",[f.c.chapter.id,f.c.version.id]);
      }else{
        await locker.query("SELECT commit_inputs($1,'corpus','usr_aa','chapter.activate',$2::jsonb)",[f.seriesId,JSON.stringify([{kind:"chapter_active",chapter_id:f.c.chapter.id,version_id:f.latest}])]);
      }
      await locker.query("COMMIT");
      const r=await pending;
      expect(r.statusCode).toBe(409);expect(r.json()).toEqual(refusal(kind==="mark"?"revision_changed":"active_changed"));
      const mark=(await pool.query("SELECT revision_token FROM chapter_pullbacks WHERE chapter_id=$1",[f.c.chapter.id])).rows[0];
      if(kind==="mark")expect(mark.revision_token).not.toBe(f.guards.expected_revision_token);
      else expect(mark.revision_token).toBe(f.guards.expected_revision_token);
    }finally{await locker.query("ROLLBACK");locker.release();await pending;}
  }
  await resetDb(pool);const f=await seedRevision(pool,app);
  const results=await Promise.all([f.end(),f.end()]);
  expect(results.map(r=>r.statusCode)).toEqual([200,200]);expect(results[0]!.json()).toEqual(results[1]!.json());
  expect((await pool.query("SELECT * FROM chapter_pullbacks WHERE chapter_id=$1",[f.c.chapter.id])).rows).toEqual([]);
});
