import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {readFile,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {fonts,sizes,themes,offsets,inspectLengths,manuscriptParagraphs,measureColumns} from "./measure.mjs";

const here=new URL("./",import.meta.url);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const fallback={literary:"Georgia, serif",modern:"system-ui, sans-serif",warm:"Georgia, serif"};
const validHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const narrowSize=19, narrowWidth=320, narrowMargin=16;
const goldenHash="fb6461f675e86cd8e20ebde40994132a4f00701fbe366a433b1ac7c363a27432";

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

function fallbackConfig(role,theme) {
  const cfg=fonts[role],dark=theme==="dark";
  return {role,theme,size:narrowSize,nominalEm:cfg.em,inset:narrowMargin,
    lineHeight:cfg.lh[dark?1:0],indent:cfg.indent,weight:dark&&role!=="modern"?380:400,
    tracking:dark?.01:0,stack:fallback[role]};
}

export function validateFallbackCase(role,theme,source,fixtureHash,evidence) {
  try{
    const cfg=fallbackConfig(role,theme),paras=manuscriptParagraphs(source);
    const {denied,reference,requestBlocked,faceStatus,loadFailed}=evidence;
    const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<.035;
    assert.equal(fixtureHash,goldenHash);
    assert.equal(digest(source),goldenHash);
    assert.equal(source.trim().split(/\s+/).length,500);
    assert.equal(requestBlocked,true);
    assert.equal(faceStatus,"error");
    assert.equal(loadFailed,true);
    for(const [drawing,expectedFamily] of [[denied,role+", "+cfg.stack],[reference,cfg.stack]]){
      const {viewport,documentWidth,rect,style,paragraphs,screenshot_sha256}=drawing;
      assert.equal(viewport,narrowWidth);
      assert.ok(documentWidth<=viewport);
      assert.ok(near(rect.left,cfg.inset)&&near(rect.right,viewport-cfg.inset)
        &&near(rect.width,viewport-2*cfg.inset)&&rect.height>0);
      assert.ok(near(style.nominalWidth,cfg.nominalEm*cfg.size)&&near(style.maxWidth,viewport-2*cfg.inset));
      assert.ok(near(style.size,cfg.size)&&near(style.lineHeight,cfg.lineHeight*cfg.size)
        &&near(style.tracking,cfg.tracking*cfg.size));
      assert.equal(style.weight,cfg.weight);
      assert.equal(style.opticalSizing,"auto");
      assert.equal(style.family,expectedFamily);
      assert.ok(validHash(screenshot_sha256));
      assert.equal(paragraphs.length,paras.length);
      for(const [i,p] of paragraphs.entries()){
        assert.equal(p.text,paras[i]);
        assert.ok(near(p.indent,i>0?cfg.indent*cfg.size:0));
        assert.ok(p.lines.length>0);
        assert.equal(p.lines.reduce((n,line)=>n+line.glyphRanges,0),
          [...paras[i]].filter(ch=>!/\s/u.test(ch)).length);
        for(const {left,right,top,bottom,glyphRanges} of p.lines){
          assert.ok([left,right,top,bottom].every(Number.isFinite));
          assert.ok(left>=rect.left-.035&&right<=rect.right+.035&&right>left
            &&top>=rect.top-.035&&bottom<=rect.bottom+.035&&bottom>top);
          assert.ok(Number.isInteger(glyphRanges)&&glyphRanges>0);
        }
        assert.ok(p.paintedFonts.length>0);
        for(const {familyName,glyphCount,isCustomFont} of p.paintedFonts){
          assert.ok(familyName&&Number.isInteger(glyphCount)&&glyphCount>0);
          assert.equal(isCustomFont,false);
        }
      }
    }
    assert.deepEqual(denied.rect,reference.rect);
    for(const [i,p] of denied.paragraphs.entries()){
      assert.deepEqual(p.lines,reference.paragraphs[i].lines);
      assert.deepEqual(p.paintedFonts,reference.paragraphs[i].paintedFonts);
    }
    assert.ok(Number.isFinite(denied.canvasWidth)&&Number.isFinite(reference.canvasWidth)
      &&reference.canvasWidth>0&&Math.abs(denied.canvasWidth-reference.canvasWidth)<=.01);
    return {profile:role,theme,nominal_em:cfg.nominalEm,fixture_sha256:fixtureHash,...evidence};
  }catch(error){
    throw new Error("fallback_unverified:"+role,{cause:error});
  }
}

async function fallbackProbe(browser,origin,permit,source,fixtureHash){
  const ctx=await browser.newContext({viewport:{width:narrowWidth,height:600}});
  const blocked=new Set();
  try{
    await ctx.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(permit(url)&&url.pathname.endsWith(".woff2")){blocked.add(url.pathname);return route.abort("failed");}
      return permit(url)?route.continue():route.abort();
    });
    const page=await ctx.newPage();
    await page.goto(origin);
    const cdp=await ctx.newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const paras=manuscriptParagraphs(source);
    const answer={};
    const draw=async(cfg,useDenied)=>{
      const result=await page.evaluate(async({cfg,paras,useDenied})=>{
        window.scrollTo(0,0);
        const article=document.querySelector("article");
        article.replaceChildren(...paras.map(text=>Object.assign(document.createElement("p"),{textContent:text})));
        const family=useDenied?cfg.role+", "+cfg.stack:cfg.stack;
        Object.assign(article.style,{width:cfg.nominalEm+"em",maxWidth:"calc(100vw - "+2*cfg.inset+"px)",
          margin:cfg.inset+"px",fontFamily:family,fontSize:cfg.size+"px",fontWeight:cfg.weight,
          letterSpacing:cfg.tracking+"em",lineHeight:String(cfg.lineHeight),fontOpticalSizing:"auto"});
        for(const [i,p] of Array.from(article.children).entries())p.style.textIndent=i>0?cfg.indent+"em":"0";
        const loadFailed=useDenied?await document.fonts.load(cfg.weight+" "+cfg.size+"px "+cfg.role)
          .then(()=>false,()=>true):null;
        await document.fonts.ready;
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const style=getComputedStyle(article),rect=article.getBoundingClientRect().toJSON();
        const canvas=document.createElement("canvas").getContext("2d");
        canvas.font=cfg.weight+" "+cfg.size+"px "+family;
        return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,rect,
          style:{family:style.fontFamily,weight:Number(style.fontWeight),size:parseFloat(style.fontSize),
            maxWidth:parseFloat(style.maxWidth),nominalWidth:parseFloat(article.style.width)*parseFloat(style.fontSize),
            lineHeight:parseFloat(style.lineHeight),tracking:parseFloat(style.letterSpacing)||0,opticalSizing:style.fontOpticalSizing},
          loadFailed,faceStatus:[...document.fonts].find(face=>face.family===cfg.role)?.status,
          canvasWidth:canvas.measureText(paras.join(" ")).width,
          paragraphs:Array.from(article.children,p=>{
            const chars=p.firstChild,range=document.createRange(),rows=new Map();
            let start=0;
            for(const ch of chars.textContent){
              const end=start+ch.length;
              range.setStart(chars,start);range.setEnd(chars,end);start=end;
              if(/\s/u.test(ch))continue;
              const g=range.getClientRects()[0];
              if(!g||!(g.width>0&&g.height>0))continue;
              const key=(g.top+g.bottom)/2;
              let line=rows.get(key);
              if(!line)rows.set(key,line={left:g.left,right:g.right,top:g.top,bottom:g.bottom,glyphRanges:0});
              line.left=Math.min(line.left,g.left);
              line.right=Math.max(line.right,g.right);
              line.glyphRanges++;
            }
            return {text:chars.textContent,indent:parseFloat(getComputedStyle(p).textIndent),lines:[...rows.values()]};
          })
        };
      },{cfg,paras,useDenied});
      // Capture the current article before reading Chromium's actual per-node painted-font usage.
      result.screenshot_sha256=digest(await page.screenshot({fullPage:true,animations:"disabled"}));
      const {root}=await cdp.send("DOM.getDocument");
      const {nodeIds}=await cdp.send("DOM.querySelectorAll",{nodeId:root.nodeId,selector:"article > p"});
      assert.equal(nodeIds.length,result.paragraphs.length);
      for(const [i,nodeId] of nodeIds.entries()){
        const {fonts:used}=await cdp.send("CSS.getPlatformFontsForNode",{nodeId});
        result.paragraphs[i].paintedFonts=used.map(({familyName,glyphCount,isCustomFont})=>({familyName,glyphCount,isCustomFont}))
          .sort((a,b)=>a.familyName.localeCompare(b.familyName)||a.glyphCount-b.glyphCount);
      }
      return result;
    };
    for(const role of Object.keys(fonts)){
      try{
        const cases=[];
        for(const theme of themes){
          const cfg=fallbackConfig(role,theme);
          const denied=await draw(cfg,true),reference=await draw(cfg,false);
          cases.push(validateFallbackCase(role,theme,source,fixtureHash,{denied,reference,
            requestBlocked:blocked.has("/"+role+".woff2"),faceStatus:denied.faceStatus,loadFailed:denied.loadFailed}));
        }
        const first=cases[0];
        answer[role]={loadFailed:first.loadFailed,faceStatus:first.faceStatus,
          fallbackWidth:first.denied.canvasWidth,referenceWidth:first.reference.canvasWidth,
          columnWidth:first.denied.rect.width,documentWidth:first.denied.documentWidth,fits:true,theme_evidence:cases};
      }catch(error){
        if(error.message==="fallback_unverified:"+role)throw error;
        throw new Error("fallback_unverified:"+role,{cause:error});
      }
    }
    return answer;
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
    let probe;
    try{probe=await fallbackProbe(browser,origin,permit,sample.toString("utf8"),proof.fixture_sha256);}
    finally{if(externalRequests!==0)throw new Error("external_font_request");}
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
