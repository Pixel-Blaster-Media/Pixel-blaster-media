import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const base = "bc0d479936a36667334be242dd9df41f865db0f3";
const hashes = JSON.parse(readFileSync(new URL("./lightroom-cloud.json", import.meta.url), "utf8"));
export const lightroomPaths = Object.keys(hashes);
export const newLightroomFiles = ["components/media/LightroomSync.tsx", "components/media/StudioLightroom.tsx", "components/media/BookingLightroom.tsx"];

// Verify the Lightroom integration before running the earlier release comparisons.
export function beforeLightroomCloud(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newLightroomFiles.includes(path)) return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  });
}
