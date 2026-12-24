import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uid } from "node:crypto";
import { DEFAULT_ORGANIZATION_ID } from "../lib/organizations/default.ts";
import { checklist, scheduleTime, tomorrowMorning, mailCopies } from "../lib/listing-workflow/checklist.ts";
import { favourites, disclosure } from "../lib/listing-workflow/artwork.ts";
import { roomGroups, signature } from "../lib/listing-workflow/angles.ts";
import { workflowFixture, bundledShoot } from "./helpers/listing-workflow.mjs";
import { loadSource } from "./helpers/source-module.mjs";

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
function lightroomReview(studio) {
  const f = workflowFixture({ organizationId: DEFAULT_ORGANIZATION_ID, propertyId: uid(), bookingId: uid() });
  f.runtime = () => null;
  const state = { studio, items: [], listingPicks: [] };
  f.tables.booking_lightroom_jobs = [{ ...f.scopeKeys, actor_id: f.admin.userId, state }];
  return { f, state };
}
test("an approved Lightroom edit opens in delivery review even without an iGUIDE", async () => {
  const { f, state } = lightroomReview("uploads");
  const asset = uid().replaceAll("-", "");
  const version = uid();
  state.items.push({ id: asset });
  assert.equal((await f.read()).review.eligible, false);
  state.listingPicks.push({ asset, version, replace: false });
  const { review, assets } = await f.read();
  assert.equal(review.eligible, true);
  assert.equal(review.contents.photos, 1);
  assert.equal(review.galleries[0].label, "Listing photos");
  const [cover] = review.galleries[0].items;
  assert.equal(cover.url, assets.photos[0].url);
  assert.match(cover.url, new RegExp("^/api/listing-proof/" + f.booking.id + "[?]edit=[a-f0-9]{64}$"));
  assert.equal(cover.edit, "Lightroom");
  assert.ok(!JSON.stringify(review).includes(version));
  assert.ok(!JSON.stringify(review).includes(asset));
  f.booking.realtor_media_access = "view";
  assert.equal((await f.read()).review.eligible, false);
  assert.equal(f.sent.length, 0);
  f.booking.realtor_media_access = "download";
  assert.equal((await f.approve("", "office@example.invalid")).ok, true);
  assert.equal(f.sent.length, 1);
  assert.ok(!f.sent[0].html.includes("?edit="));
});
test("replacing the cover keeps its position, protects signed URLs and invalidates old approvals", async () => {
  const { f, state } = lightroomReview("iguide");
  f.booking.iguide_id = "sample_road";
  const url = "https://youriguide.com/sample_road/";
  f.tables.deliverables.push({
    ...f.scopeKeys, id: uid(), type: "photo_gallery", source: "iguide", url, ready_at: "2026",
    metadata: { alias: "sample_road", photo_source: "gallery",
      image_urls: [url + "one.jpg?token=test-only", url + "two.jpg"] },
  });
  const [first, second] = (await f.read()).assets.photos;
  const asset = uid().replaceAll("-", "");
  state.items.push({ id: asset, source: second.id });
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys, gallery: "iguide", revision: uid(), photo_order: [second.id, first.id], hidden: [],
  });
  const before = (await f.read()).review;
  state.listingPicks.push({ asset, version: uid(), replace: true });
  const { review, assets } = await f.read();
  assert.deepEqual(review.galleries[0].items, [
    { url: assets.photos[1].url, edit: "Lightroom" },
    { url: "/api/listing-proof/" + f.booking.id + "?photo=0", edit: "" },
  ]);
  assert.ok(!JSON.stringify(review).includes("test-only"));
  assert.notEqual(review.fingerprint, before.fingerprint);
  state.listingPicks[0].version = uid();
  const updated = (await f.read()).review;
  assert.notEqual(updated.galleries[0].items[0].url, review.galleries[0].items[0].url);
  assert.equal((await f.approve("", "", { fingerprint: review.fingerprint })).ok, false);
  assert.equal(f.sent.length, 0);
  state.listingPicks = [];
  assert.deepEqual((await f.read()).review.galleries, before.galleries);
});
test("review thumbnails use the visible portal order and labels, and exclude hidden originals", async () => {
  const f = workflowFixture();
  const [first, hidden, cover] = f.state.items;
  f.copies.push({ sourceId: first.id, mode: "stage" });
  f.tables.listing_gallery_layouts.push({
    ...f.scopeKeys, gallery: f.state.release.id, revision: uid(),
    photo_order: [cover.id, first.id, hidden.id, first.id + ":stage"], hidden: [hidden.id],
  });
  const { review } = await f.read();
  assert.equal(review.galleries.length, 1);
  const { items } = review.galleries[0];
  assert.equal(items.length, 3);
  assert.ok(items[0].url.endsWith("?image=" + cover.id));
  assert.ok(items[1].url.endsWith("?image=" + first.id));
  assert.equal(items[2].edit, "Staged");
  assert.ok(!JSON.stringify(review).includes(hidden.id));
});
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
  assert.deepEqual(
    tasks.filter((c) => c.state === "confirm").map((c) => c.label),
    ["Twilight exterior", "custom"],
  );
  assert.equal(
    checklist(["stills"], [{ slug: "stills", name: "Stills", is_photo: true }], stub)[0].state,
    "ready",
  );
});
test("included aerials need no separate upload, independent drone work still needs evidence", () => {
  for (const slug of ["social_media_special", "social_media_plus", "ultimate"]) {
    const catalog = [{ slug, is_aerial: true, is_iguide: true, is_photo: true, is_video: true }];
    const media = { ...stub, videos: slug === "ultimate" ? 2 : 1 };
    const rows = checklist([slug], catalog, media);
    assert.equal(rows.length, slug === "ultimate" ? 5 : 4);
    assert.ok(rows.every((c) => c.state === "ready" && !/Waiting|Add |Confirm/.test(c.hint)));
    assert.equal(checklist([slug, "aerial_add_on"], catalog, media).at(-1).state, "confirm");
  }
  assert.equal(checklist(["drone"], [], { ...stub, photos: 0, videos: 0 })[0].state, "missing");
  assert.equal(checklist(["drone"], [], { ...stub, aerial: true })[0].state, "ready");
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
function partialShoot() {
  const f = bundledShoot();
  f.booking.services = ["social_media_plus"];
  f.tables.catalog_items[0].slug = "social_media_plus";
  const video = f.tables.deliverables.find((row) => row.type === "video");
  video.ready_at = null;
  video.url = "https://example.invalid/video-tour";
  video.metadata.delivery_label = "Video tour";
  const photos = f.tables.deliverables.find((row) => row.type === "photo_gallery").metadata.image_urls;
  for (let i = 75; i < 79; i++) photos.push("https://youriguide.com/sample_road/photo" + i + ".jpg");
  return { f, video };
}

test("send 79 photos and iGUIDE today, then send a reviewed update with the finished video", async () => {
  const { f, video } = partialShoot();
  const { review: first } = await f.read();
  assert.equal(first.eligible, true);
  assert.equal(first.partial, true);
  assert.equal(first.contents.photos, 79);
  assert.equal(first.contents.tours, 1);
  assert.equal(first.contents.planPdfs, 2);
  assert.equal(first.contents.floors, 3);
  assert.deepEqual(first.checks.filter((c) => c.canWait).map((c) => c.label), ["Video tour"]);
  assert.equal(first.headline, "Ready for partial delivery");
  await f.tick();
  assert.equal(f.alerts.length, 0, "the order is still incomplete");
  for (const flags of [
    {},
    { partial: "yes" },
    { partial: true, confirmed: false },
    { partial: true, photosConfirmed: false },
  ]) {
    assert.equal((await f.approve("", "", flags)).ok, false);
  }
  assert.equal(f.job(), undefined);
  assert.equal(f.sent.length + f.billingCalls.length, 0);
  const sent = await f.approve("", "", { partial: true });
  assert.ok(sent.ok, sent.error);
  assert.equal(f.booking.status, "editing");
  assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].html, /Open photo gallery/);
  assert.match(f.sent[0].html, /Virtual tour/);
  assert.match(f.sent[0].html, /floor_imperial/);
  assert.match(f.sent[0].html, /Still to come.*Video tour/);
  assert.doesNotMatch(f.sent[0].html, /video-tour|>Video<|your listing media is ready/i);
  const { review: previous, job } = await f.read();
  assert.equal(previous.previous, sent.sentAt);
  video.ready_at = "2026-12-22";
  await f.tick();
  assert.equal(f.sent.length, 1, "adding the video does not notify the realtor");
  const stale = await f.api.sendDeliveryReadyEmail(f.booking.id, "", {
    when: "",
    fingerprint: previous.fingerprint,
    previousId: job.id,
    partial: true,
    confirmed: true,
    photosConfirmed: true,
  });
  assert.equal(stale.ok, false);
  const { review: completed } = await f.read();
  assert.equal(completed.partial, false);
  assert.equal(completed.contents.videos, 1);
  const update = await f.approve();
  assert.ok(update.ok, update.error);
  assert.ok(update.resent);
  assert.equal(f.sent.length, 2);
  assert.notEqual(f.sent[0].idempotencyKey, f.sent[1].idempotencyKey);
  assert.match(f.sent[1].subject, /update/i);
  assert.match(f.sent[1].html, /Open photo gallery/);
  assert.ok(f.sent[1].html.includes(video.url));
  assert.doesNotMatch(f.sent[1].html, /Still to come/);
});

test("a ready reel can go first without telling the realtor that the same reel is pending", async () => {
  const f = bundledShoot();
  f.booking.services = ["ultimate"];
  const { review } = await f.read();
  assert.deepEqual(review.checks.filter((c) => c.canWait).map((c) => c.label), ["Video tour"]);
  assert.ok((await f.approve("", "", { partial: true })).ok);
  assert.match(f.sent[0].html, /Still to come.*Video tour/);
  assert.match(f.sent[0].html, /href="https:\/\/example\.invalid\/reel"[^>]*>Social reel/);
});

test("only an intentional partial delivery can leave an ordered item for later", async () => {
  for (const [order, later] of [
    [["photos", "walkthrough_video"], ["Video tour"]],
    [["photos", "social_media_reel"], ["Social reel"]],
    [["photos", "on_camera"], ["Video tour", "On camera"]],
    [["photos", "custom_film"], ["Video tour"]],
    [["blue_print"], ["Virtual tour", "Floor plans"]],
  ]) {
    const f = workflowFixture();
    f.booking.services = order;
    f.tables.catalog_items.push({
      organization_id: f.booking.organization_id,
      slug: "custom_film",
      is_video: true,
    });
    const { review } = await f.read();
    assert.equal(review.eligible, true);
    assert.deepEqual(review.checks.filter((c) => c.canWait).map((c) => c.label), later);
    assert.equal((await f.approve()).ok, false);
    assert.ok((await f.approve("", "", { partial: true })).ok);
    assert.equal(f.sent.length, 1);
    assert.match(f.sent[0].html, /photo-finals/);
    assert.doesNotMatch(f.sent[0].html, />Video<|>Virtual tour<|>Floor plans and PDFs</);
    assert.equal(f.billingCalls.length, 0);
  }
});

test("a tour can go first without offering a hidden gallery or a preview as a photo download", async () => {
  for (const preview of [true, false]) {
    const { f } = partialShoot();
    const row = f.tables.deliverables.find((d) => d.type === "photo_gallery");
    if (preview) {
      row.metadata.photo_source = "preview";
      row.metadata.image_urls = [row.url + "doc/front.image"];
    } else {
      const ids = (await f.read()).assets.photos.map((p) => p.id);
      f.tables.listing_gallery_layouts.push({
        ...f.scopeKeys, gallery: "iguide", photo_order: ids, hidden: ids, revision: uid(),
      });
    }
    const { review } = await f.read();
    assert.equal(review.photoApproval, false);
    assert.ok((await f.approve("", "", { partial: true, photosConfirmed: false })).ok);
    assert.match(f.sent[0].html, /Still to come.*Listing photos.*Video tour/);
    assert.match(f.sent[0].html, /Branded tour/);
    assert.doesNotMatch(f.sent[0].html, /Open photo gallery|>Photos<|iguide-photos/);
  }
});

test("empty, hidden or unapproved photos, open requests and invalid access still stop delivery", async () => {
  for (const change of [
    (f) => { f.runtime = () => null; },
    (f) => { f.state.complete = false; },
    (f) => {
      const ids = f.state.items.map((p) => p.id);
      f.tables.listing_gallery_layouts.push({
        ...f.scopeKeys, gallery: f.release, photo_order: ids, hidden: ids, revision: uid(),
      });
    },
    (f) => f.tables.listing_staging_requests.push({
      ...f.scopeKeys, status: "pending", release_id: f.release,
    }),
    (f) => f.tables.listing_photo_feedback.push({
      ...f.scopeKeys, status: "open", gallery: f.release, photo_id: f.state.items[0].id,
    }),
    (f) => { f.booking.suppress_realtor_notifications = true; },
    (f) => { f.booking.profiles.email = "bad"; },
    (f) => { f.booking.properties.street_address = ""; },
    (f) => { f.booking.realtor_media_access = "view"; },
  ]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    f.booking.add_ons = ["video_tour"];
    change(f);
    assert.equal((await f.read()).review.eligible, false);
    assert.equal((await f.approve("", "", { partial: true })).ok, false);
    assert.equal(f.sent.length + f.billingCalls.length, 0);
    assert.equal(f.job(), undefined);
  }
});

test("a scheduled partial release checks the exact set again and reuses its invoice for the update", async () => {
  for (const change of [true, false]) {
    const { f, video } = partialShoot();
    assert.ok((await f.approve(future, "", { partial: true, releaseDownloads: true })).ok);
    f.job().due_at = "2020";
    if (change) video.ready_at = "2026-12-22";
    let invoices = 0;
    const invoice = async () => {
      invoices++;
      f.booking.lifecycle_version += 3;
      f.booking.quickbooks_invoice_status = "open";
      f.booking.quickbooks_invoice_id = "42";
      f.booking.quickbooks_invoice_url = "https://app.qbo.intuit.com/app/invoice?txnId=42&realmId=12";
      return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
    };
    await f.tick(invoice);
    if (change) {
      assert.equal(f.job().state, "paused");
      assert.equal(f.booking.realtor_media_access, "view");
      assert.equal(f.sent.length + invoices, 0);
      continue;
    }
    assert.equal(f.job().state, "sent", f.job().detail);
    assert.equal(f.booking.realtor_media_access, "download");
    assert.equal(f.sent.length, 1);
    video.ready_at = "2026-12-22";
    assert.ok((await f.approve()).ok);
    assert.equal(f.sent.length, 2);
    assert.equal(invoices, 1);
    assert.equal(f.billingCalls.length, 0);
    for (const message of f.sent) assert.ok(message.html.includes("/portal/invoices/" + f.booking.id));
  }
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
  assert.ok(f.sent[0].html.includes("/portal/invoices/" + f.booking.id));
  assert.doesNotMatch(f.sent[0].html, /app\.qbo\.intuit\.com|txnId=|realmId=/);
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
test("saving a billing request with no QuickBooks connection does not block the approved media", async () => {
  for (const retry of [false, true]) {
    const f = bundledShoot();
    if (retry) {
      f.onRequestInvoice();
      f.tables.listing_delivery_jobs.push({ ...f.scopeKeys, id: uid(), state: "paused", booking_version: 7 });
    }
    const { review: r } = await f.read();
    assert.equal(r.contents.photos, 75);
    assert.equal(r.contents.tours, 1);
    assert.equal(r.contents.planPdfs, 2);
    assert.equal(r.contents.floors, 3);
    assert.equal(r.contents.videos, 1);
    assert.equal(r.checks.filter((c) => c.state === "ready").length, 4);
    assert.deepEqual(
      r.checks.filter((c) => c.state === "confirm").map((c) => c.label),
      ["iGUIDE address and unit"],
    );
    assert.equal((await f.approve("", "", { confirmed: false })).ok, false);
    assert.equal(f.billingCalls.length, 0);
    const result = await f.approve();
    assert.equal(result.ok, true, result.error);
    assert.match(result.billingWarning, /invoice/i);
    assert.equal(f.booking.lifecycle_version, 8);
    assert.equal(f.job().state, "sent");
    assert.equal(f.sent.length, 1);
    assert.equal(f.receipts, 1);
    assert.doesNotMatch(f.sent[0].html, /billing_pending|QuickBooks|billing needs/i);
  }
});
async function withDeliveryPanel(f, run) {
  const React = await import("react");
  const { create, act } = await import("react-test-renderer");
  const Approval = loadSource("app/admin/bookings/[id]/DeliveryApproval.tsx", {
    react: React,
    "react/jsx-runtime": await import("react/jsx-runtime"),
    "lucide-react": await import("lucide-react"),
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "./actions": f.api,
  }).default;
  const panel = async () => {
    const { review, job } = await f.read();
    return React.createElement(Approval, { bookingId: f.booking.id, review, job, scheduleEnabled: false });
  };
  const active = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let view;
  try {
    await act(async () => {
      view = create(await panel());
    });
    const checkbox = () => view.root.findByProps({ type: "checkbox" });
    const primary = () =>
      view.root.findAllByType("button").find((b) => b.props.className.includes("studio-primary"));
    const inspect = () => JSON.stringify(view.toJSON());
    await run({ act, view, panel, checkbox, primary, inspect });
  } finally {
    await act(async () => view?.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = active;
  }
}

test("delivery review shows each video title without exposing Dropbox links", async () => {
  const f = bundledShoot();
  const first = f.tables.deliverables.find(row => row.type === "video");
  first.url = "https://www.dropbox.com/scl/fi/a/first.mp4?rlkey=one";
  first.metadata = { video_source: "dropbox", delivery_kind: "download", delivery_label: "Carousel" };
  f.tables.deliverables.push({
    ...first,
    id: uid(),
    url: "https://www.dropbox.com/scl/fi/b/second.mp4?rlkey=two",
    metadata: { ...first.metadata, delivery_label: "Walkthrough" },
  });
  await withDeliveryPanel(f, async ({ inspect }) => {
    assert.match(inspect(), /2 videos · Carousel · Walkthrough/);
    assert.doesNotMatch(inspect(), /dropbox\.com|rlkey/);
    assert.equal(f.sent.length, 0);
  });
});

test("one studio sign-off covers the visible photos and unit, resets on changes, and preserves the email outcome", async () => {
  const f = bundledShoot();
  await withDeliveryPanel(f, async ({ act, view, panel, checkbox, primary, inspect }) => {
    assert.match(inspect(), /75 visible/);
    assert.match(inspect(), /iGUIDE address and unit/);
    assert.doesNotMatch(inspect(), /Aerial coverage|lucide-clock|Waiting for iGUIDE/);
    assert.equal(view.root.findAllByProps({ type: "checkbox" }).length, 1);
    assert.equal(primary().props.disabled, true);
    await act(async () => checkbox().props.onChange({ target: { checked: true } }));
    assert.equal(primary().props.disabled, false);
    f.booking.unit_number = "11";
    await act(async () => view.update(await panel()));
    assert.equal(checkbox().props.checked, false);
    assert.equal(primary().props.disabled, true);
    await act(async () => checkbox().props.onChange({ target: { checked: true } }));
    await act(async () => primary().props.onClick());
    assert.equal(f.sent.length, 1);
    assert.equal(f.job().photos_confirmed, true);
    await act(async () => view.update(await panel()));
    assert.match(inspect(), /Delivery email sent/);
    assert.match(inspect(), /No invoice was included/);
    assert.equal(primary().props.disabled, true);
    f.job().state = "check";
    await act(async () => view.update(await panel()));
    assert.equal(primary(), undefined);
    assert.match(inspect(), /Verified unsent/);
  });
});

test("the studio can send available media, then review and send an update from the same screen", async () => {
  const { f, video } = partialShoot();
  await withDeliveryPanel(f, async ({ act, view, panel, checkbox, primary, inspect }) => {
    const send = async (label) => {
      assert.ok(primary().children.includes(label));
      assert.equal(checkbox().props.checked, false);
      assert.equal(primary().props.disabled, true);
      await act(async () => checkbox().props.onChange({ target: { checked: true } }));
      assert.equal(primary().props.disabled, false);
      await act(async () => primary().props.onClick());
    };
    assert.match(inspect(), /Ready now/);
    assert.match(inspect(), /Still to come/);
    assert.doesNotMatch(inspect(), /Before you can send|preview\?tab=videos/);
    assert.ok(view.root.findByProps({ href: "/admin/bookings/" + f.booking.id + "?tab=videos" }));
    await send("Send available media");
    assert.equal(f.sent.length, 1);
    video.ready_at = "2026-12-22";
    await act(async () => view.update(await panel()));
    assert.match(inspect(), /preview\?tab=videos/);
    assert.doesNotMatch(inspect(), /Still to come/);
    await send("Send update");
    assert.equal(f.sent.length, 2);
    assert.ok(f.sent[1].html.includes(video.url));
  });
});
test("a pending invoice never excuses another booking write, changed media, access or recipients", async () => {
  for (const change of [
    (f) => f.booking.lifecycle_version++,
    (f) => (f.booking.profiles.email = "new@example.invalid"),
    (f) => (f.booking.unit_number = "26"),
    (f) => (f.booking.realtor_media_access = "view"),
    (f) => (f.state.complete = false),
    (f) => (f.booking.quickbooks_invoice_url = "https://example.invalid/other"),
    (f) => (f.booking.quickbooks_invoice_status = "creating"),
  ]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    f.onRequestInvoice = () => {
      f.booking.quickbooks_invoice_status = "billing_pending";
      f.booking.lifecycle_version++;
      change(f);
      return false;
    };
    assert.equal((await f.approve()).ok, false);
    assert.equal(f.job().state, "paused");
    assert.equal(f.sent.length, 0);
    assert.equal(f.receipts, 0);
  }
});
test("the scheduled invoice action rejects browser calls even for a signed-in administrator", async () => {
  const f = workflowFixture();
  const create = () => f.api.createDeliveryInvoice(f.booking.id);
  assert.equal((await create()).ok, false);
  await f.api.runWithVerifiedAdminActionContext({ ...f.admin, organizationId: uid() }, create);
  assert.deepEqual(f.billingCalls, []);
  await f.api.runWithVerifiedAdminActionContext(f.admin, create);
  assert.deepEqual(f.billingCalls, [[f.admin.organizationId, f.booking.id]]);
  await create();
  assert.equal(f.billingCalls.length, 1);
  assert.equal(f.sent.length, 0);
});

test("scheduled delivery accepts the exact QuickBooks request, claim and receipt writes", async () => {
  for (const pending of [true, false]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    if (pending) f.booking.quickbooks_invoice_status = "billing_pending";
    assert.ok((await f.approve(future, "", { releaseDownloads: true })).ok);
    f.job().due_at = "2020";
    await f.tick(async () => {
      f.booking.lifecycle_version += pending ? 2 : 3;
      f.booking.quickbooks_invoice_status = pending ? "open" : "paid";
      f.booking.quickbooks_invoice_id = "42";
      f.booking.quickbooks_invoice_url = "https://app.qbo.intuit.com/app/invoice?txnId=42&realmId=12";
      return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
    });
    assert.equal(f.job().state, "sent", f.job().detail);
    assert.equal(f.booking.realtor_media_access, "download");
    assert.equal(f.sent.length, 1);
    assert.ok(f.sent[0].html.includes("/portal/invoices/" + f.booking.id));
    assert.doesNotMatch(f.sent[0].html, /app\.qbo\.intuit\.com|txnId=|realmId=/);
  }
});
test("a recorded billing exception cannot release changed media or send a payment link", async () => {
  for (const pending of [false,true]) {
    for (const fault of [null, "unverified", "other edit", "different status", "changed recipient"]) {
      const f = workflowFixture();
      f.booking.quickbooks_invoice_url = null;
      if (pending) f.booking.quickbooks_invoice_status = "billing_pending";
      assert.ok((await f.approve(future, "", { releaseDownloads: true })).ok);
      f.job().due_at = "2020";
      await f.tick(async () => {
        f.booking.lifecycle_version += pending ? 2 : 3;
        if (fault === "other edit") f.booking.lifecycle_version++;
        if (fault === "changed recipient") f.booking.profiles.email = "different@example.test";
        f.booking.quickbooks_invoice_status = fault === "different status" ? "creating" : "reconciliation_required";
        return { ok:false, reconciliationRecorded:fault !== "unverified" };
      });
      assert.equal(f.job().state, fault ? "paused" : "sent", fault ?? f.job().detail);
      assert.equal(f.booking.realtor_media_access, fault ? "view" : "download");
      assert.equal(f.sent.length, fault ? 0 : 1);
      if (!fault) {
        assert.match(f.job().detail, /billing needs attention/i);
        assert.doesNotMatch(f.sent[0].html, /QuickBooks|invoice|txnId|billing/i);
      }
    }
  }
});
test("an unrecorded receipt or a changed invoice never opens a scheduled gallery", async () => {
  for (const change of ["not_saved", "wrong_id", "extra_write", "different_url", "in_progress"]) {
    const f = workflowFixture();
    f.booking.quickbooks_invoice_url = null;
    assert.ok((await f.approve(future, "", { releaseDownloads: true })).ok);
    f.job().due_at = "2020";
    await f.tick(async () => {
      const invoiceUrl = "https://app.qbo.intuit.com/app/invoice?txnId=42&realmId=12";
      if (change !== "not_saved") {
        f.booking.lifecycle_version += change === "extra_write" ? 4 : 3;
        f.booking.quickbooks_invoice_status = change === "in_progress" ? "creating" : "open";
        f.booking.quickbooks_invoice_id = change === "wrong_id" ? "43" : "42";
        f.booking.quickbooks_invoice_url =
          change === "different_url" ? "https://example.invalid/other" : invoiceUrl;
      }
      return { ok: true, invoiceUrl };
    });
    assert.equal(f.job().state, "paused", change);
    assert.equal(f.booking.realtor_media_access, "view");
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
    f.booking.lifecycle_version++;
    f.booking.quickbooks_invoice_url = "https://example.invalid/paid";
    return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
  };
  f.job().due_at = "2020";
  await Promise.all([f.tick(invoice), f.tick(invoice)]);
  assert.equal(invoices, 1);
  assert.equal(f.sent.length, 1);
  assert.equal(f.job().state, "sent");
  assert.ok(f.sent[0].cc.includes("one@sample.ca"));
  assert.doesNotMatch(f.sent[0].html, /example.invalid\/paid|portal\/invoices\//);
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
    ...f.scopeKeys,
    id: uid(),
    type: "photo_gallery",
    source: "iguide",
    url,
    ready_at: "2026",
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
    ...f.scopeKeys,
    gallery: "iguide",
    photo_order: [id],
    hidden: [id],
    revision: uid(),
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
      f.booking.lifecycle_version += 3;
      f.booking.quickbooks_invoice_id = "77";
      f.booking.quickbooks_invoice_status = "open";
      f.booking.quickbooks_invoice_url = "https://app.qbo.intuit.com/app/invoice?txnId=77&realmId=12";
      return { ok: true, invoiceUrl: f.booking.quickbooks_invoice_url };
    };
    await Promise.all([f.tick(bill), f.tick(bill)]);
    assert.equal(invoices, 1);
    assert.equal(f.job().state, "sent", f.job().detail);
    assert.equal(f.booking.realtor_media_access, "download");
    assert.equal(f.sent.length, 1);
    assert.ok(f.sent[0].html.includes("/portal/invoices/" + f.booking.id));
    assert.ok(!f.sent[0].html.includes(f.booking.quickbooks_invoice_url));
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
