import {beforeListingPreview} from "./listing-preview-boundary.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const previous = "ab2342201ea8517310047ff1ebf07a03633cc0f3";
const hashes = JSON.parse(readFileSync(new URL("./iguide-recovery-ui.json", import.meta.url), "utf8"));
export const recoveryComponents = Object.keys(hashes);

// Pin every changed screen before comparing its pre-recovery source to all
// earlier delivery, workflow, audit and presentation boundaries.
export function beforeIGuideRecovery(path) {
  const source = beforeListingPreview(path);
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (path === "app/admin/iguide/TourDirectory.tsx") return "";
  return execFileSync("git", ["show", previous + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
