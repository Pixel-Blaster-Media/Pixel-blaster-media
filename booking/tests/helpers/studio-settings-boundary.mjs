import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const base = "6ac17d89a2e626bde315c17f6e6192420aa09fc1";
const hashes = JSON.parse(readFileSync(new URL("./studio-settings.json", import.meta.url), "utf8"));
export const studioSettingsPaths = Object.keys(hashes);
const newFiles = [
  "app/admin/settings/layout.tsx",
  "app/admin/settings/SettingsDirectory.tsx",
  "app/admin/settings/SettingsSections.tsx",
  "app/admin/settings/preferences/TodayForm.tsx",
];

// Verify this settings change before running the earlier release comparisons.
export function beforeStudioSettings(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newFiles.includes(path)) return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url), encoding: "utf8",
  });
}
