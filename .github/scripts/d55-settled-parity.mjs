import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request, withPreview } from "./preview-smoke.mjs";

const { chromium } = await import(pathToFileURL(process.env.AXIS_BROWSER_MODULE).href);
const q = (page, part) => page.locator('[data-surface="draft"] [data-part="' + part + '"]');

await withPreview(async () => {
  const scope = await request(1, "POST", "/series", 201, { title: "D55 settled parity fixture" });
  const browser = await chromium.launch({ headless: true,
    ...(process.env.AXIS_BROWSER_EXECUTABLE ? { executablePath: process.env.AXIS_BROWSER_EXECUTABLE } : {}) });
  const signatures = [];
  try {
    for (const scenario of [
      { name: "save", operation: "versions", status: 201 },
      { name: "send", operation: "send", status: 201 },
      { name: "default snapshot", operation: "snapshots", status: 201 },
      { name: "conflict", operation: "versions", status: 409 },
      { name: "risk", operation: "draft", status: 503 },
    ]) {
      const { chapter } = await request(2, "POST", "/books/" + scope.books[0].id + "/chapters", 201, { content: "Settled parity." });
      const target = "/api/chapters/" + chapter.id + "/" + scenario.operation;
      const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: "reduce" });
      await context.addInitScript(id => localStorage.setItem("axis.lastSeriesId", id), scope.series.id);
      const page = await context.newPage();
      try {
        const traffic = [];
        page.on("request", req => {
          const url = new URL(req.url());
          if (url.pathname.startsWith("/api/chapters/" + chapter.id + "/")) {
            traffic.push([req.method(), url.pathname.split("/").at(-1) + url.search]);
          }
        });
        if (scenario.status !== 201) await page.route("**" + target, route => route.fulfill({
          status: scenario.status, json: { error: { code: scenario.status === 409 ? "conflict" : "test_unavailable",
            details: null, message: "Fixture response." } },
        }));
        await page.goto("http://localhost:4173/");
        await page.locator('[data-chapter-id="' + chapter.id + '"] [data-part=chapter-open]').click();
        const editor = q(page, "editor");
        await editor.waitFor();
        await editor.focus();
        await page.keyboard.press("End");
        await page.keyboard.insertText(" Edited.");
        const mark = traffic.length;
        const response = page.waitForResponse(res => new URL(res.url()).pathname === target &&
          res.request().method() === (scenario.name === "risk" ? "PUT" : "POST"));
        if (scenario.name === "save" || scenario.name === "conflict") await q(page, "save").click();
        if (scenario.name === "send") await q(page, "send").click();
        if (scenario.name === "default snapshot") await page.keyboard.press("Control+s");
        const result = await response;
        assert.equal(result.status(), scenario.status);
        if (scenario.name === "conflict") await q(page, "conflict").waitFor({ state: "visible" });
        else if (scenario.name === "risk") await q(page, "device-draft-risk").getByText("A copy is kept in this browser.", { exact: false }).waitFor();
        else if (scenario.name === "default snapshot") await q(page, "snapshot-status").getByText("Snapshot saved.").waitFor();
        else await page.waitForFunction(() => document.querySelector('[data-surface="draft"]')?.dataset.state === "clean");
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const drawing = await page.evaluate(() => {
          const draft = document.querySelector('[data-surface="draft"]');
          const part = name => draft.querySelector('[data-part="' + name + '"]');
          const fullscreen = part("draft-fullscreen");
          if (fullscreen && (fullscreen.getAttribute("aria-pressed") !== "false" || document.fullscreenElement !== null)) {
            throw new Error("D59 Full-screen must remain inactive in inherited settled parity");
          }
          const str = name => part(name)?.textContent?.trim().replace(/\s+/g, " ") ?? null;
          const role = name => part(name)?.getAttribute("role") ?? null;
          return { activePart: document.activeElement?.closest("[data-part]")?.dataset.part ?? null,
            state: draft.dataset.state, autosave: draft.dataset.autosave, regular: str("status"),
            snapshot: str("snapshot-status"), conflict: str("conflict"), risk: str("device-draft-risk-note"),
            riskRole: role("device-draft-risk-note"), alertCount: draft.querySelectorAll('[role="alert"]').length,
            controls: [...draft.querySelectorAll('button[data-part]')].map(el => [el.dataset.part, el.getAttribute("aria-disabled")]) };
        });
        signatures.push({ scenario: scenario.name, response: result.status(), operations: traffic.slice(mark), drawing });
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  assert.ok(process.env.AXIS_D55_OUTPUT, "AXIS_D55_OUTPUT is required for pinned replay");
  await writeFile(process.env.AXIS_D55_OUTPUT, JSON.stringify(signatures, null, 2) + "\n");
  console.log("D55 settled parity captured", browser.version(), process.env.AXIS_D55_OUTPUT);
});
