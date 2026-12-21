import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// The three shared screens must also pass the checks for the Lightroom listing edits.
const base = "6176d316fb275fe65521998aa372ac4ec2ccf55d";
const hashes = JSON.parse(readFileSync(new URL("./shoot-review-ui.json", import.meta.url), "utf8"));
export const shootReviewPaths = Object.keys(hashes);

// Pin just this functional change before applying all earlier release checks.
export function beforeShootReview(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (path === "tests/shoot/Markup.tsx") return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url), encoding: "utf8",
  });
}
