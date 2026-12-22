import assert from "node:assert/strict";
import test from "node:test";
import * as crypto from "node:crypto";
import sharp from "sharp";
import { loadSource, resultQuery } from "./helpers/source-module.mjs";
import * as api from "../lib/integrations/lightroom/client.ts";
import * as media from "../lib/integrations/lightroom/media.ts";
import * as sync from "../lib/integrations/lightroom/sync.ts";
import * as auth from "../lib/integrations/lightroom/oauth.ts";
import * as layout from "../lib/media/gallery-layout.ts";

const id = crypto.randomUUID;
const scope = { organizationId: id(), bookingId: id(), propertyId: id() };
const identity = { scope, actorId: id(), ownerId: id() };
const origin = "https://test.invalid";
const object = id();
const photo = await sharp({ create: { width: 1620, height: 1080, channels: 3, background: "#336699" } }).jpeg().toBuffer();

function harness() {
  const files = new Map();
  const fixture = { public: false, hidden: ["b"], access: "download", previewOnly: false };
  const storage = {
    getBucket: async (bucket) => ({ data: { id: bucket, public: fixture.public,
      file_size_limit: api.MAX_JPEG, allowed_mime_types: ["image/jpeg"] } }),
    from(bucket) {
      assert.equal(bucket, "pbm-lightroom-private-v1");
      return {
        async createSignedUploadUrl(path, options) {
          assert.equal(options.upsert, false);
          return { data: { path, signedUrl: origin + "/storage/v1/object/upload/sign/" + bucket + "/" + path + "?token=fixture" } };
        },
        async download(key) { return { data: files.has(key) ? new Blob([files.get(key)]) : null }; },
        async upload(key, bytes, options) {
          assert.equal(options.upsert, false);
          if (files.has(key)) return { error: "exists" };
          files.set(key, bytes);
          return { data: { path: key } };
        },
      };
    },
  };
  const deps = {
    "node:crypto": crypto,
    "@/lib/supabase/server": { getServiceSupabase: () => ({
      storage, from: () => resultQuery({ data: { iguide_id: "test", realtor_media_access: fixture.access } }),
    }) },
    "@/lib/booking/delivery-reader": { readDeliveryRows: async () => ({ data: [] }) },
    "@/lib/booking/listing-edits": { readAddedPhotos: async () => [], readLightroomPicks: async () => [] },
    "@/lib/booking/download-layout": { readDownloadLayout: async () => ({ hidden: fixture.hidden, order: ["b", "c", "a"] }) },
    "@/lib/booking/realtor-media": { readyMedia: r => r },
    "@/lib/booking/iguide-photo-keys": { keyedPhotos: r => r },
    "@/lib/booking/listing-media": { listingMedia: () => ({
      previewOnly: fixture.previewOnly, photos: ["a", "b", "c"].map(id => ({ id, url: "https://youriguide.com/" + id })),
    }) },
    "@/lib/booking/iguide-download": { loadPhoto: async () => { fixture.hidden.push("c"); return photo; } },
    "@/lib/media/gallery-layout": layout,
    "./client": api, "./media": media, "./sync": sync,
  };
  const globals = { AbortSignal, process: { env: { NEXT_PUBLIC_SUPABASE_URL: origin } } };
  const store = loadSource("lib/integrations/lightroom/storage.ts", deps, globals);
  const studio = loadSource("lib/integrations/lightroom/studio.ts", { ...deps, "./storage": store }, globals);
  return { fixture, studio, files };
}

test("studio mode keeps the Adobe grant and retains the exact operator boundary", () => {
  const env = { LIGHTROOM_OPERATOR_ID: identity.actorId, LIGHTROOM_CLIENT_ID: "studio",
    LIGHTROOM_CLIENT_SECRET: "fixture", LIGHTROOM_TOKEN_KEY: "1".repeat(64) };
  const trial = auth.connectionConfig({ ...env, LIGHTROOM_SYNC_ENABLED: "test" });
  const active = auth.config({ ...env, LIGHTROOM_SYNC_ENABLED: "studio" });
  assert.ok(active.studio && !active.testOnly);
  assert.ok(!auth.allowed(active, { organizationId: active.org, userId: id() }));
  const input = { access: "A", refresh: "B", until: Date.now() + 60000 };
  const account = "a".repeat(32), catalog = "b".repeat(32);
  assert.deepEqual(auth.unseal(active, account, catalog, auth.seal(trial, account, catalog, input)), input);
});

test("private upload and Pick objects are scoped by actor, property, booking, organization and owner", async () => {
  const { studio, files, fixture } = harness();
  const store = await studio.privateStore(identity);
  const upload = await store.upload();
  const path = new URL(upload.url).pathname.split(studio.bucketName + "/")[1];
  assert.match(path, /\/sources\//);
  files.set(path, photo);
  assert.deepEqual(await store.original(upload.id), photo);
  await assert.rejects(store.original("../unrelated"));
  const item = { id: "a".repeat(32) };
  const version = await store.accept(photo, item);
  assert.equal(await store.accept(photo, item), version);
  assert.equal(files.size, 2);
  assert.deepEqual(await store.pick(version, item.id), photo);
  await assert.rejects(store.pick(version, "b".repeat(32)));
  await assert.rejects(store.pick(upload.id));
  for (const other of [{ ownerId: id() }, { actorId: id() }, ...Object.keys(scope).map(k => ({ scope: { ...scope, [k]: id() } }))]) {
    const wrong = await studio.privateStore({ ...identity, ...other });
    await assert.rejects(wrong.pick(version));
    await assert.rejects(wrong.original(upload.id));
  }
  files.set(path, Buffer.from("not a JPEG"));
  await assert.rejects(store.original(upload.id));
  fixture.public = true;
  await assert.rejects(studio.privateStore(identity), { kind: "storage" });
});

test("gallery eligibility applies hidden state, later changes, download permission and cover-only state", async () => {
  const { studio, fixture } = harness();
  assert.deepEqual((await studio.galleryFor(identity)).map(p => p.id), ["c", "a"]);
  await assert.rejects(studio.galleryPhoto(identity, "b"), { kind: "changed" });
  await assert.rejects(studio.galleryPhoto(identity, "c"), { kind: "changed" });
  fixture.access = "view";
  assert.equal((await studio.galleryFor(identity)).length, 0);
  fixture.access = "download";
  fixture.previewOnly = true;
  assert.equal((await studio.galleryFor(identity)).length, 0);
});

test("private photo route denies other users, streams full-size for download and only a preview inline", async () => {
  let actor = id(), reads = 0;
  const { GET } = loadSource("app/api/admin/lightroom/[bookingId]/review/[version]/route.ts", {
    sharp: { default: sharp },
    "@/lib/auth/require-admin": { requireAdmin: async () => ({ userId: actor, organizationId: scope.organizationId }) },
    "@/lib/integrations/lightroom/oauth": { config: () => ({ actor: identity.actorId, org: scope.organizationId, studio: true }), allowed: auth.allowed },
    "@/lib/integrations/lightroom/jobs": { reviewPick: async () => { reads++; return photo; } },
    "@/lib/integrations/lightroom/sync": sync,
  }, { Response, Blob, Uint8Array });
  const request = (q = "") => GET(new Request(origin + "/test" + q), { params: Promise.resolve({ bookingId: scope.bookingId, version: object }) });
  assert.equal((await request()).status, 404);
  actor = identity.actorId;
  assert.equal((await request("?path=test")).status, 404);
  assert.equal(reads, 0);
  const preview = await request();
  assert.match(preview.headers.get("Cache-Control"), /private, no-store/);
  assert.equal((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width, 800);
  const file = await request("?download=1");
  assert.match(file.headers.get("Content-Disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), photo);
});

test("only pinned studio versions in the exact booking scope reach listing previews", async () => {
  const actor = identity.actorId, b = { id: scope.bookingId, organization_id: scope.organizationId, property_id: scope.propertyId, owner_id: identity.ownerId, status: "delivered" };
  const asset = "a".repeat(32), original = "b".repeat(32), version = id(), newer = id();
  const state = { studio: "iguide", items: [{ id: asset, source: original, result: { version: newer } }], picked: [asset] };
  const calls = [];
  let duringRead = () => {};
  const lib = loadSource("lib/booking/listing-edits.ts", {
    "@/lib/supabase/server": { getServiceSupabase: () => ({ from: name => {
      if (name === "booking_listing_photos") return resultQuery({ data: null }, calls);
      assert.equal(name, "booking_lightroom_jobs");
      return resultQuery({ data: { actor_id: actor, state } }, calls);
    } }) },
    "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: scope.organizationId },
    "@/lib/integrations/lightroom/sync": sync,
    "@/lib/integrations/lightroom/storage": { privateStore: async who => {
      assert.equal(who.ownerId, b.owner_id);
      assert.equal(who.actorId, actor);
      assert.equal(who.scope.bookingId, b.id);
      return { pick: async (v, a) => { assert.equal(v, version); assert.equal(a, asset); duringRead(); return photo; } };
    } },
  });
  assert.equal((await lib.readListingEdits(b)).length, 0);
  state.listingPicks = [{ asset, version, replace: true }];
  const [edit] = await lib.readListingEdits(b);
  assert.equal(edit.id, original);
  assert.equal(edit.version, version);
  assert.equal((await lib.readListingEdits({ ...b, status: "cancelled" })).length, 0);
  assert.equal((await lib.readListingEdits({ ...b, organization_id: id() })).length, 0);
  for (const [, match] of calls.filter(([op]) => op === "match"))
    assert.deepEqual({ ...match }, { organization_id: b.organization_id, booking_id: b.id, property_id: b.property_id, owner_id: b.owner_id });
  assert.deepEqual(await lib.readListingJpeg(b, edit), photo);
  duringRead = () => { state.listingPicks = []; };
  await assert.rejects(lib.readListingJpeg(b, edit), /changed/);
  state.listingPicks = [{ asset, version, replace: true }];
  state.studio = "uploads";
  await assert.rejects(lib.readListingEdits(b), /Invalid/);
});

test("shared previews follow current listing access, deny stale tags and never send a private original", async () => {
  const keys = await import("../lib/booking/iguide-photo-keys.ts");
  const proof = await import("../lib/media/proof.ts");
  const b = { id: scope.bookingId, owner_id: identity.ownerId, property_id: scope.propertyId, realtor_media_access: "view" };
  const asset = "c".repeat(32);
  let visible = true, authorized = true, reads = 0;
  const edits = [{ id: asset, asset, version: id(), actor: identity.actorId, original: null }];
  const media = { photos: [], previewOnly: false };
  const preview = keys.listingPhotos(b.id, media, edits).photos[0].url;
  const route = loadSource("app/api/listing-proof/[bookingId]/route.ts", {
    "sharp": { default: sharp },
    "@/lib/booking/listing-edits": {
      readListingEdits: async () => visible ? edits : [],
      readListingJpeg: async () => { reads++; return photo; },
    },
    "@/lib/booking/iguide-photo-keys": keys,
    "@/lib/auth/current-user": { getCurrentUserResult: async () => ({ kind: "active", profile: {} }) },
    "@/lib/booking/delivery-reader": { deliveryBooking: async () => authorized ? b : null, readDeliveryRows: async () => ({ data: [] }) },
    "@/lib/booking/listing-media": { listingMedia: () => media },
    "@/lib/booking/realtor-media": { readyMedia: r => r },
    "@/lib/integrations/iguide/bounded-media": {},
    "@/lib/media/proof": proof,
  }, { Response, AbortSignal, Uint8Array });
  const get = path => route.GET(new Request(origin + path), { params: Promise.resolve({ bookingId: b.id }) });
  const marked = await proof.proofResponse(new Response(photo));
  const expected = Buffer.from(await marked.arrayBuffer());
  for (const url of [preview, "/api/listing-proof/" + b.id + "?photo=0"]) {
    const r = await get(url);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control"), /no-store/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), expected);
  }
  b.realtor_media_access = "download";
  const ready = await get(preview);
  assert.equal(ready.status, 200);
  const render = Buffer.from(await ready.arrayBuffer());
  assert.notEqual(Buffer.compare(render, photo), 0);
  assert.notEqual(Buffer.compare(render, expected), 0);
  authorized = false;
  assert.equal((await get(preview)).status, 404);
  authorized = true;
  edits[0].version = id();
  assert.equal((await get(preview)).status, 404);
  visible = false;
  assert.equal((await get(preview)).status, 404);
  assert.equal(reads, 3);
});
