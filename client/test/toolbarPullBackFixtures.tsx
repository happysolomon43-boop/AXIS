import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,vi} from "vitest";
import type {EditorView} from "prosemirror-view";
import {Shell} from "../src/shell/Shell";
import {A,V,V2,detail,head,nextDetail,nextHead,tree,list,landed,listPath,pullPath,success,part,chapterPath,draftPath,meta,inBook,revised,rowA} from "./d18Fixtures";
import {editorWorkingState,workingPath} from "./writeFixtures";
import {mockApi,revisionFixture} from "./helpers";
import {reply} from "./d06.fixtures";

const observed=vi.hoisted(()=>({view:null as EditorView|null,ready:0}));
export {observed};
vi.mock("../src/editor/Editor",async(importOriginal)=>{
  const {Editor}=await importOriginal<typeof import("../src/editor/Editor")>();
  return {Editor:(props:Parameters<typeof Editor>[0])=><Editor {...props} onReady={view=>{observed.view=view;observed.ready++;props.onReady?.(view);}}/>};
});
export const O=detail.blocks[0].block_uid,P="dp_00000000-0000-4000-8000-000000000001";
export const initial=editorWorkingState(detail,{...head,editor_document:[{kind:"paragraph",text:"River.",paragraph_id:O}],paragraph_lineage:null});
export const after=editorWorkingState(nextDetail,nextHead());
export const select=(body:unknown)=>reply(revisionFixture(body));
export const stale=reply({error:{code:"conflict",message:"Draft is out of date",details:{reason:"version",current_version:V2,current_revision:0}}},409);
export const ack=(revision:number)=>reply({chapter:rowA,base_version:V,revision,sync:inBook});
export const splitJoin=(view:EditorView)=>{
  act(()=>view.dispatch(view.state.tr.split(4)));
  act(()=>view.dispatch(view.state.tr.join(view.state.doc.firstChild!.nodeSize)));
};
export const unload=()=>{const event=new Event("beforeunload",{cancelable:true});fireEvent(window,event);return event.defaultPrevented;};
type Handler=Parameters<typeof mockApi>[0][number];
export async function mountShell(post:Handler["reply"],options:{list?:Handler["reply"];read?:Handler["reply"];put?:Handler["reply"];sync?:Handler["reply"];tree?:typeof tree}={}){
  observed.view=null;observed.ready=0;
  const {calls}=mockApi([
    {method:"GET",path:listPath,reply:options.list??((_,n)=>select(n?landed:list))},
    {method:"GET",path:workingPath(chapterPath),reply:options.read??((_,n)=>reply(n?after:initial))},
    {method:"GET",path:meta,reply:options.sync??reply({sync:revised})},
    {method:"POST",path:pullPath,reply:post},
    ...(options.put?[{method:"PUT",path:draftPath,reply:options.put}]:[]),
  ]);
  const ui=render(<Shell tree={options.tree??tree}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Open Chapter 2"}));
  await waitFor(()=>expect(part(ui.container,"draft-pull-back")).not.toBeNull());
  await waitFor(()=>expect(part(ui.container,"draft-pull-back")).toHaveAttribute("aria-disabled","false"));
  const root=ui.container.querySelector<HTMLElement>('[data-surface="draft"]')!;
  return {...ui,calls,root,view:observed.view!,part:(name:string)=>part(root,name),button:part(root,"draft-pull-back")};
}
