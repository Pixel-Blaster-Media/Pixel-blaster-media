import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  findCommonPackageLines,
  withoutCommonPackageLines,
} from "../app/book/_components/package-description.ts";

const packageSource = await readFile(
  new URL("../app/book/_components/PackageAccordion.tsx", import.meta.url),
  "utf8",
);
const recommenderSource = await readFile(
  new URL("../app/book/_components/AIPackageRecommender.tsx", import.meta.url),
  "utf8",
);
const propertySource = await readFile(
  new URL("../app/book/property/PropertyForm.tsx", import.meta.url),
  "utf8",
);
const addressSource = await readFile(
  new URL("../app/_components/AddressAutocomplete.tsx", import.meta.url),
  "utf8",
);
const confirmSource = await readFile(
  new URL("../app/book/confirm/page.tsx", import.meta.url),
  "utf8",
);
const bookingsSource = await readFile(
  new URL("../app/admin/bookings/page.tsx", import.meta.url),
  "utf8",
);
const layoutSource = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
const workspaceSource = await readFile(
  new URL("../app/admin/AdminWorkspace.tsx", import.meta.url),
  "utf8",
);

test("each package retains its full catalog inclusions inside its own details", () => {
  assert.match(packageSource, /const lines = packageDescriptionLines\(item.description\)/);
  assert.match(packageSource, /lines\.map\(\(line, index\)/);
  assert.doesNotMatch(packageSource, /withoutCommonPackageLines|displayLimit/);
});

test("common package features are found after line eight and removed before display limits", () => {
  const shared = "Outside Sq Ft.";
  const descriptions = [
    ["Photos", "Tour", "Plans", shared, "A only"].join("\n"),
    ["Photos", "Tour", "Plans", "B only", shared].join("\n"),
    [
      "Photos",
      "Tour",
      "Plans",
      "One",
      "Two",
      "Three",
      "Four",
      "Five",
      shared,
      "C only",
    ].join("\n"),
  ];

  const common = findCommonPackageLines(descriptions);
  assert.deepEqual(common, ["Photos", "Tour", "Plans", shared]);
  for (const description of descriptions) {
    assert.equal(withoutCommonPackageLines(description, common).includes(shared), false);
  }
});

test("AI package helper is inline instead of covering package cards", () => {
  assert.match(recommenderSource, /Need help choosing\?/);
  assert.doesNotMatch(recommenderSource, /className="fixed/);
});

test("property form exposes persistent validation and focuses the first invalid field", () => {
  assert.match(propertySource, /role="alert"/);
  assert.match(propertySource, /Please fix the highlighted fields/);
  assert.match(propertySource, /firstInvalidField\.current\?\.focus\(\)/);
  assert.match(propertySource, /aria-invalid/);
});

test("optional shot requests are collapsed by default", () => {
  assert.match(propertySource, /<details[^>]*className="realtor-green-panel/);
  assert.match(propertySource, /Optional shot requests/);
});

test("selected autocomplete address reports success instead of no matches", () => {
  assert.match(addressSource, /Address selected\./);
  assert.match(addressSource, /selected:/);
});

test("confirmation presents the booking summary before optional recommendations", () => {
  const summary = confirmSource.indexOf("Booking summary");
  const upsell = confirmSource.indexOf("<ConfirmUpsellPanel");
  assert.ok(summary >= 0 && upsell > summary, "summary should appear before upsells");
});

// tests/postgres/tenant-search-order.sql checks the actual active queue and pagination.
test("bookings offer recent and agenda views with active and unscheduled work accessible", () => {
  assert.match(bookingsSource, /"agenda"\s*:\s*"recent"/);
  assert.match(bookingsSource, /filter=active/);
  assert.match(bookingsSource, /p_filter: filter/);
  assert.match(bookingsSource, /rpc\("admin_booking_search", args/);
  assert.match(bookingsSource, /Needs scheduling/);
  assert.match(bookingsSource, /title="Bookings"/);
  assert.match(workspaceSource, /href: "\/admin\/bookings", label: "Bookings"/);
});

test("mobile avatar menu contains secondary tools rather than duplicated primary tabs", () => {
  assert.match(layoutSource, /mobileNavigationForUser/);
  assert.match(layoutSource, /\/admin\/inbox/);
  assert.doesNotMatch(layoutSource, /\/admin\/iguide/);
  assert.doesNotMatch(workspaceSource, /href="\/admin\/iguide"/);
  assert.match(workspaceSource, /href="\/admin\/settings"/);
  assert.match(layoutSource, /items=\{mobileNav\}/);
});
