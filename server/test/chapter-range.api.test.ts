import {randomUUID} from "node:crypto";
import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import type {FastifyInstance} from "fastify";
import {buildApp} from "../src/app.js";
import {makePool,resetDb} from "./helpers.js";
import {A,B,C,D,E,G,K,K2,Z,owner,foreign,path,dto,seedRange,protectedState} from "./chapter-range-fixtures.js";
const pool=makePool();let app:FastifyInstance;
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);app=buildApp({pool});});
afterEach(async()=>{await app.close();await resetDb(pool);});
afterAll(()=>pool.end());
const failure=(code:string,message:string,details:unknown=null)=>({error:{code,message,details}});
test("exact normalized range, no-store, protected state and list selector regression",async()=>{
  const made=await app.inject({method:"POST",url:`/books/${K2}/chapters`,headers:owner,payload:{content:"Existing text."}});
  expect(made.statusCode).toBe(201);
  const {chapter,version}=made.json();
  const sent=await app.inject({method:"POST",url:`/chapters/${chapter.id}/send`,headers:owner,payload:{request_id:randomUUID(),parent_version:version.id,base_version:version.id,base_revision:0,content:"Existing text."}});
  expect(sent.statusCode).toBe(201);
  const before=await protectedState(pool);
  const listPaths=["","?view=revision-episodes","?view=revision-episodes&view=revision-episodes"].map(q=>`/books/${K}/chapters${q}`);
  const readList=async()=>Promise.all(listPaths.map(async url=>(await app.inject({method:"GET",url,headers:owner})).json()));
  const lists=await readList();
  for(const [start,end,expected] of [[B,C,dto(B,C,[B,A,C])],[C,B,dto(B,C,[B,A,C])],[A,A,dto(A,A,[A])],[A,D,dto(A,D,[A,C,D])]] as const){
    const res=await app.inject({method:"GET",url:path(K,start,end),headers:owner});
    expect(res.statusCode).toBe(200);expect(res.headers["cache-control"]).toBe("no-store");expect(res.json()).toEqual(expected);
  }
  const singleton=await app.inject({method:"GET",url:path(K2,chapter.id,chapter.id),headers:owner});
  expect(singleton.statusCode).toBe(200);expect(singleton.json()).toEqual(dto(chapter.id,chapter.id,[chapter.id],K2));
  expect(await readList()).toEqual(lists);expect(await protectedState(pool)).toEqual(before);
});
test("authentication, canonical Book, decoded exact query, and owner refusals",async()=>{
  const before=await protectedState(pool);
  const unauth=await app.inject({method:"GET",url:path()});
  expect(unauth.statusCode).toBe(401);expect(unauth.json()).toEqual(failure("auth_required","Missing or invalid X-Axis-User header"));
  for(const [url,headers,message] of [[path(),foreign,"Book not found"],[path("bad"),owner,"Book not found"],[path("bk_000000000099"),owner,"Book not found"],[path(Z),owner,"Chapter not found"],[path(K,A,E),owner,"Chapter not found"],[path(K,A,G),owner,"Chapter not found"],[path(K,A,"ch_000000000099"),owner,"Chapter not found"]] as const){
    const res=await app.inject({method:"GET",url,headers});expect(res.statusCode).toBe(404);expect(res.json()).toEqual(failure("not_found",message));
  }
  const endpoint=`/books/${K}/chapter-range?`;
  const shape=[{path:"",message:"must contain exactly one start_chapter_id and one end_chapter_id"}];
  const start={path:"/start_chapter_id",message:"must be a chapter ID"},end={path:"/end_chapter_id",message:"must be a chapter ID"};
  for(const [query,errors] of [[`start_chapter_id=${A}`,shape],[`start_chapter_id=${A}&start_chapter_id=${B}&end_chapter_id=${C}`,shape],[`start_chapter_id=${A}&end_chapter_id=${C}&extra=x`,shape],["start_chapter_id=x&end_chapter_id=y",[start,end]],[`start_chapter_id=x&end_chapter_id=${C}`,[start]]] as const){
    const res=await app.inject({method:"GET",url:endpoint+query,headers:owner});expect(res.statusCode).toBe(400);expect(res.json()).toEqual(failure("validation_failed","Request validation failed",{errors}));
  }
  expect(await protectedState(pool)).toEqual(before);
});
