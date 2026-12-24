// Run from booking with node tests/booking-videos.browser.mjs. No real provider requests.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";
import { expect } from "playwright/test";
import { samples } from "./shoot/samples.mjs";

const root = process.cwd();
const require = createRequire(import.meta.url);
require("tsx/cjs");
const config = require("../tailwind.config.ts").default;
config.content = [
  root + "/app/admin/bookings/**/*.tsx",
  root + "/components/media/**/*.tsx",
];
const style = (
  await require("postcss")([
    require("tailwindcss")(config),
    require("autoprefixer"),
  ]).process(
    ["globals.css", "precision-skin.css", "admin/studio-workspace.css"]
      .map((name) => readFileSync(root + "/app/" + name, "utf8"))
      .join("\n"),
    { from: root + "/app/globals.css" },
  )
).css;
const bundle = await build({
  stdin: {
    loader: "tsx",
    resolveDir: root,
    contents: [
      'import {createRoot} from "react-dom/client";',
      'import Studio from "./app/admin/bookings/[id]/VideoLinksSection";',
      'import Player from "./components/media/VideoDelivery";',
      'import {videoItems} from "./lib/booking/videos";',
      'const root=createRoot(document.querySelector("#root"));',
      "window.renderVideos=({booking,rows,view=false,proof=false})=>{",
      "const items=videoItems(rows,booking,!proof||!view);",
      "root.render(view?<Player items={items} canCopy={!proof}/>:<Studio bookingId={booking} items={items} download={!proof} hosting cancelled={false}/>);};",
    ].join("\n"),
  },
  plugins: [
    {
      name: "router",
      setup(b) {
        b.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: "router",
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents:
            "const router={refresh(){window.refreshes++}}; export const useRouter=()=>router;",
        }));
      },
    },
  ],
  outdir: "out",
  bundle: true,
  platform: "browser",
  jsx: "automatic",
  minify: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const js = bundle.outputFiles.find((out) => out.path.endsWith(".js")).text;
const moduleStyle = bundle.outputFiles.find((out) =>
  out.path.endsWith(".css"),
).text;
const origin = "https://booking.invalid";
const uploadHost = "https://upload.videodelivery.net";
const poster = process.env.VIDEO_TEST_STILL
  ? readFileSync(process.env.VIDEO_TEST_STILL)
  : (await samples())[0];
const safari = process.env.BOOKING_TEST_WEBKIT === "1";
const browser = safari
  ? await webkit.launch({ executablePath: process.env.BOOKING_WEBKIT_PATH })
  : await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
const capture = process.env.VIDEO_SCREENSHOTS;
const booking = randomUUID(),
  film = randomUUID(),
  social = randomUUID(),
  share = randomUUID();
const rows = [
  {
    id: social,
    type: "video",
    source: "manual",
    url: "https://www.youtube.com/shorts/AbC1234-def",
    metadata: {
      delivery_label: "Vertical cut",
      video_source: "youtube",
      video_website: false,
    },
  },
  {
    id: film,
    type: "video",
    source: "manual",
    url: "https://pixelblastermedia.com/portal/videos/" + booking + "/" + film,
    metadata: {
      video_source: "stream",
      video_width: 1920,
      video_height: 1080,
      video_seconds: 156,
      video_main: true,
      delivery_label: "Claremont Manor",
      video_share: share,
    },
  },
  {
    id: randomUUID(),
    type: "video",
    source: "manual",
    url: "https://www.dropbox.com/scl/fi/demo/demo.mp4?rlkey=example&dl=0",
    metadata: {
      delivery_label: "Full-resolution video",
      video_source: "dropbox",
      delivery_kind: "download",
    },
  },
];
try {
  for (const width of [320, 390, 820, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 920 },
      isMobile: width < 1000,
      hasTouch: width < 1000,
    });
    page.setDefaultTimeout(9000);
    const calls = [],
      errors = [],
      external = [],
      sessions = new Map(),
      offsets = [];
    let pause = false;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (req.url() === origin + "/")
        return route.fulfill({
          contentType: "text/html",
          body:
            '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
            style +
            moduleStyle +
            '</style></head><body data-pixel-default-palette="true"><main class="pixel-app-skin studio-workspace admin-earth realtor-theme realtor-backdrop" data-pixel-default-palette="true">' +
            '<div class="precision-shoot-workspace" id="root" style="max-width:1160px;padding:clamp(10px,3vw,36px);margin:auto"></div></main></body></html>',
        });
      if (
        u.origin === origin &&
        u.pathname === "/api/admin/bookings/" + booking + "/videos"
      ) {
        if (req.method() === "GET")
          return route.fulfill({
            json: {
              pending: Array.from(sessions.values())
                .filter((s) => !s.done)
                .map((s) => ({
                  id: s.id,
                  title: s.title,
                  state: "uploading",
                  expires_at: new Date(Date.now() + 3600000).toISOString(),
                })),
            },
          });
        const body = req.postDataJSON();
        calls.push(body);
        if (body.action === "reserve") {
          if (!sessions.has(body.fingerprint))
            sessions.set(body.fingerprint, {
              id: randomUUID(),
              title: body.title,
              size: body.size,
              offset: 0,
            });
          const session = sessions.get(body.fingerprint);
          return route.fulfill({
            json: { id: session.id, uploadUrl: uploadHost + "/" + session.id },
          });
        }
        if (body.action === "finish") {
          const session = Array.from(sessions.values()).find(
            (s) => s.id === body.id,
          );
          assert.ok(session);
          session.done = session.offset === session.size;
          return route.fulfill({
            json: { status: session.done ? "ready" : "waiting" },
          });
        }
        return route.fulfill({ json: { status: "ready" } });
      }
      if (u.origin === uploadHost) {
        const session = Array.from(sessions.values()).find(
          (s) => "/" + s.id === u.pathname,
        );
        assert.ok(session);
        const headers = {
          "Access-Control-Allow-Origin": origin,
          "Tus-Resumable": "1.0.0",
          "Access-Control-Allow-Methods": "HEAD, PATCH, OPTIONS",
          "Access-Control-Allow-Headers":
            "Tus-Resumable, Upload-Offset, Content-Type, Upload-Length, X-Requested-With",
          "Access-Control-Expose-Headers":
            "Upload-Offset, Upload-Length, Tus-Resumable",
          "Upload-Length": String(session.size),
        };
        if (req.method() === "OPTIONS")
          return route.fulfill({ status: 204, headers });
        if (req.method() === "PATCH") {
          const offset = Number(req.headers()["upload-offset"]);
          offsets.push(offset);
          assert.equal(offset, session.offset);
          if (pause && offset > 0) {
            await page.evaluate(() => window.uploadBytes.shift());
            await page.waitForTimeout(450);
            return route.abort().catch(() => {});
          }
          // WebKit's interception API omits Blob bodies. Inspect the browser's
          // actual XHR payload length too, without retaining any uploaded bytes.
          const bytes = await page.evaluate(() => window.uploadBytes.shift());
          assert.equal(req.postDataBuffer()?.length ?? bytes, bytes);
          assert.ok(bytes > 0 && bytes <= 10 * 1024 * 1024);
          session.offset += bytes;
        }
        return route.fulfill({
          status: req.method() === "HEAD" ? 200 : 204,
          headers: { ...headers, "Upload-Offset": String(session.offset) },
        });
      }
      if (u.origin === origin && u.pathname.startsWith("/portal/videos/")) {
        if (u.searchParams.has("poster"))
          return route.fulfill({
            contentType: process.env.VIDEO_TEST_STILL
              ? "image/webp"
              : "image/jpeg",
            body: poster,
          });
        return route.fulfill({
          contentType: "text/html",
          body: "<p>Fixture player</p>",
        });
      }
      external.push(req.url());
      return route.fulfill({ contentType: "text/html", body: "Fixture only" });
    });
    await page.goto(origin);
    await page.evaluate(() => {
      window.refreshes = 0;
      window.uploadBytes = [];
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function (body) {
        if (body instanceof Blob) window.uploadBytes.push(body.size);
        return send.call(this, body);
      };
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      });
    });
    await page.addScriptTag({ content: js });
    const render = (view = false, proof = false) =>
      page.evaluate((v) => window.renderVideos(v), {
        booking,
        rows,
        view,
        proof,
      });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    const fits = async () => {
      const result = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - window.innerWidth,
        overflow: Array.from(
          document.querySelectorAll("dialog[open],section,form"),
        ).filter((node) => node.scrollWidth > node.clientWidth + 2).length,
      }));
      assert.ok(
        result.doc <= 2 && result.overflow === 0,
        JSON.stringify({ width, ...result }),
      );
    };
    const shot = async (name) => {
      if (!capture || safari || ![390, 1280].includes(width)) return;
      await page.evaluate(() =>
        Promise.all(
          Array.from(document.images, (img) => img.decode().catch(() => {})),
        ),
      );
      await page.screenshot({
        path: capture + "/" + name + "-" + width + ".png",
        fullPage: name !== "dropbox",
      });
    };
    await render();
    await expect(button("Play Claremont Manor")).toBeVisible();
    await fits();
    await shot("studio");
    await button("Add video").click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Dropbox" }).click();
    await expect(dialog.getByLabel("Download link")).toBeChecked();
    const dropboxUrl = dialog.getByLabel("Dropbox file or folder");
    const displayName = dialog.getByLabel("Display name");
    const first = "https://www.dropbox.com/scl/fi/a/file.mp4?rlkey=abc&dl=0";
    const second = "https://www.dropbox.com/scl/fi/b/Walkthrough.mp4?rlkey=def";
    await dropboxUrl.fill(first);
    await displayName.fill("Carousel");
    await fits();
    await shot("dropbox");
    await dialog.getByRole("button", { name: "Save and add another" }).click();
    await expect(dialog.getByRole("status")).toContainText("Carousel");
    await expect(dropboxUrl).toHaveValue("");
    await expect(displayName).toHaveValue("");
    await expect(dropboxUrl).toBeFocused();
    await expect(dialog.getByLabel("Download link")).toBeChecked();
    await dropboxUrl.fill(second);
    await expect(displayName).toHaveAttribute("placeholder", "Walkthrough");
    await dialog.getByLabel("Play in page").check();
    await fits();
    await dialog.getByRole("button", { name: "Add to delivery" }).click();
    await expect(dialog).not.toBeVisible();
    assert.deepEqual(
      calls.filter((c) => c.action === "add"),
      [
        {
          action: "add",
          source: "dropbox",
          title: "Carousel",
          url: first,
          play: false,
          download: true,
        },
        {
          action: "add",
          source: "dropbox",
          title: "Walkthrough",
          url: second,
          play: true,
          download: true,
        },
      ],
    );
    await button("Revoke public link").click();
    await dialog.getByRole("button", { name: "Close" }).click();
    assert.ok(!calls.some((c) => c.action === "unshare"));
    await page.getByRole("button", { name: /Vertical cut.*YouTube/ }).click();
    await button("Make main video").click();
    await expect
      .poll(() => calls.some((c) => c.action === "main" && c.id === social))
      .toBe(true);
    await button("Play Vertical cut").click();
    await expect(page.locator("iframe")).toHaveAttribute(
      "src",
      /^https:\/\/www.youtube-nocookie.com\/embed\/AbC1234-def\?/,
    );
    await fits();
    await page.getByRole("button", { name: /Claremont Manor.*Main/ }).click();
    await button("Play Claremont Manor").click();
    await expect(page.locator("iframe")).toHaveAttribute(
      "src",
      "/portal/videos/" + booking + "/" + film + "?play=1",
    );
    await render(true);
    await expect(button("Add video")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: /Downloads/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Full-resolution video/ }),
    ).toHaveAttribute(
      "href",
      "https://dl.dropboxusercontent.com/scl/fi/demo/demo.mp4?rlkey=example&dl=1",
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await fits();
    await shot("realtor");
    await button("Copy link").click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("https://pixelblastermedia.com/listings/video/" + share);
    await button("Embed video").click();
    await button("Copy embed code").click();
    const code = await page.evaluate(() => window.copied);
    assert.ok(
      code.includes(share + "?embed=1") &&
        !code.includes(film) &&
        !code.includes(booking),
    );
    await fits();
    await render(true, true);
    await expect(page.getByRole("heading", { name: /Downloads/ })).toHaveCount(
      0,
    );
    await expect(button("Copy link")).toHaveCount(0);
    assert.ok(
      !(await page
        .locator("#root")
        .evaluate(
          (n, key) =>
            n.innerHTML.includes(key) || n.innerHTML.includes("rlkey"),
          share,
        )),
    );
    assert.ok(
      external.every((x) =>
        x.startsWith("https://www.youtube-nocookie.com/embed/"),
      ),
    );
    if (width === 390 || width === 1280) {
      await render();
      const upload = async (files) => {
        await button("MP4 file").click();
        await dialog.getByLabel("Choose MP4 files").setInputFiles(files);
        await dialog.getByRole("button", { name: "Upload privately" }).click();
      };
      const file = {
        name: "Walkthrough.mp4",
        mimeType: "video/mp4",
        buffer: Buffer.alloc(1024),
      };
      await upload([file, { ...file, name: "Social.mp4" }]);
      await expect
        .poll(
          () => Array.from(sessions.values()).filter((s) => s.done).length,
          { timeout: 15000 },
        )
        .toBe(2);
      await expect(button("Pause upload")).toHaveCount(0);
      assert.equal(await page.evaluate(() => localStorage.length), 0);
      if (width === 1280) {
        pause = true;
        await page.evaluate(() => {
          window.bigFile = new File(
            [new Uint8Array(10 * 1024 * 1024 + 1024)],
            "Tour.mp4",
            { type: "video/mp4", lastModified: 1000000 },
          );
        });
        async function bigMovie() {
          await button("MP4 file").click();
          await dialog.locator("input[type=file]").evaluate((element) => {
            const files = new DataTransfer();
            files.items.add(window.bigFile);
            element.files = files.files;
            element.dispatchEvent(new Event("change", { bubbles: true }));
          });
          await dialog
            .getByRole("button", { name: "Upload privately" })
            .click();
        }
        await bigMovie();
        await expect
          .poll(() => offsets.includes(10 * 1024 * 1024), {
            intervals: [10, 20, 40],
          })
          .toBe(true);
        await button("Pause upload").click();
        await expect(page.getByText(/Upload paused/)).toBeVisible();
        pause = false;
        await bigMovie();
        await expect
          .poll(
            () => Array.from(sessions.values()).filter((s) => s.done).length,
            { timeout: 15000 },
          )
          .toBe(3);
        assert.equal(offsets.at(-1), 10 * 1024 * 1024);
        assert.equal(sessions.size, 3);
      }
    }
    // Wait for any interrupted upload handler before closing its page.
    await page.unrouteAll({ behavior: "wait" });
    assert.deepEqual(errors, []);
    console.log((safari ? "WebKit" : "Chromium") + " " + width + " passed");
    await page.close();
  }
} finally {
  await browser.close();
}
