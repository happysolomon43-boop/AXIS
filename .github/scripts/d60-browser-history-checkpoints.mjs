import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {dirname,join} from "node:path";
import {readFile,writeFile} from "node:fs/promises";
import {request,withPreview} from "./preview-smoke.mjs";

const {chromium}=await import(process.env.AXIS_BROWSER_MODULE);
const baseline=process.env.AXIS_D60_BASELINE==="1", local=process.env.AXIS_D60_CONTROLLED_ONLY==="1";
assert.ok(local ? !process.env.GITHUB_ACTIONS : process.env.DISPLAY, "X11 is required for acceptance");
const evidence={baseline,local,cases:[]}, results=process.env.AXIS_D60_OUTPUT;
const day='[data-part="checkpoint-day"]', row='[data-part="version"]', open='[data-part="version-open"]';
const dates=["2026-10-22T00:30:00.000Z","2026-10-22T00:10:00.000Z","2026-10-21T23:30:00.000Z","2026-10-21T00:15:00.000Z","bad","2026-10-20T20:00:00.000Z"];
const sources=["checkpoint","draft_edit","checkpoint","checkpoint","checkpoint","send"];
const ids=[..."acbdef"].map(x=>"ver_00000000000"+x);
const exact=["Checkpoints — 21 Oct 2026 (2)","Checkpoints — 20 Oct 2026 (1)"];
const drawer=".ax-drawer__body";
const closeEnough=(lhs,rhs)=>lhs.every((x,i)=>Math.abs(x-rhs[i])<=2);
const luminance=rgb=>rgb.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((l,x,i)=>l+x*[.2126,.7152,.0722][i],0);
const composite=(front,back)=>back.slice(0,3).map((x,i)=>Math.round(front[3]*front[i]+(1-front[3])*x));
const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
const targetRow=(page,i)=>page.locator(row+'[data-version-id="'+ids[i]+'"]').locator(open);
const keyboardFocus=async target=>{
  const page=target.page();
  await target.scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await target.focus();
  await page.waitForFunction(()=>document.activeElement?.matches(":focus-visible"));
};

try { await withPreview(async()=>{
  const fixturePath=process.env.AXIS_D60_FIXTURE;
  let fixture;
  if(baseline){
    const series=await request(1,"POST","/series",201,{title:"D60 disposable History parity"});
    const chapter=await request(2,"POST","/books/"+series.books[0].id+"/chapters",201,{content:"Room text."});
    fixture={seriesId:series.series.id,chapter:chapter.chapter};
    await writeFile(fixturePath,JSON.stringify(fixture));
  } else fixture=JSON.parse(await readFile(fixturePath,"utf8"));
  const browser=await chromium.launch({headless:local,args:[...(local?[]:["--window-size=1360,940","--ozone-platform=x11"]),"--lang=en-US"],
    ...(process.env.AXIS_BROWSER_EXECUTABLE?{executablePath:process.env.AXIS_BROWSER_EXECUTABLE}:{})});
  evidence.engine=browser.version();
  const {chapter}=fixture;
  const versions=ids.map((id,i)=>({id,chapter_id:chapter.id,version_no:6-i,source:sources[i],
    text_hash:"0".repeat(64),hints_hash:"0".repeat(64),parent_version:ids[i+1]??null,l_seq:6-i,at:dates[i],word_count:2,
    can_name_snapshot:false,snapshot_lifecycle:null,
    snapshot:i===0?{chapter_id:chapter.id,version_id:id,kind:"snapshot",name:"Before restore",l_seq:6,pack_pins:{},created_at:dates[0]}:null}));
  async function ready({theme="light",rich=false,width=1360,forced=false,reduced=false,coarse=false,root=16,dpr=1,numeric=false}={}){
    const ctx=await browser.newContext({viewport:width===null?null:{width,height:900},timezoneId:"America/New_York",
      ...(width===null?{}:{deviceScaleFactor:dpr}),hasTouch:coarse,isMobile:coarse,forcedColors:forced?"active":"none",reducedMotion:reduced?"reduce":"no-preference"});
    await ctx.addInitScript(({id,theme})=>{
      localStorage.setItem("axis.lastSeriesId",id);
      localStorage.setItem("axis.device-appearance.v1",JSON.stringify({theme,pageSize:16}));
    },{id:fixture.seriesId,theme});
    const page=await ctx.newPage(),trace=[];
    const extras=rich?Array.from({length:24},(_,i)=>({...versions[3],id:"ver_0000000000"+(10+i).toString(36),
      at:new Date(Date.UTC(2026,8,30-i,12)).toISOString(),parent_version:null,snapshot:null})): [];
    if(numeric) extras.push(...Array.from({length:10},(_,i)=>({...versions[3],
      id:"ver_0000000000"+(60+i).toString(36)})));
    const scoped=rich?versions.map((item,i)=>i===2?{...item,can_name_snapshot:true}:item):versions;
    const routePath="/api/chapters/"+chapter.id;
    await page.route("**"+routePath+"/history",route=>route.fulfill({json:{chapter,active_version_id:ids[5],
      versions:[...scoped,scoped[2],...extras]}}));
    await page.route("**"+routePath+"/versions/*",route=>{
      const id=new URL(route.request().url()).pathname.split("/").at(-1);
      const value=scoped.find(v=>v.id===id); assert.ok(value);
      const {at,word_count,can_name_snapshot,snapshot_lifecycle,snapshot,...version}=value;
      return route.fulfill({json:{chapter,version,blocks:[{ordinal:1,kind:"paragraph",text:"Only "+id.at(-1).toUpperCase()}]}});
    });
    page.on("request",req=>{const path=new URL(req.url()).pathname;if(path.startsWith("/api/"))trace.push([req.method(),path]);});
    await page.goto("http://localhost:4173/");
    await page.locator('[data-part="chapter-open"]').first().click();
    await page.locator('[data-part="history-door"]').click();
    await page.locator('[data-surface="history"][data-state="ready"]').waitFor();
    if(root!==16)await page.evaluate(root=>document.documentElement.style.fontSize=root+"px",root);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
    await page.waitForLoadState("networkidle");
    return {ctx,page,trace,routePath};
  }
  async function oldDrawing(page){
    return page.locator(row+":visible").evaluateAll(rows=>rows.map(r=>{
      const measure=n=>{const s=getComputedStyle(n),b=n.getBoundingClientRect();return [n.dataset.part,n.textContent,
        b.width,b.height,s.fontSize,s.lineHeight,s.fontWeight,s.color,s.backgroundColor,s.borderColor,
        s.paddingInlineStart,s.paddingInlineEnd,s.paddingBlockStart,s.paddingBlockEnd,s.outlineOffset];};
      return [r.dataset.versionId,...Array.from(r.querySelectorAll("[data-part]"),measure)];
    }));
  }
  try {
    const {ctx,page,trace,routePath}=await ready();
    if(baseline) assert.equal(await page.locator(day).count(),0);
    else {
      const days=page.locator(day), button=days.first();
      assert.deepEqual(await days.allTextContents(),exact);
      const handle=await button.elementHandle(),cut=trace.length;
      const state=()=>button.evaluate(el=>({expanded:el.getAttribute("aria-expanded"),controls:el.getAttribute("aria-controls"),
        glyph:el.querySelector("svg path")?.getAttribute("d"),
        visible:el.getAttribute("aria-controls").split(" ").map(id=>{const li=document.getElementById(id),b=li.getBoundingClientRect();
          return [li.dataset.versionId,li.hidden,b.width>0,b.height>0];})}));
      const folded=await state();
      assert.deepEqual((await oldDrawing(page)).map(x=>x[0]),[ids[1],ids[4],ids[5]]);
      assert.deepEqual(folded.visible,[[ids[0],true,false,false],[ids[2],true,false,false]]);
      await keyboardFocus(button);
      await page.keyboard.press("Tab");
      assert.ok(await targetRow(page,1).evaluate(el=>el===document.activeElement),"folded A is not a tab stop");
      await keyboardFocus(button);
      await page.keyboard.press("Enter");
      const shown=await state();
      assert.equal(shown.expanded,"true");
      assert.equal(shown.controls,folded.controls);
      assert.notEqual(shown.glyph,folded.glyph);
      assert.deepEqual(shown.visible,[[ids[0],false,true,true],[ids[2],false,true,true]]);
      const firstMember=targetRow(page,0), memberBox=await firstMember.boundingBox();
      const point=[memberBox.x+memberBox.width/2,memberBox.y+memberBox.height/2];
      const hit=(part,[x,y])=>part.contains(document.elementFromPoint(x,y));
      assert.equal(await firstMember.evaluate(hit,point),true);
      assert.ok(await button.evaluate((el,old)=>el===old&&el===document.activeElement,handle));
      await page.keyboard.press("Space");
      assert.deepEqual(await state(),folded);
      assert.equal(await firstMember.evaluate(hit,point),false,"folded A is not pointer-hit at its former position");
      assert.ok(await button.evaluate((el,old)=>el===old&&el===document.activeElement,handle));
      await page.keyboard.press("Space");
      await days.nth(1).click();
      assert.deepEqual(trace.slice(cut),[],"disclosure transport");
      evidence.disclosure={folded,shown};
    }
    await page.mouse.move(0,0);
    const drawing=await oldDrawing(page);
    const visibleIds=drawing.map(x=>x[0]);
    // Both builds must show the same first-accepted original rows, including G’s duplicate input.
    assert.deepEqual(visibleIds,ids);
    const oldActions=[];
    for(const i of [0,1]){
      const original=targetRow(page,i);
      const cut=trace.length;
      await keyboardFocus(original);
      await page.keyboard.press("Enter");
      await page.getByText("Only "+ids[i].at(-1).toUpperCase(),{exact:true}).waitFor();
      assert.ok(await original.evaluate(el=>el===document.activeElement));
      const actions=await original.locator("..").locator('[data-part="version-actions"] button').evaluateAll(nodes=>nodes.map(n=>[n.dataset.part,n.textContent,n.getAttribute("aria-disabled")]));
      assert.deepEqual(trace.slice(cut),[["GET",routePath+"/versions/"+ids[i]]]);
      await page.keyboard.press("Space");
      assert.equal(await original.getAttribute("aria-expanded"),"false");
      oldActions.push({actions,trace:trace.slice(cut)});
    }
    evidence.parity={drawing,oldActions};
    await ctx.close();
    if(baseline)return;
    assert.deepEqual(evidence.parity,JSON.parse(await readFile(process.env.AXIS_D60_PARITY,"utf8")).parity,
      "D59 original drawing and native actions");
    async function measure(page,toggle,{forced=false,reduced=false,coarse=false,root=16,guard=false,clip=true,emulated=false,nativeCapture=false}={}){
      const m=await toggle.evaluate(btn=>{
        const rgb=value=>{
          const context=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
          context.clearRect(0,0,1,1);context.fillStyle=value;context.fillRect(0,0,1,1);
          return Array.from(context.getImageData(0,0,1,1).data).map((n,i)=>i===3?n/255:n);
        };
        const system=document.createElement("span");btn.append(system);
        const sys=Object.fromEntries(["ButtonFace","ButtonText","Highlight","GrayText"].map(key=>{
          system.style.color=key;return [key,rgb(getComputedStyle(system).color)];
        }));system.remove();
        const label=btn.lastElementChild,icon=btn.querySelector("svg"),glyph=icon.parentElement.closest('[aria-hidden="true"]:not(svg)'),
          svg=Array.from(btn.querySelectorAll("svg")).find(n=>n.getBoundingClientRect().width>0),path=svg.querySelector("path");
        const r=btn.getBoundingClientRect(),body=btn.closest(".ax-drawer__body"),d=body.getBoundingClientRect();
        const css=getComputedStyle(btn),lc=getComputedStyle(label),gc=getComputedStyle(glyph),pc=getComputedStyle(path);
        const text=document.createRange();text.selectNodeContents(label);
        const list=btn.closest('[data-part="version-list"]'),listStyle=getComputedStyle(list),listRect=list.getBoundingClientRect();
        return {
          listTopRule:{y:listRect.top,width:parseFloat(listStyle.borderTopWidth),color:rgb(listStyle.borderTopColor)},
          clip:[r.left-Math.max(0,d.left),Math.min(innerWidth,d.left+body.clientWidth)-r.right,
            r.top-Math.max(0,d.top),Math.min(innerHeight,d.top+body.clientHeight)-r.bottom],
          bounds:[r.x,r.y,r.width,r.height],drawer:[d.x,d.y,d.width,d.height],scroll:[body.scrollTop,body.scrollHeight-body.clientHeight],
          viewport:[innerWidth,innerHeight,devicePixelRatio],padding:[css.paddingBlockStart,css.paddingInlineStart],grid:css.gridTemplateColumns,
          numeric:lc.fontVariantNumeric,
          labelFits:[...text.getClientRects()].every(t=>t.left>=r.left&&t.right<=r.right&&t.top>=r.top&&t.bottom<=r.bottom)
            && label.scrollWidth<=label.clientWidth&&document.documentElement.scrollWidth<=innerWidth,
          hit:btn.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          typography:[css.fontSize,css.lineHeight,css.fontWeight],gap:css.columnGap,radius:css.borderTopLeftRadius,
          gapColor:rgb(css.getPropertyValue("--ax-focus-gap").trim()),surface:rgb(getComputedStyle(btn.closest('[data-region="drawer"]')).backgroundColor),
          focus:[css.outlineStyle,css.outlineWidth,css.outlineOffset,css.opacity],focusColor:rgb(css.outlineColor),shadow:css.boxShadow,
          focused:document.activeElement===btn&&btn.matches(":focus-visible"),direction:pc.d,
          svg:[svg.getBoundingClientRect().width,svg.getBoundingClientRect().height,pc.strokeWidth,svg.getAttribute("focusable"),svg.getAttribute("aria-hidden")],
          ink:rgb(lc.color),glyphInk:rgb(pc.stroke),tint:rgb(css.backgroundColor),dim:[lc.opacity,gc.opacity],
          duration:css.transitionDuration,timing:css.transitionTimingFunction,property:css.transitionProperty,
          forced:css.forcedColorAdjust,system:sys,coarse:matchMedia("(pointer: coarse)").matches,expanded:btn.getAttribute("aria-expanded")
        };
      });
      assert.equal(m.coarse,coarse);
      assert.ok(m.bounds[2]>=(coarse?44:32)&&m.bounds[3]>=(coarse?44:32));
      assert.deepEqual(m.typography,[root===32?"28px":"14px",root===32?"40px":"20px","600"]);
      assert.deepEqual(m.padding,["4px","12px"]);
      assert.equal(m.gap,"8px");assert.equal(m.radius,"5px");assert.match(m.grid,/^12px /);
      assert.deepEqual(m.svg,[12,12,"1.5px","false","true"]);
      assert.match(m.numeric,/^(lining-nums tabular-nums|tabular-nums lining-nums)$/);
      assert.ok(m.labelFits);
      if(clip){
        assert.ok(m.focused&&m.hit, JSON.stringify(m));
        assert.deepEqual(m.focus,["solid","2px","2px","1"]);
        assert.ok(m.clip.every(edge=>edge>=3.99),JSON.stringify(m.clip));
      }
      if(forced){
        assert.equal(m.duration,"0s");
        assert.equal(m.forced,"auto");
        assert.deepEqual(m.tint,m.system.ButtonFace);
        assert.deepEqual(m.ink,guard?m.system.GrayText:m.system.ButtonText);
        assert.deepEqual(m.glyphInk,m.ink);
        assert.deepEqual(m.dim,["1","1"]);
        if(clip)assert.deepEqual(m.focusColor,m.system.Highlight);
      }else{
        assert.deepEqual(m.dim,guard?["0.4","0.4"]:["1","1"]);
        assert.ok(m.surface[3]===1);
        if(clip){
          assert.match(m.shadow,/0px 0px 0px 2px/);
          assert.ok(contrast(m.focusColor,m.gapColor)>=3&&contrast(m.focusColor,m.surface)>=3);
        }
        const surfaceTinted=composite(m.tint,m.surface);
        if(!guard)assert.ok(contrast(m.ink,surfaceTinted)>=4.5&&contrast(m.glyphInk,surfaceTinted)>=3);
        m.contrast={text:contrast(m.ink,surfaceTinted),glyph:contrast(m.glyphInk,surfaceTinted),
          ringGap:contrast(m.focusColor,m.gapColor),ringOuter:contrast(m.focusColor,m.surface)};
        if(reduced)assert.equal(m.duration,"0s");
      }
      if(clip){
        // Calibrate CSS coordinates against separately painted fiducials, not the
        // Playwright "css" option (the native browser zoom changes its mapping).
        const marks=await page.evaluate(native=>{
          const corner=[[255,0,237],[17,238,37],[32,63,255],[223,41,194]];
          const inset=[[242,17,143],[29,223,61],[11,110,251],[193,37,217]];
          const place=(rgb,i,inside)=>{
            const node=document.createElement("div");
            node.dataset.d60Calibration="";
            node.style.cssText="position:fixed;width:5px;height:5px;z-index:2147483647;pointer-events:none;forced-color-adjust:none";
            // Keep authoritative native labels inside the painted content,
            // far from both the window chrome and the ring's four probe bands.
            node.style[i%2?"right":"left"]=inside?"24%":"2px";
            node.style[i>=2?"bottom":"top"]=inside?"21%":"2px";
            node.style.backgroundColor="rgb("+rgb.join(",")+")";
            document.body.append(node);
            const b=node.getBoundingClientRect();
            return {rgb,css:[b.x+b.width/2,b.y+b.height/2],rect:[b.x,b.y,b.width,b.height]};
          };
          const legacy=corner.map((rgb,i)=>place(rgb,i,false));
          return {legacy,primary:native?inset.map((rgb,i)=>place(rgb,i,true)):legacy};
        },nativeCapture);
        const native=evidence.native;
        let shot,pageShot,frame;
        try{
          if(nativeCapture){
            const seq=(native.captures??=[]).length+1,dir=dirname(results);
            frame={x11:"d60-native-"+seq+"-x11.png",page:"d60-native-"+seq+"-page.png",marks,bounds:m.bounds,viewport:m.viewport};
            native.captures.push(frame);
            await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
            frame.window=execFileSync("xdotool",["getactivewindow","getwindowgeometry","--shell"],{encoding:"utf8",timeout:5000});
            // Actual X11 root-window pixels; no Playwright/native screenshot
            // scale or clip participates in the authoritative zoom check.
            execFileSync("scrot",["--overwrite",join(dir,frame.x11)],{timeout:5000});
            shot=await readFile(join(dir,frame.x11));
            // Recreate the former capture path only as diagnostic provenance.
            try{
              pageShot=await page.screenshot({scale:"device",animations:"allow",timeout:10000});
              await writeFile(join(dir,frame.page),pageShot);
            }catch(error){frame.pageError=String(error);}
          }else shot=await page.screenshot({scale:"device",animations:"allow"});
        }finally{await page.evaluate(()=>document.querySelectorAll("[data-d60-calibration]").forEach(n=>n.remove()));}
        const inspect=async(image,markers,diagnostics=false,testMode="")=>page.evaluate(async({base64,markers,bounds,diagnostics,testMode})=>{
          const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(base64),x=>x.charCodeAt(0))],{type:"image/png"}));
          const offsetTest=testMode==="offset"||testMode==="duplicate";
          const width=bitmap.width+(offsetTest?34:testMode==="crop"?-15:0),height=bitmap.height+(offsetTest?26:0);
          const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
          const context=canvas.getContext("2d",{willReadFrequently:true});context.drawImage(bitmap,offsetTest?17:0,offsetTest?13:0);
          if(testMode==="duplicate"){
            context.fillStyle="rgb("+markers[0].rgb.join(",")+")";
            context.fillRect(2,2,3,3);
          }
          const data=context.getImageData(0,0,width,height).data;
          const tally=markers.map(()=>({minX:width,maxX:-1,minY:height,maxY:-1,n:0,points:[]}));
          const keys=new Map(markers.map(({rgb:[r,g,b]},i)=>[(r<<16)|(g<<8)|b,i]));
          for(let p=0;p<width*height;p++){
            const a=p*4,t=tally[keys.get((data[a]<<16)|(data[a+1]<<8)|data[a+2])];
            if(!t)continue;
            const x=p%width,y=Math.floor(p/width);
            t.minX=Math.min(t.minX,x);t.maxX=Math.max(t.maxX,x);
            t.minY=Math.min(t.minY,y);t.maxY=Math.max(t.maxY,y);t.n++;t.points.push(p);
          }
          const viewport=[visualViewport.width,visualViewport.height,visualViewport.scale,visualViewport.offsetLeft,visualViewport.offsetTop];
          const observed=tally.map(({minX,maxX,minY,maxY,n,points})=>{
            const remaining=new Set(points);
            let components=0;
            while(remaining.size){
              components++;
              const pixel=remaining.values().next().value, stack=[pixel];
              remaining.delete(pixel);
              while(stack.length){
                const p=stack.pop(),x=p%width;
                for(const q of [p-width,p+width,...(x?[p-1]:[]),...(x<width-1?[p+1]:[])]){
                  if(remaining.delete(q))stack.push(q);
                }
              }
            }
            return {bounds:n?[minX,minY,maxX,maxY]:null,n,components,
              center:n?[(minX+maxX+1)/2,(minY+maxY+1)/2]:null,
              solid:n>=9&&components===1&&n===(maxX-minX+1)*(maxY-minY+1)};
          });
          const calibration={bitmap:[width,height],viewport,dpr:devicePixelRatio,observed,
            markers:markers.map(({rect,css,rgb})=>({rect,css,rgb}))};
          if(diagnostics)return calibration;
          if(!observed.every(o=>o.solid))return {...calibration,error:"Missing/ambiguous calibration marker"};
          const seen=observed.map(o=>o.center);
          const [first,second,third,fourth]=markers.map(m=>m.css);
          const sx=(seen[1][0]-seen[0][0])/(second[0]-first[0]);
          const sy=(seen[2][1]-seen[0][1])/(third[1]-first[1]);
          const ox=seen[0][0]-sx*first[0],oy=seen[0][1]-sy*first[1];
          const expected=devicePixelRatio*viewport[2];
          if(Math.abs(sx-expected)>.02||Math.abs(sy-expected)>.02||
            Math.abs(seen[3][0]-(ox+sx*fourth[0]))>1||Math.abs(seen[3][1]-(oy+sy*fourth[1]))>1)
            return {...calibration,seen,mapping:[sx,sy,ox,oy],error:"Unexpected CSS-to-bitmap mapping"};
          const [x,y,w,h]=bounds;
          const sample=(cx,cy)=>{
            const px=Math.floor(ox+cx*sx),py=Math.floor(oy+cy*sy);
            if(px<0||py<0||px>=width||py>=height)throw Error("Focus paint probe outside bitmap");
            const i=(py*width+px)*4;
            return {css:[cx,cy],pixel:[px,py],rgb:Array.from(data.slice(i,i+3))};
          };
          const probes=[(d,t)=>sample(x-d,y+h*t),(d,t)=>sample(x+w+d,y+h*t),
            (d,t)=>sample(x+w*t,y-d),(d,t)=>sample(x+w*t,y+h+d)];
          return {...calibration,mapping:[sx,sy,ox,oy],markers:seen,
            sides:probes.map(probe=>[.25,.5,.75].map(t=>[1,2.55,3.45,5,.45,1.55].map(d=>probe(d,t))))};
        },{base64:image.toString("base64"),markers,bounds:m.bounds,diagnostics,testMode});
        if(frame){
          frame.x11Corners=await inspect(shot,marks.legacy,true);
          if(pageShot){
            frame.pageCorners=await inspect(pageShot,marks.legacy,true);
            frame.pageInset=await inspect(pageShot,marks.primary,true);
          }
          frame.x11Inset=await inspect(shot,marks.primary,true);
        }
        m.paint=await inspect(shot,marks.primary,false,emulated?"offset":"");
        if(emulated){
          assert.ok(m.paint.mapping&&Math.abs(m.paint.mapping[2]-17)<1&&Math.abs(m.paint.mapping[3]-13)<1,
            "recover the known synthetic bitmap origin rather than assuming (0,0)");
          const cropped=await inspect(shot,marks.primary,false,"crop");
          const duplicate=await inspect(shot,marks.primary,false,"duplicate");
          assert.equal(cropped.error,"Missing/ambiguous calibration marker");
          assert.equal(cropped.observed[1].n,0);
          assert.equal(duplicate.error,"Missing/ambiguous calibration marker");
          assert.equal(duplicate.observed[0].components,2);
          m.paint.negativeControls={cropped,duplicate};
        }
        if(frame)frame.authoritative=m.paint;
        if(m.paint.error)evidence.failedPaint=m;
        assert.ok(!m.paint.error,JSON.stringify(m.paint));
        m.renderedRing=composite(m.focusColor,m.surface);
        const expectedGap=(forced?m.surface:m.gapColor).slice(0,3);
        // In forced colours Blink can partially cover individual system
        // Highlight pixels. Require the actual pixel to match the expected ink
        // mixed only with the measured adjacent surface, and independently
        // require rendered contrast against both adjacent pixels. The
        // separately labelled local synthetic transform uses the same model;
        // ordinary and true native non-forced contexts require exact ink.
        m.paint.accepted=m.paint.sides.map((side,edge)=>side.flatMap(([primary,near,far,outside,innerGap,outerGap],segment)=>{
          const gap=forced&&edge>=2?[primary,innerGap,outerGap].find(p=>closeEnough(p.rgb,expectedGap))??primary:primary;
          // Sample both interior positions in the positive horizontal gap:
          // at 1× one raster row can be occupied by an inherited border or
          // neighboring paint while the other remains the genuine gap.
          const gapIsSurface=closeEnough(gap.rgb,expectedGap);
          if(edge<2&&(!gapIsSurface||!closeEnough(outside.rgb,m.surface.slice(0,3))))return [];
          if(forced&&edge>=2&&!gapIsSurface)return [];
          return [near,far].flatMap(({rgb},sample)=>{
            const ratios=[contrast(rgb,gap.rgb),contrast(rgb,outside.rgb)];
            const adjacentSurfacePass=ratios.every(r=>r>=3);
            if(!forced&&!emulated)return closeEnough(rgb,m.renderedRing)&&adjacentSurfacePass?[{segment,sample,ratios}]:[];
            const delta=m.renderedRing.map((v,i)=>v-outside.rgb[i]);
            const norm=delta.reduce((sum,v)=>sum+v*v,0);
            const coverage=norm?Math.max(0,Math.min(1,delta.reduce((sum,v,i)=>sum+v*(rgb[i]-outside.rgb[i]),0)/norm)):0;
            const painted=outside.rgb.map((v,i)=>Math.round(v+coverage*delta[i]));
            return closeEnough(rgb,painted)&&adjacentSurfacePass?[{segment,sample,ratios,coverage,gapIsSurface}]:[];
          });
        }));
        const ok=m.paint.accepted.every(side=>side.length>0);
        if(!ok)evidence.failedPaint=m;
        assert.ok(ok,"rendered focus band and adjacent contrast on all four sides: "+JSON.stringify(m));
      }
      return m;
    }
    async function extrema(page,config,dst){
      const first=page.locator(day).first(),last=page.locator(day).last(),list=page.locator(drawer);
      await page.mouse.move(0,0);
      await keyboardFocus(first);
      await list.evaluate(el=>el.scrollTop=0);
      dst.top=await measure(page,first,config);
      assert.equal(dst.top.scroll[0],0);
      assert.ok(dst.top.scroll[1]>0);
      await page.keyboard.press("Enter");
      await page.locator('[data-part="snapshot-name-action"][data-target-version="'+ids[2]+'"]').click();
      await page.locator('[data-part="snapshot-name-form"]').waitFor();
      await keyboardFocus(first);
      await list.evaluate((el,selector)=>{
        // The inherited name form precedes the list; keep the guarded control in view
        // at enlarged text or native zoom even if the form fills the top scrollport.
        const button=el.querySelector(selector), rect=button.getBoundingClientRect(), body=el.getBoundingClientRect();
        if(rect.bottom+el.scrollTop+4<=body.top+el.clientHeight)el.scrollTop=0;
      },day);
      assert.equal(await first.getAttribute("aria-disabled"),"true");
      dst.guard=await measure(page,first,{...config,guard:true});
      assert.equal(dst.guard.tint[3],config.forced?1:0);
      await page.keyboard.press("Enter");await page.keyboard.press("Space");
      assert.equal(await first.getAttribute("aria-expanded"),"true");
      await keyboardFocus(last);
      await page.keyboard.press("Enter");
      assert.equal(await last.getAttribute("aria-disabled"),"true");
      await list.evaluate(el=>el.scrollTop=el.scrollHeight);
      dst.guardBottom=await measure(page,last,{...config,guard:true});
      assert.ok(Math.abs(dst.guardBottom.scroll[0]-dst.guardBottom.scroll[1])<=1);
      await page.locator('[data-part="snapshot-name-cancel"]').click();
      await keyboardFocus(last);
      await page.keyboard.press("Space");
      assert.equal(await last.getAttribute("aria-expanded"),"false");
      assert.equal(await first.getAttribute("aria-expanded"),"true","no replay after release");
      await keyboardFocus(last);
      await list.evaluate(el=>el.scrollTop=el.scrollHeight);
      dst.bottom=await measure(page,last,config);
      assert.ok(Math.abs(dst.bottom.scroll[0]-dst.bottom.scroll[1])<=1);
    }
    for(const theme of ["light","dark","sepia"])for(const width of [320,1261,1262,1360]){
      // A discrete cross product for pointer/color/motion/text stressors without replacing native zoom.
      for(const variant of [{},{coarse:true},{forced:true},{reduced:true},{root:32}]){
        const config={theme,width,...variant},point={config};
        evidence.current=config;
        const {ctx,page,trace}=await ready({...config,rich:true});
        const start=trace.length;
        await extrema(page,config,point);
        point.reserve=await page.locator('[data-region="text"]').evaluate(el=>{
          const s=getComputedStyle(el);return [s.marginInlineEnd,s.marginBlockEnd];
        });
        assert.deepEqual(point.reserve,width>=1262?["380px","0px"]:["0px","450px"]);
        const last=page.locator(day).last();
        if(!variant.coarse){
          // Pointer drawing is explicitly sampled after pointer modality removes focus-visible.
          await page.locator('[data-part="snapshot-all"]').evaluate(el=>el.blur());
          await last.evaluate(el=>el.blur());
          await last.hover();
          await page.waitForTimeout(155);
          point.hover=await measure(page,last,{...config,clip:false});
          const hint=await last.evaluate(el=>[getComputedStyle(el).outlineColor,getComputedStyle(el).outlineWidth,getComputedStyle(el).outlineOffset]);
          if(variant.forced){
            assert.deepEqual(hint.slice(1),["1px","-1px"]);
            assert.deepEqual(point.hover.focusColor,point.hover.system.Highlight);
          }
          else {
            assert.ok(Math.abs(point.hover.tint[3]-.06)<.005);
            if(!variant.reduced)assert.deepEqual([point.hover.duration,point.hover.timing,point.hover.property],
              ["0.12s","cubic-bezier(0.4, 0, 0.2, 1)","background-color"]);
          }
          await page.mouse.down();
          await page.waitForTimeout(155);
          point.pressed=await measure(page,last,{...config,clip:false});
          if(!variant.forced){
            assert.ok(Math.abs(point.pressed.tint[3]-.14)<.005);
            assert.equal(point.pressed.duration,variant.reduced?"0s":"0.08s");
          }
          await page.mouse.move(0,0);await page.mouse.up();
        }
        assert.deepEqual(trace.slice(start),[]);
        evidence.cases.push(point);
        await ctx.close();
      }
    }
    delete evidence.current;
    {
      const {ctx,page}=await ready({rich:true});
      const control=page.locator(day).first();
      const closed=await control.locator("svg:visible path").getAttribute("d");
      await page.evaluate(()=>document.documentElement.dir="rtl");
      const rtl=await control.locator("svg:visible path").getAttribute("d");
      assert.notEqual(closed,rtl);
      await control.click();
      const open=await control.locator("svg:visible path").getAttribute("d");
      assert.notEqual(rtl,open);assert.notEqual(closed,open);
      evidence.direction={closed,rtl,open};
      await ctx.close();
    }
    {
      const {ctx,page}=await ready({width:320,numeric:true});
      evidence.numericCounts=[];
      for(const dir of ["ltr","rtl"]){
        await page.evaluate(value=>document.documentElement.dir=value,dir);
        for(const name of [exact[0],"Checkpoints — 20 Oct 2026 (11)"]){
          const control=page.getByRole("button",{name,exact:true});
          assert.equal(await control.count(),1);
          const values=await control.evaluate(el=>{
            const label=el.lastElementChild, glyph=el.firstElementChild;
            const rect=label.getBoundingClientRect(), g=glyph.getBoundingClientRect();
            return {label:label.textContent,variant:getComputedStyle(label).fontVariantNumeric,
              placement:Math.sign(rect.x-g.x),wrap:getComputedStyle(label).overflowWrap,
              noOverflow:document.documentElement.scrollWidth===innerWidth};
          });
          assert.equal(values.label,name);
          assert.match(values.variant,/^(lining-nums tabular-nums|tabular-nums lining-nums)$/);
          assert.equal(values.placement,dir==="rtl"?-1:1);
          assert.equal(values.wrap,"anywhere");
          assert.ok(values.noOverflow);
          evidence.numericCounts.push({dir,...values});
        }
      }
      // Hold an actual version response while disclosure focus changes, then settle it.
      const disclosure=page.getByRole("button",{name:exact[0],exact:true});
      let release, arrived;
      const gate=new Promise(resolve=>release=resolve);
      const request=new Promise(resolve=>arrived=resolve);
      await page.route("**/versions/"+ids[0],async route=>{
        arrived();
        await gate;
        await route.fallback();
      },{times:1});
      await disclosure.click();
      await targetRow(page,0).click();
      await request;
      await disclosure.click();
      await disclosure.click();
      const reply=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith("/versions/"+ids[0]));
      release();
      await (await reply).finished();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await disclosure.count(),1);
      assert.ok(await disclosure.evaluate(el=>el===document.activeElement));
      assert.match(await disclosure.evaluate(el=>getComputedStyle(el.lastElementChild).fontVariantNumeric),/^(lining-nums tabular-nums|tabular-nums lining-nums)$/);
      evidence.numericLatePreview={label:exact[0],focusPreserved:true};
      await ctx.close();
    }
    if(local){
      evidence.emulatedScale=[];
      for(const dpr of [1.25,2]){
        const {ctx,page}=await ready({width:676,rich:true,dpr});
        await page.locator('[data-surface="history"]').evaluate(el=>el.style.transform="translate(.25px,.5px)");
        const receipt={dpr};
        await extrema(page,{emulated:true},receipt);
        assert.equal(receipt.top.paint.dpr,dpr);
        evidence.emulatedScale.push(receipt);
        await ctx.close();
      }
    }
    if(!local){
      const {ctx,page}=await ready({width:null,rich:true});
      await page.bringToFront();
      const before=await page.evaluate(()=>[devicePixelRatio,innerWidth]);
      try{
        for(const factor of [1.1,1.25,1.5,1.75,2]){
          execFileSync("xdotool",["key","--clearmodifiers","ctrl+equal"],{timeout:5000});
          await page.waitForFunction(({initial,factor})=>Math.abs(devicePixelRatio/initial-factor)<.025,{initial:before[0],factor});
        }
        const during=await page.evaluate(()=>[devicePixelRatio,innerWidth]);
        assert.ok(Math.abs(during[0]/before[0]-2)<.025&&Math.abs(during[1]*2-before[1])<=4);
        assert.ok(during[1]<1262);
        evidence.native={before,during};
        await extrema(page,{nativeCapture:true},evidence.native);
        await page.evaluate(()=>document.documentElement.dir="rtl");
        const label=page.getByRole("button",{name:exact[0],exact:true});
        assert.equal(await label.count(),1);
        const rtl=await label.evaluate(el=>{
          const text=el.lastElementChild, g=el.firstElementChild, b=el.getBoundingClientRect();
          const range=document.createRange(); range.selectNodeContents(text);
          return {label:text.textContent, variant:getComputedStyle(text).fontVariantNumeric, targetHeight:b.height,
            mirrored:g.getBoundingClientRect().x>text.getBoundingClientRect().x,
            wrapsWithin:[...range.getClientRects()].every(r=>r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom),
            noOverflow:document.documentElement.scrollWidth<=innerWidth};
        });
        assert.equal(rtl.label,exact[0]);
        assert.match(rtl.variant,/^(lining-nums tabular-nums|tabular-nums lining-nums)$/);
        assert.ok(rtl.targetHeight>=32 && rtl.mirrored && rtl.wrapsWithin && rtl.noOverflow);
        evidence.native.numericRtl=rtl;
      }finally{execFileSync("xdotool",["key","--clearmodifiers","ctrl+0"],{timeout:5000});await ctx.close();}
    }
  }finally{await browser.close();}
}); } finally {await writeFile(results,JSON.stringify(evidence,null,2)+"\n");}
