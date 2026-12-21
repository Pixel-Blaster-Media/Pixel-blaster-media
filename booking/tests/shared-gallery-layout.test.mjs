import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { createRequire } from "node:module";
import { loadSource } from "./helpers/source-module.mjs";
import * as layouts from "../lib/media/gallery-layout.ts";
import { keyedPhotos, listingPhotos } from "../lib/booking/iguide-photo-keys.ts";
import { boundedFinalsJson, finalsJson } from "../lib/media/finals/http.ts";
import { UUID } from "../lib/media/finals/manifest.ts";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const { listingMedia } = require("../lib/booking/listing-media.ts");
const { readyMedia, realtorMedia } = require("../lib/booking/realtor-media.ts");
const { moveGroup, dropGroup, reconcile, visiblePhotos, setVisibility, validLayout } = layouts;
const base = { order: ["a", "b", "c", "d", "e", "f"], hidden: ["b"] };
test("scattered selections move as a block in gallery order, preserving hidden slots", () => {
  const moved = moveGroup(base, ["e", "c"], 1);
  assert.deepEqual(moved.order, ["c", "b", "e", "a", "d", "f"]);
  assert.deepEqual(moveGroup(base, ["e", "c"], 4).order, ["a", "b", "d", "f", "c", "e"]);
  assert.deepEqual(dropGroup(base, ["e", "c"], "f", true), moveGroup(base, ["c", "e"], 4));
  assert.deepEqual(dropGroup(base, ["e", "c"], "a", false), moved);
  assert.deepEqual(dropGroup(base, ["e", "c"], "e", true), base);
  assert.deepEqual(dropGroup(base, ["e", "c"], "b", false), base);
  assert.deepEqual(moveGroup(base, ["b"], 1), base);
  assert.deepEqual(base.order, ["a", "b", "c", "d", "e", "f"]);
});
test("hide and restore preserve order, new photos append and removed IDs disappear", () => {
  const photos = base.order.map((id) => ({ id }));
  const hidden = setVisibility(base, ["e", "a"], false);
  assert.deepEqual(
    visiblePhotos(photos, hidden).map((p) => p.id),
    ["c", "d", "f"],
  );
  assert.deepEqual(setVisibility(hidden, ["e", "a"], true), base);
  assert.deepEqual(reconcile(hidden, ["c", "d", "e", "new"]), {
    order: ["c", "d", "e", "new"],
    hidden: ["e"],
  });
  assert.deepEqual(visiblePhotos(photos, setVisibility(base, base.order, false)), []);
  for (const hidden of [["a", "a"], ["wrong"], [null]])
    assert.equal(validLayout({ ...base, hidden }, base.order), false);
  assert.equal(validLayout({ ...base, order: base.order.slice(1) }, base.order), false);
  assert.equal(validLayout(base, base.order), true);
});
test("single and bulk drops never change membership, selection order or hidden slots", () => {
  for (let bits = 1; bits < 64; bits++) {
    const group = base.order.filter((id, i) => bits & (1 << i) && !base.hidden.includes(id));
    for (const target of base.order)
      for (const after of [false, true]) {
        const result = dropGroup(base, [...group].reverse(), target, after);
        assert.ok(validLayout(result, base.order));
        assert.equal(result.order[1], "b");
        assert.deepEqual(
          result.order.filter((x) => group.includes(x)),
          group,
        );
        assert.deepEqual(
          result.order.filter((x) => x !== "b" && !group.includes(x)),
          base.order.filter((x) => x !== "b" && !group.includes(x)),
        );
      }
  }
});

function setup() {
  const company = id(),
    owner = id(),
    admin = id(),
    bookingId = id(),
    releaseId = id(),
    property = id(),
    first = id(),
    second = id();
  let profile = { userId: admin, organizationId: company, role: "admin", archivedAt: null };
  const booking = {
    id: bookingId,
    owner_id: owner,
    property_id: property,
    organization_id: company,
    status: "delivered",
    realtor_media_access: "view",
    properties: { id: property, owner_id: owner },
    iguide_id: "sample_road",
    iguide_portal_id: "igTest001",
  };
  const images = ["kitchen", "living"].map(
    (n) => "https://youriguide.com/sample_road/images/" + n + ".jpg?accessToken=OLD",
  );
  const media = [
    {
      id: id(),
      type: "photo_gallery",
      booking_id: bookingId,
      ready_at: "2026-01-01",
      source: "iguide",
      url: "https://youriguide.com/sample_road/",
      metadata: {
        alias: booking.iguide_id,
        portal_id: booking.iguide_portal_id,
        photo_source: "gallery",
        image_urls: images,
      },
    },
  ];
  const records = new Map();
  let writes = 0;
  const db = {
    from(table) {
      if (table === "bookings") {
        let ok = true;
        return {
          select() {
            return this;
          },
          eq(k, v) {
            ok &&= booking[k] === v;
            return this;
          },
          maybeSingle() {
            return { data: ok ? booking : null };
          },
        };
      }
      assert.equal(table, "listing_gallery_layouts");
      let match = {},
        revision,
        action = "read",
        value;
      return {
        select() {
          return this;
        },
        match(scope) {
          match = scope;
          return this;
        },
        eq(key, rev) {
          assert.equal(key, "revision");
          revision = rev;
          return this;
        },
        insert(row) {
          value = row;
          match = row;
          action = "insert";
          return this;
        },
        update(row) {
          value = row;
          action = "update";
          return this;
        },
        async maybeSingle() {
          for (const [key, expected] of Object.entries({
            booking_id: bookingId,
            organization_id: company,
            owner_id: owner,
            property_id: property,
          }))
            assert.equal(match[key], expected);
          const saved = records.get(match.gallery);
          if (action === "read") return { data: saved };
          if (action === "insert" && saved) return { error: { code: "23505" } };
          if (action === "update" && revision !== saved?.revision) return { data: null };
          const result = { photo_order: value.photo_order, hidden: value.hidden, revision: id() };
          writes++;
          records.set(match.gallery, result);
          return { data: result };
        },
      };
    },
  };
  const dbClients = { getServerSupabase: async () => db, getServiceSupabase: () => db };
  const { deliveryBooking } = loadSource("lib/booking/delivery-reader.ts", {
    "@/lib/supabase/server": dbClients,
    "@/lib/media/finals/manifest": { UUID },
  });
  const route = loadSource("app/api/bookings/[bookingId]/photo-layout/route.ts", {
    "@/lib/listing-workflow/activity": {recordActivity:async(b,actor,message)=>{
      assert.equal(b.id,bookingId);
      assert.equal(actor,profile.role==="admin"?"studio":"realtor");
      assert.match(message,/Gallery layout saved/);
    }},
    "@/lib/auth/current-user": {
      getCurrentUserResult: async () => (profile ? { kind: "active", profile } : { kind: "missing" }),
    },
    "@/lib/booking/delivery-reader": { deliveryBooking, readDeliveryRows: async () => ({ data: media }) },
    "@/lib/booking/realtor-media": { readyMedia },
    "@/lib/booking/listing-media": { listingMedia },
    "@/lib/booking/iguide-photo-keys": { keyedPhotos, listingPhotos },
    "@/lib/booking/listing-edits": { readListingEdits: async () => [] },
    "@/lib/media/finals/http": { boundedFinalsJson, finalsJson },
    "@/lib/media/finals/manifest": { UUID },
    "@/lib/media/gallery-layout": layouts,
    "@/lib/media/photo-studio/gallery-scope": {
      resolveDeliveryGallery: async () => ({
        scope: { actorId: profile.userId, releaseId, organizationId: company },
        ownerId: owner,
        sourceIds: [first, second],
      }),
    },
    "@/lib/media/photo-studio/gallery-r2": {
      galleryCopyConfigured: () => true,
      getGalleryCopyRuntime: () => ({ list: async () => [{ sourceId: first, mode: "stage" }] }),
    },
    "@/lib/security/finals-request-origin": {
      finalsRequestSameOrigin: async (req) => req.headers.get("origin") === "https://studio.example",
    },
    "@/lib/supabase/server": dbClients,
  });
  const call = (body, gallery = releaseId, origin = "https://studio.example") => {
    const method = body ? "POST" : "GET";
    const request = new Request(
      "https://studio.example/api/bookings/" + bookingId + "/photo-layout?gallery=" + gallery,
      { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    return route[method](request, { params: Promise.resolve({ bookingId }) });
  };
  return {
    call,
    booking,
    media,
    images,
    owner,
    profile,
    logout() {
      profile = null;
    },
    get writes() {
      return writes;
    },
    realtor() {
      profile.role = "realtor";
      profile.userId = owner;
    },
    patch: { revision: null, order: [second, first + ":stage", first], hidden: [first] },
  };
}

test("one layout flows from admin to view-only owner and back, stale saves conflict", async () => {
  const f = setup();
  const initial = await f.call();
  assert.equal(initial.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await initial.json(), { order: [], hidden: [], revision: null });
  const res = await f.call(f.patch);
  assert.equal(res.status, 200);
  const one = await res.json();
  f.realtor();
  assert.deepEqual(await (await f.call()).json(), one);
  assert.equal((await f.call(f.patch)).status, 409);
  const two = await (await f.call({ ...one, order: one.order.toReversed(), hidden: [] })).json();
  assert.notEqual(two.revision, one.revision);
  assert.equal((await f.call(one)).status, 409);
  assert.equal(f.writes, 2);
  f.profile.userId = id();
  f.profile.role = "admin";
  assert.deepEqual(await (await f.call()).json(), two);
  assert.equal(f.booking.realtor_media_access, "view");
});
test("invalid photos, altered roles, missing releases and cross-site saves never write", async () => {
  const f = setup();
  const { patch, call } = f;
  for (const bad of [
    { actorId: id() },
    { order: [] },
    { hidden: [id()] },
    { revision: "bad" },
    { order: [...patch.order, patch.order[0]] },
    { order: ["x".repeat(100000)] },
  ]) {
    assert.equal((await call({ ...patch, ...bad })).status, 400);
  }
  for (const order of [
    patch.order.slice(1),
    [patch.order[0], id(), patch.order[2]],
    [patch.order[0], patch.order[2] + ":declutter", patch.order[2]],
  ]) {
    assert.equal((await call({ ...patch, order })).status, 412);
  }
  assert.equal((await call(patch, id())).status, 404);
  assert.equal((await call(patch, undefined, "https://other.example")).status, 403);
  assert.equal(f.writes, 0);
});
test("another realtor, another company, archived, cancelled and signed-out sessions are rejected", async () => {
  const f = setup();
  f.realtor();
  const reject = async () => {
    assert.equal((await f.call()).status, 404);
    assert.equal((await f.call(f.patch)).status, 404);
  };
  f.profile.userId = id();
  await reject();
  f.profile.userId = f.owner;
  f.booking.properties.owner_id = id();
  await reject();
  f.booking.properties.owner_id = f.owner;
  f.booking.status = "cancelled";
  await reject();
  f.booking.status = "delivered";
  f.profile.archivedAt = "2026-01-01";
  await reject();
  f.profile.archivedAt = null;
  f.profile.role = "admin";
  f.profile.organizationId = id();
  await reject();
  f.logout();
  await reject();
  assert.equal(f.writes, 0);
});
test("iGUIDE proofs and downloads share stable IDs without storing access tokens", async () => {
  const f = setup();
  const real = keyedPhotos(listingMedia(f.media, f.booking).photos);
  const keys = real.map((photo) => photo.id);
  const body = { order: keys.toReversed(), hidden: [keys[0]], revision: null };
  const saved = await (await f.call(body, "iguide")).json();
  assert.deepEqual(saved.order, body.order);
  assert.doesNotMatch(JSON.stringify(saved), /youriguide|jpg|OLD|accessToken/);
  f.realtor();
  f.images[0] = f.images[0].replace("OLD", "NEW");
  const projected = realtorMedia(f.media, f.booking, [], null);
  assert.deepEqual(
    projected.photos.map((p) => p.id),
    keys,
  );
  assert.doesNotMatch(JSON.stringify(projected.photos), /NEW|youriguide/);
  assert.deepEqual(await (await f.call(undefined, "iguide")).json(), saved);
  assert.deepEqual((await (await f.call()).json()).order, []);
  f.booking.iguide_id = "different_tour";
  assert.equal((await f.call(saved, "iguide")).status, 412);
});
