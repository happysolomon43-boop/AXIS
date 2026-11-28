import {afterAll,afterEach,beforeEach,expect,test,vi} from "vitest";
import type {FastifyInstance} from "fastify";
import {buildApp} from "../src/app.js";
import * as repository from "../src/corpus/repo.js";
import {makePool,resetDb} from "./helpers.js";
import {seedSeries} from "./seed.js";
import {foreign,owner,seedRevision,uuid} from "./revisionFixtures.js";

const pool=makePool();
let app:FastifyInstance;
beforeEach(async()=>{await resetDb(pool);app=buildApp({pool});});
afterEach(async()=>{vi.restoreAllMocks();await app.close();await resetDb(pool);});
afterAll(()=>pool.end());

test("AC1: selected list is exact, current-only and ordered",async()=>{
  const f=await seedRevision(pool,app);
  const legacy=await f.list("");
  const result=await f.list();
  expect(result.statusCode,result.body).toBe(200);
  expect(result.headers["cache-control"]).toBe("no-store");
  const rows=legacy.json().chapters;
  expect(result.json()).toEqual({chapters:rows.map((row:any)=>({...row,revision_token:row.id===f.c.chapter.id?f.guards.expected_revision_token:null}))});
  expect(result.json().chapters[0].sync).toEqual({state:"being_revised",same:true});
  expect(result.json().chapters[0].revision_token).toMatch(uuid);
  expect((await f.list("?%76iew=revision%2Depisodes")).json()).toEqual(result.json());
  const activation=await app.inject({method:"POST",url:f.path+"/activate",headers:owner,payload:{version_id:f.latest}});
  expect(activation.statusCode).toBe(200);
  const stale=await f.list();
  expect(stale.json().chapters[0]).toMatchObject({revision_token:null,active_version_id:f.latest,sync:{state:"in_book",same:true}});
  expect((await pool.query("SELECT revision_token FROM chapter_pullbacks WHERE chapter_id=$1",[f.c.chapter.id])).rows).toEqual([{revision_token:f.guards.expected_revision_token}]);
});
test("AC2: fallback selectors, owner-only and empty list",async()=>{
  const f=await seedRevision(pool,app);
  const legacy=await f.list("");
  for(const query of ["?view=","?view=other","?view=revision-episodes&view=revision-episodes","?view=revision-episodes&view="]){
    expect((await f.list(query)).json()).toEqual(legacy.json());
  }
  expect(legacy.json().chapters.every((row:any)=>!("revision_token" in row))).toBe(true);
  const url="/books/"+f.bookId+"/chapters?view=revision-episodes";
  const denial=await app.inject({method:"GET",url,headers:foreign});
  expect(denial.statusCode).toBe(404);
  expect(denial.json()).toEqual({error:{code:"not_found",message:"Book not found",details:null}});
  expect((await app.inject({method:"GET",url})).statusCode).toBe(401);
  const empty=await seedSeries(pool,"usr_aa");
  const res=await app.inject({method:"GET",url:"/books/"+empty.bookId+"/chapters?view=revision-episodes",headers:owner});
  expect(res.statusCode).toBe(200);expect(res.headers["cache-control"]).toBe("no-store");expect(res.json()).toEqual({chapters:[]});
});
test("AC3: concurrent selected read admits a coherent snapshot, inconsistent projection fails closed",async()=>{
  const f=await seedRevision(pool,app);
  const [read,write]=await Promise.all([f.list(),f.end()]);
  expect(write.statusCode).toBe(200);
  expect(read.statusCode).toBe(200);
  const c=read.json().chapters[0];
  expect(c.active_version_id).toBe(f.c.version.id);
  expect([{sync:{state:"being_revised",same:true},revision_token:f.guards.expected_revision_token},{sync:{state:"in_book",same:true},revision_token:null}]).toContainEqual({sync:c.sync,revision_token:c.revision_token});
  const stub=vi.spyOn(repository,"listBookChapters").mockResolvedValueOnce([{...c,sync:{state:"being_revised",same:true},revision_token:null}]);
  try{
    const invalid=await f.list();
    expect(invalid.statusCode).toBe(500);
    expect(invalid.json()).toEqual({error:{code:"internal",message:"Internal error",details:null}});
  }finally{stub.mockRestore();}
});
