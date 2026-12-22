// Run from booking with node tests/finished-photos.browser.mjs. The live UI
// talks to the actual local route and gallery against in-memory test data.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";
import { expect } from "playwright/test";
import { zipSync } from "fflate";
import { defaults } from "../lib/integrations/fotello/editor.ts";
import { fixture, bucket, origin } from "./helpers/finished-photos.mjs";
import { samples } from "./shoot/samples.mjs";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const root = process.cwd();
const config = require("../tailwind.config.ts").default;
config.content = [root + "/app/admin/bookings/**/*.tsx"];
const css = (
  await require("postcss")([require("tailwindcss")(config), require("autoprefixer")]).process(
    ["globals.css", "precision-skin.css", "admin/studio-workspace.css"]
      .map((p) => readFileSync(root + "/app/" + p, "utf8"))
      .join("\n"),
    { from: root + "/app/globals.css" },
  )
).css;
const js = (
  await build({
    stdin: {
      loader: "tsx",
      resolveDir: root,
      contents: [
        'import {createRoot} from "react-dom/client";',
        'import {useState} from "react";',
        'import Tools from "./app/admin/bookings/[id]/BookingPhotoTools";',
        "function Optional(){ window.lightroomMounted=true; return <b>Optional tools</b> }",
        "function Fixture(){ const [offer,release]=useState(null); window.release=release;",
        "return <Tools bookingId={document.body.dataset.id} fotello iGuideOffer={offer} lightroom={<Optional/>}/> }",
        'createRoot(document.getElementById("root")).render(<main className="pixel-app-skin studio-workspace admin-earth realtor-theme realtor-backdrop" data-pixel-default-palette="true">',
        '<div className="studio-content precision-shoot-workspace"><Fixture/></div></main>);',
      ].join("\n"),
    },
    plugins: [
      {
        name: "test-router",
        setup(b) {
          b.onResolve({ filter: /^next\/navigation$|^\.\/actions$/ }, () => ({
            path: "navigation",
            namespace: "test",
          }));
          b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: `
              export const useRouter=()=>({refresh(){window.refreshed=(window.refreshed||0)+1}});
              window.imports=[];
              export async function importIGuidePhotos(id,batch) {
                window.imports.push([id,batch]);
                if(window.imports.length===1)return {ok:false,error:"The gallery changed."};
                window.release(null);
                return {ok:true};
              }
            `,
          }));
        },
      },
    ],
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    minify: true,
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
    },
  })
).outputFiles[0].text;
const jpgs = await samples();
const browser =
  process.env.FOTELLO_BROWSER === "webkit"
    ? await webkit.launch({ executablePath: process.env.BOOKING_WEBKIT_PATH })
    : await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
try {
  for (const width of [320, 390, 820, 1280]) {
    const touch = width < 1000;
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      isMobile: touch,
      hasTouch: touch,
    });
    page.setDefaultTimeout(10000);
    const test = fixture(jpgs);
    const { id } = test.booking;
    const errors = [],
      requests = [],
      writes = [],
      uploads = [];
    const prefix = "/storage/v1/object/upload/sign/" + bucket + "/";
    let failUpload = false;
    const session = {
      name: "44 Sample Road, Unit 3, Burlington",
      revision: randomUUID(),
      listingId: "fixture-listing",
      canEdit: true,
      legacy: false,
      claim: null,
      batch: { settings: defaults, shots: test.shots, cursor: 0, files: [] },
    };
    test.shots[2].status = "completed";
    const html =
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
      css +
      '</style><body data-id="' +
      id +
      '"><div id="root"></div><script src="/bundle.js"></script>';
    page.on("pageerror", (e) => errors.push(e.message));
    // WebKit omits the bytes of file-backed PUTs from request.postDataBuffer().
    // Read the real body at fetch time for the in-memory storage adapter.
    if (browser.browserType() === webkit)
      await page.addInitScript(() => {
        const send = window.fetch;
        window.fixtureUploads = new Map();
        window.fetch = async (url, init) => {
          if (init?.method === "PUT") {
            const reader = new FileReader();
            window.fixtureUploads.set(
              String(url),
              await new Promise((resolve, reject) => {
                reader.onload = () => resolve(reader.result.split(",")[1]);
                reader.onerror = reject;
                reader.readAsDataURL(init.body);
              }),
            );
          }
          return send(url, init);
        };
      });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      try {
        assert.equal(url.origin, origin);
        if (url.protocol === "blob:") return route.continue();
        if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
        if (url.pathname === "/bundle.js")
          return route.fulfill({ contentType: "text/javascript", body: js });
        if (url.pathname === "/api/admin/fotello/" + id) {
          const { op } = request.postDataJSON();
          requests.push(op);
          assert.ok(["status", "download"].includes(op));
          return route.fulfill({
            json: {
              session,
              ...(op === "download" && {
                url: origin + "/example.zip",
                counts: { processed: 2, total: 2 },
              }),
            },
          });
        }
        if (url.pathname.startsWith(prefix)) {
          assert.equal(request.method(), "PUT");
          assert.equal(request.headers()["content-type"], "image/jpeg");
          assert.equal(request.headers()["x-upsert"], "false");
          if (failUpload) {
            failUpload = false;
            return route.fulfill({ status: 503, body: "" });
          }
          const body =
            browser.browserType() === webkit
              ? Buffer.from(
                  await page.evaluate((url) => window.fixtureUploads.get(url), request.url()),
                  "base64",
                )
              : request.postDataBuffer();
          uploads.push(body);
          test.files.set(url.pathname.slice(prefix.length), body);
          return route.fulfill({ json: {} });
        }
        assert.equal(url.pathname, "/api/admin/listing-photos/" + id);
        const { op } = request.postDataJSON();
        writes.push(op);
        const response = await test.api.additions.POST(
          new Request(url, { method: "POST", headers: request.headers(), body: request.postData() }),
          { params: Promise.resolve({ bookingId: id }) },
        );
        return route.fulfill({ status: response.status, json: await response.json() });
      } catch (error) {
        errors.push(error.message);
        await route.abort();
      }
    });
    const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    const click = (locator) => (touch ? locator.tap() : locator.click());
    const fits = async () => {
      assert.deepEqual(errors, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
        false,
      );
      assert.equal(await page.evaluate(() => !!window.lightroomMounted), false);
    };
    const choose = async (entries) => {
      const files = page.waitForEvent("filechooser");
      await click(button(/Upload my photos/));
      await (await files).setFiles(entries);
    };
    const local = (name, i) => ({ name, mimeType: "image/jpeg", buffer: jpgs[i] });
    try {
      await page.goto(origin);
      await expect(button(/From Fotello/)).toContainText("3 edits ready");
      const offer = button("Import iGUIDE photos");
      await expect(offer).toHaveCount(0);
      await fits();
      const previous = (await test.read()).review.fingerprint;
      await click(button(/From Fotello/));
      await expect(button("Add 3 photos to listing")).toBeEnabled();
      await expect(
        page.getByRole("list", { name: "Finished photos" }).getByRole("checkbox"),
      ).toHaveCount(3);
      await expect(page.locator("canvas").first()).not.toHaveAttribute("width", "0");
      await fits();
      await click(button("Clear"));
      await expect(button("Add 0 photos to listing")).toBeDisabled();
      await click(button("Select all"));
      await click(button("Enlarge Fotello 02.jpg"));
      const modal = page.getByRole("dialog");
      await expect(modal).toBeVisible();
      await click(modal.getByRole("checkbox"));
      await click(button("Next photo"));
      await click(button("Previous photo"));
      await click(button("Close preview"));
      assert.equal((await test.read()).review.fingerprint, previous);
      assert.equal(test.files.size, 0);
      assert.ok(test.downloads.every((d) => d.size === "mls"));
      assert.equal(uploads.length, 0);
      await click(button("Add 2 photos to listing"));
      await expect(page.getByText("2 photos added to the listing.")).toBeVisible();
      await expect(button(/From Fotello/)).toContainText("1 to add · 2 in gallery");
      assert.equal((await test.read()).review.contents.photos, 2);
      assert.deepEqual(
        test.downloads.filter((d) => d.size === "original").map((d) => d.index),
        [0, 2],
      );
      const ids = test.tables.booking_listing_photos[0].published.map((p) => p.asset);
      assert.equal(ids.length, 2);
      await click(button(/From Fotello/));
      await expect(button("Add 1 photo to listing")).toBeEnabled();
      await expect(page.getByText(/2 already included/)).toBeVisible();
      await click(button("Back"));
      await choose([local("own-1.jpg", 3), local("own-2.jpg", 4)]);
      await expect(button("Add 2 photos to listing")).toBeEnabled();
      await click(page.getByRole("checkbox", { name: "Include own-1.jpg" }));
      await fits();
      assert.equal(uploads.length, 0);
      failUpload = true;
      await click(button("Add 1 photo to listing"));
      await expect(page.getByRole("alert")).toContainText("own-2.jpg");
      assert.equal((await test.read()).review.contents.photos, 2);
      await click(button("Add 1 photo to listing"));
      await expect(page.getByText("1 photo added to the listing.")).toBeVisible();
      assert.deepEqual(uploads, [jpgs[4]]);
      assert.equal((await test.read()).review.contents.photos, 3);
      await click(button("Undo"));
      await expect(page.getByText(/Removed the last/)).toBeVisible();
      assert.deepEqual(
        test.tables.booking_listing_photos[0].published.map((p) => p.asset),
        ids,
      );
      assert.equal(await page.evaluate(() => window.refreshed), 3);
      await choose([{ name: "sample.ARW", buffer: jpgs[0], mimeType: "application/octet-stream" }]);
      await expect(page.getByRole("alert")).toContainText("finished JPEG");
      await click(button("Back"));
      if (width === 820) {
        // The fallback must survive the error clearing as the ZIP is prepared.
        test.otherVariant = "different-variant";
        await click(button(/From Fotello/));
        await expect(page.getByRole("alert")).toContainText("unavailable");
        await click(button("Prepare full-size ZIP"));
        await expect(page.getByRole("link", { name: "Download ZIP" })).toHaveAttribute(
          "href",
          origin + "/example.zip",
        );
        await click(button("Back"));
      }
      if (width === 390) {
        test.tables.booking_fotello_sessions[0].state.batch = null;
        session.batch = null;
        session.legacy = true;
        await click(button(/From Fotello/));
        await click(button("Prepare full-size ZIP"));
        await expect(page.getByRole("link", { name: "Download ZIP" })).toHaveAttribute(
          "href",
          origin + "/example.zip",
        );
        const selection = page.waitForEvent("filechooser");
        await click(button("Choose ZIP or JPEGs"));
        await (
          await selection
        ).setFiles({
          name: "Originals.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(zipSync({ "full/a.JPG": jpgs[0], "full/b.jpg": jpgs[3] }, { level: 0 })),
        });
        await expect(button("Add 2 photos to listing")).toBeEnabled();
        await click(button("Back"));
      }
      await fits();
      const batch = randomUUID(), updated = randomUUID();
      await page.evaluate(batch => window.release({ batch, count: 3 }), batch);
      await click(offer);
      await expect(page.getByText(/Matching photos will appear twice/)).toBeVisible();
      await fits();
      await click(button("Cancel"));
      assert.deepEqual(await page.evaluate(() => window.imports), []);
      await click(offer);
      await click(button("Add 3 photos"));
      await expect(page.getByRole("alert")).toContainText("The gallery changed.");
      await click(button("Refresh gallery"));
      await expect(offer).toBeVisible();
      assert.equal(await page.evaluate(() => window.refreshed), 4);
      await page.evaluate(batch => window.release({ batch, count: 1 }), updated);
      await click(offer);
      await click(button("Add 1 photo"));
      await expect(page.getByText("1 photo from iGUIDE added to the listing.")).toBeVisible();
      await expect(offer).toHaveCount(0);
      assert.deepEqual(await page.evaluate(() => window.imports), [[id, batch], [id, updated]]);
      await fits();
      assert.ok(requests.every((op) => ["status", "download"].includes(op)));
      assert.equal(writes.filter((op) => op === "add").length, 2);
      assert.equal(writes.filter((op) => op === "undo").length, 1);
      assert.deepEqual(test.sent, []);
      assert.equal(test.billingCalls.length, 0);
      await click(page.locator("summary").filter({ hasText: "Lightroom Cloud" }));
      await expect(page.getByText("Optional tools")).toBeVisible();
      console.log(
        width,
        "px passed review, checkbox, add, retry, undo, file guards and optional Lightroom.",
      );
    } catch (error) {
      console.error(
        width,
        "px",
        errors,
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
      );
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
