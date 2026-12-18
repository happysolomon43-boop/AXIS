import assert from "node:assert/strict";
import { test } from "node:test";
import { compareSettledD55 } from "./d55-d59-settled-compare.mjs";

const baseline=["save","send","default snapshot","conflict","risk"].map(scenario=>({
  scenario,response:201,operations:[["POST","versions"]],
  drawing:{activePart:"editor",controls:[["snapshot","false"],["save","false"],["send","false"]]},
}));
const candidate=()=>{
  const copy=structuredClone(baseline);
  for(const row of copy)row.drawing.controls.splice(1,0,["draft-fullscreen","false"]);
  return copy;
};
test("allows and reports only one expected inactive-control record before Save without rewriting raw reports",()=>{
  const value=candidate(), copy=structuredClone(value);
  assert.equal(compareSettledD55(baseline,value).length,5);
  assert.deepEqual(value,copy);
});
for(const [label,alter] of [
  ["missing", c=>c.splice(1,1)], ["duplicate", c=>c.splice(1,0,["draft-fullscreen","false"])],
  ["disabled", c=>c[1][1]="true"], ["misplaced", c=>c.push(c.splice(1,1)[0])],
  ["unrelated control", c=>c.push(["unexpected","false"])], ["changed inherited state", c=>c[0][1]="true"],
  ["reordered inherited controls", c=>c.unshift(c.pop())],
])test("rejects "+label,()=>{
  const value=candidate();alter(value[0].drawing.controls);assert.throws(()=>compareSettledD55(baseline,value));
});
test("rejects other field and operation drift",()=>{
  for(const alter of [row=>row.drawing.activePart="save",row=>row.operations.push(["PUT","draft"]),row=>row.response=500]) {
    const value=candidate();alter(value[0]);assert.throws(()=>compareSettledD55(baseline,value));
  }
});
