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
  const studio = loadSource("lib/integrations/lightroom/studio.ts", {
    "node:crypto": crypto,
    "@/lib/supabase/server": { getServiceSupabase: () => ({
      storage, from: () => resultQuery({ data: { iguide_id: "test", realtor_media_access: fixture.access } }),
    }) },
    "@/lib/booking/delivery-reader": { readDeliveryRows: async () => ({ data: [] }) },
    "@/lib/booking/download-layout": { readDownloadLayout: async () => ({ hidden: fixture.hidden, order: ["b", "c", "a"] }) },
    "@/lib/booking/realtor-media": { readyMedia: r => r },
    "@/lib/booking/iguide-photo-keys": { keyedPhotos: r => r },
    "@/lib/booking/listing-media": { listingMedia: () => ({
      previewOnly: fixture.previewOnly, photos: ["a", "b", "c"].map(id => ({ id, url: "https://youriguide.com/" + id })),
    }) },
    "@/lib/booking/iguide-download": { loadPhoto: async () => { fixture.hidden.push("c"); return photo; } },
    "@/lib/media/gallery-layout": layout,
    "./client": api, "./media": media, "./sync": sync,
  }, { AbortSignal, process: { env: { NEXT_PUBLIC_SUPABASE_URL: origin } } });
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
  assert.deepEqual(await store.pick(version), photo);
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
