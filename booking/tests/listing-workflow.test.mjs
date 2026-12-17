import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uid } from "node:crypto";
import { checklist, scheduleTime, tomorrowMorning, mailCopies } from "../lib/listing-workflow/checklist.ts";
import { favourites, disclosure } from "../lib/listing-workflow/artwork.ts";
import { roomGroups, signature } from "../lib/listing-workflow/angles.ts";
import { workflowFixture } from "./helpers/listing-workflow.mjs";

import { deliveryProof } from "./helpers/photo-finals-delivery.mjs";
test("approved email links follow current releases and withdrawal before send requires a new approval", async () => {
  const f = workflowFixture();
  const scope = {
    organizationId: f.booking.organization_id,
    bookingId: f.booking.id,
    propertyId: f.booking.property_id,
  };
  const report = await deliveryProof({
    db: f.runtime().db,
    scope,
    actorId: f.admin.userId,
    sql: () => {
      f.state.complete = false;
    },
    state: { gallery: (await f.read()).photos },
  });
  assert.equal(report.mockedEmailCount, 4);
});
const future = tomorrowMorning();
const stub = {
  photos: 7,
  external: false,
  linked: true,
  tours: 1,
  plans: 1,
  videos: 1,
  aerial: false,
  staged: false,
  requests: 0,
};
test("order coverage accounts for bundles, standalone services, unknown extras and Radix", () => {
  const names = (order, e = stub) => checklist(order, [], e).map((c) => c.label);
  assert.deepEqual(names(["residential_photography"]), ["Listing photos"]);
  assert.deepEqual(names(["floor_plan"]), ["Floor plans"]);
  assert.deepEqual(names(["blue_print"]), ["Listing photos", "Virtual tour", "Floor plans"]);
  assert.deepEqual(names(["iguide_measurements"], { ...stub, packageType: "radix" }), ["Virtual tour"]);
  const tasks = checklist(["ultimate", "twilight", "custom"], [], stub);
  assert.equal(tasks.find((c) => c.label === "Social reel").state, "missing");
  assert.equal(tasks.filter((c) => c.state === "confirm").length, 3);
  assert.equal(
    checklist(["stills"], [{ slug: "stills", name: "Stills", is_photo: true }], stub)[0].state,
    "ready",
  );
});
test("Toronto scheduling rejects invalid, expired, duplicate and missing local times", () => {
  assert.equal(scheduleTime("2027-01-12T08:00", 0), "2027-01-12T13:00:00.000Z");
  assert.equal(scheduleTime("2027-05-12T08:00", 0), "2027-05-12T12:00:00.000Z");
  for (const t of ["2027-03-14T02:15", "2027-11-07T01:30", "2027-02-29T12:00", "invalid"])
    assert.equal(scheduleTime(t, 0), null);
  assert.equal(scheduleTime("2025-02-02T02:30", Date.parse("2026-01-01")), null);
  assert.equal(tomorrowMorning(new Date("2026-12-31T04:55Z")), "2026-12-31T08:00");
  assert.deepEqual(mailCopies("A@sample.ca; a@sample.ca"), ["a@sample.ca"]);
  assert.throws(() => mailCopies("valid@sample.ca;invalid"));
});
test("verified order, current gallery, download access and identical approval required before email", async () => {
  const f = workflowFixture();
  assert.equal((await f.read()).review.eligible, true);
  f.booking.services = ["blue_print"];
  assert.equal((await f.approve()).ok, false);
  f.booking.services = ["photos"];
  f.booking.realtor_media_access = "view";
  assert.equal((await f.approve()).ok, false);
  f.booking.realtor_media_access = "download";
  const old = await f.read();
  f.booking.profiles.email = "updated@example.invalid";
  const stale = await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
    when: "",
    previousId: null,
    fingerprint: old.review.fingerprint,
  });
  assert.equal(stale.ok, false);
  assert.equal(f.sent.length, 0);
  const current = await f.read();
  const mail = await f.approve("", "copy@example.invalid");
  assert.equal(mail.ok, true, mail.error);
  assert.equal(f.sent[0].to, f.booking.profiles.email);
  assert.equal(f.sent[0].cc.length, 2);
  assert.ok(f.sent[0].idempotencyKey.includes(f.job().id));
  assert.match(f.sent[0].html, /example.invalid\/invoice/);
  for (const link of current.photos.downloads) assert.ok(f.sent[0].html.includes(link.url));
  assert.equal(
    (
      await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
        when: "",
        previousId: null,
        fingerprint: current.review.fingerprint,
      })
    ).ok,
    false,
  );
  assert.equal(f.sent.length, 1);
});
test("an iGUIDE cover, prior tour or hidden gallery cannot substitute for photos", async () => {
  const f = workflowFixture();
  f.runtime = () => null;
  f.booking.iguide_id = "sample_road";
  const row = {
    ...f.scopeKeys,
    id: uid(),
    type: "photo_gallery",
    source: "iguide",
    url: "https://youriguide.com/sample_road/",
    ready_at: "2026",
    metadata: {
      alias: "sample_road",
      photo_source: "preview",
      image_urls: ["https://youriguide.com/sample_road/front.image.jpg"],
    },
  };
  f.tables.deliverables.push(row);
  assert.equal((await f.read()).review.eligible, false);
  row.metadata.photo_source = "gallery";
  row.metadata.image_urls = ["https://youriguide.com/sample_road/one.jpg"];
  assert.equal((await f.read()).review.eligible, true);
  const [{ id }] = (await f.read()).assets.photos;
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys,
    gallery: "iguide",
    photo_order: [id],
    hidden: [id],
    revision: uid(),
  });
  assert.equal((await f.read()).review.eligible, false);
  f.tables.listing_gallery_layouts.length = 0;
  f.booking.iguide_id = "different_tour";
  assert.equal((await f.read()).review.eligible, false);
});
test("matched iGUIDE release counts the correct gallery, tour and floor plan and flags uncertain units", async () => {
  const f = workflowFixture();
  f.runtime = () => null;
  f.booking.services = ["blue_print"];
  f.booking.iguide_id = "sample_road";
  f.booking.iguide_portal_id = uid();
  const url = "https://youriguide.com/sample_road/";
  const metadata = {
    alias: "sample_road",
    portal_id: f.booking.iguide_portal_id,
    photo_source: "gallery",
    image_urls: [url + "one.jpg"],
    pdf_imperial: url + "doc/floor_imperial.pdf",
    unbranded_url: url + "unbranded",
  };
  for (const type of ["virtual_tour", "floor_plan", "photo_gallery"])
    f.tables.deliverables.push({
      ...f.scopeKeys,
      id: uid(),
      type,
      source: "iguide",
      url,
      ready_at: "2026",
      metadata,
    });
  const job = {
    ...f.scopeKeys,
    iguide_id: f.booking.iguide_portal_id,
    order_address: "44 Sample Road, Unit 3, Burlington, ON, CA",
    package_type: "standard",
  };
  f.tables.iguide_jobs.push(job);
  const { review, assets } = await f.read();
  assert.equal(review.eligible, true);
  assert.deepEqual(
    review.checks.map((c) => c.state),
    ["ready", "ready", "ready"],
  );
  assert.equal(assets.photos.length, 1);
  assert.equal(assets.tours.length, 2);
  assert.equal(assets.pdfs.length, 1);
  f.booking.unit_number = "4";
  const { review: r } = await f.read();
  assert.equal(r.checks.at(-1).state, "confirm");
  assert.equal(
    (
      await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
        when: "",
        previousId: null,
        fingerprint: r.fingerprint,
        confirmed: false,
      })
    ).ok,
    false,
  );
  assert.equal(f.sent.length, 0);
});
test("a changed layout, revoked access, changed recipients, withdrawn release or lost admin holds the approved job", async () => {
  for (const mutation of [
    (f) =>
      f.tables.listing_gallery_layouts.push({
        ...f.scopeKeys,
        gallery: f.release,
        photo_order: f.state.items.map((i) => i.id).reverse(),
        hidden: [],
        revision: uid(),
      }),
    (f) => (f.booking.realtor_media_access = "view"),
    (f) => (f.booking.profiles.delivery_cc_emails = ["new@example.invalid"]),
    (f) => (f.state.complete = false),
    (f) => (f.tables.organization_members.length = 0),
    (f) => (f.booking.status = "cancelled"),
    (f) => (f.booking.suppress_realtor_notifications = true),
    (f) => (f.booking.unit_number = "5"),
    (f) => f.copies.push({ sourceId: f.state.items[0].id, mode: "stage" }),
  ]) {
    const f = workflowFixture();
    assert.ok((await f.approve(future)).ok);
    assert.equal(f.sent.length, 0);
    mutation(f);
    f.job().due_at = "2020";
    await f.tick();
    assert.equal(f.job().state, "paused");
    assert.equal(f.sent.length, 0);
  }
});
test("worker runs once, preserves extras and rechecks between billing and send", async () => {
  const f = workflowFixture();
  f.booking.quickbooks_invoice_url = null;
  await f.approve(future, "one@sample.ca");
  await f.tick();
  assert.equal(f.job().state, "scheduled");
  let invoices = 0;
  const invoice = async () => {
    invoices++;
    return { ok: true, invoiceUrl: "https://example.invalid/paid" };
  };
  f.job().due_at = "2020";
  await Promise.all([f.tick(invoice), f.tick(invoice)]);
  assert.equal(invoices, 1);
  assert.equal(f.sent.length, 1);
  assert.equal(f.job().state, "sent");
  assert.ok(f.sent[0].cc.includes("one@sample.ca"));
  assert.match(f.sent[0].html, /example.invalid\/paid/);
  const other = workflowFixture();
  other.booking.quickbooks_invoice_url = null;
  await other.approve(future);
  other.job().due_at = "2020";
  await other.tick(async () => {
    other.booking.realtor_media_access = "view";
    return { ok: true };
  });
  assert.equal(other.sent.length, 0);
  assert.equal(other.job().state, "paused");
});
test("cancel, reconcile uncertain email outcomes, never retry blindly", async () => {
  const f = workflowFixture();
  await f.approve(future);
  assert.equal((await f.api.manageScheduledDelivery(f.booking.id, f.job().id, "cancel")).ok, true);
  await f.tick();
  assert.equal(f.sent.length, 0);
  f.send = () => ({ ok: false });
  assert.equal((await f.approve()).ok, false);
  assert.equal(f.job().state, "check");
  assert.equal((await f.approve()).ok, false);
  assert.ok((await f.api.manageScheduledDelivery(f.booking.id, f.job().id, "unsent")).ok);
});
test("scheduling is opt-in, and a stale assistant confirmation cannot dispatch or bill", async () => {
  const f = workflowFixture();
  const { review: r } = await f.read();
  f.env.LISTING_DELIVERY_AUTOMATION = "false";
  assert.equal((await f.approve(future)).ok, false);
  assert.equal(f.job(), undefined);
  f.booking.quickbooks_invoice_url = null;
  f.booking.profiles.delivery_cc_emails = ["new@example.invalid"];
  const result = await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
    fingerprint: r.fingerprint,
    previousId: null,
    when: "",
    confirmed: false,
  });
  assert.equal(result.ok, false);
  assert.equal(f.sent.length, 0);
  assert.equal(f.billingCalls.length, 0);
});
test("active membership, style preferences and trusted activity labels are enforced", async () => {
  const f = workflowFixture();
  const gallery = "?gallery=" + f.release;
  const send = (body) => f.route("", body);
  assert.equal((await send({ action: "event", event: "sent" })).status, 400);
  assert.equal((await send({ action: "event", event: "open" })).status, 200);
  assert.equal(f.tables.listing_activity[0].message, "Opened the gallery");
  assert.equal((await send({ action: "style", value: "Unknown" })).status, 400);
  assert.equal((await send({ action: "style", value: "Japandi" })).status, 200);
  assert.equal((await (await f.route(gallery)).json()).style, "Japandi");
  assert.equal((await send({ action: "colour", value: "#146250" })).status, 200);
  assert.equal((await (await f.route("?view=kit")).json()).colour, "#146250");
  f.booking.realtor_media_access = "view";
  assert.equal((await send({ action: "event", event: "full" })).status, 400);
  f.auth.profile = { ...f.auth.profile, userId: f.admin.userId, role: "admin" };
  f.tables.organization_members.length = 0;
  assert.equal((await f.route(gallery)).status, 404);
});
test("studio readiness alert deduplicates, never sends automatic mail", async () => {
  const f = workflowFixture();
  await f.tick();
  await f.tick();
  assert.equal(f.alerts.length, 1);
  assert.equal(f.alerts[0].p, f.admin.userId);
  assert.equal(f.sent.length, 0);
});
test("iGUIDE staging requests require permission, visible originals and a valid preset", async () => {
  const f = workflowFixture();
  f.runtime = () => null;
  f.booking.iguide_id = "sample_road";
  const url = "https://youriguide.com/sample_road/";
  f.tables.deliverables.push({
    ...f.scopeKeys, id: uid(), type: "photo_gallery", source: "iguide", url, ready_at: "2026",
    metadata: { alias: "sample_road", photo_source: "gallery", image_urls: [url + "one.jpg"] },
  });
  const [{ id }] = (await f.read()).assets.photos;
  const request = { action: "stage", photo: id, value: "Bedroom · Coastal", revision: null };
  const send = (changes = {}) => f.route("?gallery=iguide", { ...request, ...changes });
  f.booking.allow_staging_requests = false;
  assert.equal((await send()).status, 400);
  f.booking.allow_staging_requests = true;
  assert.equal((await send({ value: "Bad preset" })).status, 400);
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys, gallery: "iguide", photo_order: [id], hidden: [id], revision: uid(),
  });
  assert.equal((await send()).status, 409);
  f.tables.listing_gallery_layouts.pop();
  const { row } = await (await send()).json();
  assert.equal(row.note, "Virtual staging · Bedroom · Coastal");
  assert.equal(row.status, "open");
  assert.equal((await send({ revision: row.revision })).status, 409);
  assert.equal(f.billingCalls.length, 0);
  assert.equal(f.sent.length, 0);
});
test("photo feedback is owner-scoped, revision checked, stable across moves and filtered from the kit when hidden", async () => {
  const f = workflowFixture(),
    [a, b, c] = f.state.items.map((p) => p.id);
  const gallery = "?gallery=" + f.release;
  const note = { action: "note", photo: a, value: "Remove bins", revision: null };
  assert.equal((await f.route(gallery, note, "https://cross.example.invalid")).status, 403);
  const actor = f.auth.profile;
  f.auth.profile = { ...actor, userId: uid() };
  assert.equal((await f.route(gallery, note)).status, 404);
  f.auth.profile = actor;
  assert.equal((await f.route(gallery, { ...note, photo: uid() })).status, 409);
  const reply = await f.route(gallery, note);
  assert.equal(reply.status, 200);
  const { row } = await reply.json();
  assert.equal(row.photo_id, a);
  assert.equal((await f.read()).review.eligible, false);
  const layout = { ...f.scopeKeys, gallery: f.release, photo_order: [b, c, a], hidden: [b], revision: uid() };
  f.tables.listing_gallery_layouts.push(layout);
  assert.equal((await f.route(gallery, { ...note, photo: b })).status, 409);
  const heart = { action: "favourite", photo: a, value: true, revision: row.revision };
  const updated = await (await f.route(gallery, heart)).json();
  assert.equal((await f.route(gallery, heart)).status, 409);
  const kit = await (await f.route("?view=kit")).json();
  assert.deepEqual(
    kit.photos.map((p) => p.id),
    [c, a],
  );
  assert.deepEqual(
    favourites(kit).map((p) => p.id),
    [a],
  );
  layout.hidden.push(a);
  assert.deepEqual(
    (await (await f.route("?view=kit")).json()).photos.map((p) => p.id),
    [c],
  );
  f.booking.realtor_media_access = "view";
  assert.equal((await f.route("?view=kit")).status, 404);
  const resolve = { action: "resolve", value: "completed", photo: a, revision: updated.row.revision };
  assert.notEqual((await f.route(gallery, resolve)).status, 200);
  f.auth.profile = { ...actor, userId: f.admin.userId, role: "admin" };
  assert.equal((await f.route(gallery, resolve)).status, 200);
  assert.equal((await f.route(gallery, note)).status, 400);
  assert.equal(f.sent.length, 0);
});
test("room suggestions are bounded and preserve the chosen lead, edit labels survive export", () => {
  const features = (n) => signature(new Uint8ClampedArray(32 * 32 * 4).fill(n), 32, 32);
  const scenes = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    features: features(i === 6 ? 200 : 42),
  }));
  assert.deepEqual(roomGroups(scenes, "5"), [["5", "0", "1", "2", "3"]]);
  assert.equal(disclosure("x:stage"), "Virtually staged");
  assert.equal(disclosure("x:declutter"), "AI edited");
});

test("one visible photo cannot authorize delivery without an explicit final selection confirmation", async () => {
  const f = workflowFixture();
  f.state.items = f.state.items.slice(0, 1);
  f.booking.quickbooks_invoice_url = null;
  const { review } = await f.read();
  assert.equal(review.contents.photos, 1);
  assert.equal(review.photoApproval, true);
  for (const when of ["", future]) {
    for (const photosConfirmed of [false, undefined, "yes"]) {
      const result = await f.approve(when, "", { photosConfirmed });
      assert.equal(result.ok, false);
      assert.match(result.error, /all photos/i);
    }
  }
  assert.equal(f.job(), undefined);
  assert.equal(f.billingCalls.length, 0);
  assert.equal(f.sent.length, 0);
  const altered = {
    ...f.scopeKeys,
    gallery: f.release,
    photo_order: f.state.items.map((p) => p.id),
    hidden: [],
    revision: uid(),
  };
  f.tables.listing_gallery_layouts.push(altered);
  assert.equal(
    (
      await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
        fingerprint: review.fingerprint,
        when: "",
        previousId: null,
        photosConfirmed: true,
      })
    ).ok,
    false,
  );
  assert.ok((await f.approve(future)).ok);
  assert.equal(f.job().photos_confirmed, true);
});
test("summary uses the visible subset, includes staged copies once and counts both tour brands as one", async () => {
  const f = workflowFixture();
  const [a, b, c] = f.state.items.map((p) => p.id);
  f.copies.push({ sourceId: a, mode: "stage" });
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys,
    gallery: f.release,
    photo_order: [a + ":stage", a, b, c],
    hidden: [a],
    revision: uid(),
  });
  f.booking.iguide_id = "sample_road";
  const url = "https://youriguide.com/sample_road/";
  const metadata = {
    alias: "sample_road",
    unbranded_url: "https://unbranded.youriguide.com/sample_road/",
    pdf_imperial: url + "doc/floor_imperial.pdf",
    pdf_metric: url + "doc/floor_metric.pdf",
  };
  for (const type of ["virtual_tour", "floor_plan"])
    f.tables.deliverables.push({
      ...f.scopeKeys,
      id: uid(),
      source: "iguide",
      ready_at: "2026",
      type,
      url,
      metadata,
    });
  const { review, assets } = await f.read();
  assert.equal(assets.tours.length, 2);
  assert.deepEqual(review.contents, {
    photos: 3,
    staged: 1,
    hidden: 1,
    planPdfs: 2,
    floors: 0,
    tours: 1,
    videos: 0,
    external: false,
    website: false,
  });
});
test("a test goes only to the signed-in identity with no copies, invoice, receipt, release or schedule changes", async () => {
  const f = workflowFixture();
  f.booking.profiles.delivery_cc_emails = ["agent-cc@example.invalid"];
  const { review } = await f.read();
  const proof = () => f.api.sendTestDeliveryEmail(f.booking.id, review.fingerprint);
  assert.ok((await proof()).ok);
  assert.equal(f.sent.length, 1);
  const message = f.sent[0];
  assert.equal(message.to, f.admin.verifiedIdentity.email);
  assert.equal(message.cc, undefined);
  assert.equal(message.bcc, undefined);
  assert.match(message.subject, /^\[TEST\]/);
  assert.match(message.html, /arranged=1/);
  assert.match(message.html, /\/admin\/bookings\/.*\/preview/);
  assert.ok(!message.html.includes(f.booking.quickbooks_invoice_url));
  assert.equal((await proof()).ok, false);
  assert.equal(f.receipts, 0);
  assert.equal(f.job(), undefined);
  assert.equal(f.billingCalls.length, 0);
  f.admin.verifiedIdentity.id = uid();
  assert.equal((await proof()).ok, false);
  assert.equal(f.sent.length, 1);
  const g = workflowFixture();
  g.booking.quickbooks_invoice_url = null;
  await g.approve(future, "extra@example.invalid", { releaseDownloads: true });
  const snapshot = await g.read();
  const before = structuredClone(g.job());
  assert.ok((await g.api.sendTestDeliveryEmail(g.booking.id, snapshot.review.fingerprint)).ok);
  assert.deepEqual(g.job(), before);
  assert.equal(g.booking.realtor_media_access, "view");
  assert.ok(!g.sent[0].html.includes("?download="));
  assert.equal(g.sent[0].cc, undefined);
  assert.deepEqual(g.billingCalls, []);
});
test("unavailable email configuration blocks billing, opening downloads and sending", async () => {
  for (const mode of ["now", "hold"])
    for (const invalid of [
      (f) => (f.mailKey = ""),
      (f) => (f.env.EMAIL_FROM = ""),
      (f) => (f.env.EMAIL_FROM = "not an email"),
      (f) => (f.env.EMAIL_FROM = "Hello\r\nBCC: other@test.invalid"),
    ]) {
      const f = workflowFixture();
      f.booking.quickbooks_invoice_url = null;
      invalid(f);
      if (mode === "now") assert.equal((await f.approve()).ok, false);
      else {
        assert.ok((await f.approve(future, "", { releaseDownloads: true })).ok);
        f.job().due_at = "2020";
        await f.tick(async () => {
          f.billingCalls.push(true);
          return { ok: true };
        });
        assert.equal(f.booking.realtor_media_access, "view");
      }
      assert.equal(f.job().state, "paused");
      assert.match(f.job().detail, /Email is not configured/);
      assert.deepEqual(f.billingCalls, []);
      assert.equal(f.sent.length, 0);
    }
});
test("held email opens downloads at the due check and accepts only the expected booking changes from invoicing", async () => {
  for (const access of ["view", "download"]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    f.booking.realtor_media_access = access;
    assert.equal((await f.approve("", "", { releaseDownloads: true })).ok, false);
    assert.ok((await f.approve(future, "", { releaseDownloads: true })).ok);
    assert.equal(f.booking.realtor_media_access, "view");
    assert.equal((await f.route("?view=kit")).status, 404);
    await f.tick();
    assert.equal(f.sent.length, 0);
    assert.equal(f.job().state, "scheduled");
    f.job().due_at = "2020";
    let invoices = 0;
    const bill = async () => {
      invoices++;
      f.booking.lifecycle_version++;
      f.booking.quickbooks_invoice_url = "https://example.invalid/new-invoice";
      return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
    };
    await Promise.all([f.tick(bill), f.tick(bill)]);
    assert.equal(invoices, 1);
    assert.equal(f.job().state, "sent", f.job().detail);
    assert.equal(f.booking.realtor_media_access, "download");
    assert.equal(f.sent.length, 1);
    assert.ok(f.sent[0].html.includes(f.booking.quickbooks_invoice_url));
    assert.equal((await f.route("?view=kit")).status, 200);
  }
});
test("cancellation, stale files, lost permissions, altered booking or concurrent changes keep held downloads closed", async () => {
  for (const mutation of [
    "cancel",
    "address",
    "withdraw",
    "membership",
    "billing",
    "release",
    "extra_write",
  ]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    await f.approve(future, "", { releaseDownloads: true });
    if (mutation === "cancel") await f.api.manageScheduledDelivery(f.booking.id, f.job().id, "cancel");
    if (mutation === "address") f.booking.unit_number = "9";
    if (mutation === "withdraw") f.state.complete = false;
    if (mutation === "membership") f.tables.organization_members.length = 0;
    if (mutation === "release") f.preventRelease = true;
    f.job().due_at = "2020";
    await f.tick(async () => {
      if (mutation === "billing") f.booking.profiles.email = "someone@example.invalid";
      if (mutation === "extra_write") f.booking.lifecycle_version++;
      f.booking.lifecycle_version++;
      f.booking.quickbooks_invoice_url = "https://example.invalid/changed";
      return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
    });
    assert.equal(f.sent.length, 0, mutation);
    assert.equal(f.job().state, mutation === "cancel" ? "cancelled" : "paused", mutation);
    assert.equal(f.booking.realtor_media_access, "view", mutation);
  }
});
test("a post-release change pauses the email and leaves an explicit access warning", async () => {
  const f = workflowFixture();
  await f.approve(future, "", { releaseDownloads: true });
  f.onRelease = () => {
    f.booking.unit_number = "12";
  };
  f.job().due_at = "2020";
  await f.tick();
  assert.equal(f.sent.length, 0);
  assert.equal(f.job().state, "paused");
  assert.match(f.job().detail, /Downloads opened/);
});
