import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID as uuid } from "node:crypto";
import sharp from "sharp";
import { loadSource } from "./helpers/source-module.mjs";
import { unzip } from "./helpers/gallery-download.mjs";
import { keyedPhotos } from "../lib/booking/iguide-photo-keys.ts";
import * as downloads from "../lib/media/gallery-download.ts";
import * as transforms from "../lib/media/finals/transforms.ts";
const require = createRequire(import.meta.url);
require("tsx/cjs");
const { listingMedia } = require("../lib/booking/listing-media.ts");
const { readyMedia, realtorMedia } = require("../lib/booking/realtor-media.ts");
const { buildDeliveryLinks } = require("../lib/booking/delivery-links.ts");
const base = "https://youriguide.com/sample_road/",
  zip = new URL(base + "doc/gallery.zip");
const images = await Promise.all(
  ["red", "green", "blue"].map((background) =>
    sharp({ create: { width: 64, height: 44, channels: 3, background } })
      .jpeg()
      .toBuffer(),
  ),
);
function fixture() {
  const booking = {
      id: uuid(),
      status: "delivered",
      realtor_media_access: "download",
      iguide_id: "sample_road",
      iguide_portal_id: "ig",
    },
    urls = images.map((_, i) => base + "images/" + i + ".jpg?accessToken=fresh"),
    row = {
      id: uuid(),
      booking_id: booking.id,
      source: "iguide",
      type: "photo_gallery",
      url: base,
      ready_at: "today",
      metadata: {
        alias: booking.iguide_id,
        portal_id: "ig",
        photo_source: "gallery",
        image_urls: urls,
        high_res_photo_zip_url: zip.href + "?accessToken=secret",
      },
    };
  const ids = keyedPhotos(urls.map((url) => ({ url }))).map((p) => p.id);
  const layout = { order: [ids[2], ids[1], ids[0]], hidden: [ids[1]], revision: uuid() };
  const calls = [];
  const dependencies = {
    sharp: { default: sharp },
    "@/lib/integrations/iguide/bounded-media": loadSource(
      "lib/integrations/iguide/bounded-media.ts",
      { "node:async_hooks": require("node:async_hooks"), sharp: { default: sharp } },
      { Response, AbortSignal, Uint8Array },
    ),
    "@/lib/media/gallery-download": downloads,
    "@/lib/media/finals/transforms": transforms,
    "./delivery-reader": {
      deliveryBooking: async () => booking,
      readDeliveryRows: async () => ({ data: [row] }),
    },
    "./download-layout": { readDownloadLayout: async () => layout, verifyDownload: async () => {} },
    "./iguide-photo-keys": { keyedPhotos },
    "./listing-media": { listingMedia },
    "./realtor-media": { readyMedia },
    "./delivery-links": { buildDeliveryLinks },
  };
  const { downloadIGuidePhotos } = loadSource("lib/booking/iguide-download.ts", dependencies, {
    AbortSignal,
    Response,
    fetch: async (url, options) => {
      assert.equal(options.redirect, "error");
      assert.equal(options.cache, "no-store");
      const n = urls.indexOf(String(url));
      assert.notEqual(n, -1);
      calls.push(n);
      return new Response(images[n], { headers: { "content-type": "image/jpeg" } });
    },
  });
  const get = (query, legacy) =>
    downloadIGuidePhotos({}, booking.id, new URLSearchParams(query), new AbortController().signal, legacy);
  return { row, booking, get, calls, ids, layout };
}
test("iGUIDE uses actual ready images in saved order, even via an old ZIP link, and never fetches hidden ones", async () => {
  const { ids, get, calls, layout } = fixture();
  const archive = await get({ size: "gallery" }, zip);
  assert.equal(archive.status, 200);
  assert.deepEqual(unzip(Buffer.from(await archive.arrayBuffer())), [
    ["001.jpg", images[2]],
    ["002.jpg", images[0]],
  ]);
  assert.equal((await get({ single: ids[1] })).status, 409);
  const single = await get({ single: ids[0] });
  assert.match(single.headers.get("content-disposition"), /002\.jpg/);
  assert.deepEqual(Buffer.from(await single.arrayBuffer()), images[0]);
  assert.deepEqual(calls, [2, 0, 0]);
  const mls = await get({ size: "mls" });
  assert.deepEqual(unzip(Buffer.from(await mls.arrayBuffer())), [
    ["001.jpg", (await transforms.transformFinalJpeg(images[2], "mls")).bytes],
    ["002.jpg", (await transforms.transformFinalJpeg(images[0], "mls")).bytes],
  ]);
  assert.deepEqual(calls, [2, 0, 0, 2, 0]);
  layout.hidden = ids;
  assert.equal((await get({ size: "mls" }, zip)).status, 409);
  assert.equal((await get({ size: "mls", single: ids[2] })).status, 409);
});
test("iGUIDE proof mode, disabled access, expired galleries and preview-only images cannot substitute the provider ZIP", async () => {
  const { row, booking, calls, get, layout } = fixture();
  booking.realtor_media_access = "view";
  assert.equal((await get({ size: "gallery" }, zip)).status, 409);
  booking.realtor_media_access = "download";
  row.metadata.photo_source = "preview";
  assert.equal((await get({ size: "gallery" }, zip)).status, 409);
  row.metadata.image_urls = [];
  assert.equal((await get({ size: "gallery" }, zip)).status, 409);
  layout.revision = null;
  layout.hidden = [];
  layout.order = [];
  assert.equal(await get({ size: "gallery" }, zip), null);
  assert.equal((await get({ size: "gallery" }, new URL(base + "doc/gallery-mls.zip"))).status, 409);
  const files = realtorMedia([row], booking, [], null).downloads;
  assert.equal(files.length, 1);
  assert.match(files[0].label, /iGUIDE original/);
  row.ready_at = null;
  assert.equal((await get({ size: "gallery" }, zip)).status, 409);
  assert.equal(calls.length, 0);
});
