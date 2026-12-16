import {randomUUID} from "node:crypto";
import {afterAll,afterEach,beforeEach,expect,test,vi} from "vitest";
import {resolveLiveSnapshotCut,type LiveSnapshotSelection} from "../src/named-cuts/resolve-cut.js";
import {makePool,resetDb} from "./helpers.js";
import {alice,fixture,labels,state} from "./namedCutsFixtures.js";
import {seedSeries} from "./seed.js";

const pool=makePool(),owner=alice["x-axis-user"];
let f:Awaited<ReturnType<typeof fixture>>;
beforeEach(async()=>{await resetDb(pool);f=await fixture(pool);});
afterEach(async()=>{await f.app.close();await resetDb(pool);});
afterAll(()=>pool.end());
async function liveCut(){
  const created=await f.create("Seed chapter.");
  const chapterId=created.chapter.id;
  const written=await f.write(chapterId,"Private exact saved words.");
  const versionId=written.version.id;
  const label=await f.name(chapterId,versionId,"Private label");
  expect(label.statusCode,label.body).toBe(201);
  const entry=(await f.history(chapterId)).json().versions.find((r:{id:string})=>r.id===versionId);
  return {created,cut:{seriesId:f.seriesId,chapterId,versionId,snapshotId:entry.snapshot_lifecycle.snapshot_id},
    token:entry.snapshot_lifecycle.state_token,lSeq:String(entry.l_seq)};
}
function change(cut:LiveSnapshotSelection,body:object){
  return f.app.inject({method:"POST",url:`/chapters/${cut.chapterId}/versions/${cut.versionId}/snapshot-label`,headers:alice,payload:body});
}
const resolve=(cut:LiveSnapshotSelection)=>resolveLiveSnapshotCut(pool,owner,cut);
function expected(cut:LiveSnapshotSelection,lSeq:string){
  return {kind:"snapshot",series_id:cut.seriesId,chapter_id:cut.chapterId,version_id:cut.versionId,
    snapshot_id:cut.snapshotId,l_seq:lSeq,pack_pins:{}};
}
test("reads exactly one immutable stored coordinate under owner; no current draft, name, write, or fallback",async()=>{
  const {cut,lSeq,created}=await liveCut();
  await f.write(cut.chapterId,"The newer active Book version.","send");
  const before=await state(pool), beforeLabels=await labels(pool);
  const resolved=await resolve(cut);
  expect(resolved).toEqual(expected(cut,lSeq));
  expect(Object.isFrozen(resolved!)).toBe(true);
  expect(Object.isFrozen(resolved!.pack_pins)).toBe(true);
  expect(JSON.stringify(resolved)).not.toMatch(/Private|Book/);
  expect(await resolve({...cut,versionId:created.version.id})).toBeNull();
  expect(await resolveLiveSnapshotCut(pool,"usr_bob",cut)).toBeNull();
  const otherOwned=await seedSeries(pool,owner);
  expect(await resolve({...cut,seriesId:otherOwned.seriesId})).toBeNull();
  expect(await resolve({...cut,snapshotId:randomUUID()})).toBeNull();
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);
  expect(await resolve(cut)).toEqual(resolved);
  expect(await state(pool)).toEqual(before);
  expect(await labels(pool)).toEqual(beforeLabels);
});
test("same committed selected snapshot resolves during repeatable read; removal, Undo and re-label preserve distinct identities",async()=>{
  const {cut,token,lSeq}=await liveCut();
  const conn=await pool.connect();
  let removedToken!:string;
  try{
    await conn.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(await resolveLiveSnapshotCut(conn,owner,cut)).toEqual(expected(cut,lSeq));
    const gone=await change(cut,{action:"remove",snapshot_id:cut.snapshotId,expected_token:token});
    expect(gone.statusCode,gone.body).toBe(200);
    removedToken=gone.json().snapshot_lifecycle.state_token;
    expect(await resolve(cut)).toBeNull();
    expect(await resolveLiveSnapshotCut(conn,owner,cut)).toEqual(expected(cut,lSeq));
    await conn.query("COMMIT");
  }finally{await conn.query("ROLLBACK");conn.release();}
  const back=await change(cut,{action:"undo",snapshot_id:cut.snapshotId,expected_token:removedToken,name:"Private label"});
  expect(back.statusCode,back.body).toBe(200);
  expect(await resolve(cut)).toEqual(expected(cut,lSeq));
  const gone=await change(cut,{action:"remove",snapshot_id:cut.snapshotId,expected_token:back.json().snapshot_lifecycle.state_token});
  expect(gone.statusCode,gone.body).toBe(200);
  const again=await f.name(cut.chapterId,cut.versionId,"Private label");
  expect(again.statusCode,again.body).toBe(201);
  const h=(await f.history(cut.chapterId)).json().versions.find((r:{id:string})=>r.id===cut.versionId);
  const fresh={...cut,snapshotId:h.snapshot_lifecycle.snapshot_id};
  expect(fresh.snapshotId).not.toBe(cut.snapshotId);
  expect(await resolve(cut)).toBeNull();
  expect(await resolve(fresh)).toEqual(expected(fresh,lSeq));
});
test("inconsistent stored coordinate, wrong Series and unsupported future pins fail closed",async()=>{
  const {cut,created,lSeq}=await liveCut();
  await pool.query("UPDATE named_cuts SET l_seq=$2 WHERE version_id=$1",[cut.versionId,created.version.l_seq]);
  expect(await resolve(cut)).toBeNull();
  await pool.query("UPDATE named_cuts SET l_seq=$2,pack_pins=$3::jsonb WHERE version_id=$1",[cut.versionId,lSeq,'{"unsupported":"future"}']);
  expect(await resolve(cut)).toBeNull();
  await pool.query("UPDATE named_cuts SET pack_pins='{}'::jsonb WHERE version_id=$1",[cut.versionId]);
  expect(await resolve(cut)).toEqual(expected(cut,lSeq));
});
test("actual PostgreSQL bigint ledger position remains exact above JavaScript's safe integer range",async()=>{
  const {cut}=await liveCut();
  const lSeq="9007199254740993",versionId="ver_0123456789ab";
  await pool.query("INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids) VALUES($1,$2,'corpus',$3,'chapter.version.append',ARRAY[$4]::text[])",[cut.seriesId,lSeq,owner,versionId]);
  await pool.query(`INSERT INTO chapter_versions(id,series_id,chapter_id,version_no,source,content,text_hash,hints_hash,parent_version,l_seq)
    SELECT $2,series_id,chapter_id,version_no+1,'draft_edit',content,text_hash,hints_hash,id,$3 FROM chapter_versions WHERE id=$1`,[cut.versionId,versionId,lSeq]);
  await pool.query("INSERT INTO named_cuts(chapter_id,version_id,series_id,l_seq,label) VALUES($1,$2,$3,$4,'Exact big cut')",[cut.chapterId,versionId,cut.seriesId,lSeq]);
  const m=(await pool.query<{snapshot_id:string}>("SELECT snapshot_id FROM snapshot_label_lifecycles WHERE version_id=$1",[versionId])).rows[0]!;
  const exact={...cut,versionId,snapshotId:m.snapshot_id};
  expect(await resolve(exact)).toEqual(expected(exact,lSeq));
});
test("malformed selectors do not query, failures propagate, and a caller cannot retarget during the read",async()=>{
  const {cut,lSeq}=await liveCut();
  let finish!: (result:{rows:{l_seq:string}[]})=>void;
  const fake=vi.fn().mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const read={query:fake} as unknown as Parameters<typeof resolveLiveSnapshotCut>[0];
  for(const bad of [{...cut,seriesId:cut.seriesId+"\n"},{...cut,chapterId:""},{...cut,snapshotId:"uuid-ish"},{...cut,versionId:null},{...cut,includeAll:true}])
    expect(await resolveLiveSnapshotCut(read,owner,bad as LiveSnapshotSelection)).toBeNull();
  expect(await resolveLiveSnapshotCut(read,owner+"\n",cut)).toBeNull();
  expect(fake).not.toHaveBeenCalled();
  const mutable={...cut};
  const result=resolveLiveSnapshotCut(read,owner,mutable);
  mutable.chapterId="ch_0123456789ab";
  finish({rows:[{l_seq:lSeq}]});
  expect(await result).toEqual(expected(cut,lSeq));
  expect(fake.mock.calls[0]?.[1]).toEqual([owner,cut.seriesId,cut.chapterId,cut.versionId,cut.snapshotId]);
  const broken=new Error("simulated database failure");
  fake.mockRejectedValueOnce(broken);
  await expect(resolveLiveSnapshotCut(read,owner,cut)).rejects.toBe(broken);
});
