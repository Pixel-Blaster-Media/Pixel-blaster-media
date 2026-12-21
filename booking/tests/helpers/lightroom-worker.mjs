// Real Supabase client on isolated loopback PostgREST, actual queue and real private ingest.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { loadSource } from "./source-module.mjs";
import { simulator, keys } from "./lightroom-simulator.mjs";
import * as galleryKeys from "../../lib/booking/iguide-photo-keys.ts";
import * as api from "../../lib/integrations/lightroom/client.ts";
import * as media from "../../lib/integrations/lightroom/media.ts";
import * as samples from "../../lib/integrations/lightroom/sample.ts";
import * as sync from "../../lib/integrations/lightroom/sync.ts";
import * as oauth from "../../lib/integrations/lightroom/oauth.ts";
import { readBoundedJsonBody } from "../../lib/security/bounded-json-body.ts";

export async function roundTrip({ sql, wire, runtime, identity, initial, original, edited }) {
  assert.match(wire, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
  const db = createClient(wire, process.env.PF_TEST_JWT, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        const target = new URL(url);
        assert.equal(target.origin, wire);
        assert.match(
          target.pathname,
          /^\/rest\/v1\/(bookings|properties|lightroom_accounts|booking_lightroom_jobs|booking_fotello_sessions)$/,
        );
        return fetch(wire + target.pathname.slice(8) + target.search, { ...init, redirect: "error" });
      },
    },
  });
  const { bookingId, organizationId: org } = identity.scope;
  const actor = identity.actorId;
  sql("update bookings set status='editing' where id='" + bookingId + "'");
  for (const table of ["lightroom_accounts", "booking_lightroom_jobs"]) {
    for (const role of ["authenticated", "anon"])
      assert.throws(() => sql("set role " + role + ";select * from " + table));
  }
  const c = { org, actor, clientId: keys.clientId, key: crypto.randomBytes(32).toString("hex") };
  let remote = simulator();
  const dependencies = {
    "node:crypto": crypto,
    "@/lib/supabase/server": { getServiceSupabase: () => db },
    "./client": {
      ...api,
      identify: (k) => api.identify(k, remote.send),
      lightroom: (k, d) => api.lightroom(k, d, remote.send),
    },
    "./oauth": {
      ...oauth,
      config: () => c,
      exchange: async () => ({ access: keys.access, refresh: "fixture-token", until: Date.now() + 600000 }),
    },
  };
  const account = loadSource("lib/integrations/lightroom/account.ts", dependencies);
  await account.connect(c, { code: "fixture", verifier: "fixture" });
  const other = crypto.randomUUID(),
    user = { organizationId: org, userId: actor };
  const receipt = {
    kind: "fotello",
    listing: "test-listing",
    shots: [{ count: 1, variantId: "test-variant", editId: "test-edit", status: "pending" }],
  };
  const property = identity.scope.propertyId;
  sql(`insert into bookings (organization_id,property_id,owner_id,id,status) values ('${org}','${property}','${actor}','${other}','shot');
    insert into booking_fotello_sessions (organization_id,booking_id,property_id,listing_id,revision,state)
    values ('${org}','${other}','${property}','test-listing','${crypto.randomUUID()}','${JSON.stringify({ batch: { shots: receipt.shots } })}')`);
  const studioFiles = new Map();
  const photoId = "7".repeat(32);
  let visible = true;
  const jobs = loadSource("lib/integrations/lightroom/jobs.ts", {
    ...dependencies,
    "./account": account,
    "./media": {
      ...media,
      originalFromFotello: async (provider, listing, item) => {
        assert.equal(listing, receipt.listing);
        assert.equal(item.source, receipt.shots[0].variantId);
        return original;
      },
    },
    "./sync": sync,
    "@/lib/booking/iguide-photo-keys": galleryKeys,
    "./studio": {
      checkGalleryCapacity: async (_ctx, count) => assert.equal(count, 1),
      galleryFor: async () => visible ? [{ id: photoId }] : [],
      sourceGallery: async () => ({ ids: [photoId], visible: visible ? [{ id: photoId }] : [] }),
      galleryPhoto: async (_ctx, id) => { assert.equal(id, photoId); return original; },
      privateStore: async ({ scope }) => ({
        async accept(data) {
          const v = crypto.randomUUID();
          studioFiles.set(scope.bookingId + v, data);
          return v;
        },
        pick: async v => studioFiles.get(scope.bookingId + v),
      }),
    },
    "@/lib/media/finals/production": { createProductionFinalsRuntime: async () => runtime },
    "@/lib/listing-workflow/review": {
      activeAdmin: async (o, u) => {
        assert.equal(o, org);
        assert.equal(u, actor);
      },
    },
    "@/lib/integrations/credentials": { getCredentialStrict: async () => "test" },
    "@/lib/integrations/fotello/v1": { fotelloV1: () => ({}) },
    "@/lib/integrations/fotello/access": { fotelloMode: () => "edit" },
  });
  const scheduled = [];
  let userId = actor;
  const route = loadSource(
    "app/api/admin/lightroom/[bookingId]/route.ts",
    {
      "next/server": { after: (fn) => scheduled.push(fn) },
      "@/lib/auth/require-admin": {
        AdminAccessError: class extends Error {},
        requireAdmin: async () => ({ organizationId: org, userId }),
      },
      "@/lib/integrations/lightroom/oauth": dependencies["./oauth"],
      "@/lib/integrations/lightroom/client": api,
      "@/lib/integrations/lightroom/sync": sync,
      "@/lib/integrations/lightroom/jobs": jobs,
      "@/lib/security/bounded-json-body": { readBoundedJsonBody },
      "@/lib/security/finals-request-origin": {
        finalsRequestSameOrigin: async (r) => r.headers.get("origin") === wire,
      },
    },
    { Response },
  );
  // The operator can rehearse the Adobe leg before enabling private booking storage.
  const trial = { ...c, testOnly: true };
  let testMode = true;
  const sampleRoute = loadSource(
    "app/api/admin/lightroom/sample/route.ts",
    {
      ...dependencies,
      "@/lib/auth/require-admin": { requireAdmin: async () => ({ organizationId: org, userId }) },
      "@/lib/integrations/lightroom/oauth": { ...oauth, connectionConfig: () => (testMode ? trial : c) },
      "@/lib/integrations/lightroom/account": account,
      "@/lib/integrations/lightroom/client": api,
      "@/lib/integrations/lightroom/sample": samples,
      "@/lib/security/bounded-json-body": { readBoundedJsonBody },
      "@/lib/security/finals-request-origin": {
        finalsRequestSameOrigin: async (r) => r.headers.get("origin") === wire,
      },
    },
    { Response },
  );
  const sampleRequest = (op, fields = {}, origin = wire) =>
    sampleRoute.POST(
      new Request(wire + "/api/admin/lightroom/sample", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin },
        body: JSON.stringify({ op, ...fields }),
      }),
    );
  assert.equal((await sampleRequest("check")).status, 409);
  assert.equal((await sampleRequest("start", {}, "https://wrong.invalid")).status, 403);
  userId = crypto.randomUUID();
  assert.equal((await sampleRequest("start")).status, 403);
  userId = actor;
  assert.equal((await sampleRequest("start", { bookingId })).status, 400);
  await assert.rejects(account.setAutomatic(trial, true));
  assert.equal(remote.assets.size, 0);
  const competing = await Promise.all([sampleRequest("start"), sampleRequest("start")]);
  assert.ok(competing.some((r) => r.status === 200));
  assert.ok(competing.every((r) => [200, 409].includes(r.status)));
  const sent = await sampleRequest("start");
  assert.equal(sent.status, 200, await sent.clone().text());
  assert.equal((await sent.json()).linked, 3);
  assert.equal(remote.albums.size, 1);
  assert.equal(remote.assets.size, 3);
  const [blue, , green] = remote.assets.keys();
  remote.picks.add(blue).add(green);
  remote.albumPhotos.set(green, "0000");
  remote.rendered.set(blue, remote.assets.get(blue).master);
  remote.rendered.set(green, remote.assets.get(green).master);
  const checked = await sampleRequest("check");
  assert.equal(checked.status, 200, await checked.clone().text());
  assert.match(checked.headers.get("cache-control"), /no-store/);
  const result = await checked.json();
  assert.equal(result.previews.length, 2);
  assert.equal(result.previews[0].width, 3200);
  assert.doesNotMatch(JSON.stringify(result), /fixture-token|sealed|account_id|catalog_id|source|stamp/);
  assert.doesNotMatch(JSON.stringify((await account.account(c)).sample), /jpeg|base64|fixture-token/);
  assert.equal(sql("select count(*) from booking_lightroom_jobs"), "0");
  testMode = false;
  assert.equal((await sampleRequest("start")).status, 404);
  remote = simulator();

  const invoke = (op, fields = {}, origin = wire) =>
    route.POST(
      new Request(wire + "/api/admin/lightroom/" + bookingId, {
        method: "POST",
        headers: { "Content-Type": "application/json", origin },
        body: JSON.stringify({ op, ...fields }),
      }),
      { params: Promise.resolve({ bookingId }) },
    );
  const data = async (op, fields) => {
    const r = await invoke(op, fields);
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(r.headers.get("cache-control"), /no-store/);
    return r.json();
  };
  const args = { source: "booking", versions: [initial] };
  assert.equal((await invoke("start", args, "https://wrong.invalid")).status, 403);
  userId = crypto.randomUUID();
  assert.equal((await invoke("start", args)).status, 404);
  userId = actor;
  assert.equal((await invoke("start", { ...args, versions: [crypto.randomUUID()] })).status, 409);
  assert.equal((await data("start", args)).job.total, 1);
  assert.equal((await invoke("start", args)).status, 409);
  assert.equal(scheduled.length, 1);
  await Promise.all([scheduled.shift()(), jobs.tick(bookingId)]);
  let view = await data("status");
  assert.equal(view.job.linked, 1, JSON.stringify(view));
  assert.equal(remote.albums.size, 1);
  assert.equal(remote.assets.size, 1);
  const [id] = remote.assets.keys();
  assert.deepEqual(remote.assets.get(id).master, original);
  const paused = await data("pause", { revision: view.job.revision });
  assert.equal(paused.job.paused, true);
  assert.equal((await invoke("resume", { revision: view.job.revision })).status, 409);
  remote.picks.add(id);
  await jobs.tick(bookingId);
  assert.equal(remote.renders.length, 0);
  await data("resume", { revision: paused.job.revision });
  // Simulate the browser closing. Only the scheduled worker runs from here.
  await jobs.tick();
  assert.equal((await data("status")).job.returned, 0);
  assert.equal(remote.renders.length, 1);
  remote.rendered.set(id, edited);
  remote.assets.get(id).updated = "2026-01-03T12:04:05Z";
  sql("update booking_lightroom_jobs set next_at=now() where booking_id='" + bookingId + "'");
  await jobs.tick();
  view = await data("status");
  assert.equal(view.job.returned, 1, JSON.stringify(view));
  assert.equal(view.job.versions.length, 1);
  assert.equal(remote.renders.length, 1);
  assert.doesNotMatch(JSON.stringify(view), /fixture-token|sealed|account_id|catalog_id/);
  await jobs.onSubmission(user, other, receipt);
  assert.equal((await jobs.status(c, other)).job, undefined, "off by default");
  await account.setAutomatic(c, true);
  await jobs.onSubmission({ ...user, userId: crypto.randomUUID() }, other, receipt);
  assert.equal((await jobs.status(c, other)).job, undefined, "wrong studio member");
  await assert.rejects(jobs.onSubmission(user, other, { ...receipt, listing: "other-listing" }), {
    kind: "fotello",
  });
  await jobs.onSubmission(user, other, receipt);
  await jobs.onSubmission(user, other, receipt);
  await jobs.tick();
  const newView = await jobs.status(c, other);
  assert.equal(newView.job.linked, 1, JSON.stringify(newView));
  assert.equal(newView.job.source, "Fotello");
  assert.equal(newView.job.picked, 0, "the first album's picks must stay there");
  assert.equal(remote.albums.size, 2);
  await account.setAutomatic(c, false);
  assert.equal((await account.account(c)).auto_fotello, false);
  const studioId = crypto.randomUUID();
  sql(`insert into bookings (organization_id, property_id, owner_id, id, status)
       select organization_id, id, owner_id, '${studioId}', 'shot' from properties where id='${property}'`);
  c.studio = true;
  await assert.rejects(jobs.start(c, studioId, { source: "iguide", versions: ["6".repeat(32)] }), { kind: "changed" });
  const privateBatch = { source: "iguide", versions: [photoId] };
  await jobs.start(c, studioId, privateBatch);
  await assert.rejects(jobs.start(c, studioId, privateBatch), { kind: "changed" });
  await jobs.tick(studioId);
  const studioView = await jobs.status(c, studioId);
  assert.equal(studioView.job.linked, 1, JSON.stringify(studioView));
  const asset = Array.from(remote.assets.keys()).at(-1);
  remote.picks.add(asset);
  remote.rendered.set(asset, edited);
  await jobs.tick(studioId);
  const [version] = (await jobs.status(c, studioId)).job.versions;
  assert.ok(version);
  assert.deepEqual(await jobs.reviewPick(c, studioId, version), edited);
  await assert.rejects(jobs.reviewPick(c, other, version));
  const listingChange = async (action, v = version) => ({
    action, version: v, revision: (await jobs.status(c, studioId)).job.revision,
  });
  const replace = await listingChange("replace");
  assert.equal((await jobs.status(c, studioId)).job.listing.length, 0);
  await assert.rejects(jobs.changeListing(c, studioId, await listingChange("replace", crypto.randomUUID())));
  await assert.rejects(jobs.changeListing(c, other, replace));
  await jobs.changeListing(c, studioId, replace);
  await assert.rejects(jobs.changeListing(c, studioId, replace), "reject a stale tab");
  assert.equal((await jobs.status(c, studioId)).job.listing[0].replace, true);
  await jobs.changeListing(c, studioId, await listingChange("undo"));
  assert.equal((await jobs.status(c, studioId)).job.listing.length, 0);
  await jobs.changeListing(c, studioId, await listingChange("add"));
  assert.equal((await jobs.status(c, studioId)).job.listing[0].replace, false);
  visible = false;
  await assert.rejects(jobs.reviewPick(c, studioId, version));
  await jobs.tick(studioId);
  const hiddenView = (await jobs.status(c, studioId)).job;
  assert.equal(hiddenView.paused, false);
  assert.equal(hiddenView.versions.length, 0);
  assert.equal(hiddenView.listing[0].version, version);
  visible = true;
  await jobs.tick(studioId);
  assert.equal(studioFiles.size, 1, "rechecking the same edit must not duplicate it");
  remote.picks.delete(asset);
  await jobs.tick(studioId);
  await assert.rejects(jobs.reviewPick(c, studioId, version));
  assert.equal((await jobs.status(c, studioId)).job.listing[0].version, version, "unflag keeps explicit choice");
  await jobs.changeListing(c, studioId, await listingChange("undo"));
  assert.equal((await jobs.status(c, studioId)).job.listing.length, 0);
  await assert.rejects(jobs.changeListing(c, studioId, await listingChange("replace")));
  sql("update bookings set status='cancelled' where id='" + studioId + "'");
  await assert.rejects(jobs.status(c, studioId));
  c.studio = false;
  await account.disconnect(c);
  assert.equal((await data("status")).connected, false);
  assert.equal(sql("select paused from booking_lightroom_jobs where booking_id='" + bookingId + "'"), "t");
  return view.job.versions[0];
}
