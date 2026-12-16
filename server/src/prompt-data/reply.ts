import {boundedScalarCount,exactMatch,ownValues} from "./frames.js";

const MAX_INDEX=1_000_000;
const BOOK=/^bk_[0-9a-f]{12}$/;
const CHAPTER=/^ch_[0-9a-f]{12}$/;
const HANDLE=/^bk_[0-9a-f]{12}\/ch_[0-9a-f]{12}\/P([1-9][0-9]{0,6})\/S([1-9][0-9]{0,6})$/;
function validIndex(n:number) {return Number.isSafeInteger(n)&&n>0&&n<=MAX_INDEX;}
export function stableSentenceHandle(bookId:string,chapterId:string,paragraph:number,sentence:number) {
  if(typeof bookId!=="string"||typeof chapterId!=="string"||!exactMatch(bookId,BOOK)||!exactMatch(chapterId,CHAPTER)
    ||!validIndex(paragraph)||!validIndex(sentence))return null;
  const chapter=`${bookId}/${chapterId}`,p=`P${paragraph}`,s=`S${sentence}`;
  return Object.freeze({chapter,paragraph:p,sentence:s,qualified:`${chapter}/${p}/${s}`});
}

const REPLY_FIELDS=new Set(["stopped","items"]),ITEM_FIELDS=new Set(["handle","text"]);
const invalid=Object.freeze({kind:"invalid"} as const);
type Item=Readonly<{handle:string;text:string}>;
export type ClassifierResult = typeof invalid|Readonly<{kind:"stopped";reason:string}>|
  Readonly<{kind:"empty";coverage:"supplied-input-only"}>|
  Readonly<{kind:"accepted";coverage:"supplied-input-only";items:readonly Item[]}>;

/** A neutral bounded list validator, never a task schema or model authority. */
export function classifyBoundedListReply(value:unknown, knownHandles:ReadonlySet<string>, stopReasons:ReadonlySet<string>):ClassifierResult {
  const fields=ownValues(value,REPLY_FIELDS,2);
  const items=fields?.items;
  if(!fields||!Array.isArray(items)||items.length>256||Reflect.ownKeys(items).length!==items.length+1)return invalid;
  const reason=fields.stopped;
  if(reason!==null) {
    if(typeof reason!=="string"||!reason.trim()||reason.length>256||boundedScalarCount(reason,256)===null
      ||!stopReasons.has(reason)||items.length!==0)return invalid;
    return Object.freeze({kind:"stopped",reason});
  }
  const coverage="supplied-input-only" as const;
  if(items.length===0)return Object.freeze({kind:"empty",coverage});
  const accepted:Item[]=[],used=new Set<string>();
  for(let i=0;i<items.length;i++){
    const data=Object.getOwnPropertyDescriptor(items,String(i));
    if(!data||!("value" in data))return invalid;
    const item=ownValues(data.value,ITEM_FIELDS,2);
    const h=item?.handle,text=item?.text;
    if(typeof h!=="string"||h.length>49||typeof text!=="string"||text.length===0||text.length>4096||boundedScalarCount(text,4096)===null
      ||!knownHandles.has(h)||used.has(h))return invalid;
    const shape=exactMatch(h,HANDLE);
    if(!shape||!validIndex(Number(shape[1]))||!validIndex(Number(shape[2])))return invalid;
    used.add(h);accepted.push(Object.freeze({handle:h,text}));
  }
  return Object.freeze({kind:"accepted",coverage,items:Object.freeze(accepted)});
}
