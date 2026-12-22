import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const reviewed = JSON.parse(readFileSync(new URL("./video-delivery.json", import.meta.url), "utf8"));
const base = "beedf7deff9c142c3f9c79c688fc68e563ed8872";
const cwd = new URL("../..", import.meta.url);
export const videoFiles = Object.keys(reviewed);
export const player = "components/media/VideoDelivery.tsx";

// Verify the complete video UI before applying historical UI comparisons.
export function beforeVideos(path, source) {
  if (!Object.hasOwn(reviewed, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), reviewed[path], path);
  if (path === player || path === "components/media/Videos.module.css") {
    assert.equal(execFileSync("git", ["ls-tree", base, "--", path], { cwd, encoding: "utf8" }), "");
    return "";
  }
  return execFileSync("git", ["show", base + ":booking/" + path], { cwd, encoding: "utf8" });
}
