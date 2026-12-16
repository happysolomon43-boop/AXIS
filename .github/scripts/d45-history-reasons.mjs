import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

const base="http://localhost:4173";
const part=(root,name)=>root.locator(`[data-part="${name}"]`);
const pending="Wait for the snapshot name to save.";
const form="Close the current snapshot name form first.";
const uncertain="Check the previous snapshot name change first.";
const checking="Wait for the snapshot name check to finish.";
function latch(){let resolve;const value=new Promise(r=>{resolve=r;});return {value,resolve};}
async function gateReceipt(page,l,description){
  await Promise.race([l.value,page.waitForTimeout(8000).then(()=>assert.fail(description))]);
}
async function geometry(tip){
  const x=await tip.evaluate(el=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el),v=visualViewport;
    return {placed:r.x>=v.offsetLeft+7&&r.right<=v.offsetLeft+v.width-7&&r.y>=v.offsetTop+7&&
      r.bottom<=v.offsetTop+v.height-7&&r.width<=260.1&&s.animationName==="none"&&s.position==="fixed",
      focus:s.visibility==="visible",ink:s.color,fill:s.backgroundColor};
  });
  const lum=c=>c.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
  const [a,b]=[lum(x.ink),lum(x.fill)].sort((a,b)=>b-a), ratio=(a+.05)/(b+.05);
  assert.ok(x.placed&&x.focus&&ratio>=4.5,JSON.stringify({x,ratio}));return ratio;
}
export async function verifyD45HistoryReasons({browser,output,series,bookId,chapterId,older,newer,desktopZoom,prepareDesktop}){
  const ctx=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const page=await ctx.newPage(), writes=[];
  const saveGate=latch(), saveAdmitted=latch(), checkGate=latch(), checkAdmitted=latch();
  const nameUrl=base+`/api/series/${series}/named-cuts`, historyUrl=base+`/api/chapters/${chapterId}/history`,
    labelUrl=base+`/api/chapters/${chapterId}/versions/${older}/snapshot-label`;
  page.on("request",r=>{if(r.method()==="POST"&&[nameUrl,labelUrl].includes(r.url()))writes.push([r.url(),r.postDataJSON()]);});
  const history=page.locator('[data-surface="history"]'), named=text=>page.getByRole("tooltip").filter({hasText:text});
  const restoreBtn=part(history,"snapshot-remove"), cancel=part(history,"snapshot-name-cancel"), submit=part(history,"snapshot-name-submit");
  const lifecycleCheck=part(history,"snapshot-lifecycle-check");
  const version=id=>history.locator(`[data-version-id="${id}"]`);
  let settlementReads=0;
  try{
    await page.goto(base+"/");await prepareDesktop(page);
    const origin=page.locator(`[data-book-id="${bookId}"]`), book=part(origin,"book-toggle");
    if(await book.getAttribute("aria-expanded")==="false")await book.click();
    await part(origin.locator(`[data-chapter-id="${chapterId}"]`),"chapter-open").press("Enter");
    await part(page,"editor").waitFor();
    await part(page,"history-door").click();
    await part(history,"snapshot-filter").waitFor();
    await part(version(older),"version-open").click();
    await restoreBtn.waitFor();
    const open=part(version(newer),"snapshot-name-action");
    await open.click();
    await restoreBtn.focus();
    await named(form).waitFor();
    assert.equal(await restoreBtn.getAttribute("aria-disabled"),"true");
    await restoreBtn.press("Enter");assert.equal(writes.length,0);

    await page.route(nameUrl,async r=>{
      if(r.request().method()!=="POST")return r.continue();
      saveAdmitted.resolve();await saveGate.value;await r.continue();
    });
    await part(history,"snapshot-name-input").fill("D45 new snapshot");
    await submit.press("Enter");
    await gateReceipt(page,saveAdmitted,"Snapshot POST was never admitted");
    await cancel.focus();
    const tip=named(pending);
    await tip.waitFor();
    const cancelId=await cancel.getAttribute("aria-describedby");
    assert.equal(await tip.getAttribute("id"),cancelId);
    assert.equal(await cancel.evaluate(el=>el===document.activeElement),true);
    const wideContrast=await geometry(tip);
    await cancel.press("Enter");await cancel.press("Space");
    await submit.press("Enter");assert.equal(writes.length,1);
    await restoreBtn.press("Enter");assert.equal(writes.length,1);

    const zoom=await desktopZoom(page,await ctx.newCDPSession(page),false);
    await cancel.scrollIntoViewIfNeeded();await cancel.focus();
    await tip.waitFor();
    const narrowContrast=await geometry(tip);
    assert.equal(zoom.measured.width,320);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.emulateMedia({forcedColors:"active"});
    assert.equal(await tip.evaluate(el=>getComputedStyle(el).borderTopWidth),"1px");
    await page.screenshot({path:join(output,"d45-history-reason-native320.png"),animations:"disabled"});
    await page.emulateMedia({forcedColors:"none"});
    const saved=page.waitForResponse(r=>r.url()===nameUrl&&r.request().method()==="POST");
    const refresh=page.waitForResponse(r=>r.url()===historyUrl&&r.request().method()==="GET");
    saveGate.resolve();
    assert.equal((await saved).status(),201);
    assert.equal((await refresh).status(),200);
    await part(history,"snapshot-name-form").waitFor({state:"detached"});
    assert.equal(await page.locator(`[id="${cancelId}"]`).count(),0);
    assert.equal(await tip.count(),0);

    await page.route(labelUrl,async r=> r.request().method()==="POST"?r.abort("failed"):r.continue());
    await page.route(historyUrl,async r=>{
      if(r.request().method()!=="GET")return r.continue();
      ++settlementReads;
      if(settlementReads===1)return r.abort("failed");
      if(settlementReads===2){checkAdmitted.resolve();await checkGate.value;}
      return r.continue();
    });
    await restoreBtn.press("Enter");
    await lifecycleCheck.waitFor();
    await restoreBtn.focus();
    await named(uncertain).waitFor();
    await lifecycleCheck.press("Enter");
    await gateReceipt(page,checkAdmitted,"Manual label re-check never admitted");
    const checkTip=named(checking);
    await checkTip.waitFor();
    const checkId=await lifecycleCheck.getAttribute("aria-describedby");
    assert.equal(await checkTip.getAttribute("id"),checkId);
    await lifecycleCheck.press("Space");
    assert.equal(settlementReads,2);assert.equal(writes.length,2);
    const checked=page.waitForResponse(r=>r.url()===historyUrl&&r.request().method()==="GET");
    checkGate.resolve();
    assert.equal((await checked).status(),200);
    await lifecycleCheck.waitFor({state:"detached"});
    assert.equal(await page.locator(`[id="${checkId}"]`).count(),0);
    assert.equal(await checkTip.count(),0);
    assert.equal(writes.length,2);assert.equal(writes[1][1].action,"remove");
    await part(page,"drawer-close").click();
    assert.equal(await history.count(),0);
    await writeFile(join(output,"d45-history-reasons.json"),JSON.stringify({zoom,wideContrast,narrowContrast,
      heldName:true,zeroInertWrites:true,manualReads:settlementReads,oneLabelAttempt:true,focus:true,cleanup:true,forcedColors:true},null,2));
  }finally{saveGate.resolve();checkGate.resolve();await ctx.close();}
}
