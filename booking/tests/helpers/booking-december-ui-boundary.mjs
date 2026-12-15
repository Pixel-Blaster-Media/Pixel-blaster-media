import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Undo only the reviewed December changes before checking earlier UI releases.
const changes = JSON.parse(readFileSync(new URL("./booking-december-ui-delta.json", import.meta.url), "utf8"));
export function beforeDecemberBookingUi(path, source) {
  for (const [candidate, prior] of changes[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, "exact December booking change in " + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
