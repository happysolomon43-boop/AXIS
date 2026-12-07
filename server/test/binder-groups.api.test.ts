import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import type {FastifyInstance} from "fastify";
import {buildApp} from "../src/app.js";
import {makePool,resetDb} from "./helpers.js";
import {A,B,C,D,E,K,K2,F,Z,S,owner,foreign,path as rangePath,seedRange,protectedState} from "./chapter-range-fixtures.js";
import type {PartCatalogue,PartChange} from "../src/corpus/binder-groups.js";
const pool=makePool();let app:FastifyInstance;
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);app=buildApp({pool});});
afterEach(async()=>{await app.close();await resetDb(pool);});
afterAll(()=>pool.end());
const path=(book=K)=>"/books/"+book+"/binder-groups";
const error=(code:string,message:string,details:unknown=null)=>({error:{code,message,details}});
const invalid=(path:string,message:string)=>error("validation_failed","Request validation failed",{errors:[{path,message}]});
const conflict=(reason:string)=>error("binder_group_conflict","Part change could not be applied",{reason});
const get=async(book=K)=>{
  const result=await app.inject({method:"GET",url:path(book),headers:owner});
  expect(result.statusCode).toBe(200);expect(result.headers["cache-control"]).toBe("no-store");
  return result.json<PartCatalogue>();
};
const create=(base_token:string,first_chapter_id=B,last_chapter_id=A,name="Part One"):PartChange=>({base_token,action:"create",name,first_chapter_id,last_chapter_id});
const put=(payload:PartChange,book=K)=>app.inject({method:"PUT",url:path(book),headers:owner,payload});
const assertResponse=(res:{statusCode:number;headers:Record<string,unknown>;json:()=>unknown},status:number,body:unknown)=>{
  expect(res.statusCode).toBe(status);expect(res.headers["cache-control"]).toBe("no-store");expect(res.json()).toEqual(body);
};

test("AC1 exact GET and PUT DTO, normalization, refusal order, headers, and all four actions",async()=>{
  const base=await get();
  expect(base).toEqual({book_id:K,chapter_ids:[B,A,C,D],token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[]});
  expect(await get(K2)).toEqual({book_id:K2,chapter_ids:[E],token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[]});
  expect(await get(Z)).toEqual({book_id:Z,chapter_ids:[],token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[]});
  assertResponse(await app.inject({method:"GET",url:path()+"?",headers:owner}),200,base);
  const one=await put(create(base.token,B,A,"  Part One  "));
  const result=one.json<PartCatalogue>(), p=result.parts[0]!;
  assertResponse(one,200,{book_id:K,chapter_ids:[B,A,C,D],token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[{id:expect.stringMatching(/^part_[0-9a-f]{12}$/),name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false}]});
  expect(result.token).not.toBe(base.token);
  const before=await protectedState(pool);
  for(const [change,status,body] of [
    [create(base.token,E,E),409,conflict("catalogue_changed")],
    [create(result.token,A,B),409,conflict("invalid_bounds")],
    [create(result.token,A,C),409,conflict("overlap")],
    [create(result.token,E,E),404,error("not_found","Chapter not found")],
    [{base_token:result.token,action:"ungroup",part_id:"part_000000000099"},404,error("not_found","Part not found")],
  ] as const) assertResponse(await put(change),status,body);
  expect(await get()).toEqual(result);expect(await protectedState(pool)).toEqual(before);
  const renamed=await put({base_token:result.token,action:"rename",part_id:p.id,name:" Opening "});
  const second=renamed.json<PartCatalogue>();
  assertResponse(renamed,200,{...result,token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[{...p,name:"Opening"}]});
  expect(second.token).not.toBe(result.token);
  const collapsed=await put({base_token:second.token,action:"set_collapsed",part_id:p.id,collapsed:true});
  const third=collapsed.json<PartCatalogue>();
  assertResponse(collapsed,200,{...second,token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[{...p,name:"Opening",collapsed:true}]});
  expect(third.token).not.toBe(second.token);
  const removed=await put({base_token:third.token,action:"ungroup",part_id:p.id});
  assertResponse(removed,200,{...third,token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[]});
  expect(removed.json<PartCatalogue>().token).not.toBe(third.token);
  expect(removed.json<PartCatalogue>().token).not.toBe(base.token);
  const after=await protectedState(pool);
  const books=before.books as {row:Record<string,unknown>}[];
  after.books=(after.books as {row:Record<string,unknown>}[]).map(({row})=>({row:row.id===K?{...row,parts_revision:books.find(b=>b.row.id===K)!.row.parts_revision}:row}));
  expect(after).toEqual(before);
});

test("AC1 authentication before parsing; canonical path, query, exact union and body limits",async()=>{
  const base=await get(), change=create(base.token), before=await protectedState(pool);
  assertResponse(await app.inject({method:"PUT",url:path("bad"),headers:{"content-type":"application/json"},payload:"{"}),401,error("auth_required","Missing or invalid X-Axis-User header"));
  for(const method of ["GET","PUT"] as const){
    for(const [book,headers] of [[K,foreign],[F,owner],["bad",owner],["bk_000000000099",owner]] as const)
      assertResponse(await app.inject({method,url:path(book),headers,...(method==="PUT"?{payload:change}:{})}),404,error("not_found","Book not found"));
    assertResponse(await app.inject({method,url:path("x".repeat(101)),headers:owner,...(method==="PUT"?{payload:change}:{})}),404,error("not_found","Route not found"));
    for(const query of ["?x=","?x=1&x=2","?=x","?%78"])
      assertResponse(await app.inject({method,url:path()+query,headers:owner,...(method==="PUT"?{payload:change}:{})}),400,invalid("","must not contain query parameters"));
  }
  const badName="must be 1 to 200 characters on one line and must not contain NUL or unpaired surrogates";
  for(const [payload,field,message] of [
    [null,"","must be an exact Part change object"],
    [[],"","must be an exact Part change object"],
    [{},"/action","must be create, rename, set_collapsed or ungroup"],
    [{...change,extra:true},"","must be an exact Part change object"],
    [{...change,base_token:"bad",name:""},"/base_token","must be a Part catalogue token"],
    [{...change,name:"a\nb"},"/name",badName],
    [{...change,first_chapter_id:B+"\n"},"/first_chapter_id","must be a chapter ID"],
    [{...change,last_chapter_id:"bad"},"/last_chapter_id","must be a chapter ID"],
    [{base_token:base.token,action:"rename",part_id:"bad",name:""},"/part_id","must be a Part ID"],
    [{base_token:base.token,action:"set_collapsed",part_id:"part_000000000001",collapsed:1},"/collapsed","must be a boolean"],
  ] as const) assertResponse(await app.inject({method:"PUT",url:path(),headers:{...owner,"content-type":"application/json"},payload:JSON.stringify(payload)}),400,invalid(field,message));
  assertResponse(await app.inject({method:"PUT",url:path(),headers:{...owner,"content-type":"application/json"},payload:"{"}),400,error("validation_failed","Request could not be parsed"));
  assertResponse(await app.inject({method:"PUT",url:path(),headers:{...owner,"content-type":"text/plain"},payload:"x"}),415,error("unsupported_media_type","Content-Type must be application/json"));
  assertResponse(await app.inject({method:"PUT",url:path(),headers:{...owner,"content-type":"application/json"},payload:JSON.stringify({...change,name:"x".repeat(1048576)})}),413,error("payload_too_large","Request body too large"));
  expect(await get()).toEqual(base);expect(await protectedState(pool)).toEqual(before);
});

test("AC2 inherited range, whole Book, list selectors and SeriesTree are unchanged across grouping mutation",async()=>{
  const paths=[rangePath(),"/books/"+K+"/book-scope","/books/"+Z+"/book-scope","/series/"+S,...["","?view=revision-episodes","?view=revision-episodes&view=revision-episodes"].map(q=>"/books/"+K+"/chapters"+q)];
  const read=async()=>Promise.all(paths.map(async url=>{const res=await app.inject({method:"GET",url,headers:owner});return {status:res.statusCode,body:res.json(),cache:res.headers["cache-control"]};}));
  const before=await read();
  expect(before.every(res=>res.status===200)).toBe(true);
  expect(before[0]?.body).toEqual({scope:{books:[K],chapters:{from:B,to:C}},chapter_ids:[B,A,C]});
  const base=await get();expect((await put(create(base.token))).statusCode).toBe(200);
  expect(await read()).toEqual(before);
  expect(JSON.stringify(before)).not.toContain("parts_revision");
});
