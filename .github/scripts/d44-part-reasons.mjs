import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

const base="http://localhost:4173";
const part=(root,name)=>root.locator(`[data-part="${name}"]`);
const noRange="Confirm a chapter range to create a Part.";
const selected="Clear the selection to change Part collapse.";
const busy="Finish the current action first.";
const promise=()=>{let resolve;const value=new Promise(r=>{resolve=r;});return {value,resolve};};
async function verifyTip(tip) {
  const c=await tip.evaluate(el=>{
    const s=getComputedStyle(el),r=el.getBoundingClientRect(),v=visualViewport;
    return {ink:s.color,fill:s.backgroundColor,placed:r.x>=v.offsetLeft+7&&r.right<=v.offsetLeft+v.width-7&&
      r.y>=v.offsetTop+7&&r.bottom<=v.offsetTop+v.height-7&&r.width<=260.1, fixed:s.position==="fixed", still:s.animationName==="none"};
  });
  const lum=x=>x.match(/\d+(?:\.\d+)?/gu).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
  const [a,b]=[lum(c.ink),lum(c.fill)].sort((a,b)=>b-a), ratio=(a+.05)/(b+.05);
  assert.ok(c.placed&&c.fixed&&c.still&&ratio>=4.5,JSON.stringify({c,ratio}));
  return ratio;
}
export async function verifyD44PartReasons({browser,output,series,bookId,desktopZoom,prepareDesktop}) {
  const ctx=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const page=await ctx.newPage(), gate=promise(), admitted=promise(), writes=[];
  const root=page.locator(`[data-book-id="${bookId}"]`), toggle=part(root,"part-toggle"), ungroup=part(root,"part-ungroup"), create=part(root,"part-create");
  const scopeNotice=part(root,"parts-collapse-reason");
  const named=t=>page.getByRole("tooltip").filter({hasText:t});
  const routeUrl=base+`/api/books/${bookId}/binder-groups`;
  page.on("request",r=>{if(r.url()===routeUrl && r.method()==="PUT")writes.push(r.postDataJSON());});
  try {
    await page.goto(base+"/");
    await prepareDesktop(page);
    const book=part(root,"book-toggle");
    if(await book.getAttribute("aria-expanded")==="false")await book.click();
    await toggle.waitFor();
    await create.focus();
    const initial=named(noRange);
    await initial.waitFor();
    const wideContrast=await verifyTip(initial);
    assert.notEqual(await create.getAttribute("aria-describedby"),await initial.getAttribute("id"));
    await create.press("Escape");
    await initial.waitFor({state:"hidden"});
    assert.equal(await create.evaluate(el=>el===document.activeElement),true);

    await part(root,"select-book").click();
    await part(root,"book-scope-confirm").click();
    await part(root,"book-scope-status").filter({hasText:"Book selected. 4 chapters."}).waitFor();
    await toggle.focus();
    const lock=named(selected);
    await lock.waitFor();
    assert.equal(await toggle.getAttribute("aria-describedby"),await scopeNotice.getAttribute("id"));
    await toggle.press("Enter");
    await toggle.press("Space");
    await toggle.click({force:true});
    assert.deepEqual(writes,[]);
    await part(root,"book-scope-clear").click();
    await lock.waitFor({state:"hidden"});
    assert.equal(await toggle.getAttribute("aria-describedby"),null);

    await page.route(routeUrl,async r=>{
      if(r.request().method()!=="PUT")return r.continue();
      admitted.resolve();
      await gate.value;
      await r.continue();
    });
    await toggle.click();
    await Promise.race([admitted.value,page.waitForTimeout(8000).then(()=>assert.fail("Part mutation not admitted"))]);
    await ungroup.focus();
    const blocked=named(busy);
    await blocked.waitFor();
    const droppedId=await ungroup.getAttribute("aria-describedby");
    assert.equal(await blocked.getAttribute("id"),droppedId);
    await ungroup.press("Enter");
    await ungroup.click({force:true});
    assert.equal(writes.length,1);
    assert.equal(writes[0].action,"set_collapsed");
    const saved=page.waitForResponse(r=>r.url()===routeUrl&&r.request().method()==="PUT");
    gate.resolve();
    assert.equal((await saved).status(),200);
    await part(root,"parts-status").filter({hasText:"Part collapsed."}).waitFor();
    assert.equal(await page.locator(`[id="${droppedId}"]`).count(),0);
    assert.equal(await ungroup.getAttribute("aria-describedby"),null);

    const zoom=await desktopZoom(page,await ctx.newCDPSession(page),false);
    const door=part(page,"binder-door");
    if(await door.getAttribute("aria-pressed")==="false")await door.click();
    await create.focus();
    const tip=named(noRange);
    await tip.waitFor();
    const narrowContrast=await verifyTip(tip);
    assert.equal(zoom.measured.width,320);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.emulateMedia({forcedColors:"active"});
    assert.equal(await tip.evaluate(el=>getComputedStyle(el).borderTopWidth),"1px");
    await page.screenshot({path:join(output,"d44-part-reason-native320.png"),animations:"disabled"});
    await book.click();
    assert.equal(await tip.count(),0);
    assert.equal(writes.length,1);
    await writeFile(join(output,"d44-part-reasons.json"),JSON.stringify({zoom,wideContrast,narrowContrast,
      ownNotice:true,oneAdmittedWrite:true,noInertWrites:true,focusRetained:true,retiredAnchor:true,forcedColors:true},null,2));
  } finally {gate.resolve();await ctx.close();}
}
