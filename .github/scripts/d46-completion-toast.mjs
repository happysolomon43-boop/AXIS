import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

const base="http://localhost:4173",sentence="Chapter pulled back for revision.";
const part=(root,name)=>root.locator(`[data-part="${name}"]`);
function latch(){let resolve;const value=new Promise(r=>{resolve=r;});return {value,resolve};}
async function measured(toast){
  const q=await toast.evaluate(el=>{
    const s=getComputedStyle(el),r=el.getBoundingClientRect();
    return {width:r.width,left:r.x,bottom:innerHeight-r.bottom,right:r.right,viewport:innerWidth,
      fill:s.backgroundColor,ink:s.color,radius:s.borderTopLeftRadius,motion:s.animationName};
  });
  const lum=c=>c.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((a,n,i)=>a+n*[.2126,.7152,.0722][i],0);
  const [a,b]=[lum(q.ink),lum(q.fill)].sort((a,b)=>b-a), ratio=(a+.05)/(b+.05);
  assert.ok(q.left>=15&&q.bottom>=15&&q.right<=q.viewport-15&&q.width<=320.1&&q.radius==="3px"&&q.motion==="none"&&ratio>=4.5,JSON.stringify({q,ratio}));
  return ratio;
}

export async function verifyD46CompletionToast({browser,output,series,bookId,direct,loss,refusal,desktopZoom,prepareDesktop}){
  const ctx=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const page=await ctx.newPage(), gate=latch(), admitted=latch();
  const book=page.locator(`[data-book-id="${bookId}"]`),toast=part(page,"toast"), editor=part(page,"editor"), action=part(page,"draft-pull-back");
  const door=part(page,"binder-door");
  const pull=id=>base+`/api/chapters/${id}/pull-back`;
  const posts=[];
  page.on("request",r=>{if(r.method()==="POST"&&r.url().endsWith("/pull-back"))posts.push(r.url());});
  async function select(id,narrow=false){
    if(await door.getAttribute("aria-pressed")==="false")await door.click();
    const toggle=part(book,"book-toggle");
    if(await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
    const row=part(book.locator(`[data-chapter-id="${id}"]`),"chapter-open");
    await row.press("Enter");
    await editor.waitFor();
    if(narrow&&await door.getAttribute("aria-pressed")==="true")await door.click();
    await page.waitForFunction(()=>document.querySelector('[data-part="draft-pull-back"]')?.getAttribute("aria-disabled")==="false");
  }
  let wideContrast,narrowContrast,actualLost=false;
  try{
    await page.goto(base+"/");await prepareDesktop(page);await select(direct);
    const oldText=await editor.textContent(), handle=await editor.elementHandle();
    await page.route(pull(direct),async r=>{admitted.resolve();await gate.value;await r.continue();});
    await action.press("Enter");
    await Promise.race([admitted.value,page.waitForTimeout(8000).then(()=>assert.fail("Pull back not admitted"))]);
    await action.press("Space");
    assert.equal(await toast.count(),0);assert.deepEqual(posts,[pull(direct)]);
    const reply=page.waitForResponse(r=>r.url()===pull(direct)&&r.request().method()==="POST");
    gate.resolve();assert.equal((await reply).status(),200);
    await toast.waitFor();
    assert.equal(await toast.textContent(),sentence);assert.equal(await toast.getByRole("button").count(),0);
    assert.equal(await page.locator('.ax-toast-announcer').textContent(),sentence);
    wideContrast=await measured(toast);
    await action.waitFor({state:"detached"});
    assert.equal(await editor.evaluate(el=>el===document.activeElement),true);
    assert.equal(await editor.evaluate((el,previous)=>el===previous,handle),true);
    assert.equal(await editor.textContent(),oldText);
    await toast.hover();await page.waitForTimeout(6200);assert.equal(await toast.count(),1);
    await page.mouse.move(1,1);
    await toast.waitFor({state:"detached",timeout:8500});

    const zoom=await desktopZoom(page,await ctx.newCDPSession(page),false);
    await select(loss,true);
    const lossText=await editor.textContent();
    await page.route(pull(loss),async r=>{
      const real=await r.fetch();assert.equal(real.status(),200);actualLost=true;await r.abort("failed");
    });
    await action.press("Enter");
    await toast.waitFor();
    assert.equal(await toast.textContent(),sentence);
    assert.equal(await toast.count(),1);
    assert.equal(actualLost,true);
    assert.deepEqual(posts,[pull(direct),pull(loss)]);
    assert.equal(await editor.textContent(),lossText);
    narrowContrast=await measured(toast);
    assert.equal(zoom.measured.width,320);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.emulateMedia({forcedColors:"active"});
    assert.equal(await toast.evaluate(el=>getComputedStyle(el).borderTopWidth),"1px");
    await page.screenshot({path:join(output,"d46-completion-toast-native320.png"),animations:"disabled"});
    await page.emulateMedia({forcedColors:"none"});
    await page.reload();
    await select(refusal,true);
    assert.equal(await toast.count(),0,"notices must not survive reload");
    const refused=page.waitForResponse(r=>r.url()===pull(refusal)&&r.request().method()==="POST");
    await action.press("Enter");
    assert.equal((await refused).status(),409);
    await part(page,"pull-back-failure").waitFor({state:"attached"});
    assert.equal(await toast.count(),0,"a refused effect was announced");
    assert.deepEqual(posts,[pull(direct),pull(loss),pull(refusal)]);
    await writeFile(join(output,"d46-completion-toast.json"),JSON.stringify({zoom,wideContrast,narrowContrast,direct:true,loss:actualLost,onePostEach:true,
      silentBeforeReceipt:true,refusalSilent:true,focus:true,contentUnchanged:true,hoverPaused:true,forcedColors:true},null,2));
  }finally{gate.resolve();await ctx.close();}
}
