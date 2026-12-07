import {expect,test,vi} from "vitest";
import {getPartCatalogue,changePartCatalogue} from "../src/api/endpoints";
import {validPartCatalogue} from "../src/api/validation";
import {ConfigError} from "../src/identity";
import type {PartCatalogue,PartChange,PartRow} from "../src/api/types";
import {mockApi} from "./helpers";
import {A,B,C,D,E,K,K2,reply,error} from "./chapterRangeFixtures";
const Z="bk_000000000004";
const path=(book=K)=>"/api/books/"+encodeURIComponent(book)+"/binder-groups";
const p1:PartRow={id:"part_000000000001",name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false};
const p2:PartRow={id:"part_000000000002",name:"Part Two",first_chapter_id:C,last_chapter_id:D,collapsed:true};
const token="a".repeat(64);
const dto=(book_id:string,chapter_ids:string[],parts:PartRow[]=[]):PartCatalogue=>({book_id,chapter_ids,token,parts});
const good=dto(K,[B,A,C,D],[p1,p2]);
const create:PartChange={base_token:token,action:"create",name:"Part One",first_chapter_id:B,last_chapter_id:A};
test("AC1 GET bodyless and four exact PUT unions, single dispatch and headers",async()=>{
  const cases=[good,dto(K2,[E],[{...p1,first_chapter_id:E,last_chapter_id:E}]),dto(Z,[])];
  const changes:PartChange[]=[create,{base_token:token,action:"rename",part_id:p1.id,name:"Opening"},{base_token:token,action:"set_collapsed",part_id:p1.id,collapsed:true},{base_token:token,action:"ungroup",part_id:p1.id}];
  const api=mockApi([...cases.map(c=>({method:"GET",path:path(c.book_id),reply:reply(c)})),{method:"PUT",path:path(),reply:reply(good)}]);
  for(const c of cases)expect(await getPartCatalogue(c.book_id)).toEqual(c);
  for(const change of changes)expect(await changePartCatalogue(K,change)).toEqual(good);
  expect(api.calls.map(c=>[c.method,c.path,c.body])).toEqual([...cases.map(c=>["GET",path(c.book_id),undefined]),...changes.map(c=>["PUT",path(),c])]);
  for(const call of api.calls){
    expect(call.headers.get("X-Axis-User")).toBe("usr_alice");
    expect(call.headers.get("Content-Type")).toBe(call.method==="PUT"?"application/json":null);
  }
});
test("AC2 rejects malformed, foreign and unordered success without repair, preserving all exact HTTP and network errors",async()=>{
  const malformed:unknown[]=[
    {...good,extra:true},{book_id:K,chapter_ids:[B,A],token}, {...good,book_id:K2}, {...good,chapter_ids:[B,B,A,C,D]},
    {...good,chapter_ids:[B,"bad",C,D]},{...good,token:"A".repeat(64)},{...good,token:token+"\n"},
    {...good,parts:[p2,p1]},{...good,parts:[p1,{...p2,id:p1.id}]},{...good,parts:[p1,{...p2,first_chapter_id:A}]},
    {...good,parts:[{...p1,first_chapter_id:A,last_chapter_id:B}]},{...good,parts:[{...p1,last_chapter_id:E}]},
    {...good,parts:[{...p1,name:" untrimmed"}]},{...good,parts:[{...p1,name:"a\nb"}]},{...good,parts:[{...p1,name:"\ud800"}]},
    {...good,parts:[{...p1,name:"x".repeat(201)}]},{...good,parts:[{...p1,id:p1.id+"\n"}]},
    {...good,parts:[{...p1,collapsed:0}]},{...good,parts:[{...p1,extra:true}]},{...good,parts:null}
  ];
  for(const value of malformed) expect(validPartCatalogue(value,K)).toBe(false);
  expect(validPartCatalogue({...good,parts:[{...p1,name:"😀".repeat(200)},p2]},K)).toBe(true);
  const failures=[
    [400,"validation_failed","Request validation failed",{errors:[{path:"/name",message:"bad"}]}],
    [401,"auth_required","Missing or invalid X-Axis-User header",null],
    [404,"not_found","Part not found",null],
    [409,"binder_group_conflict","Part change could not be applied",{reason:"catalogue_changed"}],
    [413,"payload_too_large","Request body too large",null],
    [415,"unsupported_media_type","Content-Type must be application/json",null],
    [500,"internal","Internal error",null],
  ] as const;
  const replies=[...malformed.map(x=>reply(x)),reply(good,201),...failures.map(([s,c,m,d])=>error(s,c,m,d)),"network" as const];
  const api=mockApi([{method:"GET",path:path(),reply:(_c,n)=>replies[n]!},{method:"PUT",path:path(),reply:(_c,n)=>replies[n]!}]);
  for(const invoke of [()=>getPartCatalogue(K),()=>changePartCatalogue(K,create)]){
    for(const _ of malformed)await expect(invoke()).rejects.toMatchObject({status:200,code:"unreadable"});
    await expect(invoke()).rejects.toMatchObject({status:201,code:"unreadable"});
    for(const [status,code,message,details] of failures)await expect(invoke()).rejects.toMatchObject({status,code,message,details});
    await expect(invoke()).rejects.toMatchObject({status:0,code:"network"});
  }
  expect(api.calls).toHaveLength(replies.length*2);
});
test("Book ID is encoded once and invalid configuration prevents either dispatch",async()=>{
  const api=mockApi([{method:"GET",path:path("bad /%"),reply:error(404,"not_found","Book not found")},{method:"PUT",path:path("bad /%"),reply:error(404,"not_found","Book not found")}]);
  await expect(getPartCatalogue("bad /%")).rejects.toMatchObject({status:404,code:"not_found"});
  await expect(changePartCatalogue("bad /%",create)).rejects.toMatchObject({status:404,code:"not_found"});
  expect(api.calls).toHaveLength(2);
  vi.stubEnv("VITE_AXIS_USER","");
  try{
    await expect(getPartCatalogue(K)).rejects.toBeInstanceOf(ConfigError);
    await expect(changePartCatalogue(K,create)).rejects.toBeInstanceOf(ConfigError);
    expect(api.calls).toHaveLength(2);
  }finally{vi.unstubAllEnvs();}
});
