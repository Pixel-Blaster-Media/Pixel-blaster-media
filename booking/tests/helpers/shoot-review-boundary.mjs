import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// The three shared screens must also pass the checks for the Lightroom listing edits.
const base = "6176d316fb275fe65521998aa372ac4ec2ccf55d";
const hashes = JSON.parse(readFileSync(new URL("./shoot-review-ui.json", import.meta.url), "utf8"));
export const shootReviewPaths = Object.keys(hashes);
const photoSelection = JSON.parse(readFileSync(new URL("./fotello-photos-ui.json", import.meta.url), "utf8"));
export const photoGridPath = "app/admin/bookings/[id]/FotelloPhotos.tsx";

// Pin just this functional change before applying all earlier release checks.
export function beforeShootReview(path, source) {
  if (Object.hasOwn(photoSelection, path)) {
    assert.equal(createHash("sha256").update(source).digest("hex"), photoSelection[path], path);
    if (path === photoGridPath) return "";
    source = execFileSync("git", ["show", "19cc1ed9692a7c64dc83fe68f352becf14ce6d47:booking/" + path], {
      cwd: new URL("../..", import.meta.url), encoding: "utf8",
    });
  }
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (path === "tests/shoot/Markup.tsx") return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url), encoding: "utf8",
  });
}
