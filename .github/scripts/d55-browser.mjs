import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request, withPreview, writeGuard } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const part = (page, name) => page.locator('[data-surface="draft"] [data-part="' + name + '"]');
const focusIs = locator => locator.evaluate(node => node === document.activeElement);
const compose = (cdp, text) => cdp.send("Input.imeSetComposition", {
  text, selectionStart: text.length, selectionEnd: text.length,
});
const commitsWith = async (page, cdp, station, text) => {
  const start = await page.evaluate(() => window.axisD55Trace.length);
  await cdp.send("Input.insertText", { text });
  await page.waitForFunction(({ station, text, start }) => window.axisD55Trace.slice(start).some(event =>
    event.station === station && event.type === "compositionend" && event.data === text),
    { station, text, start }, {timeout: 8000}).catch(async error => { console.log("D55 CDP diagnosis",JSON.stringify(await page.evaluate(() => ({ events: window.axisD55Trace.slice(-34), scripted: window.axisD55JSEnds, input: document.querySelector("[data-part=snapshot-name]")?.value })),null,2)); throw error; });
  const ends=await page.evaluate(({start,station}) => ({events:window.axisD55Trace.slice(start).filter(e=>e.station===station&&e.type==="compositionend"),scripted:window.axisD55JSEnds}),{start,station});
  console.log("D55 CDP end observation",JSON.stringify({station,...ends}));
  assert.equal(ends.scripted,0,"No page-script compositionend dispatch permitted");
};

// Insert this helper after commitsWith; import writeGuard from preview-smoke.mjs.
async function explicitActions({ context, scope, freshChapter }) {
  const evidence = [];
  for (const spec of [
    { label: "Save", control: "save", operation: "versions" },
    { label: "Send", control: "send", operation: "send", source: "send" },
    { label: "Reupload", control: "send", operation: "send", source: "reupload" },
    { label: "Keep mine known", control: "keep-mine", operation: "keep-mine", known: true },
    { label: "Default Snapshot", control: null, operation: "snapshots" },
    { label: "Keep mine missing", control: "keep-mine", operation: "keep-mine", known: false },
  ]) {
    const { chapter, version } = await freshChapter("Fixture original.");
    const path = "/api/chapters/" + chapter.id;
    if (spec.source === "reupload") {
      const first = await request(3, "POST", "/chapters/" + chapter.id + "/send", 201, {
        parent_version: version.id, content: "Fixture original.", ...writeGuard(version.id),
      });
      assert.equal(first.version.source, "send");
    }
    const page = await context.newPage();
    try {
      const cdp = await context.newCDPSession(page);
      const traffic = [];
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname.startsWith(path + "/")) traffic.push({
          method: req.method(), path: url.pathname.slice(path.length) + url.search,
          body: req.postDataJSON(),
        });
      });
      await page.goto("http://localhost:4173/");
      await page.locator('[data-chapter-id="' + chapter.id + '"] [data-part=chapter-open]').press("Enter");
      const editor = part(page, "editor");
      await editor.waitFor();
      await editor.focus();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" Changed ");
      if (spec.known !== undefined) {
        await page.route("**" + path + "/versions", route => route.fulfill({
          status: 409, json: { error: { code: "conflict", message: "Fixture conflict",
            details: spec.known ? { reason: "version", current_version: version.id, current_revision: 0 } : null } },
        }), { times: 1 });
        await part(page, "save").dispatchEvent("click");
        await part(page, "conflict").waitFor();
        await editor.focus();
      }
      if (spec.control) assert.equal(await part(page, spec.control).getAttribute("aria-disabled"), "false");
      const observedFrom = traffic.length;
      const noWrite = () => assert.deepEqual(traffic.slice(observedFrom), [], spec.label + " refused no transport");
      const shouldKeepConflict = spec.known !== undefined;
      const snapshotForm = part(page, "snapshot-form");
      const act = async (during) => {
        if (spec.control) await part(page, spec.control).dispatchEvent("click");
        else if (during) {
          for (const composing of [true, false]) {
            assert.equal(await editor.evaluate((el, isComposing) => el.dispatchEvent(new KeyboardEvent("keydown", {
              code: "KeyS", key: "s", ctrlKey: true, isComposing, bubbles: true, cancelable: true,
            })), composing), true);
          }
        }
        else await page.keyboard.press("Control+s");
      };
      await compose(cdp, "中");
      await page.waitForFunction(() => window.axisD55Trace.some(event =>
        event.station === "editor" && event.type === "compositionupdate" && event.trusted && event.data === "中"));
      await act(true);
      noWrite();
      assert.ok(await focusIs(editor));
      assert.equal(await snapshotForm.count(), 0);
      assert.equal(await part(page, "conflict").isVisible(), shouldKeepConflict);
      await commitsWith(page, cdp, "editor", "中文");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok((await editor.textContent()).endsWith("中文"));
      noWrite();
      if (spec.known === false) {
        const working = page.waitForResponse(res => res.request().method() === "GET" &&
          new URL(res.url()).pathname === path + "/working-state" &&
          new URL(res.url()).search === "?view=editor-lineage");
        await act(false);
        assert.equal((await working).status(), 200);
        await page.waitForFunction(() => document.querySelector('[data-part="keep-mine"]')?.getAttribute("aria-disabled") === "false");
        assert.deepEqual(traffic.slice(observedFrom), [{ method: "GET", path: "/working-state?view=editor-lineage", body: null }]);
      }
      const response = page.waitForResponse(res => res.request().method() === "POST" &&
        new URL(res.url()).pathname === path + "/" + spec.operation);
      await act(false);
      const result = await response;
      assert.equal(result.status(), 201);
      if (spec.source) assert.equal((await result.json()).version.source, spec.source);
      const observed = traffic.slice(observedFrom);
      assert.deepEqual(observed.map(r => [r.method, r.path]), [
        ...(spec.known === false ? [["GET", "/working-state?view=editor-lineage"]] : []),
        ["POST", "/" + spec.operation],
      ]);
      assert.match(observed.at(-1).body.content, /中文$/);
      if (spec.operation === "snapshots") assert.ok(!Object.hasOwn(observed.at(-1).body, "name"));
      evidence.push({ name: spec.label, operation: observed.map(({method,path}) => [method,path]),
        afterCommit: "No automatic explicit action", nativeEditorUpdates: true, activationDuring: "synthetic labelled stimulus",
        browserEvents: await page.evaluate(() => window.axisD55Trace),
        browserActivation: "CDP candidate/end, fresh settled control, separately labeled synthetic refusal" });
    } finally {
      await page.close();
    }
  }
  return evidence;
}
// Call before the main context is closed as:
// const explicitEvidence = await explicitActions({ context, scope, freshChapter });
// Add explicitEvidence to the existing JSON artifact.

// Reuses copies(), focusIs(), compose() and commitsWith() from the D55 module.
function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}
async function until(page, predicate, message) {
  for (let i = 0; i < 160; i += 1) {
    const value = await predicate();
    if (value) return value;
    await page.waitForTimeout(50);
  }
  assert.fail(message);
}
async function olderReplies({ context, freshChapter }) {
  const evidence = [];
  for (const returns413 of [false, true]) {
    const { chapter } = await freshChapter("Older baseline.");
    const suffix = "/api/chapters/" + chapter.id;
    const page = await context.newPage();
    const waitReply = gate();
    const startReply = gate();
    let routeError;
    let putCount = 0;
    const transport = [];
    try {
      await page.clock.install();
      const cdp = await context.newCDPSession(page);
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname.startsWith(suffix + "/")) transport.push({
          method: req.method(), path: url.pathname.slice(suffix.length) + url.search, body: req.postDataJSON(),
        });
      });
      await page.route("**" + suffix + "/draft", async route => {
        if (route.request().method() !== "PUT") return route.continue();
        try {
          putCount += 1;
          if (returns413 && putCount === 1) return route.fulfill({
            status: 503, json: { error: { code: "test_unavailable", message: "Fixture unavailable.", details: null } },
          });
          assert.equal(putCount, returns413 ? 2 : 1);
          const response = returns413 ? null : await route.fetch({ maxRetries: 0 });
          if (response) assert.equal(response.status(), 200);
          startReply.release();
          await waitReply.promise;
          if (response) return route.fulfill({ response });
          return route.fulfill({ status: 413,
            json: { error: { code: "payload_too_large", message: "Fixture definite rejection.", details: null } } });
        } catch (error) {
          routeError = error;
          startReply.release();
          await route.abort("failed");
        }
      });
      await page.goto("http://localhost:4173/");
      await page.locator('[data-chapter-id="' + chapter.id + '"] [data-part=chapter-open]').press("Enter");
      const editor = part(page, "editor");
      const risk = part(page, "device-draft-risk");
      await editor.waitFor();
      await editor.focus();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" P");
      const kept = await until(page, async () => (await copies(page, chapter.id)).find(row =>
        JSON.parse(row.body).content === "Older baseline. P"), "Timed out waiting for exact kept P");
      if (returns413) {
        await risk.getByText("A copy is kept in this browser.", { exact: false }).waitFor();
        await page.clock.fastForward(31000);
      }
      await Promise.race([startReply.promise, page.waitForTimeout(11000).then(() => assert.fail("P response never reached fixture"))]);
      assert.ifError(routeError);
      const puts = () => transport.filter(t => t.method === "PUT");
      const previousPut = puts().at(-1);
      assert.deepEqual(JSON.parse(kept.body), previousPut.body);
      if (returns413) assert.deepEqual(puts()[0].body, previousPut.body, "Retry must carry exact P");
      await compose(cdp, "候");
      await page.waitForFunction(() => window.axisD55Trace.some(event =>
        event.station === "editor" && event.type === "compositionupdate" && event.trusted && event.data === "候"));
      assert.ok((await editor.textContent()).endsWith("P候"));
      const cursor = transport.length;
      const ack = page.waitForResponse(res => res.request().method() === "PUT" && new URL(res.url()).pathname === suffix + "/draft");
      waitReply.release();
      assert.equal((await ack).status(), returns413 ? 413 : 200);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await focusIs(editor));
      assert.deepEqual(transport.slice(cursor), []);
      assert.ok((await copies(page, chapter.id)).every(row => row.body === kept.body), "Unsettled Q was never recorded");
      let riskAfterReply = null;
      if (returns413) {
        assert.ok(await risk.isVisible(), "Finalized P risk survives when newer Q is unsettled");
        await risk.getByText("A copy is kept in this browser.", { exact: false }).waitFor();
        riskAfterReply = await part(page, "device-draft-risk-note").textContent();
        assert.deepEqual(await copies(page, chapter.id), [kept]);
        await part(page, "save").dispatchEvent("click");
        assert.notEqual(await part(page, "status").textContent(), "Finish composing, then try again.");
        const from = await page.evaluate(() => window.axisD55Trace.length);
        await compose(cdp, "");
        await page.waitForFunction(from => window.axisD55Trace.slice(from).some(event =>
          event.station === "editor" && event.type === "compositionend"), from);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await editor.textContent(), "Older baseline. P");
        await page.clock.fastForward(35000);
        assert.equal(puts().length, 2, "Exact rejected P is held rather than retried");
      } else {
        const server = await request(4, "GET", "/chapters/" + chapter.id + "/working-state?view=editor-lineage", 200);
        assert.equal(server.draft.content, previousPut.body.content);
        assert.deepEqual(server.editor_document, previousPut.body.editor_document);
        assert.deepEqual(server.paragraph_lineage, previousPut.body.paragraph_lineage.length === 0 ? null : previousPut.body.paragraph_lineage);
        assert.equal(puts().length, 1);
      }
      evidence.push({ case: returns413 ? "definite 413" : "exact older success",
        held: JSON.parse(kept.body), captured: previousPut.body, transport: transport.slice(cursor),
        focus: "editor", fulfilledStatus: returns413 ? 413 : 200, emittedPUTs: puts().length, riskAfterReply,
        browserEvents: await page.evaluate(() => window.axisD55Trace) });
    } finally {
      waitReply.release();
      await page.close();
    }
  }
  return evidence;
}
async function staleScope({ context, freshChapter }) {
  const a = (await freshChapter("Persisted exact A.")).chapter;
  const b = (await freshChapter("Persisted exact B.")).chapter;
  const page = await context.newPage();
  const statePath = "/chapters/" + a.id + "/working-state?view=editor-lineage";
  const before = await request(5, "GET", statePath, 200);
  try {
    await page.addInitScript(() => {
      const set = window.setTimeout;
      window.__d55Arm = false;
      window.__d55Stale = null;
      window.setTimeout = function(callback, delay, ...args) {
        if (window.__d55Arm && typeof callback === "function" && delay >= 1900 && delay <= 2000) {
          window.__d55Arm = false;
          window.__d55Stale = () => callback(...args);
        }
        return Reflect.apply(set, this, [callback, delay, ...args]);
      };
    });
    const puts = [];
    page.on("request", req => {
      const match = new URL(req.url()).pathname.match(/\/api\/chapters\/([^/]+)\/draft$/);
      if (match && req.method() === "PUT") puts.push({ chapter: match[1], body: req.postDataJSON() });
    });
    const select = async chapter => {
      await page.locator('[data-chapter-id="' + chapter.id + '"] [data-part=chapter-open]').press("Enter");
      await part(page, "editor").waitFor();
    };
    await page.goto("http://localhost:4173/");
    await select(a);
    const editor = part(page, "editor");
    await editor.focus();
    await page.keyboard.press("End");
    await page.evaluate(() => { window.__d55Arm = true; });
    await page.keyboard.insertText(" candidate A");
    await page.waitForFunction(() => typeof window.__d55Stale === "function");
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelector('[data-surface="draft"]')?.dataset.state === "clean");
    assert.equal(await editor.textContent(), "Persisted exact A.");
    await select(b);
    assert.equal(await editor.textContent(), "Persisted exact B.");
    await page.evaluate(() => window.__d55Stale());
    assert.deepEqual(puts, []);
    const bPut = page.waitForResponse(resp => resp.request().method() === "PUT" &&
      new URL(resp.url()).pathname === "/api/chapters/" + b.id + "/draft");
    await editor.focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" candidate B");
    assert.equal((await bPut).status(), 200);
    assert.deepEqual(puts.map(p => p.chapter), [b.id]);
    assert.equal(puts[0].body.content, "Persisted exact B. candidate B");
    const after = await request(6, "GET", statePath, 200);
    assert.deepEqual(after, before);
    return { holdsExactly: true, aWrites: 0, bWrites: 1, persistedA: after,
      timerStimulus: "synthetic fixture replay of real scheduled callback" };
  } finally {
    await page.close();
  }
}
// Within main before context.close(): const priorReplyEvidence = await olderReplies({ context, freshChapter });
// Then const staleScopeEvidence = await staleScope({ context, freshChapter }); and add both to JSON.

// Candidate-only browser drawing companion: import into d55-browser.mjs or inline before its main.
async function drawingMatrix({ browser, scope, freshChapter }) {
  const rows = [];
  const colors = (value) => {
    const values = String(value).match(/\d+(?:\.\d+)?/g);
    if (!values || values.length < 3 || (!value.startsWith("rgb") && !value.startsWith("color(srgb"))) return null;
    return values.slice(0,3).map(Number).map(x => value.startsWith("color(srgb") ? x : x / 255);
  };
  const luminance = rgb => rgb.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
    .reduce((a, x, i) => a + x * [.2126,.7152,.0722][i], 0);
  const ratio = (fg, bg) => {
    const a = colors(fg), b = colors(bg);
    if (!a || !b) return null;
    const [lo, hi] = [luminance(a), luminance(b)].sort((x,y) => x-y);
    return (hi + .05) / (lo + .05);
  };
  const makeRow = async (page, flags) => ({
    ...flags,
    ...await page.evaluate(() => {
      const surface = document.querySelector('[data-surface="draft"]');
      const rail = surface.querySelector('p.ax-draft-status[data-part="status"]');
      const risk = surface.querySelector('[data-part="device-draft-risk-note"]');
      const editor = surface.querySelector('[data-part="editor"]');
      const fill = (node) => {
        for (let el = node; el; el = el.parentElement) {
          const bg = getComputedStyle(el).backgroundColor;
          if (bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") return bg;
        }
        return null;
      };
      const selected = n => {
        if (!n) return null;
        const s = getComputedStyle(n), r = n.getBoundingClientRect(), range = document.createRange();
        range.selectNodeContents(n);
        const text = range.getBoundingClientRect();
        return { role: n.getAttribute("role"), text: n.textContent.trim(), display:s.display, minBlock:s.minBlockSize,
          paddingStart:s.paddingInlineStart, paddingEnd:s.paddingInlineEnd, animation:s.animationName,
          duration:s.transitionDuration, foreground:s.color, background:fill(n), overflowX:n.scrollWidth > n.clientWidth + 1,
          contained: text.width === 0 || (text.left >= r.left - 1 && text.right <= r.right + 1 && text.bottom <= r.bottom + 1) };
      };
      return { active: document.activeElement === editor, direction: getComputedStyle(rail).direction,
        coarseActual: matchMedia("(pointer: coarse)").matches, forcedActual: matchMedia("(forced-colors: active)").matches,
        reducedActual: matchMedia("(prefers-reduced-motion: reduce)").matches, documentOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        railCount:surface.querySelectorAll('p.ax-draft-status[data-part="status"][role="status"]').length,
        rail:selected(rail), risk:selected(risk), alertCount:surface.querySelectorAll('[role=alert]').length,
        order:[...surface.querySelectorAll('[data-part="snapshot"],[data-part="save"],[data-part="send"],[data-part="status"],[data-part="device-draft-risk-note"],[data-part="editor"]')].map(n=>n.dataset.part),
        controls:[...surface.querySelectorAll('[data-part="snapshot"],[data-part="save"],[data-part="send"]')].map(n => {
          const box = n.getBoundingClientRect(); return [n.dataset.part,box.width,box.height,n.tabIndex];
        }) };
    }),
  });
  for (const coarse of [false, true]) {
    const { chapter } = await freshChapter("Drawing fixture.");
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, hasTouch: coarse });
    try {
      await context.addInitScript(id => { localStorage.setItem("axis.lastSeriesId", id); window.axisD55Trace = [];
        window.axisD55JSEnds = 0;
        const base = EventTarget.prototype.dispatchEvent;
        EventTarget.prototype.dispatchEvent = function(event) {
          if (event.type === "compositionend") window.axisD55JSEnds += 1;
          return Reflect.apply(base, this, [event]);
        };
        for (const type of ["compositionupdate","compositionend"])
          document.addEventListener(type, event => {
            if (event.target.closest?.('[data-part="editor"]')) window.axisD55Trace.push({
              station: "editor", type, data: event.data, trusted: event.isTrusted,
            });
          }, true);
      }, scope.series.id);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const requests = [];
      const target = "/api/chapters/" + chapter.id;
      page.on("request", req => {
        if (new URL(req.url()).pathname.startsWith(target + "/") && req.method() !== "GET") requests.push(req.method());
      });
      await page.route("**" + target + "/draft", route => route.fulfill({
        status: 503, json: { error: { code:"test_unavailable", message:"Drawing fixture refusal.", details:null } },
      }));
      await page.goto("http://localhost:4173/");
      await page.locator('[data-chapter-id="' + chapter.id + '"] [data-part=chapter-open]').press("Enter");
      const editor = part(page, "editor");
      const save = part(page, "save");
      await editor.waitFor();
      await editor.focus();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" Changed ");
      const draw = async phase => {
        for (const heavy of [false,true]) {
          await page.emulateMedia({ reducedMotion:heavy ? "reduce" : "no-preference", forcedColors:heavy ? "active" : "none" });
          await page.evaluate(heavy => {
            document.documentElement.dir = heavy ? "rtl" : "ltr";
            document.documentElement.style.fontSize = heavy ? "200%" : "";
          }, heavy);
          for (const width of [320,767,768,1024,1360]) {
            await page.setViewportSize({ width,height:900 });
            for (const theme of ["light","dark","sepia"]) for (const profile of ["literary","modern","warm"]) {
              await page.evaluate(({theme,profile}) => {
                document.documentElement.dataset.theme = theme;
                document.querySelector(".ax-leaf").dataset.profile = profile;
              }, { theme, profile });
              const row = await makeRow(page, { phase, coarse, heavy, width, theme, profile });
              try {
              assert.ok(row.active);
              assert.equal(row.documentOverflow, false);
              for (const [, width, height, tab] of row.controls) {
                assert.ok(width >= (coarse ? 44 : 32) && height >= (coarse ? 44 : 32) && tab >= 0);
              }
              assert.equal(row.railCount,1);
              assert.equal(row.coarseActual,coarse);
              assert.equal(row.forcedActual,heavy);
              assert.equal(row.reducedActual,heavy);
              assert.equal(row.direction,heavy ? "rtl" : "ltr");
              assert.equal(row.rail.role,"status");
              assert.equal(row.rail.animation,"none");
              assert.equal(row.rail.duration,"0s");
              assert.deepEqual(row.order, phase === "quiet" ? ["snapshot","save","send","status","editor"] :
                ["snapshot","save","send","status","device-draft-risk-note","editor"]);
              assert.ok(row.rail.contained && !row.rail.overflowX);
              assert.equal(row.alertCount,0);
              const display = phase === "quiet" ? row.rail : row.risk;
              if (!heavy) {
                row.textContrast = ratio(display.foreground,display.background);
                assert.ok(row.textContrast !== null && row.textContrast >= 4.5);
              }
              if (phase === "quiet") {
                assert.equal(row.rail.text,"Finish composing, then try again.");
                assert.equal(row.risk,null);
                if (!heavy) {
                  assert.equal(row.rail.paddingStart,"24px");
                  assert.equal(row.rail.paddingEnd,"24px");
                  assert.equal(row.rail.minBlock,"28px");
                }
              } else {
                assert.notEqual(row.rail.text,"Finish composing, then try again.");
                assert.equal(row.risk.role,"status");
                assert.match(row.risk.text,/A copy is kept in this browser/);
                assert.ok(row.risk.contained && !row.risk.overflowX);
              }
              rows.push(row);
              } catch (e) { console.log("D55 failed drawing row",JSON.stringify(row)); throw e; }
            }
          }
        }
      };
      await compose(cdp, "中");
      await page.waitForFunction(() => window.axisD55Trace.some(event => event.type === "compositionupdate" && event.trusted));
      await save.dispatchEvent("click");
      await draw("quiet");
      assert.deepEqual(requests, []);
      await commitsWith(page, cdp, "editor", "中文");
      await part(page, "device-draft-risk").getByText("A copy is kept in this browser.", { exact:false }).waitFor();
      await compose(cdp, "候");
      await page.waitForFunction(() => window.axisD55Trace.some(event => event.type === "compositionupdate" && event.trusted && event.data === "候"));
      await save.dispatchEvent("click");
      await draw("risk");
      assert.deepEqual(requests, ["PUT"]);
    } finally { await context.close(); }
  }
  return rows;
}
// Call const drawingEvidence = await drawingMatrix({ browser, scope, freshChapter });
// Include drawingEvidence in the reported JSON artifact. Existing D14 independently covers Snapshot computed rendering/keyboard.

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

// Add to d55-browser.mjs alongside drawingMatrix; use the existing gate(), part(), compose(), focusIs(), commitsWith().
async function snapshotDrawingMatrix({ browser, scope, freshChapter }) {
  const evidence = [];
  const flags = (coarse) => [
    ...[320,767,768,1024,1360].flatMap((width, i) => [false,true].map(stress => ({
      coarse,width,stress,theme:["light","dark","sepia"][i%3],profile:["literary","modern","warm"][(i+(stress?1:0))%3],
    }))),
    ...["light","dark","sepia"].flatMap(theme => ["literary","modern","warm"].map(profile =>
      ({ coarse,width:1024,stress:false,theme,profile }))),
  ];
  const colour = (value) => (value.match(/\d+(?:\.\d+)?/g) ?? []).slice(0,3).map(Number)
    .map(n => value.startsWith("color(srgb") ? n : n/255);
  const contrast = (a,b) => {
    const l = (v) => colour(v).map(n => n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4)
      .reduce((s,n,i) => s+n*[.2126,.7152,.0722][i],0);
    const [lo,hi] = [l(a),l(b)].sort((x,y)=>x-y);
    return (hi+.05)/(lo+.05);
  };
  for (const coarse of [false,true]) {
    const { chapter } = await freshChapter("Native Snapshot drawing fixture.");
    const browserContext = await browser.newContext({viewport:{width:1024,height:900},hasTouch:coarse});
    const postGate = gate(), manualGate = gate();
    try {
      await browserContext.addInitScript(id => {
        localStorage.setItem("axis.lastSeriesId",id);
        window.axisD55Trace = []; window.axisD55JSEnds = 0;
        const dispatch = EventTarget.prototype.dispatchEvent;
        EventTarget.prototype.dispatchEvent = function(event) {
          if (event.type === "compositionend") window.axisD55JSEnds += 1;
          return Reflect.apply(dispatch,this,[event]);
        };
        for (const type of ["compositionstart","compositionupdate","compositionend","input","focusin","keydown"])
          document.addEventListener(type,event=>{
            const target = event.target.closest?.('[data-part="snapshot-name"]');
            if (target) window.axisD55Trace.push({station:"name",type,data:event.data??null,
              trusted:event.isTrusted,key:event.key??null,composing:event.isComposing??null});
          },true);
      },scope.series.id);
      const page = await browserContext.newPage();
      const cdp = await browserContext.newCDPSession(page);
      const target = "/api/chapters/"+chapter.id+"/snapshots";
      const paths=[];
      let postId = "";
      await page.route("**"+target, async route => {
        assert.equal(route.request().method(),"POST");
        const count = paths.push("POST");
        if (count === 1) {
          await postGate.promise;
          return route.fulfill({status:400,json:{error:{code:"validation_failed",message:"Fixture invalid name.",
            details:{errors:[{path:"/name",message:"invalid"}]}}}});
        }
        assert.equal(count,2);
        postId = route.request().postDataJSON().request_id;
        return route.fulfill({status:500,json:{error:{code:"internal",message:"Fixture unconfirmed.",details:null}}});
      });
      await page.route("**"+target+"/*", async route => {
        assert.equal(route.request().method(),"GET");
        assert.equal(new URL(route.request().url()).pathname,target+"/"+postId);
        const count=paths.push("GET");
        if(count===4) await manualGate.promise;
        return route.fulfill({status:200,json:{capture:null}});
      });
      await page.goto("http://localhost:4173/");
      await page.locator('[data-chapter-id="'+chapter.id+'"] [data-part=chapter-open]').press("Enter");
      await part(page,"editor").waitFor();
      const open=part(page,"snapshot"), form=part(page,"snapshot-form"), name=part(page,"snapshot-name");
      const take=part(page,"snapshot-submit"), cancel=part(page,"snapshot-cancel");
      const check=part(page,"snapshot-check-again"), exit=part(page,"snapshot-return");
      const active = () => page.evaluate(()=>document.activeElement?.closest("[data-part]")?.dataset.part ?? null);
      const keys = [];
      async function step(key, expected) {
        await page.keyboard.press(key);
        const found=await active();
        assert.equal(found,expected,key+" focus");
        keys.push([key,found]);
      }
      await open.focus();
      await step("Enter","snapshot-name");
      await step("Tab","snapshot-submit");
      await step("Tab","snapshot-cancel");
      await step("Shift+Tab","snapshot-submit");
      await step("Shift+Tab","snapshot-name");
      await step("Escape","snapshot");
      assert.equal(await form.count(),0);
      await step("Enter","snapshot-name");
      await name.fill("old");
      await page.evaluate(()=>document.fonts.ready);
      // Object identity across baseline, refusal, and subsequent states: no replacement element used for refusal.
      await form.evaluate(node=>{ window.d55SnapshotOriginal = node; });
      const drawing = async (condition,state) => {
        try {
          await page.setViewportSize({width:condition.width,height:900});
          await page.emulateMedia({forcedColors:condition.stress?"active":"none",reducedMotion:condition.stress?"reduce":"no-preference"});
          await page.evaluate(({stress,theme,profile})=>{
            document.documentElement.dir=stress?"rtl":"ltr";
            document.documentElement.style.fontSize=stress?"200%":"";
            document.documentElement.dataset.theme=theme;
            document.querySelector(".ax-leaf").dataset.profile=profile;
          },condition);
          await form.evaluate(async node => { await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); await Promise.all(node.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{}))); });
          const row=await form.evaluate(form=>{
            const draft=form.closest('[data-surface="draft"]');
            const get=n=>draft.querySelector('[data-part="'+n+'"]');
            const field=get("snapshot-name");
            const label=form.querySelector("label");
            const fill=node=>{
              for(let n=node;n;n=n.parentElement){
                const bg=getComputedStyle(n).backgroundColor;
                if(bg!=="transparent"&&bg!=="rgba(0, 0, 0, 0)")return bg;
              }
              return "rgb(255, 255, 255)";
            };
            const anchor=form.getBoundingClientRect();
            const info=node=>{
              if(!node)return null;
              const s=getComputedStyle(node),r=node.getBoundingClientRect();
              return { role:node.getAttribute("role"), ariaDisabled:node.getAttribute("aria-disabled"),text:node.textContent.trim(),
                type:node.getAttribute("type"), bounds:[r.x-anchor.x,r.y-anchor.y,r.width,r.height],
                overflow:node.scrollWidth>node.clientWidth+1, foreground:s.color,background:fill(node),
                border:s.borderTopWidth,borderColour:s.borderTopColor,animation:s.animationName,duration:s.transitionDuration,
                outline:s.outlineWidth,outlineOffset:s.outlineOffset,forced:s.forcedColorAdjust,opacity:s.opacity,
                font:s.fontSize,lineHeight:s.lineHeight,direction:s.direction };
            };
            const nodes={};for(const n of ["snapshot-form","snapshot-name","snapshot-submit","snapshot-cancel","snapshot-status",
              "snapshot-failure","snapshot-check-again","snapshot-return","status","editor-host"]) nodes[n]=info(get(n));
            return { nodes, sameForm:form===window.d55SnapshotOriginal, active:document.activeElement?.dataset.part??null,
              attachedLabel:label.htmlFor===field.id, descriptions:(field.getAttribute("aria-describedby")??"").split(" ").map(id=>!!document.getElementById(id)),
              readonly:field.readOnly,invalid:field.getAttribute("aria-invalid"), alertCount:draft.querySelectorAll('[role="alert"]').length,
              visibleError:!!get("snapshot-failure")?.getClientRects().length,
              regularCount:draft.querySelectorAll('p.ax-draft-status[data-part="status"]').length,
              order:[...draft.querySelectorAll('[data-part="snapshot-form"],[data-part="snapshot-name"],[data-part="snapshot-submit"],[data-part="snapshot-cancel"],[data-part="status"],[data-part="snapshot-status"],[data-part="snapshot-failure"],[data-part="snapshot-check-again"],[data-part="snapshot-return"]')].map(n=>n.dataset.part),
              fieldLabel:label.textContent.trim(), globalOverflow:document.documentElement.scrollWidth>innerWidth+1 };
          });
          const n=row.nodes;
          assert.ok(row.sameForm&&row.attachedLabel&&row.descriptions.every(Boolean));
          assert.ok(!row.globalOverflow&&!n["snapshot-form"].overflow);
          assert.equal(row.regularCount,1);
          assert.equal(n.status.text,"");
          assert.equal(n["snapshot-status"].role,"status");
          assert.equal(row.fieldLabel,"Snapshot name (optional)"); assert.equal(n["snapshot-status"].text,state==="pending"?"Taking snapshot…":state==="manual"?"Checking snapshot…":""); if(state==="error") assert.equal(n["snapshot-failure"].text,"Use a valid name of at most 200 characters."); if(state==="recovery") assert.equal(n["snapshot-failure"].text,"The snapshot could not be confirmed.");
          assert.equal(n["snapshot-name"].direction,"ltr"); // field is dir=auto and controlled values here are Latin/CJK
          assert.equal(n["snapshot-form"].direction,condition.stress?"rtl":"ltr");
          assert.equal(row.readonly,["pending","recovery","manual"].includes(state));
          assert.equal(n["snapshot-name"].opacity,"1");
          assert.equal(row.invalid,state==="error"?"true":null);
          assert.equal(row.alertCount,["error","recovery"].includes(state)?1:0);
          assert.equal(row.visibleError,["error","recovery"].includes(state));
          assert.equal(n["snapshot-form"].border,"1px");
          assert.equal(n["snapshot-name"].border,"1px");
          const recovering=["recovery","manual"].includes(state);
          assert.equal(!!n["snapshot-submit"],!recovering);
          assert.equal(!!n["snapshot-check-again"],recovering);
          if (recovering) {
            assert.equal(n["snapshot-check-again"].ariaDisabled,state==="manual"?"true":"false");
            assert.equal(n["snapshot-return"].ariaDisabled,state==="manual"?"true":"false");
          } else {
            assert.equal(n["snapshot-submit"].type,"button");
            assert.equal(n["snapshot-submit"].ariaDisabled,state==="pending"?"true":"false");
            assert.equal(n["snapshot-cancel"].ariaDisabled,state==="pending"?"true":"false");
          }
          for(const control of ["snapshot-name","snapshot-submit","snapshot-cancel","snapshot-check-again","snapshot-return"]){
            if(!n[control])continue;
            const floor=condition.coarse?44:32;
            assert.ok(n[control].bounds[2]>=floor && n[control].bounds[3]>=floor,control+" target");
            assert.equal(n[control].animation,"none");
            if(condition.stress) assert.equal(n[control].duration,"0s");
          }
          if(!condition.stress) {
            assert.ok(contrast(n["snapshot-name"].foreground,n["snapshot-name"].background)>=4.5);
            assert.ok(contrast(n["snapshot-name"].borderColour,n["snapshot-name"].background)>=3);
          } else assert.equal(n["snapshot-name"].forced,"auto");
          if(["baseline","refused"].includes(state)) assert.equal(row.active,"snapshot-name");
          return {condition,state,...row};
        } catch (e) { console.log("D55 Snapshot drawing failure",JSON.stringify({state,...condition})); throw e; }
      };
      const configs=flags(coarse), baseline=[];
      for(const config of configs)baseline.push(await drawing(config,"baseline"));
      await compose(cdp,"中");
      await page.waitForFunction(()=>window.axisD55Trace.some(e=>e.type==="compositionupdate"&&e.trusted&&e.data==="中"));
      assert.equal(await name.inputValue(),"old中");
      for(const [i,config] of configs.entries()){
        for(const key of ["Enter","Escape"]) assert.equal(await name.evaluate((el,key)=>el.dispatchEvent(new KeyboardEvent("keydown",
          {key,isComposing:true,bubbles:true,cancelable:true})),key),true);
        await take.dispatchEvent("click");
        await form.dispatchEvent("submit",{cancelable:true,bubbles:true});
        const displaced=await drawing(config,"refused");
        const measure=(x)=>Object.fromEntries(Object.entries(x.nodes).map(([k,v])=>[k,v?.bounds??null]));
        assert.deepEqual(displaced.order,baseline[i].order);
        assert.deepEqual(measure(displaced),measure(baseline[i]),"Silent native-name refusal must not shift an existing element");
        assert.deepEqual(displaced.nodes,baseline[i].nodes,"Silent refusal changes no measured drawing signature");
        evidence.push(displaced);
      }
      evidence.push(...baseline);
      assert.deepEqual(paths,[]);
      await commitsWith(page,cdp,"name","中文");
      assert.equal(await name.inputValue(),"old中文");
      await name.fill("Invalid design sample");
      await take.press("Enter");
      await page.waitForFunction(()=>document.querySelector('[data-part="snapshot-name"]')?.readOnly);
      for(const config of configs)evidence.push(await drawing(config,"pending"));
      const during=paths.slice();
      await take.press("Enter"); await cancel.press("Enter");
      await form.dispatchEvent("submit",{cancelable:true,bubbles:true});
      assert.deepEqual(paths,during);
      postGate.release();
      const error=part(page,"snapshot-failure");
      await error.getByText("Use a valid name of at most 200 characters.",{exact:true}).waitFor();
      for(const config of configs)evidence.push(await drawing(config,"error"));
      await name.fill("Unconfirmed design sample");
      await take.press("Enter");
      await check.waitFor();
      for(const config of configs)evidence.push(await drawing(config,"recovery"));
      await check.focus();
      await step("Tab","snapshot-return");
      await step("Shift+Tab","snapshot-check-again");
      await page.keyboard.press("Enter");
      await page.waitForFunction(()=>document.querySelector('[data-part="snapshot-check-again"]')?.getAttribute("aria-disabled")==="true");
      for(const config of configs)evidence.push(await drawing(config,"manual"));
      await page.keyboard.press("Enter");
      assert.deepEqual(paths,["POST","POST","GET","GET"]);
      manualGate.release();
      await page.waitForFunction(()=>document.querySelector('[data-part="snapshot-check-again"]')?.getAttribute("aria-disabled")==="false");
      const browserEvents = await page.evaluate(()=>window.axisD55Trace);
      evidence.push({coarse,keyboard:keys,browserEvents,paths,synthetic:"Refused keyboard ordering/form submit and route outcomes; composition from Chromium CDP",recoveryReturnControl:await exit.getAttribute("aria-disabled")});
    } finally {
      postGate.release(); manualGate.release(); await browserContext.close();
    }
  }
  return evidence;
}


await withPreview(async () => {
  const scope = await request(1, "POST", "/series", 201, { title: "D55 composition acceptance" });
  const freshChapter = content => request(2, "POST", "/books/" + scope.books[0].id + "/chapters", 201, { content });
  const a = await freshChapter("Fixture original.");
  const b = await freshChapter("Other original.");
  const c = await freshChapter("Baseline equal.");
  const browser = await chromium.launch({ headless: true,
    ...(process.env.AXIS_BROWSER_EXECUTABLE ? { executablePath: process.env.AXIS_BROWSER_EXECUTABLE } : {}) });
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
    await context.addInitScript(id => {
      localStorage.setItem("axis.lastSeriesId", id);
      window.axisD55Trace = [];
      window.axisD55JSEnds = 0;
      const originalDispatch = EventTarget.prototype.dispatchEvent;
      EventTarget.prototype.dispatchEvent = function(event) {
        if (event.type === "compositionend") window.axisD55JSEnds++;
        return Reflect.apply(originalDispatch,this,[event]);
      };
      for (const type of ["compositionstart", "compositionupdate", "compositionend", "input", "keydown", "submit", "focusin"]) {
        document.addEventListener(type, event => {
          const station = event.target.closest?.("[data-part=editor]") ? "editor" : event.target.closest?.("[data-part=snapshot-name]") ? "name" :
            event.target.closest?.("[data-part=snapshot-form]") ? "form" : null;
          if (station) window.axisD55Trace.push({ station, type, data: event.data ?? null, key: event.key ?? null,
            composing: event.isComposing ?? null, trusted: event.isTrusted });
        }, true);
      }
    }, scope.series.id);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const writes = [];
    page.on("request", request => {
      const pathname = new URL(request.url()).pathname;
      const match = pathname.match(/\/api\/chapters\/([^/]+)\/(draft|versions|send|keep-mine|snapshots)$/);
      if (match && ["PUT", "POST"].includes(request.method())) writes.push({
        id: match[1], operation: match[2], method: request.method(), body: request.postDataJSON(),
      });
    });
    const open = async id => {
      await page.locator('[data-chapter-id="' + id + '"] [data-part=chapter-open]').press("Enter");
      await part(page, "editor").waitFor();
    };
    await page.goto("http://localhost:4173/");
    await open(a.chapter.id);
    const editor = part(page, "editor");
    let releasePut;
    const heldPut = new Promise(resolve => { releasePut = resolve; });
    await page.route("**/api/chapters/" + a.chapter.id + "/draft", async route => {
      if (route.request().method() === "PUT") await heldPut;
      await route.continue();
    });
    await editor.focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" Draft");
    let preCompositionCopy=[];
    for (let i=0; i<40; i++) {
      preCompositionCopy=await copies(page,a.chapter.id);
      if(preCompositionCopy.length===1)break;
      await page.waitForTimeout(20);
    }
    assert.equal(preCompositionCopy.length,1);
    assert.match(JSON.parse(preCompositionCopy[0].body).content,/ Draft$/);
    await compose(cdp, "中");
    await page.waitForFunction(() => window.axisD55Trace.some(event =>
      event.station === "editor" && event.type === "compositionupdate" && event.trusted && event.data === "中"));
    assert.ok((await editor.textContent()).includes("中"));
    assert.ok(await focusIs(editor));

    // Deliberate pointer activation, without a focus transfer that would complete the browser's IME.
    await part(page, "save").dispatchEvent("click");
    assert.equal(await part(page, "status").textContent(), "Finish composing, then try again.");
    await page.waitForTimeout(2250); // Cross the inherited 2-second autosave deadline.
    assert.deepEqual(writes, []);
    assert.deepEqual(await copies(page, a.chapter.id), preCompositionCopy);
    assert.ok(await focusIs(editor));
    const saveResponse = page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === "/api/chapters/" + a.chapter.id + "/draft");
    await commitsWith(page, cdp, "editor", "中文");
    try {
      let rows = [];
      for (let i = 0; i < 100; i++) {
        rows = await copies(page, a.chapter.id);
        if (writes.length === 1 && rows.length) break;
        await page.waitForTimeout(50);
      }
      assert.equal(writes.length, 1);
      assert.equal(rows.length, 1);
      const { request_id, ...tuple } = writes[0].body;
      assert.deepEqual(JSON.parse(rows[0].body), tuple);
      assert.match(tuple.content, /中文$/);
      assert.ok(await focusIs(editor));
      console.log("D55 6a finalized device-copy tuple matched request");
    } finally { releasePut(); }
    assert.equal((await saveResponse).status(), 200);
    await page.waitForFunction(() => document.querySelector('[data-surface="draft"]')?.getAttribute("data-autosave") === "saved");
    assert.deepEqual(writes.map(({ id, operation, method }) => [id, operation, method]), [[a.chapter.id, "draft", "PUT"]]);
    assert.match(writes[0].body.content, /中文$/);
    assert.equal(await part(page, "status").textContent(), "");

    await part(page, "snapshot").click();
    const form = part(page, "snapshot-form");
    const field = part(page, "snapshot-name");
    const button = part(page, "snapshot-submit");
    assert.equal(await button.getAttribute("type"), "button");
    assert.ok(await focusIs(field));
    await field.fill("old");
    await field.press("Control+a");
    await compose(cdp, "中");
    await page.waitForFunction(() => window.axisD55Trace.some(event =>
      event.station === "name" && event.type === "compositionupdate" && event.trusted && event.data === "中"));
    // Explicitly synthetic ordering probes; do not present them as native keyboard coverage.
    await field.dispatchEvent("keydown", { key: "Escape", isComposing: true, cancelable: true, bubbles: true });
    await field.dispatchEvent("keydown", { key: "Enter", isComposing: true, cancelable: true, bubbles: true });
    await form.dispatchEvent("submit", { cancelable: true, bubbles: true });
    assert.ok(await form.isVisible());
    assert.ok(await focusIs(field));
    assert.equal(writes.length, 1);
    await field.evaluate(input => { input.addEventListener("input", event => { if (event.data === "中文") event.stopPropagation(); }, { once: true }); });
    await commitsWith(page, cdp, "name", "中文");
    assert.equal(await field.inputValue(), "中文");
    await field.dispatchEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
    assert.equal(writes.length, 1);
    await field.dispatchEvent("keyup", { key: "Enter", cancelable: true, bubbles: true });
    await button.dispatchEvent("click");
    assert.ok(await form.isVisible());
    assert.equal(writes.length, 1);
    await field.press("End");
    await field.press("Space");
    await field.press("Backspace");
    assert.equal(await field.inputValue(), "中文");
    await button.click();
    await part(page, "snapshot-status").getByText("Snapshot saved.").waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].body.name, "中文");

    await open(c.chapter.id);
    const cEditor=part(page,"editor");
    const beforeC=await cEditor.textContent();
    const cWrites=()=>writes.filter(w=>w.id===c.chapter.id);
    const priorCopies=await copies(page,c.chapter.id);
    await cEditor.focus();
    await page.keyboard.press("End");
    await compose(cdp,"中");
    assert.ok((await cEditor.textContent()).includes("中"));
    const edge=await page.evaluate(()=>window.axisD55Trace.length);
    await compose(cdp,"");
    await page.waitForFunction(edge=>window.axisD55Trace.slice(edge).some(e=>e.station==="editor"&&e.type==="compositionend"),edge,{timeout:8000});
    assert.equal(await cEditor.textContent(),beforeC);
    await page.waitForTimeout(2250);
    assert.deepEqual(cWrites(),[]);
    assert.deepEqual(await copies(page,c.chapter.id),priorCopies);
    console.log("D55 6b baseline-equal settlement emitted no PUT or copy");

    await open(b.chapter.id);
    await part(page, "snapshot").click();
    await field.fill("Second deliberate name");
    await field.press("Enter");
    await part(page, "snapshot-status").getByText("Snapshot saved.").waitFor();
    assert.deepEqual(writes.map(({ id, operation, method }) => [id, operation, method]), [
      [a.chapter.id, "draft", "PUT"], [a.chapter.id, "snapshots", "POST"], [b.chapter.id, "snapshots", "POST"],
    ]);
    assert.equal(writes[2].body.name, "Second deliberate name");

    const explicitEvidence = await explicitActions({ context, scope, freshChapter });
    const priorReplyEvidence = await olderReplies({ context, freshChapter });
    const staleScopeEvidence = await staleScope({ context, freshChapter });
    const drawingEvidence = await drawingMatrix({ browser, scope, freshChapter });
    assert.equal(drawingEvidence.length, 360);
    const snapshotDrawingEvidence = await snapshotDrawingMatrix({ browser, scope, freshChapter });
    if (process.env.RUNNER_TEMP) await writeFile(process.env.RUNNER_TEMP + "/axis-d55-native-composition.json",
      JSON.stringify({ browser: browser.version(), candidateSHA: process.env.AXIS_D55_CANDIDATE_SHA ?? "local uncommitted fixture",
        comparisonBaselineSHA: "fcccac16c5333609928c2dcc483b07ec9b20c421", commitMethod: "CDP Input.insertText with observed compositionend; trust flags recorded",
        nativeOSIME: "not exercised", executed: ["named form native composition", "real editor candidate and commit",
          "no early Save or PUT", "exact finalized PUT", "fresh named capture", "untouched new form Enter"],
        syntheticOrderProbes: ["pre-end name Escape/Enter and form submit", "post-end unpaired Enter and keyup",
          "unpublished DOM name"],
        explicitEvidence, priorReplyEvidence, staleScopeEvidence, drawingEvidence, snapshotDrawingEvidence, writes, events: await page.evaluate(() => window.axisD55Trace) }, null, 2));
    console.log("D55 focused Chromium composition and Snapshot admission passed", browser.version());
    await context.close();
  } finally {
    await browser.close();
  }
});
