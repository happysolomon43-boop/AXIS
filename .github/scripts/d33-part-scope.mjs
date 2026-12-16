import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

export async function verifyD33PartScope({browser,output,seed,mutate,book,part,row,desktopZoom,S,K,B,A,C,D}) {
  await seed();
  const name="אבג".repeat(65);
  const original=await mutate({action:"create",name,first_chapter_id:B,last_chapter_id:A});
  const rootId=original.parts[0].id;
  await mutate({action:"create",name:"Second Part",first_chapter_id:C,last_chapter_id:D});
  const result=[];
  for(const touch of [false,true]){
    const ctx=await browser.newContext({viewport:{width:1360,height:940},hasTouch:touch,forcedColors:"active",reducedMotion:"reduce"});
    await ctx.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),S);
    await ctx.tracing.start({screenshots:true,snapshots:true});
    const page=await ctx.newPage(), root=book(page,K);
    const select=part(root,"select-part").first(), panel=part(root,"part-scope");
    const confirm=part(panel,"part-scope-confirm"), clear=part(panel,"part-scope-clear");
    const status=part(panel,"part-scope-status");
    const url="**/api/books/"+K+"/binder-groups";
    const requests=[];
    page.on("request",r=>{if(new URL(r.url()).pathname.endsWith("/binder-groups"))requests.push(r.method());});
    try{
      await page.goto("http://localhost:4173/");
      await select.waitFor();
      if(touch)await select.click();else await select.press("Enter");
      assert.equal(await status.textContent(),"2 chapters in this Part.");
      const mount=await page.context().newCDPSession(page);
      const zoom=await desktopZoom(page,mount,touch);
      await page.evaluate(()=>document.documentElement.dir="rtl");
      for(const control of [select,confirm,clear]){
        const style=await control.evaluate(e=>{const b=e.getBoundingClientRect(),s=getComputedStyle(e);return {w:b.width,h:b.height,m:s.transitionDuration,a:s.animationName};});
        assert.ok(style.w>0&&style.h>0);
        if(touch)assert.ok(style.w>=44&&style.h>=44,JSON.stringify(style));
        assert.equal(style.m,"0s");assert.equal(style.a,"none");
      }
      assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      const since=requests.length;
      await confirm.click();
      await status.filter({hasText:"2 chapters selected."}).waitFor();
      assert.deepEqual(requests.slice(since),["GET"]);
      for(const id of [B,A])assert.equal(await row(root,id).locator('span[data-part-member="confirmed"]').textContent(),"Part selection");
      for(const id of [C,D])assert.equal(await row(root,id).locator('span[data-part-member]').count(),0);
      await page.screenshot({path:join(output,`d33-${touch?"touch":"keyboard"}-zoom.png`)});
      await clear.click();
      if(!touch)assert.ok(await select.evaluate(e=>document.activeElement===e));
      await select.click();
      let hold, release;
      const observed=new Promise(r=>{hold=r;});
      const gate=new Promise(r=>{release=r;});
      await page.route(url,async route=>{
        const response=await route.fetch();
        assert.equal(response.status(),200);hold();
        await gate;
        await route.fulfill({response});
      });
      await confirm.click();await observed;
      await part(root,"select-book").click();
      const reply=page.waitForResponse(r=>r.url().endsWith("/binder-groups"));
      release();await reply;await page.unroute(url);
      assert.equal(await panel.count(),0);
      await part(root,"book-scope-clear").click();
      await select.click();
      if(touch){
        await mutate({action:"ungroup",part_id:rootId});
        const before=requests.length;
        await confirm.press("Enter");
        await status.filter({hasText:"This Part changed. Select it again."}).waitFor();
        assert.deepEqual(requests.slice(before),["GET"]);
        assert.equal(await panel.getByRole("alert").count(),1);
        assert.equal(await root.locator('span[data-part-member]').count(),0);
        assert.ok(await clear.evaluate(e=>document.activeElement===e));
      }
      result.push({touch,zoom,requests});
    }finally{
      await ctx.tracing.stop({path:join(output,`d33-${touch?"touch":"keyboard"}-trace.zip`)});
      await ctx.close();
    }
  }
  await writeFile(join(output,"d33-proof.json"),JSON.stringify(result,null,2));
}
