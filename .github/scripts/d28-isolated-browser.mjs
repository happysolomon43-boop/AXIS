import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {mkdirSync,writeFileSync,appendFileSync,mkdtempSync} from "node:fs";
import {tmpdir,platform,release} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {request,withPreview,writeGuard} from "./preview-smoke.mjs";
const {chromium}=await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const out=process.env.AXIS_D28_EVIDENCE;mkdirSync(out,{recursive:true});
const save=(file,value)=>appendFileSync(join(out,file),JSON.stringify(value)+"\n");
const part=(p,n)=>p.locator('[data-part="'+n+'"]');
const row=(p,id)=>p.locator('[data-version-id="'+id+'"]');
const action=(p,id)=>p.locator('[data-target-version="'+id+'"]');
const activate=async l=>{await l.focus();await l.page().keyboard.press("Enter");};
const focus=async l=>assert.equal(await l.evaluate(e=>e===document.activeElement),true);
const waitText=async(p,n,t)=>p.waitForFunction(({n,t})=>document.querySelector('[data-part="'+n+'"]')?.textContent===t,{n,t});
const computed=(l,k)=>l.evaluate((e,k)=>getComputedStyle(e).getPropertyValue(k),k);
const tables=["chapter_versions","ledger","chapter_active","chapter_drafts","blocks","scenes","chapter_write_receipts","snapshot_capture_requests"];
function dbHash(){
  return Object.fromEntries(tables.map(t=>[t,createHash("sha256").update(execFileSync("psql",[process.env.DATABASE_URL,"-Atc","SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM "+t+" t"])).digest("hex")]));
}
const ext=mkdtempSync(join(tmpdir(),"axis-d28-zoom-"));
writeFileSync(join(ext,"manifest.json"),JSON.stringify({manifest_version:3,name:"Axis isolated zoom verifier",version:"1.0",permissions:["tabs"],background:{service_worker:"worker.js"}}));
writeFileSync(join(ext,"worker.js"),"chrome.runtime.onInstalled.addListener(()=>{});");
const themes={
 light:{primary:"#1B1C1E",secondary:"#4A4D52",tertiary:"#62656A",room:"#ECEBE6",pencil:"#DCE7F2",border:"#7E8186",paper:["#F8F8F6","#FCFCFD","#FBF8F2"]},
 dark:{primary:"#D9D6CD",secondary:"#A9A79F",tertiary:"#94938E",room:"#0B0C0E",pencil:"#1B2733",border:"#72757A",paper:["#17181A","#0F1113","#1C1916"]},
 sepia:{primary:"#2B2418",secondary:"#4F4636",tertiary:"#594F3D",room:"#D8CAAD",pencil:"#C8D0D2",border:"#7A6D55",paper:["#EDE3CE","#F0E6D6","#E9DCC1"]}
};
const profiles=["literary","modern","warm"];
function rgba(s){
  if(s==="transparent")return [0,0,0,0];
  if(s[0]==="#")return [...s.slice(1).match(/../g).map(x=>parseInt(x,16)),1];
  const values=s.match(/-?\d*\.?\d+/g).map(Number);
  if(s.startsWith("color(srgb"))return [values[0]*255,values[1]*255,values[2]*255,values[3]??1];
  return [...values.slice(0,3),values[3]??1];
}
function blend(f,b){const [r,g,h,a]=rgba(f);return [r,g,h].map((v,i)=>v*a+rgba(b)[i]*(1-a));}
const lum=rgb=>rgb.map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
const equalColor=(a,b)=>assert.ok(rgba(a).slice(0,3).every((x,i)=>Math.abs(x-rgba(b)[i])<.51),a+" != "+b);
const colorContrast=(a,b,floor)=>{const x=contrast(rgba(a).slice(0,3),rgba(b).slice(0,3));assert.ok(x>=floor,"contrast "+x+" < "+floor);return x;};
const failures=[];
async function record(name,fn){try{await fn();}catch(e){failures.push({name,message:String(e),stack:e.stack});save("failures.jsonl",failures.at(-1));console.error(name,String(e));}}
await withPreview(async()=>{
 for(const coarse of [false,true]){
  const tree=await request(1,"POST","/series",201,{title:"D28 isolated browser "+coarse});
  const first=await request(2,"POST","/books/"+tree.books[0].id+"/chapters",201,{content:"Initial text"});
  const id=first.chapter.id,path="/chapters/"+id;
  const saved=await request(3,"POST",path+"/versions",201,{content:"Base text",...writeGuard(first.version.id)});
  await request(4,"PUT",path+"/draft",200,{content:"Competing head",base_version:saved.version.id,base_revision:0});
  const context=await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(),"axis-d28-browser-")),{
   channel:"chromium",headless:false,viewport:{width:1262,height:900},hasTouch:coarse,
   args:["--disable-extensions-except="+ext,"--load-extension="+ext,"--no-sandbox"]
  });
  try{
   await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),tree.series.id);
   const worker=context.serviceWorkers()[0]??await context.waitForEvent("serviceworker",{timeout:20000});
   const page=context.pages()[0]??await context.newPage();
   await page.goto("http://localhost:4173/");
   const net=[];page.on("request",r=>{if(new URL(r.url()).pathname.startsWith("/api/"))net.push({method:r.method(),path:new URL(r.url()).pathname});});
   const entry=part(page,"chapter-open").first();await entry.waitFor();await activate(entry);await part(page,"editor").waitFor();
   await part(page,"history-door").click();await part(page,"snapshot-filter").waitFor();
   await part(page,"snapshot-named").click();await part(page,"snapshot-empty").waitFor();assert.equal(await part(page,"snapshot-name-action").getAttribute("data-target-version"),saved.version.id);
   await activate(part(page,"snapshot-name-action"));await focus(part(page,"snapshot-name-input"));await activate(part(page,"snapshot-name-cancel"));await focus(part(page,"snapshot-name-action"));
   await page.screenshot({path:join(out,"named-newest-fallback-"+coarse+".png")});await part(page,"snapshot-all").click();
   await row(page,first.version.id).locator('[data-part="version-open"]').click();await part(page,"version-restore").waitFor();
   const restoreResponse=page.waitForResponse(r=>r.url().endsWith("/api"+path+"/restore")&&r.request().method()==="POST");
   await activate(part(page,"version-restore"));
   const rr=await restoreResponse;assert.equal(rr.status(),201);const restored=await rr.json(),v=restored.checkpoint_version_id;assert.ok(v);
   const cp=row(page,v),ordinary=row(page,saved.version.id);
   await cp.waitFor();assert.equal(await cp.locator("bdi").textContent(),"Before restore");
   const original=(await request(5,"GET",path+"/history",200)).versions.find(x=>x.id===v);
   assert.equal(original.source,"checkpoint");assert.equal(original.can_name_snapshot,false);assert.equal(original.word_count,2);
   const dbBefore=dbHash();
   await part(page,"snapshot-named").click();assert.equal(await cp.count(),1);
   await cp.locator('[data-part="version-open"]').click();await part(page,"snapshot-remove").waitFor();
   await activate(part(page,"snapshot-remove"));await part(page,"snapshot-remove-undo").waitFor();await focus(part(page,"snapshot-remove-undo"));
   assert.equal(await cp.count(),0);await part(page,"snapshot-all").click();await cp.waitFor();await action(page,v).waitFor();
   assert.equal(await cp.locator('[data-part="snapshot-name"]').count(),0);
   const removed=(await request(6,"GET",path+"/history",200)).versions.find(x=>x.id===v);
   assert.equal(removed.can_name_snapshot,true);assert.equal(removed.snapshot,null);
   await activate(part(page,"snapshot-remove-undo"));await cp.locator("bdi").waitFor();assert.equal(await cp.locator("bdi").textContent(),"Before restore");
   if(await cp.locator('[data-part="version-open"]').getAttribute("aria-expanded")!=="true")await cp.locator('[data-part="version-open"]').click();
   await part(page,"snapshot-remove").waitFor();await activate(part(page,"snapshot-remove"));await action(page,v).waitFor();
   await activate(action(page,v));await focus(part(page,"snapshot-name-input"));
   await part(page,"snapshot-name-input").fill("W".repeat(201));await page.keyboard.press("Enter");
   await part(page,"snapshot-name-failure").waitFor();assert.equal(await part(page,"snapshot-name-input").getAttribute("aria-invalid"),"true");
   assert.equal(await part(page,"snapshot-name-failure").textContent(),"Use a valid name of at most 200 characters.");
   await activate(part(page,"snapshot-name-cancel"));await focus(action(page,v));await activate(action(page,v));
   await part(page,"snapshot-name-input").fill("Revised checkpoint");
   const setZoom=async z=>{
    const zoom=await worker.evaluate(async({z,url})=>{const tabs=await chrome.tabs.query({});const tab=tabs.find(t=>t.url===url);if(!tab)throw Error("Zoom tab missing");await chrome.tabs.setZoom(tab.id,z);return chrome.tabs.getZoom(tab.id);},{z,url:page.url()});
    assert.equal(zoom,z);
   };
   // Orthogonal binary coverage for the six flags, with full width/theme/profile coverage.
   // Each width/theme/profile receives four cases per pointer, with all flag pairs represented over both pointers.
   for(let w=0;w<6;w++)for(let t=0;t<3;t++)for(let p=0;p<3;p++)for(let f=0;f<4;f++){
    const width=[320,767,768,1261,1262,1440][w],theme=Object.keys(themes)[t],profile=profiles[p],c=coarse?1:0;
    const zoom=(f&1)?2:1,scale=(f&2)?32:16,rtl=!!((f&1)^c),reduced=!!(((f>>1)&1)^c),forced=!!((f&1)^((f>>1)&1)^c);
    const name=[width,theme,profile,zoom,scale,coarse,rtl,reduced,forced].join("-");
    await record(name,async()=>{
     await setZoom(zoom);
     await page.setViewportSize({width:width*zoom,height:900*zoom});
     await page.waitForFunction(({width,zoom})=>innerWidth===width&&Math.abs(devicePixelRatio-zoom)<.05,{width,zoom},{timeout:3000});
     await page.emulateMedia({forcedColors:forced?"active":"none",reducedMotion:reduced?"reduce":"no-preference"});
     await page.evaluate(({theme,profile,scale,rtl})=>{document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=scale+"px";document.documentElement.dir=rtl?"rtl":"ltr";const leaf=document.querySelector(".ax-leaf");if(!leaf)throw Error("missing active leaf");leaf.dataset.profile=profile;},{theme,profile,scale,rtl});
     await page.mouse.move(1,1);
     const input=part(page,"snapshot-name-input");await input.focus();await input.scrollIntoViewIfNeeded();
     // Read the completed resting transition, not an intermediate blend from the previous case.
     await page.waitForTimeout(150);
     const data=await page.evaluate(()=>{
      const styles=(e)=>{const s=getComputedStyle(e),b=e.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,color:s.color,background:s.backgroundColor,border:s.borderTopColor,borderWidth:s.borderTopWidth,outline:s.outlineColor,outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,shadow:s.boxShadow,font:s.fontSize,line:s.lineHeight,weight:s.fontWeight,transition:s.transitionDuration,caret:s.caretColor,overflow:s.overflowY,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,forced:s.forcedColorAdjust};};
      const pick=n=>styles(document.querySelector('[data-part="'+n+'"]'));
      const drawer=styles(document.querySelector('[data-region="drawer"]')),body=pick("drawer-body");
      const palette={};for(const name of ["Canvas","CanvasText","ButtonFace","ButtonText","Highlight","GrayText"]){const el=document.createElement("i");el.style.color=name;document.body.append(el);palette[name]=getComputedStyle(el).color;el.remove();}
      return {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,root:getComputedStyle(document.documentElement).fontSize,coarse:matchMedia("(pointer: coarse)").matches,dir:document.documentElement.dir,drawer,body,filter:pick("snapshot-all"),input:pick("snapshot-name-input"),submit:pick("snapshot-name-submit"),cancel:pick("snapshot-name-cancel"),form:pick("snapshot-name-form"),action:pick("snapshot-name-action"),undo:pick("snapshot-remove-undo"),palette,active:document.activeElement?.getAttribute("data-part"),theme:document.documentElement.dataset.theme,profile:document.querySelector(".ax-leaf").dataset.profile};
     });
     await page.screenshot({path:join(out,"case-"+name+".png"),animations:"disabled"});
     save("matrix.jsonl",{name,revision:process.env.AXIS_D28_REVISION,browser:await worker.evaluate(()=>navigator.userAgent),os:platform()+" "+release(),zoom,textRootScale:scale,forced,reduced,...data});
     assert.equal(data.viewport[0],width);assert.equal(data.coarse,coarse);assert.equal(data.root,scale+"px");assert.equal(data.dir,rtl?"rtl":"ltr");assert.equal(data.theme,theme);assert.equal(data.profile,profile);
     assert.ok(Math.abs(data.drawer.width-(width>=1262?380:width))<=1);assert.ok(Math.abs(data.drawer.height-(width>=1262?data.viewport[1]-48:data.viewport[1]/2))<=1);
     assert.equal(data.body.overflow,"auto");assert.ok(data.body.scrollWidth<=data.body.clientWidth+1,"drawer horizontal overflow");
     assert.ok(data.form.scrollWidth<=data.form.clientWidth+1,"form horizontal overflow");
     for(const x of [data.filter,data.input,data.submit,data.cancel,data.action,data.undo]){assert.ok(x.height>=(coarse?44:32)-.5,"target height");if(coarse)assert.ok(x.width>=43.5,"target width");}
     assert.equal(data.active,"snapshot-name-input");assert.equal(data.input.outlineWidth,"2px");assert.equal(data.input.outlineOffset,"2px");
     assert.ok(data.input.x-4>=data.body.x-.5&&data.input.x+data.input.width+4<=data.body.x+data.body.width+.5,"horizontal focus clipping");
     assert.equal(data.input.font,(width<=767?1:.875)*scale+"px");
     assert.equal(data.filter.font,(width<=767?.9375:.875)*scale+"px");
     assert.equal(data.filter.transition,reduced?"0s":"0.12s");assert.equal(data.undo.transition,"0s");
     const pairs={};
     if(!forced){
      const th=themes[theme];equalColor(data.input.background,th.paper[p]);equalColor(data.input.color,th.primary);equalColor(data.input.caret,th.primary);equalColor(data.input.border,th.border);equalColor(data.input.outline,th.primary);equalColor(data.filter.background,th.pencil);
      pairs.input=colorContrast(data.input.color,data.input.background,7);pairs.border=colorContrast(data.input.border,data.input.background,3);pairs.borderRoom=colorContrast(data.input.border,th.room,3);pairs.focus=colorContrast(data.input.outline,data.input.background,3);pairs.focusRoom=colorContrast(data.input.outline,th.room,3);pairs.filter=colorContrast(data.filter.color,data.filter.background,7);
     }else{
      equalColor(data.input.background,data.palette.Canvas);equalColor(data.input.color,data.palette.CanvasText);equalColor(data.input.caret,data.palette.CanvasText);equalColor(data.input.outline,data.palette.Highlight);
      assert.equal(data.input.forced,"none");assert.equal(data.undo.forced,"auto");
      equalColor(data.input.border,data.palette.CanvasText);equalColor(data.filter.background,data.palette.ButtonFace);equalColor(data.filter.color,data.palette.ButtonText);
     }
     save("ratios.jsonl",{name,pairs});
    });
   }
   await setZoom(1);await page.setViewportSize({width:1262,height:900});await page.waitForFunction(()=>innerWidth===1262&&Math.abs(devicePixelRatio-1)<.05);await page.emulateMedia({forcedColors:"none",reducedMotion:"no-preference"});
   await page.evaluate(()=>{document.documentElement.style.fontSize="16px";document.documentElement.dir="ltr";});
   await activate(part(page,"snapshot-name-cancel"));
   // Verify actual rest/hover/press/expanded metadata across all themes and both source types.
   for(const theme of Object.keys(themes))for(const target of [ordinary,cp])await record("row-"+theme+"-"+coarse+"-"+await target.getAttribute("data-version-id"),async()=>{
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    const open=part(target,"version-open"),th=themes[theme];
    if(await open.getAttribute("aria-expanded")==="true")await open.click();
    await open.scrollIntoViewIfNeeded();await page.mouse.move(1,1);
    const parts=["version-date","version-words","in-book"].map(n=>part(target,n));
    const sample=async state=>{
     const bg=await computed(open,"background-color"),observed=[];
     for(let i=0;i<parts.length;i++)if(await parts[i].count()){
      const ink=await computed(parts[i],"color");equalColor(ink,state==="hover"||state==="press"?th.primary:i===0?th.tertiary:th.secondary);
      const ratio=contrast(rgba(ink).slice(0,3),blend(bg,th.room));assert.ok(ratio>=4.5,"row contrast "+ratio);observed.push({ink,bg,ratio});
     }
     save("row-states.jsonl",{theme,coarse,id:await target.getAttribute("data-version-id"),state,observed});
    };
    await sample("rest");
    if(!coarse){await open.hover();await sample("hover");await page.mouse.down();try{await sample("press");}finally{await page.mouse.move(1,1);await page.mouse.up();}}
    await open.click();await page.mouse.move(1,1);await sample("expanded");
    await open.click();await page.mouse.move(1,1);
   });
   await activate(action(page,v));await part(page,"snapshot-name-input").fill("Revised checkpoint");
   const nameUrl="/api/series/"+tree.series.id+"/named-cuts";
   let releaseResponse;const hold=new Promise(r=>{releaseResponse=r;});
   await page.route("**"+nameUrl,async route=>{if(route.request().method()!=="POST")return route.continue();const response=await route.fetch();await hold;await route.fulfill({response});});
   const start=net.length;await part(page,"snapshot-name-submit").focus();await page.keyboard.press("Enter");await waitText(page,"snapshot-name-status","Naming snapshot…");
   assert.equal(await part(page,"snapshot-name-input").getAttribute("readonly"),"");
   assert.equal(await part(page,"snapshot-name-submit").getAttribute("aria-disabled"),"true");
   assert.equal(await part(page,"snapshot-name-cancel").getAttribute("aria-disabled"),"true");
   assert.equal(await part(page,"snapshot-remove-undo").getAttribute("aria-disabled"),"true");
   assert.equal(await computed(part(page,"snapshot-name-submit"),"opacity"),"1");assert.equal(await computed(part(page,"snapshot-name-submit").locator("span"),"opacity"),"0.4");
   await page.screenshot({path:join(out,"naming-pending-"+coarse+".png")});
   await page.keyboard.press("Enter");await part(page,"snapshot-remove-undo").evaluate(e=>e.click());await part(page,"snapshot-name-submit").focus();releaseResponse();
   await waitText(page,"snapshot-name-status","Snapshot named.");await part(page,"snapshot-remove-undo").waitFor({state:"detached"});await focus(part(cp,"version-open"));
   await page.unroute("**"+nameUrl);
   await part(page,"snapshot-named").click();await cp.waitFor();assert.equal(await cp.locator("bdi").textContent(),"Revised checkpoint");assert.equal(await cp.locator(".ax-history__snapshot-key").textContent(),"A");assert.equal(await cp.locator(".ax-history__snapshot-source").textContent(),"automatic");
   const current=(await request(7,"GET",path+"/history",200)).versions.find(x=>x.id===v);
   assert.equal(current.l_seq,original.l_seq);assert.equal(current.word_count,original.word_count);assert.equal(current.source,"checkpoint");assert.equal(current.snapshot.name,"Revised checkpoint");assert.equal(current.can_name_snapshot,false);assert.notEqual(current.snapshot_lifecycle.snapshot_id,original.snapshot_lifecycle.snapshot_id);
   const after=dbHash();assert.deepEqual(after,dbBefore);save("database.jsonl",{coarse,before:dbBefore,after});
   const names=net.slice(start).filter(x=>x.method==="POST");assert.deepEqual(names,[{method:"POST",path:nameUrl}]);
   if(await part(cp,"version-open").getAttribute("aria-expanded")!=="true")await part(cp,"version-open").click();
   await part(page,"compare").waitFor();await activate(part(page,"compare"));await part(page,"compare-back").waitFor();await activate(part(page,"compare-back"));await part(page,"editor").waitFor();
   assert.equal(await part(page,"editor").count(),1);assert.equal(await part(page,"snapshot-filter").count(),0);await focus(part(page,"editor"));
   await part(page,"history-door").click();await part(page,"snapshot-filter").waitFor();await cp.waitFor();assert.equal(await cp.locator("bdi").textContent(),"Revised checkpoint");
   save("requests.jsonl",{coarse,requests:net});
   await page.screenshot({path:join(out,"restored-history-"+coarse+".png")});
   // Exercise actual D28 History failure/settlement states through the production preview proxy.
   const readUrl="**/api"+path+"/history",versionUrl="**/api"+path+"/versions/"+v,labelUrl="**/api"+path+"/versions/"+v+"/snapshot-label";
   const failure={status:500,contentType:"application/json",body:JSON.stringify({error:{code:"internal",message:"Internal error",details:null}})};
   await part(page,"drawer-close").click();
   let releaseInitial;const initialHeld=new Promise(r=>{releaseInitial=r;});
   await page.route(readUrl,async route=>{await initialHeld;await route.fulfill(failure);});
   await part(page,"history-door").click();await part(page,"reading").waitFor();
   assert.equal(await part(page,"reading").textContent(),"Reading the history.");assert.equal(await part(page,"snapshot-name-action").count(),0);
   await page.screenshot({path:join(out,"initial-loading-"+coarse+".png")});releaseInitial();
   await part(page,"read-failure").waitFor();assert.equal(await part(page,"read-failure").textContent(),"The history could not be read.");
   await page.screenshot({path:join(out,"initial-failure-"+coarse+".png")});await page.unroute(readUrl);
   await activate(part(page,"try-again"));await cp.waitFor();
   await page.route(versionUrl,route=>route.fulfill(failure));
   await part(cp,"version-open").click();await part(page,"version-failure").waitFor();assert.equal(await part(page,"snapshot-remove").count(),0);
   await page.screenshot({path:join(out,"preview-failure-"+coarse+".png")});await page.unroute(versionUrl);
   await activate(part(page,"version-try-again"));await part(page,"snapshot-remove").waitFor();
   let releaseRead;const readHeld=new Promise(r=>{releaseRead=r;});
   await page.route(labelUrl,route=>route.abort("failed"));
   await page.route(readUrl,async route=>{await readHeld;await route.fulfill(failure);});
   const beforeUnknown=net.length;
   await activate(part(page,"snapshot-remove"));await waitText(page,"snapshot-lifecycle-status","Checking snapshot name…");
   const blocked=action(page,saved.version.id);await blocked.waitFor();assert.equal(await blocked.getAttribute("aria-disabled"),"true");
   await blocked.focus();await page.keyboard.press("Enter");assert.equal(await part(page,"snapshot-name-form").count(),0);await focus(blocked);
   assert.equal(await computed(part(page,"snapshot-remove").locator("span"),"opacity"),"0.4");
   await page.screenshot({path:join(out,"checking-blocked-"+coarse+".png")});releaseRead();
   await part(page,"snapshot-lifecycle-check").waitFor();assert.equal(await part(page,"snapshot-lifecycle-failure").textContent(),"The snapshot name change could not be confirmed.");
   assert.equal(await blocked.getAttribute("aria-disabled"),"true");await blocked.focus();await page.keyboard.press("Enter");assert.equal(await part(page,"snapshot-name-form").count(),0);
   await page.screenshot({path:join(out,"unconfirmed-blocked-"+coarse+".png")});
   await page.unroute(labelUrl);await page.unroute(readUrl);await activate(part(page,"snapshot-lifecycle-check"));await part(page,"snapshot-lifecycle-check").waitFor({state:"detached"});
   assert.equal(await cp.locator("bdi").textContent(),"Revised checkpoint");assert.deepEqual(net.slice(beforeUnknown).filter(x=>x.method==="POST"),[{method:"POST",path:"/api"+path+"/versions/"+v+"/snapshot-label"}]);
   await activate(part(page,"snapshot-remove"));await action(page,v).waitFor();await activate(action(page,v));await part(page,"snapshot-name-input").fill("Settled checkpoint");
   await page.route("**"+nameUrl,async route=>{if(route.request().method()!=="POST")return route.continue();const response=await route.fetch();assert.equal(response.status(),201);await route.abort("failed");});
   const beforeLost=net.length;await part(page,"snapshot-name-submit").focus();await page.keyboard.press("Enter");
   await waitText(page,"snapshot-name-status","This version is named.");assert.equal(await part(page,"snapshot-name-input").getAttribute("readonly"),"");
   assert.equal(await part(page,"snapshot-name-input").inputValue(),"Settled checkpoint");assert.equal(await part(page,"snapshot-name-submit").count(),0);await focus(part(page,"snapshot-name-cancel"));
   assert.equal(await part(page,"snapshot-remove-undo").count(),0);assert.equal(await cp.locator("bdi").textContent(),"Settled checkpoint");
   await page.screenshot({path:join(out,"settled-lost-response-"+coarse+".png")});await page.unroute("**"+nameUrl);
   assert.deepEqual(net.slice(beforeLost).filter(x=>x.method==="POST"),[{method:"POST",path:nameUrl}]);await activate(part(page,"snapshot-name-cancel"));
   if(await part(cp,"version-open").getAttribute("aria-expanded")!=="true")await part(cp,"version-open").click();
   await part(page,"snapshot-remove").waitFor();await activate(part(page,"snapshot-remove"));await action(page,v).waitFor();
   await activate(action(page,v));await part(page,"snapshot-name-input").fill("Final checkpoint");
   await page.route(readUrl,route=>route.fulfill(failure));
   await part(page,"snapshot-name-submit").focus();await page.keyboard.press("Enter");await waitText(page,"snapshot-name-status","Snapshot named.");await part(page,"refresh-failure").waitFor();
   assert.equal(await part(page,"refresh-failure").textContent(),"The history could not be refreshed.");assert.equal(await part(page,"snapshot-remove-undo").count(),0);assert.equal(await cp.locator("bdi").textContent(),"Final checkpoint");
   await page.screenshot({path:join(out,"refresh-failure-"+coarse+".png")});await page.unroute(readUrl);await activate(part(page,"refresh-again"));await part(page,"refresh-failure").waitFor({state:"detached"});
   const final=(await request(8,"GET",path+"/history",200)).versions.find(x=>x.id===v);assert.equal(final.snapshot.name,"Final checkpoint");assert.equal(final.l_seq,original.l_seq);assert.equal(final.source,"checkpoint");assert.equal(final.can_name_snapshot,false);
   const finalState=dbHash();assert.deepEqual(finalState,dbBefore);save("database-final.jsonl",{coarse,before:dbBefore,after:finalState});
   save("requests-final.jsonl",{coarse,requests:net});
   await page.screenshot({path:join(out,"completed-"+coarse+".png")});
  }finally{await context.close();}
 }
});
assert.equal(failures.length,0,JSON.stringify(failures.slice(0,8)));
console.log("D28 live preview and recorded browser matrix passed");
