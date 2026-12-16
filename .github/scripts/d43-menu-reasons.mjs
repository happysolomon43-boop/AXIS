import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

const base="http://localhost:4173";
const part=(root,name)=>root.locator(`[data-part="${name}"]`);
const menuitem=(page,name)=>page.getByRole("menuitem",{name,exact:true});
const namedTip=(page,text)=>page.getByRole("tooltip").filter({hasText:text});
const current="This chapter is already open.";
const lock="Wait for the current Draft action to finish.";
function promise() {
  let resolve;
  return { value:new Promise(r=>{resolve=r;}), resolve:v=>resolve(v) };
}
function luminance(color) {
  const channels=color.match(/\d+(?:\.\d+)?/gu)?.slice(0,3).map(Number);
  assert.equal(channels?.length,3);
  return channels.map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
}
async function contrast(tip) {
  const {ink,surface}=await tip.evaluate(el=>{
    const s=getComputedStyle(el);
    return {ink:s.color,surface:s.backgroundColor};
  });
  const [a,b]=[luminance(ink),luminance(surface)].sort((a,b)=>b-a);
  const ratio=(a+.05)/(b+.05);
  assert.ok(ratio>=4.5,JSON.stringify({ink,surface,ratio}));
  return ratio;
}

export async function verifyD43MenuReasons({browser,output,series,bookId,first,second,desktopZoom,prepareDesktop}) {
  const ctx=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const page=await ctx.newPage();
  const gate=promise(), admitted=promise();
  const readsWrites=[];
  page.on("request", req=>{
    if(req.url().includes("/api/"))readsWrites.push([req.method(),new URL(req.url()).pathname]);
  });
  const group=page.locator(`[data-book-id="${bookId}"]`);
  const firstRow=group.locator(`[data-chapter-id="${first}"]`), secondRow=group.locator(`[data-chapter-id="${second}"]`);
  const trigger=r=>part(r,"chapter-menu-trigger"), open=r=>part(r,"chapter-open");
  const openItem=()=>menuitem(page,"Open chapter");
  try {
    await page.goto(base+"/");
    await prepareDesktop(page);
    const toggle=part(group,"book-toggle");
    if(await toggle.getAttribute("aria-expanded")==="false") await toggle.click();
    await open(firstRow).press("Enter");
    await part(page,"editor").waitFor();
    await trigger(firstRow).click();
    await namedTip(page,current).waitFor();
    const id=await openItem().getAttribute("aria-describedby");
    assert.ok(id);
    assert.equal(await namedTip(page,current).getAttribute("id"),id);
    assert.equal(await openItem().evaluate(el=>el===document.activeElement),true);
    const before=readsWrites.length;
    await openItem().press("Enter");
    await openItem().press("Space");
    await openItem().click({force:true});
    assert.equal(readsWrites.length,before);
    assert.equal(await open(firstRow).getAttribute("aria-current"),"true");
    await openItem().press("Escape");
    assert.equal(await open(firstRow).evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator(`[id="${id}"]`).count(),0);

    await trigger(firstRow).click();
    await namedTip(page,current).waitFor();
    await trigger(firstRow).focus();
    await namedTip(page,current).waitFor({state:"hidden"});
    await openItem().hover();
    await page.waitForTimeout(150);
    assert.equal(await namedTip(page,current).count(),0);
    await namedTip(page,current).waitFor();
    const wideContrast=await contrast(namedTip(page,current));
    await page.screenshot({path:join(output,"d43-binder-reason-desktop.png"),animations:"disabled"});
    await openItem().press("Escape");

    const draftUrl=base+"/api/chapters/"+first+"/draft";
    await page.route(draftUrl,async r=>{
      if(r.request().method()!=="PUT")return r.continue();
      admitted.resolve();
      await gate.value;
      await r.continue();
    });
    const editor=part(page,"editor");
    await editor.focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(" D43 fixture edit");
    await Promise.race([admitted.value,page.waitForTimeout(10000).then(()=>assert.fail("Draft save not held"))]);
    await trigger(secondRow).click();
    await namedTip(page,lock).waitFor();
    const writeItem=menuitem(page,"Pull back to Draft");
    assert.equal(await openItem().getAttribute("aria-disabled"),"true");
    assert.equal(await writeItem.getAttribute("aria-disabled"),"true");
    const writeId=await writeItem.getAttribute("aria-describedby");
    assert.ok(writeId);
    await openItem().press("ArrowDown");
    assert.equal(await writeItem.evaluate(el=>document.activeElement===el),true);
    assert.equal(await namedTip(page,lock).getAttribute("id"),writeId);
    const heldCount=readsWrites.length;
    await writeItem.press("Enter");
    await writeItem.press("Space");
    await writeItem.click({force:true});
    assert.equal(readsWrites.length,heldCount);
    assert.equal(await open(firstRow).getAttribute("aria-current"),"true");

    const saved=page.waitForResponse(r=>r.url()===draftUrl&&r.request().method()==="PUT");
    gate.resolve();
    assert.equal((await saved).status(),200);
    await page.waitForFunction(()=>!Array.from(document.querySelectorAll('[role="menuitem"]')).some(e=>e.hasAttribute("aria-describedby")));
    assert.equal(await page.locator(`[id="${writeId}"]`).count(),0);
    await writeItem.press("Escape");

    const zoom=await desktopZoom(page,await ctx.newCDPSession(page),false);
    const binderDoor=part(page,"binder-door");
    if(await binderDoor.getAttribute("aria-pressed")==="false") await binderDoor.click();
    await trigger(firstRow).click();
    const tip=namedTip(page,current);
    await tip.waitFor();
    assert.equal(zoom.measured.width,320);
    assert.ok(await tip.evaluate(el=>{
      const r=el.getBoundingClientRect(),s=getComputedStyle(el);
      return r.x>=7 && r.right<=innerWidth-7 && r.y>=7 && r.bottom<=innerHeight-7 &&
        r.width<=260.1 && s.animationName==="none" && s.position==="fixed";
    }));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const narrowContrast=await contrast(tip);
    await page.emulateMedia({forcedColors:"active"});
    assert.equal(await tip.evaluate(el=>getComputedStyle(el).borderTopWidth),"1px");
    await page.screenshot({path:join(output,"d43-binder-reason-native320.png"),animations:"disabled"});
    await openItem().press("Escape");
    assert.equal(await tip.count(),0);
    await writeFile(join(output,"d43-binder-menu-reasons.json"),JSON.stringify({
      zoom, current: true, lockedRealWrite: true, noInertRequests: true, focusRestored: true,
      hoverDwell: true, descriptionsReleased: true, forcedColors: true, wideContrast,narrowContrast,
    },null,2));
  } finally {gate.resolve();await ctx.close();}
}
