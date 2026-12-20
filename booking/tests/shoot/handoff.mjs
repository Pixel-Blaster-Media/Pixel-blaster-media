// Browser walkthrough from the same fixture booking. Every provider and byte
// destination is a Playwright response. No live account or network fallback.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { zipSync, unzipSync } from "fflate";
import sharp from "sharp";
import { samples } from "./samples.mjs";
import { fresh } from "../../lib/integrations/fotello/editor.ts";
import { runEditor, conflict } from "../../lib/integrations/fotello/workflow.ts";

const evidence = process.env.EVIDENCE_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const origin = "http://127.0.0.1:" + Number(process.env.SHOOT_PORT || 8767);
const compiled = await build({
  stdin: {
    loader: "jsx",
    resolveDir: process.cwd(),
    contents: `
    import {createRoot} from "react-dom/client";
    import Guide from "@/app/admin/bookings/[id]/IGuideSection";
    import Editor from "@/app/admin/bookings/[id]/FotelloEditor";
    const {bookingId,address}=window.sample;
    createRoot(document.querySelector("#root")).render(<main className="space-y-4">
      <h1 className="text-xl font-bold">{address} · Alex Morgan</h1>
      <p>Local test · Simulated iGUIDE and Fotello</p>
      <Guide bookingId={bookingId} scanAddress={address} portalApiConfigured job={null} initialIGuideId={null}
        initialPortalId={null} initialPhotoDownloads={{mls:null,highRes:null}}/>
      <Editor bookingId={bookingId}/>
    </main>);
  `,
  },
  platform: "browser",
  bundle: true,
  write: false,
  jsx: "automatic",
  format: "esm",
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  alias: { "@": process.cwd() },
  plugins: [
    {
      name: "synthetic-actions",
      setup(builder) {
        builder.onResolve({ filter: /^\.\/actions$/ }, () => ({ path: "actions", namespace: "test" }));
        builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `
      const call=(op,...args)=>fetch("/test-guide",{method:"POST",body:JSON.stringify({op,args})}).then(r=>r.json());
      export const listExistingIGuides=(...args)=>call("list",...args);
      export const syncIGuide=(...args)=>call("sync",...args);
      export const saveIGuideId=(...args)=>call("save",...args);
      export function createIGuideForBooking(){throw Error("Creation unavailable")}
      export const loadIGuideSetup=createIGuideForBooking,checkIGuideUpload=loadIGuideSetup,saveIGuidePhotoDownloads=loadIGuideSetup,listIGuideTeam=loadIGuideSetup;
    `,
        }));
      },
    },
  ],
});
const photos = await samples();
const processed = {};
for (const [index, file] of photos.entries()) {
  processed["proof-" + (index + 1) + ".jpg"] = await sharp(file)
    .modulate({ brightness: 0.85 })
    .jpeg()
    .toBuffer();
}
const browser = await chromium.launch({ executablePath: process.env.BOOKING_CHROME_PATH });
const results = [];
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const fixture = await page.request.get(origin + "/studio");
    const html = await fixture.text();
    const { bookingId, address } = JSON.parse(html.split("window.sample=")[1].split("</script>")[0]);
    let state = structuredClone(fresh);
    let created = 0,
      edits = 0,
      polls = 0;
    const writes = [],
      linked = [],
      puts = new Set();
    const raw = Array.from({ length: 15 }, (_, i) => ({
      name: "Capture-" + (i + 1) + ".ARW",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(1024, i + 1),
    }));
    const provider = {
      ticket: async (file) => ({
        uploadId: "exposure" + raw.findIndex((f) => f.name === file),
        url: origin + "/test-raw/" + file,
      }),
      async create(name) {
        assert.equal(name, address);
        created++;
        await wait(150);
        return "demoListing001";
      },
      async enhance(id, uploads) {
        assert.equal(id, "demoListing001");
        assert.deepEqual(
          uploads,
          [0, 1, 2].map((i) => "exposure" + (i + 3 * edits)),
        );
        await wait(70);
        edits++;
        return { editId: "edit" + edits, status: "pending", variantId: "variant" + edits };
      },
      async poll(id) {
        polls++;
        await wait(60);
        return { status: "completed", variantId: id.replace("edit", "variant") };
      },
      async download() {
        return { counts: { total: 5, processed: 5 }, url: origin + "/processed.zip" };
      },
    };
    await page.route("**/*", async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        p = url.pathname;
      try {
        assert.equal(url.origin, origin);
        if (p === "/styles.css") return r.continue();
        if (p === "/studio") return r.fulfill({ contentType: "text/html", body: html });
        if (p === "/bundle.js")
          return r.fulfill({ contentType: "text/javascript", body: compiled.outputFiles[0].text });
        if (p === "/favicon.ico") return r.fulfill({ status: 204 });
        if (p === "/test-guide") {
          const { op, args } = req.postDataJSON();
          assert.equal(args[0], bookingId);
          await wait(150);
          if (op === "list")
            return r.fulfill({
              json: {
                ok: true,
                tours: [
                  ["Unit 30", "igOther30", "2026-03-18"],
                  ["Unit 3", "igOld003", "2025-08-01"],
                  ["Unit 3", "igTest003", "2026-03-18"],
                ].map(([unit, id, date]) => ({
                  address: unit + " · 44 Sample Road",
                  id,
                  updatedAt: date,
                  status: "published",
                  alias: "demo_" + id,
                })),
              },
            });
          if (op === "save") linked.push([args[1], args[2]]);
          return r.fulfill({
            json: { ok: true, portalId: "igTest003", iguideId: "demo_igTest003", alias: "demo_igTest003" },
          });
        }
        if (p === "/api/admin/fotello/" + bookingId) {
          const input = req.postDataJSON();
          const result = await runEditor(
            {
              current: structuredClone(state),
              legacy: false,
              canEdit: true,
              name: address,
              fotello: provider,
              async save(expected, next) {
                if (state.revision !== expected) throw conflict();
                const revision = randomUUID();
                state = { ...structuredClone(next), revision };
                return revision;
              },
            },
            input,
          );
          return r.fulfill({ json: result });
        }
        if (p.startsWith("/test-raw/")) {
          const f = raw.find((f) => p.endsWith("/" + f.name));
          assert.equal(req.method(), "PUT");
          assert.ok(f.buffer.equals(req.postDataBuffer()));
          assert.ok(!puts.has(f.name));
          puts.add(f.name);
          return r.fulfill({ status: 200, body: "" });
        }
        if (p === "/processed.zip")
          return r.fulfill({ contentType: "application/zip", body: Buffer.from(zipSync(processed)) });
        writes.push(p);
        return r.abort();
      } catch (e) {
        errors.push(e.message);
        console.log(e.message.slice(0, 100));
        return r.abort();
      }
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const capture = async (name, locator) => {
      if (evidence)
        await locator.screenshot({
          path: path.join(evidence, name + "-" + (mobile ? "phone" : "desktop") + ".png"),
        });
    };
    try {
      await page.goto(origin + "/studio", { waitUntil: "domcontentloaded" });
      await button("Choose existing iGUIDE").click();
      const choice = page.getByRole("button", { name: /igTest003/ });
      await choice.waitFor();
      await capture("tour-picker", page.locator("#iguide"));
      await choice.click();
      await page.getByText("Tour linked and media refreshed.").first().waitFor();
      assert.deepEqual(linked, [
        ["igTest003", { alias: "demo_igTest003", previousPortal: null, previousAlias: null }],
      ]);
      const editor = page.getByRole("region", { name: "Fotello editing" });
      const pick = page.waitForEvent("filechooser");
      await button("Choose photos").click();
      await (await pick).setFiles(raw);
      await page.getByLabel("HDR grouping").selectOption("3");
      await button("Upload to Fotello").click();
      await editor.getByRole("checkbox").check();
      assert.equal(puts.size, 15);
      assert.equal(created, 0);
      await button("Send to Fotello").evaluate((el) => {
        el.click();
        el.click();
      });
      await editor.getByText("0 of 5 edits ready").waitFor();
      await editor.locator("button").filter({ hasText: "Refresh" }).first().click();
      await button("Prepare ZIP").click();
      await capture("fotello", editor);
      const dest = await page.getByRole("link", { name: "Download originals" }).getAttribute("href");
      assert.equal(dest, origin + "/processed.zip");
      const archive = await page.evaluate(
        async (url) => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),
        dest,
      );
      const proof = unzipSync(new Uint8Array(archive));
      assert.equal(Object.keys(proof).length, 5);
      photos.forEach((photo, i) => assert.ok(!photo.equals(proof["proof-" + (i + 1) + ".jpg"])));
      assert.deepEqual([created, edits, polls], [1, 5, 5]);
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      // The manual finishing boundary is explicit. The preview injects a
      // different set of generated JPEGs, never the provider ZIP.
      await page.unrouteAll({ behavior: "wait" });
      await page.route("**/*", (r) =>
        new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
      );
      await page.goto(origin + "/studio?tab=upload");
      await page.getByLabel("Upload finished JPEGs").waitFor({ state: "attached" });
      await button("Try five sample JPEGs").click();
      await button("Select batch in file order").click();
      await page
        .getByText(/5 selected/)
        .first()
        .waitFor();
      await button("Save review order").click();
      await button("Approve selected finals").waitFor();
      const snapshot = await (await page.request.get(origin + "/api/photo-finals/" + bookingId)).json();
      assert.deepEqual(
        snapshot.draft,
        snapshot.versions.slice(0, 5).map((v) => v.id),
      );
      await page.goto(origin + "/studio");
      await page.getByText("001 · Cover").waitFor();
      assert.equal(await page.locator('section[aria-label="Review gallery order"] img').count(), 5);
      await page.goto(origin + "/realtor");
      await button("Download Photos").waitFor();
      await button("View 3D Tour").waitFor();
      await button("View Floor Plans").waitFor();
      assert.deepEqual(errors, []);
      const summary = {
        mobile,
        linked,
        rawPuts: puts.size,
        created,
        edits,
        polls,
        outputProofs: 5,
        selectedFinals: snapshot.draft.length,
      };
      console.log(summary);
      results.push(summary);
    } catch (e) {
      console.log(errors, (await page.locator("body").innerText()).slice(-420));
      throw e;
    } finally {
      await page.close();
    }
  }
  if (evidence)
    await writeFile(path.join(evidence, "handoff-results.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
  await browser.close();
}
