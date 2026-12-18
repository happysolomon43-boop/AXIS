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
import snapshotsCss from "../src/history/snapshots.css?raw";
import lifecycleCss from "../src/history/snapshot-lifecycle.css?raw";
import historyCss from "../src/history/history.css?raw";
import {historyColors} from "./historyFixtures";
type Hash = {update(value:string):Hash;digest(encoding:"hex"):string};
async function blob(s:string){
  const moduleName: string = "node:crypto";
  const {createHash} = await import(/* @vite-ignore */ moduleName) as {createHash(algorithm:string):Hash};
  return createHash("sha1").update("blob "+new TextEncoder().encode(s).length+"\0").update(s).digest("hex");
}
test("AXB-0220 AC1: pinned drawing bytes and exact append only",async()=>{
  const d57Suffix = `
.ax-history [data-part="snapshot-name"][data-name-settle="true"] {
  animation: ax-history-name-settle var(--ax-dur-chip) var(--ax-ease-state);
}
@keyframes ax-history-name-settle {
  from { background-color: var(--ax-tint-hover); }
  to { background-color: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .ax-history [data-part="snapshot-name"][data-name-settle="true"] {
    animation: none;
    background-color: transparent;
  }
}
@media (forced-colors: active) {
  .ax-history [data-part="snapshot-name"][data-name-settle="true"] {
    animation: none;
    background-color: transparent;
  }
}
`;
  expect(snapshotsCss.endsWith(d57Suffix)).toBe(true);
  expect(await blob(snapshotsCss.slice(0,-d57Suffix.length))).toBe("43f1dd63e538941e3383404a845a1e5a1774d555");
  expect(await blob(lifecycleCss)).toBe("dfdb11af3dd123dc449167576118c87a6eb4d7ed");
  const suffix='\n[data-surface="history"] .ax-history__open:not([aria-expanded="true"]):is(:hover,:active) :is(.ax-history__date,.ax-history__words,.ax-history__in-book) {\n  color: var(--ax-color-text-primary);\n}\n';
  const split=historyCss.indexOf("\n.ax-history__checkpoint-day {");expect(split).toBeGreaterThan(0);
  const current=historyCss.slice(0,split);expect(current.endsWith(suffix)).toBe(true);
  expect(await blob(current.slice(0,-suffix.length))).toBe("1f7dcd66d9d14633a50c52f02b5736116819808b");
});
test("AXB-0220 AC1: same native row, automatic origin, local form and pending/settled feedback",async()=>{
  const held=deferred<ReturnType<typeof reply>>();
  const ui=mount((_,n)=>reply(history(n===0?checkpoint:renamed)),reply(removal),()=>held.promise);
  await ui.ready();ui.reveal();const row=ui.row(),open=row.querySelector<HTMLElement>('[data-part="version-open"]')!;
  expect(open.tagName).toBe("BUTTON");expect(open).toHaveClass("ax-history__open");expect(open).toHaveAttribute("aria-expanded","false");
  expect([...open.children].slice(0,3).map(e=>e.getAttribute("data-part"))).toEqual(["version-date","version-source","version-words"]);
  expect(row.querySelector('[data-part="version-source"]')).toHaveTextContent("Checkpoint");
  expect(row.querySelector(".ax-history__snapshot-source")).toHaveTextContent("automatic");
  expect(row.querySelector(".ax-history__snapshot-key")).toHaveTextContent("A");expect(row.querySelector(".ax-history__snapshot-key")).toHaveAttribute("aria-hidden","true");
  await ui.remove();expect(open).toHaveAttribute("aria-expanded","true");expect(open.querySelector('[data-part="version-underline"]')).toHaveAttribute("aria-hidden","true");
  expect(ui.action()).toHaveClass("ax-button--quiet","ax-history__snapshot-action");
  expect(ui.p("snapshot-lifecycle-status")).toHaveAttribute("aria-live","polite");
  ui.edit();expect(ui.p("snapshot-name-form").tagName).toBe("FORM");expect(ui.p("snapshot-name-input")).toHaveFocus();
  expect(ui.p("snapshot-name-input")).toHaveAccessibleName("Snapshot name (optional)");
  expect(ui.p("snapshot-name-submit")).toHaveAttribute("type","submit");
  expect(ui.p("snapshot-name-cancel")).toHaveAttribute("type","button");
  fireEvent.submit(ui.p("snapshot-name-form"));expect(ui.p("snapshot-name-submit")).toHaveAttribute("aria-disabled","true");expect(ui.p("snapshot-name-submit").firstElementChild?.tagName).toBe("SPAN");
  expect(ui.p("snapshot-name-status")).toHaveAttribute("role","status");expect(ui.p("snapshot-name-status")).toHaveTextContent("Naming snapshot…");
  await act(async()=>held.resolve(reply({snapshot:replacement},201)));
  await waitFor(()=>expect(ui.p("snapshot-name-status")).toHaveTextContent("Snapshot named."));
  expect(ui.row()).toBe(row);expect(open).toHaveFocus();expect(row.querySelector(".ax-history__snapshot-key")).toHaveTextContent("A");expect(row.querySelector(".ax-history__snapshot-source")).toHaveTextContent("automatic");
  expect(ui.p("snapshot-remove-undo")).toBeNull();
});
test("AXB-0220: primary ink retains contrast on room and selected surfaces",()=>{
  const luminance=(hex:string)=>{const rgb=hex.slice(1).match(/../g)!.map(v=>parseInt(v,16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];};
  for(const {theme,room,primary,pencil} of historyColors()){
    for(const background of [room,pencil]){const values=[luminance(primary),luminance(background)].sort((a,b)=>b-a);expect((values[0]+0.05)/(values[1]+0.05),theme).toBeGreaterThanOrEqual(4.5);}
  }
});
