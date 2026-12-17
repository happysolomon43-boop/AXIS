import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {fonts,sizes,themes,offsets,manuscriptParagraphs} from "./measure.mjs";
import {decideWidths,validateFallbackCase} from "./qualify-served.mjs";

const roles=Object.fromEntries(Object.keys(fonts).map((r,i)=>[r,{served_sha256:String(i+1).repeat(64)}]));
function matrix(){
  return Object.entries(fonts).flatMap(([profile,f])=>sizes.flatMap(size=>themes.flatMap(theme=>
    offsets.map(delta=>({profile,theme,size,delta,em:f.em+delta,target:f.target,lengths:[f.target],
      font_sha256:roles[profile].served_sha256,passes:true})))));
}
test("requires all 225 exact hashed width cases and rejects incomplete, duplicate, malformed or swapped results",()=>{
  const rows=matrix();
  assert.equal(rows.length,225);
  assert.throws(()=>decideWidths(rows.slice(1),roles),/incomplete_served_matrix/);
  assert.throws(()=>decideWidths([rows[1],...rows.slice(1)],roles),/duplicate_served_case/);
  for(const bad of [{theme:"unknown"},{delta:2},{em:31.1},{size:18},{target:65},{font_sha256:roles.warm.served_sha256}]){
    assert.throws(()=>decideWidths([{...rows[0],...bad},...rows.slice(1)],roles),/invalid_served_case/);
  }
  assert.throws(()=>decideWidths([{...rows[0],lengths:[0]},...rows.slice(1)],roles),/invalid_measure/);
});
test("recomputes the exact mean/worst-line gate and requires a single width across all fifteen observations",()=>{
  const rows=matrix();
  const nominalIssue=rows.find(r=>r.profile==="literary"&&r.delta===0);
  nominalIssue.lengths=[59,69]; // mean equals 64; worst 69 is allowed.
  let report=decideWidths(rows,roles);
  assert.equal(report.choices.literary.proposed_em,30);
  nominalIssue.lengths=[58,70]; // mean remains 64; worst exceeds +8%.
  for(const delta of offsets){
    const one=rows.find(r=>r.profile==="modern"&&r.delta===delta&&r.theme==="dark"&&r.size===14);
    one.lengths=[51]; // below exact -4% mean floor, pre-filled 'passes' is ignored.
  }
  report=decideWidths(rows,roles);
  assert.equal(report.choices.literary.proposed_em,29.5); // equal distance to 30.5, lower wins.
  assert.equal(report.choices.modern.proposed_em,null);
  assert.equal(report.choices.modern.reason,"no_common_width_in_permitted_range");
  assert.equal(report.choices.warm.proposed_em,34);
  assert.equal(report.choices.warm.measured_at_font_hash,roles.warm.served_sha256);
});
test("perfect staged fixture measurements do not activate any product font",()=>{
  const report=decideWidths(matrix(),roles);
  assert.equal(report.cases.length,225);
  assert.equal(report.activation_ready,false);
  assert.match(report.qualification,/fallback parity/);
  assert.deepEqual(Object.values(report.choices).map(x=>x.proposed_em),[30,28,34]);
});

const nominalSource=readFileSync(new URL("golden.txt",import.meta.url),"utf8");
const fixtureHash=createHash("sha256").update(nominalSource).digest("hex");
function fallbackVector(){
  const denied={viewport:320,documentWidth:320,rect:{left:16,right:304,top:16,bottom:500,width:288,height:484},
    style:{family:"modern, system-ui, sans-serif",weight:400,size:19,maxWidth:288,nominalWidth:532,lineHeight:34.2,
      tracking:.19,opticalSizing:"auto"},screenshot_sha256:"1".repeat(64),canvasWidth:4000,
    paragraphs:manuscriptParagraphs(nominalSource).map(text=>{
      const chars=[...text].filter(ch=>!/\s/u.test(ch)).length;
      return {text,indent:0,lines:[{left:16,right:280,top:20,bottom:45,glyphRanges:chars}],
        paintedFonts:[{familyName:"Example default",isCustomFont:false,glyphCount:chars}]};
    })};
  const reference=structuredClone(denied);
  reference.style.family="system-ui, sans-serif";
  reference.screenshot_sha256="2".repeat(64);
  return {denied,reference,requestBlocked:true,loadFailed:true,faceStatus:"error"};
}
test("exact staged-face fallback evidence remains separate and rejects unproved font drawing",()=>{
  const check=(row,source=nominalSource,hash=fixtureHash)=>validateFallbackCase("modern","dark",source,hash,row);
  const good=check(fallbackVector());
  assert.equal(good.nominal_em,28);
  assert.equal(good.fixture_sha256,fixtureHash);
  assert.ok(good.denied.paragraphs.length>1);
  for(const mutate of [
    e=>{e.requestBlocked=false;},
    e=>{e.loadFailed=false;},
    e=>{e.faceStatus="loaded";},
    e=>{e.denied.style.nominalWidth=570;},
    e=>{e.denied.style.tracking=0;},
    e=>{e.reference.documentWidth=321;},
    e=>{e.denied.paragraphs[0].text="Other text."},
    e=>{e.denied.paragraphs[0].lines[0].right=305;},
    e=>{e.denied.paragraphs[0].lines[0].glyphRanges--;},
    e=>{e.reference.paragraphs[0].lines[0].left=17;},
    e=>{e.denied.paragraphs[0].paintedFonts=[];},
    e=>{e.denied.paragraphs[0].paintedFonts[0].glyphCount=0;},
    e=>{e.denied.paragraphs[0].paintedFonts[0].isCustomFont=true;},
    e=>{e.reference.paragraphs[0].paintedFonts[0].familyName="Different default";},
  ]){
    const e=fallbackVector();mutate(e);
    assert.throws(()=>check(e),/^Error: fallback_unverified:modern$/);
  }
  assert.throws(()=>check(fallbackVector(),"Substituted source."),/fallback_unverified:modern/);
  assert.throws(()=>check(fallbackVector(),nominalSource,"0".repeat(64)),/fallback_unverified:modern/);
  assert.equal(decideWidths(matrix(),roles).cases.length,225);
  assert.equal(decideWidths(matrix(),roles).activation_ready,false);
});
