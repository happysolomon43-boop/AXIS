import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request, withPreview } from "./preview-smoke.mjs";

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

await withPreview(async () => {
  const scope = await request(1, "POST", "/series", 201, { title: "D55 composition acceptance" });
  const freshChapter = content => request(2, "POST", "/books/" + scope.books[0].id + "/chapters", 201, { content });
  const a = await freshChapter("Fixture original.");
  const b = await freshChapter("Other original.");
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
      await page.locator('[data-chapter-id="' + id + '"] [data-part=chapter-open]').click();
      await part(page, "editor").waitFor();
    };
    await page.goto("http://localhost:4173/");
    await open(a.chapter.id);
    const editor = part(page, "editor");
    await editor.focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" Draft");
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
    const saveResponse = page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === "/api/chapters/" + a.chapter.id + "/draft");
    await commitsWith(page, cdp, "editor", "中文");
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
    await commitsWith(page, cdp, "name", "中文");
    assert.equal(await field.inputValue(), "中文");
    await field.dispatchEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
    assert.equal(writes.length, 1);
    await field.dispatchEvent("keyup", { key: "Enter", cancelable: true, bubbles: true });
    await field.evaluate(input => { input.value = "尚未同步"; });
    await button.dispatchEvent("click");
    assert.ok(await form.isVisible());
    assert.equal(writes.length, 1);
    await field.fill("First finalized name");
    await button.click();
    await part(page, "snapshot-status").getByText("Snapshot saved.").waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].body.name, "First finalized name");

    await open(b.chapter.id);
    await part(page, "snapshot").click();
    await field.fill("Second deliberate name");
    await field.press("Enter");
    await part(page, "snapshot-status").getByText("Snapshot saved.").waitFor();
    assert.deepEqual(writes.map(({ id, operation, method }) => [id, operation, method]), [
      [a.chapter.id, "draft", "PUT"], [a.chapter.id, "snapshots", "POST"], [b.chapter.id, "snapshots", "POST"],
    ]);
    assert.equal(writes[2].body.name, "Second deliberate name");

    if (process.env.RUNNER_TEMP) await writeFile(process.env.RUNNER_TEMP + "/axis-d55-native-composition.json",
      JSON.stringify({ browser: browser.version(), commitMethod: "CDP Input.insertText with observed compositionend; trust flags recorded",
        nativeOSIME: "not exercised", executed: ["named form native composition", "real editor candidate and commit",
          "no early Save or PUT", "exact finalized PUT", "fresh named capture", "untouched new form Enter"],
        syntheticOrderProbes: ["pre-end name Escape/Enter and form submit", "post-end unpaired Enter and keyup",
          "unpublished DOM name"],
        writes, events: await page.evaluate(() => window.axisD55Trace) }, null, 2));
    console.log("D55 focused Chromium composition and Snapshot admission passed", browser.version());
    await context.close();
  } finally {
    await browser.close();
  }
});
