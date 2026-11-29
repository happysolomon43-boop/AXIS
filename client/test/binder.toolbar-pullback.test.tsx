import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import type {ToolbarPullBackPort,ToolbarHoldOutcome} from "../src/binder/BookGroup";
import {A,B,V,VB,book,tree,list,landed,listPath,pullPath,success,row,part} from "./d18Fixtures";
import {deferred,internalError,mockApi,revisionFixture} from "./helpers";
import {reply} from "./d06.fixtures";

const tuple={bookId:book,chapterId:A,activeId:V};
const selected=(body:unknown)=>reply(revisionFixture(body));
const fail=(status:number,code:string,details:unknown=null)=>reply({error:{code,message:"Fixture refusal",details}},status);
type Handler=Parameters<typeof mockApi>[0][number];
async function mount(post:Handler["reply"],read:Handler["reply"]=(_,n)=>selected(n?landed:list),locked=false,source=tree){
  const portRef:{current:ToolbarPullBackPort|null}={current:null};
  const open=vi.fn(),notice=vi.fn((_id:string)=>{expect(portRef.current?.isToolbarAutomatic(A)).toBe(false);});
  const {calls}=mockApi([{method:"GET",path:listPath,reply:read},{method:"POST",path:pullPath,reply:post}]);
  const ui=render(<Binder tree={source} openChapterId={A} locked={locked} portRef={portRef} onOpenChapter={open} onChapterPullBackLanded={notice}/>);
  await screen.findByRole("button",{name:"Open Chapter 2"});
  return {...ui,calls,port:portRef.current!,portRef,notice,open};
}

test("AXB-0190 AC1 private reservation excludes reentrant toolbar, inline and End before one dispatch",async()=>{
  const post=deferred<ReturnType<typeof reply>>();
  const revisedB={...list.chapters[0],sync:{state:"being_revised",same:true}};
  const ui=await mount(()=>post.promise,(_,n)=>selected(n?landed:{chapters:[revisedB,list.chapters[1]]}));
  const {port}=ui,finish=vi.fn<(outcome:ToolbarHoldOutcome)=>void>(),updates:string[]=[];
  const stop=port.subscribe(()=>updates.push(port.isToolbarAutomatic(A)?"automatic":port.isBusy()?"busy":"free"));
  fireEvent.click(part(row(ui.container,B),"chapter-menu-trigger"));
  const end=screen.getByRole("menuitem",{name:"End revision without sending"});
  const acquire=vi.fn(()=>{
    expect(port.isBusy()).toBe(true);
    expect(port.isToolbarAutomatic(A)).toBe(false);
    expect(updates).toEqual([]);
    expect(port.start(tuple,()=>true,vi.fn())).toBe(false);
    fireEvent.click(part(row(ui.container,A),"chapter-pull-back"));
    fireEvent.click(end);
    expect(ui.calls.map(c=>c.method)).toEqual(["GET"]);
    return true;
  });
  act(()=>{expect(port.start(tuple,acquire,finish)).toBe(true);expect(port.start(tuple,()=>true,vi.fn())).toBe(false);});
  expect(acquire).toHaveBeenCalledTimes(1);expect(updates).toEqual(["automatic"]);
  expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST"]);
  expect(ui.calls[1].body).toEqual({expected_active_version_id:V});
  await act(async()=>post.resolve(reply(success)));
  expect(finish.mock.calls).toEqual([["possible_commit"]]);
  expect(ui.notice.mock.calls).toEqual([[A]]);expect(ui.open).not.toHaveBeenCalled();
  expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);expect(port.isBusy()).toBe(false);
  expect(updates).toEqual(["automatic","busy","free"]);stop();ui.unmount();
});
test("AXB-0190 AC2 local refusal, false or throwing hold, stale tuple and released Book do not dispatch",async()=>{
  const ui=await mount(reply(success)),finish=vi.fn(),subscriber=vi.fn(),port=ui.port;
  const stop=port.subscribe(subscriber);
  for(const acquire of [()=>false,()=>{throw Error("hold failure");}]){
    act(()=>expect(port.start(tuple,acquire,finish)).toBe(false));
    expect(port.isBusy()).toBe(false);
  }
  expect(finish.mock.calls).toEqual([["not_dispatched"],["not_dispatched"]]);
  for(const request of [{...tuple,chapterId:B},{...tuple,activeId:VB},{...tuple,bookId:"bk_ffffffffffff"},{...tuple,activeId:V+"\n"}]){
    expect(port.start(request,()=>true,finish)).toBe(false);
  }
  expect(ui.calls.map(c=>c.method)).toEqual(["GET"]);expect(subscriber).not.toHaveBeenCalled();stop();ui.unmount();
  for(const mode of ["locked","released"]){
    const blocked=await mount(reply(success),()=>selected(list),mode==="locked",mode==="released"?{...tree,books:[{...tree.books[0],status:"released"}]}:tree);
    expect(blocked.port.start(tuple,()=>true,finish)).toBe(false);expect(blocked.calls.map(c=>c.method)).toEqual(["GET"]);blocked.unmount();
  }
});
test("AXB-0190 AC3 dead port cannot start or clear replacement",async()=>{
  const ui=await mount(reply(success));const stale=ui.port;ui.unmount();expect(ui.portRef.current).toBeNull();
  const live=await mount(reply(success));expect(stale.start(tuple,()=>true,vi.fn())).toBe(false);
  expect(stale.isBusy()).toBe(false);expect(live.portRef.current).toBe(live.port);live.unmount();
});
test("AXB-0191 AC1 collapsed origin may start without a visible list and never moves focus or selection",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const ui=await mount(()=>pending.promise);
  const toggle=part(ui.container,"book-toggle");fireEvent.click(toggle);toggle.focus();
  const finish=vi.fn();act(()=>expect(ui.port.start(tuple,()=>true,finish)).toBe(true));
  await act(async()=>pending.resolve(reply(success)));
  expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST"]);
  expect(ui.notice.mock.calls).toEqual([[A]]);expect(ui.open).not.toHaveBeenCalled();expect(toggle).toHaveFocus();expect(ui.port.isBusy()).toBe(false);
});
const known:[number,string,unknown,string][]=[
 [400,"validation_failed",null,"The chapter could not be pulled back."],
 [400,"validation_failed",{errors:[{path:"/expected_active_version_id",message:"Invalid"}]},"The chapter could not be pulled back."],
 [401,"auth_required",null,"The chapter could not be pulled back."],[404,"not_found",null,"The chapter could not be pulled back."],
 [409,"not_in_book",null,"The chapter could not be pulled back."],[413,"payload_too_large",null,"The chapter could not be pulled back."],
 [415,"unsupported_media_type",null,"The chapter could not be pulled back."],
 [409,"pull_back_conflict",{reason:"released_book"},"This Book is released. Its chapter has not been changed."],
 [409,"pull_back_conflict",{reason:"active_changed"},"The Book version changed. Check the chapter before trying again."],
 [409,"pull_back_conflict",{reason:"base_choice_required"},"Your draft and Book version differ. Both have been kept."],
];
test.each(known)("AXB-0191 AC2 definite %s %s %j never lands even with matching evidence",async(status,code,details,words)=>{
  const ui=await mount(fail(status,code,details)),finish=vi.fn();
  act(()=>expect(ui.port.start(tuple,()=>true,finish)).toBe(true));
  await waitFor(()=>expect(ui.port.isBusy()).toBe(false));
  expect(finish.mock.calls).toEqual([["definite_refusal"]]);expect(ui.notice).not.toHaveBeenCalled();
  expect(part(ui.container,"pull-back-failure")).toHaveTextContent(words);
  expect(part(ui.container,"pull-back-check")).toBeNull();expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);
});
const uncertain:Handler["reply"][]=[
  fail(409,"pull_back_conflict",{reason:"unknown"}),fail(409,"pull_back_conflict",{reason:"active_changed",extra:true}),
  fail(400,"validation_failed",{errors:[{path:"/x",message:123}]}),fail(409,"not_in_book",{}),
  fail(401,"validation_failed"),fail(409,"unknown"),internalError,"network",reply({}),reply({...success,chapter:{...success.chapter,book_id:"bk_ffffffffffff"}}),
];
test.each(uncertain.map((response,index)=>[index,response] as const))("AXB-0191 AC3 uncertain case %s retains gate through failed evidence; manual GET only",async(_index,response)=>{
  const check=deferred<ReturnType<typeof reply>>();
  const ui=await mount(response,(_,n)=>n===0?selected(list):n===1?internalError:check.promise),finish=vi.fn();
  act(()=>expect(ui.port.start(tuple,()=>true,finish)).toBe(true));
  await waitFor(()=>expect(part(ui.container,"pull-back-check")).not.toBeNull());
  expect(ui.port.isBusy()).toBe(true);expect(ui.port.isToolbarAutomatic(A)).toBe(false);expect(finish.mock.calls).toEqual([["possible_commit"]]);
  fireEvent.click(part(ui.container,"book-toggle"));
  const status=part(ui.container,"pull-back-failure"),retry=part(ui.container,"pull-back-check");
  expect(status.nextElementSibling).toBe(retry);expect(status).toHaveClass("ax-binder__pullback-failure--unsettled");
  retry.focus();fireEvent.click(retry);fireEvent.click(retry);
  expect(retry).toHaveFocus();expect(retry).toHaveAttribute("aria-disabled","true");
  expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST","GET","GET"]);
  await act(async()=>check.resolve(selected(landed)));
  expect(ui.notice.mock.calls).toEqual([[A]]);expect(ui.open).not.toHaveBeenCalled();
  expect(finish.mock.calls).toEqual([["possible_commit"]]);expect(ui.port.isBusy()).toBe(false);expect(retry).not.toBeInTheDocument();
});
test("AXB-0191 definite refusal with failed first evidence retains proof and never lands on manual match",async()=>{
  const ui=await mount(fail(409,"pull_back_conflict",{reason:"base_choice_required"}),(_,n)=>n===0?selected(list):n===1?internalError:selected(landed));
  const finish=vi.fn();act(()=>expect(ui.port.start(tuple,()=>true,finish)).toBe(true));
  await waitFor(()=>expect(part(ui.container,"pull-back-check")).not.toBeNull());
  expect(finish.mock.calls).toEqual([["definite_refusal"]]);fireEvent.click(part(ui.container,"pull-back-check"));
  await waitFor(()=>expect(ui.port.isBusy()).toBe(false));expect(ui.notice).not.toHaveBeenCalled();
  expect(part(ui.container,"pull-back-failure")).toHaveTextContent("Your draft and Book version differ. Both have been kept.");
  expect(ui.calls.map(c=>c.method)).toEqual(["GET","POST","GET","GET"]);
});

test("AXB-0190 AC2 a current chapter admitted in another Book cannot dispatch through a wrong Book",async()=>{
  const other="bk_000000000002";
  const ui=await mount(reply(success),()=>selected(list),false,{...tree,books:[...tree.books,{...tree.books[0],id:other,title:"Other Book"}]});
  const acquire=vi.fn(()=>true),finish=vi.fn();
  expect(ui.port.start({...tuple,bookId:other},acquire,finish)).toBe(false);
  expect(acquire).not.toHaveBeenCalled();expect(finish).not.toHaveBeenCalled();expect(ui.port.isBusy()).toBe(false);
  expect(ui.calls.map(c=>c.method)).toEqual(["GET"]);
});
