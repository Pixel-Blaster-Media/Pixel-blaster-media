import assert from "node:assert/strict";
import { randomUUID as uid, createHash } from "node:crypto";
import sharp from "sharp";
import { workflowFixture } from "./listing-workflow.mjs";
import { DEFAULT_ORGANIZATION_ID } from "../../lib/organizations/default.ts";

const digest = (data) => createHash("sha256").update(data).digest("hex");
export const origin = "https://studio.invalid";
export const bucket = "pbm-lightroom-private-v1";
export const images = await Promise.all(
  ["#336699", "#559911", "#cccccc", "#dd1188"].map((background) =>
    sharp({ create: { width: 1320, height: 880, channels: 3, background } })
      .jpeg()
      .toBuffer(),
  ),
);
const source = "fotello";

export function fixture(imagesForTest = images) {
  const samples = imagesForTest;
  const f = workflowFixture({
    organizationId: DEFAULT_ORGANIZATION_ID,
    bookingId: uid(),
    propertyId: uid(),
  });
  const { id } = f.booking;
  const operator = f.admin.userId;
  const listing = "fixture-listing";
  const shots = samples.slice(0, 3).map((_, i) => ({
    count: 1,
    editId: "fixture-edit-" + i,
    variantId: "fixture-result-" + i,
    status: i === 2 ? "pending" : "completed",
  }));
  f.tables.booking_fotello_sessions.push({
    ...f.scopeKeys,
    listing_id: listing,
    state: { batch: { shots } },
  });
  const files = new Map(),
    calls = [];
  f.runtime = () => null;
  f.downloads = [];
  Object.assign(f.env, {
    STUDIO_PHOTO_OPERATOR_ID: operator,
    FOTELLO_BOOKING_EDITOR: "review",
    NEXT_PUBLIC_SUPABASE_URL: origin,
  });
  f.credential = (...args) => {
    assert.deepEqual(args, ["fotello", "api_key", "FOTELLO_API_KEY", DEFAULT_ORGANIZATION_ID]);
    return "api-mock";
  };
  f.fetch = async (url, opts) => {
    const u = new URL(url);
    assert.equal(opts.redirect, "error");
    calls.push(u.pathname);
    if (u.origin === "https://storage.googleapis.com") {
      assert.equal(opts.headers, undefined);
      f.beforeDownload?.();
      return new Response(samples[Number(u.pathname.split("-").at(-1))]);
    }
    assert.equal(u.origin, "https://api.fotello.co");
    assert.equal(opts.headers.Authorization, "Bearer api-mock");
    if (u.pathname === "/v1/get-enhance") {
      assert.equal(opts.method, "GET");
      const item = shots.find((s) => s.editId === u.searchParams.get("id"));
      return Response.json({
        id: item.editId,
        variant_id: f.otherVariant || item.variantId,
        status: item.status,
      });
    }
    assert.equal(u.pathname, "/v1/prepare-download");
    const input = JSON.parse(opts.body);
    const index = shots.findIndex((s) => s.variantId === input.filters?.variant_ids?.[0]);
    assert.ok(index >= 0);
    const size = input.photo_formats[0];
    assert.ok(["mls", "original"].includes(size));
    f.downloads.push({ size, index });
    assert.deepEqual(input, {
      listing_id: listing,
      sections: ["photos"],
      photo_formats: [size],
      filters: { variant_ids: [shots[index].variantId] },
    });
    return Response.json({
      processed_items: 1,
      total_items: 1,
      download_url: "https://storage.googleapis.com/fotello-data/test-" + index + "?Signature=demo",
    });
  };
  const signedPrefix = "/storage/v1/object/upload/sign/" + bucket + "/";
  f.db.storage = {
    getBucket: async (key) => ({
      data: {
        id: key,
        public: !!f.public,
        file_size_limit: 32 * 1024 * 1024,
        allowed_mime_types: ["image/jpeg"],
      },
    }),
    from(name) {
      assert.equal(name, bucket);
      return {
        async createSignedUploadUrl(path, options) {
          assert.equal(options.upsert, false);
          assert.ok(
            path.startsWith(
              "studio/" +
                [DEFAULT_ORGANIZATION_ID, operator, f.booking.property_id, id, f.owner].join("/") +
                "/incoming/",
            ),
          );
          return { data: { path, signedUrl: origin + signedPrefix + path + "?token=test" } };
        },
        async upload(path, bytes, options) {
          assert.equal(options.upsert, false);
          if (files.has(path)) return { error: "conflict" };
          files.set(path, bytes);
          return { data: { path } };
        },
        async download(path) {
          return { data: files.has(path) ? new Blob([files.get(path)]) : null };
        },
        async remove(paths) {
          for (const key of paths) {
            assert.match(key, /\/incoming\//);
            files.delete(key);
          }
          return { error: null };
        },
      };
    },
  };
  const post = async (body, status = 200, from = origin) => {
    const req = new Request(origin + "/api/admin/listing-photos/" + id, {
      method: "POST",
      headers: { origin: from, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await f.api.additions.POST(req, { params: Promise.resolve({ bookingId: id }) });
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    const data = await result.json();
    assert.equal(result.status, status, data.error || "Unexpected status");
    return data;
  };
  const status = async (from = source) => post({ op: "status", source: from });
  const request = (library, body, code) =>
    post({ key: library.key, gallery: library.gallery, ...body }, code);
  const preview = (library, i, code) =>
    request(library, { op: "preview", receipt: library.ready[i].receipt }, code);
  const local = async (library, bytes, hash = digest(bytes), code = 200) => {
    const { id: upload, url } = await request(library, { op: "upload" });
    const path = new URL(url).pathname.slice(signedPrefix.length);
    files.set(path, bytes);
    return request(library, { op: "verify", upload, hash }, code);
  };
  const proof = (url) =>
    f.api.proof.GET(new Request(origin + url), { params: Promise.resolve({ bookingId: id }) });
  const download = (size = "gallery") =>
    f.api.downloadIGuidePhotos(
      f.auth.profile,
      id,
      new URLSearchParams({ size }),
      new AbortController().signal,
    );
  return Object.assign(f, {
    post,
    status,
    request,
    preview,
    local,
    files,
    calls,
    shots,
    proof,
    download,
  });
}
