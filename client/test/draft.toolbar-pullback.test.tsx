import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {expect,test,vi} from "vitest";
import {Draft} from "../src/draft/Draft";
import type {ChapterSync} from "../src/api/types";
import type {EditorView} from "prosemirror-view";
import {A,V,book,detail,head,chapterPath} from "./d18Fixtures";
import {editorWorkingState,workingPath} from "./writeFixtures";
import {mockApi} from "./helpers";
import {reply} from "./d06.fixtures";

test.each([
  ["in_book",true,true,true],["edited",false,true,true],["being_revised",true,true,false],["being_revised",false,true,false],["draft_only",false,true,false],["in_book",true,false,false],
] as const)("AXB-0193 AC1 visibility follows served sync %s/%s and Book eligibility %s",async(state,same,available,visible)=>{
  const sync={state,same} as ChapterSync,active=state==="draft_only"?null:V;
  mockApi([{method:"GET",path:workingPath(chapterPath),reply:reply(editorWorkingState({...detail,active_version_id:active,sync},{...head,sync}))}]);
  const ready=vi.fn<(view:EditorView)=>void>(),launch=vi.fn(()=>false);
  const ui=render(<Draft chapterId={A} onEditorReady={ready} onLockChange={()=>{}} onWritten={()=>{}}
    toolbarPullBackAvailable={available} onToolbarPullBack={launch}/>);
  expect(ui.container.querySelector('[data-part="draft-pull-back"]')).toBeNull();
  await waitFor(()=>expect(ready).toHaveBeenCalledTimes(1));
  expect(!!ui.container.querySelector('[data-part="draft-pull-back"]')).toBe(visible);expect(launch).not.toHaveBeenCalled();
});
test("AXB-0193 AC2 eligible missing port/callback or busy gate is focusable and ignores native keyboard and pointer",async()=>{
  const {calls}=mockApi([{method:"GET",path:workingPath(chapterPath),reply:reply(editorWorkingState(detail,head))}]);
  const ready=vi.fn(),launch=vi.fn(()=>false),user=userEvent.setup();
  const make=(busy:boolean,available:boolean,callback=true)=><Draft chapterId={A} onEditorReady={ready} onLockChange={()=>{}} onWritten={()=>{}}
    toolbarPullBackAvailable={available} toolbarPullBackBookAvailable={()=>true} toolbarPullBackBusy={busy} onToolbarPullBack={callback?launch:undefined}/>;
  const ui=render(make(true,true));const button=await screen.findByRole("button",{name:"Pull back to Draft"});
  for(const [busy,available,callback,reason] of [[true,true,true,"The current Book action must finish first."],[false,false,true,"This action is not available for the current chapter."],[false,true,false,"This action is not available for the current chapter."]] as const){
    ui.rerender(make(busy,available,callback));act(()=>button.focus());
    expect(button).toHaveFocus();expect(button).toHaveAttribute("aria-disabled","true");expect(button).toHaveAccessibleDescription(reason);
    fireEvent.click(button);await user.keyboard("{Enter} ");expect(launch).not.toHaveBeenCalled();
  }
  expect(calls).toHaveLength(1);
  ui.rerender(make(false,true));await waitFor(()=>expect(button).toHaveAttribute("aria-disabled","false"));
  expect(button).not.toHaveAttribute("aria-describedby");act(()=>button.focus());await user.keyboard("{Enter}");
  expect(launch).toHaveBeenCalledTimes(1);expect(launch.mock.calls[0]).toEqual([{bookId:book,chapterId:A,activeId:V},expect.any(Function),expect.any(Function)]);
});
test("AXB-0193 local dirty and ordinary in-flight guards have precedence over shared gate",async()=>{
  const {calls}=mockApi([{method:"GET",path:workingPath(chapterPath),reply:reply(editorWorkingState(detail,head))}]);
  const ready=vi.fn<(view:EditorView)=>void>(),launch=vi.fn(()=>false);
  const ui=render(<Draft chapterId={A} onEditorReady={ready} onLockChange={()=>{}} onWritten={()=>{}}
    toolbarPullBackAvailable toolbarPullBackBusy onToolbarPullBack={launch}/>);
  const button=await screen.findByRole("button",{name:"Pull back to Draft"});await waitFor(()=>expect(ready).toHaveBeenCalledTimes(1));
  const view=ready.mock.calls[0][0];act(()=>view.dispatch(view.state.tr.insertText("!",4)));
  expect(button).toHaveAccessibleDescription("Your draft has not been kept yet.");fireEvent.click(button);expect(launch).not.toHaveBeenCalled();
  expect(calls).toHaveLength(1);ui.unmount();
});
