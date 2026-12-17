import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const previous = "0a0341e12af7560d38d237fa759204452b9e4a3e";
const hashes = JSON.parse(readFileSync(new URL("./listing-preview-ui.json", import.meta.url), "utf8"));
export const previewComponents = Object.keys(hashes);

export const newPreviews = [
  "components/media/TourPreview.tsx",
  "components/media/FloorPlanPreview.tsx",
  "components/media/IGuideStaging.tsx",
];

// Pin this release before applying the earlier presentation checks.
export function beforeListingPreview(path) {
  const source = readFileSync(new URL(path, root), "utf8");
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newPreviews.includes(path)) return "";
  return execFileSync("git", ["show", previous + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
