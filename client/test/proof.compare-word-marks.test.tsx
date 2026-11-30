import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import * as wordDiff from "../src/history/wordDiff";
import { copy } from "../src/copy";
import type { ChapterHistory, EditorLineageState, HistoryItem, VersionRow, VersionText } from "../src/api/types";
import { working, binderChapter, head, ok } from "./d20Fixtures";
import { histA, histB } from "./historyFixtures";
import { K, K1, K2, kChoices, kIds, storedPath, storedReply, source, part, root, assertUnmarkedNode } from "./diffFixtures";
import { openDraft, recordEditor, liveView } from "./d20Ui";
import { deferred, mockBinderApi as mockApi, treeA, chaptersPath } from "./helpers";

vi.mock("../src/editor/Editor",async original=>{
  const {Editor}=await original<typeof import("../src/editor/Editor")>();
  return {Editor:(props:Parameters<typeof Editor>[0])=><Editor {...props} onReady={view=>{recordEditor(view);props.onReady?.(view);}}/>};
});
vi.mock("../src/history/historyFormat",async original=>{
  const formats=await original<typeof import("../src/history/historyFormat")>();
  return {...formats,formatVersionDate:(at:string,zone="UTC")=>formats.formatVersionDate(at,zone)};
});
function version(row:HistoryItem):VersionRow {
  const {at,word_count,...fields}=row;return fields;
}
test("AXB-0202 AC2 real Shell one failed derivation retains exact texts, no I/O, and Swap recovers",async()=>{
  const [idA,idB]=kIds;
  const a:HistoryItem={...histA,...kChoices.find(c=>c.id===idA)!,parent_version:null,word_count:6};
  const b:HistoryItem={...histB,...kChoices.find(c=>c.id===idB)!,parent_version:idA,word_count:6};
  const history:ChapterHistory={chapter:K,active_version_id:idB,versions:[b,a]};
  const state:EditorLineageState={...working,chapter:K,version:{...version(b),content:K2},active_version_id:idB,
    blocks:[{ordinal:1,kind:"paragraph",text:K2,block_uid:"b_000000000001",hash:"0".repeat(64)}],
    scenes:[{ordinal:1,fingerprint:"0".repeat(64),first_block:1,last_block:1,pov_hint:null,location_hint:null,time_hint:null,time_mode:"linear"}],
    draft:{...working.draft!,base_version:idB},editor_document:null,paragraph_lineage:null};
  const preview:VersionText={chapter:K,version:version(a),blocks:[{ordinal:1,kind:"paragraph",text:K1}]};
  const path="/api/chapters/"+K.id;
  const aRead=deferred<ReturnType<typeof ok>>(),bRead=deferred<ReturnType<typeof ok>>();
  const pending=new Set<string>();
  const held=(id:string,read:typeof aRead)=>async()=>{pending.add(id);try{return await read.promise;}finally{pending.delete(id);}};
  const {calls}=mockApi([
    {method:"GET",path:chaptersPath,reply:ok({chapters:[{...binderChapter,...K,version_id:idB,active_version_id:idB}]})},
    {method:"GET",path:path+"/working-state?view=editor-lineage",reply:ok(state)},
    {method:"GET",path:path+"/history",reply:ok(history)},
    {method:"GET",path:path+"/versions/"+idA,reply:ok(preview)},
    {method:"GET",path:storedPath(K.id,idA),reply:held(idA,aRead)},
    {method:"GET",path:storedPath(K.id,idB),reply:held(idB,bRead)},
  ]);
  const output=["log","info","warn","error","debug"].map(name=>vi.spyOn(console,name as "log"|"info"|"warn"|"error"|"debug").mockImplementation(()=>{}));
  const added=vi.spyOn(window,"addEventListener"),removed=vi.spyOn(window,"removeEventListener");
  const spy=vi.spyOn(wordDiff,"diffWordTokens").mockImplementationOnce(()=>{throw new Error("isolated marking failure");});
  const ui=render(<Shell tree={treeA}/>);
  let fake=false;
  try{
    const view=await openDraft(ui.container),doc=view.state.doc;
    fireEvent.click(part(ui.container,"history-door"));
    await waitFor(()=>expect(ui.container.querySelector('[data-version-id="'+idA+'"] [data-part="version-open"]')).toBeInTheDocument());
    fireEvent.click(ui.container.querySelector('[data-version-id="'+idA+'"] [data-part="version-open"]')!);
    const compare=await screen.findByRole("button",{name:"Compare"});
    fireEvent.click(compare);
    await waitFor(()=>expect(pending.size).toBe(2));
    expect(root(ui.container)).toHaveAttribute("data-state","loading");
    expect(root(ui.container)).not.toHaveAttribute("data-diff");expect(spy).not.toHaveBeenCalled();
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","setInterval","clearInterval"]});fake=true;
    await act(async()=>{aRead.resolve(storedReply(K.id,idA,K1));bRead.resolve(storedReply(K.id,idB,K2));});
    const page=root(ui.container);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(page).toHaveAttribute("data-diff","failed");
    expect(part(page,"diff-summary").textContent).toBe(copy["compare.diffFailed"]);
    assertUnmarkedNode("A",K1);assertUnmarkedNode("B",K2);
    expect(page.querySelector('[data-part="change-run"],[data-part="previous-change"],[data-part="next-change"],[data-part="change-position"]')).toBeNull();
    expect(calls.filter(c=>c.path.endsWith("/text")).map(c=>c.path)).toEqual([storedPath(K.id,idA),storedPath(K.id,idB)]);
    expect(pending.size).toBe(0);const total=calls.length;
    spy.mockRestore();
    fireEvent.click(part(page,"swap"));
    expect(page).toHaveAttribute("data-diff","changes");
    expect(source("A").textContent).toBe(K2);expect(source("B").textContent).toBe(K1);
    expect(source("A").querySelectorAll('mark[data-part="change-run"]')).toHaveLength(2);
    expect(source("B").querySelectorAll('mark[data-part="change-run"]')).toHaveLength(2);
    expect(calls).toHaveLength(total);expect(calls.every(c=>c.method==="GET")).toBe(true);
    const listeners=added.mock.calls.filter(c=>c[0]==="keydown");
    expect(listeners.length).toBeGreaterThan(0);
    fireEvent.click(part(ui.container,"compare-back"));
    expect(liveView(ui.container)).toBe(view);expect(view.state.doc).toBe(doc);expect(doc.textContent).toBe(head);expect(view.dom).toHaveFocus();
    expect(root(ui.container)).toBeNull();expect(calls).toHaveLength(total);
    ui.unmount();
    for(const [,listener] of listeners)expect(removed.mock.calls.some(c=>c[0]==="keydown"&&c[1]===listener)).toBe(true);
    expect(pending.size).toBe(0);
    // Let already queued React/DOM-observer cleanup callbacks settle after unmount.
    // No callback may launch another request or leave a pending timer/listener.
    await vi.runOnlyPendingTimersAsync();
    expect(vi.getTimerCount()).toBe(0);expect(calls).toHaveLength(total);expect(pending.size).toBe(0);
    for(const [,listener] of added.mock.calls.filter(c=>c[0]==="keydown"))expect(removed.mock.calls.some(c=>c[0]==="keydown"&&c[1]===listener)).toBe(true);
    for(const log of output)for(const args of log.mock.calls){
      const message=args.map(String).join(" ");
      expect(message.includes(K1)||message.includes(K2)||message.includes(head)).toBe(false);
    }
  } finally {
    spy.mockRestore();aRead.resolve(storedReply(K.id,idA,K1));bRead.resolve(storedReply(K.id,idB,K2));
    ui.unmount();if(fake)vi.useRealTimers();added.mockRestore();removed.mockRestore();for(const log of output)log.mockRestore();
  }
});
