import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

export async function verifyD41Pad({browser,output,series,bookId,chapterId,desktopZoom,prepareDesktop}) {
  const context=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  const base="http://localhost:4173";
  const path=`/api/series/${series}/scraps`;
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const page=await context.newPage();
  await prepareDesktop(page);
  const pad=page.getByRole("complementary",{name:"The Pad",exact:true});
  const door=page.getByRole("button",{name:"Pad",exact:true});
  const field=pad.getByLabel("Set something down",{exact:true});
  const editor=page.locator('[data-part="editor"]');
  const counts=[];
  const read=async()=> {
    const r=await fetch(base+path,{headers:{"X-Axis-User":"usr_aa"}});
    assert.equal(r.status,200);
    return r.json();
  };
  try {
    assert.deepEqual((await read()).items,[]);
    await page.goto(base+"/");
    await prepareDesktop(page);
    await page.waitForFunction(()=>innerWidth>=1024);
    await door.click();
    await pad.getByText("Nothing set down yet",{exact:true}).waitFor();
    assert.equal(await pad.evaluate(el=>document.activeElement===el),true);
    await pad.getByRole("button",{name:"Close",exact:true}).click();
    assert.equal(await door.evaluate(el=>document.activeElement===el),true);

    const book=page.locator(`[data-book-id="${bookId}"]`);
    const toggle=book.locator('[data-part="book-toggle"]');
    if(await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
    await book.locator(`[data-chapter-id="${chapterId}"] [data-part="chapter-open"]`).press("Enter");
    await editor.waitFor();
    const leaf=page.locator(".ax-leaf");
    assert.equal(await leaf.count(),1,"the closed Pad cannot register as an editor leaf");
    assert.equal(await leaf.getAttribute("data-part"),"leaf");
    const editorText=await editor.textContent();
    await door.click();
    assert.equal(await leaf.count(),1,"the open Pad cannot register as an editor leaf");
    await field.fill("  A lantern at sea 🦋\nNo change to Draft.  ");
    let drop=true;
    await page.route("**"+path,async route=>{
      if(route.request().method()!=="POST"){await route.continue();return;}
      const sent=route.request().postDataJSON();
      counts.push(sent);
      if(drop) {
        drop=false;
        const r=await route.fetch({maxRetries:0});
        assert.equal(r.status(),201);
        await route.abort("failed");
      } else await route.continue();
    });
    await pad.getByRole("button",{name:"Capture",exact:true}).click();
    await pad.getByText(/1 capture pending/).waitFor();
    assert.equal((await read()).items.length,1);
    await pad.getByRole("button",{name:"Close",exact:true}).click();
    await door.click();
    assert.equal(await field.inputValue(),counts[0].content);
    const replay=page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==="POST");
    await pad.getByRole("button",{name:"Retry",exact:true}).click();
    assert.equal((await replay).status(),200);
    await pad.getByText("Captured in Scraps.",{exact:true}).waitFor();
    assert.equal(counts.length,2);
    assert.deepEqual(counts[0],counts[1]);
    assert.equal(await field.inputValue(),"");
    assert.equal((await read()).items.length,1);
    assert.equal(await pad.locator('[data-part="pad-receipt"]').count(),1);
    assert.equal(await editor.textContent(),editorText);
    const wide=await pad.boundingBox();
    assert.ok(wide && wide.width===380,JSON.stringify(wide));
    await pad.screenshot({path:join(output,"d41-pad-desktop.png"),animations:"disabled"});
    await pad.press("Escape");
    assert.equal(await door.evaluate(el=>document.activeElement===el),true);

    const zoom=await desktopZoom(page,await context.newCDPSession(page),false);
    assert.equal(zoom.measured.width,320);
    await door.click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    for (const part of [field,pad.getByRole("button",{name:"Close",exact:true})]) {
      const r=await part.boundingBox();
      assert.ok(r && r.x>=0 && r.width>20 && r.x+r.width<=321,JSON.stringify(r));
    }
    await pad.screenshot({path:join(output,"d41-pad-narrow.png"),animations:"disabled"});
    await page.reload(); await door.click();
    await pad.locator('[data-part="pad-receipt"]').waitFor();
    assert.equal(await pad.locator('[data-part="pad-receipt"]').count(),1);
    const evidence={actualLostReply:true,idempotent:true,draftUnchanged:true,count:1,zoom};
    await writeFile(join(output,"d41-pad.json"),JSON.stringify(evidence,null,2));
  } finally { await context.close(); }
}
