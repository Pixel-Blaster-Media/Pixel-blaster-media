import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { test } from "node:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { bookingLogoUrl } = require("../lib/organizations/booking-logo.ts");
const { DEFAULT_ORGANIZATION_ID } = require("../lib/organizations/default.ts");

test("only Pixel Blaster's booking header gets the seasonal artwork", async () => {
  const original = "https://example.com/original.png";
  const defaultOrg = { id: DEFAULT_ORGANIZATION_ID, logoUrl: original };
  assert.equal(bookingLogoUrl(defaultOrg, "christmas"), "/icons/seasonal/pb-christmas.png");
  assert.equal(bookingLogoUrl(defaultOrg, null), original);
  assert.equal(bookingLogoUrl({ id: "other", logoUrl: original }, "christmas"), original);
  assert.equal(bookingLogoUrl({ id: "other", logoUrl: null }, "christmas"), null);
  await access(new URL("../public/icons/seasonal/pb-christmas.png", import.meta.url));
});
