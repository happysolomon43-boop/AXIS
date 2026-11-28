import {afterAll,expect,test,vi} from "vitest";
import {buildApp} from "../src/app.js";
import * as syncReader from "../src/sync/read.js";
import {makePool,resetDb} from "./helpers.js";
import {seedRevision,snapshot} from "./revisionFixtures.js";
const pool=makePool();
afterAll(()=>pool.end());
test("BC8: failure after actual guarded deletion rolls back complete state",async()=>{
  await resetDb(pool);
  const app=buildApp({pool});
  let pending=0;
  try{
    const f=await seedRevision(pool,app,true);
    const before=await snapshot(pool);
    const end=async()=>{pending++;try{return await f.end();}finally{pending--;}};
    let observedDelete=false;
    const stub=vi.spyOn(syncReader,"readChapterSync").mockImplementationOnce(async(client,chapterId)=>{
      const rows=await client.query("SELECT * FROM chapter_pullbacks WHERE chapter_id=$1",[chapterId]);
      observedDelete=rows.rowCount===0;
      throw new Error("isolated post-delete projection failure");
    });
    try{
      const failed=await end();
      expect(failed.statusCode,failed.body).toBe(500);
      expect(failed.json()).toEqual({error:{code:"internal",message:"Internal error",details:null}});
      expect(stub).toHaveBeenCalledTimes(1);
      expect(observedDelete).toBe(true);
      expect(await snapshot(pool)).toEqual(before);
    }finally{stub.mockRestore();}
    const retry=await end();
    expect(retry.statusCode,retry.body).toBe(200);
    expect(retry.json()).toEqual({chapter:f.c.chapter,active_version_id:f.c.version.id,sync:{state:"edited",same:false}});
    expect(await snapshot(pool)).toEqual({...before,chapter_pullbacks:before.chapter_pullbacks.filter((r:any)=>r.chapter_id!==f.c.chapter.id)});
    const selected=await f.list();
    expect(selected.statusCode).toBe(200);
    expect(selected.json().chapters.find((r:any)=>r.id===f.c.chapter.id)).toMatchObject({revision_token:null,sync:{state:"edited",same:false}});
  }finally{
    vi.restoreAllMocks();
    await app.close();
    await resetDb(pool);
    expect(pending).toBe(0);
    expect(pool.waitingCount).toBe(0);
    expect(pool.idleCount).toBe(pool.totalCount);
  }
});
