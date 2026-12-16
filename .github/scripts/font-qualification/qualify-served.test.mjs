import assert from "node:assert/strict";
import test from "node:test";
import {fonts,sizes,themes,offsets} from "./measure.mjs";
import {decideWidths} from "./qualify-served.mjs";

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
