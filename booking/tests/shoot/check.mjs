import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { samples } from "./samples.mjs";

const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const originals = await samples();
const evidence = process.env.EVIDENCE_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
const checks = [],
  errors = [];
const button = (p, name) => p.getByRole("button", { name, exact: true });
const link = (p, name) => p.getByRole("link", { name, exact: true });
const audit = async (page) => {
  await page.addScriptTag({ path: axe });
  return page.evaluate(async () => {
    const { violations, incomplete } = await window.axe.run(document, {
      runOnly: ["color-contrast", "button-name", "link-name", "label", "aria-valid-attr", "image-alt"],
    });
    return {
      violations: violations.map((v) => [v.id, v.nodes[0].failureSummary]),
      manual: incomplete.map((v) => v.id),
    };
  });
};
async function check(version, port, mobile) {
  const after = version === "after";
  const origin = "http://127.0.0.1:" + Number(port);
  const size = mobile ? "phone" : "desktop";
  const context = await browser.newContext({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
  });
  await context.route("**/*", (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  async function visit(route) {
    await page.goto(origin + route);
    await page.locator("#root").locator("h1,h2").first().waitFor();
  }
  async function screenshot(role) {
    await page.waitForFunction(() =>
      Array.from(document.images).every((img) => img.complete || img.getBoundingClientRect().top > innerHeight),
    );
    const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (after) assert.equal(width, 0);
    if (evidence)
      await page.screenshot({ path: path.join(evidence, [role, size, version].join("-") + ".png") });
  }
  const result = { version, size };
  console.log(version, size);
  await visit("/studio");
  await page.getByText(/Unit 3, 44 Sample Road/).waitFor();
  await screenshot("studio");
  result.review = await audit(page);
  const popup = async (name) => {
    const opened = context.waitForEvent("page");
    await link(page, name).click();
    const view = await opened;
    await view.locator("h1").waitFor();
    return view;
  };
  if (after) {
    await page.getByText("001 · Cover").waitFor();
    await button(page, "See all in order").click();
    const order = await page
      .getByRole("region", { name: "Review gallery order" })
      .locator("img")
      .evaluateAll((images) => images.map((i) => i.getAttribute("src")));
    assert.deepEqual(order, await page.evaluate(() => window.sample.items.map((i) => i.url)));
    for (const [label, active] of [
      ["Photos & ZIPs", "Photos"],
      ["3D tour", "Virtual tours"],
      ["Floor plans", "Floor plans"],
    ]) {
      const view = await popup(label);
      await view.locator('button[aria-current="page"]').filter({ hasText: active }).waitFor();
      if (active === "Photos") await link(view, "Full size · ZIP").waitFor();
      await view.close();
    }
  } else {
    const view = await popup("Realtor preview");
    await button(view, "Enlarge photo 5").waitFor();
    await view.close();
  }
  await visit("/realtor");
  await link(page, "Full size · ZIP").waitFor();
  await screenshot("realtor");
  result.listing = await audit(page);
  if (after) {
    assert.deepEqual(result.listing.violations, []);
    assert.deepEqual(result.review.violations, []);
    result.targets = {};
    for (const label of ["Download Photos", "View 3D Tour", "View Floor Plans"]) {
      const { width, height, y } = await button(page, label).boundingBox();
      assert.ok(width >= 44 && height >= 44 && y + height <= page.viewportSize().height);
      result.targets[label] = [width, height];
    }
  }
  const activate = async (name) => {
    const target = button(page, name);
    if (mobile) await target.tap();
    else {
      await target.focus();
      await target.press("Enter");
    }
  };
  await activate(after ? "Download Photos" : "Download files");
  const modal = page.getByRole("dialog", { name: "Download files" });
  await modal.waitFor();
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  for (const label of ["Full size · ZIP", "MLS photos · ZIP"]) {
    const event = page.waitForEvent("download", { timeout: 12000 });
    await link(page, label).click();
    const download = await event;
    const archive = unzipSync(await readFile(await download.path()));
    const entries = Object.keys(archive);
    assert.deepEqual(entries, ["001.jpg", "002.jpg", "003.jpg", "004.jpg", "005.jpg"]);
    if (label.startsWith("Full")) entries.forEach((name, i) => assert.ok(originals[i].equals(archive[name])));
    result[label] = entries.length;
  }
  for (const [label, section, anchor] of [
    [after ? "View 3D Tour" : "Virtual tours", "3D tour", "Branded tour"],
    [after ? "View Floor Plans" : "Floor plans", "Floor plans", "PDF · Feet"],
  ]) {
    await activate(label);
    const target = link(page, anchor);
    const dest = await target.getAttribute("href");
    assert.ok(dest.startsWith("/"));
    const response = await page.request.get(origin + dest);
    assert.equal(response.status(), 200);
    if (after)
      await page.waitForFunction((name) => document.activeElement.getAttribute("aria-label") === name, section);
    if (anchor === "PDF · Feet") {
      assert.equal((await response.body()).subarray(0, 4).toString(), "%PDF");
      const plan = page.getByRole("region", { name: "Floor plan preview" }).locator("canvas");
      await plan.waitFor();
      assert.match(await plan.getAttribute("aria-label"), /^Floor plan page 1 of 1/);
      assert.ok(await plan.evaluate((canvas) => canvas.width > 0 && canvas.height > 0));
      await page.getByText("Loading floor plan…").waitFor({ state: "hidden" });
      assert.equal(await page.getByText(/preview couldn’t load/).count(), 0);
    }
  }
  if (after) {
    await visit("/realtor?case=partial");
    await button(page, "Download Photos").waitFor();
    await button(page, "View Floor Plans").waitFor();
    assert.equal(await button(page, "View 3D Tour").count(), 0);
    await visit("/realtor?case=expired");
    await page.getByText(/Cover preview unavailable/).waitFor();
    await activate("View Floor Plans");
    await link(page, "PDF · Feet").waitFor();
    await visit("/realtor?case=locked");
    await activate("View 3D Tour");
    const tour = await link(page, "Branded tour").getAttribute("href");
    assert.equal((await page.request.get(origin + tour)).status(), 403);
    await link(page, "Full size · ZIP").waitFor();
    await visit("/realtor?case=empty");
    await page.getByText("Your shoot is on file").waitFor();
    assert.equal(await button(page, "Download Photos").count(), 0);
    await visit("/studio?case=expired");
    await page.getByText(/photo previews couldn’t load/).waitFor();
    if (mobile) {
      await visit("/studio");
      let attempts = 0;
      page.on("request", (req) => {
        if (req.url() === origin + "/test-action") attempts++;
      });
      const send = button(page, "Send delivery email");
      assert.ok(await send.isDisabled());
      await page.getByRole("checkbox").check();
      await send.evaluate((el) => {
        el.click();
        el.click();
      });
      await page.getByText(/Mock mail accepted/).waitFor();
      assert.equal(attempts, 1);
      result.simulatedMailCalls = attempts;
      await visit("/view");
      await page.getByText("View only", { exact: true }).first().waitFor();
      assert.equal(await button(page, "Download Photos").count(), 0);
      assert.equal(await link(page, "Full size · ZIP").count(), 0);
      await visit("/realtor");
      await button(page, "Enlarge photo 2").click();
      await button(page, "Favourite").click();
      await page.locator('button[aria-pressed="true"]').filter({ hasText: "Favourite" }).waitFor();
      await button(page, "Request edit").click();
      await page.getByRole("textbox").fill("Could you try this as the cover?");
      await button(page, "Send request").click();
      await page.getByText("Sent to photographer").waitFor();
      await visit("/studio?tab=media");
      await button(page, "Open favourite photo 2").waitFor();
      await page.getByText("Could you try this as the cover?").waitFor();
      if (evidence) await page.screenshot({ path: path.join(evidence, "picks-phone.png") });
      await button(page, "Review request for photo 2").click();
      await button(page, "View request").waitFor();
      result.thumbRequest = true;
    }
  }
  console.log("OK", version, size);
  checks.push(result);
  await context.close();
}
try {
  for (const [version, port] of [
    ["before", process.env.SHOOT_BASELINE_PORT],
    ["after", process.env.SHOOT_PORT || 8767],
  ]) {
    if (port) for (const mobile of [false, true]) await check(version, port, mobile);
  }
  assert.deepEqual(errors, []);
  if (evidence)
    await writeFile(path.join(evidence, "browser-results.json"), JSON.stringify(checks, null, 2) + "\n");
} finally {
  await browser.close();
}
