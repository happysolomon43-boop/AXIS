import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

const base="http://localhost:4173";
const part=(p,name)=>p.locator(`[data-part="${name}"]`);
const btn=(p,name)=>p.getByRole("button",{name,exact:true});
const bodyText=r=>JSON.parse(r.body).content;
function deferred() {
  let resolve;
  const promise=new Promise(r=>{resolve=r;});
  return {promise,resolve};
}
async function eventual(page,predicate,timeout=12000) {
  const start=Date.now();
  while(Date.now()-start<timeout) {
    if(await predicate()) return;
    await page.waitForTimeout(80);
  }
  assert.fail("expected device state did not settle");
}
async function copies(page,chapter) {
  return page.evaluate(async chapter=>{
    const exists=(await indexedDB.databases()).some(r=>r.name==="axis-device-draft-v1");
    if(!exists) return [];
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open("axis-device-draft-v1");
      request.onerror=()=>reject(new Error("device DB open failed"));
      request.onsuccess=()=>{
        const db=request.result;
        const tx=db.transaction("drafts","readonly");
        const rows=tx.objectStore("drafts").getAll();
        tx.oncomplete=()=>{
          db.close();
          resolve(rows.result.filter(r=>r.scope[3]===chapter));
        };
        tx.onabort=()=>{db.close();reject(new Error("device DB transaction failed"));};
      };
    });
  },chapter);
}
async function selectChapter(page,book,chapter) {
  const group=page.locator(`[data-book-id="${book}"]`);
  const toggle=part(group,"book-toggle");
  if(await toggle.getAttribute("aria-expanded")==="false") await toggle.click();
  await part(group.locator(`[data-chapter-id="${chapter}"]`),"chapter-open").press("Enter");
  await part(page,"editor").waitFor();
}
async function append(page,text) {
  const editor=part(page,"editor");
  await editor.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(text);
  await eventual(page,async()=> (await editor.textContent()).endsWith(text));
}

export async function verifyD42DeviceDraft({browser,output,series,bookId,chapterId,desktopZoom,prepareDesktop}) {
  const context=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
  await context.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
  const a=await context.newPage(), b=await context.newPage();
  const draftUrl=base+"/api/chapters/"+chapterId+"/draft";
  const stateUrl=base+"/api/chapters/"+chapterId+"/working-state?view=editor-lineage";
  const allowReply=deferred(), committedA=deferred(), secondCommit=deferred();
  const tokens={a:" D42-A",b:" D42-B",c:" D42-C",ime:" D42-IME"};
  const routeLog=[];
  const owners={"X-Axis-User":"usr_aa"};
  let aCount=0, recoveryNetworkWrites=0;
  const abort=route=>route.abort("failed");
  const fail=route=>route.fulfill({status:503,contentType:"application/json",body:'{"error":{"code":"test_only","message":"fixture only","details":null}}'});
  try {
    for(const p of [a,b]) {
      p.on("dialog",dialog=>void dialog.accept());
      await p.goto(base+"/");
      await prepareDesktop(p);
      await selectChapter(p,bookId,chapterId);
    }
    await a.route(draftUrl,async route=>{
      if(route.request().method()!=="PUT") return route.continue();
      const attempt=++aCount, text=route.request().postDataJSON().content;
      routeLog.push([attempt,text.endsWith(tokens.a),text.endsWith(tokens.c)]);
      if(attempt===1) {
        const server=await route.fetch({maxRetries:0});
        assert.equal(server.status(),200);
        committedA.resolve();
        await allowReply.promise;
        return route.fulfill({response:server});
      }
      if(attempt===2) {
        const server=await route.fetch({maxRetries:0});
        assert.equal(server.status(),200);
        secondCommit.resolve();
        return abort(route);
      }
      return fail(route);
    });
    await b.route(draftUrl,async route=>route.request().method()==="PUT"?fail(route):route.continue());

    await append(a,tokens.a);
    await eventual(a,async()=>(await copies(a,chapterId)).some(r=>bodyText(r).endsWith(tokens.a)));
    await Promise.race([committedA.promise,a.waitForTimeout(12500).then(()=>assert.fail("first actual save wasn't admitted"))]);
    await append(b,tokens.b);
    await append(a,tokens.c);
    await eventual(a,async()=>{
      const rows=await copies(a,chapterId);
      return rows.length===2&&rows.some(r=>bodyText(r).endsWith(tokens.b))&&rows.some(r=>bodyText(r).endsWith(tokens.c));
    });
    allowReply.resolve();
    await Promise.race([secondCommit.promise,a.waitForTimeout(12500).then(()=>assert.fail("actual dropped-reply save wasn't committed"))]);
    const risk=part(a,"device-draft-risk");
    await risk.getByText("A copy is kept in this browser.",{exact:false}).waitFor();
    const seen=await copies(a,chapterId);
    assert.equal(seen.length,2);
    assert.ok(seen.some(r=>bodyText(r).endsWith(tokens.c)) && seen.some(r=>bodyText(r).endsWith(tokens.b)));
    assert.notEqual(seen[0].episode,seen[1].episode);
    assert.deepEqual(routeLog.slice(0,2),[[1,true,false],[2,false,true]]);
    const head=await fetch(stateUrl,{headers:owners}).then(r=>r.json());
    assert.ok(head.draft.content.endsWith(tokens.c));
    await risk.screenshot({path:join(output,"d42-device-risk-desktop.png"),animations:"disabled"});

    // Actual browser refuses this IndexedDB operation: there is no successful
    // transaction to confuse for durable storage and the real copy fallback is reachable.
    const refused=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
    await refused.addInitScript(id=>{
      localStorage.setItem("axis.lastSeriesId",id);
      IDBFactory.prototype.open=function(){throw new DOMException("fixture only","QuotaExceededError");};
      Object.defineProperty(Navigator.prototype,"clipboard",{ configurable:true,get:()=>({writeText:()=>Promise.reject(new Error("fixture refused"))}) });
    },series);
    try {
      const q=await refused.newPage();
      await q.goto(base+"/"); await prepareDesktop(q); await selectChapter(q,bookId,chapterId);
      await q.route(draftUrl,route=>route.request().method()==="PUT"?fail(route):route.continue());
      await append(q," D42-REFUSED");
      const qRisk=part(q,"device-draft-risk");
      await qRisk.getByText("The latest text is only in this window.",{exact:false}).waitFor();
      assert.equal(await qRisk.getAttribute("data-kept"),"false");
      await btn(qRisk,"Copy chapter").click();
      const manual=qRisk.getByLabel("Copy chapter text",{exact:true});
      assert.ok((await manual.inputValue()).endsWith(" D42-REFUSED"));
      assert.equal(await manual.evaluate(el=>el===document.activeElement && el.selectionStart===0 && el.selectionEnd===el.value.length),true);
      await qRisk.screenshot({path:join(output,"d42-device-unkept-desktop.png"),animations:"disabled"});
    } finally { await refused.close(); }

    // Restore only display access to the exact owned chapter after reopening;
    // the visible Draft stays the authoritative server text.
    await b.close(); await a.close();
    const reopened=await context.newPage();
    reopened.on("request",req=>{if(req.url().includes("/api/")&&req.method()!=="GET") recoveryNetworkWrites++;});
    await reopened.goto(base+"/"); await prepareDesktop(reopened);
    await selectChapter(reopened,bookId,chapterId);
    const door=btn(reopened,"Recover a device copy");
    await door.click();
    const group=reopened.getByRole("region",{name:"Copies in this browser",exact:true});
    const choices=group.getByRole("listitem");
    await eventual(reopened,async()=>await choices.count()===2);
    const recovered=[];
    for(let i=0;i<2;i++){
      await choices.nth(i).getByRole("button").click();
      recovered.push(await group.getByLabel("Device copy text",{exact:true}).inputValue());
    }
    assert.ok(recovered.some(v=>v.endsWith(tokens.b))&&recovered.some(v=>v.endsWith(tokens.c)));
    assert.ok((await part(reopened,"editor").textContent()).endsWith(tokens.c));
    assert.equal(recoveryNetworkWrites,0);
    const zoom=await desktopZoom(reopened,await context.newCDPSession(reopened),false);
    assert.equal(zoom.measured.width,320);
    assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const area=group.getByLabel("Device copy text",{exact:true});
    const box=await area.boundingBox();
    assert.ok(box&&box.x>=-1&&box.x+box.width<=321,JSON.stringify(box));
    await group.screenshot({path:join(output,"d42-device-recovery-narrow.png"),animations:"disabled"});
    await area.press("Escape");
    assert.equal(await door.evaluate(el=>el===document.activeElement),true);
    assert.equal(recoveryNetworkWrites,0);

    const composer=await browser.newContext({viewport:null,locale:"en-US",reducedMotion:"reduce"});
    await composer.addInitScript(id=>localStorage.setItem("axis.lastSeriesId",id),series);
    try {
      const ime=await composer.newPage();
      await ime.goto(base+"/"); await prepareDesktop(ime);
      await selectChapter(ime,bookId,chapterId);
      await ime.route(draftUrl,route=>route.request().method()==="PUT"?fail(route):route.continue());
      const editor=part(ime,"editor");
      await editor.focus(); await ime.keyboard.press("Control+End");
      await editor.dispatchEvent("compositionstart",{data:""});
      await ime.keyboard.insertText(tokens.ime);
      await ime.waitForTimeout(300);
      assert.equal((await copies(ime,chapterId)).length,0);
      await editor.dispatchEvent("compositionend",{data:tokens.ime});
      await eventual(ime,async()=>(await copies(ime,chapterId)).some(r=>bodyText(r).endsWith(tokens.ime)));
    } finally { await composer.close(); }

    // Same origin and same old IDB data, but a fresh real foreign API response
    // must not admit either local row or leak its contents.
    const foreign=await context.newPage();
    await foreign.route(stateUrl,async route=>{
      const response=await route.fetch({headers:{...route.request().headers(),"X-Axis-User":"usr_bb"}});
      assert.equal(response.status(),404);
      await route.fulfill({response});
    });
    await foreign.goto(base+"/"); await prepareDesktop(foreign);
    const opener=part(foreign.locator(`[data-chapter-id="${chapterId}"]`),"chapter-open");
    const toggle=part(foreign.locator(`[data-book-id="${bookId}"]`),"book-toggle");
    if(await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
    await opener.press("Enter");
    await foreign.locator('[data-surface="draft"][data-state="failed"]').waitFor();
    assert.equal(await btn(foreign,"Recover a device copy").count(),0);
    assert.equal(await foreign.getByLabel("Device copy text",{exact:true}).count(),0);

    await writeFile(join(output,"d42-device-draft.json"),JSON.stringify({
      actualLostReply:true, exactDelayedAck:true, copiesAfterReload:2, foreignRefused:true,
      localStorageFailure:true, manualCopy:true, imeFinalizedOnly:true, recoveryNetworkWrites, zoom,
    },null,2));
  } finally { allowReply.resolve(); await context.close(); }
}
