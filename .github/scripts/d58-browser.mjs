import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request, withPreview } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const output = process.env.AXIS_D58_OUTPUT;
const baseline = process.env.AXIS_D58_BASELINE === "1";
const labelMode = process.env.AXIS_D61_LABEL_MODE;
assert.ok(!labelMode || ["predecessor","candidate","d62","d64pair"].includes(labelMode));
const nativeZoom = process.env.AXIS_D61_NATIVE_ZOOM === "1";
assert.ok(!nativeZoom || labelMode === "candidate" && process.env.DISPLAY, "Native D61 zoom needs headed X11");
const fixtureFile = process.env.AXIS_D58_FIXTURE;
assert.ok(output && fixtureFile, "AXIS_D58_OUTPUT and AXIS_D58_FIXTURE must name local evidence/fixture files");
const hostSelector = ".ax-compare-host[data-region=page]";
const markSelector = '[data-compare-entry="true"]';
const headCopy = "Keep my line.";
const rawA = "# Ash\r\n\r\nLyra  waits.\n";
const exactNames = ["ax-compare-entry-out", "ax-compare-entry-in"];
const themes = {
  light: [[252,252,250], [211,209,202]],
  dark: [[14,16,18], [38,41,45]],
  sepia: [[246,238,221], [191,175,143]],
};
const part = (scope, name) => scope.locator(`[data-part="${name}"]`);
const latch = () => {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
};
const contrast = (rgbA, rgbB) => {
  const lum = rgb => rgb.slice(0,3).map(c => c/255).map(c => c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
    .reduce((a,c,i) => a+c*[.2126,.7152,.0722][i],0);
  const a=lum(rgbA), b=lum(rgbB);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
};
const sameNode = (locator, ref) => locator.evaluate((node, original) => node === original, ref);
const focused = locator => locator.evaluate(node => node === document.activeElement);
async function native(page, control) {
  await control.focus();
  await page.keyboard.press("Enter");
}
const twoFrames = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function within(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer=setTimeout(()=>reject(Error("Timed out: "+label)),15000);
    })]);
  } finally { clearTimeout(timer); }
}
const isPart = (scope, name) => `${scope} [data-part="${name}"]`;

// Return a layout/readability receipt separately from the ephemeral rails so
// it can be compared byte for byte to the independently built D57 baseline.
async function drawing(host, equalCopy=true) {
  return host.evaluate((el,equalCopy) => {
    const back = el.querySelector('[data-part="compare-back"]');
    const header = back.parentElement;
    const context = header.querySelector('[data-part="compare-back-context"]');
    const glyph = back.querySelector(':scope > svg');
    const nodes = [...back.childNodes].filter(node => node !== glyph);
    if (!glyph) throw Error("Expected existing Back glyph");
    const matchedSlot=equalCopy==="d64-wide" && back.querySelector('[data-part="compare-back-full"]')?.firstChild;
    const rawSlot=matchedSlot && matchedSlot.nodeValue;
    if(equalCopy==="d64-wide"){
      if(matchedSlot?.nodeType!==Node.TEXT_NODE || !context || getComputedStyle(context).display!=="none")
        throw Error("Expected unchanged hidden context and existing wide text node");
      matchedSlot.nodeValue="Back to text";
    }
    if (equalCopy===true) {
      for(const node of nodes) node.remove();
      context?.remove();
      back.append(document.createTextNode("Back to text"));
    }
    try {
    if (equalCopy===true && (back.childNodes.length!==2 || back.firstChild!==glyph ||
        back.lastChild.nodeType!==Node.TEXT_NODE || back.lastChild.data!=="Back to text" ||
        header.querySelector('[data-part="compare-back-context"]'))) throw Error("Unequal caption specimen");
    const box = node => {
      const {x,y,width,height}=node.getBoundingClientRect();
      return [x,y,width,height];
    };
    const color = s => {
      if (!CSS.supports("color",s)) throw Error("Not a computed color: "+s);
      const ctx=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
      ctx.fillStyle=s;
      ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data];
    };
    const surface = node => {
      for(let n=node;n;n=n.parentElement) {
        const paint=color(getComputedStyle(n).backgroundColor);
        if(paint[3]===255)return paint;
      }
      throw Error("No opaque text surface");
    };
    const hs=el.firstElementChild;
    const sels=["compare-back","heading","controls","status","panels","text","source"];
    const sampled = sels.flatMap(part => [...el.querySelectorAll(`[data-part="${part}"]`)].map(node => {
      const css=getComputedStyle(node);
      const checkColor=["compare-back","heading","status","text","source"].includes(part);
      return {part,box:box(node),opacity:css.opacity,font:[css.fontSize,css.lineHeight,css.fontWeight],
        outline:[css.outlineStyle,css.outlineWidth,css.outlineOffset,color(css.outlineColor)],color:checkColor?color(css.color):null,
        surface:checkColor?surface(node):null,active:node===document.activeElement,
        text:["source","status","heading"].includes(part)?node.textContent:null,
        transition:[css.transitionProperty,css.transitionDuration,css.transitionTimingFunction],
        columns:part==="panels"?css.gridTemplateColumns.split(" ").length:null};
    }));
    const selects = [...el.querySelectorAll("select")].map(node => {
      const css=getComputedStyle(node);
      return { box:box(node), font:[css.fontSize,css.lineHeight], opacity:css.opacity };
    });
    const pseudos=["::before","::after"].map(pseudo=>{
      const p=getComputedStyle(hs,pseudo);
      return {name:p.animationName,opacity:Number(p.opacity),paint:color(p.backgroundColor),content:p.content,
        pointer:p.pointerEvents,position:p.position,duration:p.animationDuration,delay:p.animationDelay,
        count:p.animationIterationCount,curve:p.animationTimingFunction,fill:p.animationFillMode,
        blockSize:p.blockSize,inlineSize:p.inlineSize,blockEnd:p.insetBlockEnd,
        inlineStart:p.insetInlineStart,inlineEnd:p.insetInlineEnd};
    });
    const draft = el.parentElement.querySelector('[data-part="draft-host"]');
    // No CSS activity may target a live element or any Draft descendant.
    const props = [el,hs,...el.querySelectorAll("*"),draft,...draft.querySelectorAll("*")];
    const movingElements = props.filter(node=> {
      const css=getComputedStyle(node);
      return css.animationName !== "none";
    }).map(node=>[node.getAttribute("data-part"),node.getAttribute("class")]);
    return {parity:{host:box(el),header:box(hs),borderWidth:getComputedStyle(hs).borderBlockEndWidth,sampled,selects,
      draftHidden:draft.hidden,draftCount:el.parentElement.querySelectorAll('[data-part="draft-host"]').length},
      border:color(getComputedStyle(hs).borderBlockEndColor),pseudos,movingElements};
    } finally {
      if (matchedSlot) matchedSlot.nodeValue=rawSlot;
      if (equalCopy===true) {
        back.lastChild.remove();
        back.append(...nodes);
        if (context) back.after(context);
      }
    }
  },equalCopy);
}

async function observeFirst(page) {
  await page.evaluate(({hostSelector,baseline,exactNames}) => {
    window.d58First = new Promise((resolve,reject) => {
      const draft = document.querySelector('[data-part="draft-host"]');
      const observer = new MutationObserver(() => {
        const host=document.querySelector(hostSelector);
        if(!host)return;
        observer.disconnect();
        const header=host.firstElementChild;
        const animations=host.getAnimations({subtree:true}).filter(a=>typeof a.animationName==="string");
        const rails=exactNames.map(name=>animations.find(a=>a.animationName===name));
        window.d58Entry={host,header,draft,rails};
        const ownership={
          nodes:document.querySelectorAll(hostSelector).length,
          markers:document.querySelectorAll('[data-compare-entry="true"]').length,
          backFocused:host.querySelector('[data-part="compare-back"]')===document.activeElement,
          headingFocused:host.querySelector('[data-part="heading"]')===document.activeElement,
          unchangedDraft:draft===host.parentElement.querySelector('[data-part="draft-host"]')&&draft.hidden,
          animations:animations.map(a=>a.animationName??a.constructor.name).sort(),
        };
        if (baseline || rails.every(a=>!a)) { resolve(ownership); return; }
        if(rails.some(a=>!a)){reject(Error("Only one rail animation appeared"));return;}
        Promise.all(rails.map(async a=>{a.pause();await a.ready;a.currentTime=0;})).then(()=>resolve(ownership),reject);
      });
      observer.observe(document.querySelector('[data-region="text"]'),{subtree:true,childList:true,attributes:true});
    });
  },{hostSelector,baseline,exactNames});
}
async function time(page, t) {
  return page.evaluate(t => {
    const {rails,header}=window.d58Entry;
    if (rails.some(a => !a || !header.getAnimations({subtree:true}).includes(a))) throw Error("Entry rails did not retain identity");
    for(const a of rails)a.currentTime=t;
    return rails.map(a=>({duration:a.effect.getTiming().duration,end:a.effect.getComputedTiming().endTime,
      owner:a.effect.target===header || a.effect.target?.element===header,
      pseudo:a.effect.pseudoElement??a.effect.target?.type??null}));
  },t);
}
function assertQuiet(m) {
  assert.equal(m.border[3],255,"real border remains present");
  for(const p of m.pseudos)assert.ok(["none","normal"].includes(p.content) && p.name==="none","no quiet pseudo");
}
function assertRails(m,theme,t) {
  assert.deepEqual(m.movingElements,[],"no real element animation or transition");
  assert.equal(m.border[3],0,"only the real border paint is replaced");
  assert.equal(m.parity.borderWidth,"1px");
  const curves=["cubic-bezier(0.7, 0, 0.84, 0)","cubic-bezier(0.16, 1, 0.3, 1)"];
  for(const [i,p] of m.pseudos.entries()) {
    assert.deepEqual([p.name,p.content,p.pointer,p.position,p.duration,p.delay,p.count,p.curve,p.fill],
      [exactNames[i],'""',"none","absolute","0.2s","0s","1",curves[i],"forwards"]);
    assert.deepEqual([p.blockSize,p.blockEnd,p.inlineStart,p.inlineEnd],["1px","-1px","0px","0px"]);
    assert.equal(parseFloat(p.inlineSize),m.parity.header[2]);
    assert.deepEqual(p.paint,[...themes[theme][i],255]);
  }
  const opacity=m.pseudos.map(p=>p.opacity);
  if(t===0)assert.deepEqual(opacity,[1,0]);
  else if(t>=200)assert.deepEqual(opacity,[0,1]);
  else assert.ok(opacity.every(x=>x>0&&x<1),`interior rails: ${opacity}`);
  return opacity;
}

const reports={parity:[],motion:[],quiet:[],negative:[],chromium:null};
try {
  await withPreview(async () => {
    // Use the same real fixture identifiers on both arms; label-only runs use
    // a separate three-paragraph specimen, not the controlled drawing specimen.
    let tree,first;
    if (baseline || labelMode==="predecessor") {
      tree=await request(1,"POST","/series",201,{title:"D58 Compare browser"});
      first=await request(2,"POST",`/books/${tree.books[0].id}/chapters`,201,{content:labelMode?"First paragraph.\n\nSecond paragraph.\n\nThird paragraph.":headCopy});
      await writeFile(fixtureFile,JSON.stringify({tree,first}));
    } else ({tree,first}=JSON.parse(await readFile(fixtureFile,"utf8")));
    const {chapter,version}=first;
    const v1=version.id, v3="ver_00000000000c";
    const base=`/api/chapters/${chapter.id}`;
    const work=`${base}/working-state?view=editor-lineage`;
    const text=id=>`${base}/versions/${id}/text`;
    const {content:_, ...baseVersion}=version;
    const extra={...baseVersion,id:v3,parent_version:v1,l_seq:baseVersion.l_seq+1,version_no:2};
    const row=(v,at,n)=>({...v,at,word_count:n,snapshot:null,can_name_snapshot:false});
    const history=[row(extra,"2026-11-16T11:00:00Z",0),row(baseVersion,"2026-11-16T09:00:00Z",3)];
    const browser=await chromium.launch({headless:!nativeZoom,...(nativeZoom?{args:["--window-size=1400,960"]}:{}),...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
    reports.chromium=browser.version();

    async function mount({theme="light",width=1360,fit,coarse=false,kind="saved",media={},mode="normal",title,zoomWindow=false}={}) {
      const context=await browser.newContext({viewport:zoomWindow?null:{width,height:900},hasTouch:coarse,...media});
      const page=await context.newPage(), calls=[], pending=latch();
      page.setDefaultTimeout(10000);
      const firstPair=new Map(), bothHeld=latch();
      let gate=true;
      const source=async(route,id,n)=>{
        if (mode==="stale" && n===1) {
          const hold=latch();
          firstPair.set(id,{...hold,done:latch()});
          if(firstPair.size===2)bothHeld.open();
          await hold.promise;
        } else if(mode!=="stale" && gate) await pending.promise;
        try {
          if((mode==="retry"||mode==="failed")&&id===v1&&n===1)await route.fulfill({status:404,json:{error:{code:"not_found",message:"Version not found",details:null}}});
          else await route.fulfill({json:{chapter_id:chapter.id,version_id:id,content:id===v1?rawA:""}});
        } catch (error) {
          if(mode!=="stale"||n!==1)throw error;
          // The retired instance may already have canceled its transport.
          if (!/abort|cancel|closed/i.test(String(error))) throw error;
        } finally {
          if(mode==="stale"&&n===1)firstPair.get(id).done.open();
        }
      };
      const counts=new Map();
      await context.addInitScript(({id,theme})=>{
        localStorage.setItem("axis.lastSeriesId",id);
        localStorage.setItem("axis.device-appearance.v1",JSON.stringify({theme,pageSize:null}));
      },{id:tree.series.id,theme});
      await page.route(url=>url.pathname.startsWith("/api/"),async route=>{
        const q=route.request(), u=new URL(q.url()), path=u.pathname+u.search;
        calls.push([q.method(),path]);
        const n=(counts.get(path)??0)+1;
        counts.set(path,n);
        if(labelMode && path===`/api/books/${tree.books[0].id}/chapters?view=revision-episodes`){
          const response=await route.fetch(), data=await response.json();
          assert.ok(response.ok());
          assert.equal(data.chapters.filter(row=>row.id===chapter.id).length,1);
          return route.fulfill({response,json:{...data,chapters:data.chapters.map(row=>row.id===chapter.id?{...row,title}:row)}});
        }
        if(path===base+"/history")return route.fulfill({json:{chapter,versions:mode==="singleton"?[history[1]]:history,active_version_id:null}});
        if(path===base+`/versions/${v1}`)return route.fulfill({json:{chapter,version:baseVersion,blocks:[{ordinal:1,kind:"heading",text:"Ash"}]}});
        if(path===text(v1)||path===text(v3)){
          assert.equal(q.method(),"GET");
          assert.equal(q.postData(),null,"Compare text GET carries no body");
          return source(route,path===text(v1)?v1:v3,n);
        }
        if(path===work&&n>1&&gate&&mode!=="stale")await pending.promise;
        return route.continue();
      });
      try {
        await page.goto("http://localhost:4173/");
        await part(page,"chapter-open").first().click();
        const editor=part(page,"editor");
        await editor.waitFor();
        if (["candidate","d64pair"].includes(labelMode) && width===320) {
          // Wait for the mounted editor to finish opening before sending the
          // Shell's existing global Binder shortcut; editor startup can move
          // focus between focusing the door and dispatching Enter.
          await page.locator('[data-surface="draft"][data-state="clean"]').waitFor();
          const door=part(page,"binder-door");
          if(await door.getAttribute("aria-pressed")==="true") {
            await page.keyboard.press("Control+Shift+Backslash");
            await page.locator('[data-part="binder-door"][aria-pressed="false"]').waitFor();
            await page.locator('[data-region="binder"]').waitFor({state:"hidden"});
          }
        }
        if(labelMode) {
          const paragraphs=editor.locator(":scope > p");
          assert.equal(await paragraphs.count(),3);
          await paragraphs.nth(1).click();
        }
        await page.locator('[data-surface="draft"][data-state="clean"]').waitFor();
        if(fit)await page.locator('[data-region="text"]').evaluate((e,w)=>{e.style.inlineSize=w+"px";},fit);
        const selection=async(which=kind)=>{
          await part(page,"history-door").click();
          await part(page.locator(`[data-version-id="${v1}"]`),"version-open").click();
          const button=page.getByRole("button",{name:which==="saved"?"Compare":"Compare with Draft head",exact:true});
          await button.waitFor();
          return button;
        };
        const compare=()=>page.locator(hostSelector);
        const phase=(from,to=calls.length)=>calls.slice(from,to).filter(([m,p])=>m!=="GET"||p===work||p===text(v1)||p===text(v3)).sort();
        const pairs={saved:[["GET",text(v1)],["GET",text(v3)]].sort(),head:[["GET",text(v1)],["GET",work]].sort()};
        return {context,page,editor,selection,compare,phase,pairs,calls,firstPair,bothHeld:bothHeld.promise,release(){gate=false;pending.open();}};
      } catch(e) { pending.open();await context.close();throw e; }
    }

    async function launch(run,kind) {
      const button=await run.selection(kind);
      await run.page.evaluate(()=>document.fonts.ready.then(()=>true));
      await observeFirst(run.page);
      const from=run.calls.length;
      await native(run.page,button);
      const first=await within(run.page.evaluate(()=>window.d58First),"first committed Compare Page and animations");
      assert.deepEqual([first.nodes,first.markers,first.headingFocused,first.backFocused,first.unchangedDraft],
        [1,baseline?0:1,baseline,!baseline,true]);
      return {host:run.compare(),from,first};
    }

    async function measure(spec) {
      console.log("D58 computed browser case",JSON.stringify(spec));
      const run=await mount(spec);
      try {
        const {host,from,first}=await launch(run,spec.kind);
        const moving=!baseline&&!spec.media;
        assert.deepEqual(first.animations,moving?[...exactNames].sort():[]);
        const original=await host.elementHandle();
        // Admission focus was already checked on the first committed frame.
        // Use the same focus target on both builds for the inherited drawing comparison.
        if (!baseline) await part(host,"heading").focus();
        const loading=await drawing(host);
        assert.equal(loading.parity.draftHidden,true);
        assert.equal(loading.parity.draftCount,1);
        assert.equal(loading.parity.sampled.find(s=>s.part==="status").text,spec.kind==="saved"
          ?(baseline?`Diffing at ledger ${extra.l_seq}`:"Comparing versions…"):"Opening the saved version and Draft head.");
        let initial;
        if (moving) {
          const timings=await time(run.page,0);
          for (const t of timings) {assert.ok(t.owner);assert.deepEqual([t.duration,t.end],[200,200]);}
          initial=assertRails(loading,spec.theme,0);
        } else assertQuiet(loading);
        const back=part(host,"compare-back");
        await run.page.keyboard.press("Shift+Tab");
        assert.ok(await focused(back));
        const keyboard=await drawing(host);
        if(moving)assertRails(keyboard,spec.theme,0);
        await part(host,"heading").focus();
        run.release();
        const a=host.getByRole("region",{name:"Text A"}), b=host.getByRole("region",{name:"Text B"});
        await b.waitFor();
        assert.equal(await a.textContent(),rawA);
        assert.equal(await b.textContent(),spec.kind==="saved"?"":headCopy);
        assert.ok(await sameNode(host,original));
        assert.ok(await focused(part(host,"heading")));
        await run.page.evaluate(()=>document.fonts.ready.then(()=>true));
        const ready=await drawing(host);
        let interior,late,settled;
        if(moving) {
          assert.deepEqual(assertRails(ready,spec.theme,0),initial);
          await time(run.page,60);
          const mid=await drawing(host);
          interior=assertRails(mid,spec.theme,60);
          await time(run.page,130);
          const endMid=await drawing(host);
          late=assertRails(endMid,spec.theme,130);
          assert.ok(late[0]<interior[0]&&late[1]>interior[1],"both rails move monotonically");
          await time(run.page,200);
          const end=await drawing(host);
          settled=assertRails(end,spec.theme,200);
          for(const m of [mid,endMid,end])assert.deepEqual(m.parity,ready.parity,"real Ready content unchanged throughout the transition");
          reports.motion.push({spec,initial,interior,late,settled,geometry:[ready.parity.header[2],1],colors:ready.pseudos.map(p=>p.paint)});
        } else assertQuiet(ready);
        await a.focus(); // the active keyboard modality from Shift+Tab remains in force
        const readingFocus=await drawing(host);
        const textOutline=readingFocus.parity.sampled.find(x=>x.part==="text"&&x.active);
        assert.deepEqual(textOutline?.outline.slice(0,3),["solid","2px","2px"]);
        assert.ok(contrast(textOutline.outline[3],textOutline.surface)>=3,"inherited text focus ring contrast");
        const colors=sample=>sample.parity.sampled.filter(x=>x.color).map(x=>contrast(x.color,x.surface));
        const minContrast=Math.min(...colors(loading),...colors(ready),...colors(keyboard),...colors(readingFocus));
        assert.ok(minContrast>=4.5,`text contrast: ${minContrast}`);
        for(const m of [loading,keyboard,ready])assert.ok(m.parity.sampled.every(x=>x.opacity==="1"));
        const selects=ready.parity.selects;
        const expectedMin=spec.coarse?44:32;
        assert.ok([ready.parity.sampled.find(x=>x.part==="compare-back").box[3],...selects.map(x=>x.box[3])].every(h=>h>=expectedMin));
        if(spec.fit) {
          assert.equal(ready.parity.host[2],spec.fit);
          assert.equal(ready.parity.sampled.find(x=>x.part==="panels").columns,spec.fit===759?1:2);
        }
        assert.deepEqual(run.phase(from),run.pairs[spec.kind]);
        const end=run.calls.length;
        await native(run.page,back);
        assert.equal(await run.compare().count(),0);
        assert.equal(await run.page.locator(markSelector).count(),0);
        assert.ok(await focused(run.editor));
        assert.deepEqual(run.phase(end),[]);
        // Keep raw measurements; only the approved saved-pending copy differs
        // from D57. Every other field still goes through exact parity.
        let loadingParity=loading.parity, keyboardParity=keyboard.parity;
        if(spec.kind==="saved") {
          const legacy=`Diffing at ledger ${extra.l_seq}`;
          const expected=baseline?legacy:"Comparing versions…";
          const assertStatus=parity=>{
            const matches=parity.sampled.filter(node=>node.part==="status");
            assert.equal(matches.length,1,"one saved pending status per parity slot");
            assert.equal(matches[0].text,expected,"exact saved pending status before parity normalization");
            return matches[0].text;
          };
          reports.savedLoading ??= [];
          reports.savedLoading.push({spec,text:assertStatus(loadingParity),keyboardText:assertStatus(keyboardParity)});
          if(!baseline) {
            const forParity=parity=>({...parity,sampled:parity.sampled.map(node=>
              node.part==="status"?{...node,text:legacy}:node)});
            loadingParity=forParity(loadingParity);
            keyboardParity=forParity(keyboardParity);
          }
        }
        reports.parity.push({spec,loading:loadingParity,keyboard:keyboardParity,ready:ready.parity,readingFocus:readingFocus.parity,minContrast});
      } finally {run.release();await run.context.close();}
    }

    async function preferences(media) {
      const run=await mount({kind:"head",media});
      try {
        const {host,from,first}=await launch(run,"head");
        assert.deepEqual(first.animations,[]);
        assertQuiet(await drawing(host));
        const original=await host.elementHandle();
        assert.equal(await host.getAttribute("data-compare-entry-quiet"),"true");
        await run.page.emulateMedia({reducedMotion:"no-preference",forcedColors:"none"});
        await twoFrames(run.page);
        assertQuiet(await drawing(host));
        run.release();
        await host.getByRole("region",{name:"Text B"}).waitFor();
        assertQuiet(await drawing(host));
        assert.ok(await sameNode(host,original));
        const refresh=part(host,"refresh-head"), index=run.calls.length;
        await native(run.page,refresh);
        assert.ok(await focused(part(host,"heading")));
        await host.getByRole("region",{name:"Text B"}).waitFor();
        assert.deepEqual(run.phase(from,index),run.pairs.head);
        assert.deepEqual(run.phase(index),run.pairs.head);
        assertQuiet(await drawing(host));
        assert.ok(await sameNode(host,original));
        reports.quiet.push({media,changed:"normal",rearmed:false,refresh:run.phase(index)});
      } finally {run.release();await run.context.close();}
    }

    async function disarmLive() {
      const run=await mount();
      try {
        const {host,first}=await launch(run,"saved");
        assert.deepEqual(first.animations,[...exactNames].sort());
        assertRails(await drawing(host),"light",0);
        await run.page.emulateMedia({reducedMotion:"reduce"});
        await host.locator("xpath=self::*[@data-compare-entry-quiet='true']").waitFor();
        assertQuiet(await drawing(host));
        await run.page.emulateMedia({reducedMotion:"no-preference"});
        await twoFrames(run.page);
        run.release();
        await host.getByRole("region",{name:"Text A"}).waitFor();
        assertQuiet(await drawing(host));
        reports.quiet.push({media:"normal → reduced → normal",rearmed:false});
      } finally {run.release();await run.context.close();}
    }

    async function themeChange() {
      const run=await mount({theme:"match_system",media:{colorScheme:"light"}});
      try {
        const {host}=await launch(run,"saved");
        const original=await host.elementHandle();
        await time(run.page,60);
        const before=assertRails(await drawing(host),"light",60);
        await run.page.emulateMedia({colorScheme:"dark"});
        await run.page.waitForFunction(()=>document.documentElement.dataset.theme==="dark");
        await time(run.page,60);
        const after=assertRails(await drawing(host),"dark",60);
        assert.deepEqual(after,before);
        assert.ok(await sameNode(host,original));
        run.release();
        await host.getByRole("region",{name:"Text A"}).waitFor();
        await time(run.page,200);
        assertRails(await drawing(host),"dark",200);
        reports.negative.push("system theme change retains the same host and rail timing");
      } finally {run.release();await run.context.close();}
    }

    async function negatives() {
      const refused=await mount();
      try {
        const button=await refused.selection();
        const boundary=refused.calls.length;
        await refused.editor.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
        await refused.page.waitForFunction(sel=>document.querySelector(sel)?.getAttribute("aria-disabled")==="true",isPart('[data-surface="history"]',"compare"));
        await native(refused.page,button);
        assert.ok(await focused(button));
        assert.equal(await refused.compare().count(),0);
        await refused.editor.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
        await twoFrames(refused.page);
        assert.equal(await button.getAttribute("aria-disabled"),null);
        assert.equal(await refused.compare().count(),0);
        assert.deepEqual(refused.phase(boundary),[]);
        reports.negative.push("composing refusal and no replay");
      } finally {refused.release();await refused.context.close();}

      const retry=await mount({mode:"retry"});
      try {
        const button=await retry.selection();
        await observeFirst(retry.page);
        const from=retry.calls.length;
        await button.evaluate(b=>{b.click();b.click();});
        const first=await within(retry.page.evaluate(()=>window.d58First),"duplicate activation first commit");
        assert.equal(first.nodes,1);
        const host=retry.compare(), node=await host.elementHandle();
        retry.release();
        await part(host,"try-again").waitFor();
        assert.deepEqual(retry.phase(from),retry.pairs.saved);
        const next=retry.calls.length;
        assert.equal(await part(host,"failure").textContent(),"These versions could not be opened.");
        await native(retry.page,part(host,"try-again"));
        assert.ok(await focused(part(host,"heading")));
        await host.getByRole("region",{name:"Text A"}).waitFor();
        await native(retry.page,part(host,"swap"));
        assert.deepEqual(retry.phase(next),retry.pairs.saved);
        assert.ok(await sameNode(host,node));
        await time(retry.page,200);
        assertRails(await drawing(host),"light",200);
        reports.negative.push("double activation, retry and ready Swap use one rail identity");
      } finally {retry.release();await retry.context.close();}

      const stale=await mount({mode:"stale"});
      try {
        const old=await launch(stale,"saved"), oldNode=await old.host.elementHandle();
        // Wait for both routed GETs before returning. The browser can cancel
        // them; the deterministic client probe separately proves delivery of both.
        await within(stale.bothHeld,"both old saved requests reached their held routes");
        assert.deepEqual(stale.phase(old.from),stale.pairs.saved);
        await stale.page.keyboard.press("Escape");
        assert.equal(await stale.compare().count(),0);
        assert.ok(await focused(stale.editor));
        const fresh=await launch(stale,"head");
        assert.equal(await oldNode.evaluate(e=>e.isConnected),false);
        const arrival=await fresh.host.elementHandle();
        await fresh.host.getByRole("region",{name:"Text B"}).waitFor();
        for(const p of stale.firstPair.values())p.open();
        await within(Promise.all([...stale.firstPair.values()].map(p=>p.done.promise)),"both stale routes released");
        assert.ok(await sameNode(fresh.host,arrival));
        assert.equal(await fresh.host.getByRole("region",{name:"Text A"}).textContent(),rawA);
        assert.equal(await fresh.host.getByRole("region",{name:"Text B"}).textContent(),headCopy);
        assert.ok(await focused(part(fresh.host,"compare-back")));
        assert.deepEqual(stale.phase(fresh.from),stale.pairs.head);
        await time(stale.page,200);
        assertRails(await drawing(fresh.host),"light",200);
        reports.negative.push("two stale routes retire without taking current head or rail");
      } finally {for(const p of stale.firstPair.values())p.open();stale.release();await stale.context.close();}
    }

    async function captionReceipt(back,title,paragraph) {
      return back.evaluate((el,{title,paragraph})=>{
        const full=title===null?"Back to text":`Back to ${title}, paragraph ${paragraph}`;
        const header=el.parentElement, host=header.parentElement;
        const slot=el.querySelector('[data-part="compare-back-full"]');
        const css=getComputedStyle(el), hc=getComputedStyle(header);
        const inset=c=>["paddingLeft","paddingRight","borderLeftWidth","borderRightWidth"]
          .reduce((sum,key)=>sum+parseFloat(c[key]),0);
        const fit=parseFloat(getComputedStyle(host).width);
        let expected=full,budget=null,fullWidth=null,chosenWidth=null,minimumCandidateWidth=null,lines=[];
        if(slot && innerWidth<760) expected="Back";
        else if(slot && fit>759){
          budget=(header.getBoundingClientRect().width-inset(hc))*.4-
            el.querySelector("svg").getBoundingClientRect().width-parseFloat(css.columnGap)-inset(css);
          const specimen=document.createElement("span");
          const tc=getComputedStyle(slot);
          for(const key of ["fontFamily","fontSize","fontWeight","fontStyle","fontStretch","fontKerning","fontFeatureSettings",
            "fontVariationSettings","letterSpacing","wordSpacing","textTransform","direction","writingMode","textOrientation"]) specimen.style[key]=tc[key];
          Object.assign(specimen.style,{position:"absolute",visibility:"hidden",whiteSpace:"nowrap",width:"max-content"});
          header.append(specimen);
          const measure=value=>{
            specimen.textContent=value;
            const range=document.createRange();range.selectNodeContents(specimen);
            return range.getBoundingClientRect().width;
          };
          try{
            fullWidth=measure(full); chosenWidth=fullWidth;
            if(fullWidth>budget){
              const clusters=Array.from(new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(title),x=>x.segment);
              for(let k=clusters.length-1;k>=2;k--){
                const next=`Back to ${clusters.slice(0,Math.ceil(k/2)).join("")}…${clusters.slice(-Math.floor(k/2)).join("")}, paragraph ${paragraph}`;
                const width=measure(next);
                minimumCandidateWidth=Math.min(minimumCandidateWidth??Infinity,width);
                if(width<=budget){expected=next;chosenWidth=width;break;}
              }
            }
          }finally{specimen.remove();}
          const range=document.createRange();range.selectNodeContents(slot);
          const box=slot.getBoundingClientRect();
          lines=Array.from(range.getClientRects(),r=>({top:r.top,left:r.left,right:r.right,contained:r.left>=box.left-.1&&r.right<=box.right+.1}));
        }
        return {full,expected,actual:el.innerText,fit,budget,fullWidth,chosenWidth,minimumCandidateWidth,lines,width:innerWidth};
      },{title,paragraph});
    }
    async function assertCaption(back,title,paragraph) {
      let receipt;
      for(let attempt=0;attempt<12;attempt++){
        receipt=await captionReceipt(back,title,paragraph);
        if(receipt.actual===receipt.expected)return receipt;
        await back.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
      }
      assert.equal(receipt.actual,receipt.expected,JSON.stringify(receipt));
    }
    async function openingSelection(run) {
      await run.editor.locator(":scope > p").nth(2).click();
      await run.page.keyboard.press("End");
      for(let i=0;i<4;i++) await run.page.keyboard.press("Shift+ArrowLeft");
      const key=()=>run.editor.evaluate(root=>{
        const s=getSelection(), blocks=[...root.children];
        const idx=node=>blocks.findIndex(p=>p.contains(node));
        return [idx(s.anchorNode),s.anchorOffset,idx(s.focusNode),s.focusOffset,s.type];
      });
      const opening=await key();
      assert.deepEqual(opening,[2,16,2,12,"Range"]);
      return {opening,key};
    }

    async function d64Pair() {
      const title="The Long Chapter: Ash, Rain & Unfinished Business!".repeat(4);
      reports.d64Pair={controlled:[],raw:[]};
      for(const kind of ["saved","head"]) for(const theme of Object.keys(themes)){
        const specimens=[
          ...[[320,true],[767,false],[768,false],[1360,false]].map(([width,coarse])=>({width,coarse,name:title,controlled:true})),
          ...[[320,title,true],[320,null,true],[1360,null,false]].map(([width,name,coarse])=>({width,name,coarse,controlled:false})),
          ...(theme==="light"?[759,760].map(fit=>({width:1360,name:title,coarse:false,fit,controlled:true})):[]),
        ];
        for(const {width,name,coarse,fit,controlled} of specimens){
          const run=await mount({kind,theme,width,title:name,coarse,fit});
          try {
            const {opening,key}=await openingSelection(run);
            const {host,from:start,first}=await launch(run,kind);
            assert.deepEqual(first.animations,[...exactNames].sort());
            const back=part(host,"compare-back");
            const accessible=name===null?"Back to text":`Back to ${name}, paragraph 3`;
            await host.getByRole("button",{name:accessible,exact:true}).waitFor();
            assert.ok(await focused(back));
            const control=await back.elementHandle(), context=part(host,"compare-back-context");
            const armed=await back.innerText();
            const contextText=await context.isVisible()?await context.innerText():null;
            if(fit!==undefined) assert.equal(await host.evaluate(el=>el.getBoundingClientRect().width),fit);
            const normalization=controlled?(width<760?false:"d64-wide"):false;
            if(!controlled){
              assert.equal(armed,name===null?"Back to text":"Back");
              assert.equal(contextText,name===null?null:name);
            }
            const phases=[];
            for(const ms of [0,60,130,200]){
              await time(run.page,ms);
              const sample=await drawing(host,normalization);
              assertRails(sample,theme,ms);
              phases.push(sample);
            }
            run.release();
            await host.getByRole("region",{name:"Text B"}).waitFor();
            assert.ok(await sameNode(back,control)&&await focused(back));
            const finished=await back.innerText();
            const ready=await drawing(host,normalization);
            const reads=run.phase(start);
            assert.deepEqual(reads,run.pairs[kind]);
            const end=run.calls.length;
            await run.page.keyboard.press("Escape");
            await host.waitFor({state:"detached"});
            assert.ok(await focused(run.editor));
            const restored=await key();
            assert.deepEqual(restored,opening);
            assert.deepEqual(run.phase(end),[]);
            assert.ok(run.calls.every(([method])=>method==="GET"));
            const common={kind,theme,width,coarse,fit,accessible,contextText,opening,restored,reads,phases,ready};
            (controlled?reports.d64Pair.controlled:reports.d64Pair.raw).push(controlled?common:{...common,armed,finished});
          } finally {run.release();await run.context.close();}
        }
      }
      assert.deepEqual([reports.d64Pair.controlled.length,reports.d64Pair.raw.length],[28,18]);
    }

    async function widthProbe(compactEnabled) {
          reports.d63Width=[];
          for(const kind of ["saved","head"]){
            const title="The Long Chapter: Ash, Rain & Unfinished Business!";
            const run=await mount({kind,title,width:761});
            try {
              const {page,editor}=run;
              await editor.locator(":scope > p").nth(2).click();
              await page.keyboard.press("End");
              for(let i=0;i<4;i++) await page.keyboard.press("Shift+ArrowLeft");
              const selection=()=>editor.evaluate(()=>{const s=getSelection();return [s.anchorOffset,s.focusOffset];});
              const opening=await selection();
              const opener=await run.selection(kind);
              const phaseStart=run.calls.length;
              await native(page,opener);
              const host=run.compare(), back=part(host,"compare-back"), context=part(host,"compare-back-context");
              const label="Back to "+title+", paragraph 3";
              await host.getByRole("button",{name:label,exact:true}).waitFor();
              const button=await back.elementHandle();
              await page.waitForFunction(()=>Boolean(document.querySelector('[data-surface="compare"][data-state="loading"]')));
              const rows=[];
              for(const width of [759,760]){
                await page.setViewportSize({width,height:900});
                assert.equal(await page.evaluate(()=>innerWidth),width);
                assert.ok(await sameNode(back,button)&&await focused(back));
                assert.equal(await host.getByRole("button",{name:label,exact:true}).count(),1);
                if(compactEnabled) await assertCaption(back,title,3);
                else assert.equal(await back.innerText(),label);
                assert.equal(await context.isVisible(),compactEnabled && width<760);
                if(compactEnabled && width<760){
                  assert.equal(await context.innerText(),title);
                  assert.equal(await context.evaluate(el=>el.previousElementSibling.matches('button[data-part="compare-back"]') && el.tabIndex===-1),true);
                }
                rows.push({width,label,visible:await back.innerText(),context:compactEnabled && width<760?await context.innerText():null});
              }
              await page.setViewportSize({width:900,height:900});
              await host.evaluate(el=>{el.style.inlineSize="700px";});
              if(compactEnabled) await assertCaption(back,title,3);
              else assert.equal(await back.innerText(),label);
              assert.equal(await context.isVisible(),false);
              run.release();
              await host.getByRole("region",{name:"Text B"}).waitFor();
              assert.ok(await focused(back));
              assert.deepEqual(run.phase(phaseStart),run.pairs[kind]);
              await page.keyboard.press("Escape");
              await host.waitFor({state:"detached"});
              assert.ok(await focused(editor));
              assert.deepEqual(await selection(),opening);
              assert.ok(run.calls.every(([method])=>method==="GET"));
              reports.d63Width.push({kind,rows,opening,preserved:true,calls:run.calls});
            } finally {run.release();await run.context.close();}
          }

    }

    try {
      if(labelMode==="d64pair") {
        await d64Pair();
      } else if(labelMode==="d62") {
        await widthProbe(false);
      } else if(labelMode) {
        reports.naturalLabels=[];
        for(const kind of ["saved","head"])for(const title of ["River Gate",null]){
          const run=await mount({kind,title});
          try {
            const open=await run.selection(kind);
            await native(run.page,open);
            const host=run.compare(), back=part(host,"compare-back");
            const expected=labelMode==="predecessor"?`Back to text · Chapter ${chapter.id} · block 2`:
              title===null?"Back to text":"Back to River Gate, paragraph 2";
            await host.getByRole("button",{name:expected,exact:true}).waitFor();
            assert.equal(await back.innerText(),expected);
            assert.equal(await back.getAttribute("type"),"button");
            assert.equal(await back.locator("svg[aria-hidden=true]").count(),1);
            const box=await back.boundingBox();
            assert.ok(box && box.width>0 && box.height>0);
            const screenshot=output.replace(/\.json$/,"")+"-"+kind+"-"+(title?"named":"unnamed")+".png";
            await host.screenshot({path:screenshot,animations:"disabled"});
            reports.naturalLabels.push({kind,title,visible:await back.innerText(),accessible:expected,box,screenshot});
            assert.ok(await focused(labelMode==="candidate"||kind==="saved"?back:part(host,"heading")));
            run.release();
          } finally {run.release();await run.context.close();}
        }
        if(labelMode==="candidate"){
          async function designCase(spec) {
            const {state,kind,title}=spec;
            const run=await mount({...spec,mode:state==="failed"?"failed":state==="singleton"?"singleton":"normal"});
            try {
              await native(run.page,await run.selection(kind));
              const host=run.compare(), back=part(host,"compare-back");
              const expected=title===null?"Back to text":`Back to ${title}, paragraph 2`;
              await host.getByRole("button",{name:expected,exact:true}).waitFor();
              const natural=await back.evaluate(el=>{
                const r=el.getBoundingClientRect();
                return {active:el===document.activeElement,focusVisible:el.matches(":focus-visible"),
                  box:[r.x,r.y,r.width,r.height]};
              });
              assert.ok(natural.active&&natural.focusVisible,"actual admission focuses the one native Back before releasing reads");
              if(state!=="held")run.release();
              if(state==="ready")await host.getByRole("region",{name:"Text B"}).waitFor();
              else if(state==="failed"){
                await part(host,"try-again").waitFor();
                assert.equal(await part(host,"failure").innerText(),kind==="saved"?"These versions could not be opened.":"These texts could not be opened.");
              }
              else if(state==="singleton")await part(host,"one-version").waitFor();
              else assert.match(await part(host,"status").innerText(),/^(Comparing versions…|Opening the saved version and Draft head\.)$/);
              await assertCaption(back,title,2);
              let zoom;
              if(spec.zoomWindow){
                await run.page.bringToFront();
                const id=execFileSync("xdotool",["getactivewindow"],{timeout:5000,encoding:"utf8"}).trim();
                execFileSync("xdotool",["key","--clearmodifiers","ctrl+0"],{timeout:5000});
                const liveWidth=await run.page.evaluate(()=>innerWidth);
                if(liveWidth!==1392){
                  const geometry=execFileSync("xdotool",["getwindowgeometry","--shell",id],{timeout:5000,encoding:"utf8"});
                  const xWidth=Number(geometry.match(/^WIDTH=(\d+)$/m)?.[1]);
                  assert.ok(Number.isFinite(xWidth));
                  execFileSync("xdotool",["windowsize","--sync",id,String(xWidth+1392-liveWidth),"960"],{timeout:5000});
                }
                await run.page.waitForFunction(()=>devicePixelRatio===1&&innerWidth===1392);
                const before=await run.page.evaluate(()=>[devicePixelRatio,innerWidth]);
                for(const factor of [1.1,1.25,1.5,1.75,2]){
                  execFileSync("xdotool",["key","--clearmodifiers","ctrl+equal"],{timeout:5000});
                  await run.page.waitForFunction(({dpr,factor})=>Math.abs(devicePixelRatio/dpr-factor)<.025,{dpr:before[0],factor});
                }
                const during=await run.page.evaluate(()=>[devicePixelRatio,innerWidth]);
                assert.deepEqual([before,during],[[1,1392],[2,696]]);
                zoom={before,during};
              }
              // Fit-only laboratory cases size the query container, not the
              // surrounding scroll room. A classic scrollbar can consume part
              // of that room's inline size, unlike overlay/headless scrollbars.
              // Prove the measured shortfall is precisely that native gutter
              // before setting the control specimen's container input.
              const fitReceipt=spec.fit===undefined?null:await host.evaluate((el,requested)=>{
                const room=el.closest('[data-region="text"]');
                const cs=getComputedStyle(room);
                const border=parseFloat(cs.borderLeftWidth)+parseFloat(cs.borderRightWidth);
                const roomWidth=room.getBoundingClientRect().width;
                const roomClient=room.clientWidth;
                const gutter=room.offsetWidth-roomClient-border;
                const before=el.getBoundingClientRect().width;
                if(before!==requested){
                  if(roomWidth!==requested || before!==roomClient || !(gutter>0) || before+gutter!==requested)
                    throw Error("Non-scrollbar fit discrepancy: "+JSON.stringify({requested,roomWidth,roomClient,gutter,before}));
                  el.style.inlineSize=requested+"px";
                }
                return {requested,roomWidth,roomClient,gutter,before,after:el.getBoundingClientRect().width,viewport:innerWidth};
              },spec.fit);
              // Traverse from the heading to the actual native Back control;
              // pointer hover and the heading's focus-ring cannot satisfy this check.
              await part(host,"heading").focus();
              await run.page.keyboard.press("Shift+Tab");
              assert.ok(await focused(back));
              // Browser zoom can put the previous pointer over the enlarged
              // Back control. Measure the resting focus style with the pointer
              // in a verified, separate viewport location.
              const park=await back.evaluate(el=>{
                const x=1,y=innerHeight-2,hit=document.elementFromPoint(x,y);
                if(!hit||el.contains(hit))throw Error("No pointer location clear of native Back");
                return {x,y};
              });
              await run.page.mouse.move(park.x,park.y);
              await run.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(null))));
              assert.equal(await back.evaluate(el=>el.matches(":hover")),false,"resting Back must not be hovered after focus or zoom");
              assert.ok(await focused(back));
              const visual=await back.evaluate(el=>{
                const c=getComputedStyle(el), box=el.getBoundingClientRect(), root=document.documentElement;
                const node=[...el.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim() ||
                  n instanceof HTMLSpanElement && getComputedStyle(n).display!=="none");
                const range=document.createRange(); range.selectNodeContents(node);
                const glyph=el.firstElementChild.getBoundingClientRect();
                return {
                  width:innerWidth, rootPx:parseFloat(getComputedStyle(root).fontSize), coarse:matchMedia("(pointer:coarse)").matches,
                  focused:el.matches(":focus-visible"), box:[box.x,box.y,box.width,box.height], glyph:[glyph.width,glyph.height],
                  fit:el.closest(".ax-compare-host").getBoundingClientRect().width, max:c.maxInlineSize, min:c.minBlockSize,
                  layout:[c.display,c.alignItems,c.textAlign,c.overflowWrap,c.textDecorationLine,c.textDecorationThickness,c.textUnderlineOffset],
                  border:c.borderInlineStartWidth,pad:c.paddingInlineStart,paddingBlock:[c.paddingBlockStart,c.paddingBlockEnd],
                  gap:c.columnGap,fill:c.backgroundColor,fontFamily:c.fontFamily,
                  font:[parseFloat(c.fontSize),parseFloat(c.lineHeight),c.fontWeight],
                  forcedColorAdjust:c.forcedColorAdjust,forced:matchMedia("(forced-colors:active)").matches,
                  motion:[c.animationName,c.transitionDuration],outline:[c.outlineStyle,c.outlineWidth,c.outlineOffset],shadow:c.boxShadow,
                  unclipped:box.x>=4&&box.y>=4&&box.right+4<=innerWidth&&box.bottom+4<=innerHeight,
                  wrapsWithin:[...range.getClientRects()].every(r=>r.left+1>=box.x&&r.right<=box.right+1&&r.top+1>=box.y&&r.bottom<=box.bottom+1)
                };
              });
              assert.deepEqual(visual.glyph,[16,16]);
              assert.deepEqual(visual.layout,["flex","center","start","anywhere","underline","1px","3px"]);
              assert.equal(visual.border,"0px");
              assert.equal(visual.pad,"0px");
              assert.deepEqual(visual.paddingBlock,["4px","4px"]);
              assert.equal(visual.gap,"8px");
              assert.match(visual.fontFamily,/^"Atkinson Hyperlegible Next", system-ui, sans-serif$/);
              if(spec.fit!==undefined)assert.equal(visual.fit,spec.fit,"exact requested container width");
              if(spec.width!==undefined)assert.equal(visual.width,spec.width,"exact requested viewport width");
              assert.equal(visual.max,visual.fit<=759?"100%":"40%");
              assert.equal(visual.coarse,Boolean(spec.coarse));
              assert.equal(visual.min,visual.coarse?"44px":"32px");
              assert.deepEqual(visual.font,visual.width<=767?[visual.rootPx*.9375,visual.rootPx*1.375,"400"]:[visual.rootPx*.875,visual.rootPx*1.25,"400"]);
              assert.deepEqual(visual.motion,["none","0s"]);
              assert.deepEqual(visual.outline,["solid","2px","2px"]);
              assert.ok(visual.focused&&visual.unclipped&&visual.wrapsWithin,JSON.stringify(visual));
              const raw=(await drawing(host,false)).parity.sampled.find(n=>n.part==="compare-back");
              assert.equal(visual.forced,spec.media?.forcedColors==="active");
              if(!visual.forced) {
                assert.equal(visual.fill,"rgba(0, 0, 0, 0)");
                assert.ok(contrast(raw.color,raw.surface)>=4.5);
                assert.ok(contrast(raw.outline[3],raw.surface)>=3);
                assert.notEqual(visual.shadow,"none");
              } else {
                assert.equal(visual.forcedColorAdjust,"auto");
                assert.equal(visual.shadow,"none");
                const outline=raw.outline[3], alpha=outline[3]/255;
                const painted=outline.slice(0,3).map((value,i)=>Math.round(value*alpha+raw.surface[i]*(1-alpha)));
                visual.forcedOutlinePaint={outline,painted,surface:raw.surface};
                assert.ok(alpha>0&&contrast(painted,raw.surface)>1,"composited system outline visibly distinct from its surface");
              }
              if(spec.testHover){
                assert.ok(!visual.coarse&&!zoom,"native hover fixture has a fine pointer and reachable viewport");
                await back.hover();
                assert.equal(await back.evaluate(el=>el.matches(":hover")),true,"native Back genuinely hovered");
                visual.hoverUnderline=await back.evaluate(el=>getComputedStyle(el).textDecorationThickness);
                assert.equal(visual.hoverUnderline,"2px");
                await run.page.mouse.move(park.x,park.y);
                assert.equal(await back.evaluate(el=>el.matches(":hover")),false,"native Back no longer hovered");
                assert.equal(await back.evaluate(el=>getComputedStyle(el).textDecorationThickness),"1px");
                assert.ok(await focused(back));
              }
              const equalReceipt=(await drawing(host)).parity;
              const equal=equalReceipt.sampled.find(n=>n.part==="compare-back");
              if(!reports.d61ComparatorNegative && !zoom) {
                const heading=part(host,"heading");
                const style=await heading.getAttribute("style");
                await heading.evaluate(el=>{el.style.minInlineSize=(el.getBoundingClientRect().width+7)+"px";});
                try {
                  const changed=(await drawing(host)).parity;
                  assert.throws(()=>assert.deepEqual(changed,equalReceipt), {code:"ERR_ASSERTION"});
                  const width=r=>r.sampled.find(n=>n.part==="heading").box[2];
                  assert.ok(width(changed)>width(equalReceipt));
                  reports.d61ComparatorNegative={before:width(equalReceipt),after:width(changed)};
                } finally {await heading.evaluate((el,old)=>old===null?el.removeAttribute("style"):el.setAttribute("style",old),style);}
              }
              assert.deepEqual([raw.active,raw.outline,raw.transition],[equal.active,equal.outline,equal.transition]);
              const compact = title!==null && visual.width<760;
              const context = part(host,"compare-back-context");
              const fitCaption=await assertCaption(back,title,2);
              assert.equal(await context.isVisible(),compact);
              if(compact) {
                assert.equal(await context.innerText(),title);
                const c=await context.evaluate(el=>{
                  const b=el.previousElementSibling,r=el.getBoundingClientRect(), g=b.firstElementChild.getBoundingClientRect(),
                    p=b.getBoundingClientRect(), styles=getComputedStyle(el), header=el.parentElement,
                    h=header.getBoundingClientRect(), hs=getComputedStyle(header);
                  const range=document.createRange();
                  range.selectNodeContents(el);
                  const lines=[...range.getClientRects()].filter(rect=>rect.width>0&&rect.height>0);
                  const inside=(inner,outer)=>inner.left>=outer.left-1&&inner.right<=outer.right+1&&
                    inner.top>=outer.top-1&&inner.bottom<=outer.bottom+1;
                  const canvas=document.createElement("canvas");
                  canvas.width=canvas.height=1;
                  const paint=canvas.getContext("2d",{willReadFrequently:true});
                  const pixel=()=>[...paint.getImageData(0,0,1,1).data];
                  const colors=[];
                  for(let n=el;n;n=n.parentElement) colors.push(getComputedStyle(n).backgroundColor);
                  for(const color of colors.reverse()){
                    paint.fillStyle=color;
                    paint.fillRect(0,0,1,1);
                  }
                  const fill=pixel();
                  paint.fillStyle=styles.color;
                  paint.fillRect(0,0,1,1);
                  const ink=pixel();
                  return {box:[r.x,r.y,r.width,r.height],offset:r.x-g.right,adjacent:r.top-p.bottom,
                    size:styles.fontSize,line:styles.lineHeight,weight:styles.fontWeight,tracking:styles.letterSpacing,
                    wraps:styles.overflowWrap,overflow:document.documentElement.scrollWidth>innerWidth,
                    header:[h.x,h.y,h.width,h.height],headerMinimum:hs.minBlockSize,headerPadding:hs.paddingInlineStart,
                    containment:inside(r,h)&&r.right<=innerWidth&&r.bottom<=innerHeight&&
                      r.right<=h.right-parseFloat(hs.paddingInlineEnd)+1,
                    lines:lines.map(q=>[q.x,q.y,q.width,q.height]),
                    linesContained:lines.length>0&&lines.every(q=>inside(q,r)&&inside(q,h)),
                    contentUnclipped:el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1&&
                      styles.textOverflow!=="ellipsis"&&styles.overflowX==="visible"&&styles.overflowY==="visible",
                    ink,fill,rate:null};
                });
                assert.deepEqual([c.offset,c.adjacent,c.size,c.line,c.weight,c.tracking,c.wraps,c.overflow],
                  [8,0,"12px","16px","400","0.12px","anywhere",false]);
                assert.equal(c.headerMinimum,"56px");
                assert.ok(c.header[3]>=56&&c.containment&&c.linesContained&&c.contentUnclipped,JSON.stringify(c));
                if (visual.width===320 || zoom) assert.ok(new Set(c.lines.map(line=>line[1])).size>1,"long compact chapter must actually wrap");
                if(!visual.forced) {
                  assert.equal(c.fill[3],255,"composed caption background is opaque");
                  c.rate=contrast(c.ink,c.fill);
                  assert.ok(c.rate>=4.5,"raw compact chapter text contrast against composed background");
                }
                visual.context=c;
              }
              if(zoom) {
                const screen=output.replace(/\.json$/,"")+"-zoom-"+(kind==="head"?"head-":"")+spec.theme+".png";
                execFileSync("scrot",[screen],{timeout:5000});
                zoom.screen=screen;
              }
              return {spec,visible:fitCaption.actual,natural,visual,raw,equal,zoom,fitReceipt,fitCaption};
            } finally {
              if(spec.zoomWindow)execFileSync("xdotool",["key","--clearmodifiers","ctrl+0"],{timeout:5000});
              run.release();
              await run.context.close();
            }
          }
          async function nativeReturn(kind, close) {
            const run=await mount({kind,title:"River Gate",width:1360});
            try {
              const {page,editor}=run;
              const room=page.locator('[data-region="text"]');
              // Pure browser fixture: provide reviewable nonzero scroll by
              // extending the existing Draft region, without editing Draft.
              await editor.evaluate(el=>{el.style.minBlockSize="1300px";});
              await editor.locator(":scope > p").nth(1).click();
              await page.keyboard.press("End");
              for(let i=0;i<4;i++)await page.keyboard.press("Shift+ArrowLeft");
              const inspect=()=>editor.evaluate(el=>{
                const s=getSelection(), paragraphs=[...el.querySelectorAll(":scope > p")];
                const para=n=>paragraphs.findIndex(p=>n&&p.contains(n));
                return {anchor:[para(s.anchorNode),s.anchorOffset],head:[para(s.focusNode),s.focusOffset],
                  html:el.innerHTML,text:el.textContent,editable:document.activeElement===el,
                  scroll:el.closest('[data-region="text"]').scrollTop};
              });
              await room.evaluate(el=>{el.scrollTop=31;});
              const before=await inspect();
              assert.equal(before.editable,true);
              assert.deepEqual([before.anchor[0],before.head[0]],[1,1]);
              assert.equal(before.anchor[1]-before.head[1],4);
              assert.equal(before.scroll,31);
              const saved=await editor.elementHandle();
              assert.ok(saved);
              const launchButton=await run.selection(kind);
              await native(page,launchButton);
              const host=run.compare(), back=part(host,"compare-back");
              await back.waitFor();
              assert.ok(await focused(back),"actual keyboard admission before replies");
              assert.equal(await room.evaluate(el=>el.scrollTop),0);
              await page.waitForFunction(()=>Boolean(document.querySelector('[data-surface="compare"][data-state="loading"]')));
              run.release();
              await host.getByRole("region",{name:"Text B"}).waitFor();
              assert.ok(await focused(back),"settlement cannot change the sole actual Back focus");
              if(close==="Back")await back.click();else await page.keyboard.press("Escape");
              await host.waitFor({state:"detached"});
              const after=await inspect();
              assert.ok(await sameNode(editor,saved));
              assert.deepEqual(after,before);
              assert.ok(run.calls.every(([method])=>method==="GET"));
              return {kind,close,opening:[before.anchor,before.head],returned:[after.anchor,after.head],
                sameEditable:true,htmlUnchanged:after.html===before.html,textUnchanged:after.text===before.text,
                scroll:[before.scroll,after.scroll],editorFocused:after.editable,writes:[]};
            } finally {run.release();await run.context.close();}
          }
          reports.d62NativeReturns=[];
          for(const kind of ["saved","head"])for(const close of ["Back","Escape"])
            reports.d62NativeReturns.push(await nativeReturn(kind,close));

          reports.d62RetryFocus=[];
          for(const kind of ["saved","head"]){
            const run=await mount({kind,title:"River Gate",mode:"failed"});
            try{
              await native(run.page,await run.selection(kind));
              const host=run.compare(), back=part(host,"compare-back");
              await back.waitFor();
              assert.ok(await focused(back));
              run.release();
              const retry=part(host,"try-again");
              await retry.waitFor();
              assert.ok(await focused(back));
              await native(run.page,retry);
              const heading=part(host,"heading");
              assert.ok(await focused(heading),"explicit native retry must still focus the heading");
              await host.getByRole("region",{name:"Text B"}).waitFor();
              assert.ok(await focused(heading),"settlement after retry cannot refocus Back");
              reports.d62RetryFocus.push({kind,admission:"compare-back",retry:"heading",ready:"heading"});
            } finally {run.release();await run.context.close();}
          }

          // Independently evaluate the authored strict range, not the integer
          // resize fixture. Reject a max-width mutation even at the same 759px.
          const css=await readFile("client/src/styles/compare.css","utf-8");
          const match=css.match(/@media\s*\(width\s*<\s*(\d+(?:\.\d+)?)px\)\s*\{\s*\.ax-compare-host__header:has\(>/);
          assert.ok(match,"expected strict viewport range on the compact caption station");
          reports.d63Fractional=[759.5,760].map(width=>width<Number(match[1]));
          assert.deepEqual(reports.d63Fractional,[true,false]);
          await widthProbe(true);

          reports.d61Design=[];
          const long="River Gate along the old passage beyond the courtyard and under the evening stars ".repeat(2).trim();
          for(const [kind,states] of [["saved",["held","failed","singleton","ready"]],["head",["held","failed","ready"]]])
            for(const state of states)for(const title of [long,null])for(const fit of [759,760])for(const width of [767,768])for(const coarse of [false,true]){
              reports.d61Design.push(await designCase({kind,state,title,fit,width,coarse,theme:"light"}));
            }
          reports.d63Compact=[];
          for(const kind of ["saved","head"])for(const theme of Object.keys(themes))for(const coarse of [false,true])for(const title of ["UnbrokenTitle".repeat(16),null]){
            reports.d63Compact.push(await designCase({
              kind,state:"held",title,theme,width:320,coarse,
            }));
          }
          // At some fitted narrow widths the existing Binder overlay intercepts
          // pointer events. Measure the genuine native hover on an unobscured
          // standard-width specimen; do not force hover through the Binder.
          for(const theme of Object.keys(themes)){
            reports.d61Design.push(await designCase({kind:"saved",state:"held",title:long,theme,width:1360,testHover:true}));
          }
          for(const theme of Object.keys(themes))for(const media of [{reducedMotion:"reduce"},{forcedColors:"active"}]){
            reports.d61Design.push(await designCase({kind:"saved",state:"held",title:long,theme,media,zoomWindow:nativeZoom&&media.reducedMotion==="reduce"}));
          }
          reports.d62HeadFocusDesign=[];
          reports.d64WideZoom=[];
          if(nativeZoom) for(const kind of ["saved","head"]){
            const long="The Long Chapter: Ash, Rain & Unfinished Business! ".repeat(8).trim();
            for(const [variant,title] of [["short","River Gate"],["fit",long]]){
              const run=await mount({kind,title,zoomWindow:true});
              const {page}=run;
              const xd=(...argv)=>execFileSync("xdotool",argv,{timeout:5000,encoding:"utf8"}).trim();
              try {
                const {opening,key}=await openingSelection(run);
                await native(page,await run.selection(kind));
                const host=run.compare(),back=part(host,"compare-back");
                const label=`Back to ${title}, paragraph 3`;
                await host.getByRole("button",{name:label,exact:true}).waitFor();
                const nativeBack=await back.elementHandle();
                await page.bringToFront();
                const id=xd("getactivewindow");
                xd("key","--clearmodifiers","ctrl+0");
                xd("windowsize","--sync",id,"1900","960");
                await page.waitForFunction(()=>innerWidth>=1520);
                const before=await page.evaluate(()=>[devicePixelRatio,innerWidth]);
                for(const factor of [1.1,1.25,1.5,1.75,2]){
                  xd("key","--clearmodifiers","ctrl+equal");
                  await page.waitForFunction(({dpr,factor})=>Math.abs(devicePixelRatio/dpr-factor)<.025,{dpr:before[0],factor});
                }
                const during=await page.evaluate(()=>[devicePixelRatio,innerWidth]);
                assert.equal(during[0]/before[0],2);
                assert.ok(during[1]>=760 && Math.abs(during[1]*2-before[1])<=4);
                const raw=await assertCaption(back,title,3);
                assert.ok(raw.fit>759 && raw.budget>0);
                if(variant==="fit"){
                  assert.notEqual(raw.actual,raw.full);
                  assert.ok(raw.fullWidth>raw.budget&&raw.chosenWidth<=raw.budget);
                  assert.ok(raw.lines.length>0&&new Set(raw.lines.map(r=>r.top)).size===1&&raw.lines.every(r=>r.contained));
                } else assert.equal(raw.actual,raw.full);
                // Separate deliberately constrained laboratory no-fit from natural zoom.
                const laboratory=await host.evaluate(el=>{
                  const header=el.firstElementChild, hs=getComputedStyle(header);
                  const button=header.querySelector('[data-part="compare-back"]'), bs=getComputedStyle(button);
                  const max=bs.maxInlineSize, fraction=max.endsWith("%")?parseFloat(max)/100:NaN;
                  const buttonInsets=["paddingInlineStart","paddingInlineEnd","borderInlineStartWidth","borderInlineEndWidth"]
                    .reduce((sum,field)=>sum+parseFloat(bs[field]),0);
                  const fixed=button.firstElementChild.getBoundingClientRect().width+parseFloat(bs.columnGap)+buttonInsets;
                  const targetContent=(fixed+4)/fraction;
                  const outer=header.getBoundingClientRect().width;
                  const retained=parseFloat(hs.paddingInlineStart)+parseFloat(hs.borderInlineStartWidth)+parseFloat(hs.borderInlineEndWidth);
                  const paddingEnd=outer-retained-targetContent;
                  if(!Number.isFinite(paddingEnd)||paddingEnd<=0) throw Error("Cannot set positive laboratory caption capacity");
                  header.style.paddingInlineEnd=paddingEnd+"px";
                  return {outer,retained,fixed,fraction,targetContent,paddingEnd};
                });
                laboratory.feedback=[];
                let nofit;
                try {
                  // Applying the lab constraint can create vertical overflow and
                  // change the room's available inline size. Calibrate against
                  // the actual laid-out text capacity, not the original header.
                  let stable=0;
                  for(let i=0;i<6;i++){
                    await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
                    const receipt=await captionReceipt(back,title,3);
                    const geometry=await host.evaluate(el=>{
                      const h=el.firstElementChild, room=el.closest('[data-region="text"]');
                      return {host:el.getBoundingClientRect().width,header:h.getBoundingClientRect().width,
                        room:room.getBoundingClientRect().width,roomClient:room.clientWidth,
                        roomHeight:room.clientHeight,roomScrollHeight:room.scrollHeight,
                        paddingEnd:parseFloat(getComputedStyle(h).paddingInlineEnd),dpr:devicePixelRatio};
                    });
                    const budget=receipt.budget;
                    laboratory.feedback.push({budget,...geometry});
                    assert.ok(Number.isFinite(budget),JSON.stringify(laboratory));
                    if(Math.abs(budget-4)<0.05){
                      if(++stable===2)break;
                      continue;
                    }
                    stable=0;
                    const next=geometry.paddingEnd+(budget-4)/laboratory.fraction;
                    assert.ok(Number.isFinite(next)&&next>0&&next<geometry.header,JSON.stringify(laboratory));
                    await host.evaluate((el,padding)=>{el.firstElementChild.style.paddingInlineEnd=padding+"px";},next);
                  }
                  assert.equal(stable,2,JSON.stringify(laboratory));
                  nofit=await assertCaption(back,title,3);
                  assert.equal(nofit.actual,nofit.full);
                  assert.ok(nofit.budget>0&&Math.abs(nofit.budget-4)<0.05&&
                    nofit.fullWidth>nofit.budget&&Number.isFinite(nofit.minimumCandidateWidth)&&
                    nofit.minimumCandidateWidth>nofit.budget,JSON.stringify({laboratory,nofit}));
                  assert.ok(new Set(nofit.lines.map(line=>line.top)).size>1,"full no-fit caption actually wraps");
                } finally {
                  const inlineEnd=await host.evaluate(el=>{
                    const style=el.firstElementChild.style;
                    style.removeProperty("padding-inline-end");
                    return style.getPropertyValue("padding-inline-end");
                  });
                  assert.equal(inlineEnd,"");
                }
                const wideScreen=output.replace(/\.json$/,`-zoom-d64-${kind}-${variant}.png`);
                await assertCaption(back,title,3);
                execFileSync("scrot",[wideScreen],{timeout:5000});
                xd("windowsize","--sync",id,"1400","960");
                await page.waitForFunction(()=>innerWidth<760);
                const compact=await assertCaption(back,title,3);
                assert.equal(compact.actual,"Back");
                assert.ok(await sameNode(back,nativeBack)&&await focused(back));
                assert.equal(await host.getByRole("button",{name:label,exact:true}).count(),1);
                await page.keyboard.press("Escape");
                await host.waitFor({state:"detached"});
                assert.ok(await focused(run.editor)&&run.calls.every(([method])=>method==="GET"));
                const restored=await key();
                assert.deepEqual(restored,opening);
                reports.d64WideZoom.push({kind,variant,before,during,raw,laboratory,nofit,compact,wideScreen,opening,restored});
              }finally{
                xd("key","--clearmodifiers","ctrl+0");
                run.release();await run.context.close();
              }
            }
          }

          for(const theme of Object.keys(themes))for(const media of [{reducedMotion:"reduce"},{forcedColors:"active"}]){
            reports.d62HeadFocusDesign.push(await designCase({kind:"head",state:"held",title:long,theme,media,zoomWindow:nativeZoom&&media.reducedMotion==="reduce"}));
          }
        }
      } else {
      for(const kind of ["saved","head"])for(const theme of Object.keys(themes))for(const width of [320,767,768,1360]) {
        await measure({kind,theme,width,coarse:width===320});
      }
      for(const kind of ["saved","head"])for(const fit of [759,760])await measure({kind,theme:"light",width:1360,fit});
      const canonicalParity=[];
      for(const kind of ["saved","head"]) {
        for(const theme of ["light","dark","sepia"]) {
          canonicalParity.push(
            {kind,theme,width:320,coarse:true},
            {kind,theme,width:767,coarse:false},
            {kind,theme,width:768,coarse:false},
            {kind,theme,width:1360,coarse:false});
        }
      }
      canonicalParity.push(
        {kind:"saved",theme:"light",width:1360,fit:759},
        {kind:"saved",theme:"light",width:1360,fit:760},
        {kind:"head",theme:"light",width:1360,fit:759},
        {kind:"head",theme:"light",width:1360,fit:760});
      assert.equal(canonicalParity.length,28);
      assert.deepEqual(reports.parity.map(row=>row.spec),canonicalParity);
      if(!baseline) {
        await preferences({reducedMotion:"reduce"});
        await preferences({forcedColors:"active"});
        await disarmLive();
        await negatives();
        await themeChange();
      }
      }
    } finally { await browser.close(); }
  });
  await writeFile(output,JSON.stringify(reports,null,2)+"\n");
  console.log(`D58 ${baseline?"D57 baseline":"candidate"}: ${reports.parity.length} layout/focus rows, ${reports.motion.length} motion rows, ${reports.quiet.length} quiet cases, ${reports.negative.length} negative cases`);
} catch(error) {
  await writeFile(output,JSON.stringify({...reports,error:error?.stack&&String(error.stack)},null,2)+"\n");
  throw error;
}
