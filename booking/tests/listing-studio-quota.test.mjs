import assert from "node:assert/strict";
import test from "node:test";
import { claimStudioSlot, pilotIncludes, LISTING_STUDIO_CAP } from "../lib/listing-studio/quota.ts";

test("pilot allowlist is opt-in, exact, and bound to both tenant and user", () => {
  const a = "00000000-0000-4000-8000-00000000000a";
  const b = "00000000-0000-4000-8000-00000000000b";
  const c = "00000000-0000-4000-8000-00000000000c";
  assert.equal(pilotIncludes(undefined, { organizationId: a, userId: b }), false);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: a, userId: b }), true);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: c, userId: b }), false);
  assert.equal(pilotIncludes(a + ":" + b, { organizationId: a, userId: c }), false);
  assert.equal(pilotIncludes(a + ":" + b + "9", { organizationId: a, userId: b }), false);
});

test("only the fixed number of photo reservations succeeds under concurrent requests", async () => {
  const occupied = new Set();
  const claim = async (index) => {
    await Promise.resolve();
    if (occupied.has(index)) return "occupied";
    occupied.add(index);
    return "created";
  };
  const outcomes = await Promise.all(Array.from({ length: 21 }, () => claimStudioSlot("photo", claim)));
  assert.equal(outcomes.filter((v) => v === "ok").length, LISTING_STUDIO_CAP.photo);
  assert.equal(outcomes.filter((v) => v === "limited").length, 21 - LISTING_STUDIO_CAP.photo);
});

test("ambiguous quota write fails closed instead of using another slot", async () => {
  const attempts = [];
  assert.equal(await claimStudioSlot("copy", async (i) => {
    attempts.push(i);
    if (i === 1) return "occupied";
    throw Error("unknown storage outcome");
  }), "unavailable");
  assert.deepEqual(attempts, [1, 2]);
});
