import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "./delivery-fixture.mjs";
test("delivery receipt uniqueness failure is not reported as recorded success", async () => {
  const { result, writes } = await run({ ok: true, id: "message" }, false, { code: "23505" });
  assert.equal(writes, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /sent.*record could not be saved/i);
});
test("real delivery action does not stamp skipped email", async () => {
  const { result, writes } = await run({ ok: true, skipped: true });
  assert.equal(result.ok, false);
  assert.equal(writes, 0);
  assert.match(result.error, /not configured|skipped/i);
});
test("real delivery action preserves delivery with visible billing warning", async () => {
  const { result, writes } = await run({ ok: true, id: "message" }, true);
  assert.equal(result.ok, true);
  assert.equal(writes, 1);
  assert.match(result.billingWarning, /invoice|billing/i);
});
test("delivery uses the saved media inbox, excludes the billing link and never CCs the main recipient twice", async () => {
  const { result, writes } = await run({ ok: true, id: "message" }, true, null, {
    delivery: "media@example.test",
    copies: ["copy@example.test", "MEDIA@example.test"],
    billing: "office@example.test",
  });
  assert.equal(result.ok, true);
  assert.equal(result.recipientCount, 3);
  assert.equal(writes, 1);
});

test("view-only access prevents sending files or starting delivery billing", async () => {
  const { result, writes } = await run({ ok: true, id: "message" }, true, null, null, "view");
  assert.equal(result.ok, false);
  assert.match(result.error, /Enable View & download/);
  assert.equal(writes, 0);
});
