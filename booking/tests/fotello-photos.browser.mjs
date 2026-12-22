// Run with node tests/fotello-photos.browser.mjs. All requests are intercepted.
// No credentials, uploads to external storage or live Fotello operations.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";
import { expect } from "playwright/test";
import { fresh } from "../lib/integrations/fotello/editor.ts";
import { conflict, runEditor } from "../lib/integrations/fotello/workflow.ts";
import { samples } from "./shoot/samples.mjs";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const root = import.meta.dirname + "/..";
const config = require("../tailwind.config.ts").default;
config.content = [root + "/app/admin/bookings/**/*.tsx"];
const css = (
  await require("postcss")([require("tailwindcss")(config), require("autoprefixer")]).process(
    ["globals.css", "precision-skin.css", "admin/studio-workspace.css"]
      .map((file) => fs.readFileSync(root + "/app/" + file, "utf8"))
      .join("\n"),
    { from: root + "/app/globals.css" },
  )
).css;
const js = (
  await build({
    stdin: {
      loader: "tsx",
      resolveDir: root,
      contents: `
      import { createRoot } from "react-dom/client";
      import Editor from "./app/admin/bookings/[id]/FotelloEditor";
      createRoot(document.getElementById("root")).render(
        <main className="pixel-app-skin studio-workspace admin-earth realtor-theme realtor-backdrop"
          data-pixel-default-palette="true">
          <div className="studio-content precision-shoot-workspace">
            <Editor bookingId="fixture"/>
          </div>
        </main>);
    `,
    },
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  })
).outputFiles[0].text;
const origin = "https://studio.invalid";
const html =
  '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
  css +
  '</style><div id="root"></div><script src="/editor.js"></script>';
const samplesJpg = await samples();
const files = samplesJpg.map((buffer, i) => ({
  name: "Photo-" + (i + 1) + ".jpg",
  mimeType: "image/jpeg",
  buffer,
}));
// One RAW containing an embedded JPEG, and a camera file with no preview.
files.push({
  name: "Photo-6.ARW",
  mimeType: "application/octet-stream",
  buffer: Buffer.concat([Buffer.alloc(100), samplesJpg[1]]),
});
files.push({ name: "Photo-7.DNG", mimeType: "application/octet-stream", buffer: Buffer.alloc(120) });
const browser = process.env.FOTELLO_BROWSER === "webkit"
  ? await webkit.launch({ executablePath: process.env.BOOKING_WEBKIT_PATH })
  : await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
try {
  for (const width of [390, 820, 1280]) {
    const touch = width < 1000;
    const page = await browser.newPage({
      viewport: { width, height: 920 },
      hasTouch: touch,
      isMobile: touch,
    });
    page.setDefaultTimeout(8000);
    const errors = [],
      writes = [],
      puts = [];
    const drafts = [];
    let state = structuredClone(fresh);
    let interrupt = width === 390;
    page.on("pageerror", (error) => errors.push(error.message));
    // WebKit's interceptor omits file-backed PUT bodies. Check those original
    // bytes at fetch time too, including the interrupted attempt and resume.
    await page.addInitScript(() => {
      const send = window.fetch;
      window.checkedFiles = {};
      window.fetch = async (url, init) => {
        if (init?.method === "PUT") {
          const digest = await crypto.subtle.digest("SHA-256", await init.body.arrayBuffer());
          window.checkedFiles[url] = Array.from(new Uint8Array(digest));
        }
        return send(url, init);
      };
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      try {
        assert.equal(url.origin, origin);
        // WebKit reports local object URLs to Playwright's route interceptor.
        if (url.protocol === "blob:") return route.continue();
        if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
        if (url.pathname === "/editor.js")
          return route.fulfill({ contentType: "text/javascript", body: js });
        if (url.pathname === "/api/admin/fotello/fixture") {
          const input = request.postDataJSON();
          if (input.op !== "status") writes.push(input.op);
          if (input.op === "draft") drafts.push(input);
          const result = await runEditor(
            {
              current: state,
              legacy: false,
              canEdit: true,
              name: "Example Road",
              fotello: {
                async ticket(name) {
                  return { uploadId: randomUUID(), url: origin + "/mock/" + name };
                },
              },
              async save(expected, next) {
                if (state.revision !== expected) throw conflict();
                const revision = randomUUID();
                state = { ...structuredClone(next), revision };
                return revision;
              },
            },
            input,
          );
          return route.fulfill({ json: result });
        }
        if (url.pathname.startsWith("/mock/")) {
          const name = url.pathname.slice(6);
          assert.equal(request.method(), "PUT");
          const expected = files.find((file) => file.name === name).buffer;
          const digest = await page.evaluate((url) => window.checkedFiles[url], request.url());
          assert.deepEqual(digest, [...createHash("sha256").update(expected).digest()]);
          if (browser.browserType() === chromium) assert.ok(request.postDataBuffer().equals(expected));
          if (interrupt && puts.length === 1) {
            interrupt = false;
            return route.fulfill({ status: 503, body: "" });
          }
          puts.push(name);
          return route.fulfill({ status: 200, body: "" });
        }
        throw Error("Unexpected request " + url.pathname);
      } catch (error) {
        errors.push(error.message);
        return route.abort();
      }
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (loc) => (touch ? loc.tap() : loc.click());
    const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
    const input = page.getByLabel("Choose originals");
    const fit = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    try {
      await page.goto(origin);
      await button("Choose photos").waitFor();
      // Separate folders keep the operator's choices and explicit boundaries.
      await input.setInputFiles([files[1], files[0]]);
      await click(button("All files"));
      await click(button("Join previous"));
      await click(checkbox("Include Photo-1.jpg"));
      await page.getByLabel("Editing style").selectOption("natural");
      const more = page.waitForEvent("filechooser");
      await click(button("Add photos"));
      await (await more).setFiles([files[2]]);
      await expect(page.getByText("2 of 3 files selected")).toBeVisible();
      await expect(page.getByLabel("Editing style")).toHaveValue("natural");
      await expect(checkbox("Include Photo-1.jpg")).not.toBeChecked();
      await expect(button("Split here")).toHaveCount(1);
      await click(button("Split here"));
      await expect(button("Join previous")).toHaveCount(2);
      await click(button("Cancel"));
      await expect(button("Choose photos")).toBeVisible();
      await input.setInputFiles([...files].reverse());
      await expect(page.getByText("7 of 7 files selected")).toBeVisible();
      await fit();
      await expect(page.getByText("No preview", { exact: true })).toHaveCount(1);
      const first = page.locator("ol canvas").first();
      await expect(first).toHaveJSProperty("width", 480);
      await click(button("Enlarge Photo-1.jpg"));
      const modal = page.getByRole("dialog");
      await expect(modal).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(modal).toContainText("Photo-2.jpg");
      await click(modal.getByRole("checkbox"));
      await page.keyboard.press("Escape");
      await expect(checkbox("Include Photo-2.jpg")).not.toBeChecked();
      await click(button("Clear"));
      await expect(button("Upload to Fotello")).toBeDisabled();
      await click(button("Select all"));
      await page.getByLabel("HDR grouping").selectOption("3");
      await expect(page.getByText("1 single photo · 2 HDR sets")).toBeVisible();
      await click(checkbox("Include HDR set 1"));
      await expect(page.getByText("4 of 7 files selected")).toBeVisible();
      await click(button("All files"));
      await expect(checkbox("Include Photo-2.jpg")).not.toBeChecked();
      await click(checkbox("Include Photo-5.jpg"));
      await expect(page.getByText(/Some HDR sets/)).toBeVisible();
      await click(button("By edit"));
      await expect(checkbox("Include HDR set 2")).toHaveJSProperty("indeterminate", true);
      await expect(page.getByText("3 of 7 files selected")).toBeVisible();
      await fit();
      assert.deepEqual(writes, []);
      await click(button("Upload to Fotello"));
      if (width === 390) {
        await expect(page.getByRole("alert")).toContainText("Upload interrupted");
        assert.deepEqual(puts, ["Photo-4.jpg"]);
        // Two folders. Include skipped files, an already uploaded file, and
        // a different file with the same name as a missing original.
        await page.reload();
        const resume = page.waitForEvent("filechooser");
        await click(button("Resume upload"));
        await (await resume).setFiles([
          ...files.slice(0, 6),
          { ...files[6], buffer: Buffer.alloc(120, 9) },
        ]);
        await expect(page.getByText("File needed")).toHaveCount(1);
        await expect(page.getByText(/Choose 1 more original/)).toBeVisible();
        assert.deepEqual(puts, ["Photo-4.jpg"]);
        const remaining = page.waitForEvent("filechooser");
        await click(button("Choose missing files"));
        await (await remaining).setFiles([files[6]]);
      }
      await expect(page.getByText("3 of 3 files uploaded")).toBeVisible();
      await expect(button("Send to Fotello")).toBeDisabled();
      assert.deepEqual(puts, ["Photo-4.jpg", "Photo-6.ARW", "Photo-7.DNG"]);
      assert.deepEqual(
        drafts[0].files.map((file) => file.name),
        puts,
      );
      assert.deepEqual(drafts[0].groups, [2, 1]);
      assert.deepEqual(writes, [
        "draft",
        "ticket",
        "uploaded",
        ...(width === 390 ? ["ticket"] : []),
        "ticket",
        "uploaded",
        "ticket",
        "uploaded",
      ]);
      await expect(page.getByText("Uploaded", { exact: true })).toHaveCount(3);
      await fit();
      assert.deepEqual(errors, []);
      console.log(width, "passed selection, previews, grouping, upload bytes and fees");
    } catch (error) {
      console.error(errors, (await page.locator("body").innerText()).slice(0, 750));
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
