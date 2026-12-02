import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.js";
import type { ChapterDetail } from "../src/corpus/repo.js";
import * as syncReader from "../src/sync/read.js";
import { makePool, resetDb } from "./helpers.js";
import { owner, foreign, snapshot } from "./revisionFixtures.js";
import { seedSeries } from "./seed.js";

const pool = makePool();
const series = "ser_000000000001", book = "bk_000000000001";
const chapter = "ch_00000000000a", V = "ver_00000000000a";
const path = "/chapters/" + chapter;
let app: FastifyInstance;
beforeEach(async () => {
  await resetDb(pool);
  app = buildApp({ pool });
  // D18 Ashfall A/V fixture, with the D25 exact admitted head.
  await pool.query("INSERT INTO series(id,owner_id,title) VALUES ($1,'usr_aa','Ashfall')", [series]);
  await pool.query("INSERT INTO books(id,series_id,title,ordinal,author_id) VALUES ($1,$2,'Ashfall',1,'usr_aa')", [book, series]);
  await seedSeries(pool, "usr_bb");
  await pool.query("INSERT INTO chapters(id,book_id,order_key) VALUES ($1,$2,'0000001000')", [chapter, book]);
  await pool.query("INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids) VALUES ($1,1,'corpus','usr_aa','chapter.send',ARRAY[$2::text])", [series,V]);
  const hints = JSON.stringify([{pov:"Mara",location:null,time:null,time_mode:"linear"}]);
  await pool.query("INSERT INTO chapter_versions(id,series_id,chapter_id,version_no,source,content,text_hash,hints_hash,parent_version,l_seq) VALUES ($1,$2,$3,1,'send','River.',encode(sha256(convert_to(axis_fold('River.'),'UTF8')),'hex'),axis_hints_hash($4::jsonb),NULL,1)", [V,series,chapter,hints]);
  await pool.query("SELECT axis_intake_store($1,$2::jsonb)",[V,hints]);
  await pool.query("INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l) VALUES ($1,$2,$3,1)",[series,chapter,V]);
  const uid = (await pool.query("SELECT block_uid FROM blocks WHERE version_id=$1",[V])).rows[0].block_uid;
  const initial = await app.inject({method:"PUT",url:path+"/draft",headers:owner,payload:{
    content:"River.",base_version:V,base_revision:0,editor_document:[{kind:"paragraph",text:"River.",paragraph_id:uid}],paragraph_lineage:[],
  }});
  expect(initial.statusCode,initial.body).toBe(200);
  expect(initial.json().revision).toBe(1);
});
afterEach(async () => { vi.restoreAllMocks(); await app.close(); await resetDb(pool); });
afterAll(async () => { await pool.end(); });

async function detail() {
  const reply=await app.inject({method:"GET",url:path,headers:owner});
  expect(reply.statusCode,reply.body).toBe(200);
  const body=reply.json<ChapterDetail>();
  expect(Object.keys(body).sort()).toEqual(["active_version_id","blocks","chapter","scenes","sync","version"]);
  expect(body.chapter).toEqual({id:chapter,book_id:book,order_key:"0000001000"});
  return body;
}
async function pull() {
  const reply=await app.inject({method:"POST",url:path+"/pull-back",headers:owner,payload:{expected_active_version_id:V}});
  expect(reply.statusCode,reply.body).toBe(200);
}
async function edit(base:string,revision:number) {
  const reply=await app.inject({method:"PUT",url:path+"/draft",headers:owner,payload:{content:"River changed.",base_version:base,base_revision:revision}});
  expect(reply.statusCode,reply.body).toBe(200);
}
test("AXB-0188 AC1: five legal sync pairs, exact projection and no read mutations", async()=>{
  const check=async(state:string,same:boolean)=>{
    const before=await snapshot(pool);
    const d=await detail();
    expect(d.sync).toEqual({state,same});
    expect(d.active_version_id).toBe(state==="draft_only"?null:V);
    expect(await snapshot(pool)).toEqual(before);
    return d;
  };
  await check("in_book",true);
  const headBefore=(await pool.query("SELECT content, editor_document, paragraph_lineage FROM chapter_drafts WHERE chapter_id=$1",[chapter])).rows[0];
  expect(headBefore.editor_document).not.toBeNull();
  await pull();
  const marked=await check("being_revised",true);
  expect(marked.version?.id).not.toBe(V);
  expect(marked.scenes[0]?.pov_hint).toBe("Mara");
  // Pull back carries an admitted structured head to its new immutable base.
  // Prove the exact pair and revision before testing the five sync states.
  const heads=(await pool.query("SELECT base_version, revision, content, editor_document, paragraph_lineage FROM chapter_drafts WHERE chapter_id=$1",[chapter])).rows;
  expect(heads).toEqual([{...headBefore,base_version:marked.version!.id,revision:1}]);
  const stale=await app.inject({method:"PUT",url:path+"/draft",headers:owner,payload:{
    content:"River changed.",base_version:marked.version!.id,base_revision:0,
  }});
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error).toEqual({code:"conflict",message:"Draft is out of date",details:{
    reason:"revision",current_version:marked.version!.id,current_revision:1,
  }});
  expect((await pool.query("SELECT base_version, revision, content, editor_document, paragraph_lineage FROM chapter_drafts WHERE chapter_id=$1",[chapter])).rows).toEqual(heads);
  await edit(marked.version!.id,1);
  await check("being_revised",false);
  const marks=(await pool.query("SELECT revision_token FROM chapter_pullbacks WHERE chapter_id=$1",[chapter])).rows;
  const end=await app.inject({method:"POST",url:path+"/end-revision",headers:owner,payload:{expected_active_version_id:V,expected_revision_token:marks[0].revision_token}});
  expect(end.statusCode,end.body).toBe(200);
  await check("edited",false);
  const deactivate=await app.inject({method:"POST",url:path+"/activate",headers:owner,payload:{version_id:null}});
  expect(deactivate.statusCode,deactivate.body).toBe(200);
  await check("draft_only",false);
});
test("AXB-0188 AC2: foreign and missing chapters remain indistinguishable",async()=>{
  for(const id of [chapter,"ch_000000000000"]){
    const r=await app.inject({method:"GET",url:"/chapters/"+id,headers:foreign});
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({error:{code:"not_found",message:"Chapter not found",details:null}});
  }
  const r=await app.inject({method:"GET",url:path});
  expect(r.statusCode).toBe(401);
  expect(r.json().error.code).toBe("auth_required");
});
test("AXB-0188 AC3: a committed competing Pull back does not split the detail snapshot",async()=>{
  const original=await detail();
  const real=syncReader.readChapterSync;
  const spy=vi.spyOn(syncReader,"readChapterSync").mockImplementationOnce(async(db,id)=>{
    // getChapterDetail has already read the version, active marker, blocks and scenes.
    // The genuine guarded POST takes a second pool connection and commits before the sync SELECT.
    expect(db).not.toBe(pool);
    await pull();
    return real(db,id);
  });
  expect(await detail()).toEqual(original);
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
  const after=await detail();
  expect(after.active_version_id).toBe(V);
  expect(after.version?.id).not.toBe(original.version?.id);
  expect(after.sync).toEqual({state:"being_revised",same:true});
});
test("AXB-0188 AC4: sync query failure aborts the complete read",async()=>{
  const before=await snapshot(pool);
  const spy=vi.spyOn(syncReader,"readChapterSync").mockRejectedValueOnce(new Error("isolated sync read failure"));
  const r=await app.inject({method:"GET",url:path,headers:owner});
  expect(r.statusCode).toBe(500);
  expect(r.json()).toEqual({error:{code:"internal",message:"Internal error",details:null}});
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
  expect(await snapshot(pool)).toEqual(before);
  expect((await detail()).sync).toEqual({state:"in_book",same:true});
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});
