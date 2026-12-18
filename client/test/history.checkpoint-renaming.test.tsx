import {act,fireEvent,render,waitFor} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {History} from "../src/history/History";
import {reply} from "./d06.fixtures";
import {deferred,mockApi} from "./helpers";
import {historyPath,versionPath,versionTextB} from "./historyFixtures";
import {chapterA,named,eligible,seriesId,historyNamed,errorReply,namePath,snapshot} from "./namedCutFixtures";
import {body,live,removed,removal,path,uuid} from "./snapshotLabelFixtures";
import type {HistoryItem,ChapterHistory} from "../src/api/types";
type Handler=Parameters<typeof mockApi>[0][number];
const checkpoint:HistoryItem={...named,source:"checkpoint",word_count:2,snapshot:snapshot(named,"Before restore"),snapshot_lifecycle:live};
const unnamed:HistoryItem={...checkpoint,snapshot:null,snapshot_lifecycle:removed,can_name_snapshot:true};
const replacement=snapshot(checkpoint,"Revised checkpoint");
const replacementMarker={snapshot_id:uuid(5),state_token:uuid(6),previous_token:null};
const renamed:HistoryItem={...checkpoint,snapshot:replacement,snapshot_lifecycle:replacementMarker,can_name_snapshot:false};
const history=(item:HistoryItem):ChapterHistory=>({...historyNamed,versions:historyNamed.versions.map(v=>v.id===named.id?item:{...v,snapshot_lifecycle:null})});
const preview={...versionTextB,version:{...versionTextB.version,source:"checkpoint"},blocks:[{ordinal:1,kind:"paragraph",text:"Competing head"}]};
function mount(read:Handler["reply"],label:Handler["reply"]=reply(removal),name:Handler["reply"]=reply({snapshot:replacement},201),withSeries=true){
  const notify=vi.fn(()=>"kept" as const);
  const api=mockApi([{method:"GET",path:historyPath,reply:read},{method:"GET",path:versionPath(named.id),reply:reply(preview)},{method:"POST",path,reply:label},{method:"POST",path:namePath,reply:name}]);
  const element=(token=0,key="old")=><History key={key} chapterId={chapterA.id} seriesId={withSeries?seriesId:undefined} timeZone="UTC" onRestored={notify} refreshToken={token}/>;
  const ui=render(element());
  const p=(name:string)=>ui.container.querySelector<HTMLElement>('[data-part="'+name+'"]')!;
  const row=()=>ui.container.querySelector<HTMLElement>('[data-version-id="'+named.id+'"]')!;
  const action=()=>ui.container.querySelector<HTMLElement>('[data-target-version="'+named.id+'"]')!;
  const ready=()=>waitFor(()=>expect(p("snapshot-all")).toBeInTheDocument());
  const reveal=()=>{const member=row();if(!member.hidden)return;
    const day=[...ui.container.querySelectorAll('[data-part="checkpoint-day"]')].find(button=>button.getAttribute("aria-controls")?.split(" ").includes(member.id));
    expect(day).toBeVisible();fireEvent.click(day!);expect(member).toBeVisible();};
  const open=async()=>{await ready();reveal();fireEvent.click(row().querySelector('[data-part="version-open"]')!);await waitFor(()=>expect(p("snapshot-remove")).toBeInTheDocument());};
  const remove=async()=>{await open();p("snapshot-remove").focus();fireEvent.click(p("snapshot-remove"));await waitFor(()=>expect(p("snapshot-remove-undo")).toBeInTheDocument());};
  const edit=()=>{fireEvent.click(action());fireEvent.change(p("snapshot-name-input"),{target:{value:"Revised checkpoint"}});};
  return {...ui,...api,p,row,action,ready,reveal,open,remove,edit,notify,refresh:(token:number,key="old")=>ui.rerender(element(token,key))};
}
test("AXB-0218 AC1: remove, name and refresh the same checkpoint with one naming POST and no stale Undo",async()=>{
  const held=deferred<ReturnType<typeof reply>>();
  const ui=mount((_,n)=>reply(history(n===0?checkpoint:renamed)),reply(removal),()=>held.promise);
  await ui.open();const row=ui.row(),open=row.querySelector('[data-part="version-open"]');
  ui.p("snapshot-remove").focus();fireEvent.click(ui.p("snapshot-remove"));
  await waitFor(()=>expect(ui.action()).toBeInTheDocument());
  expect(ui.row()).toBe(row);expect(ui.p("snapshot-remove-undo")).toHaveFocus();
  ui.edit();expect(ui.p("snapshot-name-input")).toHaveFocus();
  fireEvent.submit(ui.p("snapshot-name-form"));fireEvent.submit(ui.p("snapshot-name-form"));fireEvent.click(ui.p("snapshot-remove-undo"));
  expect(ui.p("snapshot-name-input")).toHaveAttribute("readonly");
  expect(ui.p("snapshot-name-submit")).toHaveAttribute("aria-disabled","true");
  expect(ui.calls.filter(c=>c.method==="POST").map(c=>c.body)).toEqual([body,{kind:"snapshot",chapter_id:chapterA.id,version_id:named.id,name:"Revised checkpoint"}]);
  await act(async()=>held.resolve(reply({snapshot:replacement},201)));
  await waitFor(()=>expect(ui.p("snapshot-name-status")).toHaveTextContent("Snapshot named."));
  expect(ui.p("snapshot-remove-undo")).toBeNull();expect(ui.row()).toBe(row);expect(open).toHaveFocus();
  fireEvent.click(ui.p("snapshot-named"));expect(ui.row()).toBe(row);expect(ui.p("snapshot-name")).toHaveTextContent("Revised checkpoint");
  expect(ui.calls.map(c=>c.path)).toEqual([historyPath,versionPath(named.id),path,namePath,historyPath]);expect(ui.notify).not.toHaveBeenCalled();
});
test("AXB-0218 AC2: stale read and failed refresh do not restore old Undo",async()=>{
  const stale=deferred<ReturnType<typeof reply>>(),held=deferred<ReturnType<typeof reply>>();
  const ui=mount((_,n)=>n===0?reply(history(checkpoint)):n===1?stale.promise:errorReply(500,"internal"),reply(removal),()=>held.promise);
  await ui.remove();ui.refresh(1);await waitFor(()=>expect(ui.calls.filter(c=>c.path===historyPath)).toHaveLength(2));
  ui.edit();fireEvent.submit(ui.p("snapshot-name-form"));fireEvent.submit(ui.p("snapshot-name-form"));fireEvent.click(ui.p("snapshot-remove-undo"));
  await act(async()=>held.resolve(reply({snapshot:replacement},201)));
  await waitFor(()=>expect(ui.p("refresh-failure")).toHaveTextContent("The history could not be refreshed."));
  await act(async()=>stale.resolve(reply(history(checkpoint))));
  expect(ui.p("snapshot-remove-undo")).toBeNull();expect(ui.p("snapshot-name")).toHaveTextContent("Revised checkpoint");
  expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(2);
});
test("AXB-0218 AC2: unknown Remove blocks another eligible row synchronously and keeps focus",async()=>{
  const held=deferred<ReturnType<typeof reply>>();
  const ui=mount((_,n)=>n===0?reply(history(checkpoint)):reply(history({...checkpoint,snapshot_lifecycle:undefined})),()=>held.promise);
  await ui.open();fireEvent.click(ui.p("snapshot-remove"));
  const another=ui.container.querySelector<HTMLElement>('[data-target-version="'+eligible.id+'"]')!;
  another.focus();expect(another).toHaveAttribute("aria-disabled","true");fireEvent.click(another);expect(ui.p("snapshot-name-form")).toBeNull();
  await act(async()=>held.resolve(errorReply(500,"internal")));
  await waitFor(()=>expect(ui.p("snapshot-lifecycle-check")).toBeInTheDocument());
  expect(another).toHaveAttribute("aria-disabled","true");fireEvent.click(another);expect(another).toHaveFocus();
  expect(ui.p("snapshot-name-form")).toBeNull();expect(ui.calls.filter(c=>c.method==="POST")).toHaveLength(1);
});
test.each(["winner","removed","unknown"] as const)("AXB-0218 AC3: authoritative settlement %s",async kind=>{
  const held=deferred<ReturnType<typeof reply>>(),settle=deferred<ReturnType<typeof reply>>();
  const ui=mount((_,n)=>n===0?reply(history(checkpoint)):settle.promise,reply(removal),()=>held.promise);
  await ui.remove();ui.edit();ui.p("snapshot-name-submit").focus();fireEvent.submit(ui.p("snapshot-name-form"));
  await act(async()=>held.resolve(errorReply(500,"internal")));
  const newer={...unnamed,snapshot_lifecycle:{...replacementMarker,state_token:uuid(7)}};
  await act(async()=>settle.resolve(reply(history(kind==="winner"?renamed:kind==="removed"?newer:{...unnamed,snapshot_lifecycle:undefined}))));
  expect(ui.p("snapshot-name-input")).toHaveValue("Revised checkpoint");
  if(kind==="winner"){
    expect(ui.p("snapshot-name-status")).toHaveTextContent("This version is named.");expect(ui.p("snapshot-name-input")).toHaveAttribute("readonly");expect(ui.p("snapshot-name-cancel")).toHaveFocus();
  }else{
    expect(ui.p("snapshot-name-failure")).toHaveTextContent("The snapshot could not be named.");expect(ui.p("snapshot-name-input")).toHaveFocus();expect(ui.p("snapshot-name-input")).not.toHaveAttribute("readonly");
  }
  if(kind==="unknown")expect(ui.p("snapshot-remove-undo")).toBeInTheDocument();else expect(ui.p("snapshot-remove-undo")).toBeNull();
  expect(ui.calls.filter(c=>c.path===namePath)).toHaveLength(1);
});
test("AXB-0218 AC3: disposed naming attempt cannot act on replacement mount",async()=>{
  const held=deferred<ReturnType<typeof reply>>();
  const ui=mount(reply(history(checkpoint)),reply(removal),()=>held.promise);
  await ui.remove();ui.edit();fireEvent.submit(ui.p("snapshot-name-form"));ui.refresh(0,"new");await ui.ready();
  await act(async()=>held.resolve(errorReply(500,"internal")));
  expect(ui.p("snapshot-name-form")).toBeNull();expect(ui.p("snapshot-remove-undo")).toBeNull();expect(ui.p("snapshot-name")).toHaveTextContent("Before restore");
  expect(ui.calls.filter(c=>c.path===historyPath)).toHaveLength(2);
});
test("AXB-0218 AC4: only served eligibility exposes action; newest Named fallback and native Cancel",async()=>{
  for(const item of [checkpoint,{...unnamed,can_name_snapshot:false},{...unnamed,can_name_snapshot:undefined}]){
    const ui=mount(reply(history(item)));await ui.ready();expect(ui.action()).toBeNull();ui.unmount();
  }
  const noSeries=mount(reply(history(unnamed)),reply(removal),reply({snapshot:replacement},201),false);await noSeries.ready();expect(noSeries.action()).toBeNull();noSeries.unmount();
  const ui=mount(reply(history(unnamed)));await ui.ready();ui.reveal();expect(ui.action()).toHaveAttribute("aria-label","Name this version, version 2");
  ui.action().focus();fireEvent.click(ui.action());expect(ui.p("snapshot-name-input")).toHaveFocus();fireEvent.click(ui.p("snapshot-name-cancel"));expect(ui.action()).toHaveFocus();
  fireEvent.click(ui.p("snapshot-named"));expect(ui.action()).toBeNull();expect(ui.p("snapshot-empty")).toHaveTextContent("No snapshots yet.");expect(ui.p("snapshot-name-action")).toHaveAttribute("data-target-version",eligible.id);
  expect(ui.calls).toHaveLength(1);
});
