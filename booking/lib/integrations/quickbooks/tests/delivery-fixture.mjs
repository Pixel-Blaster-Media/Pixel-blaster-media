import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { workflowFixture } from "../../../../tests/helpers/listing-workflow.mjs";

// Real approval, action, current media, email template and receipt code.
// The test transport has no credentials and billing cannot leave the process.
export async function run(
  sent,
  billing = false,
  notificationError = null,
  routing = null,
  access = "download",
) {
  const f = workflowFixture();
  f.admin.email = f.tables.profiles[1].email = "admin@example.test";
  f.booking.services = ["video_tour"];
  f.booking.quickbooks_invoice_url = routing ? "https://staff.example.test/only" : null;
  f.booking.realtor_media_access = access;
  f.timing = billing ? "on_delivery" : "on_booking";
  f.notificationError = notificationError;
  f.tables.deliverables.push({
    ...f.scopeKeys,
    id: randomUUID(),
    type: "video",
    url: "https://example.test/video",
    ready_at: "2026",
    source: "manual",
    metadata: null,
  });
  if (routing) {
    f.env.REALTOR_COMMUNICATION_PREFERENCES = "1";
    f.routes = { booking: "booking@example.test", ...routing };
  }
  let reads = 0;
  f.runtime = () => {
    reads++;
    return null;
  };
  f.send = (message) => {
    f.sent.push(message);
    return sent;
  };
  const result = await f.approve();
  if (access === "download") {
    assert.ok(reads >= 4, "legacy link must be checked through approval and both dispatch reads");
    assert.equal(f.sent.length, 1);
    assert.ok(f.sent[0].html.includes("https://example.test/video"));
    if (routing) {
      assert.equal(f.sent[0].to, "media@example.test");
      assert.deepEqual(f.sent[0].cc, ["admin@example.test", "copy@example.test"]);
      assert.ok(!f.sent[0].html.includes("https://staff.example.test/only"));
    }
  } else assert.equal(f.sent.length, 0);
  assert.deepEqual(
    f.billingCalls,
    access === "download" && billing && !routing ? [[f.admin.organizationId, f.booking.id]] : [],
  );
  if (notificationError)
    assert.equal(f.job().state, "sent", "retain proof of send if recording receipts fails");
  return { result, writes: f.receipts };
}
