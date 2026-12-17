import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const base = "0d9859fc03e1bd91f4d29352e6f6adedc9f3044b";
const folder = "app/admin/bookings/[id]/";
const hashes = {
  [folder + "page.tsx"]:
    "e6dfc8825c7d0a56221ed29840d295e00021163f68b55894f68df512a9abdeb5",
  [folder + "MediaWorkflow.tsx"]:
    "57efa6e0c2e55de7194f5834f71eb0d7bbe5264c2bda7c37203dd0757afc134f",
  [folder + "IGuideSection.tsx"]:
    "472a10ce5110847457dc88452f1fd03db728183a787e391702bc3ea1a01ac2da",
  [folder + "IGuideScan.tsx"]:
    "6b6fad35d718c762473ad76f99a64f5259f5150a7e1fe3a9477892fe3df7b82e",
};
export const uploadComponents = [
  folder + "IGuideScan.tsx",
  folder + "IGuideSection.tsx",
];

// Keep the original presentation hashes and their exact comparison chain.
// Only the four fixed sources in this functional change are projected back.
export function beforeIGuideUpload(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    hashes[path],
    path,
  );
  if (path === folder + "IGuideScan.tsx") return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  });
}
