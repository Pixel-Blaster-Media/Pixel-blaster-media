import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("saved booking and reset links have one same-site temporary redirect without a trailing slash", () => {
  const { redirects, rewrites } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url)));
  for (const path of ["/auth/reset", "/auth/sign-in", "/auth/reset/confirm", "/auth/recovery/callback",
    "/book", "/book/property", "/book/schedule", "/book/confirm", "/book/success", "/portal", "/portal/account"]) {
    const rules = redirects.filter(rule => rule.source === path + "/");
    assert.deepEqual(rules, [{source:path + "/", destination:path, permanent:false}]);
    assert.ok(!redirects.some(rule => rule.source === path));
    assert.ok(rewrites.some(rule => rule.source === "/" + path.split("/")[1] + "/:path*"));
  }
});
