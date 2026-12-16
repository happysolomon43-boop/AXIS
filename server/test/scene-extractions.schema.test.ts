import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import type {Pool,PoolClient} from "pg";
import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import {runMigrations} from "../src/db/migrate.js";
import {makePool,resetDb} from "./helpers.js";
import {seedSeries} from "./seed.js";
import {fixture,state} from "./namedCutsFixtures.js";
const pool=makePool();
const migration="0023_scene_extractions.sql";
const directory=fileURLToPath(new URL("../db/migrations/",import.meta.url));
const rollback=await readFile(new URL("../db/rollback/0023_scene_extractions.down.sql",import.meta.url),"utf8");
const inventory=async()=> (await pool.query<{filename:string}>("SELECT filename FROM schema_migrations ORDER BY filename")).rows.map(r=>r.filename);
const extractionCount=async()=>+(await pool.query("SELECT count(*) cnt FROM scene_extractions")).rows[0].cnt;
const h="ab".repeat(32),q="cd".repeat(32);
type Params={seriesId:string;lSeq:number;finger?:string;version?:string;context?:string;deps?:string;receipt?:string};
function insert(db:Pool|PoolClient,{seriesId,lSeq,finger=h,version="extract-v1",context=q,deps="[]",receipt="{}"}:Params) {
  return db.query(`INSERT INTO scene_extractions(series_id,l_seq,scene_fingerprint,extractor_version,context_hash,context_deps,receipt)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) RETURNING id,series_id,l_seq,scene_fingerprint,extractor_version,context_hash,context_deps,receipt`,
    [seriesId,lSeq,finger,version,context,deps,receipt]);
}
async function stamp(seriesId:string,lSeq:number,actor="usr_alice"){
  await pool.query("INSERT INTO ledger(series_id,l_seq,door,actor,op,target_ids) VALUES($1,$2,'reading',$3,'scene.fixture',ARRAY[$1]::text[])",[seriesId,lSeq,actor]);
}
beforeEach(async()=>{await resetDb(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());

test("additive empty table has no reader side effect; empty down and exact reapply preserve all prior writing state",async()=>{
  const f=await fixture(pool);
  try {
    const created=await f.create("Scene receipt input table should not change writing.");
    await f.write(created.chapter.id,"This saved text is unchanged.","send");
    const before=await state(pool), applied=await inventory();
    expect(applied).toHaveLength(24);
    expect(applied).toContain(migration);
    expect(await extractionCount()).toBe(0);
    expect((await pool.query("SELECT count(*) count FROM ledger WHERE door='reading'")).rows[0].count).toBe("0");
    expect((await f.app.inject({method:"GET",url:`/series/${f.seriesId}/scene-extractions`,headers:{"x-axis-user":"usr_alice"}})).statusCode).toBe(404);
    await pool.query(rollback);
    expect((await pool.query("SELECT to_regclass('scene_extractions') rel")).rows[0].rel).toBeNull();
    expect(await inventory()).toEqual(applied.filter(name=>name!==migration));
    expect(await state(pool)).toEqual(before);
    expect(await runMigrations(pool,directory)).toEqual([migration]);
    expect(await inventory()).toEqual(applied);
    expect(await extractionCount()).toBe(0);
    expect(await state(pool)).toEqual(before);
  }finally{await f.app.close();}
});
test("exact shape, private Series memo uniqueness, same-Series ledger integrity and immutable rows",async()=>{
 const a=await seedSeries(pool), b=await seedSeries(pool,"usr_bob");
 await stamp(a.seriesId,1);await stamp(b.seriesId,2,"usr_bob");
 const before=await state(pool);
 const owned=await insert(pool,{seriesId:a.seriesId,lSeq:1});
 expect(owned.rows[0]).toEqual({id:expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
   series_id:a.seriesId,l_seq:"1",scene_fingerprint:h,extractor_version:"extract-v1",context_hash:q,context_deps:[],receipt:{}});
 await expect(insert(pool,{seriesId:a.seriesId,lSeq:1,context:"ef".repeat(32)})).rejects.toMatchObject({code:"23505",constraint:"scene_extractions_memo_key"});
 await expect(insert(pool,{seriesId:b.seriesId,lSeq:2})).resolves.toHaveProperty("rowCount",1);
 await expect(insert(pool,{seriesId:a.seriesId,lSeq:1,version:"extract-v2"})).resolves.toHaveProperty("rowCount",1);
 await expect(insert(pool,{seriesId:a.seriesId,lSeq:2,version:"extract-v3"})).rejects.toMatchObject({code:"23503",constraint:"scene_extractions_series_ledger_fk"});
 for(const overlay of [{finger:h+"\n"},{context:q.toUpperCase()},{version:" "},{version:" leading"},{version:"line\nbreak"},{version:"字".repeat(67)},{deps:"{}"},{receipt:"[]"},{receipt:"null"},{lSeq:0}]){
   await expect(insert(pool,{seriesId:a.seriesId,lSeq:1,version:"not-stored",...overlay})).rejects.toMatchObject({code:"23514"});
 }
 await expect(pool.query("UPDATE scene_extractions SET receipt=receipt WHERE id=$1",[owned.rows[0].id])).rejects.toMatchObject({code:"AX001"});
 await expect(pool.query("DELETE FROM scene_extractions WHERE id=$1",[owned.rows[0].id])).rejects.toMatchObject({code:"AX001"});
 expect(await extractionCount()).toBe(3);
 expect(await state(pool)).toEqual(before);
});
test("down waits for a concurrent writer and refuses without dropping rows or the exact marker",async()=>{
 const seriesId=(await seedSeries(pool)).seriesId,applied=await inventory();
 await stamp(seriesId,1);
 const writer=await pool.connect(), down=await pool.connect();
 let pending:Promise<unknown>|undefined;
 try{
   await writer.query("BEGIN");
   await insert(writer,{seriesId,lSeq:1});
   const pid=(await down.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
   pending=down.query(rollback).then(()=>null,e=>e);
   let waiting=false;
   for(let count=0;count<80&&!waiting;count++){
     waiting=(await pool.query(`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='scene_extractions'::regclass
       AND mode='AccessExclusiveLock' AND NOT granted) AS waiting`,[pid])).rows[0].waiting;
     if(!waiting)await new Promise(r=>setTimeout(r,10));
   }
   expect(waiting).toBe(true);
   await writer.query("COMMIT");
   await expect(pending).resolves.toMatchObject({code:"P0001",message:"Cannot remove nonempty scene_extractions"});
   expect(await extractionCount()).toBe(1);
   expect(await inventory()).toEqual(applied);
 }finally{
   await writer.query("ROLLBACK");writer.release();
   if(pending)await pending;
   down.release();
 }
});
