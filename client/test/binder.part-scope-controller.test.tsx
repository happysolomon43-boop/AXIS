import {act,renderHook} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {useChapterRange} from "../src/binder/chapterRange";
import {resolvePartScope} from "../src/binder/partScope";
import {ApiError} from "../src/api/http";
import type {PartCatalogue} from "../src/api/types";
import * as endpoints from "../src/api/endpoints";
import {A,B,C,D,E,K,K2,S} from "./chapterRangeFixtures";
import {deferred} from "./helpers";

const P="part_000000000001", Q="part_000000000002", V=[A,B,C,D,E];
const cat=(start=B,end=D):PartCatalogue=>({book_id:K,token:"a".repeat(64),chapter_ids:[...V],
  parts:[{id:P,name:"Part One",first_chapter_id:start,last_chapter_id:end,collapsed:false}]});
const wanted={scope:{books:[K],chapters:{from:B,to:D}},chapter_ids:[B,C,D]};
const setup=()=>renderHook((p:{owner:string;series:string;visible:boolean})=>useChapterRange(p.series,p.owner,p.visible),
  {initialProps:{owner:"usr_aa",series:S,visible:true}});
afterEach(()=>vi.restoreAllMocks());

test("exact forward vector; equal and full bounds remain bounded",()=>{
  expect(resolvePartScope(K,V,cat(),P)?.range).toEqual(wanted);
  expect(resolvePartScope(K,V,cat(C,C),P)?.range.chapter_ids).toEqual([C]);
  expect(resolvePartScope(K,V,cat(A,E),P)?.range.scope.chapters).toEqual({from:A,to:E});
  for(const [book,ids,c,id] of [[K2,V,cat(),P],[K,V,cat(D,B),P],[K,V,cat(),Q],
    [K,[A,B,D,C,E],cat(),P],[K,V,{...cat(),token:"broken"},P]] as const){
    expect(resolvePartScope(book,ids,c,id)).toBeNull();
  }
});
test("confirmation is explicit, deduplicated, bounded, and cloned; grouping still needs a real range",async()=>{
  const h=setup(), reply=deferred<PartCatalogue>(), get=vi.spyOn(endpoints,"getPartCatalogue").mockReturnValue(reply.promise);
  act(()=>h.result.current.openPart(K,P,V,cat()));
  expect(get).not.toHaveBeenCalled();
  let check!:Promise<void>;
  act(()=>{check=h.result.current.confirmPart(K,V,cat());void h.result.current.confirmPart(K,V,cat());});
  expect(get).toHaveBeenCalledTimes(1);expect(get).toHaveBeenCalledWith(K);
  expect(h.result.current.getConfirmedScope()).toBeNull();
  await act(async()=>{reply.resolve(cat());await check;});
  expect(h.result.current.getConfirmed()).toBeNull();
  expect(h.result.current.getConfirmedScope()).toEqual(wanted);
  h.result.current.getConfirmedScope()!.chapter_ids.pop();
  expect(h.result.current.getConfirmedScope()).toEqual(wanted);
});
test("late Part reply never survives a mode, identity or membership change",async()=>{
  for(const replacement of ["range","book","part","hidden","owner","list","clear"]){
    const pair=cat(B,C);
    pair.parts.push({id:Q,name:"Part Two",first_chapter_id:D,last_chapter_id:E,collapsed:false});
    const h=setup(), reply=deferred<PartCatalogue>(), get=vi.spyOn(endpoints,"getPartCatalogue").mockReturnValue(reply.promise);
    let done!:Promise<void>;
    act(()=>{h.result.current.openPart(K,P,V,pair);done=h.result.current.confirmPart(K,V,pair);});
    if(replacement==="hidden")h.rerender({series:S,owner:"usr_aa",visible:false});
    if(replacement==="owner")h.rerender({series:S,owner:"usr_bb",visible:true});
    act(()=>{
      if(replacement==="range")h.result.current.open(K,V,A);
      if(replacement==="book")h.result.current.openBook(K,V);
      if(replacement==="part")h.result.current.openPart(K,Q,V,pair);
      if(replacement==="list")h.result.current.admitList(K,[A,C,B,D,E]);
      if(replacement==="clear")h.result.current.clear(K);
    });
    await act(async()=>{reply.resolve(pair);await done;});
    expect(h.result.current.getConfirmedScope()).toBeNull();
    expect(h.result.current.partState?.phase).not.toBe("confirmed");
    if(replacement==="part")expect(h.result.current.partState?.partId).toBe(Q);
    h.unmount();get.mockRestore();
  }
});
test("rename/collapse leave precise membership; successful fresh membership change or exact Book 404 invalidate",async()=>{
  for(const outcome of [cat(C,D),{...cat(),parts:[]},new ApiError(404,"not_found","Book not found")]){
    const h=setup(), get=vi.spyOn(endpoints,"getPartCatalogue").mockImplementation(async()=>{
      if(outcome instanceof Error)throw outcome;return outcome;
    });
    act(()=>h.result.current.openPart(K,P,V,cat()));
    const renamed=cat();Object.assign(renamed.parts[0]!,{name:"New name",collapsed:true});
    act(()=>h.result.current.admitPartCatalogue(K,V,renamed));
    expect(h.result.current.partState?.name).toBe("New name");
    await act(async()=>{await h.result.current.confirmPart(K,V,renamed);});
    act(()=>h.result.current.admitPartCatalogue(K,V,cat()));
    expect(h.result.current.partState?.phase).toBe("changed");
    expect(h.result.current.getConfirmedScope()).toBeNull();
    act(()=>h.result.current.openPart(K,P,V,cat()));
    expect(h.result.current.partState?.phase).toBe("editing");
    h.unmount();get.mockRestore();
  }
});
test("unreadable response refuses publication but permits explicit retry",async()=>{
  const h=setup(), get=vi.spyOn(endpoints,"getPartCatalogue").mockResolvedValueOnce({...cat(),book_id:K2}).mockResolvedValueOnce(cat());
  act(()=>h.result.current.openPart(K,P,V,cat()));
  await act(async()=>{await h.result.current.confirmPart(K,V,cat());});
  expect(h.result.current.partState?.phase).toBe("failed");
  expect(h.result.current.getConfirmedScope()).toBeNull();
  await act(async()=>{await h.result.current.confirmPart(K,V,cat());});
  expect(get).toHaveBeenCalledTimes(2);
  expect(h.result.current.getConfirmedScope()).toEqual(wanted);
});
