import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request, withPreview } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const fixturePath = process.env.AXIS_D59_FIXTURE;
const output = process.env.AXIS_D59_OUTPUT;
const baseline = process.env.AXIS_D59_BASELINE === "1";
assert.ok(fixturePath && output && process.env.DISPLAY, "D59 needs evidence paths and an actual X11 display");
const control = '[data-part="draft-fullscreen"]';
const status = '[data-part="draft-fullscreen-status"]';
const editor = '[data-part="editor"]';
const entered = "Full-screen on this device. Your menu bar and dock stay yours; press Esc to leave.";
const excludedWidths = [1023, 320];
const nativeKey = (key) => execFileSync("xdotool", ["key", "--clearmodifiers", key], { timeout: 5000 });
const text = "The gate shut.";
const rows = { nativeRoot: [], nativeProgress: [], controlled: [], parity: null, drawerParity: [] };
const themes = ["light", "dark", "sepia"];

const contrast = (a,b) => {
  const light = rgb => rgb.slice(0,3).map(v=>v/255)
    .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
    .reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
  const la=light(a),lb=light(b);
  return (Math.max(la,lb)+.05)/(Math.min(la,lb)+.05);
};

const over = (overlay,surface) => overlay.slice(0,3).map((v,i)=>
  (v*overlay[3]+surface[i]*(255-overlay[3]))/255);
function tint(overlay,surface,ink,alpha) {
  assert.ok(Math.abs(overlay[3] / 255 - alpha) < .008, "computed tint alpha: actual "+overlay[3]/255+", expected "+alpha);
  const expected = surface.slice(0,3).map((v,i)=>v*(1-alpha)+ink[i]*alpha);
  assert.ok(over(overlay,surface).every((v,i)=>Math.abs(v-expected[i]) < 2), "computed tint paint");
}

async function sample(page) {
  return page.evaluate(({control,status,editor})=>{
    const button=document.querySelector(control), note=document.querySelector(status);
    const main=document.querySelector("main"), leaf=document.querySelector(editor);
    const measure = el => {
      const box=el.getBoundingClientRect();
      return { x:box.x,y:box.y,w:box.width,h:box.height,bottom:box.bottom,scroll:el.scrollWidth,client:el.clientWidth };
    };
    const rgba = raw => {
      const cx=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
      if(!CSS.supports("color",raw)) throw Error("Unrecognized actual color " + raw);
      cx.fillStyle=raw; cx.fillRect(0,0,1,1);
      return [...cx.getImageData(0,0,1,1).data];
    };
    const style = el => {
      const c=getComputedStyle(el);
      return { font:[c.fontSize,c.lineHeight,c.fontWeight], color:rgba(c.color), bg:rgba(c.backgroundColor),
        opacity:Number(c.opacity), outline:[c.outlineStyle,c.outlineWidth,c.outlineOffset,rgba(c.outlineColor)],
        min:[c.minInlineSize,c.minBlockSize], duration:c.transitionDuration, wrap:c.overflowWrap };
    };
    const inner=button?.firstElementChild?.firstElementChild;
    const indicator=button?.querySelector('[data-part="draft-fullscreen-indicator"]');
    const underline=indicator&&getComputedStyle(indicator);
    const pseudo=button&&getComputedStyle(button.firstElementChild,"::after");
    const tip=document.querySelector('[role="tooltip"]:not([hidden])');
    return { theme:document.documentElement.dataset.theme, width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth, button:button&&{
      box:measure(button), css:style(button), label:style(inner), focus:button.matches(":focus-visible"),
      selected:button.getAttribute("aria-pressed"), hidden:button.getAttribute("aria-disabled"),
      pseudoContent:pseudo.content,
      underline:indicator&&[indicator.getAttribute("aria-hidden"),underline.blockSize,underline.pointerEvents,
        rgba(underline.backgroundColor),underline.position,underline.insetInlineStart,underline.insetInlineEnd,
        underline.insetBlockEnd,underline.forcedColorAdjust,indicator.hasAttribute("tabindex")],
      surface:rgba(getComputedStyle(main).backgroundColor),
    }, status:note&&{box:measure(note),css:style(note),text:note.textContent},
    tip:tip&&{box:measure(tip),css:style(tip),text:tip.textContent,haveBodyPortal:tip.parentNode===document.body},
    main:measure(main), draftText:leaf.textContent };
  },{control,status,editor});
}

const nativeChrome = [".ax-strip",'[data-region="binder"]','[data-region="text"]','[data-part="toolbar"]'];
async function readerChrome(page) {
  return page.evaluate(selectors=>selectors.map(selector=>{
    const el=document.querySelector(selector);
    if(!el)throw Error("Missing inherited element "+selector);
    const r=el.getBoundingClientRect(),c=getComputedStyle(el);
    const top=document.elementFromPoint(r.x+r.width/2,r.y+Math.min(r.height/2,12));
    return {selector,visible:!el.hidden&&c.display!=="none"&&c.visibility==="visible"&&r.width>0&&r.height>0,
      hit:!!top&&el.contains(top),bounds:[r.x,r.y,r.width,r.height]};
  }),nativeChrome);
}
async function preserveChrome(page, nodes) {
  const receipt=await readerChrome(page);
  assert.ok(receipt.every(s=>s.visible&&s.hit),JSON.stringify(receipt));
  for(const [i,selector] of nativeChrome.entries())
    assert.ok(await page.locator(selector).evaluate((el,old)=>el===old,nodes[i]),selector+" must survive native state changes");
  return receipt;
}
const chromeHandles = page => Promise.all(nativeChrome.map(s=>page.locator(s).elementHandle()));

// Read browser receipts only: never dispatch fullscreenchange or override any native API.
async function observeNative(page, label) {
  const progress={label,events:[],last:null};
  rows.nativeProgress.push(progress);
  await page.evaluate(({control,status})=>{
    globalThis.d59NativeEvents=[];
    document.addEventListener("fullscreenchange",event=>{
      const current=document.fullscreenElement, toggle=document.querySelector(control);
      const events=globalThis.d59NativeEvents;
      events.push({ordinal:events.length+1,trusted:event.isTrusted,targetIsRoot:event.target===document.documentElement,
        element:current===document.documentElement?"root":current===null?"none":"foreign",
        pressedAtEvent:toggle?.getAttribute("aria-pressed")??null,statusAtEvent:document.querySelector(status).textContent,
        browserMode:matchMedia("(display-mode: browser)").matches});
    },{capture:true});
  },{control,status});
  async function sampleNative() {
    const sample=await page.evaluate(({control,status})=>{
      const current=document.fullscreenElement, toggle=document.querySelector(control);
      return {events:globalThis.d59NativeEvents,current:current===document.documentElement?"root":current===null?"none":"foreign",
        pressed:toggle?.getAttribute("aria-pressed")??null,status:document.querySelector(status).textContent,
        focused:document.activeElement?.getAttribute("data-part")??null,width:innerWidth,dpr:devicePixelRatio,
        browserMode:matchMedia("(display-mode: browser)").matches};
    },{control,status});
    progress.events=sample.events;
    progress.last=sample;
    return sample;
  }
  return async function waitNative(ordinal, element, pressed, expectedStatus, originalButton) {
    try {
      await page.waitForFunction(({ordinal,element,pressed,expectedStatus,control,status,originalButton})=>{
        const receipt=globalThis.d59NativeEvents[ordinal-1];
        if(!receipt?.trusted||!receipt.targetIsRoot||receipt.element!==element)return false;
        const native=element==="root"?document.documentElement:null;
        const toggle=document.querySelector(control);
        return document.fullscreenElement===native&&document.querySelector(status).textContent===expectedStatus &&
          (pressed===null ? toggle===null : toggle===originalButton && toggle.getAttribute("aria-pressed")===pressed);
      },{ordinal,element,pressed,expectedStatus,control,status,originalButton},{timeout:10000});
    } catch(error) {
      const actual=await sampleNative();
      console.error("D59 native settlement "+JSON.stringify({label,ordinal,element,pressed,actual}));
      throw error;
    }
    const sample=await sampleNative();
    assert.equal(sample.events.length,ordinal,"Only the expected native fullscreenchange receipts");
    return sample;
  };
}

async function historyReservation(page) {
  await page.locator('[data-part="history-door"]').click();
  const named=page.locator('[data-part="snapshot-named"]');
  await named.waitFor();
  const result=[];
  for(const width of [320,1024,1261,1262,1360]) {
    await page.setViewportSize({width,height:900});
    const actual=await named.evaluate(target=>{
      const main=document.querySelector('[data-region="text"]');
      const drawer=target.closest('[data-region="drawer"]');
      const s=getComputedStyle(main), t=target.getBoundingClientRect();
      const rect=el=>{const {x,y,width,height}=el.getBoundingClientRect();return {x,y,width,height};};
      return {width:innerWidth,main:rect(main),drawer:rect(drawer),inline:s.marginInlineEnd,block:s.marginBlockEnd,
        namedReachable:target.contains(document.elementFromPoint(t.x+t.width/2,t.y+t.height/2))};
    });
    assert.equal(actual.width,width);
    assert.equal(actual.inline,width>=1262?"380px":"0px");
    assert.equal(actual.block,width>=1262?"0px":"450px");
    assert.equal(actual.namedReachable,true);
    result.push(actual);
  }
  await named.click();
  assert.equal(await named.getAttribute("aria-pressed"),"true");
  return result;
}

async function inherited(page) {
  return page.evaluate(()=>{
    const parts = ["snapshot","save","send","autosave","editor"];
    const main = document.querySelector("main"), toolbar = document.querySelector('[data-part="toolbar"]');
    return {main:[main.clientWidth, main.clientHeight], toolbar:[toolbar.clientWidth,toolbar.clientHeight],
      parts:parts.map(part=>{
        const node=document.querySelector('[data-part="'+part+'"]'), s=getComputedStyle(node);
        return [part,node.textContent,s.fontSize,s.lineHeight,s.fontWeight,s.minBlockSize,s.outlineOffset,
          node.getAttribute("aria-disabled")];
      })};
  });
}

function installControlled(){
  let element=null;
  const calls=[];
  let held=null;
  Object.defineProperties(document,{
    fullscreenElement:{configurable:true,get:()=>element},
    fullscreenEnabled:{configurable:true,get:()=>true},
    exitFullscreen:{configurable:true,value:()=>{ calls.push("exit"); return new Promise(resolve=>{held=resolve;}); }},
  });
  Object.defineProperty(Element.prototype,"requestFullscreen",{configurable:true,value:()=>{
    calls.push("entry"); return new Promise(resolve=>{held=resolve;});
  }});
  let foreign;
  const getForeign = () => {
    if(!foreign) {foreign=document.createElement("div");document.body.append(foreign);}
    return foreign;
  };
  globalThis.d59Controlled={
    calls,
    change(kind){
      element=kind==="root"?document.documentElement:kind==="foreign"?getForeign():null;
      (element??document.documentElement).dispatchEvent(new Event("fullscreenchange",{bubbles:true}));
    },
    fulfill(){ assertFixture(held); const current=held; held=null; current(); }
  };
  function assertFixture(value){ if(!value)throw Error("No held controlled browser operation"); }
}

await withPreview(async()=>{
  let fixture;
  if(baseline){
    const series=await request(1,"POST","/series",201,{title:"D59 Full-screen evidence"});
    const chapter=await request(2,"POST","/books/"+series.books[0].id+"/chapters",201,{content:text});
    fixture={seriesId:series.series.id,chapterId:chapter.chapter.id};
    await writeFile(fixturePath,JSON.stringify(fixture));
  } else fixture=JSON.parse(await readFile(fixturePath,"utf8"));
  const browser=await chromium.launch({headless:false,args:["--window-size=1360,940","--ozone-platform=x11","--lang=en-US"],
    ...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  rows.engine=browser.version();
  async function ready(opts = {}, theme = "light", controlled = false){
    const ctx=await browser.newContext(opts);
    await ctx.addInitScript(({id,theme})=>{
      localStorage.setItem("axis.lastSeriesId",id);
      localStorage.setItem("axis.device-appearance.v1",JSON.stringify({theme,pageSize:16}));
    },{id:fixture.seriesId,theme});
    if(controlled)await ctx.addInitScript(installControlled);
    const page=await ctx.newPage(), trace=[];
    page.on("request",req=>{if(new URL(req.url()).pathname.startsWith("/api/"))trace.push([req.method(),new URL(req.url()).pathname]);});
    await page.goto("http://localhost:4173/");
    await page.locator('[data-part="chapter-open"]').first().click();
    await page.locator(editor).waitFor();
    await page.waitForFunction(()=>["idle","saved"].includes(document.querySelector('[data-surface=draft]').getAttribute("data-autosave")));
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator(editor).textContent(),text);
    return {ctx,page,trace};
  }

  try {
    {
      const {ctx,page}=await ready({viewport:{width:1360,height:900}});
      rows.parity=await inherited(page);
      rows.drawerParity=await historyReservation(page);
      if(baseline){
        assert.equal(await page.locator(control).count(),0);
        return;
      }
      const source=JSON.parse(await readFile(process.env.AXIS_D59_PARITY,"utf8"));
      assert.deepEqual(rows.parity,source.parity,"D58 inherited Draft controls and region unchanged");
      assert.deepEqual(rows.drawerParity,source.drawerParity,"D58 History breakpoints and real Named target remain unchanged");
      await ctx.close();
    }
    for(const exit of ["Space","physical Escape"]){
      const {ctx,page,trace}=await ready({viewport:null});
      await page.bringToFront();
      const fullscreen=page.locator(control), live=page.locator(status), draft=page.locator(editor);
      const oldButton=await fullscreen.elementHandle(), oldStatus=await live.elementHandle(), oldEditor=await draft.elementHandle();
      const chrome=await chromeHandles(page);
      const initialChrome=await preserveChrome(page,chrome);
      const oldFocus=()=>fullscreen.evaluate((el,old)=>el===old&&el===document.activeElement,oldButton);
      const notice=()=>live.evaluate((el,old)=>el===old&&el.getAttribute("role")==="status"&&el.getAttribute("aria-live")==="polite"&&el.getAttribute("aria-atomic")==="true",oldStatus);
      assert.ok(await page.evaluate(()=>document.fullscreenEnabled&&window.top===window.self&&matchMedia("(display-mode: browser)").matches));
      assert.ok(await notice());
      assert.equal(await live.textContent(),"");
      const waitNative=await observeNative(page,exit);
      await fullscreen.focus();
      assert.ok(await oldFocus());
      const from=trace.length;
      nativeKey("Return");
      const entryEvidence=await waitNative(1,"root","true",entered,oldButton);
      assert.ok(await oldFocus());
      assert.ok(await notice());
      assert.equal(await fullscreen.getAttribute("aria-pressed"),"true");
      const mode=await page.evaluate(()=>({browser:matchMedia("(display-mode: browser)").matches,
        fullscreen:matchMedia("(display-mode: fullscreen)").matches}));
      const rootChrome=await preserveChrome(page,chrome);
      assert.equal(await draft.textContent(),text);
      if(exit==="physical Escape"){
        await draft.click();
        assert.ok(await draft.evaluate(el=>el===document.activeElement));
        nativeKey("Escape");
      } else nativeKey("space");
      const exitEvidence=await waitNative(2,"none","false","",oldButton);
      assert.equal(await fullscreen.getAttribute("aria-pressed"),"false");
      assert.ok(await notice());
      assert.ok(await draft.evaluate((el,old)=>el===old&&el.textContent==="The gate shut.",oldEditor));
      assert.ok(exit==="Space"?await oldFocus():await draft.evaluate(el=>el===document.activeElement));
      assert.deepEqual(trace.slice(from),[]);
      const returnedChrome=await preserveChrome(page,chrome);
      rows.nativeRoot.push({exit,mode,currentElementNull:true,preservedFocus:true,preservedEditor:true,exactNotice:true,
        inherited:{initialChrome,rootChrome,returnedChrome},entryEvidence,exitEvidence,transport:[]});
      await ctx.close();
    }
    for(const theme of themes) for(const width of [1024,1360]){
      const {ctx,page}=await ready({viewport:{width,height:900}},theme,true);
      const toggle=page.locator(control), note=page.locator(status);
      const idle=await sample(page);
      assert.equal(idle.theme,theme);
      assert.equal(idle.status.box.h,0);
      assert.equal(idle.button.css.font.join("/"),"14px/20px/600");
      assert.ok(idle.button.box.w>=24&&idle.button.box.h>=32);
      assert.ok(contrast(idle.button.css.color,idle.button.surface)>=4.5);
      assert.equal(idle.button.css.duration,"0.12s");
      await toggle.hover();
      await page.waitForTimeout(130);
      const hover=await sample(page);
      tint(hover.button.css.bg,hover.button.surface,hover.button.css.color,.06);
      await page.mouse.down();
      const pressTiming=await toggle.evaluate(el=>getComputedStyle(el).transitionDuration);
      assert.equal(pressTiming,"0.08s");
      await page.waitForTimeout(95);
      const pressed=await sample(page);
      tint(pressed.button.css.bg,pressed.button.surface,pressed.button.css.color,.14);
      await page.mouse.move(0,0);
      await page.mouse.up();
      await toggle.focus();
      await page.keyboard.press("Enter");
      assert.equal(await toggle.getAttribute("aria-disabled"),"true");
      const pending=await sample(page);
      assert.equal(pending.button.css.opacity,1);
      assert.equal(pending.button.label.opacity,0.4);
      assert.equal(pending.button.box.w,idle.button.box.w);
      assert.equal(pending.button.box.h,idle.button.box.h);
      await page.keyboard.press("Space");
      assert.deepEqual(await page.evaluate(()=>d59Controlled.calls),["entry"]);
      await page.evaluate(()=>d59Controlled.change("root"));
      const matched=await sample(page);
      assert.deepEqual(matched.button.underline.slice(0,3),["true","2px","none"]);
      assert.equal(matched.button.pseudoContent,"none");
      assert.deepEqual(matched.button.underline.slice(4),["absolute","0px","0px","-2px","auto",false]);
      assert.deepEqual(matched.button.underline[3],matched.button.css.color);
      assert.equal(pending.button.underline,null);
      assert.equal(await note.textContent(),"");
      await page.evaluate(()=>d59Controlled.fulfill());
      await page.waitForFunction(({status,entered})=>document.querySelector(status).textContent===entered,{status,entered});
      assert.equal(await toggle.getAttribute("aria-pressed"),"true");
      await page.waitForTimeout(145); // draw after the inherited 120ms quiet-button transition
      const settled=await sample(page);
      assert.ok(settled.status.box.h>=28);
      assert.ok(settled.main.bottom<=settled.status.box.y+1);
      assert.ok(contrast(settled.status.css.color,settled.status.css.bg)>=4.5);
      tint(settled.button.css.bg,settled.button.surface,settled.button.css.color,.14);
      const selectedSurface=over(settled.button.css.bg,settled.button.surface);
      assert.ok(contrast(settled.button.css.color,selectedSurface)>=4.5);
      assert.ok(contrast(settled.button.underline[3],selectedSurface)>=3);
      await toggle.hover();
      await page.waitForTimeout(130);
      assert.deepEqual((await sample(page)).button.css.bg,settled.button.css.bg,"selected hover stays at selected tint");
      assert.deepEqual(matched.button.css.outline.slice(0,3),["solid","2px","2px"]);
      assert.ok(contrast(matched.button.css.outline[3],matched.button.surface)>=3);
      assert.equal(settled.status.text,entered);
      await page.evaluate(()=>d59Controlled.change("foreign"));
      await toggle.getByText("Full-screen").waitFor();
      const fallbackName="Another element is in full-screen.";
      const tip=page.getByRole("tooltip",{name:fallbackName});
      await tip.waitFor();
      const describedId=await toggle.getAttribute("aria-describedby");
      assert.equal(await tip.getAttribute("id"),describedId);
      const foreign=await sample(page);
      assert.equal(foreign.button.underline,null);
      assert.ok(foreign.tip.haveBodyPortal&&foreign.tip.box.scroll<=foreign.tip.box.client);
      assert.ok(contrast(foreign.tip.css.color,foreign.tip.css.bg)>=4.5);
      assert.deepEqual(foreign.button.css.outline.slice(0,3),["solid","2px","2px"]);
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.evaluate(()=>d59Controlled.calls),["entry"]);
      for(const measurement of [idle,pending,matched,settled,foreign]) {
        assert.equal(measurement.overflow,false);
        assert.equal(measurement.draftText,text);
      }
      rows.controlled.push({theme,width,idle,hover,pressed,pending,matched,settled,foreign});
      await ctx.close();
    }
    for(const width of excludedWidths){
      const {ctx,page}=await ready({viewport:{width,height:900}},"light",true);
      assert.equal(await page.locator(control).count(),0);
      const absent=await sample(page);
      assert.equal(absent.status.box.h,0);
      assert.equal(absent.overflow,false);
      rows.controlled.push({absentWidth:width});
      await ctx.close();
    }
    {
      const ctx=await browser.newContext({viewport:{width:1440,height:900}});
      const framePage=await ctx.newPage();
      const embeddedURL="http://localhost:4173/d59-framed-evidence";
      await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),fixture.seriesId);
      await framePage.route(embeddedURL,route=>route.fulfill({contentType:"text/html",
        body:'<!doctype html><title>D59 isolated frame</title><iframe title="Embedded Draft" allow="fullscreen" style="width:1360px;height:800px" src="/"></iframe>'}));
      await framePage.goto(embeddedURL);
      const frame=framePage.frameLocator('iframe[title="Embedded Draft"]');
      await frame.locator('[data-part="chapter-open"]').first().click();
      const framedEditor=frame.locator(editor);
      await framedEditor.waitFor();
      assert.equal(await framedEditor.textContent(),text);
      const properties=await framedEditor.evaluate(()=>({nested:window.top!==window.self,
        desktop:matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine)").matches,
        browser:matchMedia("(display-mode: browser)").matches,
        fullscreenEnabled:document.fullscreenEnabled, hasRequest:typeof document.documentElement.requestFullscreen==="function"}));
      assert.deepEqual(properties,{nested:true,desktop:true,browser:true,fullscreenEnabled:true,hasRequest:true});
      assert.equal(await frame.locator(control).count(),0);
      assert.equal(await frame.locator(status).textContent(),"");
      rows.controlled.push({actualFrame:properties,fullscreenControlAbsent:true});
      await ctx.close();
    }
    {
      const {ctx,page}=await ready({viewport:{width:1360,height:900}},"light",true);
      const toggle=page.locator(control), old=await toggle.elementHandle();
      await toggle.focus(); await page.keyboard.press("Enter");
      await page.evaluate(()=>{d59Controlled.change("root");d59Controlled.fulfill();});
      await page.waitForFunction(sel=>document.querySelector(sel).getAttribute("aria-disabled")==="false",control);
      const cdp=await ctx.newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
      await page.waitForFunction(()=>matchMedia("(pointer: coarse)").matches);
      const measured=await sample(page);
      assert.ok(await toggle.evaluate((el,previous)=>el===previous,old));
      assert.equal(measured.button.selected,"true");
      assert.equal(measured.button.pseudoContent,"none");
      assert.deepEqual(measured.button.underline.slice(0,3),["true","2px","none"]);
      assert.deepEqual(measured.button.underline.slice(4),["absolute","0px","0px","-2px","auto",false]);
      assert.deepEqual(measured.button.underline[3],measured.button.css.color);
      assert.equal(measured.button.hidden,"false");
      assert.ok(measured.button.box.w>=44&&measured.button.box.h>=44);
      assert.deepEqual(measured.button.css.min,["44px","44px"]);
      assert.equal(measured.overflow,false);
      await page.evaluate(()=>d59Controlled.change(null));
      assert.equal(await page.locator(control).count(),0);
      rows.controlled.push({coarseRetainedActive:measured});
      await ctx.close();
    }
    {
      const {ctx,page}=await ready({viewport:{width:1360,height:900},hasTouch:true},"light",true);
      assert.equal(await page.locator(control).count(),0);
      rows.controlled.push({coarseIdleAbsent:true,pointer:await page.evaluate(()=>matchMedia("(pointer:fine)").matches?"mixed":"coarse/non-fine")});
      await ctx.close();
    }
    {
      const {ctx,page}=await ready({viewport:{width:1360,height:900},forcedColors:"active",reducedMotion:"reduce"},"dark",true);
      const toggle=page.locator(control);
      await toggle.focus(); await page.keyboard.press("Enter");
      await page.evaluate(()=>d59Controlled.change("root"));
      const s=await sample(page);
      assert.equal(s.button.css.duration,"0s");
      assert.equal(s.button.label.opacity,1);
      assert.equal(s.button.css.opacity,1);
      assert.deepEqual(s.button.underline.slice(0,3),["true","2px","none"]);
      assert.equal(s.button.pseudoContent,"none");
      assert.deepEqual(s.button.underline.slice(4),["absolute","0px","0px","-2px","none",false]);
      assert.deepEqual(s.button.underline[3],s.button.css.color);
      assert.deepEqual(s.button.css.outline.slice(0,3),["solid","2px","2px"]);
      assert.equal(await toggle.evaluate(b=>{
        const span=b.firstElementChild.firstElementChild;
        const swatch=document.createElement("span");
        swatch.style.color="GrayText";
        b.append(swatch);
        const same=getComputedStyle(span).color===getComputedStyle(swatch).color;
        swatch.remove();
        return same;
      }),true);
      await page.evaluate(()=>d59Controlled.fulfill());
      await page.setViewportSize({width:320,height:900});
      assert.ok(await toggle.isVisible());
      assert.equal((await sample(page)).overflow,false);
      rows.controlled.push({forcedReduced:s,retainedAt320:true});
      await ctx.close();
    }
    {
      const {ctx,page,trace}=await ready({viewport:null});
      await page.bringToFront();
      const toggle=page.locator(control);
      const old=await toggle.elementHandle(), oldDraft=await page.locator(editor).elementHandle();
      const waitNative=await observeNative(page,"200% desktop zoom");
      const from=trace.length;
      await toggle.focus();
      const initial=await page.evaluate(()=>devicePixelRatio);
      nativeKey("Return");
      const entryEvidence=await waitNative(1,"root","true",entered,old);
      for(const factor of [1.1,1.25,1.5,1.75,2]) {
        nativeKey("ctrl+equal");
        await page.waitForFunction(({initial,factor})=>Math.abs(devicePixelRatio/initial-factor)<.025,{initial,factor});
      }
      const measured=await sample(page);
      const eligible=await page.evaluate(()=>matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine)").matches);
      assert.equal(eligible,false,"OS zoom reduces the CSS viewport below fresh desktop admission");
      assert.ok(await page.evaluate(()=>document.fullscreenElement===document.documentElement));
      assert.ok(await toggle.evaluate((el,previous)=>el===previous && el===document.activeElement,old));
      assert.equal(await toggle.textContent(),"Full-screen");
      assert.equal(measured.button.selected,"true");
      assert.equal(measured.button.pseudoContent,"none");
      assert.deepEqual(measured.button.underline.slice(0,3),["true","2px","none"]);
      assert.deepEqual(measured.button.underline.slice(4),["absolute","0px","0px","-2px","auto",false]);
      assert.deepEqual(measured.button.underline[3],measured.button.css.color);
      assert.equal(measured.button.hidden,"false");
      assert.ok(measured.button.box.w>=24&&measured.button.box.h>=32);
      assert.equal(measured.button.css.font.join("/"),"14px/20px/600");
      assert.equal(measured.button.box.scroll,measured.button.box.client);
      assert.equal(measured.overflow,false);
      assert.equal(measured.draftText,text);
      assert.ok(await page.locator(editor).evaluate((el,previous)=>el===previous,oldDraft));
      nativeKey("space");
      const exitEvidence=await waitNative(2,"none",null,"",old);
      assert.equal(await toggle.count(),0,"Sub-desktop width retires the control after native exit");
      assert.ok(await page.locator(editor).evaluate((el,previous)=>el===previous,oldDraft));
      assert.deepEqual(trace.slice(from),[]);
      rows.nativeRoot.push({desktopZoomFactor:2,eligibleAfterExit:eligible,retainedExit:measured,entryEvidence,exitEvidence,transport:[]});
      nativeKey("ctrl+0");
      await ctx.close();
    }
  } finally {
    await writeFile(output,JSON.stringify(rows,null,2)+"\n");
    await browser.close();
  }
});
