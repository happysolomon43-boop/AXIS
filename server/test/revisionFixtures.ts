import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { expect } from "vitest";
import { createChapterWithFirstVersion } from "../src/corpus/repo.js";
import { seedSeries } from "./seed.js";

export const owner = {"x-axis-user":"usr_aa"};
export const foreign = {"x-axis-user":"usr_bb"};
export const T2 = "00000000-0000-4000-8000-000000000002";
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function seedRevision(pool:Pool, app:FastifyInstance, edited=false) {
  const {seriesId,bookId}=await seedSeries(pool,"usr_aa");
  await seedSeries(pool,"usr_bb");
  const c=await createChapterWithFirstVersion(pool,"usr_aa",{id:bookId,series_id:seriesId},"River.","draft_edit");
  const y=await createChapterWithFirstVersion(pool,"usr_aa",{id:bookId,series_id:seriesId},"Brook.","draft_edit");
  for(const {chapter,version} of [c,y]){
    const activated=await app.inject({method:"POST",url:"/chapters/"+chapter.id+"/activate",headers:owner,payload:{version_id:version.id}});
    expect(activated.statusCode,activated.body).toBe(200);
  }
  const path="/chapters/"+c.chapter.id;
  const pull=()=>app.inject({method:"POST",url:path+"/pull-back",headers:owner,payload:{expected_active_version_id:c.version.id}});
  expect((await pull()).statusCode).toBe(200);
  const {rows:[mark]}=await pool.query("SELECT * FROM chapter_pullbacks WHERE chapter_id=$1",[c.chapter.id]);
  const {rows:[latest]}=await pool.query("SELECT id FROM chapter_versions WHERE chapter_id=$1 ORDER BY version_no DESC LIMIT 1",[c.chapter.id]);
  if(edited){
    const O=(await pool.query("SELECT block_uid FROM blocks WHERE version_id=$1 AND kind='paragraph'",[latest.id])).rows[0].block_uid;
    const P="dp_00000000-0000-4000-8000-000000000001";
    const heading={kind:"heading",text:"North",paragraph_id:null};
    const split=await app.inject({method:"PUT",url:path+"/draft",headers:owner,payload:{
      base_version:latest.id,base_revision:0,content:"# North\n\nRiv\n\ner.",
      editor_document:[heading,{kind:"paragraph",text:"Riv",paragraph_id:O},{kind:"paragraph",text:"er.",paragraph_id:P}],
      paragraph_lineage:[{kind:"split",old_id:O,new_id:P}],
    }});
    expect(split.statusCode,split.body).toBe(200);
    const join=await app.inject({method:"PUT",url:path+"/draft",headers:owner,payload:{
      base_version:latest.id,base_revision:1,content:"# North\n\nRiver.",
      editor_document:[heading,{kind:"paragraph",text:"River.",paragraph_id:O}],
      paragraph_lineage:[{kind:"merge",old_id:P,new_id:O}],
    }});
    expect(join.statusCode,join.body).toBe(200);
    expect(join.json().revision).toBe(2);
  }
  const guards={expected_active_version_id:c.version.id,expected_revision_token:mark.revision_token as string};
  const end=(body=guards)=>app.inject({method:"POST",url:path+"/end-revision",headers:owner,payload:body});
  const list=(query="?view=revision-episodes")=>app.inject({method:"GET",url:"/books/"+bookId+"/chapters"+query,headers:owner});
  return {seriesId,bookId,c,y,path,pull,guards,end,list,latest:latest.id as string};
}
export async function snapshot(pool:Pool) {
  const tables=["chapter_pullbacks","chapter_drafts","chapter_versions","chapter_active","ledger","blocks","scenes","named_cuts","chapter_write_receipts"];
  return Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await pool.query("SELECT row_to_json(t) AS row FROM "+table+" t ORDER BY row_to_json(t)::text")).rows.map(r=>r.row)])));
}
export function refusal(reason:string){
  return {error:{code:"end_revision_conflict",message:"Revision could not be ended",details:{reason}}};
}
