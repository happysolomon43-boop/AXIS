import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {randomUUID} from "node:crypto";
import {withPreview} from "./preview-smoke.mjs";

const {chromium}=await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output=join(process.env.RUNNER_TEMP,"axis-d30-browser");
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
const report={matrix:[],requests:[],focus:[],protectedStateUnchanged:false};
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

async function runContext(browser,touch,generated){
  const context=await browser.newContext({viewport:{width:1360,height:1000},hasTouch:touch,reducedMotion:"no-preference"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
  const page=await context.newPage();
  const requests=[];
  page.on("request",r=>{
    const path=new URL(r.url()).pathname;
    if(path.startsWith("/api/"))requests.push({method:r.method(),kind:path.endsWith("/book-scope")?"book":path.endsWith("/chapter-range")?"range":path.endsWith("/chapters")?"list":"other"});
  });
  const origin=book(page,K),opener=part(origin,"select-book"),group=part(origin,"book-scope");
  const confirm=part(origin,"book-scope-confirm"),clear=part(origin,"book-scope-clear"),status=part(origin,"book-scope-status");
  const marker=part(origin,"range-member"),binder=page.locator('[data-region="binder"]');
  const bookCount=()=>requests.filter(r=>r.kind==="book").length;
  const listCount=()=>requests.filter(r=>r.kind==="list").length;
  const open=async()=>{if(touch)await opener.tap();else{await opener.focus();await page.keyboard.press("Enter");}assert.ok(await confirm.evaluate(e=>document.activeElement===e));};
  try{
    await page.goto("http://localhost:4173/");await opener.waitFor();
    await part(book(page,K2),"book-toggle").click();
    await book(page,K2).locator('[data-chapter-id="'+generated+'"] [data-part="chapter-open"]').press("Enter");
    await part(page,"editor").waitFor();await part(book(page,K2),"book-toggle").click();
    await open();await expectText(status,"4 chapters in this Book.");
    assert.equal(await marker.count(),4);assert.equal(await marker.first().locator("path").getAttribute("stroke-dasharray"),"4 3");
    const before=bookCount();
    if(touch)await confirm.tap();else{await confirm.focus();await page.keyboard.press("Space");}
    await expectText(status,"Book selected. 4 chapters.");assert.ok(await confirm.evaluate(e=>document.activeElement===e));
    await confirm.focus();await page.keyboard.press("Enter");assert.equal(bookCount(),before+1);
    assert.equal(await confirm.getAttribute("aria-disabled"),"true");assert.equal(await marker.first().locator("path").getAttribute("stroke-dasharray"),null);
    const cases=[];
    for(const theme of ["light","dark","sepia"])for(const profile of ["literary","modern","warm"])cases.push({theme,profile,width:1360,scale:16,rtl:false});
    for(const width of [1024,768,767,320])for(const theme of ["light","dark","sepia"])cases.push({theme,profile:"literary",width,scale:16,rtl:false});
    for(const theme of ["light","dark","sepia"])cases.push({theme,profile:"warm",width:320,scale:32,rtl:true});
    const profileChrome=new Map();
    for(const c of cases){
      await page.setViewportSize({width:c.width,height:1000});
      await page.evaluate(({theme,profile,scale,rtl})=>{
        document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=scale+"px";
        document.documentElement.dir=rtl?"rtl":"ltr";
        const leaf=document.querySelector(".ax-leaf");leaf.dataset.theme=theme;leaf.dataset.profile=profile;
      },c);
      const entry={...c,touch,contrast:[],controls:[]};
      const fill=await css(binder,"background-color"),primary=await css(status,"color");
      floor(entry,"status",primary,fill,7);floor(entry,"inert confirm border",await css(confirm,"border-top-color"),fill,3);
      for(const control of [opener,clear]){
        floor(entry,"enabled text",await css(control,"color"),fill,4.5);
        if(!touch){
          await control.hover();const hover=composite(await css(control,"background-color"),fill);
          floor(entry,"hover",await css(control,"color"),hover,4.5);
          // Measure the pressed state while the mouse is held; release away from the control.
          await page.mouse.down();
          try{const active=composite(await css(control,"background-color"),fill);floor(entry,"pressed",await css(control,"color"),active,4.5);}
          finally{await page.mouse.move(0,0);await page.mouse.up();}
        }
      }
      for(const member of await marker.all()){
        const ground=await member.evaluate(e=>getComputedStyle(e.parentElement).backgroundColor);
        const actual=composite(ground,fill);
        floor(entry,"member",await css(member,"color"),actual,4.5);floor(entry,"member rule",await css(member,"color"),actual,3);
        assert.equal(await css(member,"opacity"),"1");assert.equal(await css(member,"animation-name"),"none");
      }
      for(const control of [opener,confirm,clear]){
        await focusThroughKeyboard(page,control);
        const g=await control.evaluate(e=>{
          const s=getComputedStyle(e),r=e.getBoundingClientRect(),b=e.closest('[data-region="binder"]').getBoundingClientRect();
          return {width:r.width,height:r.height,left:r.left,right:r.right,hostLeft:b.left,hostRight:b.right,outline:s.outlineWidth,offset:s.outlineOffset,color:s.outlineColor,transition:s.transitionDuration,animation:s.animationName,font:s.fontSize,wrap:s.whiteSpace};
        });
        assert.ok(g.width>=(touch?44:32)-.1&&g.height>=(touch?44:32)-.1,JSON.stringify(g));
        assert.ok(g.left>=g.hostLeft+3&&g.right<=g.hostRight-3,JSON.stringify(g));
        assert.equal(g.outline,"2px");assert.equal(g.offset,"2px");assert.equal(g.transition,"0s");assert.equal(g.animation,"none");floor(entry,"focus",g.color,fill,3);entry.controls.push(g);
      }
      assert.ok(await binder.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await group.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(c.width===1360){const fingerprint=[fill,primary,await css(status,"font-family"),await css(status,"font-size")];if(profileChrome.has(c.theme))assert.deepEqual(fingerprint,profileChrome.get(c.theme));else profileChrome.set(c.theme,fingerprint);}
      report.matrix.push(entry);
      if((c.width===1360&&c.profile==="literary")||(c.width===320&&c.scale===32))await group.screenshot({path:join(output,[c.theme,c.profile,c.width,c.scale,touch?"coarse":"fine"].join("-")+".png"),animations:"disabled"});
    }
    await page.setViewportSize({width:1360,height:1000});
    await page.evaluate(()=>{document.documentElement.dir="ltr";document.documentElement.style.fontSize="16px";});
    await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});
    await focusThroughKeyboard(page,confirm);assert.equal(await css(confirm,"outline-width"),"2px");assert.notEqual(await css(confirm,"forced-color-adjust"),"none");
    await group.screenshot({path:join(output,"forced-colors-"+touch+".png"),animations:"disabled"});
    await page.emulateMedia({forcedColors:"none",reducedMotion:"reduce"});
    const cdp=await context.newCDPSession(page);
    for(const type of ["achromatopsia","deuteranopia","protanopia","tritanopia"]){
      await cdp.send("Emulation.setEmulatedVisionDeficiency",{type});
      await group.screenshot({path:join(output,type+"-"+touch+".png"),animations:"disabled"});
    }
    await cdp.send("Emulation.setEmulatedVisionDeficiency",{type:"none"});
    // Record a real Chromium page magnification separately from the text-only matrix.
    // This is a pinch/page-scale check, not a claim of desktop browser zoom.
    await cdp.send("Emulation.setPageScaleFactor",{pageScaleFactor:2});
    assert.equal(await page.evaluate(()=>visualViewport.scale),2);
    await group.screenshot({path:join(output,"page-scale-200-"+touch+".png"),animations:"disabled"});
    await cdp.send("Emulation.setPageScaleFactor",{pageScaleFactor:1});
    await clear.focus();await page.keyboard.press("Escape");assert.ok(await opener.evaluate(e=>document.activeElement===e));assert.equal(await group.count(),0);
    await open();
    let release;
    const delayed=new Promise(resolve=>{release=resolve;});
    await page.route("**/book-scope",async route=>{await delayed;await route.continue();});
    await confirm.click();await expectText(status,"Checking Book selection…");const checking=bookCount();
    await confirm.focus();await page.keyboard.press("Enter");assert.equal(bookCount(),checking);
    await part(origin,"select-range").click();assert.equal(await group.count(),0);assert.ok(await part(origin,"range-start").evaluate(e=>document.activeElement===e));
    const late=page.waitForResponse(r=>r.url().endsWith("/book-scope"));release();await late;await page.unroute("**/book-scope");
    assert.equal(await group.count(),0);assert.ok(await part(origin,"chapter-range").isVisible());
    await opener.click();assert.equal(await part(origin,"chapter-range").count(),0);assert.ok(await confirm.evaluate(e=>document.activeElement===e));await clear.click();
    let failure=true;
    await page.route("**/book-scope",async route=>{
      if(failure){failure=false;await route.fulfill({status:500,json:{error:{code:"internal",message:"Internal error",details:null}}});}else await route.continue();
    });
    await open();await confirm.click();await expectText(status,"The Book selection could not be checked.");
    assert.equal(await status.getAttribute("role"),"alert");await confirm.click();await expectText(status,"Book selected. 4 chapters.");
    await page.unroute("**/book-scope");await clear.click();
    await page.route("**/book-scope",route=>route.fulfill({status:200,json:{scope:{books:[K]},chapter_ids:[B,C]}}));
    await open();await confirm.click();await expectText(status,"The chapter list changed. Select the Book again.");
    assert.equal(await marker.count(),0);const refresh=part(origin,"book-scope-refresh");assert.ok(await refresh.evaluate(e=>document.activeElement===e));
    let ledger=[bookCount(),listCount()];await clear.click();await open();assert.deepEqual([bookCount(),listCount()],ledger);
    await confirm.click();await expectText(status,"The chapter list changed. Select the Book again.");
    ledger=[bookCount(),listCount()];await refresh.click();await opener.waitFor();assert.deepEqual([bookCount(),listCount()],[ledger[0],ledger[1]+1]);
    assert.equal(await group.count(),0);assert.ok(await part(origin,"book-toggle").evaluate(e=>document.activeElement===e));
    await page.unroute("**/book-scope");await open();await confirm.click();await expectText(status,"Book selected. 4 chapters.");await clear.click();
    const empty=book(page,Z);await part(empty,"book-toggle").click();await part(empty,"select-book").click();
    await expectText(part(empty,"book-scope-status"),"No chapters in this Book.");assert.equal(await part(empty,"select-range").count(),0);
    await part(empty,"book-scope-confirm").click();await expectText(part(empty,"book-scope-status"),"Book selected. No chapters.");
    assert.equal(await part(empty,"range-member").count(),0);await part(empty,"book-scope-clear").click();await part(empty,"book-toggle").click();
    await part(origin,"chapter-menu-trigger").first().focus();await page.keyboard.press("Enter");
    await part(origin,"chapter-menu").first().waitFor();await page.keyboard.press("Escape");await part(origin,"chapter-menu").first().waitFor({state:"detached"});
    assert.ok(requests.every(r=>r.method==="GET"));
    report.requests.push({touch,book:bookCount(),range:requests.filter(r=>r.kind==="range").length,lists:listCount(),writes:0});
    report.focus.push({touch,open:"Confirm Book",clear:"Select Book",changedRefresh:"Book toggle",menu:"existing navigation"});
  }finally{await context.close();}
}
await withPreview(async()=>{
  sql("TRUNCATE series CASCADE; INSERT INTO series(id,owner_id,title) VALUES ('"+S+"','usr_aa','S'); INSERT INTO books(id,series_id,title,ordinal,author_id) VALUES ('"+K+"','"+S+"','K',1,'usr_aa'),('"+K2+"','"+S+"','K2',2,'usr_aa'),('"+Z+"','"+S+"','Z',3,'usr_aa'); INSERT INTO chapters(id,book_id,order_key) VALUES ('"+D+"','"+K+"','0000003000'),('"+C+"','"+K+"','0000002000'),('"+A+"','"+K+"','0000002000'),('"+B+"','"+K+"','0000001000'),('"+E+"','"+K2+"','0000001000');");
  const made=await api("POST","/books/"+K2+"/chapters",201,{content:"Existing text."});
  await api("POST","/chapters/"+made.chapter.id+"/send",201,{content:"Existing text.",request_id:randomUUID(),base_version:made.version.id,parent_version:made.version.id,base_revision:0});
  const before=protectedState();
  const browser=await chromium.launch({headless:true,...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  try{
    await runContext(browser,false,made.chapter.id);await runContext(browser,true,made.chapter.id);
    assert.deepEqual(protectedState(),before);report.protectedStateUnchanged=true;
  }finally{await browser.close();await writeFile(join(output,"measurements.json"),JSON.stringify(report,null,2));}
});
