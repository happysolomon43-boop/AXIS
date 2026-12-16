import {test} from "node:test";
import assert from "node:assert/strict";
import {inspectLengths,validateBaseline} from "./measure.mjs";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";

test("arithmetic is inclusive, complete, integer-based and strict about the longest line",()=>{
  assert.deepEqual(inspectLengths([59,61,67,69],64),{fullLines:4,mean:64,max:69,passes:true});
  assert.equal(inspectLengths([58,61,67,70],64).passes,false);
  assert.equal(inspectLengths([62],65).passes,false);
  assert.equal(inspectLengths([48],50).passes,true);
  assert.throws(()=>inspectLengths([],64),/invalid_measure/);
  assert.throws(()=>inspectLengths([64,NaN],64),/invalid_measure/);
});
test("one failed or missing nominal case cannot qualify activation",()=>{
  const cases=[["literary",64],["modern",56],["warm",72]].flatMap(([profile,target])=>
    ["light","dark","sepia"].flatMap(theme=>[14,17,19,22,28].map(size=>({profile,target,theme,size,delta:0,passes:true}))));
  assert.equal(validateBaseline(cases),true);
  assert.equal(validateBaseline([{...cases[0],passes:false},...cases.slice(1)]),false);
  assert.throws(()=>validateBaseline(cases.slice(0,-1)),/incomplete_measure/);
  assert.throws(()=>validateBaseline([cases[0],...cases.slice(0,-1)]),/invalid_measure/);
});
test("pinned inputs and fixture are checked and local-only refusal precedes browser import",()=>{
  const verify=fileURLToPath(new URL("verify.py",import.meta.url));
  const m=spawnSync("python3",[verify,"--manifest-check"],{encoding:"utf8"});
  assert.equal(m.status,0,m.stderr);
  assert.equal(JSON.parse(m.stdout).faces,12);
  const dir=mkdtempSync(join(tmpdir(),"axis-d38-verify-"));
  try{
    const measure=fileURLToPath(new URL("measure.mjs",import.meta.url));
    const r=spawnSync(process.execPath,[measure,"--assets",dir,"--out",join(dir,"impossible.json")],
      {encoding:"utf8",env:{...process.env,AXIS_BROWSER_MODULE:join(dir,"not-a-browser.mjs")}});
    assert.equal(r.status,1);
    assert.equal(JSON.parse(r.stderr).error,"asset_missing");
  }finally{rmSync(dir,{recursive:true,force:true});}
});
