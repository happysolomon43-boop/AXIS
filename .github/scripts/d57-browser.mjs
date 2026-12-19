import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { request, withPreview } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const part = (p, n) => p.locator(`[data-part="${n}"]`);
const row = (p, id) => p.locator(`[data-part="version"][data-version-id="${id}"]`);
const cue = "ax-history-name-settle";
const existingName = "Before the bell";
const longName = "אבגדה".repeat(35) + " Before the bell";
const invalidCopy = "Use a valid name of at most 200 characters.";
const statusCopy = "Snapshot named.";
const hash = "0".repeat(64);
const transparent = "rgba(0, 0, 0, 0)";
const isTransparent = s => s === "transparent" || /^rgba\(\d+, \d+, \d+, 0\)$/.test(s);
const widths = [320, 767, 768, 1360];
const inks = { light:[27,28,30], dark:[217,214,205], sepia:[43,36,24] };

const defer = () => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
};

function fixtures(chapter, firstVersion) {
  const a = firstVersion.id, b = "ver_00000000000b", c = "ver_00000000000c";
  const base = { id:a, chapter_id:chapter.id, version_no:1, source:"draft_edit", text_hash:hash,
    hints_hash:hash, parent_version:null, l_seq:1, at:"2026-10-21T18:30:00.000Z", word_count:2,
    snapshot:null, can_name_snapshot:false };
  const snapshot = (v,n) => ({ chapter_id:chapter.id, version_id:v.id, kind:"snapshot",
    name:n, l_seq:v.l_seq, pack_pins:{}, created_at:"2026-11-16T23:30:00.000Z" });
  const named = { ...base,id:b,version_no:2,parent_version:a,l_seq:2,at:"2026-10-22T09:05:00.000Z",word_count:3 };
  named.snapshot = snapshot(named,existingName);
  const target = { ...base,id:c,version_no:3,parent_version:b,l_seq:3,at:"2026-10-23T16:12:00.000Z",
    word_count:3,can_name_snapshot:true };
  const initial = {chapter,active_version_id:c,versions:[target,named,base]};
  const ready = n => ({...initial,versions:[{...target,snapshot:snapshot(target,n),can_name_snapshot:false},named,base]});
  const missing = {...initial,active_version_id:null,versions:[named,base]};
  return {a,b,c,snapshot:n=>snapshot(target,n),initial,ready,missing};
}
const isFocused = locator => locator.evaluate(e => document.activeElement === e);
async function native(locator, page) {
  await locator.focus();
  await page.keyboard.press("Enter");
}
function contrast(rgbA,rgbB) {
  const lum = rgb => rgb.slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
    .reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
  return (Math.max(lum(rgbA),lum(rgbB))+.05)/(Math.min(lum(rgbA),lum(rgbB))+.05);
}
const composite = (front,back) => front.slice(0,3).map((n,i)=>(n*front[3]+back[i]*(255-front[3]))/255);

async function inspect(host, verifySerializations = false) {
  return host.evaluate((el, verifySerializations) => {
    const rgba = v => {
      const ctx = document.createElement("canvas").getContext("2d",{willReadFrequently:true});
      ctx.fillStyle = v; ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data];
    };
    const unpremultiplied = raw => {
      const match = raw.match(/^((?:color\(srgb |oklab\()[^()/]+?)\s*\/\s*(\d+(?:\.\d+)?|\.\d+)\)$/);
      if (!match || !CSS.supports("background-color",raw)) return null;
      const opaque = match[1].trimEnd() + " / 1)";
      if (!CSS.supports("background-color",opaque)) throw Error("Invalid opaque colour: " + opaque);
      const rgb = rgba(opaque);
      if (rgb[3] !== 255) throw Error("Expected opaque comparison paint: " + opaque);
      return [...rgb.slice(0,3), Number(match[2])*255];
    };
    const box = node => { const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height]; };
    const parentBackground = node => {
      while(node) {
        const color = rgba(getComputedStyle(node).backgroundColor);
        if(color[3] === 255) return color;
        node = node.parentElement;
      }
      throw Error("No opaque History ancestor");
    };
    const style = getComputedStyle(el), label = el.querySelector("bdi");
    const startPaint = unpremultiplied(style.backgroundColor);
    const status = document.querySelector('[data-part="snapshot-name-status"]');
    const text = getComputedStyle(label), live = getComputedStyle(status);
    return {
      box:box(el), inner:[...el.children].map(box), label:box(label),
      widths:[el.scrollWidth,el.clientWidth,label.scrollWidth,label.clientWidth],
      documentOverflow:document.documentElement.scrollWidth > innerWidth + 1,
      background:style.backgroundColor, fill:startPaint ?? rgba(style.backgroundColor), explicitAlpha:startPaint !== null,
      serializationProbes:verifySerializations ? [unpremultiplied("color(srgb 0.105882 0.109804 0.117647 / 0.06)"),unpremultiplied("oklab(0.226201 -0.000388518 -0.00412539 / 0.06)")] : undefined,
      ink:rgba(text.color),
      statusInk:rgba(live.color), underneath:parentBackground(el.parentElement), statusSurface:parentBackground(status),
      fontSize:text.fontSize,lineHeight:text.lineHeight,weight:text.fontWeight,wrap:text.overflowWrap,
      layout:[style.display,style.gridTemplateColumns,style.gap,style.marginBlockStart,style.marginInlineStart],
      anim:[style.animationName,style.animationDuration,style.animationIterationCount,style.animationDelay,style.animationTimingFunction,style.animationFillMode],
      adjust:style.forcedColorAdjust,
    };
  }, verifySerializations);
}

await withPreview(async () => {
  const tree = await request(1,"POST","/series",201,{title:"D57 browser acceptance"});
  const first = await request(2,"POST",`/books/${tree.books[0].id}/chapters`,201,{content:"The gate shut."});
  const fixture = fixtures(first.chapter, first.version);
  const historyPath = `/api/chapters/${first.chapter.id}/history`;
  const namePath = `/api/series/${tree.series.id}/named-cuts`;
  const browser = await chromium.launch({headless:true,...(process.env.AXIS_BROWSER_EXECUTABLE ? {executablePath:process.env.AXIS_BROWSER_EXECUTABLE} : {})});
  async function mount({width=1360,theme="light",scale=16,coarse=false,mode="direct",...media}={}) {
    const context = await browser.newContext({viewport:{width,height:900},hasTouch:coarse,...media});
    const page = await context.newPage();
    const calls = [], bodies = [];
    const held = defer();
    let after = mode === "disappearance" ? fixture.missing : fixture.ready(mode === "direct" ? longName : existingName);
    let reads=0;
    await context.addInitScript(id => localStorage.setItem("axis.lastSeriesId",id),tree.series.id);
    await page.route(url=>url.pathname===historyPath, async route=>{
      calls.push(["GET",historyPath]); const n=reads++;
      if(n===1 && (mode==="direct" || mode==="disappearance")) await held.promise;
      await route.fulfill({json:n===0 || (mode==="retry" && n===1) ? fixture.initial : after});
    });
    await page.route(url=>url.pathname===namePath,async route=>{
      calls.push(["POST",namePath]);
      const body = route.request().postDataJSON();
      bodies.push(body);
      assert.deepEqual(body,{kind:"snapshot",chapter_id:first.chapter.id,version_id:fixture.c,
        name:mode==="direct"?longName:mode==="retry"&&bodies.length===1?"x".repeat(201):existingName});
      if(mode==="retry" && bodies.length===1) {
        await route.fulfill({status:400,json:{error:{code:"validation_failed",message:"Raw server text",details:{errors:[{path:"/name",message:"bad"}]}}}});
      } else {
        await route.fulfill({status:201,json:{snapshot:mode==="recover"?null:fixture.snapshot(body.name)}});
      }
    });
    try {
      await page.goto("http://localhost:4173/");
      await part(page,"chapter-open").first().click();
      await part(page,"editor").waitFor();
      await part(page,"history-door").click();
      const history = page.locator('[data-surface="history"]');
      const target = row(history,fixture.c), unrelated = row(history,fixture.b);
      const action = part(target,"snapshot-name-action");
      await action.waitFor();
      await page.evaluate(({theme,scale}) => {
        document.documentElement.dataset.theme=theme;
        document.documentElement.style.fontSize=scale+"px";
      },{theme,scale});
      assert.equal(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches),coarse);
      const original = await part(unrelated,"snapshot-name").elementHandle();
      const originalText = await original.textContent();
      const originalFill=await original.evaluate(e=>getComputedStyle(e).backgroundColor);
      if (media.forcedColors === "active") assert.ok(isTransparent(originalFill)); else assert.equal(originalFill,transparent);
      await native(action,page);
      const input = part(history,"snapshot-name-input"), submit = part(history,"snapshot-name-submit");
      await input.waitFor();
      assert.equal(await isFocused(input),true);
      assert.deepEqual(await input.evaluate(e=>{const s=getComputedStyle(e);return [s.outlineWidth,s.outlineOffset];}),["2px","2px"]);
      if(media.forcedColors==="active") {
        assert.equal(await input.evaluate(e=>{
          const sample = document.createElement("span");
          sample.style.cssText="outline:2px solid Highlight";
          document.body.append(sample);
          try{return getComputedStyle(e).outlineColor===getComputedStyle(sample).outlineColor&&getComputedStyle(e).forcedColorAdjust==="none";}
          finally{sample.remove();}
        }),true);
      }
      if(coarse) for(const el of [action,input,submit,part(history,"snapshot-name-cancel")]) {
        const {width,height}=await el.boundingBox();
        assert.ok(width>=43.5 && height>=43.5,`coarse target ${width}x${height}`);
      }
      assert.equal(await history.locator("[data-name-settle]").count(),0);
      return {context,page,history,target,unrelated,input,submit,held,calls,bodies,original,originalText,originalFill,
        launch: async n=>{await input.fill(n); await native(submit,page);},
        returnTarget:()=>{after=fixture.ready(existingName);}};
    } catch(e) { held.release(); await context.close(); throw e; }
  }
  async function successView(run, name) {
    const {page,history,target,unrelated,original,originalText,originalFill} = run;
    const host = part(target,"snapshot-name");
    await host.waitFor();
    await page.waitForFunction(({id,name})=>document.querySelector(`[data-version-id="${id}"] [data-part="snapshot-name"] bdi`)?.textContent===name,{id:fixture.c,name});
    assert.equal(await host.getAttribute("data-name-settle"),"true");
    assert.equal(await history.locator("[data-name-settle]").count(),1);
    assert.equal(await part(history,"snapshot-name-form").count(),0);
    assert.equal(await isFocused(part(target,"version-open")),true);
    assert.equal(await part(history,"snapshot-name-status").textContent(),statusCopy);
    assert.equal(await part(history,"snapshot-name-status").getAttribute("role"),"status");
    assert.equal(await page.getByText(statusCopy,{exact:true}).count(),1);
    assert.equal(await part(unrelated,"snapshot-name").evaluate((el,original)=>el===original,original),true);
    assert.equal(await original.textContent(),originalText);
    assert.equal(await original.evaluate(e=>getComputedStyle(e).backgroundColor),originalFill);
    return host;
  }
  async function releaseRefresh(run, count) {
    const response = run.page.waitForResponse(res=>new URL(res.url()).pathname===historyPath && res.request().method()==="GET");
    run.held.release();
    await (await response).finished();
    await run.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(run.calls.length,count);
  }
  let minContrast=Infinity, matrix=0;
  try {
    for(const theme of Object.keys(inks)) for(const width of widths) for(const scale of [16,32]) {
      const run=await mount({theme,width,scale,coarse:theme==="light"&&width===320&&scale===16});
      try {
        // Observe the real CSS animation on the newly painted host, and then seek only
        // its current time for a deterministic start sample; never change markup or styles.
        await run.page.evaluate(({id,cue})=>{
          const observer=new MutationObserver(()=>{
            const host=document.querySelector(`[data-version-id="${id}"] [data-name-settle="true"]`);
            const animation=host?.getAnimations().find(a=>a.animationName===cue);
            if(!animation)return;
            observer.disconnect();
            globalThis.d57Evidence=animation.ready.then(async()=>{
              animation.pause();
              await animation.ready;
              animation.currentTime=0;
              return {host,animation,time:null};
            });
          });
          observer.observe(document.querySelector('[data-surface="history"]'),{subtree:true,childList:true,attributes:true});
        },{id:fixture.c,cue});
        await run.launch(longName);
        const host=await successView(run,longName);
        await run.page.evaluate(async()=>{await globalThis.d57Evidence;});
        const from=await inspect(host,matrix===0);
        assert.deepEqual(from.anim,[cue,"0.18s","1","0s","cubic-bezier(0.4, 0, 0.2, 1)","none"]);
        assert.ok(from.explicitAlpha, `Unrecognized Chromium start paint: ${from.background}`);
        if(matrix===0) assert.deepEqual(from.serializationProbes,[...Array(2)].map(()=>[...inks.light,.06*255]));
        assert.ok(Math.abs(from.fill[3]/255-.06)<.00001,`6% paint alpha: ${from.background}`);
        assert.deepEqual(from.ink.slice(0,3),inks[theme]);
        assert.deepEqual(from.statusInk.slice(0,3),inks[theme]);
        assert.deepEqual(from.fill.slice(0,3),inks[theme],`cue tint: ${from.background}`);
        assert.equal(from.layout[0],"grid");
        if(scale===16) {
          assert.deepEqual(from.layout.slice(2),["8px","4px","16px"]);
          assert.equal(from.fontSize,width<=767?"15px":"14px");
          assert.equal(from.lineHeight,width<=767?"22px":"20px");
        }
        assert.equal(from.weight,"400");
        assert.equal(from.wrap,"anywhere");
        assert.equal(from.documentOverflow,false);
        assert.ok(from.widths[0]<=from.widths[1]+1 && from.widths[2]<=from.widths[3]+1);
        const ratios=[contrast(from.ink,composite(from.fill,from.underneath)),contrast(from.statusInk,from.statusSurface)];
        assert.ok(ratios.every(r=>r>=4.5),`text contrast ${ratios}`);
        minContrast=Math.min(minContrast,...ratios);
        await run.page.evaluate(async()=>{
          const e=await globalThis.d57Evidence;
          e.animation.play();
          await e.animation.ready;
          e.time=e.animation.startTime;
          if(typeof e.time!=="number")throw Error("Cue has no resolved start time");
        });
        await releaseRefresh(run,3);
        assert.deepEqual(run.calls,[["GET",historyPath],["POST",namePath],["GET",historyPath]]);
        await host.evaluate(async(el,cue)=>{
          const e=await globalThis.d57Evidence;
          if(e.host!==el||e.time!==e.animation.startTime)throw Error("Identical refresh restarted or remounted the cue");
          const current=el.getAnimations().find(a=>a.animationName===cue);
          if(current && current!==e.animation)throw Error("Another cue animation started");
          e.animation.finish();
        },cue);
        const end = await inspect(host);
        assert.equal(end.background,transparent);
        assert.deepEqual([end.box,end.inner,end.label,end.layout],[from.box,from.inner,from.label,from.layout]);
        assert.equal(await host.getAttribute("data-name-settle"),"true");
        matrix++;
      } finally {run.held.release(); await run.context.close();}
    }

    for(const options of [{reducedMotion:"reduce"},{forcedColors:"active"}]) {
      const run=await mount(options);
      try {
        await run.launch(longName);
        const host=await successView(run,longName);
        const noCue=await inspect(host);
        assert.equal(noCue.anim[0],"none");
        assert.equal(noCue.background,run.originalFill);
        assert.equal(noCue.fill[3],0);
        assert.equal(noCue.adjust,"auto");
        assert.equal(await host.evaluate(e=>e.getAnimations().length),0);
        await releaseRefresh(run,3);
        await successView(run,longName);
        const afterRefresh=await inspect(host);
        assert.equal(afterRefresh.background,run.originalFill);
        assert.equal(afterRefresh.fill[3],0);
        if(options.forcedColors) assert.equal(await host.evaluate(el=>{
          const sample = document.createElement("span");
          sample.style.color="CanvasText";
          document.body.append(sample);
          try{return getComputedStyle(el.querySelector("bdi")).color===getComputedStyle(sample).color;}
          finally{sample.remove();}
        }),true);
        assert.deepEqual(run.calls,[["GET",historyPath],["POST",namePath],["GET",historyPath]]);
      } finally {run.held.release(); await run.context.close();}
    }

    for(const mode of ["retry","recover","disappearance"]) {
      const run=await mount({mode});
      const {page,history,target,input,calls} = run;
      try {
        const form=part(history,"snapshot-name-form");
        const marked=history.locator("[data-name-settle]");
        if(mode==="retry") {
          await run.launch("x".repeat(201));
          const failure=part(history,"snapshot-name-failure");
          await failure.waitFor();
          assert.equal(await failure.textContent(),invalidCopy);
          assert.equal(await marked.count(),0);
          assert.deepEqual(await input.evaluate(e=>[e.readOnly,e.getAttribute("aria-invalid")]),[false,"true"]);
          assert.deepEqual(calls,[["GET",historyPath],["POST",namePath],["GET",historyPath]]);
          await run.launch(existingName);
          await successView(run,existingName);
          await page.waitForFunction(()=>document.querySelector('[data-part="snapshot-name-status"]')?.textContent==="Snapshot named.");
          assert.deepEqual(calls,[["GET",historyPath],["POST",namePath],["GET",historyPath],["POST",namePath],["GET",historyPath]]);
        } else if(mode==="recover") {
          await run.launch(existingName);
          await page.waitForFunction(()=>document.querySelector('[data-part="snapshot-name-status"]')?.textContent==="This version is named.");
          assert.equal(await form.count(),1);
          assert.equal(await input.evaluate(e=>e.readOnly),true);
          assert.equal(await isFocused(part(history,"snapshot-name-cancel")),true);
          assert.equal(await part(target,"snapshot-name").locator("bdi").textContent(),existingName);
          assert.equal(await marked.count(),0);
          assert.deepEqual(calls,[["GET",historyPath],["POST",namePath],["GET",historyPath]]);
        } else {
          await run.launch(existingName);
          await successView(run,existingName);
          await releaseRefresh(run,3);
          await target.waitFor({state:"detached"});
          assert.equal(await marked.count(),0);
          run.returnTarget();
          await native(part(page,"drawer-close"),page);
          await native(part(page,"history-door"),page);
          await part(target,"snapshot-name").waitFor();
          assert.equal(await part(target,"snapshot-name").locator("bdi").textContent(),existingName);
          assert.equal(await marked.count(),0);
          assert.equal(await part(history,"snapshot-name-status").textContent(),"");
          assert.deepEqual(calls,[["GET",historyPath],["POST",namePath],["GET",historyPath],["GET",historyPath]]);
        }
      } finally {run.held.release(); await run.context.close();}
    }
    console.log(JSON.stringify({chromium:browser.version(),matrix,preferences:2,scenarios:3,minContrast},null,2));
  } finally {await browser.close();}
});
