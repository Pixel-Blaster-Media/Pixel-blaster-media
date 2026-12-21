// Exercise the application action, email template and PostgreSQL gallery reader with a fake transport.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { workflowFixture } from "./listing-workflow.mjs";

export async function deliveryProof({ db, storage, env, scope, actorId, sql, state }) {
  const f = workflowFixture(scope, actorId);
  const { sent, booking, tables } = f;
  f.env.NEXT_PUBLIC_APP_URL = "https://pixel.example.invalid";
  booking.services = ["video_tour"];
  booking.iguide_id = "synthetic";
  const video = {
    ...f.scopeKeys,
    id: randomUUID(),
    type: "video",
    source: "manual",
    url: "https://example.invalid/video",
    metadata: null,
    ready_at: "2026-01-01",
  };
  const iguide = {
    ...f.scopeKeys,
    id: randomUUID(),
    type: "photo_gallery",
    source: "iguide",
    url: "https://youriguide.com/synthetic",
    metadata: {
      mls_photo_zip_url:
        "https://youriguide.com/synthetic/doc/gallery-low-res.zip?authtoken=fixture%2Fmls&download=1",
    },
    ready_at: "2026-01-01",
  };
  tables.deliverables.push(video);
  let withdraw = false,
    reads = 0;
  const runtime = () => {
    reads++;
    if (withdraw && reads === 4)
      sql(
        `update gallery_releases set state='withdrawn',withdrawn_at=now() where id='${state.gallery.releaseId}'`,
      );
    return { db, storage, env };
  };
  f.runtime = runtime;
  const result = await f.approve();
  assert.equal(result.ok, true, result.error);
  assert.equal(sent.length, 1);
  assert.equal(reads, 4);
  for (const link of state.gallery.downloads)
    assert.ok(
      sent[0].html.includes("https://pixel.example.invalid" + link.url),
      "actual rendered email includes exact fresh package URL",
    );
  assert.ok(sent[0].html.includes(video.url));
  assert.ok(sent[0].html.includes("/portal/invoices/" + booking.id));
  assert.doesNotMatch(sent[0].html, /app\.qbo\.intuit\.com|txnId=|realmId=/);
  f.runtime = () => null;
  assert.equal((await f.approve()).ok, true);
  assert.ok(!sent[1].html.includes("/api/photo-finals/"), "disabled factory preserves video-only delivery");
  f.runtime = runtime;
  tables.deliverables.push(iguide);
  assert.equal((await f.approve()).ok, true);
  assert.ok(
    !sent[2].html.includes("authtoken=") && !sent[2].html.includes("gallery-low-res.zip"),
    "a signed provider ZIP cannot bypass future visibility changes",
  );
  assert.ok(sent[2].html.includes("/portal/" + scope.propertyId + "?booking=" + scope.bookingId));
  for (const link of state.gallery.downloads)
    assert.ok(sent[2].html.includes(link.url), "both current photo sizes use the arranged download route");
  reads = 0;
  withdraw = true;
  assert.equal((await f.approve()).ok, false);
  assert.equal(f.job().state, "paused");
  assert.equal(sent.length, 3);
  assert.equal((await f.approve()).ok, true);
  assert.ok(
    !sent[3].html.includes("/api/photo-finals/"),
    "withdrawn release stays out of the freshly approved email",
  );
  assert.ok(sent[3].html.includes(video.url));
  return {
    actualActionAndTemplate: true,
    actualCurrentStatePG: true,
    mockedEmailCount: sent.length,
    noRealEmails: true,
    freshAfterBillingWithdrawal: true,
    videoOnlyAndInvoicePreserved: true,
  };
}
