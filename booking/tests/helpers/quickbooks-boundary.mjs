import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const base = "19cc1ed9692a7c64dc83fe68f352becf14ce6d47";
const hashes = JSON.parse(readFileSync(new URL("./quickbooks-ui.json", import.meta.url), "utf8"));
export const quickBooksPaths = Object.keys(hashes);

// Verify the billing changes first. Earlier presentation checks still see
// the exact pre-integration source for each shared screen.
export function beforeQuickBooks(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (path === "app/portal/invoices/[bookingId]/page.tsx") {
    assert.equal(execFileSync("git", ["ls-tree", base, "--", path], { cwd: root, encoding: "utf8" }), "");
    return "";
  }
  return execFileSync("git", ["show", base + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
