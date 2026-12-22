import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const tabs = readFileSync(new URL("../app/admin/bookings/[id]/BookingWorkspaceTabs.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/admin/bookings/[id]/page.tsx", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../app/admin/bookings/[id]/MediaWorkflow.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../app/admin/bookings/[id]/BookingActions.tsx", import.meta.url), "utf8");

test("photographer workspace groups booking details and separates media tabs", () => {
  assert.match(tabs, /"media"[\s\S]*"website"[\s\S]*"delivery"[\s\S]*"details"/);
  assert.doesNotMatch(tabs, /id:\s*"billing"/);
  assert.deepEqual([...tabs.matchAll(/label: "([^"]+)"/g)].map(m => m[1]), [
    "Info", "Photos", "Videos", "Virtual tours", "Floor plans", "Website", "Delivery",
  ]);
  assert.match(tabs, /<FinalsNavigationOwner/);
  assert.match(tabs, /aria-current/);
});

test("billing is consolidated into Details instead of owning a top-level tab", () => {
  assert.doesNotMatch(page, /billing=\{/);
  assert.match(page, /<DetailsTab[\s\S]*invoice=/);
  assert.match(page, /<InvoiceSection/);
  assert.match(page, /raw === "billing"\) return "details"/);
});

test("Photos use the real approval flow, with the other media controls in their own sections", () => {
  assert.match(workflow, /<ListingGallery[\s\S]*<PhotoFinalsWorkspace bookingId=\{bookingId\} operator incumbent=\{incumbent\}/);
  assert.match(workflow, /tab === "videos"[\s\S]*\{video\}/);
  assert.match(workflow, /tab === "plans"[\s\S]*<PlanGallery/);
  assert.match(workflow, /tab === "tours"[\s\S]*\{iGuide\}/);
  assert.doesNotMatch(workflow, /Planned delivery flow|Preview only/);
  assert.match(workflow, /autoHDREnabled \? \(/);
  assert.match(workflow, /autoenhanceEnabled \? \(/);
  assert.doesNotMatch(workflow, /type="file"/);
});

test("the package uploader appears only on shoots where the separate approval system can run", () => {
  assert.match(page, /photoFinalsEnabled=\{!!property && finalsExecutionAllowed\(process.env, \{\s*organizationId: admin.organizationId, bookingId: booking.id, propertyId: property.id,/);
  assert.match(workflow, /photoFinalsEnabled && <PhotoFinalsWorkspace/);
  assert.equal(workflow.match(/<PhotoFinalsWorkspace\b/g)?.length, 1);
  assert.match(workflow, /directPhotos && !cancelled && \(\s*<BookingPhotoTools/);
});

test("manual photo links can be assigned to an explicit delivery slot", () => {
  assert.match(actions, /name="delivery_kind"/);
  assert.match(actions, /value="mls"/);
  assert.match(actions, /value="high_res"/);
});
