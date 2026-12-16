import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

export async function verifyD34BinderReasons({browser,output,seed,book,part,desktopZoom,S,K}) {
  await seed();
  const records=[];
  for (const touch of [false,true]) {
    const ctx=await browser.newContext({viewport:null,hasTouch:touch,forcedColors:"active",reducedMotion:"reduce"});
    await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
    await ctx.tracing.start({screenshots:true,snapshots:true});
    const page=await ctx.newPage(), root=book(page,K);
    try {
      await page.goto("http://localhost:4173/");
      const opener=part(root,touch?"select-book":"select-range");
      await opener.click();
      const mode=touch?"book":"range";
      const group=part(root,touch?"book-scope":"chapter-range");
      const confirm=part(group,touch?"book-scope-confirm":"range-confirm");
      const status=part(group,touch?"book-scope-status":"range-status");
      const url=new RegExp("/api/books/"+K+"/"+(touch?"book-scope":"chapter-range")+"(?:\\?|$)");
      const requests=[];
      page.on("request",r=>{if(url.test(r.url()))requests.push(r.method());});
      const zoom=await desktopZoom(page,await ctx.newCDPSession(page),touch);
      await page.evaluate(()=>document.documentElement.dir="rtl");
      let ready,release;
      const held=new Promise(r=>{ready=r;});
      const gate=new Promise(r=>{release=r;});
      await page.route(url,async route=>{
        const response=await route.fetch();
        ready(response.status());
        await gate;
        await route.fulfill({response});
      });
      try {
        await confirm.focus();
        await confirm.press("Enter");
        assert.equal(await held,200);
        await status.filter({hasText:touch?"Checking Book selection":"Checking chapter range"}).waitFor();
        const expected=touch?"The Book selection is still being checked.":"The chapter range is still being checked.";
        const id=await confirm.getAttribute("aria-describedby");assert.ok(id);
        const tooltip=page.locator('[role="tooltip"]').filter({hasText:expected});
        assert.equal(await tooltip.getAttribute("id"),id);
        assert.equal(await confirm.getAttribute("aria-disabled"),"true");
        await confirm.press("Enter");
        await confirm.click({force:true});
        assert.deepEqual(requests,["GET"]);
        if(!touch){
          await confirm.press("Tab");await page.keyboard.press("Shift+Tab");
          await tooltip.waitFor({state:"visible"});
          assert.ok(await tooltip.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&getComputedStyle(e).animationName==="none";}));
        } else {
          const cdp=await ctx.newCDPSession(page);
          const box=await confirm.boundingBox();assert.ok(box);
          const points=[{x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}];
          // Clear compatibility focus before a real coarse touch hold.
          await opener.focus();
          await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:points});
          await tooltip.waitFor({state:"visible"});
          await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        }
        await page.screenshot({path:join(output,`d34-${mode}-native200.png`)});
        await part(root,touch?"select-range":"select-book").click();
        const late=page.waitForResponse(r=>url.test(r.url()));
        release();await late;
        assert.equal(await tooltip.count(),0);
        assert.equal(await group.count(),0);
        assert.deepEqual(requests,["GET"]);
        records.push({mode,touch,zoom,requests:requests.slice(),staleReasonRemoved:true});
      } finally {release();}
    } finally {
      await ctx.tracing.stop({path:join(output,`d34-${touch?"book":"range"}.zip`)});
      await ctx.close();
    }
  }
  await writeFile(join(output,"d34-reason-proof.json"),JSON.stringify(records,null,2));
}
