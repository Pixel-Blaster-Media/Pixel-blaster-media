// Exercise the real handler, source checks, quota and image processing without
// contacting a provider, reading client photos or using production credentials.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileFunction } from "node:vm";
import { createRequire } from "node:module";
import { createHash, randomUUID as uid } from "node:crypto";
import { build } from "esbuild";
import sharp from "sharp";

const driver = {
  "server-only": "",
  "@/lib/auth/current-user": "export const getCurrentUserResult = async()=>f.auth",
  "@/lib/supabase/server":
    "export const getServerSupabase = async()=>({auth:{getClaims:async()=>({data:{claims:f.claims}})}})",
  "@/lib/listing-workflow/review":
    "export async function activeAdmin(){if(!f.admin) throw Error()}",
  "@/lib/booking/delivery-reader":
    "export const deliveryBooking=async()=>f.booking; export const readDeliveryRows=async()=>({data:f.rows})",
  "@/lib/booking/download-layout": "export const readDownloadLayout=async()=>f.layout",
  "@/lib/booking/iguide-download":
    "export const downloadIGuidePhotos=(...args)=>f.download(...args)",
  "@smithy/node-http-handler": "export class NodeHttpHandler{}",
  "@aws-sdk/client-s3": `
 class Command {constructor(input){this.input=input}}
 export class PutObjectCommand extends Command {}
 export class ListObjectsV2Command extends Command {}
 export class S3Client {
   send(command){return f.s3(command.input)}
   destroy(){}
 }`,
};
const app = await build({
  entryPoints: ["./app/api/bookings/[bookingId]/iguide-staging/route.ts"],
  platform: "node",
  format: "cjs",
  bundle: true,
  write: false,
  external: ["sharp"],
  plugins: [
    {
      name: "fake",
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(driver, args.path) ? { path: args.path, namespace: "fake" } : undefined,
        );
        build.onLoad({ filter: /.*/, namespace: "fake" }, (args) => ({
          contents: driver[args.path],
        }));
      },
    },
  ],
});
const load = compileFunction(app.outputFiles[0].text, [
  "module",
  "require",
  "process",
  "fetch",
  "f",
]);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const image = await sharp({
  create: { width: 640, height: 440, channels: 3, background: "#d7b980" },
})
  .jpeg()
  .withMetadata()
  .toBuffer();
const origin = "https://gallery.example.invalid";
const alias = "example_property_on",
  portalId = "igTestABC123";
const urls = ["a", "b"].map(
  (name) => "https://youriguide.com/" + alias + "/gallery/" + name + ".jpg",
);
const ids = urls.map((url) => sha(url + "#0").slice(0, 32));
const photoId = (id) =>
  id.slice(0, 8) +
  "-" +
  id.slice(8, 12) +
  "-" +
  id.slice(12, 16) +
  "-" +
  id.slice(16, 20) +
  "-" +
  id.slice(20);
const scope = {
  organizationId: uid(),
  userId: uid(),
  bookingId: uid(),
  propertyId: uid(),
  ownerId: uid(),
  deliveryId: uid(),
  portalId,
  galleryDigest: sha(urls.join("\n")),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const { organizationId, userId, bookingId, propertyId } = scope;
const prefix = "listing-studio/pilot-v1/" + sha(organizationId) + "/photo/";
const base = origin + "/api/bookings/" + bookingId + "/iguide-staging";
const params = { params: Promise.resolve({ bookingId }) };
const source = { bookingId, imageId: photoId(ids[0]) };
const payload = {
  confirmed: true,
  mode: "stage",
  style: "Coastal",
  room: "Living room",
  instruction: "",
  source,
};

function setup(used = 0) {
  const env = {
    VERCEL_ENV: "production",
    NEXT_PUBLIC_APP_URL: origin,
    LISTING_STUDIO_IGUIDE_GATEWAY_KEY: "vck_" + "fixture".repeat(5),
    LISTING_STUDIO_IGUIDE_TRIAL: JSON.stringify(scope),
    LISTING_STUDIO_PILOT_USERS: organizationId + ":" + userId,
    LISTING_STUDIO_APPROVED_GALLERY: [organizationId, bookingId, propertyId].join(":"),
    LISTING_STUDIO_R2_ACCOUNT_ID: "3".repeat(32),
    LISTING_STUDIO_R2_QUOTA_BUCKET: "pb-listing-studio-pilot-quota",
    LISTING_STUDIO_R2_ACCESS_KEY_ID: "4".repeat(32),
    LISTING_STUDIO_R2_SECRET_ACCESS_KEY: "5".repeat(64),
    LISTING_STUDIO_QUOTA_ACK: "private-nonexpiring-atomic-r2-v1",
  };
  const quota = new Set(Array.from({ length: used }, (_, i) => prefix + (i + 1)));
  const f = {
    env,
    quota,
    admin: true,
    downloads: [],
    edits: [],
    layout: { hidden: [ids[1]] },
    claims: { sub: userId, session_id: uid() },
    auth: { kind: "active", profile: { userId, organizationId, role: "admin", archivedAt: null } },
    booking: {
      id: bookingId,
      organization_id: organizationId,
      property_id: propertyId,
      owner_id: scope.ownerId,
      status: "confirmed",
      iguide_portal_id: portalId,
      iguide_id: alias,
      realtor_media_access: "download",
    },
    rows: [
      {
        id: scope.deliveryId,
        booking_id: bookingId,
        source: "iguide",
        type: "photo_gallery",
        ready_at: "2026-09-01",
        url: "https://youriguide.com/" + alias,
        metadata: { alias, portal_id: portalId, photo_source: "gallery", image_urls: [...urls] },
      },
    ],
    async download(viewer, id, query) {
      f.downloads.push([viewer, id, query.toString()]);
      f.afterRead?.();
      return new Response(image, { headers: { "Content-Type": "image/jpeg" } });
    },
    async s3({ Bucket, Prefix, Key, IfNoneMatch, Body }) {
      assert.equal(Bucket, env.LISTING_STUDIO_R2_QUOTA_BUCKET);
      if (Prefix) {
        assert.equal(Prefix, prefix);
        const Contents = [...quota].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key }));
        return { Contents, KeyCount: Contents.length, IsTruncated: false };
      }
      assert.equal(IfNoneMatch, "*");
      assert.equal(Body, "1");
      if (quota.has(Key)) throw { $metadata: { httpStatusCode: 412 } };
      quota.add(Key);
    },
  };
  const routes = { exports: {} };
  load(
    routes,
    createRequire(import.meta.url),
    { env },
    async (url, init) => {
      f.edits.push([url, init]);
      f.onRender?.();
      return f.error
        ? new Response("private provider message", { status: 429 })
        : Response.json({ data: [{ b64_json: image.toString("base64") }] });
    },
    f,
  );
  f.get = (suffix = "") => routes.exports.GET(new Request(base + suffix), params);
  f.post = (value = payload, key = uid(), site = origin, consent = "spacexai/grok-imagine-image") =>
    routes.exports.POST(
      new Request(base, {
        method: "POST",
        body: JSON.stringify(value),
        headers: {
          origin: site,
          "content-type": "application/json",
          "X-Listing-Studio-Request": key,
          ...(consent && { "X-Listing-Studio-Consent": consent }),
        },
      }),
      params,
    );
  return f;
}

test("only visible approved photos, one sanitized JPEG, a reviewed local download and the shared balance", async () => {
  const f = setup(2);
  const balance = await f.get();
  assert.equal(balance.status, 200);
  assert.deepEqual(await balance.json(), { remaining: 8, propertyId, ids: [ids[0]] });
  assert.equal(balance.headers.get("cache-control"), "private, no-store");
  assert.equal(f.edits.length, 0);
  const res = await f.post();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-photo-disclosure"), "virtually staged");
  assert.equal(res.headers.get("x-listing-studio-receipt"), null);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  const output = Buffer.from(await res.arrayBuffer());
  assert.notDeepEqual(output, image);
  assert.equal((await sharp(output).metadata()).exif, undefined);
  assert.deepEqual(f.downloads, [
    [{ userId, organizationId, role: "admin" }, bookingId, "single=" + ids[0]],
  ]);
  const [[url, { headers, body, redirect, cache }]] = f.edits;
  assert.equal(url, "https://ai-gateway.vercel.sh/v1/images/edits");
  assert.equal(headers.Authorization, "Bearer " + f.env.LISTING_STUDIO_IGUIDE_GATEWAY_KEY);
  assert.equal(redirect, "error");
  assert.equal(cache, "no-store");
  assert.equal(body.get("model"), "spacexai/grok-imagine-image");
  assert.deepEqual([...body.keys()].sort(), ["image", "model", "n", "prompt"]);
  assert.equal(body.get("n"), "1");
  assert.equal(body.get("image").name, "room.jpg");
  assert.equal(
    (await sharp(Buffer.from(await body.get("image").arrayBuffer())).metadata()).exif,
    undefined,
  );
  assert.match(body.get("prompt"), /coastal/i);
  assert.doesNotMatch(body.get("prompt"), /example_property|youriguide/);
  assert.equal((await (await f.get()).json()).remaining, 7);
  const dec = await f.post({
    source,
    confirmed: true,
    mode: "declutter",
    style: null,
    instruction: "",
  });
  assert.equal(dec.headers.get("x-photo-disclosure"), "AI edited");
});

test("production trial is closed to unrelated, stale, hidden or unapproved deliveries and identities", async () => {
  for (const change of [
    (f) => delete f.env.LISTING_STUDIO_IGUIDE_GATEWAY_KEY,
    (f) => (f.env.OPENAI_API_KEY = f.env.LISTING_STUDIO_IGUIDE_GATEWAY_KEY),
    (f) => (f.env.LISTING_STUDIO_PILOT_USERS += ",*"),
    (f) => (f.env.LISTING_STUDIO_APPROVED_GALLERY = uid()),
    (f) => (f.env.VERCEL_ENV = "preview"),
    (f) => delete f.env.LISTING_STUDIO_QUOTA_ACK,
    ...[0, 31].map(
      (days) => (f) =>
        (f.env.LISTING_STUDIO_IGUIDE_TRIAL = JSON.stringify({
          ...scope,
          expiresAt: new Date(Date.now() + days * 86400000),
        })),
    ),
    (f) => (f.auth.profile.role = "realtor"),
    (f) => (f.auth.profile.userId = uid()),
    (f) => (f.auth.profile.archivedAt = "archived"),
    (f) => (f.admin = false),
    (f) => (f.claims.sub = uid()),
    (f) => delete f.claims.session_id,
    (f) => (f.booking.status = "cancelled"),
    (f) => (f.booking.owner_id = uid()),
    (f) => (f.booking.property_id = uid()),
    (f) => (f.booking.organization_id = uid()),
    (f) => (f.booking.iguide_portal_id = "igChanged"),
    (f) => (f.booking.realtor_media_access = "view"),
    (f) => (f.rows[0].id = uid()),
    (f) => (f.rows[0].ready_at = null),
    (f) => f.rows[0].metadata.image_urls.reverse(),
    (f) => (f.rows[0].metadata.manual_entry = true),
    (f) => (f.rows[0].metadata.photo_source = "preview"),
    (f) => f.layout.hidden.push(ids[0]),
  ]) {
    const f = setup();
    change(f);
    assert.ok([404, 503].includes((await f.get()).status), String(change));
    assert.ok([404, 503].includes((await f.post()).status), String(change));
    assert.equal(f.downloads.length + f.quota.size + f.edits.length, 0);
  }
});

test("no unconfirmed edits, raw inputs, hidden or foreign selections, or cross-origin calls", async () => {
  const f = setup();
  assert.equal((await f.get("?url=bogus")).status, 404);
  assert.equal((await f.post(payload, uid(), "https://elsewhere.invalid")).status, 403);
  assert.equal((await f.post(payload, "bad")).status, 400);
  for (const overrides of [
    { confirmed: false },
    { mode: "twilight", style: null },
    { instruction: "change wall" },
    { source: { ...source, bookingId: uid() } },
    { source: { ...source, imageId: photoId(ids[1]) } },
    { source: { jpeg: "x".repeat(2300) } },
  ]) {
    const r = await f.post({ ...payload, ...overrides });
    assert.ok([400, 404, 413, 422].includes(r.status));
  }
  assert.equal(f.quota.size + f.downloads.length + f.edits.length, 0);
});

test("older editors and mismatched provider consent cannot start a render", async () => {
  const f = setup();
  for (const value of ["", "openai/gpt-image-2", "unknown-provider"]) {
    const r = await f.post(payload, uid(), origin, value);
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /No credit was used/);
  }
  assert.equal(f.quota.size + f.downloads.length + f.edits.length, 0);
});

test("races, prior charges and repeat requests cannot exceed the ten shared slots", async () => {
  const f = setup(9),
    key = uid();
  const responses = await Promise.all([f.post(payload, key), f.post(payload, key), f.post()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409, 429]);
  assert.equal(f.edits.length, 1);
  assert.equal((await (await f.get()).json()).remaining, 0);
});

test("access is checked before charging and again before returning bytes, with no retries on provider failure", async () => {
  const stale = setup();
  stale.afterRead = () => stale.layout.hidden.push(ids[0]);
  assert.equal((await stale.post()).status, 409);
  assert.equal(stale.edits.length + stale.quota.size, 0);
  const revoked = setup();
  revoked.onRender = () => (revoked.claims.session_id = uid());
  const blocked = await revoked.post();
  assert.equal(blocked.status, 409);
  assert.equal(blocked.headers.get("x-listing-studio-credits-used"), "1");
  const f = setup();
  f.error = true;
  const failure = await f.post();
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /private provider message/);
  assert.equal(f.edits.length, 1);
  assert.equal((await (await f.get()).json()).remaining, 9);
});
