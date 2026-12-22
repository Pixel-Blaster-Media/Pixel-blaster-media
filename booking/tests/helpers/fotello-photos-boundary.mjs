import { beforeFloorPlans } from "./floor-plan-boundary.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const base = "808a5fe08e5e023e8582e3e375fd130a76fbd908";
const hashes = JSON.parse(readFileSync(new URL("./fotello-photos-ui.json", import.meta.url), "utf8"));
export const newPhotoTools = [
  "app/admin/bookings/[id]/FotelloPhotos.tsx",
  "app/admin/bookings/[id]/BookingPhotoTools.tsx",
  "app/admin/bookings/[id]/IGuidePhotoImport.tsx",
];

// Check the final shared screen before comparing the earlier QuickBooks UI.
export function beforePhotoTools(path, source) {
  source = beforeFloorPlans(path, source);
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newPhotoTools.includes(path)) {
    assert.equal(execFileSync("git", ["ls-tree", base, "--", path], { cwd: root, encoding: "utf8" }), "");
    return "";
  }
  return execFileSync("git", ["show", base + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
