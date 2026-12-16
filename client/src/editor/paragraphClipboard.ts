import { Fragment, Slice, type Node } from "prosemirror-model";
import { AllSelection, NodeSelection, Selection, TextSelection, type EditorState } from "prosemirror-state";
import { closeHistory } from "prosemirror-history";
import { ParagraphAllocationError, type createParagraphIdentity } from "./paragraphIdentity";
import type { LineageChange } from "./paragraphLineage";
import { ParagraphLineageStep, canonicalLineage, checkParagraphLineage, lineageChanges, lineageMap, normalizeLineage, paragraphIds, sameLineage, sameRecord, lineageKey } from "./paragraphLineage";

import { docToEditorDocument, docToBlocks, serializeBlocks } from "./model";

export const COPY_MIME = "application/x-axis-draft-copy";
export const CUT_MIME = "application/x-axis-draft-cut";
const prefix = "axis-cut-v1:";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && value.length === 36 && uuid.test(value);
const validId = (value: unknown): value is string =>
  typeof value === "string" && ((value.length === 14 && /^b_[0-9a-f]{12}$/.test(value)) ||
    (value.startsWith("dp_") && validUuid(value.slice(3))));
export type CutLineageChange = LineageChange;
export type CutEpisode = Readonly<{
  ticket: string;
  nodes: readonly Node[];
  ids: readonly string[];
  plain: string;
  afterCutGeneration: number;
  lineageDelta: readonly CutLineageChange[];
  placeholderId: string | null;
}>;

function boundedPlain(text: string): boolean {
  let count = 0;
  for (const char of text) {
    const point = char.codePointAt(0)!;
    if (++count > 1_000_000 || point === 0 || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

export function createDraftClipboardAuthority(options?: {newUuid?: () => string}) {
  const issued = new Set<string>();
  let reserved: string | null = null;
  let episode: CutEpisode | null = null;
  let destroyed = false, epoch=0;
  function invalidate(): void { episode = null; reserved = null; epoch++; }
  function reserveTicket(): string {
    reserved = null;epoch++;
    if (destroyed) throw new Error("Clipboard authority unavailable");
    let value: unknown;
    try { value = (options?.newUuid ?? (() => globalThis.crypto.randomUUID()))(); }
    catch { throw new Error("Clipboard authority unavailable"); }
    if (!validUuid(value) || issued.has(value)) throw new Error("Clipboard authority unavailable");
    issued.add(value);
    return reserved = prefix + value;
  }
  function preparePublication(candidate: CutEpisode): () => void {
    const reservation = reserved;
    reserved = null;
    if (destroyed || reservation === null || candidate.ticket !== reservation ||
      !Number.isSafeInteger(candidate.afterCutGeneration) || candidate.afterCutGeneration < 1 ||
      candidate.nodes.length < 1 || candidate.nodes.length > 1_000_000 ||
      candidate.nodes.length !== candidate.ids.length || new Set(candidate.ids).size !== candidate.ids.length ||
      candidate.nodes.some((node,i) => node.type.name !== "paragraph" ||
        !validId(candidate.ids[i]) || node.attrs.block_uid !== candidate.ids[i]) ||
      candidate.plain !== candidate.nodes.map(node => node.textContent).join("\n\n") ||
      !boundedPlain(candidate.plain) ||
      (candidate.placeholderId !== null && (!validId(candidate.placeholderId) || candidate.ids.includes(candidate.placeholderId)))) {
      throw new Error("Clipboard authority unavailable");
    }
    let delta: readonly CutLineageChange[];
    try { delta = candidate.lineageDelta.length ? new ParagraphLineageStep(candidate.lineageDelta).changes : Object.freeze([]); }
    catch { throw new Error("Clipboard authority unavailable"); }
    const sealed=Object.freeze({...candidate, nodes: Object.freeze([...candidate.nodes]),
      ids: Object.freeze([...candidate.ids]), lineageDelta: delta});
    const publicationEpoch=epoch;
    let used=false;
    return ()=>{if(!used&&!destroyed&&epoch===publicationEpoch){episode=sealed;used=true;}};
  }
  function publish(candidate:CutEpisode):void{
    preparePublication(candidate)();
  }
  function inspect(ticket: unknown, plain: unknown, generation: number, liveIds: ReadonlySet<string>): CutEpisode | null {
    if (destroyed || episode === null || typeof ticket !== "string" || ticket.length !== prefix.length + 36 ||
      !ticket.startsWith(prefix) || !validUuid(ticket.slice(prefix.length)) ||
      episode.ticket !== ticket || episode.plain !== plain ||
      episode.afterCutGeneration !== generation || episode.ids.some(id => liveIds.has(id))) return null;
    return episode;
  }
  function consume(ticket: string): void { if (episode?.ticket === ticket) episode = null; }
  function destroy(): void { invalidate(); destroyed = true; issued.clear(); }
  return {reserveTicket, publish, preparePublication, inspect, consume, invalidate, destroy};
}

type Identity = ReturnType<typeof createParagraphIdentity>;
type Child = { node: Node; start: number; end: number };
function children(doc: Node): Child[] {
  const result: Child[] = [];
  doc.forEach((node,start)=>result.push({node,start,end:start+node.nodeSize}));
  return result;
}
export type CutPlan = Readonly<{from:number;to:number;nodes:readonly Node[];plain:string;all:boolean}>;
export function planParagraphCut(state: EditorState): CutPlan | null {
  const {selection,doc}=state;
  if(selection.empty || selection.ranges.length!==1)return null;
  const list=children(doc);
  let first=-1,last=-1;
  if(selection instanceof AllSelection){first=0;last=list.length-1;}
  else if(selection instanceof NodeSelection){
    first=list.findIndex(c=>c.start===selection.from&&c.end===selection.to);
    last=first;
  }else if(selection instanceof TextSelection){
    first=list.findIndex(c=>c.node.type.name==="paragraph"&&c.start+1===selection.from);
    if(first<0)return null;
    last=list.findIndex((c,i)=>i>=first&&c.node.type.name==="paragraph"&&c.end-1===selection.to);
    if(last<0){
      const next=list.findIndex((c,i)=>i>first&&c.node.type.name==="paragraph"&&c.start+1===selection.to);
      if(next>=0)last=next-1;
    }
  }
  if(first<0||last<first)return null;
  const run=list.slice(first,last+1);
  if(run.some(c=>c.node.type.name!=="paragraph"))return null;
  const nodes=run.map(c=>c.node),plain=nodes.map(n=>n.textContent).join("\n\n");
  return {from:run[0]!.start,to:run[run.length-1]!.end,nodes,plain,all:run.length===list.length};
}
export function planParagraphPaste(state:EditorState,episode:Pick<CutEpisode,"placeholderId">): {from:number;to:number}|null {
  const {selection,doc}=state;
  if(!(selection instanceof TextSelection)||!selection.empty||selection.ranges.length!==1)return null;
  const at=selection.$from;
  if(at.depth!==1||at.parent.type.name!=="paragraph")return null;
  const start=at.before(1),end=at.after(1);
  if(at.parentOffset!==0&&at.parentOffset!==at.parent.content.size)return null;
  if(doc.childCount===1&&at.parent.content.size===0&&episode.placeholderId!==null&&at.parent.attrs.block_uid===episode.placeholderId)
    return {from:start,to:end};
  const gap=at.parentOffset===0?start:end;
  return {from:gap,to:gap};
}
function checkedPair(state:EditorState,identity:Identity): void {
  const doc=docToEditorDocument(state.doc);
  if(!boundedPlain(serializeBlocks(docToBlocks(state.doc))))throw new ParagraphAllocationError();
  if(doc.length<1||doc.length>1_000_000)throw new ParagraphAllocationError();
  const ids=new Set<string>();
  let scalars=0;
  for(const item of doc){
    if(item.kind==="paragraph"){
      if(!validId(item.paragraph_id)||ids.has(item.paragraph_id))throw new ParagraphAllocationError();
      ids.add(item.paragraph_id);
    }
    for(const char of item.text){
      const point=char.codePointAt(0)!;
      if(++scalars>1_000_000||point===0||(point>=0xd800&&point<=0xdfff))throw new ParagraphAllocationError();
    }
  }
  const lineage=identity.lineage(state);
  if(lineage.length&&!checkParagraphLineage(lineage,doc))throw new ParagraphAllocationError();
}
function expectNodes(doc:Node,expected:readonly Node[]):void{
  if(doc.childCount!==expected.length||expected.some((n,i)=>!n.eq(doc.child(i))))throw new ParagraphAllocationError();
}
function closeAfter(state:EditorState):EditorState{
  return state.apply(closeHistory(state.tr).setMeta("addToHistory",false));
}
export function prepareParagraphCut(state:EditorState,identity:Identity,plan:CutPlan){
  const actual=planParagraphCut(state);
  if(!actual||actual.from!==plan.from||actual.to!==plan.to||actual.plain!==plan.plain||actual.all!==plan.all||
    actual.nodes.length!==plan.nodes.length||actual.nodes.some((node,i)=>node!==plan.nodes[i])||
    !boundedPlain(plan.plain))throw new ParagraphAllocationError();
  const expected=children(state.doc).filter(c=>c.start<plan.from||c.end>plan.to).map(c=>c.node);
  const replacement=plan.all?Fragment.from(state.schema.nodes.paragraph.create()):Fragment.empty;
  const tr=closeHistory(state.tr.replace(plan.from,plan.to,new Slice(replacement,0,0)));
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(plan.from,tr.doc.content.size)))).scrollIntoView();
  const before=lineageMap(identity.lineage(state));
  const applied=identity.prepareClipboard(state,tr,[]);
  const result=applied.state;
  checkedPair(result,identity);
  let placeholderId:string|null=null;
  if(plan.all){
    const placeholder=result.doc.firstChild;
    if(result.doc.childCount!==1||!placeholder||placeholder.type.name!=="paragraph"||placeholder.content.size!==0||
      paragraphIds(state.doc).has(placeholder.attrs.block_uid))throw new ParagraphAllocationError();
    placeholderId=placeholder.attrs.block_uid;
  }else expectNodes(result.doc,expected);
  const after=lineageMap(identity.lineage(result));
  if(!sameLineage(canonicalLineage(normalizeLineage(before,paragraphIds(result.doc))),identity.lineage(result)))throw new ParagraphAllocationError();
  return {state:closeAfter(result),placeholderId,lineageDelta:lineageChanges(before,after)};
}
export function prepareParagraphMove(state:EditorState,identity:Identity,authority:ReturnType<typeof createDraftClipboardAuthority>,
  episode:CutEpisode,generation:number,plan:{from:number;to:number}){
  const actual=planParagraphPaste(state,episode);
  if(!actual||actual.from!==plan.from||actual.to!==plan.to||
    authority.inspect(episode.ticket,episode.plain,generation,paragraphIds(state.doc))!==episode)throw new ParagraphAllocationError();
  const beforeIds=paragraphIds(state.doc);
  if(episode.ids.some(id=>beforeIds.has(id)))throw new ParagraphAllocationError();
  const list=children(state.doc),expected=[
    ...list.filter(c=>c.end<=plan.from).map(c=>c.node),
    ...episode.nodes,
    ...list.filter(c=>c.start>=plan.to).map(c=>c.node),
  ];
  const fragment=Fragment.fromArray([...episode.nodes]);
  const tr=closeHistory(state.tr.replace(plan.from,plan.to,new Slice(fragment,0,0)));
  tr.setSelection(TextSelection.create(tr.doc,plan.from+fragment.size-1)).scrollIntoView();
  const working=new Map(lineageMap(identity.lineage(state))),live=paragraphIds(tr.doc);
  for(const change of episode.lineageDelta){
    const key=lineageKey(change.kind,change.key_id);
    if(!sameRecord(working.get(key)??null,change.after))continue;
    if(change.before===null)working.delete(key);
    else if(live.has(change.before.new_id)&&(change.before.kind==="copy"?live.has(change.before.old_id):change.before.kind==="split"||!live.has(change.before.old_id)))working.set(key,change.before);
  }
  const expectedLineage=canonicalLineage(normalizeLineage(working,live));
  if(expectedLineage.length>1_000_000)throw new ParagraphAllocationError();
  const result=identity.prepareClipboard(state,tr,episode.lineageDelta).state;
  checkedPair(result,identity);
  expectNodes(result.doc,expected);
  if(!sameLineage(identity.lineage(result),expectedLineage))throw new ParagraphAllocationError();
  return closeAfter(result);
}


export function prepareParagraphCopy(state:EditorState,identity:Identity,source:Node,plan:{from:number;to:number}){
  const actual=planParagraphPaste(state,{placeholderId:null});
  if(!actual||actual.from!==plan.from||actual.to!==plan.to||
    source.type.name!=="paragraph"||!source.textContent||!validId(source.attrs.block_uid)||
    !children(state.doc).some(c=>c.node===source))throw new ParagraphAllocationError();
  const new_id=identity.allocateClipboardId(),old_id:string=source.attrs.block_uid;
  const duplicate=source.type.create({...source.attrs,block_uid:new_id},source.content,source.marks);
  const tr=closeHistory(state.tr.replace(plan.from,plan.to,new Slice(Fragment.from(duplicate),0,0)));
  tr.setSelection(TextSelection.create(tr.doc,plan.from+duplicate.nodeSize-1)).scrollIntoView();
  const expected=[...children(state.doc).filter(c=>c.end<=plan.from).map(c=>c.node),duplicate,
    ...children(state.doc).filter(c=>c.start>=plan.to).map(c=>c.node)];
  const delta:LineageChange={kind:"copy",key_id:new_id,before:{kind:"copy",old_id,new_id},after:null};
  const next=identity.prepareClipboard(state,tr,[delta]).state;
  checkedPair(next,identity);
  expectNodes(next.doc,expected);
  if(!identity.lineage(next).some(r=>r.kind==="copy"&&r.old_id===old_id&&r.new_id===new_id))throw new ParagraphAllocationError();
  return closeAfter(next);
}

// Native parsing keeps its slice shape and content; only untrusted paragraph
// identity attributes are neutralized. History and private moves never enter here.
export function neutralizePastedParagraphs(slice:Slice):Slice{
  function clean(fragment:Fragment):Fragment{
    const nodes:Node[]=[];
    fragment.forEach(node=>{
      if(node.type.name==="paragraph")nodes.push(node.type.create({...node.attrs,block_uid:null},node.content,node.marks));
      else if(node.isLeaf)nodes.push(node);
      else nodes.push(node.copy(clean(node.content)));
    });
    return Fragment.fromArray(nodes);
  }
  return new Slice(clean(slice.content),slice.openStart,slice.openEnd);
}
