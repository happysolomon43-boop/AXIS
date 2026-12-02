import {expect,test} from "vitest";
import {getChapterRange} from "../src/api/endpoints";
import {mockApi} from "./helpers";
import {A,B,C,K,K2,dto,rangePath,reply,error} from "./chapterRangeFixtures";
test("one encoded GET with exact DTO in normal, reverse and singleton order",async()=>{
  const cases=[{start:B,end:C,body:dto(B,C,[B,A,C])},{start:C,end:B,body:dto(B,C,[B,A,C])},{start:A,end:A,body:dto(A,A,[A])}];
  const api=mockApi(cases.map(c=>({method:"GET",path:rangePath(c.start,c.end),reply:reply(c.body)})));
  for(const c of cases) expect(await getChapterRange(K,c.start,c.end)).toEqual(c.body);
  expect(api.calls.map(x=>x.path)).toEqual(cases.map(c=>rangePath(c.start,c.end)));
  for(const call of api.calls){expect(call.body).toBeUndefined();expect(call.headers.get("X-Axis-User")).toBe("usr_alice");expect(call.headers.has("Content-Type")).toBe(false);}
});
test("strict exact-object and identity decoder, status and failures",async()=>{
  const good=dto(B,C,[B,A,C]);
  const bad=[dto(B,C,[B,A,A,C]),{...good,extra:true},dto(B,C,[B,A,C],K2),dto(A,C,[B,A,C]),dto(B,C,[]),dto(B,C,[B,"bad",C]),{...good,scope:{...good.scope,extra:true}}];
  const replies=[...bad.map(x=>reply(x)),reply(good,201),error(401,"auth_required","Missing or invalid X-Axis-User header"),error(404,"not_found","Chapter not found"),error(500,"internal","Internal error"),"network" as const];
  const api=mockApi([{method:"GET",path:rangePath(),reply:(_call,n)=>replies[n]}]);
  for(let i=0;i<8;i++) await expect(getChapterRange(K,B,C)).rejects.toMatchObject({code:"unreadable",status:i===7?201:200});
  for(const [status,code] of [[401,"auth_required"],[404,"not_found"],[500,"internal"]] as const) await expect(getChapterRange(K,B,C)).rejects.toMatchObject({status,code,details:null});
  await expect(getChapterRange(K,B,C)).rejects.toMatchObject({status:0,code:"network"});
  expect(api.calls).toHaveLength(12);
  mockApi([{method:"GET",path:rangePath(A,A),reply:reply(dto(A,C,[A,C]))}]);
  await expect(getChapterRange(K,A,A)).rejects.toMatchObject({status:200,code:"unreadable"});
});
