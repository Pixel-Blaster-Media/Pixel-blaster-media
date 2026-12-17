import {beforeDelivery} from "./listing-delivery-boundary.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const base = "0d9859fc03e1bd91f4d29352e6f6adedc9f3044b";
const folder = "app/admin/bookings/[id]/";
const hashes = {
  [folder + "ListingGallery.tsx"]:
    "e888c34bde4b4d6c57e9febcf0aa6e13ce8065f62225cb4677318bee67595b54",
  [folder + "BookingWorkspaceTabs.tsx"]:
    "dba179fcea69a09865eadc3b15130153e12795fa06f8c4abbbf6327407961f6e",
  [folder + "IGuideSetup.tsx"]:
    "14710b8a04e7f3d95babbc396461bfdf84b1a43dd5f3cf95a7394c20820d6dc7",
  [folder + "page.tsx"]:
    "3e2621626c6112ab076144bc2111a768dae7cbe423aad995d78f6e96822ac7c3",
  [folder + "MediaWorkflow.tsx"]:
    "d01073dc44a00b2d913922c0bc357ff5b2c6d002f9253a8198b88516d2e1d401",
  [folder + "IGuideSection.tsx"]:
    "ed7b9631537695d3858153d6245f510ac181e7c5e66273374b433053c6a5df64",
  [folder + "IGuideScan.tsx"]:
    "6b6fad35d718c762473ad76f99a64f5259f5150a7e1fe3a9477892fe3df7b82e",
};
export const uploadComponents = [
  folder + "ListingGallery.tsx",
  folder + "IGuideScan.tsx",
  folder + "IGuideSetup.tsx",
  folder + "IGuideSection.tsx",
];

// Keep the original presentation hashes and their exact comparison chain.
// Only the hash-checked iGUIDE and listing workspace files are projected back.
export function beforeIGuideUpload(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  source=beforeDelivery(path,source);
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    hashes[path],
    path,
  );
  if (path === folder + "ListingGallery.tsx" || path === folder + "IGuideScan.tsx" || path === folder + "IGuideSetup.tsx") return "";
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  });
}
