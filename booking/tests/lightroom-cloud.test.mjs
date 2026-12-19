import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import { lightroom, identify, jpeg, MAX_JPEG } from "../lib/integrations/lightroom/client.ts";
import { originalFromFotello, validate } from "../lib/integrations/lightroom/media.ts";
import { samplePlan, checkSample } from "../lib/integrations/lightroom/sample.ts";
import { plan, sync, summary, verifySource } from "../lib/integrations/lightroom/sync.ts";
import {
  config,
  connectionConfig,
  allowed,
  begin,
  checkCallback,
  exchange,
  seal,
  unseal,
} from "../lib/integrations/lightroom/oauth.ts";

import { account, catalog, keys, json, simulator } from "./helpers/lightroom-simulator.mjs";
const sample = (background) =>
  sharp({ create: { width: 2560, height: 1600, channels: 3, background } })
    .jpeg()
    .toBuffer();
const booking = (n = 1) => ({ kind: "booking", versions: Array.from({ length: n }, () => randomUUID()) });
function transport(fake, original) {
  const accepted = new Map();
  return {
    adobe: fake.api,
    canRun: () => true,
    original,
    accepted,
    checkpoint: async () => {},
    async accept(bytes) {
      await validate(bytes);
      const id = randomUUID();
      accepted.set(id, bytes);
      return id;
    },
  };
}
test("three booking originals, asynchronous iPad picks in custom order, no unrelated photo, rerun and re-edit", async () => {
  const fake = simulator();
  assert.deepEqual(await identify(keys, fake.send), { account, catalog });
  const source = booking(3),
    job = plan("12 Sample Avenue", source);
  const photos = await Promise.all(["#374451", "#654912", "#ae5812"].map(sample));
  const io = transport(fake, async (item) => photos[source.versions.indexOf(item.source)]);
  await sync(job, io);
  const [first, second, third] = job.items.map((i) => i.id);
  assert.equal(fake.albums.get(job.album).payload.name, job.name);
  for (const [n, item] of job.items.entries()) assert.deepEqual(fake.assets.get(item.id).master, photos[n]);
  assert.equal(summary(job).linked, 3);
  assert.equal(summary(job).picked, 0);
  const foreign = "f".repeat(32);
  fake.albumPhotos.set(foreign, "0000");
  fake.assets.set(foreign, { updated: "unknown" });
  fake.albumPhotos.set(third, "0000");
  fake.picks.add(first).add(third).add(foreign);
  await sync(job, io);
  assert.deepEqual(fake.renders, [third, first]);
  assert.equal(summary(job).returned, 0);
  const thirdEdit = await sample("#b27252"),
    firstEdit = await sample("#568aaa");
  fake.rendered.set(first, firstEdit);
  await sync(job, io);
  assert.equal(summary(job).returned, 1);
  assert.deepEqual(summary(job).versions, []);
  fake.rendered.set(third, thirdEdit);
  await sync(job, io);
  const versions = summary(job).versions;
  assert.equal(versions.length, 2);
  assert.deepEqual(io.accepted.get(versions[0]), thirdEdit);
  assert.deepEqual(io.accepted.get(versions[1]), firstEdit);
  assert.equal((await sharp(io.accepted.get(versions[0])).metadata()).width, 2560);
  await sync(job, io);
  assert.equal(io.accepted.size, 2);
  assert.deepEqual(fake.renders, [third, first]);
  fake.albumPhotos.set(third, "0009");
  await sync(job, io);
  assert.deepEqual(summary(job).versions, [...versions].reverse());
  fake.assets.get(first).payload.develop = { Exposure2012: 0.6 };
  fake.rendered.set(first, await sample("#fed053"));
  await sync(job, io);
  assert.equal(io.accepted.size, 3);
  assert.notEqual(summary(job).versions[0], versions[1]);
  assert.ok(!fake.renders.includes(second));
  fake.picks.delete(first);
  await sync(job, io);
  assert.deepEqual(summary(job).versions, [versions[0]]);
});
test("resume after uncertain original upload verifies checksum and leaves a single album", async () => {
  const fake = simulator(),
    job = plan("Retry", booking()),
    bytes = await sample("#765586");
  const io = transport(fake, async () => bytes);
  let saved;
  io.checkpoint = async () => {
    saved = structuredClone(job);
  };
  fake.interrupt = true;
  await assert.rejects(sync(job, io), /interrupted/);
  assert.equal(saved.items[0].phase, "asset");
  await assert.rejects(
    sync(structuredClone(saved), { ...io, original: async () => Buffer.from("changed") }),
    { kind: "changed" },
  );
  const resumed = structuredClone(saved);
  await sync(resumed, io);
  assert.equal(summary(resumed).linked, 1);
  assert.equal(fake.assets.size, 1);
  assert.equal(fake.albums.size, 1);
});
test("unflag during render keeps the file out of private review", async () => {
  const fake = simulator(),
    job = plan("Edit", booking()),
    id = job.items[0].id;
  const io = transport(fake, async () => sample("#275384"));
  await sync(job, io);
  fake.picks.add(id);
  fake.rendered.set(id, await sample("#637468"));
  fake.changed = () => fake.picks.clear();
  await sync(job, io);
  assert.equal(io.accepted.size, 0);
  assert.equal(summary(job).picked, 0);
});
test("51 photos respect the 50-member limit and an interrupted reconciliation", async () => {
  const fake = simulator(),
    job = plan("Batch", booking(51)),
    bytes = await sample("#123abc");
  const io = transport(fake, async () => bytes);
  await sync(job, { ...io, canRun: () => fake.adds.length === 0 });
  assert.equal(summary(job).linked, 50);
  await sync(job, io);
  assert.deepEqual(fake.adds, [50, 1]);
  assert.equal(summary(job).linked, 51);
});
test("pending Fotello shots are downloaded once each when ready, including single exposures", async () => {
  const source = {
    kind: "fotello",
    listing: "test-listing",
    shots: [1, 3].map((count) => ({
      count,
      variantId: "variant-" + count,
      editId: "enhance-" + count,
      status: "pending",
    })),
  };
  const fake = simulator(),
    job = plan("Test", source);
  let ready = false;
  const downloaded = [];
  const provider = {
    async poll(edit) {
      return {
        variantId: edit.replace("enhance", "variant"),
        status: ready || edit.endsWith("3") ? "completed" : "pending",
      };
    },
    async download(listing, id) {
      assert.equal(listing, source.listing);
      downloaded.push(id);
      return { url: "https://storage.googleapis.com/fotello-data/" + id, counts: { total: 1, processed: 1 } };
    },
  };
  const io = transport(fake, (item) =>
    originalFromFotello(provider, source.listing, item, async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.ok(!init.headers);
      return new Response(await sample(url.endsWith("1") ? "#444114" : "#000008"));
    }),
  );
  await sync(job, io);
  assert.equal(summary(job).linked, 1);
  ready = true;
  await sync(job, io);
  await sync(job, io);
  assert.equal(summary(job).linked, 2);
  assert.deepEqual(downloaded, ["variant-3", "variant-1"]);
  assert.throws(() => verifySource(job, { ...source, listing: "wrong-listing" }), { kind: "changed" });
  assert.throws(() => verifySource(job, { ...source, shots: source.shots.toReversed() }), {
    kind: "changed",
  });
  await assert.rejects(
    originalFromFotello(
      {
        ...provider,
        download: async () => ({
          url: "https://example.org/fotello-data/file",
          counts: { total: 1, processed: 1 },
        }),
      },
      source.listing,
      job.items[0],
      async () => assert.fail(),
    ),
    { kind: "fotello" },
  );
});
test("deny invalid, duplicate or mismatched identities, corrupt or oversized photos, lost access and incomplete album reads", async () => {
  const source = booking(),
    job = plan("Edit", source);
  assert.throws(() => plan("x", { kind: "booking", versions: [...source.versions, ...source.versions] }));
  assert.throws(() => plan("x", booking(101)));
  assert.throws(() => verifySource(job, booking()), { kind: "changed" });
  await assert.rejects(validate(Buffer.from([255, 216, 255, 0])), { kind: "size" });
  await assert.rejects(
    jpeg(new Response("too large", { headers: { "Content-Length": String(MAX_JPEG + 1) } })),
    { kind: "size" },
  );
  const blocked = lightroom(keys, { account, catalog }, async () => new Response(null, { status: 403 }));
  await assert.rejects(blocked.render(job.items[0].id), { kind: "quota" });
  await assert.rejects(blocked.members("../external"), { kind: "changed" });
  await assert.rejects(
    lightroom(keys, { account, catalog }, async () =>
      json({ resources: [], links: { next: { href: "https://bad.invalid" } } }),
    ).members(job.album),
    { kind: "album" },
  );
});
test("owner only, disabled by default, PKCE, callback binding, rotating refresh tokens and encrypted credentials", async () => {
  const env = {
    LIGHTROOM_OPERATOR_ID: randomUUID(),
    LIGHTROOM_CLIENT_ID: "test-only",
    LIGHTROOM_CLIENT_SECRET: "fake",
    LIGHTROOM_TOKEN_KEY: "c".repeat(64),
  };
  assert.equal(config(env), null);
  const trial = { ...env, LIGHTROOM_SYNC_ENABLED: "test" };
  assert.equal(config(trial), null);
  assert.equal(connectionConfig(trial).testOnly, true);
  assert.equal(connectionConfig({ ...env, LIGHTROOM_SYNC_ENABLED: "TEST" }), null);
  assert.equal(connectionConfig({ ...trial, LIGHTROOM_OPERATOR_ID: "" }), null);
  const c = config({ ...env, LIGHTROOM_SYNC_ENABLED: "true" });
  assert.ok(c);
  assert.ok(allowed(c, { organizationId: c.org, userId: c.actor }));
  assert.ok(!allowed(c, { organizationId: c.org, userId: randomUUID() }));
  const { url, cookie } = begin(c),
    auth = new URL(url),
    state = auth.searchParams.get("state");
  const expected = "offline_access,lr_partner_apis,lr_partner_rendition_apis,AdobeID,openid";
  assert.equal(auth.searchParams.get("scope"), expected);
  assert.equal(
    auth.searchParams.get("redirect_uri"),
    "https://pixelblastermedia.com/api/admin/lightroom/callback",
  );
  assert.equal(auth.searchParams.has("client_secret"), false);
  const configured = (scopes) => config({ ...env, LIGHTROOM_SYNC_ENABLED: "true", LIGHTROOM_SCOPES: scopes });
  assert.equal(configured(expected.split(",").reverse().join(" ")).scope, expected);
  assert.equal(configured(expected.replace("lr_partner_rendition_apis,", "")), null);
  assert.equal(configured(expected + ",unrelated"), null);
  const query = new URLSearchParams({ state, code: "dummy" });
  const grant = checkCallback(cookie, query);
  assert.equal(
    auth.searchParams.get("code_challenge"),
    createHash("sha256").update(grant.verifier).digest("base64url"),
  );
  assert.throws(() => checkCallback(begin(c).cookie, query));
  query.append("code", "duplicate");
  assert.throws(() => checkCallback(cookie, query));
  await assert.rejects(
    exchange(c, grant, async () =>
      json({
        access_token: "partial",
        refresh_token: "short",
        expires_in: 900,
        scope: "offline_access,lr_partner_apis",
      }),
    ),
    { kind: "access" },
  );
  const tokens = await exchange(c, grant, async (url, init) => {
    assert.equal(url, "https://ims-na1.adobelogin.com/ims/token/v3");
    assert.equal(init.body.get("code_verifier"), grant.verifier);
    return json({
      access_token: "fake-access",
      refresh_token: "initial",
      expires_in: 900,
      scope: expected.replaceAll(",", " "),
    });
  });
  const rotated = await exchange(c, { refresh: tokens.refresh }, async (url, init) => {
    assert.equal(init.body.get("refresh_token"), "initial");
    return json({ access_token: "replacement", refresh_token: "next", expires_in: 900 });
  });
  const sealed = seal(c, account, catalog, rotated);
  assert.equal(rotated.refresh, "next");
  assert.ok(!sealed.includes("replacement"));
  assert.deepEqual(unseal(c, account, catalog, sealed), rotated);
  assert.throws(() => unseal(c, account, "different", sealed));
  assert.throws(() => unseal({ ...c, actor: randomUUID() }, account, catalog, sealed));
});

test("iPad trial resumes one album and previews only its cropped, ordered Picks", async () => {
  const remote = simulator();
  const job = samplePlan();
  const run = () =>
    checkSample(
      job,
      remote.api,
      async () => {},
      () => true,
    );
  assert.equal((await run()).linked, 3);
  const [blue, red, green] = job.items.map((item) => item.id);
  remote.albumPhotos.set(green, "0000");
  remote.picks.add(green).add(blue);
  remote.rendered.set(blue, remote.assets.get(blue).master);
  assert.deepEqual((await run()).previews, []);
  remote.rendered.set(
    green,
    await sharp(remote.assets.get(green).master)
      .extract({ left: 180, top: 0, width: 2680, height: 2000 })
      .jpeg()
      .toBuffer(),
  );
  const view = await run();
  assert.equal(view.returned, 2);
  assert.deepEqual(
    view.previews.map((image) => image.width),
    [2680, 3200],
  );
  for (const p of view.previews) {
    const preview = await sharp(Buffer.from(p.jpeg, "base64")).metadata();
    assert.ok(preview.width <= 320 && preview.height <= 200);
    assert.equal(preview.exif, undefined);
  }
  assert.deepEqual(await run(), view);
  remote.picks.delete(green);
  assert.equal((await run()).previews.length, 1);
  assert.ok(!remote.renders.includes(red));
  assert.equal(remote.albums.size, 1);
  assert.equal(remote.assets.size, 3);
});

test("reuse both iPad Picks when Adobe's own rendering updates asset timestamps", async () => {
  const remote = simulator(),
    job = samplePlan();
  const run = () =>
    checkSample(
      job,
      remote.api,
      async () => {},
      () => true,
    );
  await run();
  const [blue, , green] = job.items.map((item) => item.id);
  remote.picks.add(blue).add(green);
  let n = 0;
  remote.onRender = (asset, id) => {
    asset.updated = "2026-01-03T00:00:0" + ++n + "Z";
    remote.rendered.set(id, asset.master);
  };
  await run();
  const done = await run();
  assert.equal(done.picked, 2);
  assert.equal(done.returned, 2);
  assert.equal(done.previews.length, 2);
  assert.deepEqual(remote.renders, [blue, green]);
  assert.equal(remote.albums.size, 1);
  assert.equal(remote.assets.size, 3);
});

test("resume the old test without regenerating the two existing full-size JPEGs", async () => {
  const remote = simulator(),
    job = samplePlan();
  const run = () =>
    checkSample(
      job,
      remote.api,
      async () => {},
      () => true,
    );
  await run();
  const [blue, , green] = job.items;
  remote.picks.add(blue.id).add(green.id);
  remote.rendered.set(blue.id, remote.assets.get(blue.id).master);
  remote.rendered.set(green.id, remote.assets.get(green.id).master);
  // The prior implementation had saved one result, a pending render and no selection.
  blue.result = { version: randomUUID(), stamp: "old-blue-stamp" };
  green.render = { started: Date.now(), stamp: "old-green-stamp" };
  assert.equal((await run()).previews.length, 2);
  assert.deepEqual(remote.renders, []);
  assert.deepEqual(remote.reads, [blue.id, green.id]);
  assert.equal(remote.albums.size, 1);
  assert.equal(remote.assets.size, 3);
  remote.rendered.delete(green.id);
  const expired = await run();
  assert.equal(expired.returned, 1);
  assert.equal(expired.previews.length, 0);
  await run();
  await run();
  assert.deepEqual(remote.renders, [green.id]);
});

test("only genuine edits invalidate the pending export or a stored result", async () => {
  const remote = simulator(),
    job = plan("Changes", booking());
  const io = transport(remote, () => sample("#246984"));
  await sync(job, io);
  const id = job.items[0].id,
    asset = remote.assets.get(id);
  remote.picks.add(id);
  asset.payload.develop = { crop: { left: 5, right: 90 }, exposure: 1 };
  await sync(job, io);
  assert.equal(remote.renders.length, 1);
  asset.updated = "2026-03-01T01:02:03Z";
  asset.payload.develop = { exposure: 1, crop: { right: 90, left: 5 } };
  await sync(job, io);
  assert.equal(remote.renders.length, 1);
  job.items[0].render.started -= 601000;
  await sync(job, io);
  assert.equal(remote.renders.length, 2);
  remote.rendered.set(id, await sample("#285154"));
  remote.changed = () => {
    asset.updated = "2026-03-01T01:05:55Z";
  };
  await sync(job, io);
  assert.equal(io.accepted.size, 1);
  asset.payload.userUpdated = "2026-03-01T02:05:00Z";
  remote.changed = () => {
    asset.payload.develop.exposure = 2;
  };
  await sync(job, io);
  assert.equal(io.accepted.size, 1, "do not accept an image that changed during download");
  assert.equal(summary(job).picked, 1);
  assert.equal(summary(job).returned, 0);
  remote.changed = null;
  remote.rendered.set(id, await sample("#782162"));
  await sync(job, io);
  assert.equal(io.accepted.size, 2);
  assert.equal(remote.renders.length, 2);
});
