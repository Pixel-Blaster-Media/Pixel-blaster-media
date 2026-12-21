import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { build } from "esbuild";
import sharp from "sharp";
import { loadSource } from "./helpers/source-module.mjs";
import { proofResponse } from "../lib/media/proof.ts";
import { createFinalsHandler } from "../lib/media/finals/http.ts";

const compiled = await build({
  entryPoints: ["lib/booking/realtor-media.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
});
const mod = { exports: {} };
new Function("module", "require", compiled.outputFiles[0].text)(mod, createRequire(import.meta.url));
const { realtorMedia } = mod.exports;
const booking = {
  id: randomUUID(),
  iguide_id: "sample_road",
  iguide_portal_id: "igSample",
  status: "delivered",
  realtor_media_access: "download",
};
const base = "https://youriguide.com/sample_road/";
test("manual iGUIDE ZIPs cannot outlive a relink or mix addresses", () => {
  const url = base + "doc/gallery.zip";
  const manual = { ...row("photo_gallery", { manual_entry: true, high_res_photo_zip_url: url }), url };
  const packages = (entry, b = booking) => realtorMedia([entry], b, [], null).downloads.length;
  assert.equal(packages(manual), 1);
  assert.equal(packages(manual, { ...booking, iguide_portal_id: "igRepeat" }), 0);
  const legacy = { ...manual, metadata: { manual_entry: true, high_res_photo_zip_url: url } };
  assert.equal(packages(legacy), 1);
  assert.equal(packages(legacy, { ...booking, iguide_id: "other_unit" }), 0);
  assert.equal(packages(legacy, { ...booking, iguide_id: null }), 0);
  legacy.metadata.mls_photo_zip_url = "https://youriguide.com/other_unit/doc/gallery-mls.zip";
  assert.equal(packages(legacy), 0);
});
const row = (type, metadata = {}) => ({
  id: randomUUID(),
  source: "iguide",
  booking_id: booking.id,
  ready_at: "2026-01-01",
  type,
  url: base,
  metadata: {
    alias: booking.iguide_id,
    portal_id: booking.iguide_portal_id,
    asset_manifest: "1",
    ...metadata,
  },
});
const gallery = row("photo_gallery", {
  image_urls: [base + "images/private.jpg?accessToken=secret"],
  photo_source: "gallery",
  mls_photo_zip_url: base + "doc/gallery-low-res.zip?accessToken=secret",
});
const rows = [
  gallery,
  row("floor_plan", {
    pdf_imperial: base + "doc/floorplan_imperial.pdf",
    jpg_imperial: [{ url: base + "doc/floor_imperial_en_1.jpg?accessToken=secret", floorName: "Main floor" }],
  }),
  row("virtual_tour"),
  { ...row("video"), source: "manual", url: "https://example.invalid/video.mp4" },
  { ...row("video"), source: "manual", url: "https://vimeo.com/example" },
];
const pixel = ["photos_full_res", "photos_mls"].map((slot) => ({
  category: "photos",
  label: slot,
  url: "/api/photo-finals/" + booking.id + "?download=" + slot,
  source: "pixel_release",
  slot,
}));

test("proof projection excludes provider credentials, direct packages, PDFs, published-site links and video files", () => {
  const view = realtorMedia(rows, { ...booking, realtor_media_access: "view" }, pixel, "example");
  assert.doesNotMatch(JSON.stringify(view), /secret|private.jpg|\.zip|\.pdf|\.mp4|\/listings\/|\?download/);
  assert.equal(view.photos[0].url, "/api/listing-proof/" + booking.id + "?photo=0");
  assert.equal(view.videos.length, 1);
  assert.equal(view.downloads.length, 0);
  assert.match(view.floors.feet[0].url, /preview=1/);
  assert.match(view.embed, /sample_road/);
});

test("active booking keeps both photographer sizes separate from the ordered iGUIDE gallery", () => {
  const data = realtorMedia(rows, booking, pixel, "example");
  assert.deepEqual(
    data.downloads.map((d) => d.source),
    ["pixel_release", "pixel_release", "iguide", "iguide"],
  );
  assert.deepEqual(
    data.downloads.slice(0, 2).map((d) => d.slot),
    ["photos_mls", "photos_full_res"],
  );
  assert.deepEqual(
    data.downloads.slice(2).map((d) => d.url),
    ["gallery", "mls"].map((size) => "/api/bookings/" + booking.id + "/iguide-photos?size=" + size),
  );
  assert.doesNotMatch(JSON.stringify(data.downloads), /youriguide|secret/);
  assert.equal(data.pdfs.length, 1);
  assert.equal(data.website, "/listings/example");
  assert.equal(data.videos.length, 2);
  assert.equal(data.photos.length, 1);
  const ignored = realtorMedia(
    [
      { ...gallery, booking_id: randomUUID() },
      { ...gallery, ready_at: null },
      { ...gallery, source: "fotello" },
      { ...gallery, metadata: { ...gallery.metadata, portal_id: "other" } },
    ],
    booking,
    [],
    null,
  );
  assert.equal(
    ignored.photos.length + ignored.downloads.length + ignored.tours.length + ignored.pdfs.length,
    0,
  );
  assert.equal(realtorMedia(rows, { ...booking, status: "cancelled" }, pixel, "example").downloads.length, 0);
});

test("previews strip metadata, reduce resolution and mark the delivered bytes", async () => {
  const input = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: "white" } })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const response = await proofResponse(new Response(input));
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const image = sharp(await response.arrayBuffer());
  const meta = await image.metadata();
  assert.equal(meta.width, 960);
  assert.equal(meta.exif, undefined);
  assert.ok((await image.stats()).channels[0].min < 150);
  await assert.rejects(proofResponse(new Response("not an image")));
});

test("view-only identities cannot mint download grants, inspect review originals or access studio controls", async () => {
  const scope = { organizationId: randomUUID(), bookingId: booking.id, propertyId: randomUUID() };
  const env = {
    PHOTO_FINALS_ENABLED: "true",
    PHOTO_FINALS_ENVIRONMENT: "synthetic-local",
    NODE_ENV: "test",
    PHOTO_FINALS_SYNTHETIC_ACK: "isolated-no-network",
    PHOTO_FINALS_ALLOWED_SCOPES: JSON.stringify([scope]),
  };
  const state = {
    complete: true,
    release: { id: randomUUID(), revision_number: 1 },
    versions: [],
    items: [{ id: randomUUID() }],
    packages: ["mls_zip", "full_res_zip"].map((package_type) => ({ package_type, id: randomUUID() })),
  };
  const identity = {
    actorId: randomUUID(),
    operator: false,
    scope,
    delivery: { viewOnly: true, requests: true },
  };
  const calls = [];
  const route = createFinalsHandler({
    authorize: async () => identity,
    allowOperatorStudio: () => true,
    allowRoom: () => true,
    runtime: async () => ({
      env,
      db: {
        rpc: async (name) => {
          calls.push(name);
          return { data: name === "photo_finals_current" ? state : true, error: null };
        },
      },
    }),
  });
  const read = (query) =>
    route(new Request("https://example.invalid/api/photo-finals/" + booking.id + query), booking.id);
  assert.equal((await read("?download=" + state.packages[0].id)).status, 403);
  assert.equal((await read("?review=" + state.items[0].id)).status, 403);
  assert.equal((await read("?gallery=" + state.release.id + "&single=" + state.items[0].id)).status, 403);
  assert.equal((await read("?gallery=" + state.release.id + "&pick=" + state.items[0].id)).status, 403);
  assert.ok(!calls.includes("photo_finals_download_begin"));
  const preview = await (await read("")).json();
  assert.deepEqual(preview.gallery.downloads, []);
  assert.equal(preview.studioPropertyId, undefined);
  assert.equal(preview.resumable, undefined);
  identity.operator = true;
  const studio = await (await read("")).json();
  assert.equal(studio.studioPropertyId, scope.propertyId);
  assert.equal(studio.roomEnabled, true);
  assert.equal(studio.gallery.downloads.length, 2);
});

test("only a current admin revision can change the two booking settings", async () => {
  const org = randomUUID();
  const revalidated = [];
  let saved;
  const db = {
    from(table) {
      assert.equal(table, "bookings");
      const where = {};
      const q = {
        update(value) {
          saved = value;
          return q;
        },
        eq(field, value) {
          where[field] = value;
          return q;
        },
        neq(field, value) {
          assert.equal(field, "status");
          assert.equal(value, "cancelled");
          return q;
        },
        select() {
          return q;
        },
        async maybeSingle() {
          assert.equal(where.organization_id, org);
          assert.equal(where.id, booking.id);
          return { data: where.lifecycle_version === 3 ? { property_id: "property" } : null, error: null };
        },
      };
      return q;
    },
  };
  const { saveRealtorAccess } = loadSource("app/admin/bookings/[id]/realtor-access.ts", {
    "next/cache": { revalidatePath: (path) => revalidated.push(path) },
    "@/lib/auth/require-admin": { requireAdmin: async () => ({ organizationId: org }) },
    "@/lib/supabase/server": { getServerSupabase: async () => db },
    "@/lib/media/finals/manifest": { UUID: /^[a-f0-9-]{36}$/ },
  });
  for (const args of [
    [3, "open", true],
    [0, "view", true],
    [3, "download", "true"],
  ]) {
    assert.ok((await saveRealtorAccess(booking.id, ...args)).error);
    assert.equal(saved, undefined);
  }
  assert.ok((await saveRealtorAccess(booking.id, 2, "view", true)).error);
  assert.equal(revalidated.length, 0);
  assert.ok((await saveRealtorAccess(booking.id, 3, "view", true)).ok);
  assert.deepEqual({ ...saved }, { realtor_media_access: "view", allow_staging_requests: true });
  assert.ok(revalidated.includes("/portal/property"));
});
