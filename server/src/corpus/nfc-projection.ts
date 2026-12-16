import { createHash } from "node:crypto";

const MAX_STORED_POINTS = 1_000_000;
type Span = Readonly<{ start: number; end: number }>;
type VerifiedQuote = Readonly<Span & { quote_text: string; quote_hash: string }>;
type RangeTable = { first: Int32Array; after: Int32Array };
export type NfcProjection = Readonly<{
  nfc: string;
  storedLength: number;
  normalizedLength: number;
  toStored(start: number, end: number): Span | null;
  toNormalized(start: number, end: number): Span | null;
  verifyUniqueQuote(quote: string): VerifiedQuote | null;
}>;

function indexText(value: string, limit = Number.POSITIVE_INFINITY): Uint32Array | null {
  if (typeof value !== "string") return null;
  const indexes = [0];
  let offset = 0;
  for (const point of value) {
    if (indexes.length > limit || point === "\0"
      || (point.length === 1 && point.charCodeAt(0) >= 0xd800 && point.charCodeAt(0) <= 0xdfff)) return null;
    offset += point.length;
    indexes.push(offset);
  }
  return Uint32Array.from(indexes);
}

function rangeTable(size: number): RangeTable {
  return { first: new Int32Array(size).fill(0x7fffffff), after: new Int32Array(size) };
}
function add(table: RangeTable, row: number, point: number) {
  table.first[row] = Math.min(table.first[row]!,point);
  table.after[row] = Math.max(table.after[row]!,point+1);
}
function envelope(table: RangeTable, start: number,end: number): Span {
  let first=table.first[start]!,after=table.after[start]!;
  for(let i=start+1;i<end;i++) {
    first=Math.min(first,table.first[i]!);after=Math.max(after,table.after[i]!);
  }
  return {start:first,end:after};
}

function provenance(stored: string,nfc: string,storedLength: number,normalizedLength: number) {
  // UAX #15: decomposition plus canonical ordering cannot reverse identical
  // tokens. Pair each occurrence in the scalar-by-scalar NFD streams, even
  // where adjacent unequal combining marks move or compose across a boundary.
  const occurrences=new Map<string,{source:number[];head:number}>();
  let rawPos=0;
  for(const cp of stored) {
    for(const token of cp.normalize("NFD")) {
      let queue=occurrences.get(token);
      if(!queue) {queue={source:[],head:0};occurrences.set(token,queue);}
      queue.source.push(rawPos);
    }
    rawPos++;
  }
  const rawToNfc=rangeTable(storedLength),nfcToRaw=rangeTable(normalizedLength);
  let nfcPos=0;
  for(const cp of nfc) {
    for(const token of cp.normalize("NFD")) {
      const queue=occurrences.get(token), origin=queue?.source[queue.head];
      if(!queue || origin===undefined)return null;
      queue.head++;
      add(rawToNfc,origin,nfcPos);
      add(nfcToRaw,nfcPos,origin);
    }
    nfcPos++;
  }
  for(const q of occurrences.values())if(q.head!==q.source.length)return null;
  return {rawToNfc,nfcToRaw};
}
function validSpan(start:number,end:number,length:number) {
  return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>start&&end<=length;
}
function slice(text:string,index:Uint32Array,span:Span) {
  return text.slice(index[span.start]!,index[span.end]!);
}
function uniqueNormalizedOccurrence(text:string,quote:string):Span|null {
  const needle=[...quote],prefix=new Uint32Array(needle.length);
  for(let i=1,j=0;i<needle.length;i++) {
    while(j&&needle[i]!==needle[j])j=prefix[j-1]!;
    if(needle[i]===needle[j])j++;
    prefix[i]=j;
  }
  let found:Span|null=null,position=0,matched=0;
  for(const cp of text) {
    while(matched&&cp!==needle[matched])matched=prefix[matched-1]!;
    if(cp===needle[matched])matched++;
    position++;
    if(matched===needle.length) {
      if(found)return null;
      found={start:position-matched,end:position};
      matched=prefix[matched-1]!;
    }
  }
  return found;
}

/** Derived NFC only. Never writes, changes, submits, or interprets source text. */
export function buildNfcProjection(stored:string):NfcProjection|null {
  const rawIndex=indexText(stored,MAX_STORED_POINTS);
  if(!rawIndex)return null;
  const nfc=stored.normalize("NFC");
  const nfcIndex=nfc===stored?rawIndex:indexText(nfc);
  if(!nfcIndex)return null;
  const storedIndex:Uint32Array=rawIndex, normalizedIndex:Uint32Array=nfcIndex;
  const storedLength=rawIndex.length-1,normalizedLength=nfcIndex.length-1;
  const map=nfc===stored?null:provenance(stored,nfc,storedLength,normalizedLength);
  if(nfc!==stored&&!map)return null;

  function project(start:number,end:number,toRaw:boolean):Span|null {
    if(!validSpan(start,end,toRaw?normalizedLength:storedLength))return null;
    const original={start,end};
    if(!map)return Object.freeze(original);
    const [forward,reverse]=toRaw?[map.nfcToRaw,map.rawToNfc]:[map.rawToNfc,map.nfcToRaw];
    const translated=envelope(forward,start,end),roundtrip=envelope(reverse,translated.start,translated.end);
    if(roundtrip.start!==start||roundtrip.end!==end)return null;
    const [rawSpan,nfcSpan]=toRaw?[translated,original]:[original,translated];
    if(slice(stored,storedIndex,rawSpan).normalize("NFC")!==slice(nfc,normalizedIndex,nfcSpan))return null;
    return Object.freeze(translated);
  }
  function verifyUniqueQuote(quote:string):VerifiedQuote|null {
    if(!quote||!indexText(quote,MAX_STORED_POINTS))return null;
    const normalizedQuote=quote.normalize("NFC");
    const hit=uniqueNormalizedOccurrence(nfc,normalizedQuote);
    const raw=hit&&project(hit.start,hit.end,true);
    if(!raw)return null;
    const quote_text=slice(stored,storedIndex,raw);
    const folded=quote_text.normalize("NFC");
    if(folded!==normalizedQuote)return null;
    return Object.freeze({...raw,quote_text,quote_hash:createHash("sha256").update(folded,"utf8").digest("hex")});
  }
  return Object.freeze({nfc,storedLength,normalizedLength,toStored:(a,b)=>project(a,b,true),
    toNormalized:(a,b)=>project(a,b,false),verifyUniqueQuote});
}
