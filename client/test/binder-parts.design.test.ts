import {expect,test} from "vitest";
import css from "../src/styles/binder-parts.css?raw";
import tokens from "../src/styles/tokens.css?raw";
import base from "../src/styles/base.css?raw";
import binder from "../src/binder/Binder.tsx?raw";
import group from "../src/binder/BookGroup.tsx?raw";
import controls from "../src/binder/PartControls.tsx?raw";
const rgb=(hex:string)=>hex.slice(1).match(/../g)!.map(x=>parseInt(x,16));
const lum=(v:number[])=>v.map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((a,b,i)=>a+b*[.2126,.7152,.0722][i],0);
const ratio=(a:number[],b:number[])=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
const mix=(a:number[],b:number[],t:number)=>a.map((v,i)=>v*t+b[i]*(1-t));
const colors=(name:string)=>[...tokens.matchAll(new RegExp("--ax-color-"+name+": (#[0-9a-fA-F]{6});","g"))].map(m=>rgb(m[1]));
test("Parts stylesheet uses inherited values, logical geometry and instant state changes",()=>{
  for(const m of css.matchAll(/var\((--[a-z0-9-]+)\)/g))expect(tokens+base+css).toContain(m[1]+":");
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);expect(css).not.toContain("forced-color-adjust: none");
  for(const term of ["margin-inline-start:var(--ax-space-4)","transition:none; animation:none;","var(--ax-size-hit-touch)","outline-offset:2px","white-space:pre-wrap","overflow-wrap:anywhere"])expect(css).toContain(term);
  expect(binder.indexOf('import "../styles/binder-parts.css"')).toBeGreaterThan(binder.indexOf('import "../styles/binder-range.css"'));
  expect(group.indexOf("<PartControls")).toBeLessThan(group.indexOf('data-part="chapter-list"'));
  expect(group).toContain("BigInt(item.word_count)");expect(controls).toContain('className="ax-parts ax-range"');
  expect(controls).toContain('className="ax-input" type="text"');
});
test("unrounded inherited contrast floors across actual light dark sepia surfaces and interactive tints",()=>{
  const shell=colors("surface-shell"),raised=colors("surface-raised"),primary=colors("text-primary"),secondary=colors("text-secondary"),border=colors("border-control");
  for(const v of [shell,raised,primary,secondary,border])expect(v).toHaveLength(3);
  for(let i=0;i<3;i++)for(const ground of [shell[i],raised[i]]){
    expect(ratio(primary[i],ground)).toBeGreaterThanOrEqual(7);
    expect(ratio(secondary[i],ground)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(border[i],ground)).toBeGreaterThanOrEqual(3);
    for(const t of [0,.06,.14]){
      const actual=mix(primary[i],ground,t);
      expect(ratio(primary[i],actual)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(primary[i],actual)).toBeGreaterThanOrEqual(3);
    }
  }
});
