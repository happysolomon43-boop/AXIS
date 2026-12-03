import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {Shell} from "../src/shell/Shell";
import {undoDepth,undo} from "prosemirror-history";
import type {EditorView} from "prosemirror-view";
import {workingRead,workingPath} from "./writeFixtures";
import {detail as initialDetail,rowA,head as initialHead} from "./d18Fixtures";
import userEvent from "@testing-library/user-event";
import {deferred,mockApi,internalError} from "./helpers";
import {tree,B,C,Y,V,T2,list,clear,guards,success,listPath,endPath,ok,rowC,rowY} from "./revisionFixtures";
const part=(root:ParentNode,name:string)=>root.querySelector<HTMLElement>('[data-part="'+name+'"]')!;
const command=(root:ParentNode)=>{fireEvent.click(part(root,"chapter-menu-trigger"));return screen.getByRole("menuitem",{name:"End revision without sending"})};
test("one guarded end, no settlement GET or navigation for matching success",async()=>{
  const notice=vi.fn(),open=vi.fn(),post=deferred<ReturnType<typeof ok>>();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(list)},{method:"POST",path:endPath,reply:()=>post.promise}]);
  const ui=render(<Binder tree={tree} openChapterId={C} onChapterRevisionEnded={notice} onOpenChapter={open}/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});
  const item=command(ui.container);fireEvent.click(item);fireEvent.click(item);
  expect(calls.map(c=>c.method)).toEqual(["GET","POST"]);expect(calls[1].body).toEqual(guards);
  expect(part(ui.container,"pull-back-failure")).toHaveTextContent("Ending revision…");
  await act(async()=>post.resolve(ok(success)));
  expect(calls).toHaveLength(2);expect(notice.mock.calls).toEqual([[C]]);expect(open).not.toHaveBeenCalled();
  expect(part(ui.container,"pull-back-failure")).toBeNull();
  expect(part(ui.container,"chapter-open")).toHaveFocus();
});
test("uncertain end requires clear same-active evidence, with no notice on other episode",async()=>{
  for(const [evidence,landed] of [[clear,true],[list,false],[{chapters:[{...rowC,revision_token:T2},rowY]},false]] as const){
    const notice=vi.fn();const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>ok(n?evidence:list)},{method:"POST",path:endPath,reply:"network"}]);
    const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice}/>);
    await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
    await waitFor(()=>expect(calls).toHaveLength(3));await act(async()=>{});
    expect(notice.mock.calls).toEqual(landed?[[C]]:[]);expect(!!part(ui.container,"pull-back-failure")).toBe(!landed);
    ui.unmount();
  }
});
test("failed evidence stays accessible collapsed and Check again does one GET",async()=>{
  const retry=deferred<ReturnType<typeof ok>>(),notice=vi.fn();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n===0?ok(list):n===1?internalError:retry.promise},{method:"POST",path:endPath,reply:"network"}]);
  const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice}/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
  const check=await screen.findByRole("button",{name:"Check again"});
  fireEvent.click(part(ui.container,"book-toggle"));expect(check).toBeVisible();
  act(()=>check.focus());fireEvent.click(check);fireEvent.click(check);expect(check).toHaveAttribute("aria-disabled","true");
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET","GET"]);
  await act(async()=>retry.resolve(ok(clear)));expect(notice.mock.calls).toEqual([[C]]);expect(check).not.toBeInTheDocument();expect(part(ui.container,"book-toggle")).toHaveFocus();
});

test("an in-flight selected End evidence read still settles after collapse",async()=>{
  const evidence=deferred<ReturnType<typeof ok>>(),notice=vi.fn();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n?evidence.promise:ok(list)},{method:"POST",path:endPath,reply:"network"}]);
  const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice}/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
  await waitFor(()=>expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]));
  fireEvent.click(part(ui.container,"book-toggle"));
  await act(async()=>evidence.resolve(ok(clear)));
  expect(notice.mock.calls).toEqual([[C]]);
  expect(part(ui.container,"pull-back-check")).toBeNull();
  expect(part(ui.container,"pull-back-failure")).toBeNull();
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);
});

const editor=vi.hoisted(()=>({view:null as EditorView|null}));
vi.mock("../src/editor/Editor",async original=>{
  const {Editor}=await original<typeof import("../src/editor/Editor")>();
  return {Editor:(props:Parameters<typeof Editor>[0])=><Editor {...props} onReady={view=>{editor.view=view;props.onReady?.(view);}}/>};
});
const failure=(code:string,status:number,reason?:string)=>({status,body:{error:{code,message:"Refusal",details:reason?{reason}:null}}});
test("AC2 exact known refusal copy and only one expanded silent read",async()=>{
  const cases=[
    ["end_revision_conflict",409,"released_book","This Book is released. Its chapter has not been changed."],
    ["end_revision_conflict",409,"active_changed","The Book version changed. Check the chapter before trying again."],
    ["end_revision_conflict",409,"revision_changed","This revision changed. Open the chapter menu and check again."],
    ["not_in_book",409,undefined,"The revision could not be ended."],
    ["validation_failed",400,undefined,"The revision could not be ended."],
    ["auth_required",401,undefined,"The revision could not be ended."],
    ["not_found",404,undefined,"The revision could not be ended."],
    ["payload_too_large",413,undefined,"The revision could not be ended."],
    ["unsupported_media_type",415,undefined,"The revision could not be ended."],
  ] as const;
  for(const [code,status,reason,message] of cases){
    const notice=vi.fn(),open=vi.fn();
    const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n?internalError:ok(list)},{method:"POST",path:endPath,reply:failure(code,status,reason)}]);
    const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice} onOpenChapter={open}/>);
    await screen.findByRole("button",{name:"Open Chapter 1"});
    fireEvent.click(command(ui.container));
    await waitFor(()=>expect(part(ui.container,"pull-back-failure")).toHaveTextContent(message));
    await act(async()=>{});
    expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);
    expect(notice).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole("button",{name:"Check again"})).toBeNull();
    expect(part(ui.container,"chapter-open")).toBeInTheDocument();
    ui.unmount();
  }
});
test("AC2 newer admitted replacement survives stale success and pre-attempt reads cannot restore it",async()=>{
  const older=deferred<ReturnType<typeof ok>>(),post=deferred<ReturnType<typeof ok>>(),notice=vi.fn();
  const replacement={chapters:[{...rowC,revision_token:T2},rowY]};
  const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n===0?ok(list):n===1?older.promise:ok(replacement)},{method:"POST",path:endPath,reply:()=>post.promise}]);
  const element=(refreshToken:number)=><Binder tree={tree} refreshToken={refreshToken} onChapterRevisionEnded={notice}/>;
  const ui=render(element(0));await screen.findByRole("button",{name:"Open Chapter 1"});
  ui.rerender(element(1));fireEvent.click(command(ui.container));
  ui.rerender(element(2));await act(async()=>{});
  await act(async()=>post.resolve(ok(success)));
  await act(async()=>older.resolve(ok(list)));
  const next=command(ui.container);
  expect(next).not.toHaveAttribute("aria-disabled","true");
  expect(part(ui.container,"chip")).toHaveTextContent("Being revised");
  expect(calls.map(c=>c.method)).toEqual(["GET","GET","POST","GET"]);
  expect(notice.mock.calls).toEqual([[C]]);
});
test("AC3 exact nonmatch evidence outcomes including unexpected conflict",async()=>{
  const cases=[
    [list,"The revision is still marked."],
    [{chapters:[{...rowC,revision_token:T2},rowY]},"This revision changed. Open the chapter menu and check again."],
    [{chapters:[{...rowC,active_version_id:rowY.active_version_id},rowY]},"The Book version changed. Check the chapter before trying again."],
    [{chapters:[rowY]},"The revision could not be ended."],
  ] as const;
  for(const [evidence,message] of cases){
    const notice=vi.fn();
    const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>ok(n?evidence:list)},{method:"POST",path:endPath,reply:failure("end_revision_conflict",409,"unknown_reason")}]);
    const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice}/>);
    await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
    await waitFor(()=>expect(part(ui.container,"pull-back-failure")).toHaveTextContent(message));
    expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);expect(notice).not.toHaveBeenCalled();
    expect(screen.queryByRole("button",{name:"Check again"})).toBeNull();
    ui.unmount();
  }
});
test("AC1/AC4 Shell routes end only to the current Draft sync, without editor or History reload",async()=>{
  const chapter=success.chapter, path="/api/chapters/"+C, sync={state:"being_revised",same:false} as const;
  const detail={...initialDetail,chapter,active_version_id:V};
  const {content,...version}=detail.version!;
  for(const result of [ok({sync:success.sync}),internalError] as const){
    const meta=deferred<typeof result>();
    const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(list)},workingRead(path,ok(detail),ok({...initialHead,chapter,sync})),
      {method:"GET",path:path+"/history",reply:ok({chapter,active_version_id:V,versions:[{...version,at:"2026-11-26T00:00:00Z",word_count:1,snapshot:null,can_name_snapshot:false}]})},
      {method:"POST",path:endPath,reply:ok(success)},{method:"GET",path:path+"/draft?view=sync",reply:()=>meta.promise}]);
    const ui=render(<Shell tree={tree}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Open Chapter 1"}));
    const draft=ui.container.querySelector('[data-surface="draft"]')!;
    await waitFor(()=>expect(draft).toHaveAttribute("data-state","clean"));
    const view=editor.view!;
    const before=view.state.doc,selection=view.state.selection,depth=undoDepth(view.state);
    fireEvent.click(screen.getByRole("button",{name:"History"}));
    await waitFor(()=>expect(calls.filter(c=>c.path===path+"/history")).toHaveLength(1));
    const start=calls.length;
    const item=command(ui.container);
    act(()=>item.focus());
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(()=>expect(calls.filter(c=>c.path===path+"/draft?view=sync")).toHaveLength(1));
    await act(async()=>meta.resolve(result));
    expect(calls.slice(start).map(c=>[c.method,c.path])).toEqual([["POST",endPath],["GET",path+"/draft?view=sync"]]);
    expect(editor.view).toBe(view);expect(view.state.doc).toBe(before);
    expect(view.state.selection.eq(selection)).toBe(true);expect(undoDepth(view.state)).toBe(depth);
    expect(ui.container.querySelector('[data-surface="draft"]')).toBe(draft);
    expect(part(draft,"version-chip")).toHaveTextContent(result===internalError?"Being revised":"In Book, edited since upload");
    expect(part(ui.container,"chapter-open")).toHaveFocus();ui.unmount();
  }
});

test("a list initiated during End Revision cannot restore the ended token after success",async()=>{
  const precommit=deferred<ReturnType<typeof ok>>(),post=deferred<ReturnType<typeof ok>>();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n===0?ok(list):n===1?precommit.promise:ok(clear)},{method:"POST",path:endPath,reply:()=>post.promise}]);
  const element=(refreshToken:number)=><Binder tree={tree} refreshToken={refreshToken}/>;
  const ui=render(element(0));await screen.findByRole("button",{name:"Open Chapter 1"});
  fireEvent.click(command(ui.container));ui.rerender(element(1));
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);
  await act(async()=>post.resolve(ok(success)));
  await act(async()=>precommit.resolve(ok(list)));
  expect(part(ui.container,"chip")).not.toHaveTextContent("Being revised");
  fireEvent.click(part(ui.container,"chapter-menu-trigger"));
  expect(screen.queryByRole("menuitem",{name:"End revision without sending"})).toBeNull();
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET"]);
  ui.rerender(element(2));await act(async()=>{});
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET","GET"]);
  expect(part(ui.container,"chip")).not.toHaveTextContent("Being revised");
});

test("an explicit blocking scope refresh overlapping End Revision is replaced after the completion fence",async()=>{
  const precommit=deferred<ReturnType<typeof ok>>(),post=deferred<ReturnType<typeof ok>>(),fresh=deferred<ReturnType<typeof ok>>();
  const scopePath="/api/books/"+B+"/book-scope";
  const {calls}=mockApi([
    {method:"GET",path:listPath,reply:(_,n)=>n===0?ok(list):n===1?precommit.promise:fresh.promise},
    {method:"GET",path:scopePath,reply:ok({scope:{books:[B]},chapter_ids:[C]})},
    {method:"POST",path:endPath,reply:()=>post.promise}
  ]);
  const notice=vi.fn();
  const ui=render(<Binder tree={tree} onChapterRevisionEnded={notice}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm Book"}));
  const refresh=await screen.findByRole("button",{name:"Refresh chapters"});
  fireEvent.click(command(ui.container));
  fireEvent.click(refresh);
  expect(part(ui.container,"chapters")).toHaveAttribute("data-state","loading");
  expect(calls.map(c=>c.path)).toEqual([listPath,scopePath,endPath,listPath]);
  await act(async()=>post.resolve(ok(success)));
  expect(calls.map(c=>c.path)).toEqual([listPath,scopePath,endPath,listPath,listPath]);
  expect(notice.mock.calls).toEqual([[C]]);
  await act(async()=>precommit.resolve(ok(list)));
  expect(part(ui.container,"chapters")).toHaveAttribute("data-state","loading");
  await act(async()=>fresh.resolve(ok(clear)));
  await screen.findByRole("button",{name:"Open Chapter 1"});
  expect(part(ui.container,"chapters")).toHaveAttribute("data-state","ready");
  expect(part(ui.container,"chip")).not.toHaveTextContent("Being revised");
  expect(screen.queryByRole("region",{name:"Whole Book"})).toBeNull();
  fireEvent.click(part(ui.container,"chapter-menu-trigger"));
  expect(screen.queryByRole("menuitem",{name:"End revision without sending"})).toBeNull();
  expect(calls.map(c=>c.path)).toEqual([listPath,scopePath,endPath,listPath,listPath]);
});
