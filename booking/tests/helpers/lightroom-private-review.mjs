import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  authorizedVersions,
  originalFromBooking,
  returnForReview,
} from "../../lib/integrations/lightroom/media.ts";
import { currentFinals } from "../../lib/media/finals/application.ts";

// Shares the real private upload RPC and storage adapter with the HTTP proof, isolated booking.
export async function lightroomProof({ db, storage, env, scope, actorId, sql }) {
  const bookingId = randomUUID();
  const identity = { scope: { ...scope, bookingId }, actorId, operator: true };
  sql(
    `insert into bookings(id,organization_id,property_id,owner_id) values('${bookingId}','${scope.organizationId}','${scope.propertyId}','${actorId}')`,
  );
  const runtime = {
    db,
    storage,
    env: { ...env, PHOTO_FINALS_ALLOWED_SCOPES: JSON.stringify([identity.scope]) },
  };
  const fixture = async (background) =>
    sharp({ create: { width: 2560, height: 1600, channels: 3, background } })
      .jpeg()
      .toBuffer();
  const original = await fixture("#42A382");
  const initial = await returnForReview(runtime, identity, original);
  assert.deepEqual(await authorizedVersions(runtime, identity), [initial]);
  assert.deepEqual(await originalFromBooking(runtime, identity, initial), original);
  const edited = await fixture("#275A9D");
  const wire = process.env.PF_TEST_POSTGREST;
  const second = wire
    ? await (
        await import("./lightroom-worker.mjs")
      ).roundTrip({ sql, wire, runtime, identity, initial, original, edited })
    : await returnForReview(runtime, identity, edited);
  assert.notEqual(second, initial);
  assert.equal(await returnForReview(runtime, identity, edited), second);
  assert.deepEqual(await originalFromBooking(runtime, identity, second), edited);
  const state = await currentFinals(runtime, identity);
  assert.equal(state.versions.length, 2);
  assert.ok(!state.release && !state.complete);
  await assert.rejects(originalFromBooking(runtime, { ...identity, scope }, second));
  await assert.rejects(returnForReview(runtime, { ...identity, operator: false }, edited));
  return {
    automaticWorker: !!wire,
    privateVersions: 2,
    duplicateRecovered: true,
    otherBookingDenied: true,
    noPublication: true,
  };
}
