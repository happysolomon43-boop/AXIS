import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {randomUUID} from "node:crypto";
import {withPreview} from "./preview-smoke.mjs";

const {chromium}=await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output=join(process.env.RUNNER_TEMP,"axis-d30-native");
await mkdir(output,{recursive:true});
const S="ser_000000000001",K="bk_000000000001",K2="bk_000000000002",Z="bk_000000000004";
const A="ch_00000000000a",B="ch_00000000000b",C="ch_00000000000c",D="ch_00000000000d",E="ch_00000000000e";
const part=(root,name)=>root.locator('[data-part="'+name+'"]');
const book=(page,id)=>page.locator('[data-book-id="'+id+'"]');
const protectedTables=["series","books","chapters","ledger","chapter_versions","chapter_active","blocks","scenes","chapter_drafts","chapter_pullbacks","named_cuts","snapshot_capture_requests","snapshot_label_lifecycles","chapter_write_receipts"];
const sql=query=>execFileSync("psql",[process.env.DATABASE_URL,"-X","-qAt","-v","ON_ERROR_STOP=1","-c",query],{encoding:"utf8"});
const protectedState=()=>protectedTables.map(t=>sql('SELECT to_jsonb(t)::text FROM '+t+' t ORDER BY to_jsonb(t)::text COLLATE "C"'));
async function api(method,path,status,body){
  const response=await fetch("http://localhost:4173/api"+path,{method,headers:{"X-Axis-User":"usr_aa",...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(response.status,status);
  return response.json();
}
const color=s=>{
  const n=s.match(/\d+(?:\.\d+)?/g).map(Number);
  return {rgb:n.slice(0,3).map(x=>s.startsWith("color(srgb")?x:x/255),alpha:n[3]??1};
};
const composite=(front,back)=>{
  const {rgb,alpha}=color(front),bg=color(back).rgb;
  return "color(srgb "+rgb.map((x,i)=>x*alpha+bg[i]*(1-alpha)).join(" ")+")";
};
const lum=s=>color(s).rgb.map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,b,i)=>a+b*[.2126,.7152,.0722][i],0);
const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
const report={zoom:[],rangeZoom:[],locked:[],released:[],commands:[],firstScene:null,protectedStateUnchanged:false};
function floor(record,label,ink,fill,minimum){
  const value=ratio(ink,fill);
  record.contrast.push({label,value,minimum});
  assert.ok(value>=minimum,label+" contrast "+value);
}
const css=(l,key)=>l.evaluate((e,k)=>getComputedStyle(e).getPropertyValue(k),key);
async function focusThroughKeyboard(page,l){
  await l.focus();await page.keyboard.press("Tab");await page.keyboard.press("Shift+Tab");
  assert.ok(await l.evaluate(e=>document.activeElement===e&&e.matches(":focus-visible")));
}
async function expectText(l,text){await l.filter({hasText:text}).waitFor({state:"visible"});assert.equal(await l.textContent(),text);}


const native=(...args)=>execFileSync("xdotool",args,{encoding:"utf8",timeout:5000}).trim();
async function zoom(page,cdp,touch){
  await page.bringToFront();
  const win=await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds",{windowId:win.windowId,bounds:{windowState:"normal"}});
  await cdp.send("Browser.setWindowBounds",{windowId:win.windowId,bounds:{left:10,top:10,width:640,height:940}});
  native("key","--clearmodifiers","ctrl+0");
  await page.waitForFunction(()=>innerWidth<=660&&innerWidth>=600);
  const initial=await page.evaluate(()=>({width:innerWidth,dpr:devicePixelRatio}));
  // These are native browser chrome shortcuts, not page keyboard events or CSS zoom.
  for(let i=0;i<5;i++){
    native("key","--clearmodifiers","ctrl+equal");
    const level=[1.1,1.25,1.5,1.75,2][i];
    await page.waitForFunction(({base,level})=>Math.abs(devicePixelRatio/base-level)<0.025,{base:initial.dpr,level});
  }
  // Correct for the window manager's client-area decoration, if any.
  for(let i=0;i<3;i++){
    const actual=await page.evaluate(()=>innerWidth);
    if(actual===320)break;
    const {bounds}=await cdp.send("Browser.getWindowBounds",{windowId:win.windowId});
    await cdp.send("Browser.setWindowBounds",{windowId:win.windowId,bounds:{width:bounds.width+(320-actual)*2}});
    await page.waitForFunction(old=>innerWidth!==old,actual);
  }
  const measured=await page.evaluate(()=>({width:innerWidth,dpr:devicePixelRatio,scale:visualViewport.scale,coarse:matchMedia("(pointer: coarse)").matches,root:getComputedStyle(document.documentElement).fontSize}));
  assert.equal(measured.width,320);assert.ok(Math.abs(measured.dpr/initial.dpr-2)<0.025);assert.equal(measured.scale,1);assert.equal(measured.coarse,touch);
  return {initial,measured};
}
async function resetZoom(page,cdp){
  native("key","--clearmodifiers","ctrl+0");
  const {windowId}=await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds",{windowId,bounds:{width:1360,height:940}});
  await page.waitForFunction(()=>innerWidth>=1300);
}
async function checkLocked(page,origin,generated,requests){
  // K2 contains a genuine active version and its real toolbar command is admitted.
  // Hold the command before dispatch to the server, then deliver an exact refusal.
  const target=part(page,"draft-pull-back"),row=part(origin,"chapter-open").first();
  await page.waitForFunction(()=>document.querySelector('[data-part="draft-pull-back"]')?.getAttribute("aria-disabled")==="false");
  let release,arrive;
  const gate=new Promise(resolve=>{release=resolve;}), arrived=new Promise(resolve=>{arrive=resolve;});
  const endpoint="**/chapters/"+generated+"/pull-back";
  await page.route(endpoint,async route=>{
    arrive();await gate;
    await route.fulfill({status:409,json:{error:{code:"pull_back_conflict",message:"Pull back conflict",details:{reason:"active_changed"}}}});
  });
  try{
    const start=requests.length;
    await target.click();await arrived;
    await row.evaluate(e=>{if(e.getAttribute("aria-disabled")!=="true")throw new Error("Draft lock not projected");});
    const opener=part(origin,"select-book"),confirm=part(origin,"book-scope-confirm"),status=part(origin,"book-scope-status"),group=part(origin,"book-scope");
    await opener.click();await expectText(status,"4 chapters in this Book.");
    await confirm.click();await expectText(status,"Book selected. 4 chapters.");
    for(const member of await part(origin,"range-member").all()){
      assert.equal(await css(member,"opacity"),"1");
      assert.equal(await member.locator("path").getAttribute("stroke-dasharray"),null);
    }
    assert.equal(await row.getAttribute("aria-disabled"),"true");
    const current=await part(page,"editor").elementHandle();
    await row.press("Enter");assert.ok(await current.evaluate(e=>e.isConnected));
    await group.screenshot({path:join(output,"released-locked.png"),animations:"disabled"});
    const during=requests.slice(start);
    assert.equal(during.filter(r=>r.method==="POST").length,1);
    assert.equal(during.filter(r=>r.kind==="book").length,1);
    report.locked.push({status:"confirmed",markerOpacity:1,chapterOpenDisabled:true,requests:during});
    await part(origin,"book-scope-clear").click();
  }finally{
    release();
    await page.waitForFunction(()=>document.querySelector('[data-part="chapter-open"]')?.getAttribute("aria-disabled")==="false");
    await page.unroute(endpoint);
  }
}
async function enabledSecondary(page,control,entry,fill,touch){
  assert.equal(await control.getAttribute("aria-disabled"),null);
  const measure=async(label)=>{
    const ink=await css(control,"color"),background=composite(await css(control,"background-color"),fill);
    const border=await css(control,"border-top-color");
    floor(entry,label+" text",ink,background,4.5);
    floor(entry,label+" border inside",border,background,3);
    floor(entry,label+" border outside",border,fill,3);
  };
  await page.mouse.move(0,0);await measure("enabled resting");
  if(!touch){
    await control.hover();await measure("enabled hover");
    await page.mouse.down();
    try{await measure("enabled pressed");}
    finally{await page.mouse.move(0,0);await page.mouse.up();}
  }
}
async function rangeAtZoom(page,origin,binder,entry,touch){
  const group=part(origin,"chapter-range"),opener=part(origin,"select-range"),start=part(origin,"range-start"),end=part(origin,"range-end");
  const confirm=part(origin,"range-confirm"),clear=part(origin,"range-clear"),status=part(origin,"range-status");
  await opener.click();await start.selectOption(B);await end.selectOption(C);
  await expectText(status,"3 chapters in range.");
  const fill=await css(binder,"background-color"),raised=await css(start,"background-color");
  floor(entry,"status",await css(status,"color"),fill,7);
  for(const label of await group.locator("label").all())floor(entry,"field label",await css(label,"color"),fill,4.5);
  for(const control of [start,end]){
    floor(entry,"select text",await css(control,"color"),raised,4.5);
    floor(entry,"select border inside",await css(control,"border-top-color"),raised,3);
    floor(entry,"select border outside",await css(control,"border-top-color"),fill,3);
  }
  await enabledSecondary(page,confirm,entry,fill,touch);
  await confirm.click();await expectText(status,"3 chapters selected.");
  for(const control of [opener,start,end,confirm,clear]){
    await focusThroughKeyboard(page,control);
    const g=await control.evaluate(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect(),b=e.closest('[data-region="binder"]').getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right,hostLeft:b.left,hostRight:b.right,outline:s.outlineWidth,offset:s.outlineOffset,color:s.outlineColor,transition:s.transitionDuration,animation:s.animationName,tag:e.tagName};});
    assert.ok(g.width>=(touch?44:32)-.1&&g.height>=(touch?44:32)-.1,JSON.stringify(g));
    assert.ok(g.left>=g.hostLeft+3&&g.right<=g.hostRight-3,JSON.stringify(g));
    assert.equal(g.outline,"2px");assert.equal(g.offset,"2px");assert.equal(g.transition,"0s");assert.equal(g.animation,"none");
    floor(entry,"focus outside",g.color,fill,3);if(g.tag==="SELECT")floor(entry,"select focus inside",g.color,raised,3);
    entry.controls.push(g);
  }
  for(const member of await part(origin,"range-member").all()){
    const ground=composite(await member.evaluate(e=>getComputedStyle(e.parentElement).backgroundColor),fill);
    floor(entry,"range member",await css(member,"color"),ground,4.5);
    floor(entry,"range rule",await css(member.locator("path"),"stroke"),ground,3);
  }
  assert.ok(await group.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  assert.ok(await binder.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await group.screenshot({path:join(output,"range-zoom-200-"+entry.theme+"-"+touch+".png"),animations:"disabled"});
  await clear.click();
}
async function runContext(browser,touch,generated){
  const context=await browser.newContext({viewport:null,hasTouch:touch,reducedMotion:"reduce"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
  const page=await context.newPage(),cdp=await context.newCDPSession(page);
  const requests=[];
  page.on("request",r=>{const p=new URL(r.url()).pathname;if(p.startsWith("/api/"))requests.push({method:r.method(),kind:p.endsWith("/book-scope")?"book":p.endsWith("/chapter-range")?"range":p.endsWith("/chapters")?"list":p.endsWith("/pull-back")?"pullback":"other"});});
  const origin=book(page,K),opener=part(origin,"select-book"),group=part(origin,"book-scope");
  const confirm=part(origin,"book-scope-confirm"),clear=part(origin,"book-scope-clear"),status=part(origin,"book-scope-status");
  try{
    await page.goto("http://localhost:4173/");await opener.waitFor();
    await part(book(page,K2),"book-toggle").click();
    await book(page,K2).locator('[data-chapter-id="'+generated+'"] [data-part="chapter-open"]').press("Enter");
    await part(page,"editor").waitFor();
    // The released Book can be scoped even while the live Draft holds its command lock.
    if(!touch)await checkLocked(page,origin,generated,requests);
    await part(book(page,K2),"book-toggle").click();
    await opener.click();await confirm.click();await expectText(status,"Book selected. 4 chapters.");
    assert.equal(await part(origin,"chapter-pull-back").count(),0);
    const zoomRecord=await zoom(page,cdp,touch);
    await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-transparency",value:"reduce"},{name:"prefers-reduced-motion",value:"reduce"}]});
    assert.ok(await page.evaluate(()=>matchMedia("(prefers-reduced-transparency: reduce)").matches));
    assert.ok(await page.evaluate(()=>matchMedia("(prefers-reduced-motion: reduce)").matches));
    const binder=page.locator('[data-region="binder"]');
    for(const theme of ["light","dark","sepia"]){
      await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;document.documentElement.dir="rtl";const leaf=document.querySelector(".ax-leaf");leaf.dataset.theme=theme;leaf.dataset.profile="warm";},theme);
      const fill=await css(binder,"background-color");
      assert.equal(color(fill).alpha,1);
      const entry={theme,touch,rtl:true,reducedTransparency:true,...zoomRecord,contrast:[],controls:[]};
      // Exercise an enabled secondary action on the same actual zoomed ground.
      await clear.click();await opener.click();await expectText(status,"4 chapters in this Book.");
      const beforeConfirm=requests.filter(r=>r.kind==="book").length;
      await enabledSecondary(page,confirm,entry,fill,touch);
      assert.equal(requests.filter(r=>r.kind==="book").length,beforeConfirm);
      await confirm.click();await expectText(status,"Book selected. 4 chapters.");
      assert.equal(requests.filter(r=>r.kind==="book").length,beforeConfirm+1);
      floor(entry,"status",await css(status,"color"),fill,7);
      floor(entry,"inert border",await css(confirm,"border-top-color"),fill,3);
      for(const control of [opener,confirm,clear]){
        await focusThroughKeyboard(page,control);
        const g=await control.evaluate(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect(),b=e.closest('[data-region="binder"]').getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right,hostLeft:b.left,hostRight:b.right,outline:s.outlineWidth,offset:s.outlineOffset,color:s.outlineColor,transition:s.transitionDuration,animation:s.animationName};});
        assert.ok(g.width>=(touch?44:32)-.1&&g.height>=(touch?44:32)-.1,JSON.stringify(g));
        assert.ok(g.left>=g.hostLeft+3&&g.right<=g.hostRight-3,JSON.stringify(g));
        assert.equal(g.outline,"2px");assert.equal(g.offset,"2px");assert.equal(g.transition,"0s");assert.equal(g.animation,"none");
        floor(entry,"focus",g.color,fill,3);entry.controls.push(g);
      }
      for(const member of await part(origin,"range-member").all()){
        const ground=composite(await member.evaluate(e=>getComputedStyle(e.parentElement).backgroundColor),fill);
        floor(entry,"member",await css(member,"color"),ground,4.5);
        floor(entry,"member rule",await css(member.locator("path"),"stroke"),ground,3);
        assert.equal(await css(member,"opacity"),"1");
      }
      assert.ok(await binder.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await group.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      report.zoom.push(entry);await group.screenshot({path:join(output,"zoom-200-"+theme+"-"+touch+".png"),animations:"disabled"});
      const rangeEntry={theme,touch,rtl:true,...zoomRecord,contrast:[],controls:[]};
      await rangeAtZoom(page,origin,binder,rangeEntry,touch);
      report.rangeZoom.push(rangeEntry);
      await opener.click();await confirm.click();await expectText(status,"Book selected. 4 chapters.");
    }
    await resetZoom(page,cdp);
    await page.evaluate(()=>document.documentElement.dir="ltr");
    await clear.click();await opener.click();
    // Changed response while focus belongs to an outside native Book toggle.
    let release,arrive;const gate=new Promise(resolve=>{release=resolve;}),arrived=new Promise(resolve=>{arrive=resolve;});
    await page.route("**/book-scope",async route=>{arrive();await gate;await route.fulfill({status:200,json:{scope:{books:[K]},chapter_ids:[B,C]}});});
    await confirm.click();await arrived;const outside=part(origin,"book-toggle");await outside.focus();release();
    await expectText(status,"The chapter list changed. Select the Book again.");assert.ok(await outside.evaluate(e=>e===document.activeElement));
    await page.unroute("**/book-scope");await clear.click();
    await part(origin,"select-range").click();await part(origin,"range-confirm").click();await expectText(part(origin,"range-status"),"1 chapter selected.");
    await opener.click();await confirm.click();await expectText(status,"Book selected. 4 chapters.");
    await part(origin,"select-range").click();await part(origin,"range-confirm").click();await expectText(part(origin,"range-status"),"1 chapter selected.");
    await part(origin,"range-clear").click();
    report.released.push({touch,requests:requests.filter(r=>r.kind==="book"||r.kind==="range"),outsideFocus:true});
    report.commands.push(...requests.filter(r=>r.method!=="GET"));
  }finally{await context.close();}
}
async function firstScene(browser){
  const context=await browser.newContext({viewport:{width:1360,height:900}});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
  const page=await context.newPage();const requests=[];
  page.on("request",r=>{const p=new URL(r.url()).pathname;if(p.startsWith("/api/"))requests.push({method:r.method(),kind:p.endsWith("/book-scope")?"book":p.endsWith("/chapters")?"list":"other"});});
  try{
    await page.goto("http://localhost:4173/");
    const empty=book(page,Z);await part(empty,"book-toggle").click();await part(empty,"select-book").click();await part(empty,"book-scope-confirm").click();
    await expectText(part(empty,"book-scope-status"),"Book selected. No chapters.");
    const start=requests.length;
    await part(empty,"add-first-scene").click();
    await expectText(part(empty,"book-scope-status"),"The chapter list changed. Select the Book again.");
    await part(page,"editor").waitFor();
    assert.equal(await part(empty,"chapter").count(),1);assert.equal(await part(empty,"range-member").count(),0);
    assert.equal(await part(empty,"book-scope-confirm").count(),0);
    const ops=requests.slice(start);assert.equal(ops.filter(r=>r.method==="POST"&&r.kind==="list").length,1);
    assert.equal(ops.filter(r=>r.method==="GET"&&r.kind==="list").length,1);
    assert.equal(ops.filter(r=>r.kind==="book").length,0);
    assert.equal(Number(sql("SELECT count(*) FROM chapters WHERE book_id='"+Z+"'").trim()),1);
    report.firstScene={phase:"changed",requests:ops,onePersistedChapter:true};
    await part(empty,"book-scope").screenshot({path:join(output,"first-scene-changed.png"),animations:"disabled"});
  }finally{await context.close();}
}
await withPreview(async()=>{
  assert.ok(process.env.DISPLAY,"native X11 desktop required");
  sql("TRUNCATE series CASCADE; INSERT INTO series(id,owner_id,title) VALUES ('"+S+"','usr_aa','S'); INSERT INTO books(id,series_id,title,ordinal,author_id,status) VALUES ('"+K+"','"+S+"','K',1,'usr_aa','released'),('"+K2+"','"+S+"','K2',2,'usr_aa','drafting'),('"+Z+"','"+S+"','Z',3,'usr_aa','drafting'); INSERT INTO chapters(id,book_id,order_key) VALUES ('"+D+"','"+K+"','0000003000'),('"+C+"','"+K+"','0000002000'),('"+A+"','"+K+"','0000002000'),('"+B+"','"+K+"','0000001000'),('"+E+"','"+K2+"','0000001000');");
  const made=await api("POST","/books/"+K2+"/chapters",201,{content:"Existing text."});
  await api("POST","/chapters/"+made.chapter.id+"/send",201,{content:"Existing text.",request_id:randomUUID(),base_version:made.version.id,parent_version:made.version.id,base_revision:0});
  const before=protectedState();
  const browser=await chromium.launch({headless:false,args:["--window-size=1360,940","--ozone-platform=x11","--lang=en-US"],...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  try{
    await runContext(browser,false,made.chapter.id);await runContext(browser,true,made.chapter.id);
    assert.deepEqual(protectedState(),before);report.protectedStateUnchanged=true;
    await firstScene(browser);
  }finally{await browser.close();await writeFile(join(output,"measurements.json"),JSON.stringify(report,null,2));}
});
