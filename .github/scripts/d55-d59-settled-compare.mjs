import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const control = "draft-fullscreen";

export function compareSettledD55(baseline, candidate) {
  assert.deepEqual(baseline.map(row=>row.scenario), ["save","send","default snapshot","conflict","risk"]);
  assert.equal(candidate.length,baseline.length);
  const normalized=structuredClone(candidate);
  const accountedFor=[];
  for (const [i,row] of normalized.entries()) {
    const controls=row.drawing.controls;
    const prior=baseline[i].drawing.controls;
    assert.ok(!prior.some(([name])=>name===control),row.scenario+": D54 has no Full-screen control");
    const added=controls.findIndex(([name])=>name===control);
    assert.equal(controls.filter(([name])=>name===control).length,1,row.scenario+": exactly one eligible D59 control");
    assert.deepEqual(controls[added],[control,"false"],row.scenario+": enabled idle control");
    assert.ok(added+1<controls.length,row.scenario+": Full-screen must be directly before Save");
    assert.equal(controls[added+1][0],"save",row.scenario+": Full-screen placement");
    const beforeSave=prior.findIndex(([name])=>name==="save");
    assert.equal(added,beforeSave,row.scenario+": original Save index");
    const snapshot=prior.findIndex(([name])=>name==="snapshot");
    if(snapshot!==-1)assert.ok(snapshot<added,row.scenario+": after inherited Snapshot");
    accountedFor.push({scenario:row.scenario,index:added,control:controls[added]});
    controls.splice(added,1);
  }
  assert.deepEqual(normalized,baseline,"Every inherited field and ordered control must still match pinned D54");
  return accountedFor;
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  assert.equal(process.argv.length,4,"Supply raw D54 and current settled report paths");
  const [baseline,candidate]=process.argv.slice(2).map(filename=>JSON.parse(readFileSync(filename,"utf8")));
  console.log(JSON.stringify(compareSettledD55(baseline,candidate),null,2));
}
