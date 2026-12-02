import {act,renderHook} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {useChapterRange} from "../src/binder/chapterRange";
import {ApiError} from "../src/api/http";
import type {BookScope} from "../src/api/types";
import * as endpoints from "../src/api/endpoints";
import {A,B,C,D,E,H,K,K2,S,dto,ids} from "./chapterRangeFixtures";
import {deferred} from "./helpers";
const Z="bk_000000000004";
const scope=(bookId=K,chapter_ids=[...ids]):BookScope=>({scope:{books:[bookId]},chapter_ids});
const setup=()=>renderHook((p:{series:string;owner:string;visible:boolean})=>useChapterRange(p.series,p.owner,p.visible),{initialProps:{series:S,owner:"usr_aa",visible:true}});
test("one synchronous check, clone, full Book vs range grammar",async()=>{
  const pending=deferred<BookScope>(),get=vi.spyOn(endpoints,"getBookScope").mockReturnValue(pending.promise),h=setup();
  const original=[...ids];act(()=>h.result.current.openBook(K,original));original.pop();
  expect(h.result.current.bookState).toMatchObject({phase:"editing",expectedIds:ids});
  let first!:Promise<void>;
  act(()=>{first=h.result.current.confirmBook(K,ids);void h.result.current.confirmBook(K,ids);void h.result.current.confirm(K,ids);});
  expect(h.result.current.bookState?.phase).toBe("checking");expect(get).toHaveBeenCalledTimes(1);expect(get).toHaveBeenCalledWith(K);
  await act(async()=>{pending.resolve(scope());await first;});
  expect(h.result.current.bookState?.phase).toBe("confirmed");expect(h.result.current.getConfirmed()).toBeNull();
  const result=h.result.current.getConfirmedScope()!;result.scope.books[0]=K2;result.chapter_ids.pop();
  expect(h.result.current.getConfirmedScope()).toEqual(scope());
  h.unmount();get.mockRestore();
});
test("full vector admission, changed terminal, metadata unchanged and empty valid",async()=>{
  const get=vi.spyOn(endpoints,"getBookScope").mockImplementation(async book=>book===Z?scope(Z,[]):scope());
  for(const [book,original,updated] of [[K,ids,[...ids,H]],[K,ids,[B,C,D]],[K,ids,[B,C,A,D]],[K,ids,[]],[Z,[],[A]]] as const){
    const h=setup();act(()=>h.result.current.openBook(book,original));
    await act(async()=>{await h.result.current.confirmBook(book,original);});
    expect(h.result.current.getConfirmedScope()).toEqual(scope(book,[...original]));
    act(()=>{h.result.current.admitList(K2,[E]);h.result.current.admitList(book,original);});
    expect(h.result.current.bookState?.phase).toBe("confirmed");
    act(()=>{h.result.current.admitList(book,updated);h.result.current.admitList(book,original);h.result.current.openBook(book,original);});
    expect(h.result.current.bookState?.phase).toBe("changed");expect(h.result.current.getConfirmedScope()).toBeNull();
    const calls=get.mock.calls.length;
    await act(async()=>{await h.result.current.confirmBook(book,original);});
    expect(get).toHaveBeenCalledTimes(calls);
    act(()=>{h.result.current.clear(book);h.result.current.openBook(book,updated);});
    expect(h.result.current.bookState?.phase).toBe("editing");expect(get).toHaveBeenCalledTimes(calls);
    h.unmount();
  }
  get.mockRestore();
});
test("only valid unequal vector and exact Book 404 change; failure retries explicitly",async()=>{
  for(const [outcome,phase] of [[scope(K,[B,C]),"changed"],[new ApiError(404,"not_found","Book not found"),"changed"],[new ApiError(404,"not_found","Route not found"),"failed"],[new ApiError(404,"not_found","Book not found",{}),"failed"],[new ApiError(500,"internal"),"failed"],[new ApiError(0,"network"),"failed"],[new ApiError(200,"unreadable"),"failed"],[scope(K2,[B]),"failed"]] as const){
    const get=vi.spyOn(endpoints,"getBookScope").mockImplementationOnce(async()=>{if(outcome instanceof Error)throw outcome;return outcome;}).mockResolvedValueOnce(scope());
    const h=setup();act(()=>h.result.current.openBook(K,ids));await act(async()=>{await h.result.current.confirmBook(K,ids);});
    expect(h.result.current.bookState?.phase).toBe(phase);expect(h.result.current.getConfirmedScope()).toBeNull();expect(get).toHaveBeenCalledTimes(1);
    if(phase==="failed"){await act(async()=>{await h.result.current.confirmBook(K,ids);});expect(h.result.current.getConfirmedScope()).toEqual(scope());expect(get).toHaveBeenCalledTimes(2);}
    h.unmount();get.mockRestore();
  }
});
test("late Book reply cannot survive same/other mode, clear, list change, hide, identity or disposal",async()=>{
  for(const change of ["range","other","clear","list","hide","owner","series","unmount"]){
    const old=deferred<BookScope>(),get=vi.spyOn(endpoints,"getBookScope").mockReturnValue(old.promise),h=setup();
    let first!:Promise<void>;act(()=>{h.result.current.openBook(K,ids);first=h.result.current.confirmBook(K,ids);});
    if(change==="hide")h.rerender({series:S,owner:"usr_aa",visible:false});
    else if(change==="owner")h.rerender({series:S,owner:"usr_bb",visible:true});
    else if(change==="series")h.rerender({series:S+"2",owner:"usr_aa",visible:true});
    else if(change==="unmount")h.unmount();
    else act(()=>{if(change==="range")h.result.current.open(K,ids,A);
      if(change==="other")h.result.current.openBook(K2,[E]);
      if(change==="clear")h.result.current.clear(K);
      if(change==="list")h.result.current.admitList(K,[...ids,H]);});
    await act(async()=>{old.resolve(scope());await first;});
    expect(get).toHaveBeenCalledTimes(1);expect(h.result.current.getConfirmedScope()).toBeNull();
    if(change!=="unmount"){expect(h.result.current.bookState?.phase).not.toBe("confirmed");h.unmount();}
    get.mockRestore();
  }
});
test("late range reply cannot survive Book replacement; bounded range still admits outside append",async()=>{
  const pending=deferred<ReturnType<typeof dto>>(),get=vi.spyOn(endpoints,"getChapterRange").mockReturnValueOnce(pending.promise).mockResolvedValueOnce(dto(B,B,[B]));
  const book=vi.spyOn(endpoints,"getBookScope").mockResolvedValue(scope());
  const h=setup();let first!:Promise<void>;
  act(()=>{h.result.current.open(K,ids,B);first=h.result.current.confirm(K,ids);h.result.current.openBook(K,ids);});
  await act(async()=>{await h.result.current.confirmBook(K,ids);pending.resolve(dto(B,B,[B]));await first;});
  expect(h.result.current.state).toBeNull();expect(h.result.current.getConfirmedScope()).toEqual(scope());
  act(()=>h.result.current.open(K,ids,B));await act(async()=>{await h.result.current.confirm(K,ids);});
  act(()=>h.result.current.admitList(K,[...ids,H]));
  expect(h.result.current.bookState).toBeNull();expect(h.result.current.getConfirmedScope()).toEqual(dto(B,B,[B]));
  h.unmount();get.mockRestore();book.mockRestore();
});
