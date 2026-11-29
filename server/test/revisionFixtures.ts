import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { expect } from "vitest";
import { seedSeries } from "./seed.js";

export const owner = {"x-axis-user":"usr_aa"};
export const foreign = {"x-axis-user":"usr_bb"};
export const T2 = "00000000-0000-4000-8000-000000000002";
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function seedRevision(pool:Pool, app:FastifyInstance, edited=false) {
  const seriesId="ser_000000000001",bookId="bk_000000000001";
  const c={chapter:{id:"ch_00000000000a",book_id:bookId,order_key:"0000001000"},version:{id:"ver_00000000000a"}};
  const y={chapter:{id:"ch_00000000000b",book_id:bookId,order_key:"0000002000"},version:{id:"ver_00000000000b"}};
  await pool.query("INSERT INTO series(id,owner_id,title) VALUES ($1,'usr_aa','Ashfall')",[seriesId]);
  await pool.query("INSERT INTO books(id,series_id,title,ordinal,author_id) VALUES ($1,$2,'Ashfall',1,'usr_aa')",[bookId,seriesId]);
  await seedSeries(pool,"usr_bb");
  for(const [index,f] of [c,y].entries()){
    const content=index===0?"River.":"Brook.", l=index+1;
    await pool.query("INSERT INTO chapters(id,book_id,order_key) VALUES ($1,$2,$3)",[f.chapter.id,bookId,f.chapter.order_key]);
    await pool.query("INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids) VALUES ($1,$2,'corpus','usr_aa','chapter.send',ARRAY[$3::text])",[seriesId,l,f.version.id]);
    await pool.query("INSERT INTO chapter_versions(id,series_id,chapter_id,version_no,source,content,text_hash,hints_hash,parent_version,l_seq) VALUES ($1,$2,$3,1,'send',$4,encode(sha256(convert_to(axis_fold($4),'UTF8')),'hex'),axis_hints_hash('[]'::jsonb),NULL,$5)",[f.version.id,seriesId,f.chapter.id,content,l]);
    await pool.query("SELECT axis_intake_store($1,'[]'::jsonb)",[f.version.id]);
    await pool.query("INSERT INTO chapter_active(series_id,chapter_id,version_id,since_l) VALUES ($1,$2,$3,$4)",[seriesId,f.chapter.id,f.version.id,l]);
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
