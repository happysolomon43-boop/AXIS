import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {randomUUID} from "node:crypto";
import {verifyD33PartScope} from "./d33-part-scope.mjs";
import {verifyD34BinderReasons} from "./d34-binder-reasons.mjs";
import {verifyD37Settings} from "./d37-device-settings.mjs";
import {verifyD41Pad} from "./d41-pad-capture.mjs";
import {verifyD42DeviceDraft} from "./d42-device-draft.mjs";
import {verifyD43MenuReasons} from "./d43-menu-reasons.mjs";
import {verifyD44PartReasons} from "./d44-part-reasons.mjs";
import {verifyD45HistoryReasons} from "./d45-history-reasons.mjs";
import {verifyD46CompletionToast} from "./d46-completion-toast.mjs";
import {withPreview,writeGuard} from "./preview-smoke.mjs";

const {chromium}=await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output=join(process.env.RUNNER_TEMP,"axis-d31-browser");
await mkdir(output,{recursive:true});
const S="ser_000000000001",T="ser_000000000002",K="bk_000000000001",K2="bk_000000000002",F="bk_000000000003",Z="bk_000000000004";
const A="ch_00000000000a",B="ch_00000000000b",C="ch_00000000000c",D="ch_00000000000d",E="ch_00000000000e",G="ch_00000000000f";
const ids=[B,A,C,D],path="/books/"+K+"/binder-groups";
const part=(root,name)=>root.locator('[data-part="'+name+'"]');
const book=(page,id=K)=>page.locator('[data-book-id="'+id+'"]');
const row=(root,id)=>root.locator('[data-chapter-id="'+id+'"]');
const sql=q=>execFileSync("psql",[process.env.DATABASE_URL,"-X","-qAt","-v","ON_ERROR_STOP=1","-c",q],{encoding:"utf8"});
const tables=["series","books","chapters","ledger","chapter_versions","chapter_active","blocks","scenes","chapter_drafts","chapter_pullbacks","named_cuts","snapshot_capture_requests","snapshot_label_lifecycles","chapter_write_receipts"];
const protectedState=()=>tables.map(t=>sql("SELECT "+(t==="books"?"(to_jsonb(t)-'parts_revision')":"to_jsonb(t)")+"::text FROM "+t+" t ORDER BY "+(t==="books"?"(to_jsonb(t)-'parts_revision')":"to_jsonb(t)")+'::text COLLATE "C"'));
async function api(method,url,status,body){
  const res=await fetch("http://localhost:4173/api"+url,{method,headers:{"X-Axis-User":"usr_aa",...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const value=await res.json();assert.equal(res.status,status,JSON.stringify(value));return value;
}
async function mutate(change){
  const before=await api("GET",path,200);
  return api("PUT",path,200,{base_token:before.token,...change});
}
const css=(l,key)=>l.evaluate((e,k)=>getComputedStyle(e).getPropertyValue(k),key);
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
function floor(entry,label,ink,fill,min){
  const value=ratio(ink,fill);entry.contrast.push({label,value,min});assert.ok(value>=min,label+" "+value);
}
async function exact(l,text){await l.filter({hasText:text}).waitFor({state:"visible"});assert.equal(await l.textContent(),text);}
async function focus(l){await l.focus();assert.ok(await l.evaluate(e=>document.activeElement===e));}
async function keyboardFocus(page,l){
  await focus(l);await page.keyboard.press("Tab");await page.keyboard.press("Shift+Tab");
  assert.ok(await l.evaluate(e=>document.activeElement===e&&e.matches(":focus-visible")));
}
const report={checkout:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),matrix:[],zoom:[],requests:[],focus:[],layoutBaseline:[],layoutFailures:[],protectedStateUnchanged:false};
async function layoutEvidence(page){
  return page.locator('[data-region="binder"]').evaluate(host=>{
    const box=e=>{
      const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return {part:e.getAttribute("data-part"),className:typeof e.className==="string"?e.className:"",left:r.left,right:r.right,
        width:r.width,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,scrollLeft:e.scrollLeft,
        minInlineSize:s.minInlineSize,gridTemplateColumns:s.gridTemplateColumns,columnGap:s.columnGap,
        paddingInlineStart:s.paddingInlineStart,paddingInlineEnd:s.paddingInlineEnd,overflowX:s.overflowX};
    };
    const books=host.querySelector(".ax-binder-books");
    return {viewport:innerWidth,host:box(host),books:books?box(books):null,rows:[...host.querySelectorAll(".ax-binder-chapter:not([hidden])")]
      .map(row=>({row:box(row),member:row.getAttribute("data-part-member")==="true",children:[...row.children].map(box)}))};
  });
}
const native=(...args)=>execFileSync("xdotool",args,{encoding:"utf8",timeout:5000}).trim();
async function desktopZoom(page,cdp,touch){
  await page.bringToFront();
  const {windowId}=await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"normal"}});
  await cdp.send("Browser.setWindowBounds",{windowId,bounds:{left:10,top:10,width:640,height:940}});
  native("key","--clearmodifiers","ctrl+0");
  await page.waitForFunction(()=>innerWidth<=660&&innerWidth>=600);
  const initial=await page.evaluate(()=>({width:innerWidth,dpr:devicePixelRatio}));
  for(const level of [1.1,1.25,1.5,1.75,2]){
    native("key","--clearmodifiers","ctrl+equal");
    await page.waitForFunction(({base,level})=>Math.abs(devicePixelRatio/base-level)<.025,{base:initial.dpr,level});
  }
  for(let i=0;i<3;i++){
    const actual=await page.evaluate(()=>innerWidth);
    if(actual===320)break;
    const {bounds}=await cdp.send("Browser.getWindowBounds",{windowId});
    await cdp.send("Browser.setWindowBounds",{windowId,bounds:{width:bounds.width+(320-actual)*2}});
    await page.waitForFunction(old=>innerWidth!==old,actual);
  }
  const measured=await page.evaluate(()=>({width:innerWidth,dpr:devicePixelRatio,scale:visualViewport.scale,coarse:matchMedia("(pointer: coarse)").matches}));
  assert.equal(measured.width,320);assert.ok(Math.abs(measured.dpr/initial.dpr-2)<.025);assert.equal(measured.scale,1);assert.equal(measured.coarse,touch);
  return {initial,measured};
}
async function measure(page,origin,entry,touch){
  const binder=page.locator('[data-region="binder"]'),section=part(origin,"parts");
  const fill=await css(binder,"background-color"),status=part(origin,"parts-status");
  floor(entry,"status",await css(status,"color"),fill,7);
  const controls=await origin.locator('.ax-parts button,.ax-parts input,.ax-part button').all();
  for(const c of controls){
    if(!await c.isVisible())continue;
    const inert=await c.getAttribute("aria-disabled")==="true";
    const input=await c.evaluate(e=>e.tagName==="INPUT");
    const border=await css(c,"border-top-color");
    if(input||await c.evaluate(e=>e.classList.contains("ax-button--secondary")))floor(entry,"control border",border,fill,3);
    if(!inert)floor(entry,"enabled text",await css(c,"color"),composite(await css(c,"background-color"),fill),4.5);
    if(!touch&&!input&&!inert){
      await c.hover();floor(entry,"hover",await css(c,"color"),composite(await css(c,"background-color"),fill),4.5);
      await page.mouse.down();
      try{floor(entry,"pressed",await css(c,"color"),composite(await css(c,"background-color"),fill),4.5);}
      finally{await page.mouse.move(0,0);await page.mouse.up();}
    }
    await keyboardFocus(page,c);
    const g=await c.evaluate(e=>{
      const s=getComputedStyle(e),r=e.getBoundingClientRect(),b=e.closest('[data-region="binder"]').getBoundingClientRect();
      return {width:r.width,height:r.height,left:r.left,right:r.right,hostLeft:b.left,hostRight:b.right,outline:s.outlineWidth,offset:s.outlineOffset,color:s.outlineColor,transition:s.transitionDuration,animation:s.animationName};
    });
    assert.ok(g.width>=(touch?44:32)-.1&&g.height>=(touch?44:32)-.1,JSON.stringify(g));
    if(!(g.left>=g.hostLeft+3&&g.right<=g.hostRight-3)){
      const failure={case:entry,control:await c.getAttribute("data-part"),geometry:g,layout:await layoutEvidence(page)};
      report.layoutFailures.push(failure);
      console.error("D31 geometry",JSON.stringify(failure));
      console.error("D31 Binder dimensions",await binder.evaluate(e=>({width:e.clientWidth,scrollWidth:e.scrollWidth,scrollLeft:e.scrollLeft,list:[...e.querySelectorAll(".ax-binder-books,.ax-part,.ax-parts,.ax-binder-chapter")].map(n=>({className:n.className,width:n.clientWidth,scrollWidth:n.scrollWidth,scrollLeft:n.scrollLeft}))})));
      await section.screenshot({path:join(output,"focus-clipping.png"),animations:"disabled"});
    }
    assert.ok(g.left>=g.hostLeft+3&&g.right<=g.hostRight-3,JSON.stringify(g));
    assert.equal(g.outline,"2px");assert.equal(g.offset,"2px");assert.equal(g.transition,"0s");assert.equal(g.animation,"none");
    floor(entry,"focus",g.color,fill,3);entry.controls.push(g);
  }
  for(const c of await origin.locator(".ax-part__counts,.ax-parts__reason,.ax-part__toggle .ax-chevron").all()){
    if(await c.isVisible())floor(entry,"count/reason/glyph",await css(c,"color"),fill,await c.evaluate(e=>e.classList.contains("ax-chevron"))?3:4.5);
  }
  assert.ok(await binder.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  const layout=await layoutEvidence(page);
  assert.ok(layout.books.scrollWidth<=layout.books.clientWidth+1,"Binder chapter list horizontal overflow");
  for(const {row} of layout.rows)if(row.width>0)assert.ok(row.scrollWidth<=row.clientWidth+1,"Chapter row horizontal overflow");
  assert.ok(await section.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
}
async function seed(){
  sql("TRUNCATE series CASCADE; INSERT INTO series(id,owner_id,title) VALUES ('"+S+"','usr_aa','S'),('"+T+"','usr_bb','T'); INSERT INTO books(id,series_id,title,ordinal,author_id) VALUES ('"+K+"','"+S+"','K',1,'usr_aa'),('"+K2+"','"+S+"','K2',2,'usr_aa'),('"+F+"','"+T+"','F',1,'usr_bb'),('"+Z+"','"+S+"','Z',3,'usr_aa'); INSERT INTO chapters(id,book_id,order_key) VALUES ('"+D+"','"+K+"','0000003000'),('"+C+"','"+K+"','0000002000'),('"+A+"','"+K+"','0000002000'),('"+B+"','"+K+"','0000001000'),('"+E+"','"+K2+"','0000001000'),('"+G+"','"+F+"','0000001000');");
  for(const [id,count] of [[B,10],[A,20],[C,3],[D,7]])sql("SELECT commit_inputs('"+S+"','corpus','usr_aa','chapter.version.append','"+JSON.stringify([{kind:"chapter_version",chapter_id:id,content:"word ".repeat(count).trim(),source:"draft_edit",activate:true}])+"'::jsonb)");
  const generated=await api("POST","/books/"+K2+"/chapters",201,{content:"Fixture."});
  await api("POST","/chapters/"+generated.chapter.id+"/send",201,{content:"Fixture.",request_id:randomUUID(),base_version:generated.version.id,parent_version:generated.version.id,base_revision:0});
  return generated.chapter.id;
}
async function exercise(browser,touch,generated){
  const context=await browser.newContext({viewport:{width:1360,height:1000},hasTouch:touch,reducedMotion:"reduce"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
  const page=await context.newPage(),requests=[];
  page.on("request",r=>{
    const p=new URL(r.url()).pathname;
    if(p.startsWith("/api/"))requests.push({method:r.method(),kind:p.endsWith("/binder-groups")?"parts":p.endsWith("/chapter-range")?"range":p.endsWith("/book-scope")?"book":p.endsWith("/chapters")?"list":"other",...(r.method()==="PUT"&&p.endsWith("/binder-groups")?{action:r.postDataJSON().action}:{})});
  });
  const origin=book(page),section=part(origin,"parts"),status=part(origin,"parts-status"),refresh=part(origin,"parts-refresh");
  const count=()=>requests.filter(r=>r.kind==="parts").length;
  try{
    await page.goto("http://localhost:4173/");await exact(status,"No Parts yet.");
    const initialCount=count();assert.equal(initialCount,1);
    await part(book(page,K2),"book-toggle").click();
    await row(book(page,K2),generated).locator('[data-part="chapter-open"]').press("Enter");
    await part(page,"editor").waitFor();await part(book(page,K2),"book-toggle").click();
    // Collect the inherited, ungrouped row geometry before any Part is created.
    // Diagnostic only: do not change layout, scroll position, or any acceptance threshold.
    const baseline=await layoutEvidence(page);
    report.layoutBaseline.push({touch,...baseline});
    console.log("D31 pre-group layout",JSON.stringify(baseline));
    assert.ok(baseline.books.scrollWidth<=baseline.books.clientWidth+1,"Ungrouped Binder horizontal overflow");
    for(const {row} of baseline.rows)if(row.width>0)assert.ok(row.scrollWidth<=row.clientWidth+1,"Ungrouped chapter horizontal overflow");
    await part(origin,"select-range").click();await part(origin,"range-start").selectOption(B);await part(origin,"range-end").selectOption(A);
    await part(origin,"range-confirm").click();await exact(part(origin,"range-status"),"2 chapters selected.");
    await part(origin,"part-create").click();const input=part(origin,"part-name");assert.ok(await input.evaluate(e=>document.activeElement===e));
    await input.press("Enter");await section.getByText("Enter a Part name of 1 to 200 characters on one line.").waitFor();
    await input.fill("  Part One  ");await input.press("Enter");await exact(status,"Part created.");
    const header=part(origin,"part").first(),toggle=part(header,"part-toggle");
    assert.ok(await toggle.evaluate(e=>document.activeElement===e));
    await exact(header.locator(".ax-part__counts span").nth(0),"2 chapters");
    await exact(header.locator(".ax-part__counts span").nth(1),"30 words");
    assert.equal(await toggle.getAttribute("aria-disabled"),"true");
    await part(origin,"range-clear").click();await toggle.click();await exact(status,"Part collapsed.");
    for(const id of [B,A])assert.ok(await row(origin,id).evaluate(e=>e.hidden&&e.inert));
    const noScopeRequests=count();
    await part(origin,"select-book").click();await part(origin,"book-scope-confirm").click();await exact(part(origin,"book-scope-status"),"Book selected. 4 chapters.");
    for(const id of ids)assert.ok(await row(origin,id).isVisible());
    assert.equal(await toggle.getAttribute("aria-disabled"),"true");
    assert.equal(await part(origin,"range-member").count(),4);
    await part(origin,"book-scope-clear").click();assert.equal(count(),noScopeRequests);
    await toggle.click();await exact(status,"Part expanded.");
    await part(header,"part-rename").click();await input.fill("Opening");await input.press("Enter");await exact(status,"Part renamed.");
    assert.equal(await toggle.getAttribute("aria-label"),"Collapse Opening");
    // External legitimate workspace mutation creates a stale token, without a product fault.
    const actual=await api("GET",path,200);await mutate({action:"rename",part_id:actual.parts[0].id,name:"External"});
    await part(header,"part-rename").click();await input.fill("  Retained  ");await input.press("Enter");
    await exact(status,"The chapter list or Parts changed. Refresh Parts.");
    assert.equal(await part(origin,"part").count(),0);await section.getByText("Unapplied Part name").waitFor();
    await refresh.click();await exact(status,"1 Part.");await part(header,"part-rename").click();
    assert.equal(await input.inputValue(),"  Retained  ");await input.press("Escape");
    // True browser network failure (no API/SQL injection, no replay).
    await part(header,"part-rename").click();await input.fill("Offline");
    await context.setOffline(true);
    try{await input.press("Enter");await exact(status,"The Part change could not be confirmed. Refresh Parts.");}
    finally{await context.setOffline(false);}
    await refresh.click();await exact(status,"1 Part.");await section.getByRole("button",{name:"Discard name"}).click();
    await part(header,"part-rename").click();await input.fill("Long "+"אבג".repeat(65));await input.press("Enter");await exact(status,"Part renamed.");
    // Form and header share actual token/contrast checks in all theme/profile variants.
    await part(header,"part-rename").click();
    const cases=[];
    for(const theme of ["light","dark","sepia"])for(const profile of ["literary","modern","warm"])cases.push({theme,profile,width:1360,scale:16,rtl:false});
    for(const width of [1024,768,767,320])for(const theme of ["light","dark","sepia"])cases.push({theme,profile:"literary",width,scale:16,rtl:false});
    for(const theme of ["light","dark","sepia"])cases.push({theme,profile:"warm",width:320,scale:32,rtl:true});
    for(const c of cases){
      await page.setViewportSize({width:c.width,height:1000});
      await page.evaluate(({theme,profile,scale,rtl})=>{
        document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=scale+"px";document.documentElement.dir=rtl?"rtl":"ltr";
        const leaf=document.querySelector(".ax-leaf");if(leaf){leaf.dataset.theme=theme;leaf.dataset.profile=profile;}
      },c);
      const entry={...c,touch,contrast:[],controls:[]};await measure(page,origin,entry,touch);report.matrix.push(entry);
      if(c.width===1360&&c.profile==="literary"||c.width===320&&c.scale===32)await section.screenshot({path:join(output,[c.theme,c.profile,c.width,c.scale,touch?"coarse":"fine"].join("-")+".png"),animations:"disabled"});
    }
    await page.setViewportSize({width:1360,height:1000});await page.evaluate(()=>{document.documentElement.dir="ltr";document.documentElement.style.fontSize="16px";});
    await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});await keyboardFocus(page,input);
    assert.equal(await css(input,"outline-width"),"2px");assert.notEqual(await css(input,"forced-color-adjust"),"none");
    await section.screenshot({path:join(output,"forced-colors-"+touch+".png"),animations:"disabled"});
    await page.emulateMedia({forcedColors:"none",reducedMotion:"reduce"});
    const cdp=await context.newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-transparency",value:"reduce"},{name:"prefers-reduced-motion",value:"reduce"}]});
    assert.ok(await page.evaluate(()=>matchMedia("(prefers-reduced-transparency: reduce)").matches));
    for(const type of ["achromatopsia","deuteranopia","protanopia","tritanopia"]){
      await cdp.send("Emulation.setEmulatedVisionDeficiency",{type});await section.screenshot({path:join(output,type+"-"+touch+".png"),animations:"disabled"});
    }
    await cdp.send("Emulation.setEmulatedVisionDeficiency",{type:"none"});
    await input.press("Escape");await part(header,"part-ungroup").click();await exact(status,"Part ungrouped.");assert.equal(await part(origin,"part").count(),0);
    const empty=book(page,Z);await part(empty,"book-toggle").click();await exact(part(empty,"parts-status"),"No Parts yet.");
    assert.equal(await part(empty,"part-create").count(),0);assert.ok(await part(empty,"add-first-scene").isVisible());
    await part(empty,"book-toggle").click();
    const n=count();await part(origin,"book-toggle").click();await part(origin,"book-toggle").click();await exact(status,"No Parts yet.");assert.equal(count(),n+1);
    assert.ok(requests.filter(r=>r.method!=="GET").every(r=>r.kind==="parts"&&r.method==="PUT"));
    report.requests.push({touch,requests});report.focus.push({touch,create:"Part toggle",rename:"Part toggle",ungroup:"Book toggle"});
  }finally{await context.close();}
}
async function nativeCheck(browser,touch,generated){
  const context=await browser.newContext({viewport:null,hasTouch:touch,reducedMotion:"reduce"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
  const page=await context.newPage();
  try{
    await page.goto("http://localhost:4173/");const origin=book(page),section=part(origin,"parts");
    await exact(part(origin,"parts-status"),"1 Part.");
    await part(book(page,K2),"book-toggle").click();await row(book(page,K2),generated).locator('[data-part="chapter-open"]').press("Enter");await part(page,"editor").waitFor();await part(book(page,K2),"book-toggle").click();
    const cdp=await context.newCDPSession(page),zoom=await desktopZoom(page,cdp,touch);
    await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-transparency",value:"reduce"},{name:"prefers-reduced-motion",value:"reduce"}]});
    await part(origin,"part-rename").click();
    for(const theme of ["light","dark","sepia"]){
      await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;document.documentElement.dir="rtl";const leaf=document.querySelector(".ax-leaf");if(leaf){leaf.dataset.theme=theme;leaf.dataset.profile="warm";}},theme);
      const entry={theme,touch,rtl:true,...zoom,contrast:[],controls:[]};await measure(page,origin,entry,touch);report.zoom.push(entry);
      await section.screenshot({path:join(output,"native-200-"+theme+"-"+touch+".png"),animations:"disabled"});
    }
  }finally{await context.close();}
}
await withPreview(async()=>{
  const generated=await seed(),before=protectedState();
  const headless=await chromium.launch({headless:true,...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  try{await exercise(headless,false,generated);await exercise(headless,true,generated);}finally{await headless.close();await writeFile(join(output,"measurements.json"),JSON.stringify(report,null,2));}
  const nativeCatalogue=await mutate({action:"create",name:"אבג".repeat(65),first_chapter_id:B,last_chapter_id:A});
  const nativeBrowser=await chromium.launch({headless:false,args:["--window-size=1360,940","--ozone-platform=x11","--lang=en-US"],...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  try{await nativeCheck(nativeBrowser,false,generated);await nativeCheck(nativeBrowser,true,generated);
    await mutate({action:"ungroup",part_id:nativeCatalogue.parts[0].id});
    assert.deepEqual(protectedState(),before);report.protectedStateUnchanged=true;
    await verifyD33PartScope({browser:nativeBrowser,output,seed,mutate,book,part,row,desktopZoom,S,K,B,A,C,D});
    await verifyD34BinderReasons({browser:nativeBrowser,output,seed,book,part,desktopZoom,S,K});
    const d37Chapter = await seed();
    await verifyD37Settings({browser:nativeBrowser,output,series:S,bookId:K2,chapterId:d37Chapter,desktopZoom});
    const prepareDesktop=async page=>{
      const cdp=await page.context().newCDPSession(page);
      await page.bringToFront();
      const {windowId}=await cdp.send("Browser.getWindowForTarget");
      await cdp.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"normal"}});
      await cdp.send("Browser.setWindowBounds",{windowId,bounds:{left:10,top:10,width:1440,height:920}});
      native("key","--clearmodifiers","ctrl+0");
      await cdp.detach();
    };
    await verifyD41Pad({browser:nativeBrowser,output,series:S,bookId:K2,chapterId:d37Chapter,desktopZoom,prepareDesktop});
    const d42Chapter=await seed();
    await verifyD42DeviceDraft({browser:nativeBrowser,output,series:S,bookId:K2,chapterId:d42Chapter,desktopZoom,prepareDesktop});
    await seed();
    await verifyD43MenuReasons({browser:nativeBrowser,output,series:S,bookId:K,first:A,second:B,desktopZoom,prepareDesktop});
    await seed();
    await mutate({action:"create",name:"D44 Part",first_chapter_id:B,last_chapter_id:A});
    await verifyD44PartReasons({browser:nativeBrowser,output,series:S,bookId:K,desktopZoom,prepareDesktop});
    await seed();
    const h45=await api("POST","/books/"+K+"/chapters",201,{content:"D45 first saved version."});
    const h45older=await api("POST","/chapters/"+h45.chapter.id+"/versions",201,{content:"D45 first explicitly saved version.",...writeGuard(h45.version.id)});
    const h45newer=await api("POST","/chapters/"+h45.chapter.id+"/versions",201,{content:"D45 second explicitly saved version.",...writeGuard(h45older.version.id)});
    await api("POST","/series/"+S+"/named-cuts",201,{kind:"snapshot",chapter_id:h45.chapter.id,version_id:h45older.version.id,name:"D45 older snapshot"});
    await verifyD45HistoryReasons({browser:nativeBrowser,output,series:S,bookId:K,chapterId:h45.chapter.id,
      older:h45older.version.id,newer:h45newer.version.id,desktopZoom,prepareDesktop});
    await seed();
    const makeD46=async (text,divergent)=>{
      const first=await api("POST","/books/"+K2+"/chapters",201,{content:text});
      const path="/chapters/"+first.chapter.id;
      const sent=await api("POST",path+"/send",201,{content:text,...writeGuard(first.version.id)});
      const detail=await api("GET",path,200);
      await api("PUT",path+"/draft",200,{content:divergent?text+" ":text,base_version:sent.version.id,base_revision:0,
        editor_document:[{kind:"paragraph",text,paragraph_id:detail.blocks[0].block_uid}],paragraph_lineage:[]});
      return first.chapter.id;
    };
    const direct46=await makeD46("D46 Direct.",false), loss46=await makeD46("D46 Lost reply.",false), refusal46=await makeD46("D46 Refusal.",true);
    await verifyD46CompletionToast({browser:nativeBrowser,output,series:S,bookId:K2,direct:direct46,loss:loss46,refusal:refusal46,desktopZoom,prepareDesktop});
  }finally{await nativeBrowser.close();await writeFile(join(output,"measurements.json"),JSON.stringify(report,null,2));}
});
