import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Undo only the reviewed December changes before checking earlier UI releases.
const changes = JSON.parse(readFileSync(new URL("./booking-december-ui-delta.json", import.meta.url), "utf8"));
export const accessChanges = JSON.parse(readFileSync(new URL("./booking-access-ui-delta.json", import.meta.url), "utf8"));
export function beforeAccessUi(path, source) {
  for (const [candidate, prior] of accessChanges[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact booking access change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
export function beforeDecemberBookingUi(path, source) {
  source = beforeAccessUi(path, source);
  for (const [candidate, prior] of changes[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact December booking change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
