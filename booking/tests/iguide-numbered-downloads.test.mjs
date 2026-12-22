import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { randomUUID as uuid } from "node:crypto";
import sharp from "sharp";
import { loadSource } from "./helpers/source-module.mjs";
import { unzip } from "./helpers/gallery-download.mjs";
import { keyedPhotos, listingPhotos } from "../lib/booking/iguide-photo-keys.ts";
import * as downloads from "../lib/media/gallery-download.ts";
import * as transforms from "../lib/media/finals/transforms.ts";
const require = createRequire(import.meta.url);
require("tsx/cjs");
const { listingMedia, pendingIGuidePhotos } = require("../lib/booking/listing-media.ts");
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
  const calls = [], edits = [], edited = new Map();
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
      deliveryBookingReader: async () => async () => ({ ...booking }),
      readDeliveryRows: async () => ({ data: [row] }),
    },
    "./download-layout": { readDownloadLayout: async () => layout, verifyDownload: async () => {} },
    "./iguide-photo-keys": { keyedPhotos, listingPhotos },
    "./listing-edits": {
      readListingEdits: async () => structuredClone(edits),
      readListingJpeg: async (_booking, pick) => edited.get(pick.version)(),
    },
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
  return { row, booking, get, calls, ids, layout, edits, edited };
}
test("a held iGUIDE is an admin count only until imported, then appends to the visible gallery and both ZIPs", async () => {
  const { row, booking, get, calls, ids, layout, edits, edited } = fixture();
  row.ready_at = null;
  row.external_id = booking.id + ":iguide-photos";
  const batch = row.metadata.pbm_photo_batch = uuid();
  const originals = ["device", "fotello", undefined].map((source, i) => {
    const asset = String(i + 1).repeat(32), version = uuid();
    edits.push({ id: asset, asset, source, original: null, version });
    edited.set(version, () => images[i]);
    return asset;
  });
  const photos = () => realtorMedia([row], booking, [], null, edits).photos.map(p => p.id);
  const archive = async size => unzip(Buffer.from(await (await get({ size }, zip)).arrayBuffer()));
  assert.deepEqual(pendingIGuidePhotos([row], booking), { batch, count: 3 });
  assert.deepEqual(photos(), originals);
  layout.order = [originals[2], originals[1], originals[0]];
  layout.hidden = [originals[1]];
  assert.deepEqual(await archive("gallery"), [["001.jpg", images[2]], ["002.jpg", images[0]]]);
  assert.equal((await archive("mls")).length, 2);
  assert.equal((await get({ single: ids[0] })).status, 409);
  assert.deepEqual(calls, []);
  row.ready_at = "released";
  assert.equal(pendingIGuidePhotos([row], booking), null);
  assert.deepEqual(photos(), [...originals, ...ids]);
  assert.deepEqual(await archive("gallery"), [
    ["001.jpg", images[2]], ["002.jpg", images[0]],
    ["003.jpg", images[0]], ["004.jpg", images[1]], ["005.jpg", images[2]],
  ]);
  assert.equal((await archive("mls")).length, 5);
  assert.deepEqual(calls, [0, 1, 2, 0, 1, 2]);
  assert.deepEqual(layout.hidden, [originals[1]]);
});

test("only an actual held, linked, usable photo set can offer a studio import", () => {
  const { row, booking } = fixture();
  row.ready_at = null;
  row.external_id = booking.id + ":iguide-photos";
  const offer = (metadata, changes) => pendingIGuidePhotos(
    [{ ...row, metadata: { ...row.metadata, ...metadata } }], { ...booking, ...changes },
  );
  assert.equal(offer(), null);
  const batch = row.metadata.pbm_photo_batch = uuid();
  assert.deepEqual(offer({ image_urls: [row.metadata.image_urls[0]] }), { batch, count: 1 });
  for (const changes of [
    { image_urls: [] }, { photo_source: "preview" }, { portal_id: "different" },
    { image_urls: [zip.href] }, { image_urls: ["https://other.invalid/one.jpg"] },
    { image_urls: [base + "doc/floor_main.jpg"] }, { alias: "another_shoot" },
    { image_urls: [base + "doc/front.image"] }, { image_urls: [base + "doc/embed_preview.jpg"] },
    { image_urls: [row.metadata.image_urls[0], row.metadata.image_urls[0]] }, { manual_entry: true },
  ]) assert.equal(offer(changes), null);
  assert.equal(offer({}, { status: "cancelled" }), null);
  assert.equal(offer({}, { iguide_id: null }), null);
  assert.equal(offer({}, { id: uuid() }), null);
});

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
test("a ZIP cannot finish after the viewer loses download access mid-stream", async () => {
  const { get, booking } = fixture();
  const response = await get({ size: "gallery" });
  assert.equal(response.status, 200);
  booking.realtor_media_access = "view";
  await assert.rejects(response.arrayBuffer(), /Listing changed/);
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

test("a Lightroom replacement keeps its position in singles, full ZIP and MLS until restored", async () => {
  const { get, ids, layout, edits, edited, calls } = fixture();
  const version = uuid(), asset = "a".repeat(32);
  const bytes = await sharp({ create: { width: 1620, height: 1080, channels: 3, background: "#a22c96" } }).jpeg().toBuffer();
  edits.push({ asset, id: ids[2], version, original: ids[2] });
  edited.set(version, () => bytes);
  const single = await get({ single: ids[2] });
  assert.match(single.headers.get("content-disposition"), /001.jpg/);
  assert.deepEqual(Buffer.from(await single.arrayBuffer()), bytes);
  const gallery = await get({ size: "gallery" });
  assert.deepEqual(unzip(Buffer.from(await gallery.arrayBuffer())), [["001.jpg", bytes], ["002.jpg", images[0]]]);
  assert.deepEqual(calls, [0]);
  const mls = await get({ size: "mls" });
  const [[name, photo]] = unzip(Buffer.from(await mls.arrayBuffer()));
  assert.equal(name, "001.jpg");
  const expected = await transforms.transformFinalJpeg(bytes, "mls", { signal: AbortSignal.timeout(5000) });
  assert.deepEqual(photo, expected.bytes);
  layout.hidden.push(ids[2]);
  assert.equal((await get({ single: ids[2] })).status, 409);
  assert.deepEqual(unzip(Buffer.from(await (await get({ size: "gallery" })).arrayBuffer())), [["001.jpg", images[0]]]);
  layout.hidden.pop();
  edits.length = 0;
  assert.deepEqual(Buffer.from(await (await get({ single: ids[2] })).arrayBuffer()), images[2]);
});

test("an approved copy can be ordered, downloaded alone and kept when its original is hidden", async () => {
  const { get, ids, layout, edits, edited, calls } = fixture();
  const version = uuid(), asset = "b".repeat(32);
  edits.push({ asset, id: asset, original: ids[1], version });
  edited.set(version, () => images[1]);
  layout.order.unshift(asset);
  const all = await get({ size: "gallery" }, zip);
  assert.deepEqual(unzip(Buffer.from(await all.arrayBuffer())), [
    ["001.jpg", images[1]], ["002.jpg", images[2]], ["003.jpg", images[0]],
  ]);
  assert.deepEqual(calls, [2, 0]);
  assert.equal((await get({ single: ids[1] })).status, 409);
  edited.set(version, () => { edits.pop(); return images[1]; });
  await assert.rejects(async () => (await get({ single: asset })).arrayBuffer(), /Gallery changed/);
});

test("an added Lightroom photo works without an iGUIDE, including view-only and download permissions", async () => {
  const { row, booking, get, edits, edited } = fixture();
  const version = uuid(), asset = "c".repeat(32);
  row.metadata.image_urls = [];
  edits.push({ asset, id: asset, original: null, version });
  edited.set(version, () => images[1]);
  const assets = realtorMedia([], booking, [], null, edits);
  assert.equal(assets.photos.length, 1);
  assert.equal(assets.downloads.length, 2);
  assert.ok(!JSON.stringify(assets).includes(version));
  assert.deepEqual(unzip(Buffer.from(await (await get({ size: "gallery" })).arrayBuffer())), [["001.jpg", images[1]]]);
  booking.realtor_media_access = "view";
  const view = realtorMedia([], booking, [], null, edits);
  assert.equal(view.downloads.length, 0);
  assert.equal(view.photos[0].url, "/api/listing-proof/" + booking.id + "?photo=0");
  assert.equal((await get({ single: asset })).status, 409);
});
