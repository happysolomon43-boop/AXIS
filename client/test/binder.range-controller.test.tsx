import {act,renderHook} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {useChapterRange} from "../src/binder/chapterRange";
import {ApiError} from "../src/api/http";
import * as endpoints from "../src/api/endpoints";
import {A,B,C,D,E,H,K,K2,S,dto,ids} from "./chapterRangeFixtures";
import {deferred} from "./helpers";
const selected=dto(B,C,[B,A,C]);
const setup=()=>renderHook((props:{series:string;owner:string;visible:boolean})=>useChapterRange(props.series,props.owner,props.visible),{initialProps:{series:S,owner:"usr_aa",visible:true}});
function choose(h:ReturnType<typeof setup>) {
  act(()=>{h.result.current.open(K,ids,A);h.result.current.setEndpoint(K,"start",C,ids);h.result.current.setEndpoint(K,"end",B,ids);});
}
test("reverse range, one synchronous admission, independently cloned confirmation",async()=>{
  const pending=deferred<ReturnType<typeof dto>>(), get=vi.spyOn(endpoints,"getChapterRange").mockReturnValue(pending.promise);
  const h=setup();choose(h);
  expect(h.result.current.state).toMatchObject({phase:"editing",expectedIds:[B,A,C]});
  let promise!:Promise<void>;
  act(()=>{promise=h.result.current.confirm(K,ids);void h.result.current.confirm(K,ids);});
  expect(h.result.current.state?.phase).toBe("checking");expect(get).toHaveBeenCalledTimes(1);expect(get).toHaveBeenCalledWith(K,C,B);
  await act(async()=>{pending.resolve(selected);await promise;});
  expect(h.result.current.state?.phase).toBe("confirmed");
  const clone=h.result.current.getConfirmed()!;clone.chapter_ids.pop();clone.scope.chapters.from=D;
  expect(h.result.current.getConfirmed()).toEqual(selected);
});
test("changed is terminal until clear and reselection; stale replies cannot revive it",async()=>{
  const old=deferred<ReturnType<typeof dto>>(),get=vi.spyOn(endpoints,"getChapterRange").mockReturnValueOnce(old.promise).mockResolvedValueOnce(dto(B,C,[B,H,A,C]));
  const h=setup();choose(h);
  let first!:Promise<void>;
  act(()=>{first=h.result.current.confirm(K,ids);h.result.current.admitList(K,[B,H,A,C,D]);});
  expect(h.result.current.state?.phase).toBe("changed");expect(h.result.current.getConfirmed()).toBeNull();
  act(()=>{h.result.current.open(K,ids,A);h.result.current.setEndpoint(K,"end",D,ids);void h.result.current.confirm(K,ids);h.result.current.admitList(K,ids);});
  expect(h.result.current.state?.phase).toBe("changed");expect(get).toHaveBeenCalledTimes(1);
  act(()=>{h.result.current.clear(K);h.result.current.open(K,[B,H,A,C,D],B);h.result.current.setEndpoint(K,"end",C,[B,H,A,C,D]);});
  expect(get).toHaveBeenCalledTimes(1);
  await act(async()=>{await h.result.current.confirm(K,[B,H,A,C,D]);old.resolve(selected);await first;});
  expect(h.result.current.getConfirmed()).toEqual(dto(B,C,[B,H,A,C]));expect(get).toHaveBeenCalledTimes(2);
});
test("404 exact identity failure and valid mismatch change; other failures explicitly retry",async()=>{
  for(const [outcome,phase] of [[new ApiError(404,"not_found","Chapter not found"),"changed"],[new ApiError(404,"not_found","Book not found"),"changed"],[dto(B,C,[B,C]),"changed"],[new ApiError(404,"not_found","Route not found"),"failed"],[new ApiError(404,"not_found","Chapter not found",{}),"failed"],[new ApiError(500,"internal"),"failed"],[new ApiError(0,"network"),"failed"],[new ApiError(200,"unreadable"),"failed"]] as const){
    const get=vi.spyOn(endpoints,"getChapterRange").mockImplementationOnce(async()=>{if(outcome instanceof Error)throw outcome;return outcome;}).mockResolvedValueOnce(selected);
    const h=setup();choose(h);await act(async()=>{await h.result.current.confirm(K,ids);});
    expect(h.result.current.state?.phase).toBe(phase);expect(h.result.current.getConfirmed()).toBeNull();
    if(phase==="failed"){await act(async()=>{await h.result.current.confirm(K,ids);});expect(h.result.current.getConfirmed()).toEqual(selected);}
    h.unmount();get.mockRestore();
  }
});
test("only exact ordered membership survives accepted lists",async()=>{
  vi.spyOn(endpoints,"getChapterRange").mockResolvedValue(selected);
  const h=setup();choose(h);await act(async()=>{await h.result.current.confirm(K,ids);});
  act(()=>{h.result.current.admitList(K,ids);h.result.current.admitList(K,[...ids,H]);});
  expect(h.result.current.getConfirmed()).toEqual(selected);
  act(()=>h.result.current.admitList(K,[B,C,D]));
  expect(h.result.current.state?.phase).toBe("changed");
});
test("endpoint edit, other Book, clear, hide, owner, Series and disposal cancel old replies",async()=>{
  for(const invalidate of ["edit","other","clear","hide","owner","series","unmount"] as const){
    const old=deferred<ReturnType<typeof dto>>(),get=vi.spyOn(endpoints,"getChapterRange").mockReturnValueOnce(old.promise);
    const h=setup();choose(h);let first!:Promise<void>;
    act(()=>{first=h.result.current.confirm(K,ids);});
    if(invalidate==="hide")h.rerender({series:S,owner:"usr_aa",visible:false});
    else if(invalidate==="owner")h.rerender({series:S,owner:"usr_bb",visible:true});
    else if(invalidate==="series")h.rerender({series:S+"2",owner:"usr_aa",visible:true});
    else if(invalidate==="unmount")h.unmount();
    else act(()=>{
      if(invalidate==="edit")h.result.current.setEndpoint(K,"end",D,ids);
      if(invalidate==="other")h.result.current.open(K2,[E],null);
      if(invalidate==="clear")h.result.current.clear(K);
    });
    await act(async()=>{old.resolve(selected);await first;});
    if(invalidate!=="unmount"){expect(h.result.current.getConfirmed()).toBeNull();expect(h.result.current.state?.phase).not.toBe("confirmed");h.unmount();}
    get.mockRestore();
  }
});
