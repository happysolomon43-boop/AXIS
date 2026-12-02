import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { request, withPreview, writeGuard } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output = join(process.env.RUNNER_TEMP, "axis-d25-browser");
await mkdir(output,{recursive:true});
const part=(page,name)=>page.locator('[data-part="'+name+'"]');
const style=(locator,key)=>locator.evaluate((e,k)=>getComputedStyle(e).getPropertyValue(k),key);
async function keyboardFocus(page,locator){
  await locator.focus();await page.keyboard.press("Tab");await page.keyboard.press("Shift+Tab");
  assert.equal(await locator.evaluate(e=>document.activeElement===e&&e.matches(":focus-visible")),true);
}
const themes=["light","dark","sepia"],profiles=["literary","modern","warm"],widths=[1360,1024,768,320];
const ratios=[];
function channels(color){
  const values=color.replace(/^color\(srgb\s*/,"").match(/\d+(?:\.\d+)?/g).map(Number);
  return {rgb:values.slice(0,3).map(x=>color.startsWith("color(srgb")?x:x/255),alpha:values[3]??1};
}
function composite(color,background){
  const {rgb,alpha}=channels(color),base=channels(background).rgb;
  return "color(srgb "+rgb.map((x,i)=>x*alpha+base[i]*(1-alpha)).join(" ")+")";
}
function luminance(color){
  return channels(color).rgb.map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,b,i)=>a+b*[.2126,.7152,.0722][i],0);
}
function floor(label,a,b,min){const x=luminance(a),y=luminance(b),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05);ratios.push({label,a,b,ratio,min});assert.ok(ratio>=min,JSON.stringify(ratios.at(-1)));}
const cases=[];
for(const theme of themes)for(const profile of profiles)for(const width of widths)for(const scale of [16,32])cases.push({theme,profile,width,scale});
const label=c=>Object.values(c).join("-");
async function configure(page,c){
  await page.setViewportSize({width:c.width,height:900});
  const door=part(page,"binder-door");
  const shown=(await door.getAttribute("aria-pressed"))==="true";
  if(shown!==(c.width>=1024)) await door.click();
  await page.evaluate(({theme,profile,scale})=>{document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=scale+"px";const leaf=document.querySelector(".ax-leaf");leaf.dataset.theme=theme;leaf.dataset.profile=profile;},c);
}
async function geometry(page,action,c,touch,pending){
  const g=await action.evaluate(e=>{const s=getComputedStyle(e),b=e.getBoundingClientRect(),parent=e.parentElement.getBoundingClientRect(),v=e.lastElementChild,vs=getComputedStyle(v);return {w:b.width,h:b.height,x:b.x,right:b.right,parentX:parent.x,parentRight:parent.right,minW:s.minWidth,minH:s.minHeight,font:s.fontSize,line:s.lineHeight,weight:s.fontWeight,border:s.borderTopWidth,display:s.display,wrap:s.whiteSpace,overflow:s.overflowWrap,opacity:s.opacity,contentOpacity:vs.opacity,hidden:[...e.children].slice(0,2).map(x=>[x.getAttribute("aria-hidden"),getComputedStyle(x).visibility,getComputedStyle(x).pointerEvents,getComputedStyle(x).gridArea]),label:v.textContent,scroll:v.scrollWidth,client:v.clientWidth,transition:s.transitionDuration,outline:s.outlineWidth,offset:s.outlineOffset};});
  assert.equal(g.label,pending?"Pulling back...":"Pull back to Draft");
  assert.equal(g.minW,touch?"44px":"24px");assert.equal(g.minH,touch?"44px":"32px");
  assert.ok(g.w>=(touch?44:24)-.1&&g.h>=(touch?44:32)-.1,JSON.stringify(g));
  assert.equal(g.font,(c.width<768?15:14)*c.scale/16+"px");assert.equal(g.line,(c.width<768?22:20)*c.scale/16+"px");
  assert.equal(g.weight,"600");assert.equal(g.border,"0px");assert.equal(g.display,"grid"); /* flex children blockify the declared inline-grid */ assert.equal(g.wrap,"normal");assert.equal(g.overflow,"anywhere");
  assert.equal(g.opacity,"1");assert.equal(g.contentOpacity,pending?"0.4":"1");assert.equal(g.transition,"0s");
  for(const span of g.hidden){assert.deepEqual(span.slice(0,3),["true","hidden","none"]);assert.match(span[3],/^1 \/ 1/);}
  assert.ok(g.right<=g.parentRight+1&&g.x>=g.parentX-1&&g.scroll<=g.client+1,JSON.stringify(g));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  return g;
}
async function fixture(browser,touch,kind){
  const tree=await request(kind,"POST","/series",201,{title:"D25 "+kind});
  const list="/books/"+tree.books[0].id+"/chapters";
  const first=await request(kind,"POST",list,201,{content:"River."});
  const path="/chapters/"+first.chapter.id;
  const sent=await request(kind,"POST",path+"/send",201,{content:"River.",...writeGuard(first.version.id)});
  const V=sent.version.id;
  const detail=await request(kind,"GET",path,200);
  const doc=[{kind:"paragraph",text:"River.",paragraph_id:detail.blocks[0].block_uid}];
  await request(kind,"PUT",path+"/draft",200,{content:kind==="refusal"?"River. ":"River.",base_version:V,base_revision:0,editor_document:doc,paragraph_lineage:[]});
  const context=await browser.newContext({viewport:{width:1360,height:900},hasTouch:touch,reducedMotion:"reduce"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),tree.series.id);
  const page=await context.newPage();
  await page.goto("http://localhost:4173/");
  await part(page,"chapter-open").first().press("Enter");
  const editor=part(page,"editor"),action=part(page,"draft-pull-back");
  await editor.waitFor();await page.waitForFunction(()=>document.querySelector('[data-part="draft-pull-back"]')?.getAttribute("aria-disabled")==="false");
  const handle=await editor.elementHandle();
  const before=await request(kind,"GET",path+"/working-state?view=editor-lineage",200);
  return {tree,list,path,V,doc,context,page,editor,action,handle,before};
}
async function unchanged(f,editable){
  assert.equal(await f.handle.evaluate(e=>e.isConnected&&e===document.querySelector('[data-part="editor"]')&&e.textContent==="River."),true);
  assert.equal(await f.editor.getAttribute("contenteditable"),String(editable));assert.equal(await f.editor.getAttribute("role"),"textbox");
  assert.equal(await f.editor.getAttribute("aria-label"),"Chapter text");assert.equal(await f.editor.getAttribute("aria-multiline"),"true");
}
async function visual(browser,touch){
  const f=await fixture(browser,touch,"visual");const {page,action,context}=f;
  let release;const gate=new Promise(r=>{release=r;});let posts=0;
  try{
    // Keep docked Binder on wide viewports; use its existing door for overlay widths.
    const rest=new Map();
    for(const c of cases){
      await configure(page,c);rest.set(label(c),await geometry(page,action,c,touch,false));
      const ink=await style(action,"color"),shell=await style(page.locator("body"),"background-color"),leaf=page.locator(".ax-leaf");
      floor(label(c)+" action",ink,shell,4.5);floor(label(c)+" manuscript",await style(leaf,"color"),await style(leaf,"background-color"),10.3);
      if(!touch&&c.scale===16&&c.width===1360){
        await action.hover();floor(label(c)+" hover",ink,composite(await style(action,"background-color"),shell),4.5);
        await page.mouse.down();floor(label(c)+" pressed",ink,composite(await style(action,"background-color"),shell),4.5);
        await page.mouse.move(0,0);await page.mouse.up();
      }
    }
    await configure(page,cases[0]);
    await page.route("**/api"+f.path+"/pull-back",async route=>{posts++;assert.deepEqual(route.request().postDataJSON(),{expected_active_version_id:f.V});await gate;await route.continue();});
    await action.focus();await page.keyboard.press("Enter");
    await page.waitForFunction(()=>document.querySelector('[data-part="draft-pull-back"]')?.lastElementChild?.textContent==="Pulling back...");
    assert.equal(await action.getAttribute("aria-disabled"),"true");await unchanged(f,false);
    await page.keyboard.press("Enter");await page.keyboard.press("Space");assert.equal(posts,1);
    const tip=page.locator('[role="tooltip"]').filter({hasText:"Pulling back..."});
    for(const c of cases){
      await configure(page,c);const g=await geometry(page,action,c,touch,true),prev=rest.get(label(c));
      assert.ok(Math.abs(g.w-prev.w)<1&&Math.abs(g.h-prev.h)<1,JSON.stringify({c,g,prev}));
      await keyboardFocus(page,action);await tip.waitFor({state:"visible"});
      assert.equal(await action.getAttribute("aria-describedby"),await tip.getAttribute("id"));
      assert.equal(await style(action,"outline-width"),"2px");assert.equal(await style(action,"outline-offset"),"2px");
      floor(label(c)+" focus",await style(action,"outline-color"),await style(page.locator("body"),"background-color"),3);
      floor(label(c)+" tooltip",await style(tip,"color"),await style(tip,"background-color"),4.5);
      const b=await tip.boundingBox();assert.ok(b.width<=260.1&&b.x>=7.5&&b.x+b.width<=c.width-7.5&&b.y>=7.5&&b.y+b.height<=892.5,JSON.stringify({c,b}));
      assert.equal(await tip.evaluate(e=>e.tabIndex),-1);
    }
    await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});
    assert.equal(await style(action,"forced-color-adjust"),"none");assert.equal(await style(action,"outline-width"),"2px");
    assert.equal(await style(action,"outline-offset"),"2px");assert.equal(await style(action.locator("span").last(),"opacity"),"1");
    await page.screenshot({path:join(output,"pending-"+touch+".png")});
    await page.emulateMedia({forcedColors:"none",reducedMotion:"reduce"});
    await configure(page,cases[0]);await action.focus();release();
    await action.waitFor({state:"detached"});await tip.waitFor({state:"detached"});
    await unchanged(f,true);assert.equal(await f.editor.evaluate(e=>document.activeElement===e),true);assert.equal(posts,1);
  }finally{release();await context.close();}
}
async function settlement(browser,kind,touch){
  const f=await fixture(browser,touch,kind),{page,action,context}=f;
  const posts=[],reads=[],meta=[],working=[],pending=new Set();
  const onRequest=r=>{pending.add(r);const u=new URL(r.url());if(u.pathname==="/api"+f.list&&u.search==="?view=revision-episodes")reads.push(r.method());if(u.pathname==="/api"+f.path+"/draft"&&u.search==="?view=sync")meta.push(r.method());if(u.pathname==="/api"+f.path+"/working-state")working.push(r.method());};
  page.on("request",onRequest);page.on("requestfinished",r=>pending.delete(r));page.on("requestfailed",r=>pending.delete(r));
  try{
    const beforeHistory=await request(kind,"GET",f.path+"/history",200);
    const series=f.tree.series.id;assert.match(series,/^ser_[0-9a-f]{12}$/);
    const ledger=()=>Number(execFileSync("psql",[process.env.DATABASE_URL,"-Atc","SELECT count(*) FROM ledger WHERE series_id='"+series+"' AND op='chapter.pull_back'"],{encoding:"utf8"}).trim());
    const beforeLedger=ledger();
    await page.route("**/api"+f.path+"/pull-back",async route=>{posts.push(route.request().postDataJSON());const response=await route.fetch();assert.equal(response.status(),kind==="refusal"?409:200);if(kind==="loss"||kind==="unusable")await route.abort("failed");else await route.fulfill({response});});
    if(kind==="unusable")await page.route(url=>url.pathname==="/api"+f.list&&url.search==="?view=revision-episodes",async route=>{if(reads.length===1)await route.abort("failed");else await route.continue();});
    await action.focus();await page.keyboard.press("Enter");
    if(kind==="refusal"){
      const status=part(page,"pull-back-failure");await status.waitFor();assert.equal(await status.textContent(),"Your draft and Book version differ. Both have been kept.");
      await page.waitForFunction(()=>document.querySelector('[data-part="draft-pull-back"]')?.getAttribute("aria-disabled")==="false");await unchanged(f,true);
      for(const c of cases){await configure(page,c);await geometry(page,action,c,touch,false);if(c.width>=1024){assert.equal(await status.isVisible(),true);floor(label(c)+" refusal status",await style(status,"color"),await style(page.locator("body"),"background-color"),4.5);}}
      await configure(page,cases[0]);
    }else if(kind==="unusable"){
      const check=part(page,"pull-back-check");await check.waitFor();await unchanged(f,true);
      await part(page,"book-toggle").click();
      assert.equal(await check.isVisible(),true);
      assert.equal(await check.evaluate(e=>e.previousElementSibling?.getAttribute("role")),"status");
      assert.equal(await check.evaluate(e=>e.parentElement.lastElementChild===e),true);
      for(const c of cases){await configure(page,c);const door=part(page,"binder-door");if(await door.getAttribute("aria-pressed")==="false")await door.click();assert.equal(await check.isVisible(),true);assert.equal(await style(check,"position"),"sticky");assert.equal(await style(check,"inset-block-end"),"0px");assert.equal(await style(check,"block-size"),touch?"44px":"32px");assert.equal(await style(part(page,"pull-back-failure"),"inset-block-end"),touch?"44px":"32px");floor(label(c)+" retry",await style(check,"color"),await style(check,"background-color"),7);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);}
      await configure(page,cases[0]);await keyboardFocus(page,check);assert.equal(await style(check,"outline-offset"),"-2px");
      await page.screenshot({path:join(output,"collapsed-unconfirmed.png")});
      await page.keyboard.press("Enter");await check.waitFor({state:"detached"});
      await action.waitFor({state:"detached"});await unchanged(f,true);
    }else{
      await action.waitFor({state:"detached"});await unchanged(f,true);
      assert.equal(await f.editor.evaluate(e=>document.activeElement===e),true);
    }
    await page.waitForTimeout(200);
    assert.deepEqual(posts,[{expected_active_version_id:f.V}]);assert.deepEqual(reads,kind==="unusable"?["GET","GET"]:["GET"]);
    assert.deepEqual(meta,kind==="refusal"?[]:["GET"]);assert.deepEqual(working,kind==="refusal"?[]:["GET"]);
    const after=await request(kind,"GET",f.path+"/working-state?view=editor-lineage",200);
    const history=await request(kind,"GET",f.path+"/history",200);
    assert.equal(history.active_version_id,f.V);assert.equal(history.versions.length,beforeHistory.versions.length+(kind==="refusal"?0:1));
    assert.deepEqual(after.editor_document,f.before.editor_document);
    assert.deepEqual(after.paragraph_lineage,f.before.paragraph_lineage);
    if(kind==="refusal"){assert.deepEqual(after.draft,f.before.draft);assert.equal(after.version.id,f.V);}
    else{
      assert.notEqual(after.version.id,f.V);
      assert.equal(after.version.content,"River.");
      assert.equal(after.sync.state,"being_revised");
      // A successful Pull back retains the acknowledged structured head on the new base.
      // Draft blocks are a projection of the new immutable base, not the
      // preserved editor identity. Assert both projections independently.
      const blocks=after.blocks.map(({ordinal,kind,text,block_uid})=>({
        ordinal,kind,text,block_uid:kind==="paragraph"?block_uid:null,
      }));
      assert.deepEqual(after.draft,{...f.before.draft,base_version:after.version.id,revision:1,blocks});
    }
    assert.equal(ledger()-beforeLedger,kind==="refusal"?0:1);
    assert.equal(pending.size,0);
    console.log("D25 endpoint "+kind,JSON.stringify({posts:posts.length,reads:reads.length,metadata:working.length,notices:meta.length,versionDelta:history.versions.length-beforeHistory.versions.length}));
  }finally{await page.unrouteAll({behavior:"wait"});await context.close();}
}

assert.ok(process.env.AXIS_TEST_DATABASE_URL&&process.env.DATABASE_URL===process.env.AXIS_TEST_DATABASE_URL&&new URL(process.env.DATABASE_URL).pathname==="/axis_test","D25 requires isolated acceptance database");
try{
  await withPreview(async()=>{
    const browser=await chromium.launch({headless:true,...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
    try{await visual(browser,false);await visual(browser,true);await settlement(browser,"loss",false);for(const touch of [false,true])for(const kind of ["refusal","unusable"])await settlement(browser,kind,touch);}
    finally{await browser.close();}
  });
}finally{
  await writeFile(join(output,"contrast.json"),JSON.stringify(ratios,null,2));
  execFileSync("psql",[process.env.DATABASE_URL,"-v","ON_ERROR_STOP=1","-c","TRUNCATE series CASCADE"],{stdio:"inherit"});
}
console.log("D25 physical browser acceptance passed");
