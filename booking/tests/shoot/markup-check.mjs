import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { unzipSync } from "fflate";

const evidence = process.env.EVIDENCE_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const origin = "http://127.0.0.1:" + Number(process.env.SHOOT_PORT || 8767);
const browser = await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
const report = [];
const access = async (page, url, status = 200) => {
  assert.equal(new URL(url, origin).origin, origin);
  const r = await page.request.get(new URL(url, origin).href);
  assert.equal(r.status(), status, url);
  assert.match(r.headers()["cache-control"], /no-store/);
  return r.body();
};
const actor = async (route, mobile = false) => {
  const page = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
  });
  page.setDefaultTimeout(6000);
  await page.goto(origin + route);
  await page.locator("#root h1").waitFor();
  return page;
};
const listing = (data) => "/portal/" + data.propertyId + "?booking=" + data.bookingId;
const fullZip = (data) => data.media.downloads.find((d) => d.slot === "photos_full_res").url;
const zip = async (page, data) => unzipSync(await access(page, fullZip(data)));
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const getData = (page) => page.evaluate(() => window.sample);
try {
  const a = await actor("/realtor"),
    b = await actor("/other");
  const A = await getData(a),
    B = await getData(b);
  for (const [page, own, other] of [
    [a, A, B],
    [b, B, A],
  ]) {
    await access(page, listing(own));
    for (const foreign of [listing(other), other.items[0].url, fullZip(other)])
      await access(page, foreign, 403);
    await access(page, "/admin/bookings/" + own.bookingId + "/preview", 403);
  }
  const archive = await zip(a, A);
  for (const mobile of [false, true]) {
    for (const n of [4, 5]) {
      const page = await actor("/studio?tab=media", mobile);
      await button(page, "Enlarge photo " + n).click();
      await button(page, "Mark Up Photo").click();
      const dialog = page.getByRole("dialog", { name: "Mark Up Photo" });
      const control = button(dialog, "Position arrow");
      await control.locator("img").evaluate((img) => img.decode());
      const rect = await control.boundingBox(),
        image = await control.locator("img").boundingBox();
      for (const key of ["width", "height", "x", "y"]) assert.ok(Math.abs(rect[key] - image[key]) < 0.05);
      const original = await access(page, A.items[n - 1].url);
      const meta = await sharp(original).metadata();
      const { width, height } = meta.autoOrient;
      assert.equal(meta.orientation ?? 1, n === 4 ? 1 : 6);
      await control.press("Enter");
      await control.press("Shift+ArrowDown");
      await button(dialog, "Undo").click();
      assert.ok((await dialog.innerText()).includes(width / 2 + ", " + height / 2));
      await button(dialog, "Reset").click();
      assert.ok(await button(dialog, "Preview").isDisabled());
      const target = {
        x: Math.round(rect.x + rect.width * (n === 5 ? 0.78 : mobile ? 0.63 : 0.38)),
        y: Math.round(rect.y + rect.height * (n === 4 ? 0.26 : 0.61)),
      };
      const expected = {
        x: Math.round(((target.x - rect.x) * width) / rect.width),
        y: Math.round(((target.y - rect.y) * height) / rect.height),
      };
      if (mobile) {
        await page.touchscreen.tap(target.x - 35, target.y + 30);
        await page.touchscreen.tap(target.x, target.y);
      } else {
        await page.mouse.move(target.x + 40, target.y + 80);
        await page.mouse.down();
        await page.mouse.move(target.x, target.y, { steps: 4 });
        await page.mouse.up();
      }
      const tip = await control.locator("polygon").evaluate((el) => [el.points[0].x, el.points[0].y]);
      assert.deepEqual(tip, [expected.x, expected.y]);
      await button(dialog, "Preview").click();
      const request = page.waitForRequest((r) => r.url().startsWith(origin + "/markup/"));
      await button(dialog, "Save privately").click();
      const sent = (await request).postDataJSON();
      assert.deepEqual(sent, { action: "save", ...expected });
      const saved = dialog.getByRole("link", { name: "Download marked JPEG" });
      const url = await saved.getAttribute("href");
      const clean = await dialog.getByRole("link", { name: "Clean download" }).getAttribute("href");
      assert.ok(original.equals(await access(page, clean)));
      const jpeg = await access(page, url);
      const out = await sharp(jpeg).metadata();
      assert.deepEqual([out.width, out.height, out.format], [width, height, "jpeg"]);
      const { x, y } = expected;
      const square = await sharp(jpeg)
        .extract({ left: x - 15, top: y - 15, width: 31, height: 31 })
        .raw()
        .toBuffer();
      const red = [];
      for (let i = 0; i < 961; i++) {
        const [r, g, b] = square.subarray(3 * i, 3 * i + 3);
        if (r > 207 && g < 90 && b < 65) red.push(Math.hypot((i % 31) - 14.5, Math.floor(i / 31) - 14.5));
      }
      const nearest = Math.min(...red);
      const pixel = square.subarray(3 * 480, 3 * 481);
      assert.ok(pixel[0] > 207 && pixel[1] < 90 && pixel[2] < 65, "Expected solid red at " + x + "," + y);
      const info = {
        mobile,
        photo: n,
        width,
        height,
        exif: meta.orientation ?? 1,
        expected,
        tip,
        rgbAtChosenPixel: [...pixel],
        nearestRedPixelDistance: nearest,
      };
      console.log(info);
      report.push(info);
      await access(a, url, 403);
      await access(b, url, 403);
      if (evidence && n === 5 && mobile) {
        await page.screenshot({ path: path.join(evidence, "arrow-phone.png") });
        await writeFile(path.join(evidence, "marked-example.jpg"), jpeg);
        await writeFile(path.join(evidence, "clean-example.jpg"), original);
      }
      if (evidence && n === 4 && !mobile)
        await page.screenshot({ path: path.join(evidence, "arrow-desktop.png") });
      if (mobile && n === 5) {
        await button(dialog, "Add to gallery").click();
        await dialog.getByText(/Added separately/).waitFor();
        assert.ok(jpeg.equals(await access(a, url)));
        await access(b, url, 403);
        await a.reload();
        await a.getByRole("link", { name: /Download marked JPEG/ }).waitFor();
        assert.deepEqual((await getData(a)).items, A.items);
        assert.deepEqual(await zip(a, A), archive);
        assert.ok(original.equals(await access(a, clean)));
      }
      await page.close();
    }
  }
  if (evidence)
    await writeFile(path.join(evidence, "arrow-results.json"), JSON.stringify(report, null, 2) + "\n");
} finally {
  await browser.close();
}
