import {createHash} from "node:crypto";
import {expect,test} from "vitest";
import {buildNfcProjection} from "../src/corpus/nfc-projection.js";

const view=(s:string)=>buildNfcProjection(s)!;
const points=(s:string,start:number,end:number)=>[...s].slice(start,end).join("");
const digest=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
test("same NFC, quote hash, and different exact raw lengths across composition, astral symbols, and logical RTL positions",()=>{
  const left="🪶 שלום ", needle="café العربية", raw=left+"cafe\u0301 العربية"+" 文字";
  const d=view(raw),c=view(raw.normalize("NFC"));
  expect(d.nfc).toBe(c.nfc);
  const span=d.verifyUniqueQuote(needle)!;
  expect(span).toEqual({start:[...left].length,end:[...left+"cafe\u0301 العربية"].length,
    quote_text:"cafe\u0301 العربية",quote_hash:digest(needle)});
  expect(c.verifyUniqueQuote(needle)?.quote_hash).toBe(span.quote_hash);
  expect(c.verifyUniqueQuote("cafe\u0301 العربية")?.quote_text).toBe(needle);
  const r=d.toNormalized(span.start,span.end)!;
  expect(d.toStored(r.start,r.end)).toEqual({start:span.start,end:span.end});
  expect(points(raw,span.start,span.end)).toBe(span.quote_text);
  expect(Object.isFrozen(d)).toBe(true);
  expect(Object.isFrozen(span)).toBe(true);
});
test("canonical order exists but a non-contiguous raw source is never widened",()=>{
  const raw="a\u0315\u0300";
  const v=view(raw);
  expect(v.nfc).toBe("à\u0315");
  expect(v.toStored(0,1)).toBeNull();
  expect(v.verifyUniqueQuote("à")).toBeNull();
  expect(v.toStored(1,2)).toEqual({start:1,end:2});
  expect(v.toNormalized(1,2)).toEqual({start:1,end:2});
  expect(v.toNormalized(0,1)).toBeNull();
  expect(v.verifyUniqueQuote(v.nfc)).toMatchObject({start:0,end:3,quote_text:raw});
  const w=view("q\u0315\u0300\u0315");
  expect(w.nfc).toBe("q\u0300\u0315\u0315");
  expect(w.toStored(2,3)).toEqual({start:1,end:2});
  expect(w.toStored(3,4)).toEqual({start:3,end:4});
  expect(w.verifyUniqueQuote("\u0315")).toBeNull();
});
test("reject splitting a single shared scalar; accepts only whole Hangul name, and treats emoji as logical scalars",()=>{
  const raw="\u0344",expanded=view(raw);
  expect(expanded.nfc).toBe("\u0308\u0301");
  expect(expanded.toStored(0,1)).toBeNull();
  expect(expanded.toStored(1,2)).toBeNull();
  expect(expanded.verifyUniqueQuote("\u0301")).toBeNull();
  expect(expanded.verifyUniqueQuote(expanded.nfc)).toMatchObject({start:0,end:1,quote_text:raw});
  expect(expanded.toNormalized(0,1)).toEqual({start:0,end:2});
  const together="\u1100\u1161\u11a8",hangul=view("x"+together+"y");
  expect(hangul.nfc).toBe("x각y");
  expect(hangul.verifyUniqueQuote("각")).toMatchObject({start:1,end:4,quote_text:together});
  expect(hangul.toNormalized(1,2)).toBeNull();
  const emoji=view("ب👩🏾‍💻ا");
  expect(emoji.verifyUniqueQuote("👩🏾‍💻")).toMatchObject({start:1,end:5,quote_text:"👩🏾‍💻"});
  expect(emoji.verifyUniqueQuote("💻")).toMatchObject({start:4,end:5,quote_text:"💻"});
});
test("exact non-overlapping or overlapping duplicates are refused, including canonical duplicates; compat/case/space do not fold",()=>{
  expect(view("aaaa").verifyUniqueQuote("aa")).toBeNull();
  expect(view("é then e\u0301").verifyUniqueQuote("é")).toBeNull();
  expect(view("a\u0315\u0300 / à").verifyUniqueQuote("à")).toBeNull();
  const v=view("A ﬀ\tｅ\nX");
  for(const raw of ["a","ff","e"," ","A  ﬀ","ｅ X"]) {
    if(raw===" ")expect(v.verifyUniqueQuote(raw)).toMatchObject({start:1,end:2});
    else expect(v.verifyUniqueQuote(raw)).toBeNull();
  }
  expect(v.verifyUniqueQuote("ﬀ\tｅ")).toMatchObject({start:2,end:5,quote_text:"ﬀ\tｅ"});
});
test("bounds, scalar validation and large repetitive texts stay deterministic",()=>{
  for(const bad of ["\ud800","\udc00","prefix\0suffix","a".repeat(1_000_001)])expect(buildNfcProjection(bad)).toBeNull();
  const empty=view("");expect(empty.nfc).toBe("");expect(empty.toStored(0,0)).toBeNull();expect(empty.verifyUniqueQuote("")).toBeNull();
  const v=view("a".repeat(1_000_000));
  expect(v.storedLength).toBe(1_000_000);
  expect(v.toStored(999_999,1_000_000)).toEqual({start:999_999,end:1_000_000});
  for(const span of [[-1,1],[0,0],[2,1],[0.5,1],[0,1_000_001],[0,Infinity],[NaN,1]]) {
    expect(v.toStored(span[0]!,span[1]!)).toBeNull();expect(v.toNormalized(span[0]!,span[1]!)).toBeNull();
  }
  for(const text of ["\ud800","\0","", "a".repeat(1_000_001),"aaaaab"])expect(v.verifyUniqueQuote(text)).toBeNull();
  const run=view("e\u0301".repeat(20_000)+"ζ");
  expect(run.verifyUniqueQuote("ζ")).toMatchObject({start:40_000,end:40_001});
});
test("seeded mix: accepted spans roundtrip to identical stored quotes and canonical digests",()=>{
  const units=["a","\u0315","\u0300","\u0301","é","e\u0301","\u0344","界","ש","ش","\u1100","\u1161","\u11a8","🪶","ﬀ"];
  let seed=1234567;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0);
  for(let i=0;i<90;i++){
    let raw="";
    for(let n=0;n<8;n++)raw+=units[random()%units.length]!;
    const p=view(raw),c=view(raw.normalize("NFC"));
    expect(p.nfc).toBe(c.nfc);
    const full=p.verifyUniqueQuote(p.nfc)!;
    expect(full.quote_text).toBe(raw);
    expect(full.quote_hash).toBe(c.verifyUniqueQuote(p.nfc)?.quote_hash);
    for(let a=0;a<p.normalizedLength;a++){
      for(let b=a+1;b<=p.normalizedLength;b++){
        const r=p.toStored(a,b);
        if(!r)continue;
        expect(p.toNormalized(r.start,r.end)).toEqual({start:a,end:b});
        expect(points(raw,r.start,r.end).normalize("NFC")).toBe(points(p.nfc,a,b));
      }
    }
  }
});
