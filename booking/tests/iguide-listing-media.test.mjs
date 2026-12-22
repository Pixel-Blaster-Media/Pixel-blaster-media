import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { loadSource, resultQuery } from "./helpers/source-module.mjs";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const { listingMedia } = require("../lib/booking/listing-media.ts");
const { buildDeliveryLinks } = require("../lib/booking/delivery-links.ts");
const lib = "lib/integrations/iguide/";
const parse = loadSource(lib + "parse-id.ts");
const downloads = loadSource(lib + "photo-downloads.ts");
const alias = "sample_house";
const portal = "igDEMO001";
const org = "tenant";
const base = "https://youriguide.com/" + alias + "/";
const doc = base + "doc/";
const floor = (unit, number = 1) => ({
  id: number,
  floorName: number === 1 ? "Main floor" : "Upper floor",
  url: doc + "floor_" + unit + "_en_" + number + ".jpg?accessToken=fixture",
});
const rich = {
  galleryLowResZip: doc + "gallery-low-res_en.zip",
  galleryZip: doc + "gallery.zip",
  galleryFrontImage: doc + "front.image",
  embedImage: doc + "embed_preview.jpg",
  pdfImperial: doc + "floorplan_imperial_en.pdf",
  pdfMetric: doc + "floorplan_metric_en.pdf",
  jpgImperial: [floor("imperial"), floor("imperial", 2)],
  jpgMetric: [floor("metric")],
};

function harness() {
  const booking = {
    id: "booking",
    organization_id: org,
    property_id: "property",
    iguide_id: alias,
    iguide_portal_id: portal,
    status: "editing",
  };
  const tables = { bookings: [booking], deliverables: [], iguide_jobs: [], iguide_webhook_events: [] };
  const fixture = { media: [], assets: {}, credentials: true };
  const db = {
    from(name) {
      const rows = tables[name];
      assert.ok(rows, name);
      const filters = [];
      let remove = false;
      const query = {
        select() {
          return query;
        },
        insert(payload) {
          const id = "event-" + rows.length;
          rows.push({ id, ...payload });
          return query.eq("id", id);
        },
        single() {
          return query.maybeSingle();
        },
        ilike(key, pattern) {
          assert.equal(key, "properties.postal_code");
          assert.equal(pattern, "%X%1%X%1%X%1%");
          return query;
        },
        update(changes) {
          query.changes = changes;
          return query;
        },
        is(k, v) {
          return query.eq(k, v);
        },
        eq(k, v) {
          filters.push((r) => r[k] === v);
          return query;
        },
        neq(k, v) {
          filters.push((r) => r[k] !== v);
          return query;
        },
        in(k, v) {
          filters.push((r) => v.includes(r[k]));
          return query;
        },
        delete() {
          remove = true;
          return query;
        },
        returns() {
          const matches = rows.filter((row) => filters.every((fn) => fn(row)));
          if (query.changes) for (const row of matches) Object.assign(row, query.changes);
          if (remove) for (const row of matches) rows.splice(rows.indexOf(row), 1);
          const data = structuredClone(matches);
          if (name === "iguide_jobs") for (const job of data)
            job.bookings = structuredClone(tables.bookings.find((b) => b.id === job.booking_id));
          return { data, error: null, count: matches.length + (fixture.truncated ? 1 : 0) };
        },
        then(resolve) {
          resolve(query.returns());
        },
        maybeSingle() {
          const { data } = query.returns();
          assert.ok(data.length <= 1);
          return { data: data[0] ?? null, error: null };
        },
        upsert(items, { onConflict }) {
          for (const value of [items].flat()) {
            const row = structuredClone({ ...value, organization_id: org });
            const old = rows.find((r) => onConflict.split(",").every((k) => r[k] === row[k]));
            if (old) Object.assign(old, row);
            else rows.push({ ...row, id: "r" + rows.length });
          }
          return { error: null };
        },
      };
      return query;
    },
  };
  const client = loadSource(
    lib + "client.ts",
    {
      "./parse-id": parse,
      "./bounded-media": loadSource(
        lib + "bounded-media.ts",
        { "node:async_hooks": { AsyncLocalStorage } },
        { AbortSignal },
      ),
      "@/lib/integrations/credentials": {
        getCredential: async (provider, field, _env, tenant) => {
          assert.equal(provider, "iguide");
          assert.equal(tenant, org);
          return fixture.credentials ? "fake-" + field : null;
        },
      },
    },
    {
      AbortSignal,
      TextDecoder,
      fetch: async (url, init) => {
        assert.equal(url, base + "reso/autofill");
        assert.equal(init.redirect, "error");
        assert.equal(
          init.headers["X-Plntr-App-Token"],
          fixture.credentials ? "fake-app_token" : undefined,
        );
        assert.equal(
          init.headers["X-Plntr-App-Id"],
          fixture.credentials ? "fake-app_id" : undefined,
        );
        fixture.duringFetch?.();
        if (fixture.payload) return Response.json(fixture.payload);
        return fixture.media === null
          ? new Response("", { status: fixture.deniedStatus ?? 401 })
          : Response.json({ Media: fixture.media });
      },
    },
  );
  const sync = loadSource(lib + "sync.ts", {
    "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: "not-used" },
    "@/lib/supabase/server": { getServiceSupabase: () => db },
    "./parse-id": parse,
    "./photo-downloads": downloads,
    "./client": client,
    "./portal-client": {
      hasPortalCredentials: async () => fixture.credentials,
      getPublishedGallery: async (id, view, scope) => {
        assert.equal(id, portal);
        assert.equal(view, alias);
        assert.equal(scope.organizationId, org);
        fixture.galleryReads = (fixture.galleryReads ?? 0) + 1;
        fixture.duringGalleryRead?.();
        return fixture.gallery ?? [];
      },
      getPublishedAlias: async (id, scope) => {
        assert.equal(scope.organizationId, org);
        assert.equal(id, portal);
        return fixture.publishedAlias ?? null;
      },
      getAssetUrls: async (p, { organizationId }) => {
        assert.equal(organizationId, org);
        assert.equal(p, booking.iguide_portal_id ?? portal);
        if (fixture.status)
          return { ok: false, status: fixture.status, error: "signed-url-secret" };
        return { ok: true, data: { languages: { en: fixture.assets } } };
      },
    },
  });
  const release = (media = rich, kind = "standard") =>
    sync.syncIGuideFromReadyEvent(
      booking,
      {
        iguideId: booking.iguide_portal_id,
        iguideAlias: alias,
        workOrderId: "work",
        type: "ready",
        billingInfo: { iguideType: kind, billableAreaSqFeet: 2000 },
        urls: { publicUrl: base, mediaUrls: { en: media } },
        authtoken: "sample-token",
      },
      "booking_created",
      { organizationId: org },
    );
  return {
    booking,
    tables,
    notify: (event) => sync.syncIGuideFromWebhook(event, { organizationId: org }),
    fixture,
    release,
    rows: tables.deliverables,
    model: () => listingMedia(tables.deliverables, booking),
    links: () => buildDeliveryLinks(tables.deliverables, ""),
    resync: () => sync.syncIGuideForBooking({ ...booking }, { organizationId: org }),
  };
}

test("direct tour requires a unique complete unit match, then replays against the saved job", async () => {
  const event = {
    type: "ready", iguideId: portal, iguideAlias: alias, workOrderId: "WO1",
    property: { streetNumber: "44", streetName: "Sample Rd.", city: "Example", postalCode: "X1X1X1", unit: "3" },
    urls: { publicUrl: base, mediaUrls: { en: rich } },
  };
  const h = harness();
  Object.assign(h.booking, { iguide_id: null, iguide_portal_id: null, unit_number: "3",
    properties: { street_address: "44 Sample Road", city: "Example", postal_code: "X1X 1X1" } });
  const other = { ...h.booking, id: "other", unit_number: "30" };
  h.tables.bookings.push(other);
  for (const unit of [null, "03", "4"]) {
    assert.equal((await h.notify({ ...event, property: { ...event.property, unit } })).skipped, "unmatched");
  }
  h.booking.unit_number = null;
  h.booking.properties.street_address = "44 Sample Road 3";
  assert.equal((await h.notify(event)).skipped, "unmatched");
  h.booking.properties.street_address = "44 Sample Road";
  other.unit_number = h.booking.unit_number = "3";
  other.status = "delivered";
  assert.equal((await h.notify(event)).skipped, "unmatched");
  other.unit_number = "30";
  for (const status of ["requested", "delivered"]) {
    h.booking.status = status;
    assert.equal((await h.notify(event)).skipped, "unmatched");
  }
  h.booking.status = "editing";
  h.booking.properties.street_address = "44 Côte Road";
  assert.equal((await h.notify({ ...event, property: { ...event.property, streetName: "Càte Rd" } })).skipped, "unmatched");
  h.booking.properties.street_address = "44 Sample Road";
  h.fixture.truncated = true;
  assert.equal((await h.notify(event)).skipped, "unmatched");
  h.fixture.truncated = false;
  h.fixture.status = 404;
  assert.equal((await h.notify(event)).skipped, "not_owned");
  assert.equal(h.tables.iguide_webhook_events.length, 0);
  h.fixture.status = 0;
  for (let i = 0; i < 2; i++) {
    const result = await h.notify(event);
    assert.equal(result.ok, true);
    assert.equal(result.bookingId, h.booking.id);
    assert.equal(h.booking.iguide_portal_id, portal);
    assert.equal(other.iguide_portal_id, null);
    assert.equal(h.tables.iguide_webhook_events.length, 1);
    assert.equal(h.tables.iguide_jobs.length, 1);
    assert.equal(h.rows.length, 3);
  }
});

test("a sparse authenticated refresh and a repeated release retain both plan formats, ZIPs and a single gallery", async () => {
  const h = harness();
  h.fixture.assets = { pdfMetric: rich.pdfMetric };
  h.fixture.media = [
    { MediaCategory: "Photo", MediaURL: base + "images/one.jpg" },
    { MediaCategory: "Photo", MediaURL: base + "images/one.jpg" },
    {
      MediaCategory: "FloorPlan",
      MediaType: "image/jpeg",
      MediaURL: doc + "floor_metric_en_1.jpg",
    },
    { MediaCategory: "Photo", MediaURL: "https://outside.example/file.jpg" },
    { MediaCategory: "Video", MediaURL: base + "video.jpg" },
    { MediaCategory: "Photo", MediaURL: base + "images/two.jpg" },
  ];
  for (let i = 0; i < 2; i++) {
    assert.equal((await h.release()).ok, true);
    assert.equal(h.rows.length, 3);
    const m = h.model();
    assert.deepEqual(
      m.photos.map((x) => x.label),
      ["one.jpg", "two.jpg"],
    );
    assert.equal(m.previewOnly, false);
    assert.equal(m.tours.length, 2);
    assert.equal(m.pdfs.length, 2);
    assert.deepEqual(
      m.floors.feet.map((x) => x.label),
      ["Main floor", "Upper floor"],
    );
    assert.equal(m.floors.metres.length, 1);
    assert.equal(
      m.floors.feet[0].url,
      "/api/iguide/download?url=" + encodeURIComponent(doc + "floor_imperial_en_1.jpg"),
    );
    assert.equal(h.links().filter((x) => x.category === "photos").length, 2);
  }
  h.fixture.assets = { galleryFrontImage: rich.galleryFrontImage };
  h.fixture.media = null;
  assert.equal((await h.resync()).ok, true);
  assert.equal(h.model().photos.length, 2);
  assert.equal(h.model().floors.feet.length, 2);
  assert.equal(h.rows.find((x) => x.type === "virtual_tour").metadata.billable_area_sqft, 2000);
});

test("a cover and a tour embed do not count as two photographs and manual video links survive", async () => {
  const h = harness();
  h.fixture.media = null;
  h.rows.push({
    id: "v",
    ready_at: "now",
    source: "manual",
    type: "video",
    url: "https://vimeo.com/123",
    metadata: null,
  });
  await h.release(rich);
  assert.equal(h.model().previewOnly, true);
  assert.deepEqual(h.model().photos, [{ label: "Gallery preview", url: rich.galleryFrontImage }]);
  assert.equal(h.model().videos.length, 1);
  assert.equal(h.rows.length, 4);
});

test("ZIP-only photos, tour-only Radix and a partial floor plan never create unavailable downloads", async () => {
  const p = harness();
  await p.release({ galleryMlsZip: doc + "gallery-mls.zip" }, "photos");
  assert.deepEqual(
    p.rows.map((x) => x.type),
    ["photo_gallery"],
  );
  assert.deepEqual(
    p.links().map((x) => x.category),
    ["photos"],
  );
  assert.equal(p.model().photos.length, 0);
  const r = harness();
  await r.release({ embedImage: rich.embedImage }, "radix");
  assert.deepEqual(
    r.rows.map((x) => x.type),
    ["virtual_tour"],
  );
  assert.equal(
    r.links().some((x) => x.category === "floor_plans"),
    false,
  );
  const f = harness();
  await f.release({ pdfMetric: rich.pdfMetric });
  assert.deepEqual(
    f
      .links()
      .filter((x) => x.category === "floor_plans")
      .map((x) => x.url),
    [rich.pdfMetric],
  );
  assert.equal(f.model().photos.length, 0);
});

test("no stale release follows a replacement Portal ID, even with a reused public alias", async () => {
  const h = harness();
  await h.release();
  h.booking.iguide_portal_id = "igDIFFERENT";
  assert.equal(h.model().received, false);
  await h.release({ pdfMetric: rich.pdfMetric });
  assert.equal(h.model().pdfs.length, 1);
  assert.equal(h.model().floors.feet.length, 0);
  assert.equal(h.model().photos.length, 0);
  assert.equal(h.rows.length, 2);
  h.booking.iguide_id = null;
  h.booking.iguide_portal_id = null;
  assert.equal(h.model().received, false);
});

test("invalid URLs, cross-tour assets, drafts and a cancelled booking cannot populate the gallery", async () => {
  const h = harness();
  const input = {
    jpgMetric: [
      null,
      { url: "https://example.invalid/f.jpg" },
      { ...floor("metric"), url: "https://youriguide.com/another/doc/floor_metric_en_2.jpg" },
    ],
    galleryFrontImage: "https://bad@youriguide.com/" + alias + "/doc/front.image",
    galleryZip: "https://youriguide.com:9012/" + alias + "/doc/gallery.zip",
  };
  await h.release(input);
  assert.deepEqual(
    h.rows.map((x) => x.type),
    ["virtual_tour"],
  );
  h.rows[0].ready_at = null;
  assert.equal(h.model().received, false);
  h.booking.status = "cancelled";
  assert.equal((await h.release()).ok, false);
  assert.equal(h.rows.length, 1);
});

test("a verified webhook can populate gallery images even without an authenticated asset response", async () => {
  const h = harness();
  h.fixture.credentials = false;
  h.fixture.media = [{ MediaCategory: "Photo", MediaURL: base + "images/one.jpg" }];
  await h.release({});
  assert.equal(h.model().photos[0].label, "one.jpg");
});

test("an authenticated floor image refresh requests the exact unit and floor, with no URL token in the page", async () => {
  const requests = [];
  const target = doc + "floor_imperial_en_2.jpg";
  const user = { role: "admin", organizationId: org, userId: "owner" };
  const route = loadSource(
    "app/api/iguide/download/route.ts",
    {
      "next/server": { NextResponse: Response },
      "@/lib/integrations/iguide/bounded-media": { boundedMediaResponse: async (res) => res },
      "@/lib/auth/require-user": { requireUser: async () => user },
      "@/lib/integrations/iguide/portal-client": {
        getAssetUrls: async () => ({ ok: true, data: { languages: { en: rich } } }),
        getReadyEventObject: async () => ({ ok: false }),
      },
      "@/lib/integrations/iguide/parse-id": parse,
      "@/lib/integrations/iguide/photo-downloads": downloads,
      "@/lib/supabase/server": {
        getServerSupabase: () => ({
          from: () =>
            resultQuery({
              data: {
                id: "booking",
                owner_id: "owner",
                realtor_media_access: "view",
                status: "delivered",
                organization_id: org,
                iguide_id: alias,
                iguide_portal_id: portal,
              },
            }),
        }),
        getServiceSupabase: () => ({ from: () => resultQuery({ data: null }) }),
      },
    },
    {
      AbortSignal,
      Response,
      fetch: async (u, init) => {
        assert.equal(init.headers["Accept-Encoding"], "identity");
        assert.equal(init.redirect, "manual");
        requests.push(String(u));
        if (String(u).endsWith(".pdf"))
          return new Response("%PDF-fixture", { headers: { "content-type": "application/pdf" } });
        return new Response("sample", { headers: { "content-type": "image/jpeg" } });
      },
    },
  );
  const result = await route.GET({
    nextUrl: new URL("https://local.invalid/api/iguide/download?url=" + encodeURIComponent(target)),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(requests, [target + "?accessToken=fixture"]);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  for (const file of [rich.pdfImperial, rich.pdfMetric]) {
    const pdf = await route.GET({
      nextUrl: new URL("https://local.invalid/api/iguide/download?url=" + encodeURIComponent(file)),
    });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(await pdf.text(), "%PDF-fixture");
  }
  assert.deepEqual(requests, [target + "?accessToken=fixture", rich.pdfImperial, rich.pdfMetric]);
  user.role = "realtor";
  for (const file of [rich.galleryZip, rich.pdfImperial]) {
    const denied = await route.GET({
      nextUrl: new URL("https://local.invalid/api/iguide/download?url=" + encodeURIComponent(file)),
    });
    assert.equal(denied.status, 403);
  }
  assert.equal(
    requests.length,
    3,
    "view only cannot fetch a package or document using an old link",
  );
});

test("a Portal ID alone backfills its published link and refreshes original photos once", async () => {
  const h = harness();
  h.booking.iguide_id = null;
  h.fixture.assets = rich;
  const photo = (name) => ({ MediaCategory: "Photo", MediaURL: base + "f/" + name + ".jpg" });
  h.fixture.payload = {
    "@reso.context": "urn:reso:metadata:1.7:resource:property",
    value: [
      {
        Media: [
          photo("a_m"),
          photo("a"),
          photo("b"),
          photo("b_m"),
          photo("c_m"),
          { MediaCategory: "Photo", MediaURL: "https://youriguide.com/wrong/f/other.jpg" },
          { MediaCategory: "Photo", MediaURL: doc + "floor-page_metric_1.jpg" },
          { MediaCategory: "Photo", MediaURL: doc + "front.image" },
        ],
      },
    ],
  };
  for (let i = 0; i < 2; i++) {
    const saved = await h.resync();
    assert.equal(saved.ok, true);
    assert.equal(saved.alias, alias);
    assert.equal(h.booking.iguide_id, alias);
    assert.equal(h.rows.length, 3);
    assert.deepEqual(
      h.model().photos.map((x) => x.label),
      ["a.jpg", "b.jpg", "c_m.jpg"],
    );
  }
  h.fixture.payload = null;
  h.fixture.media = null;
  assert.match((await h.resync()).guidance, /viewer\.data/);
  assert.equal(h.model().photos.length, 3);
});

test("an unreadable asset response recovers via the exact Portal job and RESO, including both PDFs", async () => {
  const h = harness();
  h.booking.iguide_id = null;
  h.fixture.status = 502;
  h.fixture.publishedAlias = alias;
  h.fixture.payload = {
    value: [
      {
        Media: [
          { MediaCategory: "Floor Plan", MediaURL: rich.pdfMetric },
          { MediaCategory: "Floor Plan", MediaURL: rich.pdfImperial },
          { MediaCategory: "Photo", MediaURL: base + "f/photo.jpg" },
        ],
      },
    ],
  };
  const saved = await h.resync();
  assert.equal(saved.ok, true);
  assert.equal(h.booking.iguide_id, alias);
  assert.equal(h.model().pdfs.length, 2);
  assert.equal(h.model().photos.length, 1);
  assert.equal(h.model().tours.length, 2);
});

test("failed or ambiguous views, cancellations and changed links cannot save stale media", async () => {
  for (const status of [401, 403, 404, 429, 502]) {
    const h = harness();
    h.booking.iguide_id = null;
    h.fixture.status = status;
    const saved = await h.resync();
    assert.equal(saved.ok, false);
    assert.ok(saved.guidance);
    assert.doesNotMatch(JSON.stringify(saved), /signed-url-secret/);
    assert.equal(h.rows.length, 0);
  }
  for (const payload of [
    {},
    { value: [] },
    { value: [{ City: "One" }, { City: "Two" }] },
    { Media: [null] },
    {
      Media: [
        { MediaCategory: "Branded Virtual Tour", MediaURL: "https://youriguide.com/elsewhere/" },
      ],
    },
  ]) {
    const h = harness();
    h.booking.iguide_portal_id = null;
    h.fixture.payload = payload;
    assert.equal((await h.resync()).ok, false);
    assert.equal(h.rows.length, 0);
  }
  for (const status of [502, 0]) {
    for (const change of [
      { status: "cancelled" },
      { iguide_id: "another_home" },
      { iguide_portal_id: "igREPLACEMENT" },
    ]) {
      const h = harness();
      h.fixture.status = status;
      h.fixture.assets = rich;
      h.fixture.media = [{ MediaCategory: "Photo", MediaURL: base + "f/a.jpg" }];
      h.fixture.duringFetch = () => Object.assign(h.booking, change);
      assert.equal((await h.resync()).ok, false);
      assert.equal(h.rows.length, 0);
    }
  }
});

test("a denied viewer feed and unavailable Portal gallery keep the cover until RESO recovers", async () => {
  const h = harness();
  h.fixture.assets = rich;
  h.fixture.deniedStatus = 403;
  h.fixture.media = null;
  const partial = await h.resync();
  assert.equal(partial.ok, true);
  assert.match(partial.guidance, /denied access.*viewer\.data.*sync again/);
  assert.equal(h.model().previewOnly, true);
  assert.equal(h.model().photos.length, 1);
  assert.equal(h.model().tours.length, 2);
  assert.equal(h.links().filter((x) => x.category === "photos").length, 2);

  h.fixture.media = Array.from({ length: 78 }, (_, i) => ({
    MediaCategory: "Photo", MediaURL: base + "f/photo" + i + ".jpg",
  }));
  const recovered = await h.resync();
  assert.equal(recovered.guidance, undefined);
  assert.equal(h.model().previewOnly, false);
  assert.equal(h.model().photos.length, 78);
  assert.equal(h.rows.filter(r => r.type === "photo_gallery").length, 1);

  h.fixture.media = null;
  assert.match((await h.resync()).guidance, /viewer\.data/);
  assert.equal(h.model().photos.length, 78);
  h.fixture.payload = { StreetNumber: "123", Media: [] };
  assert.match((await h.resync()).guidance, /no individual photos/);
  assert.equal(h.model().photos.length, 78);
});

test("a denied photo feed recovers from the published Portal gallery on sync and release", async () => {
  const h = harness();
  h.fixture.assets = rich;
  h.fixture.deniedStatus = 403;
  h.fixture.media = null;
  await h.resync();
  assert.equal(h.model().previewOnly, true);
  const gallery = Array.from({ length: 75 }, (_, i) => base + "f/" + String(75 - i).padStart(12, "0") + ".jpg");
  h.fixture.gallery = gallery;
  for (const refresh of [h.resync, h.release, h.resync]) {
    const saved = await refresh();
    assert.equal(saved.ok, true);
    assert.equal(saved.guidance, undefined);
    assert.equal(h.model().previewOnly, false);
    assert.deepEqual(h.model().photos.map((p) => p.url), gallery);
    assert.equal(h.model().floors.feet.length, 2);
    assert.equal(h.model().floors.metres.length, 1);
    assert.equal(h.links().filter((x) => x.category === "photos").length, 2);
    assert.equal(h.rows.filter((r) => r.type === "photo_gallery").length, 1);
  }
  assert.equal(h.fixture.galleryReads, 4);
  h.fixture.gallery = [];
  assert.match((await h.resync()).guidance, /denied access/);
  assert.deepEqual(h.model().photos.map((p) => p.url), gallery);
});

test("Portal gallery recovery respects RESO selections and rechecks the booking after fetching", async () => {
  const h = harness();
  h.fixture.assets = rich;
  h.fixture.gallery = [base + "f/000000000001.jpg"];
  h.fixture.payload = { StreetNumber: "123", Media: [] };
  await h.resync();
  assert.equal(h.model().previewOnly, true);
  h.fixture.payload = { Media: [{ MediaCategory: "Photo", MediaURL: base + "f/selected.jpg" }] };
  await h.resync();
  assert.equal(h.fixture.galleryReads, undefined);
  assert.equal(h.model().photos[0].label, "selected.jpg");
  h.fixture.payload = null;
  h.fixture.media = null;
  h.fixture.deniedStatus = 403;
  h.fixture.duringGalleryRead = () => { h.booking.iguide_portal_id = "igREPLACED"; };
  assert.equal((await h.resync()).ok, false);
  assert.equal(h.fixture.galleryReads, 1);
  assert.equal(h.model().photos.length, 0);
  assert.equal(h.rows.find((r) => r.type === "photo_gallery").metadata.image_urls[0], base + "f/selected.jpg");
});
