import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { batchReview, replaceAt } from "../lib/media/finals/batch-review.ts";
import { currentFinalsDto } from "../lib/media/finals/application.ts";

test("file order keeps exterior, foyer and interior, warns on gaps and groups duplicate bytes", () => {
  const names = ["A01.jpg", "A02.jpg", "A04.jpg", "copy.jpg", "A04.jpg", "retired.jpg"];
  const ids = ["outside", "foyer", "kitchen", "outside", "revision", "old-release"];
  const files = names.map((name, i) => ({ name, id: ids[i], reused: i < 2 }));
  const result = batchReview(files, ["kitchen", "foyer", "outside", "revision"]);
  assert.deepEqual(result, {
    ids: ["outside", "foyer", "kitchen", "revision"],
    repeated: 1,
    reused: 2,
    unavailable: 1,
    gaps: ["A04.jpg"],
    conflicts: ["A04.jpg"],
  });
  const order = ids.slice(0, 3);
  assert.deepEqual(replaceAt(order, "foyer", "revision"), ["outside", "revision", "kitchen"]);
  assert.equal(replaceAt(order, "foyer", "outside"), order);
  assert.equal(replaceAt(order, "missing", "revision"), order);
});

test("operator can restore a review order without passing storage details or approval material", () => {
  const ids = [randomUUID(), randomUUID()];
  const identity = {
    operator: true,
    actorId: randomUUID(),
    scope: {
      organizationId: randomUUID(),
      propertyId: randomUUID(),
      bookingId: randomUUID(),
    },
  };
  const release = {
    id: randomUUID(),
    state: "review_pending",
    revision_number: 3,
    manifest: {
      items: ids.map((media_version_id) => ({ media_version_id, object_key: "private-object" })),
    },
  };
  const state = { release, versions: [] };
  const dto = currentFinalsDto(state, identity);
  assert.deepEqual(dto.draft, ids);
  assert.doesNotMatch(JSON.stringify(dto), /private-object|manifest/);
  assert.equal(currentFinalsDto(state, { ...identity, operator: false }).draft, undefined);
  release.state = "withdrawn";
  assert.equal(currentFinalsDto(state, identity).draft, undefined);
});
