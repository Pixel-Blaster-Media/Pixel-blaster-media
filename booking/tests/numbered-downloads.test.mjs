import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID as id } from "node:crypto";
import sharp from "sharp";
import { downloadFixture, unzip } from "./helpers/gallery-download.mjs";
import { transformFinalJpeg } from "../lib/media/finals/transforms.ts";
import { galleryFiles } from "../lib/media/gallery-download.ts";

const jpeg = (background) =>
  sharp({ create: { width: 90, height: 60, channels: 3, background } })
    .jpeg({ quality: 95 })
    .toBuffer();
const photos = await Promise.all(
  ["red", "green", "blue", "yellow"].map(async (color) => ({ id: id(), body: await jpeg(color) })),
);
const [a, b, c, d] = photos.map((p) => p.id);
const staged = await jpeg("orange"),
  edited = await jpeg("purple");
const edits = [
  { sourceId: b, mode: "stage", body: staged },
  { sourceId: c, mode: "declutter", body: edited },
];
const layout = () => ({
  order: [d, b, b + ":stage", a, c + ":declutter", c],
  hidden: [b, c + ":declutter"],
  revision: id(),
});
async function fixture() {
  const f = await downloadFixture({ photos, edits });
  f.layout = layout();
  return f;
}
async function archive(reply) {
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get("content-type"), "application/zip");
  assert.match(reply.headers.get("cache-control"), /no-store/);
  return unzip(Buffer.from(await reply.arrayBuffer()));
}
test("shared order drives both actual ZIPs, removing hidden originals and edits before numbering", async () => {
  const f = await fixture();
  for (const mls of [false, true]) {
    const originals = mls ? f.small : f.originals;
    const zip = await archive(await f.get({ download: mls ? f.mls : f.full }));
    assert.deepEqual(zip, [
      ["001.jpg", originals[3]],
      ["002-virtually-staged.jpg", mls ? (await transformFinalJpeg(staged, "mls")).bytes : staged],
      ["003.jpg", originals[0]],
      ["004.jpg", originals[2]],
    ]);
  }
  assert.deepEqual(f.finished, [true, true]);
  assert.equal(f.reads.length, 6);
  assert.ok(!f.reads.includes(f.state.release.manifest.items[1].object_key));
  const match = f.queries.find(([name, args]) => name === "match" && args.gallery === f.release)[1];
  assert.equal(match.owner_id, f.identity.ownerId);
  assert.equal(match.booking_id, f.identity.scope.bookingId);
  assert.equal(match.organization_id, f.identity.scope.organizationId);
  assert.equal(match.property_id, f.identity.scope.propertyId);
  assert.equal(await f.canResume(), false);
});
test("one JPEG or a reverse-clicked selection keeps the visible gallery numbers and original bytes", async () => {
  const f = await fixture();
  const single = await f.get({ gallery: f.release, single: a });
  assert.equal(single.headers.get("content-disposition"), 'attachment; filename="003.jpg"');
  assert.deepEqual(Buffer.from(await single.arrayBuffer()), photos[0].body);
  const selected = await archive(await f.get({ gallery: f.release, pick: [c, b + ":stage", d].join(",") }));
  assert.deepEqual(selected, [
    ["001.jpg", photos[3].body],
    ["002-virtually-staged.jpg", staged],
    ["004.jpg", photos[2].body],
  ]);
  assert.deepEqual(f.finished, [true, true]);
});
test("closed or stale requests cannot recover hidden photos, fall back to all or start a grant", async () => {
  const f = await fixture();
  for (const params of [
    { single: b },
    { pick: a + "," + b },
    { single: c + ":declutter" },
    { single: id() },
    { pick: "" },
    { pick: a + "," + a },
    { pick: d, single: a },
    { download: f.full, single: a },
    { gallery: id(), pick: a },
  ]) {
    assert.equal((await f.get({ gallery: f.release, ...params })).status, 409);
  }
  f.identity.delivery.viewOnly = true;
  assert.equal((await f.get({ download: f.full })).status, 403);
  f.identity.delivery.viewOnly = false;
  f.layout.hidden = [...f.layout.order];
  assert.equal((await f.get({ download: f.mls })).status, 409);
  f.failed = true;
  assert.equal((await f.get({ download: f.full })).status, 503);
  assert.equal(f.grants.length + f.reads.length, 0);
});
test("saved changes invalidate stale links at request time and changed access or a broken object aborts a stream", async () => {
  for (const scenario of ["layout", "access", "integrity", "cancel", "revocation"]) {
    const f = await fixture();
    const reply = await f.get({ download: f.full });
    assert.equal(f.reads.length, 0);
    if (scenario === "cancel") {
      const reader = reply.body.getReader();
      await reader.read();
      assert.equal(f.reads.length, 1);
      await reader.cancel();
    } else {
      if (scenario === "layout") f.layout.revision = id();
      if (scenario === "access") f.disabled = true;
      if (scenario === "integrity") f.storage.set(f.state.release.manifest.items[0].object_key, staged);
      if (scenario === "revocation") f.revoked = true;
      await assert.rejects(reply.arrayBuffer());
    }
    assert.deepEqual(f.finished, [scenario === "revocation"]);
  }
});
test("studio retains its archive, realtor preview uses shared order, and untouched originals can resume", async () => {
  const f = await downloadFixture({ photos });
  assert.equal(await f.canResume(), true);
  const all = await archive(await f.get({ download: f.full }));
  assert.deepEqual(
    all.map(([n]) => n),
    ["001.jpg", "002.jpg", "003.jpg", "004.jpg"],
  );
  f.layout = { order: [d, c, b, a], hidden: [a, b, c], revision: id() };
  assert.equal(await f.canResume(), false);
  assert.deepEqual(await archive(await f.get({ download: f.full })), [["001.jpg", photos[3].body]]);
  f.identity.operator = true;
  f.identity.actorId = id();
  assert.deepEqual(await archive(await f.get({ download: f.full })), all);
  assert.deepEqual(await archive(await f.get({ download: f.full, arranged: "1" })), [
    ["001.jpg", photos[3].body],
  ]);
  f.identity.delivery.viewOnly = true;
  assert.equal((await f.get({ download: f.full, arranged: "1" })).status, 409);
});
test("new approved copies append and restored photos regain their slots without changing stored originals", async () => {
  const f = await fixture();
  f.layout = { order: [c, b, a, d], hidden: [c], revision: id() };
  const restored = await archive(await f.get({ download: f.full }));
  assert.deepEqual(
    restored.map(([n]) => n),
    ["001.jpg", "002.jpg", "003.jpg", "004-virtually-staged.jpg", "005-ai-edited.jpg"],
  );
  assert.deepEqual(restored.at(-1)[1], edited);
  f.layout.hidden = [];
  f.layout.revision = id();
  assert.deepEqual((await archive(await f.get({ download: f.full })))[0], ["001.jpg", photos[2].body]);
  f.layout = null;
  assert.equal(await f.canResume(), false);
});
test("large galleries sort lexically and oversized selections fail closed", () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
  const empty = { order: [], hidden: [], revision: null };
  assert.equal(galleryFiles(many, empty)[0].name, "0001.jpg");
  assert.equal(galleryFiles(many, empty).at(-1).name, "1000.jpg");
  assert.deepEqual(
    galleryFiles(
      many,
      empty,
      many.slice(0, 51).map((p) => p.id),
    ),
    [],
  );
});
