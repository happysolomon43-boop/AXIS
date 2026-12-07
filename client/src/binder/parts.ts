import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getPartCatalogue, changePartCatalogue } from "../api/endpoints";
import { ApiError } from "../api/http";
import type { ChapterRange, PartCatalogue, PartChange, PartRow } from "../api/types";
import { exactObject, normalizedPartName } from "../api/validation";
import { copy } from "../copy";

type Phase = "idle"|"loading"|"ready"|"failed"|"changed"|"writing"|"unconfirmed";
type Kind = "create"|"rename";
type Draft = {kind:Kind; partId?:string; value:string};
type Form = Draft & {token:string; range?:ChapterRange; origin:HTMLElement|null; invalid:boolean; invalidated:boolean};
type State = {phase:Phase; catalogue:PartCatalogue|null; message:string; alert:boolean; vectorChanged:boolean; form:Form|null; retained:Draft|null};
type Options = {bookId:string; seriesId:string; ownerId:string; active:boolean; ids:string[]|null; busy:boolean; isBusy:()=>boolean;
  getRange:()=>ChapterRange|null; scopeActive:boolean; root:RefObject<HTMLLIElement>; bookToggle:RefObject<HTMLButtonElement>};
const idle = ():State=>({phase:"idle",catalogue:null,message:"",alert:false,vectorChanged:false,form:null,retained:null});
const same = (a:readonly string[]|null,b:readonly string[]|null) => a===b || !!a&&!!b&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const changed = copy["binder.parts.changed"], unconfirmed = copy["binder.parts.unconfirmed"];
const matchesRow = (a:PartRow,b:PartRow)=>a.id===b.id&&a.name===b.name&&a.first_chapter_id===b.first_chapter_id&&a.last_chapter_id===b.last_chapter_id&&a.collapsed===b.collapsed;
const rowList = (a:PartRow[],b:PartRow[])=>a.length===b.length&&a.every((row,i)=>matchesRow(row,b[i]));
function expectedResult(before:PartCatalogue, after:PartCatalogue, change:PartChange):string|null {
  if(after.token===before.token || !same(before.chapter_ids,after.chapter_ids))return null;
  if(change.action==="create"){
    const added=after.parts.filter(p=>!before.parts.some(x=>x.id===p.id));
    if(added.length!==1||!rowList(before.parts,after.parts.filter(p=>p.id!==added[0].id)))return null;
    const p=added[0];
    return p.name===change.name&&p.first_chapter_id===change.first_chapter_id&&p.last_chapter_id===change.last_chapter_id&&!p.collapsed?p.id:null;
  }
  const old=before.parts.find(p=>p.id===change.part_id);
  if(!old)return null;
  const wanted=change.action==="ungroup"?before.parts.filter(p=>p.id!==old.id):
    before.parts.map(p=>p.id!==old.id?p:change.action==="rename"?{...p,name:change.name}:{...p,collapsed:change.collapsed});
  return rowList(wanted,after.parts)?old.id:null;
}
function refusal(e:unknown):"changed"|"refused"|"unconfirmed"{
  if(!(e instanceof ApiError))return "unconfirmed";
  const {status,code,message,details}=e;
  if(status===409&&code==="binder_group_conflict"&&message==="Part change could not be applied"&&exactObject(details,["reason"])&&
      typeof details.reason==="string"&&["catalogue_changed","overlap","invalid_bounds"].includes(details.reason))return "changed";
  if(status===404&&code==="not_found"&&details===null&&["Book not found","Chapter not found","Part not found"].includes(message))return "changed";
  if(status===400&&code==="validation_failed"&&((message==="Request could not be parsed"&&details===null)||
      (message==="Request validation failed"&&exactObject(details,["errors"])&&Array.isArray(details.errors)&&
      details.errors.every(x=>exactObject(x,["path","message"])&&typeof x.path==="string"&&typeof x.message==="string"))))return "refused";
  if(details===null&&((status===401&&code==="auth_required"&&message==="Missing or invalid X-Axis-User header")||
      (status===413&&code==="payload_too_large"&&message==="Request body too large")||
      (status===415&&code==="unsupported_media_type"&&message==="Content-Type must be application/json")))return "refused";
  return "unconfirmed";
}
const draftOf=(form:Form|null):Draft|null=>form?{kind:form.kind,partId:form.partId,value:form.value}:null;
function confirmed(opts:Options,cat:PartCatalogue):ChapterRange|null {
  const range=opts.getRange();
  if(!range||range.scope.books.length!==1||range.scope.books[0]!==opts.bookId||!range.scope.chapters)return null;
  const {from,to}=range.scope.chapters, i=cat.chapter_ids.indexOf(from), j=cat.chapter_ids.indexOf(to);
  return i>=0&&j>=i&&same(range.chapter_ids,cat.chapter_ids.slice(i,j+1))?range:null;
}
function overlaps(cat:PartCatalogue,range:ChapterRange){
  const i=cat.chapter_ids.indexOf(range.scope.chapters.from), j=cat.chapter_ids.indexOf(range.scope.chapters.to);
  return cat.parts.some(p=>cat.chapter_ids.indexOf(p.first_chapter_id)<=j&&cat.chapter_ids.indexOf(p.last_chapter_id)>=i);
}
function sameRange(a:ChapterRange|undefined,b:ChapterRange|null){
  return !!a&&!!b&&a.scope.books[0]===b.scope.books[0]&&a.scope.chapters.from===b.scope.chapters.from&&a.scope.chapters.to===b.scope.chapters.to&&same(a.chapter_ids,b.chapter_ids);
}
export function usePartCatalogue(options:Options){
  const opts=useRef(options);opts.current=options;
  const [state,setState]=useState<State>(idle);
  const current=useRef(state);
  const lifetime=useRef({key:"",generation:0,attempt:0,started:false,ids:null as string[]|null});
  const mounted=useRef(false);
  const pendingFocus=useRef<{origin:HTMLElement|null; target:string; partId?:string}|null>(null);
  const lastFocus=useRef<HTMLElement|null>(null);
  const update=(patch:Partial<State>)=>{current.current={...current.current,...patch};setState(current.current);};
  const identity=(o:Options)=>JSON.stringify([o.seriesId,o.ownerId,o.bookId,o.active]);
  const live=()=>mounted.current&&opts.current.active&&lifetime.current.key===identity(opts.current);
  const usable=(s=current.current)=>live()&&opts.current.ids!==null&&s.catalogue!==null&&same(s.catalogue.chapter_ids,opts.current.ids);
  const busy=()=>opts.current.isBusy();
  function focus(target:string,partId?:string,origin:HTMLElement|null=document.activeElement instanceof HTMLElement?document.activeElement:null){
    pendingFocus.current={origin,target,partId};
  }
  function settleFocus(target:string,partId?:string,includeForm=true){
    const root=opts.current.root.current, el=document.activeElement;
    if(el instanceof HTMLElement&&root?.contains(el)&&el.closest(includeForm?'[data-part="part"],[data-part="part-form"],[data-part="part-create"]':'[data-part="part"],[data-part="part-create"]'))focus(target,partId,el);
  }
  function statusFor(cat:PartCatalogue){return copy["binder.parts.count"](cat.parts.length);}
  function clearForm(restore:boolean){
    const form=current.current.form;
    if(!form)return;
    if(restore){const target=form.origin?.isConnected?form.origin:opts.current.bookToggle.current;target?.focus();}
    update({form:null});
  }
  function lose(phase:"changed"|"unconfirmed",vectorChanged:boolean,retain:boolean){
    const s=current.current;
    if(s.form&&retain){settleFocus("refresh");update({phase,catalogue:null,alert:true,message:phase==="changed"?changed:unconfirmed,
      vectorChanged,retained:draftOf(s.form),form:null});}
    else{settleFocus("refresh",undefined,false);update({phase,catalogue:null,alert:true,message:phase==="changed"?changed:unconfirmed,vectorChanged,
      form:s.form?{...s.form,invalidated:true}:null});}
  }
  async function read(){
    if(!live()||opts.current.ids===null)return;
    const l=lifetime.current, gen=l.generation, attempt=++l.attempt, bookId=opts.current.bookId;
    l.started=true;
    update({phase:"loading",catalogue:null,message:copy["binder.parts.loading"],alert:false,vectorChanged:false});
    try{
      const cat=await getPartCatalogue(bookId);
      if(!live()||l.generation!==gen||l.attempt!==attempt)return;
      if(!opts.current.ids||!same(cat.chapter_ids,opts.current.ids)){lose("changed",true,false);return;}
      update({phase:"ready",catalogue:cat,message:statusFor(cat),alert:false,vectorChanged:false});
    }catch{
      if(!live()||l.generation!==gen||l.attempt!==attempt)return;
      if(!opts.current.ids){lose("changed",true,false);return;}
      settleFocus("refresh");update({phase:"failed",catalogue:null,message:copy["binder.parts.failed"],alert:true});
    }
  }
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;lifetime.current.generation++;lifetime.current.attempt++;};},[]);
  useLayoutEffect(()=>{
    const l=lifetime.current, key=identity(options);
    if(l.key!==key){
      l.key=key;l.generation++;l.attempt++;l.started=false;l.ids=null;pendingFocus.current=null;lastFocus.current=null;
      current.current=idle();setState(current.current);
    }
    if(!options.active)return;
    if(options.ids!==null){
      const prior=l.ids;
      l.ids=[...options.ids];
      if(prior!==null&&!same(prior,options.ids)){
        l.attempt++;
        lose(current.current.phase==="writing"?"unconfirmed":"changed",true,current.current.phase==="writing");
      }
      if(!l.started)void read();
    }
  },[options.seriesId,options.ownerId,options.bookId,options.active,options.ids===null?null:JSON.stringify(options.ids)]);
  useLayoutEffect(()=>{
    const s=current.current, f=s.form;
    if(options.ids!==null&&f&&s.phase!=="writing"&&!f.invalidated&&(!usable(s)||f.token!==s.catalogue?.token||
        (f.kind==="create"&&!sameRange(f.range,s.catalogue?confirmed(opts.current,s.catalogue):null))||
        (f.kind==="rename"&&!s.catalogue?.parts.some(p=>p.id===f.partId))))
      update({form:{...f,invalidated:true}});
  });
  useLayoutEffect(()=>{
    const root=options.root.current;
    if(!root)return;
    function track(e:FocusEvent){
      const target=e.target;
      if(target instanceof HTMLElement&&root!.contains(target)&&target.closest('[data-part="parts"],[data-part="part"]'))lastFocus.current=target;
      else if(target!==document.body)lastFocus.current=null;
    }
    document.addEventListener("focusin",track);
    return()=>document.removeEventListener("focusin",track);
  },[options.root]);
  useLayoutEffect(()=>{
    const f=pendingFocus.current;pendingFocus.current=null;
    if(!live()||!options.ids)return;
    const root=options.root.current;
    if(f&&(document.activeElement===f.origin||document.activeElement===document.body)){
      const target=f.target==="input"?root?.querySelector<HTMLElement>('[data-part="part-name"]'):
        f.target==="refresh"?root?.querySelector<HTMLElement>('[data-part="parts-refresh"]'):
        f.target==="part"?Array.from(root?.querySelectorAll<HTMLElement>('[data-part="part"]')??[]).find(el=>el.dataset.partId===f.partId)?.querySelector<HTMLElement>('[data-part="part-toggle"]'):
        null;
      (target??options.bookToggle.current)?.focus();
    }else if(state.phase!=="loading"&&lastFocus.current&&!lastFocus.current.isConnected&&document.activeElement===document.body){
      (root?.querySelector<HTMLElement>('[data-part="parts-refresh"]')??options.bookToggle.current)?.focus();
      lastFocus.current=null;
    }
  });
  const ready=()=>current.current.phase==="ready"&&usable();
  function retainedReason(kind:Kind,partId?:string){
    const r=current.current.retained;
    return r&&(r.kind!==kind||r.partId!==partId)?copy["binder.parts.discardFirst"]:null;
  }
  function createReason(){
    const s=current.current;
    if((s.phase!=="ready"&&s.phase!=="writing")||!usable(s)||busy()||s.form||s.phase==="writing")return copy["binder.parts.busy"];
    const r=retainedReason("create");
    if(r)return r;
    const range=confirmed(opts.current,s.catalogue!);
    if(!range)return copy["binder.parts.missingRange"];
    return overlaps(s.catalogue!,range)?copy["binder.parts.overlap"]:null;
  }
  function partReason(partId:string,action:"rename"|"ungroup"|"set_collapsed"){
    const s=current.current;
    if(!ready()||busy()||s.form||!s.catalogue?.parts.some(p=>p.id===partId))return copy["binder.parts.busy"];
    if(action==="set_collapsed"&&opts.current.scopeActive)return copy["binder.parts.clearScope"];
    return action==="rename"?retainedReason("rename",partId):null;
  }
  function open(kind:Kind,partId?:string,originElement?:HTMLElement){
    if(kind==="create"?createReason():!partId||partReason(partId,"rename"))return;
    const s=current.current, cat=s.catalogue!, retained=s.retained;
    const range=kind==="create"?confirmed(opts.current,cat):null;
    const origin=originElement??(document.activeElement instanceof HTMLElement?document.activeElement:null);
    focus("input");
    update({form:{kind,partId,token:cat.token,value:retained?retained.value:kind==="create"?"":cat.parts.find(p=>p.id===partId)!.name,
      range:range?{scope:{books:[range.scope.books[0]],chapters:{...range.scope.chapters}},chapter_ids:[...range.chapter_ids]}:undefined,
      origin,invalid:false,invalidated:false},retained:null,message:statusFor(cat),alert:false});
  }
  async function write(change:PartChange){
    const s=current.current;
    if(!ready()||busy()||!s.catalogue||change.base_token!==s.catalogue.token)return;
    const cat=s.catalogue,l=lifetime.current,gen=l.generation,attempt=++l.attempt;
    update({phase:"writing",message:copy["binder.parts.writing"],alert:false});
    try{
      const after=await changePartCatalogue(opts.current.bookId,change);
      if(!live()||l.generation!==gen||l.attempt!==attempt)return;
      const id=expectedResult(cat,after,change);
      if(!opts.current.ids||!same(after.chapter_ids,opts.current.ids)||!id){lose("unconfirmed",false,true);return;}
      const form=current.current.form, active=document.activeElement;
      if(form&&active instanceof HTMLElement&&opts.current.root.current?.querySelector('[data-part="part-form"]')?.contains(active))
        focus("part",id,active);
      if(change.action==="ungroup"&&active instanceof HTMLElement&&active.closest('[data-part="part"]')?.getAttribute("data-part-id")===id)focus("book",id,active);
      const message=change.action==="create"?copy["binder.parts.created"]:change.action==="rename"?copy["binder.parts.renamed"]:
        change.action==="ungroup"?copy["binder.parts.ungrouped"]:change.collapsed?copy["binder.parts.collapsed"]:copy["binder.parts.expanded"];
      update({phase:"ready",catalogue:after,message,alert:false,form:null,vectorChanged:false});
    }catch(e){
      if(!live()||l.generation!==gen||l.attempt!==attempt)return;
      if(!opts.current.ids){lose("unconfirmed",false,true);return;}
      const result=refusal(e);
      if(result==="refused")update({phase:"ready",catalogue:cat,message:copy["binder.parts.refused"],alert:true});
      else lose(result,false,true);
    }
  }
  function apply(){
    const s=current.current,f=s.form;
    if(!f||f.invalidated||!ready()||busy()||!s.catalogue)return;
    const cat=s.catalogue;
    if(f.token!==cat.token||(f.kind==="create"&&(!sameRange(f.range,confirmed(opts.current,cat))||overlaps(cat,f.range!)))||
        (f.kind==="rename"&&!cat.parts.some(p=>p.id===f.partId))){
      update({form:{...f,invalidated:true}});return;
    }
    const name=normalizedPartName(f.value);
    if(name===null){opts.current.root.current?.querySelector<HTMLElement>('[data-part="part-name"]')?.focus();update({form:{...f,invalid:true}});return;}
    if(f.kind==="rename"&&cat.parts.find(p=>p.id===f.partId)?.name===name){clearForm(true);return;}
    if(f.kind==="create")void write({base_token:f.token,action:"create",name,first_chapter_id:f.range!.scope.chapters.from,last_chapter_id:f.range!.scope.chapters.to});
    else void write({base_token:f.token,action:"rename",part_id:f.partId!,name});
  }
  function act(partId:string,action:"ungroup"|"set_collapsed"){
    if(partReason(partId,action))return;
    const cat=current.current.catalogue!,p=cat.parts.find(x=>x.id===partId)!;
    void write(action==="ungroup"?{base_token:cat.token,action,part_id:partId}:{base_token:cat.token,action,part_id:partId,collapsed:!p.collapsed});
  }
  const admitted=options.active&&options.ids!==null&&lifetime.current.key===identity(options)&&
    (state.phase==="ready"||state.phase==="writing")&&state.catalogue&&same(state.catalogue.chapter_ids,options.ids)?state.catalogue:null;
  const refreshAllowed=()=>live()&&opts.current.ids!==null&&!current.current.form&&["ready","failed","changed","unconfirmed"].includes(current.current.phase);
  return {state: options.active&&lifetime.current.key===identity(options)?state:idle(),catalogue:admitted,
    scopeActive:options.scopeActive,busy:options.busy,createReason:createReason(),partReason,openCreate:(origin?:HTMLElement)=>open("create",undefined,origin),openRename:(id:string,origin?:HTMLElement)=>open("rename",id,origin),
    refresh:()=>{if(refreshAllowed())void read();},refreshAllowed:refreshAllowed(),
    canRefreshChapters:()=>live()&&opts.current.ids!==null&&current.current.phase==="changed"&&current.current.vectorChanged&&!current.current.form,
    apply,cancel:()=>{if(current.current.phase!=="writing")clearForm(true);},
    edit:(value:string)=>{const f=current.current.form;if(f&&current.current.phase!=="writing")update({form:{...f,value,invalid:false}});},
    discard:()=>{if(current.current.phase!=="writing"&&current.current.retained)update({retained:null});},
    toggle:(id:string)=>act(id,"set_collapsed"),ungroup:(id:string)=>act(id,"ungroup")};
}
export type PartController=ReturnType<typeof usePartCatalogue>;
