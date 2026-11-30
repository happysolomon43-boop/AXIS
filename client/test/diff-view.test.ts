import { expect, test } from "vitest";
import { segmentsForSide, stepChange, changesLabel, changePositionLabel } from "../src/history/diffView";
import { tokenizeWords } from "../src/history/wordTokens";
import { diffWordTokens, type WordChange } from "../src/history/wordDiff";
import { fixturePairs, K1, K2, V1, V3 } from "./diffFixtures";
function segments(a:string,b:string,side:"a"|"b"){
  const ta=tokenizeWords(a),tb=tokenizeWords(b),d=diffWordTokens(ta,tb);
  if(d.status!=="ok")throw new Error("Fixture exceeds cap");
  return segmentsForSide(side==="a"?a:b,side==="a"?ta:tb,d.changes,side);
}
const seg=(kind:string,change:number|null,start:number,end:number)=>({kind,change,start,end});
test("AXB-0199 AC1 exact coverage, kinds, interior and exterior whitespace",()=>{
  const expected=[seg("plain",null,0,4),seg("replaced",0,4,7),seg("plain",null,7,19),seg("replaced",1,19,23)];
  expect(segments(K1,K2,"a")).toEqual(expected);
  expect(segments(K1,K2,"b")).toEqual(expected);
  expect(segments(V1,V3,"a")).toEqual([seg("removed",0,0,21),seg("plain",null,21,22)]);
  expect(segments(V1,V3,"b")).toEqual([]);
  for(const [a,b] of fixturePairs){
    const ta=tokenizeWords(a),tb=tokenizeWords(b),d=diffWordTokens(ta,tb);
    if(d.status!=="ok"){expect(segmentsForSide(a,ta,[],"a")).toEqual([seg("plain",null,0,a.length)]);expect(segmentsForSide(b,tb,[],"b")).toEqual([seg("plain",null,0,b.length)]);continue;}
    for(const side of ["a","b"] as const){
      const text=side==="a"?a:b, runs=segments(a,b,side);
      let end=0;
      for(const run of runs){expect(run.start).toBe(end);expect(run.end).toBeGreaterThan(run.start);end=run.end;}
      expect(end).toBe(text.length);expect(runs.map(r=>text.slice(r.start,r.end)).join("")).toBe(text);
    }
  }
  const invalid:WordChange={aStart:0,aEnd:2,bStart:0,bEnd:0,kind:"removed"};
  expect(()=>segmentsForSide("a",tokenizeWords("a"),[invalid],"a")).toThrow(RangeError);
  expect(()=>segmentsForSide("",[],[{...invalid,bStart:1,bEnd:1}],"b")).toThrow(RangeError);
});
test("AXB-0199 AC2 wrap, absent and invalid positions and exact labels",()=>{
  expect(stepChange(null,3,"next")).toBe(0);expect(stepChange(null,3,"previous")).toBe(2);
  expect(stepChange(2,3,"next")).toBe(0);expect(stepChange(0,3,"previous")).toBe(2);
  expect(stepChange(null,0,"next")).toBeNull();expect(stepChange(1,-1,"previous")).toBeNull();
  expect(stepChange(-1,3,"next")).toBe(0);expect(stepChange(3,3,"previous")).toBe(2);
  expect(stepChange(0,1,"next")).toBe(0);expect(stepChange(null,1,"previous")).toBe(0);
  expect([1,2,1200].map(changesLabel)).toEqual(["1 change","2 changes","1,200 changes"]);
  expect(changePositionLabel(1,5)).toBe("Change 2 of 5");
  expect(changePositionLabel(1199,3000)).toBe("Change 1,200 of 3,000");
});
