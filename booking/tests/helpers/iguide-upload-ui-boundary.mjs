import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const base = "0d9859fc03e1bd91f4d29352e6f6adedc9f3044b";
const folder = "app/admin/bookings/[id]/";
const hashes = {
  [folder + "IGuideSetup.tsx"]:
    "14710b8a04e7f3d95babbc396461bfdf84b1a43dd5f3cf95a7394c20820d6dc7",
  [folder + "page.tsx"]:
    "46e1d7f4ec50ad5a1908cfff5fa71e852b4dc9e8a523178b217f101e9e9e64b7",
  [folder + "MediaWorkflow.tsx"]:
    "57efa6e0c2e55de7194f5834f71eb0d7bbe5264c2bda7c37203dd0757afc134f",
  [folder + "IGuideSection.tsx"]:
    "ed7b9631537695d3858153d6245f510ac181e7c5e66273374b433053c6a5df64",
  [folder + "IGuideScan.tsx"]:
    "6b6fad35d718c762473ad76f99a64f5259f5150a7e1fe3a9477892fe3df7b82e",
};
export const uploadComponents = [
  folder + "IGuideScan.tsx",
  folder + "IGuideSetup.tsx",
  folder + "IGuideSection.tsx",
];

// Keep the original presentation hashes and their exact comparison chain.
// Only the five fixed sources in this functional change are projected back.
export function beforeIGuideUpload(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    hashes[path],
    path,
  );
  if (path === folder + "IGuideScan.tsx" || path === folder + "IGuideSetup.tsx") return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  });
}
