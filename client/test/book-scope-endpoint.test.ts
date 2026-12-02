import {expect,test} from "vitest";
import {getBookScope} from "../src/api/endpoints";
import {mockApi} from "./helpers";
import {A,B,C,D,E,K,K2,reply,error} from "./chapterRangeFixtures";
const Z="bk_000000000004";
const path=(book=K)=>`/api/books/${encodeURIComponent(book)}/book-scope`;
const dto=(book:string,chapter_ids:string[])=>({scope:{books:[book]},chapter_ids});
test("bodyless header-bearing 200 GET, exact full, singleton and empty DTO",async()=>{
  const cases=[[K,[B,A,C,D]],[K2,[E]],[Z,[]]] as const;
  const api=mockApi(cases.map(([book,ids])=>({method:"GET",path:path(book),reply:reply(dto(book,[...ids]))})));
  for(const [book,ids] of cases)expect(await getBookScope(book)).toEqual(dto(book,[...ids]));
  expect(api.calls.map(x=>x.path)).toEqual(cases.map(([book])=>path(book)));
  for(const call of api.calls){expect(call.body).toBeUndefined();expect(call.headers.get("X-Axis-User")).toBe("usr_alice");expect(call.headers.has("Content-Type")).toBe(false);}
});
test("exact decoder, status, details and network without retry",async()=>{
  const good=dto(K,[B,A,C,D]);
  const bad=[dto(K,[B,A,A,C]),{...good,scope:{books:[K],chapters:{from:B,to:D}}},dto(K2,[B,A,C,D]),{...good,extra:true},{...good,chapter_ids:null},dto(K,[B,"bad"]),{...good,scope:{books:[K,K2]}}];
  const replies=[...bad.map(x=>reply(x)),reply(good,201),error(400,"validation_failed","Request validation failed",{errors:[{path:"",message:"must not contain query parameters"}]}),error(401,"auth_required","Missing or invalid X-Axis-User header"),error(404,"not_found","Book not found"),error(500,"internal","Internal error"),"network" as const];
  const api=mockApi([{method:"GET",path:path(),reply:(_call,n)=>replies[n]}]);
  for(let i=0;i<8;i++)await expect(getBookScope(K)).rejects.toMatchObject({status:i===7?201:200,code:"unreadable"});
  await expect(getBookScope(K)).rejects.toMatchObject({status:400,code:"validation_failed",details:{errors:[{path:"",message:"must not contain query parameters"}]}});
  for(const [status,code] of [[401,"auth_required"],[404,"not_found"],[500,"internal"]] as const)await expect(getBookScope(K)).rejects.toMatchObject({status,code,details:null});
  await expect(getBookScope(K)).rejects.toMatchObject({status:0,code:"network"});
  expect(api.calls).toHaveLength(replies.length);
  mockApi([{method:"GET",path:path("bad /"),reply:error(404,"not_found","Book not found")}]);
  await expect(getBookScope("bad /")).rejects.toMatchObject({status:404,code:"not_found"});
});
