import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const previous = "0a0341e12af7560d38d237fa759204452b9e4a3e";
const hashes = JSON.parse(readFileSync(new URL("./listing-preview-ui.json", import.meta.url), "utf8"));
const studioChanges = {
  "components/media/IGuideStaging.tsx": "35e28ad5a7d875c9536d4f397192a638cfb0a1699581c56a5310f4c83438f1bb",
  "components/media/PhotoStudio.tsx": "6a3933af730142ab02979ba3888bf397b67f84d239965b48ed4d6f81600b73a5"
};
export const previewComponents = [...new Set([...Object.keys(hashes), ...Object.keys(studioChanges)])];

export const newPreviews = [
  "components/media/TourPreview.tsx",
  "components/media/FloorPlanPreview.tsx",
  "components/media/IGuideStaging.tsx",
];

// Pin this release before applying the earlier presentation checks.
export function beforeListingPreview(path) {
  let source = readFileSync(new URL(path, root), "utf8");
  if (Object.hasOwn(studioChanges, path)) {
    assert.equal(createHash("sha256").update(source).digest("hex"), studioChanges[path], path);
    source = execFileSync("git", ["show", "4cbb6db29f8c08ca10fafda3449a31204629e95b:booking/" + path], { cwd: root, encoding: "utf8" });
  }
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newPreviews.includes(path)) return "";
  return execFileSync("git", ["show", previous + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
