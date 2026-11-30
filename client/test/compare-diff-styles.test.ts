import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css=readFileSync("src/styles/compare-diff.css","utf8");
const base=readFileSync("src/styles/base.css","utf8");
const tokens=readFileSync("src/styles/tokens.css","utf8");
const page=readFileSync("src/styles/page.css","utf8");
// Authorized DV26-13 Part B responsive correction; all prior rules remain exact.
const expected="[data-surface=\"compare\"], [data-surface=\"compare\"] * { scroll-behavior: auto; }\n[data-surface=\"compare\"] .ax-compare-diff__bar { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--ax-space-3); row-gap: var(--ax-space-3); min-block-size: var(--ax-size-row); margin-block-end: var(--ax-space-4); }\n[data-surface=\"compare\"] .ax-compare-diff__summary { flex: 1 1 auto; min-inline-size: 0; margin: 0; color: var(--ax-color-text-primary); font-family: var(--ax-type-family-chrome); font-size: 0.875rem; line-height: 1.25rem; font-weight: 400; overflow-wrap: anywhere; }\n[data-surface=\"compare\"][data-diff=\"too-large\"] .ax-compare-diff__summary, [data-surface=\"compare\"][data-diff=\"failed\"] .ax-compare-diff__summary { font-weight: 600; }\n[data-surface=\"compare\"] [data-part=\"change-run\"] { background-color: transparent; color: inherit; font-style: normal; font-weight: inherit; text-decoration-line: underline; text-decoration-style: solid; text-decoration-thickness: 2px; text-decoration-color: currentColor; text-underline-offset: 3px; }\n@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__summary { flex-basis: 100%; font-size: 0.9375rem; line-height: 1.375rem; } }\n@media (forced-colors: active) { [data-surface=\"compare\"] [data-part=\"change-run\"] { text-decoration-color: CanvasText; } }\n[data-surface=\"compare\"] .ax-compare-diff__button { block-size: auto; min-block-size: var(--ax-size-row); min-inline-size: 0; max-inline-size: 100%; white-space: normal; overflow-wrap: anywhere; transition: none; }\n[data-surface=\"compare\"] .ax-compare-diff__position { margin: 0; color: var(--ax-color-text-secondary); font-family: var(--ax-type-family-chrome); font-size: 0.8125rem; line-height: 1.125rem; font-weight: 400; font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere; }\n[data-surface=\"compare\"] [data-part=\"change-run\"][aria-current=\"true\"] { outline: 2px solid var(--ax-color-focus); outline-offset: 2px; }\n@media (pointer: coarse) { [data-surface=\"compare\"] .ax-compare-diff__bar { min-block-size: var(--ax-size-hit-touch); } [data-surface=\"compare\"] .ax-compare-diff__button { min-block-size: var(--ax-size-hit-touch); } }\n@media (forced-colors: active) { [data-surface=\"compare\"] [data-part=\"change-run\"][aria-current=\"true\"] { outline-color: CanvasText; } }\n@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__button { flex: 1 1 0; align-self: stretch; } [data-surface=\"compare\"] .ax-compare-diff__position { flex: 0 0 100%; min-inline-size: 0; } }\n";
const normalize=(s:string)=>s.trim().replace(/\s+/g," ");
const strip=(s:string)=>s.replace(/\/\*[\s\S]*?\*\//g,c=>c.replace(/[^\n]/g," "));
function rule(text:string,selector:string){
  const index=text.indexOf(selector+" {");
  if(index<0)throw Error("Missing rule: "+selector);
  const start=text.indexOf("{",index),end=text.indexOf("}",start);
  return Object.fromEntries(text.slice(start+1,end).split(";").filter(s=>s.trim()).map(s=>{
    const colon=s.indexOf(":");return [s.slice(0,colon).trim(),s.slice(colon+1).trim()];
  }));
}
const themes={
  light:["#ECEBE6","#1B1C1E","#4A4D52","#7E8186"],
  dark:["#0B0C0E","#D9D6CD","#A9A79F","#72757A"],
  sepia:["#D8CAAD","#2B2418","#4F4636","#7A6D55"],
} as const;
const papers={
  literary:[["#F8F8F6","#1E1F21"],["#17181A","#D4D0C6"],["#EDE3CE","#382F23"]],
  modern:[["#FCFCFD","#17191C"],["#0F1113","#DDE0E3"],["#F0E6D6","#33291F"]],
  warm:[["#FBF8F2","#2A2622"],["#1C1916","#E0D6C6"],["#E9DCC1","#2F261B"]],
} as const;
function luminance(hex:string){
  const [r,g,b]=hex.slice(1).match(/../g)!.map(x=>{const c=parseInt(x,16)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});
  return .2126*r+.7152*g+.0722*b;
}
function floor(label:string,a:string,b:string,minimum:number){
  const x=luminance(a),y=luminance(b),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05);
  expect(ratio,label+" "+a+" / "+b+" = "+ratio).toBeGreaterThanOrEqual(minimum);
}
test("AXB-0204 AC1 actual palette declarations and unrounded contrast floors for all nine papers",()=>{
  const inherited=rule(tokens,':root[data-theme="light"]');
  for(const [index,[theme,[shell,primary,secondary,border]]] of Object.entries(themes).entries()){
    const actual=rule(tokens,':root[data-theme="'+theme+'"]');
    expect(actual["--ax-color-surface-shell"]).toBe(shell);
    expect(actual["--ax-color-text-primary"]).toBe(primary);
    expect(actual["--ax-color-text-secondary"]).toBe(secondary);
    expect(actual["--ax-color-border-control"]).toBe(border);
    expect(actual["--ax-color-focus"]??inherited["--ax-color-focus"]).toBe("var(--ax-color-text-primary)");
    floor(theme+" primary on shell",primary,shell,7);
    floor(theme+" secondary on shell",secondary,shell,4.5);
    for(const [profile,pairs] of Object.entries(papers)){
      const [paper,ink]=pairs[index],actualPage=rule(page,'.ax-leaf[data-profile="'+profile+'"][data-theme="'+theme+'"]');
      expect(actualPage["--ax-page-paper"]).toBe(paper);expect(actualPage["--ax-page-ink"]).toBe(ink);
      floor(profile+" "+theme+" text",ink,paper,10.3);
      floor(profile+" "+theme+" underline",ink,paper,3);
      floor(profile+" "+theme+" focus outline",primary,paper,3);
    }
  }
});
test("AXB-0204 AC2 exact sheet, property/value restrictions and only the two scoped reset exceptions",()=>{
  const stripped=strip(css),line=(offset:number)=>stripped.slice(0,offset).split("\n").length;
  const errors:string[]=[];
  const reject=(pattern:string,offset:number)=>errors.push(pattern+" at line "+line(offset));
  for(const re of [/line-through\b/g,/@keyframes\b/g,/::before|::after/g, /#[\da-f]{3,8}\b|(?:rgba?|hsla?|color-mix)\s*\(/gi,/var\(--ax-color-(?:presence|pencil|severity)/g]){
    for(const m of stripped.matchAll(re))reject(m[0],m.index!);
  }
  const scope='[data-surface="compare"] .ax-compare-diff__button';
  let blockResets=0,transitionResets=0;
  for(const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
    const selector=m[1].trim(),body=m[2];
    for(const d of body.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)(?=;|$)/g)){
      const prop=d[1],value=d[2].trim(),offset=m.index!+m[0].indexOf("{")+1+d.index!;
      if(prop==="block-size"&&value==="auto"&&selector===scope){blockResets++;continue;}
      if(prop==="transition"&&value==="none"&&selector===scope){transitionResets++;continue;}
      if(/^(?:transition|animation|transform|opacity|filter)(?:-|$)/.test(prop)||
        /^(?:text-shadow|box-shadow|content|border-left|border-right|margin-left|margin-right|padding-left|padding-right|left|right)(?:-|$)/.test(prop)||
        (/^(?:height|min-height|max-height|block-size|max-block-size)$/.test(prop))||
        (prop==="font-family"&&value!=="var(--ax-type-family-chrome)")||
        (prop.startsWith("background")&&!(prop==="background-color"&&value==="transparent")))reject(prop+": "+value,offset);
    }
  }
  expect(errors,errors.join("\n")).toEqual([]);
  expect(blockResets).toBe(1);expect(transitionResets).toBe(1);
  expect(normalize(css)).toBe(normalize(expected));
  const button=rule(base,".ax-button"),override=rule(css,scope);
  expect(button["block-size"]).toBe("32px");expect(button.transition).toBe("background-color var(--ax-dur-hover) var(--ax-ease-state)");
  expect(base).toMatch(/@media \(pointer: coarse\) \{\s*\.ax-button, \.ax-input \{ block-size: var\(--ax-size-hit-touch\);/);
  expect(override["block-size"]).toBe("auto");expect(override.transition).toBe("none");
  expect(override["min-block-size"]).toBe("var(--ax-size-row)");
  expect(css).toContain('@media (pointer: coarse) { [data-surface="compare"] .ax-compare-diff__bar { min-block-size: var(--ax-size-hit-touch); } '+scope+' { min-block-size: var(--ax-size-hit-touch); } }');
  expect((scope.match(/\[[^\]]+\]|\.[\w-]+/g)||[]).length).toBeGreaterThan(1);
  expect(rule(base,":focus-visible, .ax-input:focus")).toMatchObject({outline:"2px solid var(--ax-color-focus)","outline-offset":"2px"});
  expect(rule(base,'.ax-button--secondary')).toMatchObject({border:"1px solid var(--ax-color-border-control)"});
  expect(rule(base,'.ax-button--secondary:hover:not([aria-disabled="true"])')["background-color"]).toBe("var(--ax-tint-hover)");
  expect(rule(base,'.ax-button--secondary:active:not([aria-disabled="true"])')["background-color"]).toBe("var(--ax-tint-pressed)");
  const light=rule(tokens,':root[data-theme="light"]');
  expect(light["--ax-tint-hover"]).toBe("color-mix(in srgb, var(--ax-color-text-primary) 6%, transparent)");
  expect(light["--ax-tint-pressed"]).toBe("color-mix(in srgb, var(--ax-color-text-primary) 14%, transparent)");
});

test("DV26-7 authorized responsive controls share one row with a separate position row",()=>{
  const css=readFileSync("src/styles/compare-diff.css","utf8");
  expect(css).toContain("@media (max-width: 767px) { [data-surface=\"compare\"] .ax-compare-diff__button { flex: 1 1 0; align-self: stretch; } [data-surface=\"compare\"] .ax-compare-diff__position { flex: 0 0 100%; min-inline-size: 0; } }");
  expect(css.match(/flex: 1 1 0;/g)).toHaveLength(1);
  expect(css.match(/flex: 0 0 100%;/g)).toHaveLength(1);
});
