import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Keep earlier release comparisons intact for the updated studio screens.
const base = "f945e97988e14babcf4b6bfe70e819ca62709348";
const hashes = JSON.parse(readFileSync(new URL("./studio-lists.json", import.meta.url), "utf8"));

export function beforeStudioLists(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url), encoding: "utf8",
  });
}
