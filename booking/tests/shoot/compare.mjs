// Run against fresh copies of tests/shoot/preview.mjs on loopback.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { batch } from "./ingest.mjs";
import { samples } from "./samples.mjs";

const evidence = process.env.EVIDENCE_DIR;
const results = [];
const photos = await batch(await samples());
const picks = photos.map((buffer, i) => ({
  name: "Shoot-" + String(i + 1).padStart(3, "0") + ".jpg",
  mimeType: "image/jpeg",
  buffer,
}));
const chrome = { executablePath: process.env.BOOKING_CHROME_PATH };
const elapsed = (start) => Math.round(performance.now() - start);

for (const [version, port] of [
  ["before", process.env.SHOOT_BASELINE_PORT],
  ["after", process.env.SHOOT_PORT || 8767],
]) {
  if (!port) continue;
  const origin = "http://127.0.0.1:" + Number(port);
  let browser,
    attempts = 0,
    errors = [],
    puts = new Set(),
    prepares = [];
  const open = async (storageState) => {
    browser = await chromium.launch(chrome);
    const page = await browser.newPage({ storageState, viewport: { width: 1366, height: 900 } });
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.method() === "PUT") {
        attempts++;
        if (attempts === 9) return route.abort("connectionreset");
        if (puts.has(url.pathname)) errors.push("Repeated successful PUT");
        puts.add(url.pathname);
      } else if (req.method() === "POST" && url.pathname.startsWith("/api/photo-finals/")) {
        const data = req.postDataJSON();
        if (data.op === "prepare") prepares.push(data.versionIds);
      }
      return route.continue();
    });
    await page.goto(origin + "/studio?tab=upload");
    await page.getByLabel("Upload finished JPEGs").waitFor({ state: "attached" });
    return page;
  };
  try {
    let page = await open();
    const input = () => page.getByLabel("Upload finished JPEGs");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const selected = () => page.locator('input[type="checkbox"][aria-label^="Select photo "]:checked');
    const first = performance.now();
    await input().setInputFiles(picks.slice(0, 32));
    await page.getByText(/Photo finals could not be confirmed/).waitFor({ state: "attached" });
    const firstMs = elapsed(first);
    assert.equal(puts.size, 8);
    if (version === "after") await page.getByText(/8 of 32 verified/).waitFor();
    const state = await page.context().storageState();
    const restart = performance.now();
    await browser.close();
    page = await open(state);
    const restartMs = elapsed(restart);
    const resume = performance.now();
    await input().setInputFiles(picks.slice(0, 32));
    const last = page.getByLabel("Select photo 32", { exact: true });
    await last.waitFor();
    await page.locator('section[aria-busy="false"]').filter({ has: last }).waitFor();
    const resumeMs = elapsed(resume);
    assert.equal(attempts, 33);
    assert.equal(puts.size, 32);
    const selectedAt = performance.now();
    let clicks = 0;
    if (version === "before") {
      for (let n = 1; n <= 32; n++) {
        await page.getByLabel("Select photo " + n, { exact: true }).check();
        clicks++;
      }
    } else {
      await button("Select batch in file order").click();
      clicks++;
    }
    assert.equal(await selected().count(), 32);
    const selectionMs = elapsed(selectedAt);
    for (let i = 1; i <= 32; i++) {
      const row = page.getByLabel("Select photo " + i, { exact: true }).locator("xpath=ancestor::li[1]");
      assert.match(await row.innerText(), new RegExp("Position " + i + "\\b"));
    }
    const metric = {
      version,
      files: 32,
      bytes: picks.slice(0, 32).reduce((n, f) => n + f.buffer.length, 0),
      failedPut: 9,
      attempts,
      successfulUploads: puts.size,
      firstMs,
      restartMs,
      resumeMs,
      selectionMs,
      selectionClicks: clicks,
    };
    console.log(metric);
    results.push(metric);
    if (version === "after") {
      const revised = { ...picks[32], name: picks[1].name };
      await input().setInputFiles([picks[0], picks[2], picks[0], picks[1], revised]);
      await page.getByText(/4 unique in this batch · 3 reused · 1 duplicates skipped/).waitFor();
      await page.getByText(/Different files share a name/).waitFor();
      await page.getByText(/Check numbering before Shoot-003/).waitFor();
      assert.equal(await button("Append new photos in file order").isDisabled(), true);
      assert.equal(puts.size, 33);
      await button("Replace #2").click();
      await button("Use photo 33 instead").click();
      assert.equal(await selected().count(), 32);
      const endpoint = await page.evaluate(() => "/api/photo-finals/" + window.sample.bookingId);
      const remote = await (await page.request.get(origin + endpoint)).json();
      const expected = remote.versions.map((v) => v.id);
      expected[1] = expected.pop();
      await button("Save review order").evaluate((el) => {
        el.click();
        el.click();
      });
      await button("Approve selected finals").waitFor();
      assert.deepEqual(prepares, [expected]);
      await page.reload();
      await button("Restore saved order · 32").click();
      assert.equal(await selected().count(), 32);
      assert.equal(await button("Approve selected finals").count(), 0);
      await button("Save review order").click();
      await button("Approve selected finals").waitFor();
      assert.deepEqual(prepares, [expected, expected]);
      metric.revisedBatchNewUploads = puts.size - 32;
      metric.restored = true;
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
if (evidence) {
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, "upload-results.json"), JSON.stringify(results, null, 2) + "\n");
}
