import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {readFile,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {fonts,sizes,themes,offsets,inspectLengths,measureColumns} from "./measure.mjs";

const here=new URL("./",import.meta.url);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const fallback={literary:"Georgia, serif",modern:"system-ui, sans-serif",warm:"Georgia, serif"};
const validHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);

export function decideWidths(rows,proof) {
  const byKey=new Map(), roles=Object.keys(fonts);
  if(rows.length!==roles.length*sizes.length*themes.length*offsets.length)throw new Error("incomplete_served_matrix");
  for(const row of rows){
    const cfg=Object.hasOwn(fonts,row.profile)?fonts[row.profile]:null;
    const source=proof[row.profile];
    if(!cfg||!sizes.includes(row.size)||!themes.includes(row.theme)||!offsets.includes(row.delta)
      ||row.em!==cfg.em+row.delta||row.target!==cfg.target||!validHash(source?.served_sha256)
      ||row.font_sha256!==source.served_sha256)throw new Error("invalid_served_case");
    const key=[row.profile,row.size,row.theme,row.delta].join(":");
    if(byKey.has(key))throw new Error("duplicate_served_case");
    byKey.set(key,{...row,...inspectLengths(row.lengths,row.target)});
  }
  const choices={};
  const ordered=[...offsets].sort((a,b)=>Math.abs(a)-Math.abs(b)||a-b);
  for(const role of roles){
    const casesByWidth=Object.fromEntries(ordered.map(delta=>[fonts[role].em+delta,
      sizes.flatMap(size=>themes.map(theme=>byKey.get([role,size,theme,delta].join(":"))))
        .filter(r=>r?.passes===true).length]));
    const selected=ordered.find(delta=>casesByWidth[fonts[role].em+delta]===15);
    choices[role]={proposed_em:selected===undefined?null:fonts[role].em+selected,
      measured_at_font_hash:proof[role].served_sha256,passing_by_width:casesByWidth,
      reason:selected===undefined?"no_common_width_in_permitted_range":null};
  }
  return {cases:[...byKey.values()],choices,activation_ready:false,
    qualification:"Development WOFF2 only: fallback parity and product assets have not been qualified."};
}
function stageProof(assets,stage) {
  const child=spawnSync("python3",[fileURLToPath(new URL("stage-served.py",here)),
    "--assets",assets,"--stage",stage,"--verify"],{encoding:"utf8",maxBuffer:64*1024});
  if(child.status!==0)throw new Error("staged_asset_verification_failed");
  const proof=JSON.parse(child.stdout);
  if(Object.keys(proof.roles).length!==3)throw new Error("staged_roles");
  return proof;
}
async function serve(roles,stage){
  const body=new Map();
  let css="body{margin:0}article{padding:0}p{margin:0;white-space:pre-wrap;hyphens:none;text-wrap:pretty}";
  for(const role of Object.keys(fonts)){
    const font=roles[role];
    if(font.filename!==role+".woff2"||!/^(400|[0-9]{2,3} [0-9]{2,3})$/.test(font.weight))throw new Error("staged_face_invalid");
    const bytes=await readFile(resolve(stage,font.filename));
    if(digest(bytes)!==font.served_sha256)throw new Error("staged_asset_changed");
    body.set("/"+role+".woff2",["font/woff2",bytes]);
    css+=`@font-face{font-family:${role};src:url(/${role}.woff2) format(woff2);font-weight:${font.weight};font-display:swap}`;
  }
  body.set("/",["text/html; charset=utf-8",Buffer.from("<!doctype html><meta charset=utf-8><style>"+css+"</style><article></article>")]);
  const server=createServer((req,res)=>{
    const route=req.method==="GET"?body.get(req.url):null;
    if(!route){res.writeHead(404,{"content-type":"text/plain"}).end("Not found");return;}
    res.writeHead(200,{"content-type":route[0],"cache-control":"no-store","content-length":route[1].length,
      "x-content-type-options":"nosniff","connection":"close"}).end(route[1]);
  });
  await new Promise((done,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",done);});
  return {origin:`http://127.0.0.1:${server.address().port}`,server};
}

async function fallbackProbe(browser,origin,permit){
  const ctx=await browser.newContext({viewport:{width:320,height:600}});
  const blocked=new Set();
  try{
    await ctx.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(permit(url)&&url.pathname.endsWith(".woff2")){blocked.add(url.pathname);return route.abort("failed");}
      return permit(url)?route.continue():route.abort();
    });
    const page=await ctx.newPage();
    await page.goto(origin);
    const evidence=await page.evaluate(async stacks=>{
      const answer={};
      const article=document.querySelector("article"), sample="Sphinx of black quartz, judge my vow. The glass reflected pale starlight.";
      const canvas=document.createElement("canvas").getContext("2d");
      for(const [role,stack] of Object.entries(stacks)){
        const paragraph=document.createElement("p");paragraph.textContent=sample;article.replaceChildren(paragraph);
        paragraph.style.fontFamily=role+", "+stack;paragraph.style.fontSize="19px";
        Object.assign(article.style,{maxWidth:"calc(100vw - 32px)",width:"30em",margin:"16px",fontSize:"19px"});
        const loadFailed=await document.fonts.load("400 19px "+role).then(()=>false,()=>true);
        const face=[...document.fonts].find(f=>f.family===role);
        canvas.font="19px "+stack;
        const reference=canvas.measureText(sample).width;
        canvas.font="19px "+role+", "+stack;
        const rendered=canvas.measureText(sample).width;
        const rect=article.getBoundingClientRect();
        answer[role]={loadFailed,faceStatus:face?.status,fallbackWidth:rendered,referenceWidth:reference,
          columnWidth:rect.width,documentWidth:document.documentElement.scrollWidth,
          fits:rect.left>=15&&rect.right<=innerWidth-15&&document.documentElement.scrollWidth<=innerWidth};
      }
      return answer;
    },fallback);
    for(const [role,e] of Object.entries(evidence)){
      if(!blocked.has("/"+role+".woff2")||e.faceStatus!=="error"||!e.loadFailed||!e.fits
        ||e.referenceWidth<=0||Math.abs(e.fallbackWidth-e.referenceWidth)>.01)throw new Error("fallback_unverified:"+role);
    }
    return evidence;
  } finally {await ctx.close();}
}

async function qualify({assets,stage,browserModule}){
  const proof=stageProof(assets,stage);
  const sample=await readFile(new URL("golden.txt",here));
  if(digest(sample)!==proof.fixture_sha256)throw new Error("fixture_changed");
  const {chromium}=await import(pathToFileURL(resolve(browserModule)).href);
  const browser=await chromium.launch({headless:true});
  let temporary;
  try{
    temporary=await serve(proof.roles,stage);
    const {origin}=temporary;
    let externalRequests=0;
    const permit=url=>{if(url.origin===origin)return true;externalRequests++;return false;};
    const page=await browser.newPage({viewport:{width:1600,height:1100}});
    await page.route("**/*",r=>permit(new URL(r.request().url()))?r.continue():r.abort());
    const received=[];
    page.on("response",res=>{
      const u=new URL(res.url());
      if(u.origin===origin&&u.pathname.endsWith(".woff2")){
        received.push((async()=>{
          const role=u.pathname.slice(1,-6);
          assert.equal(res.status(),200);
          assert.equal(res.headers()["content-type"],"font/woff2");
          return [role,digest(await res.body())];
        })());
      }
    });
    await page.goto(origin);
    const rows=await measureColumns(page,sample.toString("utf8"));
    const bytes=await Promise.all(received);
    const served=Object.fromEntries(bytes);
    if(bytes.length!==3)throw new Error("missing_served_responses");
    for(const role of Object.keys(fonts))if(served[role]!==proof.roles[role].served_sha256)throw new Error("font_response_mismatch");
    const decided=decideWidths(rows.map(r=>({...r,font_sha256:served[r.profile]})),proof.roles);
    const probe=await fallbackProbe(browser,origin,permit);
    if(externalRequests!==0)throw new Error("external_font_request");
    return {...decided,proof,observed_response_sha256:served,fallback_reachability:probe,external_requests:externalRequests,
      chromium:await browser.version(),headless:true};
  } finally {
    await browser.close();
    if(temporary)await new Promise(done=>temporary.server.close(done));
  }
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  try{
    const {values}=parseArgs({options:{assets:{type:"string"},stage:{type:"string"},out:{type:"string"}}});
    if(!values.assets||!values.stage||!values.out||!process.env.AXIS_BROWSER_MODULE)throw new Error("usage_requires_assets_stage_out_browser");
    const report=await qualify({assets:resolve(values.assets),stage:resolve(values.stage),browserModule:process.env.AXIS_BROWSER_MODULE});
    await writeFile(resolve(values.out),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
    console.log(JSON.stringify({cases:report.cases.length,choices:report.choices,activation_ready:false}));
  }catch(e){console.error(JSON.stringify({status:"refused",error:e.message.split("\n",1)[0]}));process.exitCode=1;}
}
