import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID as uid, createHash } from "node:crypto";
import sharp from "sharp";
import { zipSync, unzipSync } from "fflate";
import { fixture, images, origin } from "./helpers/finished-photos.mjs";
import { DEFAULT_ORGANIZATION_ID } from "../lib/organizations/default.ts";
import { finishedFiles, putFinished } from "../lib/booking/finished-files.ts";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const source = "fotello";
const add = (assets, from = source) => ({ op: "add", confirm: true, source: from, assets });

test("individual Fotello edits stay private until selection, then mix with local originals in proofs, delivery and numbered downloads", async () => {
  const f = fixture();
  const a = await f.status();
  assert.equal(a.name, "44 Sample Road, Unit 3, Burlington");
  assert.equal(a.total, 3);
  assert.equal(a.ready.length, 2);
  assert.ok(!JSON.stringify(a).includes("fixture-result"));
  assert.equal(f.calls.length, 0);
  const first = await f.preview(a, 0);
  await f.preview(a, 1);
  assert.deepEqual(Object.keys(first).sort(), ["added", "image"]);
  assert.equal((await sharp(Buffer.from(first.image, "base64")).metadata()).width, 1080);
  assert.deepEqual(f.downloads, [
    { size: "mls", index: 0 },
    { size: "mls", index: 1 },
  ]);
  assert.equal(f.calls.length, 6);
  assert.equal(f.files.size, 0);
  assert.equal(f.tables.booking_listing_photos.length, 0);
  await f.request(a, { op: "import", receipt: a.ready[1].receipt }, 409);
  const second = await f.request(a, { op: "import", confirm: true, receipt: a.ready[1].receipt });
  assert.deepEqual(
    f.downloads.filter((d) => d.size === "original"),
    [{ size: "original", index: 1 }],
  );
  assert.equal(f.files.size, 1);
  assert.equal((await f.read()).review.contents.photos, 0);
  assert.equal((await f.api.listing.readListingEdits(f.booking)).length, 0);
  await f.request(a, { ...add([second.asset]), confirm: false }, 409);
  await f.request(a, add([second.asset, second.asset]), 409);
  await f.request(a, add([second.asset], "device"), 409);
  await f.request(a, add([second.asset, "a".repeat(32)]), 409);
  const next = await f.request(a, add([second.asset]));
  assert.equal(next.count, 1);
  await f.request(a, add([second.asset]), 409);
  const review = (await f.read()).review;
  assert.equal(review.eligible, true);
  assert.equal(review.contents.photos, 1);
  assert.equal(review.galleries[0].items[0].edit, "Fotello");
  const { url: before } = review.galleries[0].items[0];
  assert.match(before, /^\/api\/listing-proof\/.*\?edit=[a-f0-9]{64}$/);
  assert.equal((await f.proof(before)).status, 200);
  const b = await f.status();
  assert.deepEqual(
    b.ready.map((p) => p.added),
    [false, true],
  );
  assert.deepEqual(await f.preview(b, 1), { added: true });
  const same = await f.local(b, images[1]);
  assert.equal(same.added, true);
  assert.equal(same.asset, second.asset);
  const own = await f.local(b, images[3]);
  assert.ok([...f.files.keys()].every((key) => key.includes("/picks/")));
  assert.equal((await f.read()).review.fingerprint, review.fingerprint);
  const addition = await f.request(b, add([own.asset], "device"));
  const c = await f.status();
  assert.equal(c.gallery, addition.gallery);
  const mixed = (await f.read()).review;
  assert.notEqual(mixed.fingerprint, review.fingerprint);
  assert.deepEqual(
    mixed.galleries[0].items.map((i) => i.edit),
    ["Fotello", "Studio"],
  );
  assert.equal((await f.approve("", "", { fingerprint: review.fingerprint })).ok, false);
  const later = mixed.galleries[0].items[1].url;
  assert.equal((await f.proof(later)).status, 200);
  const order = {
    ...f.scopeKeys,
    gallery: "iguide",
    revision: uid(),
    photo_order: [own.asset, second.asset],
    hidden: [],
  };
  f.tables.listing_gallery_layouts.push(order);
  const archive = async () => unzipSync(new Uint8Array(await (await f.download()).arrayBuffer()));
  const all = await archive();
  assert.deepEqual(Object.keys(all), ["001.jpg", "002.jpg"]);
  assert.deepEqual(Buffer.from(all["001.jpg"]), images[3]);
  assert.deepEqual(Buffer.from(all["002.jpg"]), images[1]);
  order.hidden.push(own.asset);
  order.revision = uid();
  const visible = await archive();
  assert.deepEqual(Object.keys(visible), ["001.jpg"]);
  assert.deepEqual(Buffer.from(visible["001.jpg"]), images[1]);
  await f.request(b, { op: "undo" }, 409);
  await f.request(c, { op: "undo" });
  assert.equal((await f.proof(later)).status, 404);
  assert.equal((await f.proof(before)).status, 200);
  assert.equal((await f.read()).review.contents.photos, 1);
  await f.request(await f.status(), { op: "undo" }, 409);
  assert.deepEqual(f.sent, []);
  assert.deepEqual(f.billingCalls, []);
  assert.equal(f.calls.filter((p) => p.includes("prepare-download")).length, 3);
  assert.equal(f.tables.booking_lightroom_jobs.length, 0);
});

test("direct JPEGs require no Fotello, iGUIDE or Lightroom session and retain view-only and booking access checks", async () => {
  const f = fixture();
  delete f.env.FOTELLO_BOOKING_EDITOR;
  f.booking.realtor_media_access = "view";
  f.tables.booking_fotello_sessions.length = 0;
  const s = await f.status("device");
  assert.equal(s.download, false);
  await f.post({ op: "status", source }, 409);
  const p = await f.local(s, images[3]);
  await f.request(s, add([p.asset], "device"));
  const { review, assets } = await f.read();
  assert.equal(review.eligible, false);
  const url = assets.photos[0].url;
  const proof = await f.proof(url);
  assert.equal(proof.status, 200);
  assert.notDeepEqual(Buffer.from(await proof.arrayBuffer()), images[3]);
  assert.equal((await f.download()).ok, false);
  f.auth.profile.userId = uid();
  assert.equal((await f.proof(url)).status, 404);
  f.auth.profile.userId = f.owner;
  f.booking.status = "delivered";
  assert.equal((await f.proof(url)).status, 200);
  await f.post({ op: "status", source: "device" }, 409);
  f.booking.status = "cancelled";
  assert.equal((await f.proof(url)).status, 404);
  assert.equal(f.calls.length, 0);
});

test("same origin, designated operator, active booking, fresh access and strict receipt checks fail closed", async () => {
  const f = fixture();
  const req = { op: "status", source };
  await f.post(req, 403, "https://different.invalid");
  await f.post({ padding: "a".repeat(25000) }, 400);
  const operator = f.admin.userId;
  f.admin.userId = uid();
  await f.post(req, 404);
  f.admin.userId = operator;
  f.admin.organizationId = uid();
  await f.post(req, 404);
  f.admin.organizationId = DEFAULT_ORGANIZATION_ID;
  const s = await f.status();
  await f.request(s, { op: "preview", receipt: "invented", url: "https://private.invalid" }, 409);
  assert.equal(f.calls.length, 0);
  f.booking.realtor_media_access = "view";
  await f.preview(s, 0, 409);
  f.booking.realtor_media_access = "download";
  f.otherVariant = "changed-result";
  await f.preview(s, 0, 409);
  assert.equal(f.calls.length, 1);
  delete f.otherVariant;
  const p = await f.request(s, { op: "import", confirm: true, receipt: s.ready[0].receipt });
  f.shots[0].variantId = "different-result";
  await f.request(s, add([p.asset]), 409);
  f.booking.fotello_listing_id = "somewhere-else";
  await f.post(req, 409);
  f.booking.fotello_listing_id = null;
  f.beforeDownload = () => {
    f.tables.properties[0].archived_at = "2026";
  };
  await f.preview(s, 1, 409);
  assert.equal((await f.api.listing.readListingEdits(f.booking)).length, 0);
});

test("invalid bytes, interrupted transfers and stale approvals never publish half a selection", async () => {
  const f = fixture();
  const s = await f.status("device");
  await f.local(s, images[1], digest(images[2]), 409);
  await f.local(s, Buffer.from("jpeg"), undefined, 409);
  f.public = true;
  await f.request(s, { op: "upload" }, 409);
  f.public = false;
  assert.equal(f.tables.booking_listing_photos.length, 0);
  const a = await f.local(s, images[0]),
    b = await f.local(s, images[1]);
  const errors = await Promise.allSettled([a, b].map((p) => f.request(s, add([p.asset], "device"))));
  assert.equal(errors.filter((e) => e.status === "fulfilled").length, 1);
  const picks = await f.api.listing.readListingEdits(f.booking);
  assert.equal(picks.length, 1);
  f.files.forEach((_, k) => f.files.set(k, images[2]));
  await assert.rejects(f.api.listing.readListingJpeg(f.booking, picks[0]));
});

test("JPEG and uncompressed Fotello ZIPs keep the original bytes, avoid unsafe expansions, and reject mislabelled files", async () => {
  const file = (data, name = "gallery.zip") => new File([data], name);
  const signal = new AbortController().signal;
  const zip = zipSync(
    {
      "original size/a.JPG": images[1],
      "__MACOSX/._a.jpg": images[2],
      "b.jpeg": images[0],
      "notes.txt": Buffer.from("test"),
    },
    { level: 0 },
  );
  const result = await finishedFiles([file(zip), file(images[2], "own.jpeg")], signal);
  assert.deepEqual(
    result.map((c) => c.file.name),
    ["a.JPG", "b.jpeg", "own.jpeg"],
  );
  assert.deepEqual(Buffer.from(await result[1].file.arrayBuffer()), images[0]);
  for (const invalid of [
    file(zip.slice(0, -2)),
    file(zipSync({ "a.jpg": images[1] }, { level: 6 })),
    file(new Uint8Array(0)),
    file(Buffer.from("junk"), "renamed.jpeg"),
    file(images[1], "sample.ARW"),
  ])
    await assert.rejects(finishedFiles([invalid], signal));
  await assert.rejects(finishedFiles([file(zip)], AbortSignal.abort()));
  const before = process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
    await assert.rejects(
      putFinished(result[0].file, { id: "test", url: "https://different.invalid/mismatch" }, signal),
      /destination/,
    );
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = before;
  }
});
