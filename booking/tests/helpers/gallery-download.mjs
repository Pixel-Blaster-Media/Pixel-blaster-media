import assert from "node:assert/strict";
import { randomUUID as uuid, createHash } from "node:crypto";
import { Readable } from "node:stream";
import { crc32 } from "node:zlib";
import * as application from "../../lib/media/finals/application.ts";
import * as transforms from "../../lib/media/finals/transforms.ts";
import * as exporter from "../../lib/media/finals/gallery-export.ts";
import * as response from "../../lib/media/gallery-download.ts";
import * as layouts from "../../lib/media/gallery-layout.ts";
import * as manifest from "../../lib/media/finals/manifest.ts";
import { buildMasterKey, buildDerivativeKey, buildPackageKey } from "../../lib/media/storage/keys.ts";
import { createFinalsHandler } from "../../lib/media/finals/http.ts";
import { loadSource, resultQuery } from "./source-module.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function downloadFixture({
  photos,
  booking = uuid(),
  property = uuid(),
  release = uuid(),
  edits = [],
}) {
  const scope = { organizationId: uuid(), bookingId: booking, propertyId: property };
  const ownerId = uuid(),
    batch = uuid();
  const identity = {
    actorId: ownerId,
    ownerId,
    operator: false,
    scope,
    delivery: { viewOnly: false, requests: false },
  };
  const binding = { organization_id: scope.organizationId, property_id: property, batch_id: batch };
  const bucket = "private-photos";
  const storage = new Map(),
    reads = [],
    grants = [],
    finished = [],
    queries = [];
  const mlsRows = [],
    items = [],
    masters = [],
    packages = [];
  const originals = [],
    small = [];
  const getBytes = async function* (bytes) {
    yield bytes;
  };
  for (const [position, { id, body }] of photos.entries()) {
    const version = uuid(),
      asset = uuid();
    const master = buildMasterKey(scope.organizationId, asset, version, sha(body), "jpg");
    const resized = (await transforms.transformFinalJpeg(body, "mls")).bytes;
    const spec = transforms.TRANSFORMS.mls;
    const derivative = buildDerivativeKey(scope.organizationId, version, spec.version, sha(resized), "jpg");
    items.push({ id, position, derivative: { source_version_id: version } });
    masters.push({
      position,
      media_version_id: version,
      asset_id: asset,
      object_key: master,
      bucket_name: bucket,
      sha256: sha(body),
      byte_size: body.length,
    });
    mlsRows.push({
      ...binding,
      source_version_id: version,
      object_key: derivative,
      bucket_name: bucket,
      profile_id: spec.id,
      profile_version: spec.version,
      status: "ready",
      sha256: "\\x" + sha(resized),
      byte_size: resized.length,
    });
    storage.set(master, body);
    storage.set(derivative, resized);
    originals.push(body);
    small.push(resized);
  }
  for (const [package_type, bytes] of [
    ["full_res_zip", originals],
    ["mls_zip", small],
  ]) {
    const chunks = [];
    for await (const chunk of transforms.streamStoredZip(
      bytes.map((b, i) => ({ load: async () => b, name: String(i + 1).padStart(3, "0") + ".jpg" })),
      new AbortController().signal,
    ))
      chunks.push(chunk);
    const data = Buffer.concat(chunks);
    const key = buildPackageKey(scope.organizationId, release, package_type, sha(data));
    packages.push({
      ...binding,
      id: uuid(),
      release_id: release,
      package_type,
      object_key: key,
      bucket_name: bucket,
      package_sha256: "\\x" + sha(data),
      byte_size: data.length,
    });
    storage.set(key, data);
  }
  const state = {
    complete: true,
    items,
    packages,
    release: {
      id: release,
      batch_id: batch,
      revision_number: 1,
      manifest: {
        ...binding,
        booking_id: booking,
        release_id: release,
        revision_number: 1,
        kind: "finished_jpeg_release.v2",
        transforms: transforms.TRANSFORMS,
        items: masters,
      },
    },
  };
  const fixture = {
    storage,
    reads,
    originals,
    small,
    identity,
    photos,
    state,
    edits,
    mlsRows,
    queries,
    grants,
    finished,
    layout: null,
    failed: false,
    revoked: false,
  };
  const runtime = {
    env: {
      PHOTO_FINALS_ENABLED: "true",
      PHOTO_FINALS_ENVIRONMENT: "synthetic-local",
      NODE_ENV: "test",
      PHOTO_FINALS_SYNTHETIC_ACK: "isolated-no-network",
      PHOTO_FINALS_ALLOWED_SCOPES: JSON.stringify([scope]),
    },
    storage: {
      location() {
        return { bucket };
      },
      async getVerified(key) {
        const data = storage.get(key);
        reads.push(key);
        return { bytes: data.length, sha256: sha(data), body: Readable.from(getBytes(data)) };
      },
    },
    db: {
      async rpc(name, args) {
        if (name === "photo_finals_access") return { data: true };
        if (name === "photo_finals_current") return { data: state };
        if (name === "photo_finals_download_begin") {
          const grantId = uuid();
          grants.push({ ...args, grantId });
          return { data: { grantId, package: packages.find((p) => p.id === args.p_package) } };
        }
        if (name === "photo_finals_download_finish") {
          assert.ok(grants.some((g) => g.grantId === args.p_grant && g.p_request === args.p_request));
          finished.push(args.p_completed);
          return { data: !fixture.revoked };
        }
        throw Error(name);
      },
    },
  };
  const db = {
    getServiceSupabase: () => ({
      from(t) {
        if (t === "listing_gallery_layouts") {
          const row = fixture.layout;
          return resultQuery(
            {
              data: row ? { photo_order: row.order, hidden: row.hidden, revision: row.revision } : null,
              error: fixture.failed ? Error() : null,
            },
            queries,
          );
        }
        if (t === "media_derivatives") return resultQuery({ data: mlsRows }, queries);
        if (t === "bookings")
          return resultQuery({ data: fixture.disabled ? null : { id: booking } }, queries);
        throw Error(t);
      },
    }),
  };
  const downloadLayout = loadSource("lib/booking/download-layout.ts", {
    "@/lib/supabase/server": db,
    "@/lib/media/finals/manifest": manifest,
    "@/lib/media/gallery-layout": layouts,
  });
  const server = loadSource("lib/booking/finals-download.ts", {
    "@/lib/supabase/server": db,
    "@/lib/media/photo-studio/gallery-r2": {
      galleryCopyConfigured: () => true,
      getGalleryCopyRuntime: () => ({
        list: async () => edits.map(({ sourceId, mode }) => ({ sourceId, mode })),
        read: async ({ sourceId }, label) =>
          edits.find(
            (e) =>
              e.sourceId === sourceId && (e.mode === "stage" ? "virtually staged" : "AI edited") === label,
          )?.body,
      }),
    },
    "@/lib/media/finals/application": application,
    "@/lib/media/finals/gallery-export": exporter,
    "@/lib/media/finals/transforms": transforms,
    "@/lib/media/gallery-download": response,
    "./download-layout": downloadLayout,
  });
  const handler = createFinalsHandler({
    authorize: async () => identity,
    runtime: async () => runtime,
    galleryDownload: server.finalsDownload,
  });
  const get = (query) =>
    handler(
      new Request("https://studio.invalid/api/photo-finals/" + booking + "?" + new URLSearchParams(query)),
      booking,
    );
  return Object.assign(fixture, {
    get,
    full: packages[0].id,
    mls: packages[1].id,
    release,
    canResume: () => server.canResumeOriginal(runtime, identity, new AbortController().signal),
  });
}

// Read the directory and each referenced STORE record independently, including
// checksums and byte offsets. A list of expected names alone cannot prove order.
export function unzip(buffer) {
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16),
    offset = 0;
  assert.equal(buffer.readUInt32LE(end + 12) + at, end);
  const files = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(at), 0x02014b50);
    assert.equal(buffer.readUInt32LE(at + 42), offset);
    assert.equal(buffer.readUInt32LE(offset), 0x04034b50);
    const length = buffer.readUInt32LE(at + 24),
      n = buffer.readUInt16LE(at + 28);
    const name = buffer.toString("utf8", at + 46, at + 46 + n);
    assert.equal(buffer.toString("utf8", offset + 30, offset + 30 + n), name);
    const bytes = buffer.subarray(offset + 30 + n, offset + 30 + n + length);
    assert.equal(crc32(bytes), buffer.readUInt32LE(at + 16));
    assert.equal(crc32(bytes), buffer.readUInt32LE(offset + 14));
    files.push([name, bytes]);
    at += 46 + n;
    offset += 30 + n + length;
  }
  assert.equal(at, end);
  assert.equal(offset, buffer.readUInt32LE(end + 16));
  return files;
}
