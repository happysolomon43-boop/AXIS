import {expect,test} from "vitest";
import css from "../src/styles/binder-range.css?raw";
import tokens from "../src/styles/tokens.css?raw";
import base from "../src/styles/base.css?raw";
import open from "../src/binder/open.css?raw";
import binder from "../src/binder/Binder.tsx?raw";
import group from "../src/binder/BookGroup.tsx?raw";
import row from "../src/binder/ChapterRow.tsx?raw";
const rgb=(hex:string)=>hex.slice(1).match(/../g)!.map(x=>parseInt(x,16));
const luminance=(channels:number[])=>channels.map(v=>v/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4).reduce((s,c,i)=>s+c*[.2126,.7152,.0722][i],0);
const contrast=(a:number[],b:number[])=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
const mix=(a:number[],b:number[],t:number)=>a.map((c,i)=>c*t+b[i]*(1-t));
const colors=(name:string)=>[...tokens.matchAll(new RegExp(`--ax-color-${name}: (#[0-9A-Fa-f]{6});`,"g"))].map(m=>rgb(m[1]));
test("scoped stylesheet, actual tokens, correct import order, logical geometry and no range motion",()=>{
  const references=[...css.matchAll(/var\((--[a-z0-9-]+)\)/g)].map(m=>m[1]);
  for(const ref of references)expect(tokens+base).toContain(ref+":");
  expect(binder.indexOf('import "../styles/binder-range.css"')).toBeGreaterThan(binder.indexOf('import "../styles/binder-pullback-check.css"'));
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  for(const term of ["grid-template-columns: minmax(0, 1fr)","min-block-size: var(--ax-size-row)","var(--ax-size-hit-touch)","max-width: 1023px","max-width: 767px","forced-colors: active","outline-offset: 2px","transition: none","animation: none","grid-column: 1 / -1","inline-size: 16px","block-size: 1px"])expect(css).toContain(term);
  expect(open).toContain('> span:not(.ax-binder__selected-rule) { opacity: var(--ax-opacity-disabled); }');
  expect(css).toContain('.ax-binder-chapter[data-range-member]:has(>[data-part="chapter-open"][aria-disabled="true"]:not([aria-current="true"])) > span[data-part="range-member"] { opacity: 1; }');
  expect(css).not.toContain("forced-color-adjust: none");
});
test("unrounded actual inherited three-theme contrast on resting, hover and pressed grounds",()=>{
  const shell=colors("surface-shell"),raised=colors("surface-raised"),selected=colors("pencil-tint"),primary=colors("text-primary"),secondary=colors("text-secondary"),border=colors("border-control");
  for(const values of [shell,raised,selected,primary,secondary,border])expect(values).toHaveLength(3);
  for(let i=0;i<3;i++){
    for(const ground of [shell[i],raised[i]]){
      expect(contrast(primary[i],ground)).toBeGreaterThanOrEqual(7);
      expect(contrast(secondary[i],ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(border[i],ground)).toBeGreaterThanOrEqual(3);
    }
    for(const ground of [shell[i],raised[i],selected[i]])for(const tint of [0,.06,.14]){
      const actual=mix(primary[i],ground,tint);
      expect(contrast(primary[i],actual)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(primary[i],actual)).toBeGreaterThanOrEqual(3);
    }
  }
});

test("Book scope reuses exact native range classes and existing marker geometry",()=>{
  expect(group).toContain('data-part="select-book"');
  expect(group).toContain('className="ax-button ax-button--quiet ax-range__open"');
  expect(group).toContain('data-part="book-scope"');
  expect(group).toContain('className="ax-range" data-state={visibleBook.phase}');
  expect(group).toContain('className="ax-range__status" data-part="book-scope-status"');
  expect(group).toContain('className="ax-button ax-button--secondary ax-range__action"');
  expect(group).toContain('className="ax-button ax-button--quiet ax-range__action"');
  expect(row).toContain('data-part="range-member" className="ax-range__member"');
  expect(row).toContain('strokeDasharray={rangeMember === "proposed" ? "4 3" : undefined}');
  expect(group.indexOf('data-part="select-range"')).toBeLessThan(group.indexOf('data-part="select-book"'));
  expect(group.indexOf('data-part="book-scope"')).toBeLessThan(group.indexOf('data-part="chapter-list"'));
});
