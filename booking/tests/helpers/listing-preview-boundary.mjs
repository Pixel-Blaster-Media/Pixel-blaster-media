import { beforeQuickBooks } from "./quickbooks-boundary.mjs";
import { beforeBetaOnboarding } from "./beta-onboarding-boundary.mjs";
import { beforeShootReview } from "./shoot-review-boundary.mjs";
import { newPhotoTools } from "./fotello-photos-boundary.mjs";
import { beforeLightroomCloud } from "./lightroom-cloud-boundary.mjs";
import { beforeStudioSettings } from "./studio-settings-boundary.mjs";
import { beforeStudioLists } from "./studio-lists.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../..", import.meta.url);
const previous = "0a0341e12af7560d38d237fa759204452b9e4a3e";
const hashes = JSON.parse(readFileSync(new URL("./listing-preview-ui.json", import.meta.url), "utf8"));
const studioChanges = {
  "components/media/IGuideStaging.tsx": "0a2f395cfcdd18e0d889b74add5a0d2504389bf117a42493bb3f812bac80f37a",
  "components/media/PhotoStudio.tsx": "b98031b577b1563f62892a3a59a467ae246393116e2c60a19b70a7805a8a901b"
};
const fotelloChanges = {
  "app/admin/bookings/[id]/page.tsx": "e540526ee8a179a9cf8cc1bde4a2503c7bc8745cd119bd88f4ca03eac183c32e",
  "app/admin/bookings/[id]/MediaWorkflow.tsx": "8a4fb58c247deb847016cb1cbf759dab97fee3050066b2fe0552eb4f410efff6",
  "app/admin/bookings/[id]/FotelloEditor.tsx": "5a3859588d860e979327553f2eab2b023fc862f4fdeef80f2b49e5263587349f",
  "app/admin/bookings/[id]/FotelloSetup.tsx": "77d345ebc22c85c2104e9f9c817771c8d158505202373271f72ece51f0fa3c50",
};
const scanChanges = {
  "app/admin/today/page.tsx": "36f482aab3c069ba26b764b96dc6a1edb9634267949282c0f9fc5b3441aa031c",
  "app/admin/bookings/[id]/IGuideScan.tsx": "df1e91ae8b01f13ec17f95c9fbaac1bf1a919f9851bec4adf77480e1a4716128",
  "app/admin/bookings/[id]/IGuideSetup.tsx": "07b9f17df0134ca91c514fc6c3a9d57ec6c32d9cab57d8d7190955ae196fe5f9",
  "app/admin/bookings/[id]/IGuideSection.tsx": "58d6566570c2bf1b43ba64148eacafbbf3ff485dfcd372f9e88b3a5160f71595"
};
export const previewComponents = [...new Set([...Object.keys(hashes), ...Object.keys(studioChanges), ...Object.keys(scanChanges), ...Object.keys(fotelloChanges), ...newPhotoTools])];

export const newPreviews = [
  ...newPhotoTools,
  "app/admin/bookings/[id]/FotelloEditor.tsx",
  "app/admin/bookings/[id]/FotelloSetup.tsx",
  "components/media/TourPreview.tsx",
  "components/media/FloorPlanPreview.tsx",
  "components/media/IGuideStaging.tsx",
];

// Pin this release before applying the earlier presentation checks.
export function beforeListingPreview(path) {
  const prior = beforeBetaOnboarding(path, beforeQuickBooks(path, readFileSync(new URL(path, root), "utf8")));
  let source = beforeStudioSettings(path, beforeLightroomCloud(path, beforeShootReview(path, prior)));
  if (Object.hasOwn(fotelloChanges, path)) {
    assert.equal(createHash("sha256").update(source).digest("hex"), fotelloChanges[path], path);
    if (newPreviews.includes(path)) return "";
    source = execFileSync("git", ["show", "e690760f610981da2d87a72870ad390208848042:booking/" + path], { cwd: root, encoding: "utf8" });
  }
  if (path.startsWith("app/admin/") && !path.startsWith("app/admin/realtors/")) {
    source = beforeStudioLists(path, source);
  }
  if (Object.hasOwn(scanChanges, path)) {
    assert.equal(createHash("sha256").update(source).digest("hex"), scanChanges[path], path);
    source = execFileSync("git", ["show", "f74f8687a6c087a31605d5057ee9ff60792220e9:booking/" + path], { cwd: root, encoding: "utf8" });
  }
  if (Object.hasOwn(studioChanges, path)) {
    assert.equal(createHash("sha256").update(source).digest("hex"), studioChanges[path], path);
    source = execFileSync("git", ["show", "4cbb6db29f8c08ca10fafda3449a31204629e95b:booking/" + path], { cwd: root, encoding: "utf8" });
  }
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(createHash("sha256").update(source).digest("hex"), hashes[path], path);
  if (newPreviews.includes(path)) return "";
  return execFileSync("git", ["show", previous + ":booking/" + path], { cwd: root, encoding: "utf8" });
}
