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
const rows = { nativeRoot: [], controlled: [], parity: null };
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
    const underline=button&&getComputedStyle(button.firstElementChild,"::after");
    const tip=document.querySelector('[role="tooltip"]:not([hidden])');
    return { theme:document.documentElement.dataset.theme, width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth, button:button&&{
      box:measure(button), css:style(button), label:style(inner), focus:button.matches(":focus-visible"),
      selected:button.getAttribute("aria-pressed"), hidden:button.getAttribute("aria-disabled"),
      underline:[underline.content,underline.blockSize,underline.pointerEvents,rgba(underline.backgroundColor)],
      surface:rgba(getComputedStyle(main).backgroundColor),
    }, status:note&&{box:measure(note),css:style(note),text:note.textContent},
    tip:tip&&{box:measure(tip),css:style(tip),text:tip.textContent,haveBodyPortal:tip.parentNode===document.body},
    main:measure(main), draftText:leaf.textContent };
  },{control,status,editor});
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
      if(baseline){
        assert.equal(await page.locator(control).count(),0);
        return;
      }
      const source=JSON.parse(await readFile(process.env.AXIS_D59_PARITY,"utf8"));
      assert.deepEqual(rows.parity,source.parity,"D58 inherited Draft controls and region unchanged");
      await ctx.close();
    }
    for(const exit of ["Space","physical Escape"]){
      const {ctx,page,trace}=await ready({viewport:null});
      await page.bringToFront();
      const fullscreen=page.locator(control), live=page.locator(status), draft=page.locator(editor);
      const oldButton=await fullscreen.elementHandle(), oldStatus=await live.elementHandle(), oldEditor=await draft.elementHandle();
      const oldFocus=()=>fullscreen.evaluate((el,old)=>el===old&&el===document.activeElement,oldButton);
      const notice=()=>live.evaluate((el,old)=>el===old&&el.getAttribute("role")==="status"&&el.getAttribute("aria-live")==="polite"&&el.getAttribute("aria-atomic")==="true",oldStatus);
      assert.ok(await page.evaluate(()=>document.fullscreenEnabled&&window.top===window.self&&matchMedia("(display-mode: browser)").matches));
      assert.ok(await notice());
      assert.equal(await live.textContent(),"");
      await fullscreen.focus();
      assert.ok(await oldFocus());
      const from=trace.length;
      nativeKey("Return");
      await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
      await page.waitForFunction(({status,entered})=>document.querySelector(status).textContent===entered,{status,entered});
      assert.ok(await oldFocus());
      assert.ok(await notice());
      assert.equal(await fullscreen.getAttribute("aria-pressed"),"true");
      const mode=await page.evaluate(()=>({browser:matchMedia("(display-mode: browser)").matches,
        fullscreen:matchMedia("(display-mode: fullscreen)").matches}));
      if(exit==="physical Escape"){
        await draft.click();
        assert.ok(await draft.evaluate(el=>el===document.activeElement));
        nativeKey("Escape");
      } else nativeKey("space");
      await page.waitForFunction(()=>document.fullscreenElement===null);
      await page.waitForFunction(status=>document.querySelector(status).textContent==="",status);
      assert.equal(await fullscreen.getAttribute("aria-pressed"),"false");
      assert.ok(await notice());
      assert.ok(await draft.evaluate((el,old)=>el===old&&el.textContent==="The gate shut.",oldEditor));
      assert.ok(exit==="Space"?await oldFocus():await draft.evaluate(el=>el===document.activeElement));
      assert.deepEqual(trace.slice(from),[]);
      rows.nativeRoot.push({exit,mode,currentElementNull:true,preservedFocus:true,preservedEditor:true,exactNotice:true,transport:[]});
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
      assert.deepEqual(matched.button.underline.slice(0,3),['""',"2px","none"]);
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
      assert.deepEqual(s.button.underline.slice(0,3),['""',"2px","none"]);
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
      const {ctx,page}=await ready({viewport:null});
      await page.bringToFront();
      const initial=await page.evaluate(()=>devicePixelRatio);
      for(const factor of [1.1,1.25,1.5,1.75,2]) {
        nativeKey("ctrl+equal");
        await page.waitForFunction(({initial,factor})=>Math.abs(devicePixelRatio/initial-factor)<.025,{initial,factor});
      }
      const measured=await sample(page);
      const eligible=await page.evaluate(()=>matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine)").matches);
      assert.equal(await page.locator(control).count(),eligible?1:0);
      assert.equal(measured.overflow,false);
      rows.controlled.push({desktopZoomFactor:2,eligible,measuredWidth:measured.width,unaffectedDraft:measured.draftText});
      nativeKey("ctrl+0");
      await ctx.close();
    }
  } finally {
    await writeFile(output,JSON.stringify(rows,null,2)+"\n");
    await browser.close();
  }
});
