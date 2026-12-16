import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const key = "axis.device-appearance.v1";
const paper = { light: "rgb(248, 248, 246)", dark: "rgb(23, 24, 26)", sepia: "rgb(237, 227, 206)" };
const ink = { light: "rgb(30, 31, 33)", dark: "rgb(212, 208, 198)", sepia: "rgb(56, 47, 35)" };
const minContrast = (color, background) => {
  const luma = rgb => rgb.match(/\d+/g).slice(0,3).map(Number).map(v => {
    const x = v/255;
    return x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4;
  }).reduce((n,x,i)=>n+x*[0.2126,0.7152,0.0722][i],0);
  const a = luma(color), b = luma(background);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
};

export async function verifyD37Settings({ browser, output, series, bookId, chapterId, desktopZoom }) {
  const report = [];
  for (const touch of [false, true]) {
    const context = await browser.newContext({ viewport: null, hasTouch: touch, colorScheme: "light", reducedMotion: "reduce" });
    await context.addInitScript(id => localStorage.setItem("axis.lastSeriesId",id), series);
    const page = await context.newPage();
    const title = page.getByRole("heading",{name:"Settings",exact:true});
    const editor = page.locator('[data-part="editor"]');
    const settings = page.locator('[data-surface="settings"]');
    const back = settings.getByRole("link",{name:/^Back to /});
    const specimen = page.locator('[data-part="theme-specimen"]');
    const commands = page.getByRole("button",{name:"Commands",exact:true});
    const textRegion = page.locator('[data-region="text"]');
    const requests = [];
    const evidence = { touch, zoom: null, projections: [], failSafe: false, zeroSettingsRequests: false };
    page.on("request", req => { if(new URL(req.url()).pathname.startsWith("/api/")) requests.push(req.method()); });

    async function openChapter() {
      await page.goto("http://localhost:4173/");
      const book = page.locator('[data-book-id="' + bookId + '"]');
      const open = book.locator('[data-chapter-id="' + chapterId + '"] [data-part="chapter-open"]');
      const toggle = book.locator('[data-part="book-toggle"]');
      await toggle.waitFor();
      if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
      await open.waitFor();
      await open.press("Enter");
      await editor.waitFor();
    }
    async function enter(byKey) {
      if (byKey) { await editor.focus(); await page.keyboard.press("Control+k"); }
      else await commands.click();
      const palette = page.getByRole("dialog",{name:"Commands"});
      const query = palette.getByRole("textbox",{name:"Find a command"});
      await query.waitFor();
      assert.ok(await query.evaluate(e => document.activeElement === e));
      if (byKey) { await query.fill("set"); await query.press("Enter"); }
      else await palette.getByRole("button",{name:"Settings",exact:true}).click();
      await title.waitFor();
      assert.ok(await back.evaluate(e => document.activeElement === e));
    }
    function inspectLeaf(locator) {
      return locator.evaluate(e => {
        const s = getComputedStyle(e);
        return { color:s.color, paper:s.backgroundColor, size:s.fontSize, mode:e.getAttribute("data-theme") };
      });
    }

    try {
      await openChapter();
      if (!touch) {
        await editor.focus();
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Shift+ArrowRight");
      }
      const selection = await page.evaluate(() => {
        const s = getSelection();
        const field = document.querySelector('[data-part="editor"]');
        window.axisD37EditorIdentity = field;
        return { text: field.textContent, anchor: s.anchorOffset, focus: s.focusOffset };
      });
      const start = requests.length;
      await enter(!touch);
      // Apply in a live Page, not by editing DOM/theme attributes from the test.
      for (const theme of ["light","dark","sepia"]) {
        await settings.getByLabel("Theme",{exact:true}).selectOption(theme);
        await settings.getByLabel("Page size",{exact:true}).selectOption("22");
        const read = await inspectLeaf(specimen);
        evidence.projections.push(read);
        assert.deepEqual(read,{color:ink[theme],paper:paper[theme],size:"19px",mode:theme});
        assert.ok(minContrast(read.color,read.paper)>=4.5);
        for (const control of await settings.locator("button,select").all()) {
          assert.ok(await control.evaluate(e=>getComputedStyle(e).minBlockSize!=="0px"));
        }
      }
      await settings.getByLabel("Theme",{exact:true}).selectOption("match_system");
      await page.emulateMedia({colorScheme:"dark"});
      await specimen.evaluate(e => getComputedStyle(e).color);
      await page.waitForFunction(() => document.querySelector('[data-part="theme-specimen"]').dataset.theme === "dark");
      assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).theme,key),"match_system");
      await settings.getByLabel("Theme",{exact:true}).selectOption("sepia");
      if (touch) await back.click(); else await page.keyboard.press("Escape");
      await editor.waitFor();
      assert.ok(await editor.evaluate(e => document.activeElement === e && window.axisD37EditorIdentity === e));
      const later = await page.evaluate(() => {
        const s = getSelection();
        const field = document.querySelector('[data-part="editor"]');
        return { text:field.textContent,anchor:s.anchorOffset,focus:s.focusOffset };
      });
      assert.equal(later.text,selection.text);
      if(!touch)assert.deepEqual(later,selection);
      assert.equal(await editor.evaluate(e => getComputedStyle(e).fontSize),"22px");
      assert.equal(await editor.locator("xpath=ancestor::*[contains(@class,'ax-leaf')]").getAttribute("data-theme"),"sepia");
      assert.deepEqual(requests.slice(start),[]);
      evidence.zeroSettingsRequests = true;

      await openChapter();
      assert.equal(await editor.evaluate(e => getComputedStyle(e).fontSize),"22px");
      assert.equal(await page.locator("html").getAttribute("data-theme"),"sepia");
      await enter(false);
      await settings.getByLabel("Theme",{exact:true}).selectOption("light");
      // Isolated refusal only for the new settings storage slot and no other storage.
      await page.evaluate(target => {
        const existing = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k,v) {
          if (k===target) throw new DOMException("Synthetic full storage","QuotaExceededError");
          return existing.call(this,k,v);
        };
      },key);
      const failureStart=requests.length;
      await settings.getByLabel("Theme",{exact:true}).selectOption("sepia");
      await settings.getByRole("alert").waitFor();
      assert.equal((await inspectLeaf(specimen)).mode,"sepia");
      assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).theme,key),"light");
      assert.deepEqual(requests.slice(failureStart),[]);
      await openChapter();
      assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
      evidence.failSafe = true;

      const zoom = await desktopZoom(page,await context.newCDPSession(page),touch);
      assert.equal(zoom.measured.width,320);
      await enter(false);
      await page.evaluate(()=>{document.documentElement.dir="rtl";});
      assert.ok(await textRegion.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      for (const control of await settings.locator("button,select,a").all()) {
        const bounds = await control.boundingBox();
        assert.ok(bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= 321,JSON.stringify(bounds));
      }
      await settings.getByRole("button",{name:"This Book",exact:true}).click();
      await settings.getByText("No settings in this scope.").waitFor();
      await settings.getByRole("button",{name:"This device",exact:true}).click();
      assert.ok(await settings.getByLabel("Theme",{exact:true}).isVisible());
      evidence.zoom=zoom;
      await page.screenshot({path:join(output,"d37-settings-200-"+(touch?"touch":"keyboard")+".png"),animations:"disabled"});
      await back.click();
      assert.ok(await editor.evaluate(e=>document.activeElement===e));
      report.push(evidence);
    } finally {
      await context.close();
    }
  }
  await writeFile(join(output,"d37-device-settings.json"),JSON.stringify(report,null,2));
}
