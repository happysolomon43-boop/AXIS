import { expect, test } from "vitest";
import { diffWordTokens, MAX_DIFF_EDITS, MAX_DIFF_WORK } from "../src/history/wordDiff";
import { tokenizeWords, type WordToken } from "../src/history/wordTokens";
import { K1, K2, K4, K5, K6, K7, V1, V2 } from "./diffFixtures";

const diff = (a: string, b: string) => diffWordTokens(tokenizeWords(a), tokenizeWords(b));
const ok = (changes: unknown[]) => ({status:"ok",changes});
const item = (aStart:number,aEnd:number,bStart:number,bEnd:number,kind:string) => ({aStart,aEnd,bStart,bEnd,kind});
test("AXB-0198 AC1 replacements, additions, deletions and exact equality", () => {
  expect(diff(K1,K2)).toEqual(ok([item(1,2,1,2,"replaced"),item(5,6,5,6,"replaced")]));
  expect(diff(K4,K5)).toEqual(ok([item(2,2,2,4,"added")]));
  expect(diff(K5,K4)).toEqual(ok([item(2,4,2,2,"removed")]));
  expect(diff(V1,V2)).toEqual(ok([]));
  expect(diff("","")).toEqual(ok([]));
  expect(diff("a","")).toEqual(ok([item(0,1,0,0,"removed")]));
  expect(diff("","a")).toEqual(ok([item(0,0,0,1,"added")]));
  expect(diff("a A e\u0301","a a é")).toEqual(ok([item(1,3,1,3,"replaced")]));
});
test("AXB-0198 AC2 deterministic tie", () => {
  expect(diff("a b","b a")).toEqual(ok([item(0,1,0,0,"removed"),item(2,2,1,2,"added")]));
});
function lcs(a: string[], b: string[]): number {
  const dp = Array.from({length:a.length+1},()=>Array<number>(b.length+1).fill(0));
  for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++) {
    dp[i][j] = a[i-1]===b[j-1] ? 1+dp[i-1][j-1] : Math.max(dp[i-1][j],dp[i][j-1]);
  }
  return dp[a.length][b.length];
}
test("AXB-0198 AC3 100 seeded minimality, exact unmatched pairs, separation and purity", () => {
  let s=20261129;
  const next=()=>{s=(Math.imul(s,1103515245)+12345)&0x7fffffff;return s>>16;};
  const alphabet=["a","b","c","d"];
  for(let i=0;i<100;i++) {
    const la=next()%13, lb=next()%13;
    const a=Array.from({length:la},()=>alphabet[next()%4]), b=Array.from({length:lb},()=>alphabet[next()%4]);
    const ta=Object.freeze(tokenizeWords(a.join(" ")).map(x=>Object.freeze(x)));
    const tb=Object.freeze(tokenizeWords(b.join(" ")).map(x=>Object.freeze(x)));
    const result=diffWordTokens(ta,tb);
    expect(result.status).toBe("ok");
    if(result.status!=="ok") throw new Error("Unexpected cap");
    expect(diffWordTokens(ta,tb)).toEqual(result);
    let edits=0, ap=0,bp=0;
    for(const [index,c] of result.changes.entries()){
      expect(c.aStart).toBeGreaterThanOrEqual(ap+(index?1:0));
      expect(c.bStart).toBeGreaterThanOrEqual(bp+(index?1:0));
      expect(c.aEnd).toBeGreaterThanOrEqual(c.aStart);
      expect(c.bEnd).toBeGreaterThanOrEqual(c.bStart);
      expect(c.aEnd).toBeLessThanOrEqual(la); expect(c.bEnd).toBeLessThanOrEqual(lb);
      expect(a.slice(ap,c.aStart)).toEqual(b.slice(bp,c.bStart));
      const da=c.aEnd-c.aStart,db=c.bEnd-c.bStart;
      expect(da+db).toBeGreaterThan(0);
      expect(c.kind).toBe(da===0?"added":db===0?"removed":"replaced");
      edits+=da+db; ap=c.aEnd;bp=c.bEnd;
    }
    expect(a.slice(ap)).toEqual(b.slice(bp));
    expect(edits).toBe(la+lb-2*lcs(a,b));
  }
});
test("AXB-0198 AC4 half-million equal tokens and both caps, including Option B boundaries", () => {
  expect(MAX_DIFF_EDITS).toBe(3000); expect(MAX_DIFF_WORK).toBe(40000000);
  const a: WordToken[]=Array.from({length:500000},(_,i)=>({text:"x",start:i*2,end:i*2+1}));
  expect(diffWordTokens(a,a.slice())).toEqual(ok([]));
  expect(diff(K6,K7)).toEqual({status:"too_large"});
  const exact=Array(3000).fill("x").join(" "), over=exact+" x";
  expect(diff("",exact)).toEqual(ok([item(0,0,0,3000,"added")]));
  expect(diff(exact,"")).toEqual(ok([item(0,3000,0,0,"removed")]));
  expect(diff("",over)).toEqual({status:"too_large"});
  expect(diff(over,"")).toEqual({status:"too_large"});
  expect(diff("first last","first "+over+" last")).toEqual({status:"too_large"});
  expect(diff("first "+over+" last","first last")).toEqual({status:"too_large"});
  const repeat="x ".repeat(400000);
  // A shifted, long common interior with a repeated word forces many snake comparisons.
  expect(diff("a "+repeat+"b","c "+repeat+"d").status).toBe("ok");
});
