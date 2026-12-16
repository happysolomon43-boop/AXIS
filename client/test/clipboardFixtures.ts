import {act} from "@testing-library/react";
import {TextSelection} from "prosemirror-state";
import type {EditorView} from "prosemirror-view";
import type {EditorDocument,ParagraphLineageRecord} from "../src/api/types";
import {COPY_MIME,CUT_MIME} from "../src/editor/paragraphClipboard";
import {canonicalLineage,type LineageMap} from "../src/editor/paragraphLineage";
import {stored} from "./lineageFixtures";
export const O="b_000000000002",U="b_000000000003",X="b_000000000004";
export const P="dp_00000000-0000-4000-8000-000000000001",Q="dp_00000000-0000-4000-8000-000000000002",R="dp_00000000-0000-4000-8000-000000000003";
const J="dp_00000000-0000-4000-8000-000000000005",S="dp_00000000-0000-4000-8000-000000000004";
export const T="10000000-0000-4000-8000-000000000001",T2="10000000-0000-4000-8000-000000000002";
export const para=(text:string,paragraph_id:string)=>({kind:"paragraph" as const,text,paragraph_id});
export const A=para("Alpha.",X),River=para("River.",O),Mere=para("Mere.",P),B=para("Brook.",U);
export const D0:EditorDocument=[A,River,Mere,B],D1:EditorDocument=[A,B],D2:EditorDocument=[A,B,River,Mere];
export const L0:ParagraphLineageRecord[]=[{kind:"merge",old_id:J,new_id:O},{kind:"split",old_id:S,new_id:P}];
export const raw=(doc:EditorDocument)=>doc.map(n=>n.text).filter(Boolean).join("\n\n");
export const head=(doc=D0,revision=1,lineage:ParagraphLineageRecord[]|null=L0)=>stored(doc,raw(doc),revision,lineage);
export class ClipboardDouble{
  private values=new Map<string,string>();
  fail:string|null=null;
  get types(){return Object.freeze([...this.values.keys()]);}
  getData(type:string){return this.values.get(type)??"";}
  setData(type:string,value:string){
    if(type===this.fail||!["text/plain","text/html",CUT_MIME,COPY_MIME].includes(type)||value.length>1_000_000)throw Error("clipboard write refused");
    this.values.set(type,value);
  }
  clearData(){this.values.clear();}
}
export function gesture(view:EditorView,type:"cut"|"copy"|"paste",data:ClipboardDouble){
  const event=new Event(type,{bubbles:true,cancelable:true});
  Object.defineProperty(event,"clipboardData",{value:data});
  act(()=>view.dom.dispatchEvent(event));
  return event;
}
export function start(view:EditorView,index:number){
  let pos=0;for(let i=0;i<index;i++)pos+=view.state.doc.child(i).nodeSize;
  return pos+1;
}
export function end(view:EditorView,index:number){return start(view,index)+view.state.doc.child(index).content.size;}
export function select(view:EditorView,anchor:number,head=anchor){
  act(()=>view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,anchor,head))));
}
export function cutRun(view:EditorView,data=new ClipboardDouble()){
  select(view,start(view,1),end(view,2));gesture(view,"cut",data);return data;
}
export function moveRun(view:EditorView){
  const data=cutRun(view);select(view,end(view,1));gesture(view,"paste",data);return data;
}

export function readLineage(view:EditorView):ParagraphLineageRecord[]{
  const maps=view.state.plugins.map(p=>p.getState(view.state)).filter(v=>v instanceof Map);
  if(maps.length!==1)throw Error("Expected the mounted identity plugin state");
  return canonicalLineage(maps[0] as LineageMap);
}
