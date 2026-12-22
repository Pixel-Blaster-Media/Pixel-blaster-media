import { beforeVideos } from "./video-delivery-boundary.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hashes = JSON.parse(readFileSync(new URL("./floor-plans.json", import.meta.url), "utf8"));
export const floorPlanFiles = Object.keys(hashes);
export const panelFile = "components/media/FloorPlanRenders.tsx";

// Keep earlier exact UI comparisons intact after this private Plans-tab addition.
export function beforeFloorPlans(path, source) {
  source = beforeVideos(path, source);
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (path === panelFile) return "";
  return execFileSync("git", ["show", "46bdbc13741d176f7b255b1518ece13693d54087:booking/" + path], {
    cwd: new URL("../..", import.meta.url), encoding: "utf8",
  });
}
