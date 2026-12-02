import {act,fireEvent,waitFor} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {undoDepth} from "prosemirror-history";
import {A,V,V2,success,part,tree,list,landed,listPath,pullPath,chapterPath,draftPath,meta,inBook,revised} from "./d18Fixtures";
import {mountShell,observed,initial,after,select,ack,stale,splitJoin,P,O,unload} from "./toolbarPullBackFixtures";
import {advance,fakeClock} from "./draftFixtures";
import {deferred,internalError} from "./helpers";
import {reply} from "./d06.fixtures";
import {workingPath} from "./writeFixtures";
afterEach(()=>{if(vi.isFakeTimers())vi.clearAllTimers();vi.useRealTimers();});
test("AXB-0192 AC1/2 hold is synchronous, protects ordinary commands and clean landing adopts metadata without remount",async()=>{
  const post=deferred<ReturnType<typeof reply>>(),ui=await mountShell(()=>post.promise);
  const {view,button}=ui,doc=view.state.doc,selection=view.state.selection,depth=undoDepth(view.state);
  act(()=>{button.focus();fireEvent.click(button);fireEvent.click(button);});
  expect(view.editable).toBe(false);expect(view.dom).toHaveAttribute("contenteditable","false");expect(unload()).toBe(true);
  expect(button).toHaveAccessibleName("Pulling back...");expect(button).toHaveAttribute("aria-disabled","true");
  expect(part(ui.container,"chapter-open")).toHaveAttribute("aria-disabled","true");
  act(()=>{fireEvent.click(ui.part("save"));fireEvent.click(ui.part("send"));fireEvent.click(ui.part("snapshot"));
    fireEvent.keyDown(window,{code:"KeyS",ctrlKey:true,cancelable:true});view.dispatch(view.state.tr.insertText("!",4));});
  expect(view.state.doc).toBe(doc);expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);
  await act(async()=>post.resolve(reply(success)));
  await waitFor(()=>expect(ui.part("version-chip")).toHaveTextContent("Being revised, no changes yet"));
  expect(view.editable).toBe(true);expect(unload()).toBe(false);expect(observed.ready).toBe(1);
  expect(view.state.doc).toBe(doc);expect(view.state.selection.eq(selection)).toBe(true);expect(undoDepth(view.state)).toBe(depth);
  expect(ui.part("draft-pull-back")).toBeNull();expect(view.dom).toHaveFocus();
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(2);
  expect(ui.calls.filter(c=>c.path===meta)).toHaveLength(1);expect(ui.calls.filter(c=>c.path===listPath)).toHaveLength(2);
  expect(ui.calls.filter(c=>c.method==="POST").map(c=>c.body)).toEqual([{expected_active_version_id:V}]);
});
test("AXB-0192 AC2 exact lineage-only kept proof is revoked before notice; scheduled stale PUT preserves mounted pair",async()=>{
  const post=deferred<ReturnType<typeof reply>>();
  const ui=await mountShell(()=>post.promise,{put:(_,n)=>n===0?ack(2):stale});
  vi.spyOn(globalThis.crypto,"randomUUID").mockReturnValue(P.slice(3) as ReturnType<Crypto["randomUUID"]>);
  fakeClock();const view=ui.view,original=view.state.doc;
  splitJoin(view);expect(view.state.doc.eq(original)).toBe(true);
  expect(ui.button).toHaveAttribute("aria-disabled","true");await advance(2000);
  const put=ui.calls.filter(c=>c.method==="PUT");
  expect(put).toHaveLength(1);expect(put[0].body).toEqual({content:"River.",base_version:V,base_revision:1,
    editor_document:initial.editor_document,paragraph_lineage:[{kind:"merge",old_id:P,new_id:O}]});
  expect(ui.button).toHaveAttribute("aria-disabled","false");expect(unload()).toBe(false);
  const doc=view.state.doc,selection=view.state.selection,depth=undoDepth(view.state);
  fireEvent.click(ui.button);expect(view.editable).toBe(false);expect(unload()).toBe(true);
  await act(async()=>post.resolve(reply(success)));
  expect(view.editable).toBe(true);expect(unload()).toBe(true);
  expect(ui.root).toHaveAttribute("data-autosave","pending");
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(2);
  expect(ui.calls.filter(c=>c.path===meta)).toHaveLength(1);
  expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(1);
  await advance(4999);expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(1);
  await advance(1);expect(ui.calls.filter(c=>c.method==="PUT").map(c=>c.body)).toEqual([
    put[0].body,{content:"River.",base_version:V,base_revision:2,editor_document:initial.editor_document,paragraph_lineage:[{kind:"merge",old_id:P,new_id:O}]}]);
  expect(ui.root).toHaveAttribute("data-state","conflict");expect(ui.root).toHaveAttribute("data-autosave","stopped");
  expect(ui.part("reload-latest")).not.toBeNull();expect(ui.part("keep-mine")).not.toBeNull();
  expect(view.state.doc).toBe(doc);expect(view.state.selection.eq(selection)).toBe(true);expect(undoDepth(view.state)).toBe(depth);expect(observed.ready).toBe(1);
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(3);
  expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);
});
test("AXB-0192 AC3 definite refusal preserves exact kept proof and original clock",async()=>{
  const ui=await mountShell(reply({error:{code:"pull_back_conflict",message:"Pull back requires a different action",details:{reason:"base_choice_required"}}},409),{list:()=>select(list),put:()=>ack(2)});
  vi.spyOn(globalThis.crypto,"randomUUID").mockReturnValue(P.slice(3) as ReturnType<Crypto["randomUUID"]>);
  fakeClock();splitJoin(ui.view);await advance(2000);
  expect(ui.button).toHaveAttribute("aria-disabled","false");const doc=ui.view.state.doc;
  await act(async()=>fireEvent.click(ui.button));
  expect(ui.view.editable).toBe(true);expect(unload()).toBe(false);
  expect(part(ui.container,"pull-back-failure")).toHaveTextContent("Your draft and Book version differ. Both have been kept.");
  await advance(30000);expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(1);expect(ui.view.state.doc).toBe(doc);
  expect(ui.calls.filter(c=>c.path===meta)).toHaveLength(0);expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);
});
test("AXB-0192 AC3 uncertain automatic release revokes once; manual evidence cannot revoke a subsequent acknowledgement",async()=>{
  const ui=await mountShell("network",{list:(_,n)=>n===0?select(list):n===1?internalError:select(landed),put:(_,n)=>ack(n+2),sync:reply({sync:revised})});
  vi.spyOn(globalThis.crypto,"randomUUID").mockReturnValue(P.slice(3) as ReturnType<Crypto["randomUUID"]>);
  fakeClock();splitJoin(ui.view);await advance(2000);
  await act(async()=>fireEvent.click(ui.button));
  expect(ui.view.editable).toBe(true);expect(ui.root).toHaveAttribute("data-autosave","pending");expect(unload()).toBe(true);
  expect(part(ui.container,"pull-back-check")).not.toBeNull();
  await advance(5000);expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(2);expect(unload()).toBe(false);
  const doc=ui.view.state.doc;await act(async()=>fireEvent.click(part(ui.container,"pull-back-check")));
  expect(ui.view.editable).toBe(true);expect(unload()).toBe(false);expect(ui.view.state.doc).toBe(doc);
  await advance(30000);expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(2);
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(1);expect(ui.calls.filter(c=>c.path===meta)).toHaveLength(1);
  expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);expect(part(ui.container,"pull-back-check")).toBeNull();
});
test("AXB-0192 AC4 late toolbar result after workspace disposal cannot touch a later Draft",async()=>{
  const post=deferred<ReturnType<typeof reply>>(),ui=await mountShell(()=>post.promise);
  fireEvent.click(ui.button);const old=ui.view;ui.unmount();expect(old.isDestroyed).toBe(true);
  const replacement=await mountShell(reply(success)),doc=replacement.view.state.doc;
  await act(async()=>post.resolve(reply(success)));
  expect(replacement.view.state.doc).toBe(doc);expect(replacement.view.editable).toBe(true);expect(replacement.calls.filter(c=>c.method==="POST")).toHaveLength(0);
});

test.each([false,true])("Binder Pull back invalidates a cleared acknowledged structured pair (menu=%s)",async(fromMenu)=>{
  const ui=await mountShell(reply(success),{put:(_,n)=>n===0?ack(2):stale});
  vi.spyOn(globalThis.crypto,"randomUUID").mockReturnValue(P.slice(3) as ReturnType<Crypto["randomUUID"]>);
  fakeClock();splitJoin(ui.view);await advance(2000);
  const doc=ui.view.state.doc,selection=ui.view.state.selection,depth=undoDepth(ui.view.state);
  expect(unload()).toBe(false);
  const target=ui.container.querySelector('[data-chapter-id="'+A+'"]')!;
  if(fromMenu){
    fireEvent.click(part(target,"chapter-menu-trigger"));
    await act(async()=>fireEvent.click(target.querySelector('[role="menuitem"]:last-child')!));
  }else await act(async()=>fireEvent.click(part(target,"chapter-pull-back")));
  expect(unload()).toBe(true);
  expect(ui.root).toHaveAttribute("data-autosave","pending");
  const other=Array.from(ui.container.querySelectorAll<HTMLElement>('[data-part="chapter-open"]')).find(x=>x.closest('[data-chapter-id]')?.getAttribute("data-chapter-id")!==A)!;
  expect(other).toHaveAttribute("aria-disabled","true");fireEvent.click(other);
  expect(observed.ready).toBe(1);expect(ui.view.state.doc).toBe(doc);
  await advance(5000);
  expect(ui.calls.filter(c=>c.method==="PUT").map(c=>c.body)).toEqual([
    {content:"River.",base_version:V,base_revision:1,editor_document:initial.editor_document,paragraph_lineage:[{kind:"merge",old_id:P,new_id:O}]},
    {content:"River.",base_version:V,base_revision:2,editor_document:initial.editor_document,paragraph_lineage:[{kind:"merge",old_id:P,new_id:O}]}
  ]);
  expect(ui.root).toHaveAttribute("data-state","conflict");expect(ui.view.state.doc).toBe(doc);
  expect(ui.view.state.selection.eq(selection)).toBe(true);expect(undoDepth(ui.view.state)).toBe(depth);
});

test("a newly admitted different active version disables the mounted toolbar with the existing reason",async()=>{
  const changed={chapters:[list.chapters[0],{...list.chapters[1],version_id:V2,active_version_id:V2}]};
  const ui=await mountShell(reply(success),{list:(_,n)=>select(n?changed:list)});
  const doc=ui.view.state.doc,selection=ui.view.state.selection;
  await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
  await waitFor(()=>expect(ui.button).toHaveAttribute("aria-disabled","true"));
  expect(ui.button).toHaveAccessibleDescription("The Book version changed. Check the chapter before trying again.");
  const before=ui.calls.length;await act(async()=>fireEvent.click(ui.button));
  expect(ui.calls).toHaveLength(before);
  expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(0);
  expect(ui.view.state.doc).toBe(doc);expect(ui.view.state.selection.eq(selection)).toBe(true);expect(observed.ready).toBe(1);
});

test("an exact preserved structured pair on the new base repairs toolbar proof without remount or stale PUT",async()=>{
  const post=deferred<ReturnType<typeof reply>>();
  const lineage=[{kind:"merge",old_id:P,new_id:O}];
  const preserved={...after,draft:{base_version:V2,revision:1,content:"River.",blocks:initial.draft!.blocks},
    editor_document:initial.editor_document,paragraph_lineage:lineage};
  const ui=await mountShell(()=>post.promise,{read:(_,n)=>reply(n?preserved:initial),put:()=>ack(2)});
  vi.spyOn(globalThis.crypto,"randomUUID").mockReturnValue(P.slice(3) as ReturnType<Crypto["randomUUID"]>);
  fakeClock();splitJoin(ui.view);await advance(2000);
  const doc=ui.view.state.doc,selection=ui.view.state.selection,depth=undoDepth(ui.view.state);
  fireEvent.click(ui.button);expect(unload()).toBe(true);
  await act(async()=>post.resolve(reply(success)));
  expect(unload()).toBe(false);
  expect(ui.view.state.doc).toBe(doc);expect(ui.view.state.selection.eq(selection)).toBe(true);
  expect(undoDepth(ui.view.state)).toBe(depth);expect(observed.ready).toBe(1);
  await advance(30000);
  expect(ui.calls.filter(c=>c.method==="PUT")).toHaveLength(1);
  expect(ui.calls.filter(c=>c.path===workingPath(chapterPath))).toHaveLength(2);
});
