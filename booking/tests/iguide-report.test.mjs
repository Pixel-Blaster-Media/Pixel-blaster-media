import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { bundledShoot } from "./helpers/listing-workflow.mjs";

const doc = "https://youriguide.com/sample_road/doc/";
const media = {
  pdfImperial: doc + "floorplan_imperial_en.pdf",
  pdfMetric: doc + "floorplan_metric_en.pdf",
  bpoPdfImperial: doc + "branded_property_overview_imperial_en.pdf",
  bpoPdfMetric: doc + "branded_property_overview_metric_en.pdf",
  bpoJpgZipImperial: doc + "branded_property_overview_imperial_en.zip",
  bpoJpgZipMetric: doc + "branded_property_overview_metric_en.zip",
  offlineZip: doc + "offline_en.zip?authtoken=never-mail",
  sphereZip: doc + "spheres.zip?authtoken=never-mail",
  galleryZip: doc + "gallery.zip?authtoken=never-mail",
  galleryLowResZip: doc + "gallery-low-res.zip?authtoken=never-mail",
  dxfZip: doc + "dxf.zip?authtoken=never-mail",
};
const summary = {
  status: "ready",
  summary: {
    measurementStandard: "rms",
    buildings: [{
      name: "Main Building", intAreaAboveGrade: 92903040, extAreaAboveGrade: 102193344,
      intAreaTotal: 139354560, finishedAreaBelowGrade: 27870912,
      floors: [
        { name: "Main floor", interiorArea: 92903040, wallThickness: 229,
          rooms: [{ name: "Kitchen & dining", dims: [3048, 4572], area: 13006426 }] },
        { name: "Basement", isBelowGrade: true, finishedArea: 27870912, interiorArea: 46451520 },
      ],
    }],
  },
};

function reportFixture(assets = media) {
  const f = bundledShoot();
  f.timing = "at_booking";
  f.booking.iguide_portal_id = "igTestReport123";
  const plan = f.tables.deliverables.find(d => d.type === "floor_plan");
  for (const row of f.tables.deliverables.filter(d => d.source === "iguide")) {
    row.metadata = { ...row.metadata, portal_id: f.booking.iguide_portal_id };
  }
  const floors = unit => ["Main floor", "Upper & loft", "Basement"].map((floorName, i) =>
    ({ floorName, url: doc + "floor_" + unit + "_en_" + i + ".jpg" }));
  Object.assign(plan.metadata, {
    pdf_imperial: media.pdfImperial + "?authtoken=stale",
    pdf_metric: media.pdfMetric,
    jpg_imperial: floors("imperial"),
    jpg_metric: floors("metric"),
  });
  const gallery = f.tables.deliverables.find(d => d.type === "photo_gallery");
  const images = ["1234567890ab.jpg", "1234567890cd.jpg"].map(name => ({ name }));
  gallery.metadata.image_urls = images.map(({ name }) => gallery.url + "f/" + name);
  const published = { id: f.booking.iguide_portal_id, alias: f.booking.iguide_id };
  const view = { id: "vSample1", isDefault: true, expiresAt: "2099-12-31", iguide: published, images };
  const calls = [];
  f.fetch = async (url, options = {}) => {
    calls.push(String(url));
    const path = new URL(url).pathname;
    if (path.endsWith("/iguides/" + published.id)) return Response.json({ ...published, images, views: [view] });
    if (path.endsWith("/views/" + view.id)) return Response.json(view);
    if (path.endsWith("/data/status")) return Response.json({ status: "ready" });
    if (path.includes("/f/") && options.method === "HEAD")
      return new Response(null, { headers: { "content-type": "image/jpeg" } });
    if (String(url) === "https://manage.youriguide.com/api/v1/iguides/igTestReport123/asset-urls") {
      assert.equal(options.redirect, "error");
      return Response.json({ languages: { en: assets } });
    }
    if (String(url) === "https://youriguide.com/sample_road/data/summary") return Response.json(summary);
    return new Response(null, { status: 404 });
  };
  const download = (name, viewer = f.auth.profile) => {
    const line = f.sent[0].text.split("\n").find(line => line.endsWith("-" + name));
    assert.ok(line, "Missing link to " + name);
    return f.api.downloadReport(viewer, f.booking.id, new URL(line).pathname.split("/").pop(), new AbortController().signal);
  };
  return { f, plan, calls, download, view, images };
}

test("the current delivery includes the complete supplied report and preserves the reviewed gallery", async () => {
  const { f, calls } = reportFixture();
  const result = await f.approve();
  assert.ok(result.ok, result.error);
  const { html, text } = f.sent[0];
  for (const name of ["floor_metric_en_2.jpg", "floor_imperial_en_2.jpg", "floorplan_imperial_en.pdf", "floorplan_metric_en.pdf",
    "branded_property_overview_imperial_en.pdf", "branded_property_overview_metric_en.pdf",
    "branded_property_overview_imperial_en.zip", "branded_property_overview_metric_en.zip",
    "offline_en.zip", "spheres.zip"]) {
    assert.equal(html.split(name).length, 2, name);
    assert.ok(text.includes(name), name);
  }
  for (const expected of ["Open photo gallery", "Branded tour", "Unbranded tour", "Custom floor plan",
    "Photo spheres", "Feature sheet creator", "Embed", "virtual showing", "Upper &amp; loft", "Kitchen &amp; dining",
    "1,500.00 sq ft", "300.00 sq ft", "1,000.00 sq ft", "10′ 0″ × 15′ 0″"]) {
    assert.ok(html.includes(expected), expected);
  }
  assert.equal(calls.filter(url => url.includes("/asset-urls")).length, 1);
  assert.doesNotMatch(html + text, /never-mail|authtoken|stale|dxf\.zip|doc\/gallery|accessToken/i);
  assert.ok(html.includes("/portal/delivery/" + f.booking.id + "/"));
  assert.ok(text.includes("Kitchen & dining"));
});


test("a partial delivery and later update both include the plans and room data when available", async () => {
  const { f } = reportFixture();
  f.booking.services = ["social_media_plus"];
  f.tables.catalog_items[0].slug = "social_media_plus";
  const video = f.tables.deliverables.find(d => d.type === "video");
  video.metadata.delivery_label = "Video tour";
  video.ready_at = null;
  const partial = await f.approve("", "", { partial: true });
  assert.ok(partial.ok, partial.error);
  assert.match(f.sent[0].text, /Still to come.*video/i);
  video.ready_at = "2026-10-10";
  assert.ok((await f.approve()).ok);
  assert.match(f.sent[1].text, /example.invalid\/reel/);
  assert.doesNotMatch(f.sent[1].text, /Still to come/);
  for (const message of f.sent) {
    assert.match(message.text, /branded_property_overview_metric_en.zip/);
    assert.match(message.text, /10.00 ft × 15.00 ft/);
    assert.match(message.html, /floor_imperial_en_1.jpg/);
  }
  assert.equal(f.billingCalls.length, 0);
});

test("the email uses only available formats for the exact release and keeps independent plans", async () => {
  const { f, plan } = reportFixture({
    bpoPdfMetric: "https://youriguide.com/wrong_house/doc/branded_property_overview_metric_en.pdf",
    bpoPdfImperial: "https://youriguide.com:453/sample_road/doc/branded_property_overview_imperial_en.pdf",
    bpoJpgZipImperial: "https://youriguide.com.evil.invalid/sample_road/doc/branded_property_overview_imperial_en.zip",
    bpoJpgZipMetric: doc + "gallery.zip?authtoken=secret",
    jpgImperial: [{ url: doc + "floor_imperial_en_1.jpg", floorName: "Main <level>" }],
    offlineZip: doc + "gallery.zip", sphereZip: doc + "spheres.zip#secret",
  });
  Object.assign(plan.metadata, { pdf_metric: null, jpg_metric: [], jpg_imperial: [] });
  f.tables.deliverables.push({ ...plan, id: randomUUID(), type: "floor_plan", source: "manual",
    metadata: { delivery_label: "Survey" }, url: "https://studio.invalid/site-plan.pdf" });
  f.tables.deliverables.find(d => d.type === "virtual_tour").metadata.branded_url =
    "https://youriguide.com/sample_road/?authtoken=private";
  assert.ok((await f.approve()).ok);
  const { html, text } = f.sent[0];
  assert.match(html, /Main &lt;level&gt; JPG/);
  assert.match(html, /floorplan_imperial_en.pdf/);
  assert.match(html, /https:\/\/studio.invalid\/site-plan.pdf/);
  assert.doesNotMatch(html + text, /wrong_house|evil\.invalid|secret|authtoken|floorplan_metric|branded_property|spheres\.zip|gallery\.zip/);
});

test("withheld plans, missing views and provider outages do not create imaginary products or stop sending", async () => {
  const { f, plan } = reportFixture();
  plan.ready_at = null;
  assert.ok((await f.approve("", "", { partial: true })).ok);
  assert.doesNotMatch(f.sent[0].html, /floorplan_imperial|floor_metric|branded_property|Floor plans and PDFs/);
  const fallback = reportFixture().f;
  fallback.fetch = async () => { throw Error("Offline"); };
  assert.ok((await fallback.approve()).ok);
  assert.match(fallback.sent[0].text, /floorplan_imperial_en.pdf/);
  assert.match(fallback.sent[0].text, /floor_metric_en_2.jpg/);
  assert.doesNotMatch(fallback.sent[0].text, /authtoken|offline_en\.zip|spheres\.zip|branded_property|10\.00 ft/);
});

test("links refresh private URLs on demand, keep credentials off the wire and preserve public document generation", async () => {
  const assets = { ...media };
  const { f, calls, download } = reportFixture(assets);
  assert.ok((await f.approve()).ok);
  const publicCopy = await download("branded_property_overview_metric_en.zip");
  assert.equal(publicCopy.status, 307);
  assert.equal(publicCopy.headers.get("location"), media.bpoJpgZipMetric);
  assert.equal(publicCopy.headers.get("referrer-policy"), "no-referrer");
  const zip = Buffer.from([80, 75, 3, 4, 10, 11]);
  assets.sphereZip = doc + "spheres.zip?authtoken=fresh";
  assets.pdfMetric = media.pdfMetric + "?authtoken=now";
  const request = f.fetch;
  f.fetch = async (url, init) => {
    if (String(url) === assets.sphereZip || String(url) === assets.pdfMetric) {
      assert.equal(init.redirect, "manual");
      assert.equal(init.credentials, "omit");
      calls.push(String(url));
      const pdf = String(url) === assets.pdfMetric;
      return new Response(pdf ? "%PDF-1.7\n%%EOF" : zip, { headers: {
        "Content-Type": pdf ? "application/pdf" : "application/zip",
        "Set-Cookie": "session=secret", Location: "https://example.invalid/?token=private",
      } });
    }
    return request(url, init);
  };
  const archive = await download("spheres.zip");
  assert.equal(archive.status, 200);
  assert.deepEqual(Buffer.from(await archive.arrayBuffer()), zip);
  assert.equal(archive.headers.get("content-disposition"), 'attachment; filename="spheres.zip"');
  assert.match(archive.headers.get("cache-control"), /private, no-store/);
  assert.doesNotMatch(JSON.stringify([...archive.headers]), /secret|private\?|authtoken|session|location/i);
  assert.ok(calls.includes(assets.sphereZip));
  const report = await download("floorplan_metric_en.pdf");
  assert.equal(report.status, 200);
  assert.match(await report.text(), /^%PDF/);
  assert.equal(report.headers.has("location"), false);
  f.fetch = async (url, init) => String(url) === assets.sphereZip
    ? new Response("not a ZIP", { headers: { "content-type": "application/zip" } }) : request(url, init);
  assert.equal((await download("spheres.zip")).status, 503);
  f.fetch = async (url, init) => {
    if (String(url) !== assets.sphereZip) return request(url, init);
    f.booking.realtor_media_access = "view";
    return new Response(zip, { headers: { "content-type": "application/zip" } });
  };
  assert.equal((await download("spheres.zip")).status, 404);
});

test("old mail cannot grant cross-owner, other studio, revoked or relinked access, even during lookup", async () => {
  const { f, calls, download } = reportFixture();
  assert.ok((await f.approve()).ok);
  calls.length = 0;
  const file = "floor_metric_en_2.jpg";
  for (const change of [{ userId: randomUUID() }, { organizationId: randomUUID() }]) {
    assert.equal((await download(file, { ...f.auth.profile, ...change })).status, 404);
  }
  for (const change of [{ realtor_media_access: "view" }, { status: "cancelled" },
    { iguide_portal_id: "igChanged" }, { iguide_id: "somewhere_else" }, { property_id: randomUUID() }]) {
    const original = { ...f.booking };
    Object.assign(f.booking, change);
    assert.equal((await download(file)).status, 404);
    Object.assign(f.booking, original);
  }
  assert.equal(calls.length, 0);
  const normal = await download(file);
  assert.equal(normal.status, 307);
  assert.equal(normal.headers.get("location"), doc + file);
  const request = f.fetch;
  f.fetch = async (...args) => {
    f.booking.realtor_media_access = "view";
    return request(...args);
  };
  assert.equal((await download(file)).status, 404);
});

test("an offline tour must match the released gallery and stays withheld after hiding a photo", async () => {
  const { f, download, images, view } = reportFixture();
  assert.ok((await f.approve()).ok);
  const request = f.fetch;
  f.fetch = async (url, init) => {
    if (String(url) === media.offlineZip)
      return new Response(Buffer.from([80, 75, 3, 4]), { headers: { "content-type": "application/zip" } });
    return request(url, init);
  };
  const archive = await download("offline_en.zip");
  assert.equal(archive.status, 200);
  await archive.arrayBuffer();
  view.images = images.slice(0, 1);
  assert.equal((await download("offline_en.zip")).status, 404);
  view.images = images;
  const ids = (await f.read()).assets.photos.map(p => p.id);
  f.tables.deliverables.find(d => d.type === "virtual_tour").thumbnail_url = doc + "front.image";
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys, gallery: "iguide", revision: randomUUID(), photo_order: ids, hidden: ids.slice(0, 1),
  });
  assert.equal((await download("offline_en.zip")).status, 404);
  const { review } = await f.read();
  assert.ok((await f.api.sendTestDeliveryEmail(f.booking.id, review.fingerprint)).ok);
  assert.doesNotMatch(f.sent[1].html, /offline_en.zip|gallery\.zip|front\.image/);
  assert.match(f.sent[1].html, /photos-full.zip/);
});


test("older alias-only plans accept only verified formats or an exact public preparation page", async () => {
  const { f, download } = reportFixture();
  f.booking.iguide_portal_id = null;
  for (const row of f.tables.deliverables.filter(d => d.source === "iguide")) row.metadata.portal_id = null;
  const checked = [];
  f.fetch = async (url, init) => {
    if (!String(url).includes("branded_property_overview")) return new Response(null, { status: 404 });
    checked.push(String(url));
    assert.equal(init.method, "HEAD");
    assert.equal(init.redirect, "manual");
    if (url === media.bpoPdfImperial) return new Response(null, { headers: { "content-type": "application/pdf" } });
    const wait = new URL("https://youriguide.com/wait/");
    wait.searchParams.set("filename", new URL(url).pathname.split("/").pop());
    wait.searchParams.set("docUrl", url === media.bpoPdfMetric ? media.bpoPdfImperial : url);
    if (url === media.bpoJpgZipMetric) wait.hostname = "elsewhere.invalid";
    return new Response(null, { status: 307, headers: { location: wait.href } });
  };
  assert.ok((await f.approve()).ok);
  assert.equal(checked.length, 4);
  assert.match(f.sent[0].text, /branded_property_overview_imperial_en.zip/);
  assert.doesNotMatch(f.sent[0].text, /branded_property_overview_metric|elsewhere|\/wait\//);
  const response = await download("branded_property_overview_imperial_en.zip");
  assert.equal(response.headers.get("location"), media.bpoJpgZipImperial);
});
