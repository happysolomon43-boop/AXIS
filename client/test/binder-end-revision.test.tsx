import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {deferred,mockApi,treeA,internalError} from "./helpers";
import {C,T2,list,clear,guards,success,listPath,endPath,ok,rowC,rowY} from "./revisionFixtures";
const part=(root:ParentNode,name:string)=>root.querySelector<HTMLElement>('[data-part="'+name+'"]')!;
const command=(root:ParentNode)=>{fireEvent.click(part(root,"chapter-menu-trigger"));return screen.getByRole("menuitem",{name:"End revision without sending"})};
test("one guarded end, no settlement GET or navigation for matching success",async()=>{
  const notice=vi.fn(),open=vi.fn(),post=deferred<ReturnType<typeof ok>>();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(list)},{method:"POST",path:endPath,reply:()=>post.promise}]);
  const ui=render(<Binder tree={treeA} openChapterId={C} onChapterRevisionEnded={notice} onOpenChapter={open}/>);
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
    const ui=render(<Binder tree={treeA} onChapterRevisionEnded={notice}/>);
    await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
    await waitFor(()=>expect(calls).toHaveLength(3));await act(async()=>{});
    expect(notice.mock.calls).toEqual(landed?[[C]]:[]);expect(!!part(ui.container,"pull-back-failure")).toBe(!landed);
    ui.unmount();
  }
});
test("failed evidence stays accessible collapsed and Check again does one GET",async()=>{
  const retry=deferred<ReturnType<typeof ok>>(),notice=vi.fn();
  const {calls}=mockApi([{method:"GET",path:listPath,reply:(_,n)=>n===0?ok(list):n===1?internalError:retry.promise},{method:"POST",path:endPath,reply:"network"}]);
  const ui=render(<Binder tree={treeA} onChapterRevisionEnded={notice}/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});fireEvent.click(command(ui.container));
  const check=await screen.findByRole("button",{name:"Check again"});
  fireEvent.click(part(ui.container,"book-toggle"));expect(check).toBeVisible();
  act(()=>check.focus());fireEvent.click(check);fireEvent.click(check);expect(check).toHaveAttribute("aria-disabled","true");
  expect(calls.map(c=>c.method)).toEqual(["GET","POST","GET","GET"]);
  await act(async()=>retry.resolve(ok(clear)));expect(notice.mock.calls).toEqual([[C]]);expect(check).not.toBeInTheDocument();expect(part(ui.container,"book-toggle")).toHaveFocus();
});
