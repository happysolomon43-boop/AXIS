import {act,fireEvent,waitFor} from "@testing-library/react";
import {expect,test} from "vitest";
import {undoDepth} from "prosemirror-history";
import {mountShell,observed,select,initial,after} from "./toolbarPullBackFixtures";
import {A,V,V2,list,landed,listPath,meta,chapterPath,success} from "./d18Fixtures";
import {reply} from "./d06.fixtures";
import {workingPath} from "./writeFixtures";

test("AXB-0194 AC2 committed-response loss: one guarded POST, one evidence GET and one notice, same mounted pair",async()=>{
  let committed=0,version=V,mark:string|null=null,active=V;
  const ui=await mountShell(call=>{
    expect(call.body).toEqual({expected_active_version_id:V});expect(committed).toBe(0);
    committed++;version=V2;mark=V;return "network";
  },{list:()=>select(committed?landed:list),read:()=>reply(committed?after:initial)});
  const view=ui.view,doc=view.state.doc,selection=view.state.selection,depth=undoDepth(view.state);
  act(()=>view.focus());await act(async()=>fireEvent.click(ui.button));
  await waitFor(()=>expect(ui.part("version-chip")).toHaveTextContent("Being revised, no changes yet"));
  expect(committed).toBe(1);expect(version).toBe(V2);expect(mark).toBe(V);expect(active).toBe(V);
  expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);
  expect(ui.calls.filter(c=>c.path===listPath)).toHaveLength(2);
  expect(ui.calls.filter(c=>c.path===meta)).toHaveLength(1);
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(2);
  expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(0);
  expect(view.state.doc).toBe(doc);expect(view.state.selection.eq(selection)).toBe(true);expect(undoDepth(view.state)).toBe(depth);
  expect(view.dom).toHaveFocus();expect(observed.ready).toBe(1);expect(view.editable).toBe(true);
  ui.unmount();expect(view.isDestroyed).toBe(true);
});
