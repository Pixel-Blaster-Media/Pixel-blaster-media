import { beforeStudioLists } from "./studio-lists.mjs";
import { beforeSpeedUi } from "./booking-speed-ui-boundary.mjs";
import {beforeDelivery} from "./listing-delivery-boundary.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Undo only the reviewed December changes before checking earlier UI releases.
const changes = JSON.parse(readFileSync(new URL("./booking-december-ui-delta.json", import.meta.url), "utf8"));
export const accessChanges = JSON.parse(readFileSync(new URL("./booking-access-ui-delta.json", import.meta.url), "utf8"));
export const themeChanges = JSON.parse(readFileSync(new URL("./booking-theme-ui-delta.json", import.meta.url), "utf8"));
const editorialChanges = JSON.parse(readFileSync(new URL("./booking-editorial-ui-delta.json", import.meta.url), "utf8"));
function beforeEditorialUi(path, source) {
  if (path === "app/layout.tsx" || path === "app/admin/realtors/RealtorProfileCard.tsx") {
    source = beforeStudioLists(path, source);
  }
  for (const [candidate, prior] of editorialChanges[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact editorial change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}

export function beforeThemeUi(path, source) {
  if (!Object.hasOwn(maintenanceChanges, path)) source = beforeEditorialUi(path, source);
  for (const [candidate, prior] of themeChanges[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact shared theme change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
export function beforeAccessUi(path, source) {
  source = beforeThemeUi(path, source);
  for (const [candidate, prior] of accessChanges[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact booking access change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return path === "app/book/confirm/page.tsx" ? beforeSpeedUi(path, source) : source;
}
export const maintenanceChanges = JSON.parse(readFileSync(new URL("./booking-maintenance-ui-delta.json", import.meta.url), "utf8"));
export function beforeMaintenanceUi(path, source) {
  if(path==="app/portal/[propertyId]/page.tsx")source=beforeDelivery(path,source);
  if (Object.hasOwn(maintenanceChanges, path)) source = beforeEditorialUi(path, source);
  if (path === "app/book/schedule/page.tsx") source = beforeSpeedUi(path, source);
  for (const [candidate, prior] of maintenanceChanges[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact booking maintenance change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
export function beforeDecemberBookingUi(path, source) {
  source = beforeMaintenanceUi(path, source);
  source = beforeAccessUi(path, source);
  for (const [candidate, prior] of changes[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact December booking change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
