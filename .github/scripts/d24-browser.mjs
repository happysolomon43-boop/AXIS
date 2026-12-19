import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { platform, release } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { request, withPreview } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output=join(process.env.RUNNER_TEMP,"axis-d24-browser");
const mime="application/x-axis-draft-cut";
const part=(page,name)=>page.locator('[data-part="'+name+'"]');
const themes=["light","dark","sepia"],profiles=["literary","modern","warm"];
const p=(text,paragraph_id)=>({kind:"paragraph",text,paragraph_id});
const P="dp_00000000-0000-4000-8000-000000000001";
const S="dp_00000000-0000-4000-8000-000000000004";
const J="dp_00000000-0000-4000-8000-000000000005";
const raw=doc=>doc.map(x=>x.kind==="heading"?"# "+x.text:x.kind==="scene_break"?(["---","***","* * *"].includes(x.text)?x.text:"* * *"):x.text).filter(Boolean).join("\n\n");
const drawnText=doc=>doc.map(x=>x.kind==="scene_break"?"":x.text);
const equal=(a,b,label)=>assert.ok(isDeepStrictEqual(a,b),label);
const native=(...args)=>execFileSync("xdotool",args,{encoding:"utf8",timeout:5000});
const key=async(keys)=>{native("key","--clearmodifiers",...keys.split(" "));await delay(180);};
const evidence=[];
function record(label,details={}){const entry={label,...details};evidence.push(entry);console.log(JSON.stringify(entry));}
async function head(chapter){
 const r=await fetch("http://localhost:4173/api/chapters/"+chapter+"/working-state?view=editor-lineage",{headers:{"X-Axis-User":"usr_alice"}});
 assert.equal(r.status,200);return r.json();
}
async function awaitHead(f,doc,lineage,description){
 for(let n=0;n<160;n++){
  const h=await head(f.chapter);
  if(isDeepStrictEqual(h.editor_document,doc)&&isDeepStrictEqual(h.paragraph_lineage??[],lineage)&&h.draft?.content===raw(doc)){
   assert.equal(h.version.id,f.version);record(description,{revision:h.draft.revision});return h;
  }
  await delay(100);
 }
 throw Error("Exact persisted document/lineage/raw not observed: "+description);
}
async function fixture(browser,texts,withLineage=false){
 const tree=await request("seed series","POST","/series",201,{title:"D24 isolated browser"});
 const first=await request("seed chapter","POST","/books/"+tree.books[0].id+"/chapters",201,{content:texts.join("\n\n")});
 const chapter=first.chapter.id,version=first.version.id;
 const state=await head(chapter);
 const doc=state.blocks.map((b,i)=>b.kind==="paragraph"?p(b.text,withLineage&&i===2?P:b.block_uid):{kind:b.kind,text:b.kind==="scene_break"?(["---","***","* * *"].includes(b.text)?b.text:"* * *"):b.text,paragraph_id:null});
 const lineage=withLineage?[{kind:"merge",old_id:J,new_id:doc[1].paragraph_id},{kind:"split",old_id:S,new_id:P}]:[];
 await request("seed head","PUT","/chapters/"+chapter+"/draft",200,{content:raw(doc),base_version:version,base_revision:0,editor_document:doc,paragraph_lineage:lineage});
 const context=await browser.newContext({viewport:null,reducedMotion:"reduce"});
 await context.addInitScript(({series,mime})=>{
  localStorage.setItem("axis.lastSeriesId",series);
  // Test-only passive observers: never mutate the clipboard or intercept dispatch.
  window.__d24={events:[],animate:0,context:0};
  window.__d24.attach=(editor)=>{for(const type of ["copy","cut","paste"])editor.addEventListener(type,e=>{
   const d=e.clipboardData;
   const types=Array.from(d?.types??[]);
   const ticket=d?.getData(mime)??"",html=d?.getData("text/html")??"";
   const copyMime="application/x-axis-draft-copy";
   window.__d24.events.push({type,trusted:e.isTrusted,types,
    ...(types.includes(copyMime)?{copyEnvelope:{plain:d.getData("text/plain"),html,ticket:d.getData(copyMime)}}:{}),
    canonical:/^axis-cut-v1:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ticket),
    htmlClean:!/(?:block_uid|data-block-uid|axis-cut-v1:|dp_[0-9a-f-]{36}|b_[0-9a-f]{12})/.test(html),
    plainPresent:types.includes("text/plain")});
  });};
  document.addEventListener("contextmenu",e=>{if(e.isTrusted&&e.target.closest?.('[data-part="editor"]'))window.__d24.context++;});
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(...args){if(this.closest?.('[data-surface="draft"]'))window.__d24.animate++;return animate.apply(this,args);};
 },{series:tree.series.id,mime});
 const page=await context.newPage();await page.goto("http://localhost:4173/");
 await part(page,"chapter-open").first().click();
 await part(page,"editor").waitFor();await page.bringToFront();await part(page,"editor").focus();
 const editor=part(page,"editor");
 assert.equal(await editor.getAttribute("aria-label"),"Chapter text");
 assert.equal(await editor.getAttribute("role"),"textbox");assert.equal(await editor.getAttribute("aria-multiline"),"true");
 await page.evaluate(()=>{window.__d24.editor=document.querySelector('[data-part="editor"]');window.__d24.attach(window.__d24.editor);});
 const point=await editor.evaluate(e=>{
  const r=e.firstElementChild.getBoundingClientRect(),border=(outerWidth-innerWidth)/2;
  return {x:Math.round(screenX+border+r.left+Math.min(20,r.width/2)),y:Math.round(screenY+outerHeight-innerHeight-border+r.top+r.height/2)};
 });
 native("mousemove",String(point.x),String(point.y),"click","1");
 await delay(150);
 assert.equal(await editor.evaluate(e=>document.activeElement===e&&document.hasFocus()),true,"native desktop focus");
 await awaitHead({chapter,version},doc,lineage,"seed confirmed");
 return {context,page,editor,chapter,version,doc,lineage};
}
async function select(f,first,last=first,start=0,end=null){
 await f.page.evaluate(({first,last,start,end})=>{
  const e=document.querySelector('[data-part="editor"]');e.focus();
  const a=e.children[first],b=e.children[last],an=a.firstChild?.nodeType===3?a.firstChild:a,bn=b.firstChild?.nodeType===3?b.firstChild:b;
  const r=document.createRange();
  r.setStart(an,start);r.setEnd(bn,end??(bn.nodeType===3?bn.textContent.length:0));
  const s=window.getSelection();s.removeAllRanges();s.addRange(r);
 },{first,last,start,end});
 await delay(120);
}
async function caret(f,i,atEnd=true){
 const length=await f.editor.locator(":scope > p").nth(i).evaluate(e=>e.textContent.length);
 await select(f,i,i,atEnd?length:0,atEnd?length:0);
}
async function texts(f,expected){
 await f.page.waitForFunction(expected=>JSON.stringify([...document.querySelector('[data-part="editor"]').children].map(e=>e.textContent))===JSON.stringify(expected),expected,{timeout:4000});
}
async function eventCount(f){return f.page.evaluate(()=>window.__d24.events.length);}
async function checkedEvent(f,type,before,requireTicket){
 try{await f.page.waitForFunction(n=>window.__d24.events.length>n,before,{timeout:4000});}
 catch(error){await screenshot(f,"missing-event-"+type);throw error;}
 const events=await f.page.evaluate(n=>window.__d24.events.slice(n),before);
 assert.equal(events.length,1,"one native clipboard event");
 const e=events[0];assert.equal(e.type,type);assert.equal(e.trusted,true);
 if(requireTicket){assert.ok(e.types.includes(mime),"native clipboard stripped custom MIME");assert.equal(e.canonical,true);}
 assert.equal(e.htmlClean,true);
 record("native "+type,{types:e.types,customCanonical:e.canonical,trusted:e.trusted});
 return e;
}
async function gesture(f,type,shortcut,requireTicket=false){
 const n=await eventCount(f);await key(shortcut);return checkedEvent(f,type,n,requireTicket);
}
async function sameMount(f){
 assert.equal(await f.page.evaluate(()=>window.__d24.editor===document.querySelector('[data-part="editor"]')),true);
 assert.equal(await f.editor.evaluate(e=>document.activeElement===e),true);
 assert.equal(await f.page.evaluate(()=>window.__d24.animate),0);
 assert.equal(await f.editor.locator("[data-block-uid],[data-paragraph-id]").count(),0);
}
async function saved(f,doc,lineage,label){await texts(f,drawnText(doc));return awaitHead(f,doc,lineage,label);}
async function screenshot(f,label){await f.page.screenshot({path:join(output,label+".png"),animations:"disabled",caret:"hide"});}
async function menu(f,type,requireTicket){
 const count=await eventCount(f),before=await f.page.evaluate(()=>window.__d24.context);
 await key("Shift+F10");
 await f.page.waitForFunction(n=>window.__d24.context>n,before,{timeout:3000});
 // Native Chromium menu is outside the document. Use the OS accessibility
 // bridge to locate and click the actual enabled command, not a DOM imitation.
 const label=type==="cut"?"Cut":type==="copy"?"Copy":"Paste";
 let coords;
 try{coords=execFileSync("/usr/bin/python3",[new URL("./d24-native-menu.py",import.meta.url).pathname,label],{encoding:"utf8",timeout:6000}).trim();}
 catch(error){execFileSync("scrot",["--overwrite",join(output,"native-menu-"+type+".png")],{timeout:5000});throw error;}
 const [x,y]=coords.split(" ").map(Number);
 assert.ok(Number.isInteger(x)&&Number.isInteger(y),"native menu command unavailable");
 native("mousemove",String(x),String(y),"click","1");
 await delay(200);
 await checkedEvent(f,type,count,requireTicket);
 record("native context menu "+label);
}
function contrast(a,b){
 function lum(s){const n=s.match(/[\d.]+/g).slice(0,3).map(Number);return n.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);}
 const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
await mkdir(output,{recursive:true});
try{
 await withPreview(async()=>{
  assert.ok(process.env.DISPLAY,"native X11 desktop required");
  const browser=await chromium.launch({headless:false,args:["--start-maximized","--ozone-platform=x11","--force-renderer-accessibility","--disable-features=Translate","--lang=en-US"],...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  record("environment",{browser:browser.version(),os:platform()+" "+release(),display:"X11 virtual desktop",input:"xdotool X11 native keyboard/mouse"});
  let f;
  try{
   f=await fixture(browser,["Alpha.","River.","Mere.","Brook."],true);
   const D0=f.doc,L0=f.lineage,D1=[D0[0],D0[3]],D2=[...D1,D0[1],D0[2]];
   await f.page.evaluate(()=>{const e=window.__d24.editor;window.__d24.untouched=[e.children[0],e.children[3]];});
   await select(f,1,2);
   await gesture(f,"cut","ctrl+x",true);
   record("OS clipboard targets",{targets:execFileSync("xclip",["-selection","clipboard","-o","-t","TARGETS"],{encoding:"utf8",timeout:5000}).trim().split(/\s+/)});
   await saved(f,D1,[],"whole-run cut confirmed");
   await caret(f,1);
   await gesture(f,"paste","ctrl+v",true);
   await saved(f,D2,L0,"whole-run move confirmed after cut acknowledgement");
   await sameMount(f);
   assert.equal(await f.page.evaluate(()=>{const e=window.__d24.editor,s=getSelection();return e.children[0]===window.__d24.untouched[0]&&e.children[1]===window.__d24.untouched[1]&&s.isCollapsed&&s.anchorNode.parentElement===e.lastElementChild&&s.anchorOffset===e.lastElementChild.textContent.length;}),true);
   await screenshot(f,"keyboard-move");
   for(const [shortcut,doc,lineage,label] of [["ctrl+z",D1,[],"undo paste"],["ctrl+z",D0,L0,"undo cut"],["ctrl+y",D1,[],"redo cut"],["ctrl+y",D2,L0,"redo paste"]]){
    await key(shortcut);await saved(f,doc,lineage,label);
   }
   await caret(f,0,false);await gesture(f,"paste","ctrl+v",true);
   await f.page.waitForFunction(()=>document.querySelector('[data-part="editor"]').children.length>4);
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const replay=await head(f.chapter),ids=replay.editor_document.map(x=>x.paragraph_id);
   assert.equal(new Set(ids).size,ids.length);for(const item of D2)assert.ok(ids.includes(item.paragraph_id));
   assert.ok(ids.some(id=>id.startsWith("dp_")&&!D2.some(x=>x.paragraph_id===id)));
   equal(replay.paragraph_lineage,L0,"replay retained unrelated lineage");
   await key("ctrl+z");await saved(f,D2,L0,"ordinary replay undo");
   // Copy must remain the native ordinary path, even with identical text.
   await select(f,2,3);
   const copiedEvent=await gesture(f,"copy","ctrl+c");
   assert.ok(!copiedEvent.types.includes(mime));
   await caret(f,0,false);await gesture(f,"paste","ctrl+v");
   await f.page.waitForFunction(()=>document.querySelector('[data-part="editor"]').children.length>4);
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const copiedHead=await head(f.chapter),copyIds=copiedHead.editor_document.map(x=>x.paragraph_id);
   assert.equal(new Set(copyIds).size,copyIds.length);
   for(const item of D2)assert.ok(copyIds.includes(item.paragraph_id));
   assert.ok(copyIds.some(id=>id.startsWith("dp_")&&!D2.some(x=>x.paragraph_id===id)));
   equal(copiedHead.paragraph_lineage,L0,"ordinary copy preserves unrelated lineage");
   await key("ctrl+z");await saved(f,D2,L0,"keyboard copy ordinary undo");
   // D53: physical single-paragraph Copy/Paste is a separate capability.
   const copyMime="application/x-axis-draft-copy";
   await select(f,2,2);
   const singleCopy=await gesture(f,"copy","ctrl+c");
   assert.ok(singleCopy.types.includes(copyMime) && !singleCopy.types.includes(mime));
   assert.equal(singleCopy.copyEnvelope.plain,D2[2].text);
   assert.equal(singleCopy.copyEnvelope.html,'<p data-block="paragraph">'+D2[2].text+'</p>');
   assert.match(singleCopy.copyEnvelope.ticket,/^axis-copy-v1:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
   await saved(f,D2,L0,"D53 native Copy kept the source untouched");
   await caret(f,3);
   const singlePaste=await gesture(f,"paste","ctrl+v");
   assert.ok(singlePaste.types.includes(copyMime) && !singlePaste.types.includes(mime));
   assert.equal(singlePaste.copyEnvelope.plain,singleCopy.copyEnvelope.plain);
   assert.equal(singlePaste.copyEnvelope.ticket,singleCopy.copyEnvelope.ticket);
   record("D53 native Copy envelope",{plain:singleCopy.copyEnvelope.plain,
    html:singleCopy.copyEnvelope.html,matchedTicket:true});
   await f.page.waitForFunction(()=>document.querySelector('[data-part="editor"]').children.length===5);
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const one=await head(f.chapter), copyDoc=one.editor_document, fresh=copyDoc[4]?.paragraph_id;
   assert.match(fresh,/^dp_/);
   assert.ok(D2.every(x=>x.paragraph_id!==fresh));
   equal(copyDoc,[...D2,p(D2[2].text,fresh)],"D53 copied exact paragraph with a fresh ID");
   const nextLineage=[{kind:"copy",old_id:D2[2].paragraph_id,new_id:fresh},...L0];
   await saved(f,copyDoc,nextLineage,"D53 physical copy saved private provenance");
   await key("ctrl+z");await saved(f,D2,L0,"D53 native copy undo");
   await key("ctrl+y");await saved(f,copyDoc,nextLineage,"D53 native copy redo");
   await key("ctrl+z");await saved(f,D2,L0,"D53 restore fixture for inherited probes");
   await f.page.reload();await part(f.page,"chapter-open").first().click();await f.editor.waitFor();await texts(f,D2.map(x=>x.text));
   await awaitHead(f,D2,L0,"guarded head reopen");
   await f.context.close();f=null;

   f=await fixture(browser,["He nodded.","He nodded.","Brook."]);
   const same=f.doc;
   await select(f,0);await gesture(f,"cut","ctrl+x",true);await saved(f,same.slice(1),[],"duplicate-text cut");
   await caret(f,0);await gesture(f,"paste","ctrl+v",true);await saved(f,[same[1],same[0],same[2]],[],"duplicate text exact ID order");
   await select(f,0);await gesture(f,"cut","ctrl+x",true);await saved(f,[same[0],same[2]],[],"new cut");
   await select(f,1);await gesture(f,"cut","ctrl+x",true);await saved(f,[same[0]],[],"second cut supersedes");
   await caret(f,0);await gesture(f,"paste","ctrl+v",true);await saved(f,[same[0],same[2]],[],"second cut move");
   await select(f,1);await gesture(f,"cut","ctrl+x",true);await saved(f,[same[0]],[],"plain shortcut cut");
   await caret(f,0);await gesture(f,"paste","ctrl+shift+v");
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const plain=await head(f.chapter);assert.ok(!plain.editor_document.some(n=>n.paragraph_id===same[2].paragraph_id),"plain paste must not retain cut identity");
   await f.context.close();f=null;

   f=await fixture(browser,["River.","Mere."]);
   const all=f.doc;
   await select(f,0,1);await gesture(f,"cut","ctrl+x",true);await texts(f,[""]);
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const placeholder=await head(f.chapter);assert.equal(placeholder.editor_document.length,1);assert.equal(placeholder.editor_document[0].text,"");
   assert.ok(placeholder.editor_document[0].paragraph_id.startsWith("dp_"));assert.ok(!all.some(x=>x.paragraph_id===placeholder.editor_document[0].paragraph_id));
   await caret(f,0,false);await gesture(f,"paste","ctrl+v",true);await saved(f,all,[],"all-cut placeholder replacement");
   await f.context.close();f=null;

   f=await fixture(browser,["Alpha.","River.","Mere.","Brook."]);
   const base=f.doc,after=[base[0],base[3],base[1],base[2]];
   for(const reducedMotion of ["no-preference","reduce"]){
    await f.page.emulateMedia({reducedMotion});
    for(const theme of themes)for(const profile of profiles){
     await f.page.evaluate(([t,p])=>{document.documentElement.dataset.theme=t;const l=document.querySelector(".ax-leaf");l.dataset.theme=t;l.dataset.profile=p;const e=window.__d24.editor;window.__d24.untouched=[e.children[0],e.children[3]];},[theme,profile]);
     await select(f,1,2);
     const colors=await f.page.evaluate(()=>{const e=window.__d24.editor,l=document.querySelector(".ax-leaf"),p=e.children[1];return {ink:getComputedStyle(l).color,paper:getComputedStyle(l).backgroundColor,tint:getComputedStyle(p,"::selection").backgroundColor,caret:getComputedStyle(e).caretColor};});
     const ratios=[contrast(colors.ink,colors.tint),contrast(colors.caret,colors.paper)];
     assert.ok(ratios[0]>=4.5&&ratios[1]>=3,"DV24 computed contrast");
     await gesture(f,"cut","ctrl+x",true);await texts(f,["Alpha.","Brook."]);
     await caret(f,1);await gesture(f,"paste","ctrl+v",true);await texts(f,after.map(x=>x.text));await sameMount(f);
     assert.ok(await f.page.evaluate(()=>{const e=window.__d24.editor,s=getSelection();return e.children[0]===window.__d24.untouched[0]&&e.children[1]===window.__d24.untouched[1]&&s.isCollapsed&&s.anchorNode.parentElement===e.lastElementChild&&s.anchorOffset===e.lastElementChild.textContent.length;}));
     const drawing=await f.editor.evaluate(e=>[...e.children].map(n=>({indent:getComputedStyle(n).textIndent,gap:getComputedStyle(n).marginBlockStart,animation:getComputedStyle(n).animationName,scroll:getComputedStyle(n).scrollBehavior})));
     assert.equal(drawing[0].indent,"0px");assert.equal(drawing[0].gap,"0px");
     assert.ok(drawing.slice(1).every(d=>d.indent===drawing[1].indent&&d.gap===drawing[1].gap&&d.animation==="none"&&d.scroll==="auto"));
     record("DV24 native drawing",{theme,profile,reducedMotion,ratios,drawing});
     await screenshot(f,theme+"-"+profile+"-"+reducedMotion);
     await key("ctrl+z");await texts(f,["Alpha.","Brook."]);await key("ctrl+z");await texts(f,base.map(x=>x.text));
    }
   }
   await f.page.setViewportSize({width:320,height:900});
   await f.page.evaluate(()=>document.documentElement.style.fontSize="32px");
   assert.ok(await f.page.evaluate(()=>innerWidth===320&&getComputedStyle(document.documentElement).fontSize==="32px"&&document.documentElement.scrollWidth<=innerWidth+1));
   await select(f,1,2);await gesture(f,"cut","ctrl+x",true);await texts(f,["Alpha.","Brook."]);
   await caret(f,1);await gesture(f,"paste","ctrl+v",true);await texts(f,after.map(x=>x.text));await sameMount(f);
   await saved(f,after,[],"320 CSS px and 200 percent root text");
   await screenshot(f,"320px-200percent");
   await f.context.close();f=null;

   // Verify the inherited page convention when a moved paragraph becomes
   // the first paragraph after a heading or scene break, not just a sibling.
   f=await fixture(browser,["Alpha.","# North","River.","* * *","Mere.","Brook."]);
   const mixed=f.doc;
   equal(mixed.map(x=>x.kind),["paragraph","heading","paragraph","scene_break","paragraph","paragraph"],"mixed fixture shape");
   for(const profile of profiles){
    await f.page.evaluate(p=>document.querySelector(".ax-leaf").dataset.profile=p,profile);
    for(const [source,cutDoc,destination,final,preceding] of [
     [0,mixed.slice(1),1,[mixed[1],mixed[0],...mixed.slice(2)],"heading"],
     [5,mixed.slice(0,5),4,[...mixed.slice(0,4),mixed[5],mixed[4]],"scene_break"]
    ]){
     await select(f,source);await gesture(f,"cut","ctrl+x",true);await texts(f,drawnText(cutDoc));
     await select(f,destination,destination,0,0);await gesture(f,"paste","ctrl+v",true);
     await saved(f,final,[],"moved paragraph after "+preceding+" / "+profile);
     const convention=await f.editor.evaluate((editor,{destination,preceding})=>{
      const node=editor.children[destination],previous=node.previousElementSibling,style=getComputedStyle(node);
      return {previous:previous?.getAttribute("data-block"),indent:style.textIndent,gap:style.marginBlockStart,expected:preceding};
     },{destination,preceding});
     record("DV24 mixed page convention",{profile,...convention});
     assert.equal(convention.previous,preceding);assert.equal(convention.indent,"0px");assert.equal(convention.gap,"0px");
     await sameMount(f);await key("ctrl+z");await texts(f,drawnText(cutDoc));await key("ctrl+z");await texts(f,drawnText(mixed));
    }
   }
   await awaitHead(f,mixed,[],"mixed document restored");await f.context.close();f=null;

   // Separate responsive refusal boundary (not the one-shot replay proof).
   f=await fixture(browser,["River.","Brook."]);
   await f.page.setViewportSize({width:320,height:900});
   const untouched=f.doc;
   for(const size of [16,32]){
    await f.page.evaluate(size=>document.documentElement.style.fontSize=size+"px",size);
    await select(f,0);
    const selection=await f.page.evaluate(()=>getSelection().toString());
    await f.page.evaluate(()=>{
     window.__d24.uuidDescriptor=Object.getOwnPropertyDescriptor(crypto,"randomUUID");
     Object.defineProperty(crypto,"randomUUID",{value:()=>"invalid-test-nonce",configurable:true});
    });
    try{
     await gesture(f,"cut","ctrl+x");
     const failure=part(f.page,"editor-identity-failure");await failure.waitFor();
     assert.equal(await failure.count(),1);assert.equal(await failure.textContent(),"The edit could not be applied. Your draft is unchanged.");
     assert.equal(await failure.getAttribute("role"),"alert");assert.equal(await failure.getAttribute("aria-live"),"polite");assert.equal(await failure.getAttribute("aria-atomic"),"true");
     const geometry=await failure.evaluate(e=>{
      const s=getComputedStyle(e),n=v=>parseFloat(v)||0;
      const width=e.clientWidth-n(s.paddingLeft)-n(s.paddingRight);
      const height=e.clientHeight-n(s.paddingTop)-n(s.paddingBottom);
      return {width,lines:height/n(s.lineHeight),fits:e.scrollWidth<=e.clientWidth+1,last:e.parentElement.lastElementChild===e};
     });
     record("DV24 320px refusal",{rootFont:size,...geometry});
     assert.ok(geometry.last&&geometry.fits);
     if(size===16){assert.ok(Math.abs(geometry.width-272)<=1);assert.ok(geometry.lines<=3.1);}
     assert.equal(await f.page.evaluate(()=>getSelection().toString()),selection);
     await texts(f,drawnText(untouched));await sameMount(f);
     await screenshot(f,"320px-refusal-"+size);
    }finally{
     await f.page.evaluate(()=>{
      const descriptor=window.__d24.uuidDescriptor;
      if(descriptor)Object.defineProperty(crypto,"randomUUID",descriptor);else delete crypto.randomUUID;
      delete window.__d24.uuidDescriptor;
     });
    }
    await select(f,0);await gesture(f,"cut","ctrl+x",true);await texts(f,["Brook."]);
    await part(f.page,"editor-identity-failure").waitFor({state:"hidden"});
    await caret(f,0,false);await gesture(f,"paste","ctrl+v",true);await texts(f,drawnText(untouched));
   }
   await awaitHead(f,untouched,[],"responsive refusal and recovery");await f.context.close();f=null;

   // Distinct native context-menu gestures with real OS clipboard.
   f=await fixture(browser,["Alpha.","River.","Mere.","Brook."],true);
   const E0=f.doc,E1=[E0[0],E0[3]],E2=[...E1,E0[1],E0[2]];
   await select(f,1,2);await menu(f,"cut",true);await saved(f,E1,[],"context cut");
   await caret(f,1);await menu(f,"paste",true);await saved(f,E2,f.lineage,"context paste");
   await sameMount(f);await screenshot(f,"context-move");
   await select(f,2,3);await menu(f,"copy",false);await caret(f,0,false);await menu(f,"paste",false);
   await f.page.waitForFunction(()=>document.querySelector('[data-surface="draft"]').dataset.autosave==="saved");
   const copied=await head(f.chapter);
   assert.ok(copied.editor_document.length>E2.length);assert.equal(new Set(copied.editor_document.map(x=>x.paragraph_id)).size,copied.editor_document.length);
   await key("ctrl+z");await saved(f,E2,f.lineage,"context copy ordinary undo");
   await f.context.close();f=null;

  }finally{
   if(f)await f.context.close();
   await browser.close();
  }
 });
 record("D24 physical gate passed");
}catch(error){record("D24 physical gate failed",{error:String(error)});throw error;}
finally{await writeFile(join(output,"results.json"),JSON.stringify(evidence,null,2));}
