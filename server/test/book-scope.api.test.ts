import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import type {FastifyInstance} from "fastify";
import {buildApp} from "../src/app.js";
import {makePool,resetDb} from "./helpers.js";
import {A,B,C,D,E,K,K2,Z,owner,foreign,path as rangePath,seedRange,protectedState} from "./chapter-range-fixtures.js";
const pool=makePool();let app:FastifyInstance;
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);app=buildApp({pool});});
afterEach(async()=>{await app.close();await resetDb(pool);});
afterAll(()=>pool.end());
const path=(book=K)=>`/books/${book}/book-scope`;
const failure=(code:string,message:string,details:unknown=null)=>({error:{code,message,details}});
test("exact DTO, no-store, empty query, errors and validation order",async()=>{
  const before=await protectedState(pool);
  for(const [book,ids,query] of [[K,[B,A,C,D],""],[K2,[E],""],[Z,[],""],[K,[B,A,C,D],"?"]] as const){
    const res=await app.inject({method:"GET",url:path(book)+query,headers:owner});
    expect(res.statusCode).toBe(200);expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({scope:{books:[book]},chapter_ids:ids});
  }
  const unauth=await app.inject({method:"GET",url:path("bad")+"?x=1"});
  expect(unauth.statusCode).toBe(401);expect(unauth.json()).toEqual(failure("auth_required","Missing or invalid X-Axis-User header"));
  for(const [url,headers] of [[path(),foreign],[path("bad")+"?x=1",owner],[path("bk_000000000099"),owner]] as const){
    const res=await app.inject({method:"GET",url,headers});expect(res.statusCode).toBe(404);expect(res.json()).toEqual(failure("not_found","Book not found"));
  }
  for(const query of ["?x=","?x=1&x=2","?=x","?%78"]){
    const res=await app.inject({method:"GET",url:path()+query,headers:owner});
    expect(res.statusCode).toBe(400);expect(res.json()).toEqual(failure("validation_failed","Request validation failed",{errors:[{path:"",message:"must not contain query parameters"}]}));
  }
  expect(await protectedState(pool)).toEqual(before);
});
test("bounded range and ordinary/revision selectors unchanged across whole Book GET",async()=>{
  const before=await protectedState(pool);
  const paths=[rangePath(),...["","?view=revision-episodes","?view=revision-episodes&view=revision-episodes"].map(q=>`/books/${K}/chapters${q}`)];
  const read=async()=>Promise.all(paths.map(async url=>{const res=await app.inject({method:"GET",url,headers:owner});return {status:res.statusCode,body:res.json(),cache:res.headers["cache-control"]};}));
  const prior=await read();
  expect(prior.map(x=>x.status)).toEqual([200,200,200,200]);
  expect(prior[0]?.body).toEqual({scope:{books:[K],chapters:{from:B,to:C}},chapter_ids:[B,A,C]});
  expect((await app.inject({method:"GET",url:path(),headers:owner})).statusCode).toBe(200);
  expect(await read()).toEqual(prior);expect(await protectedState(pool)).toEqual(before);
});
