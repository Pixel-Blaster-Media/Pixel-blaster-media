import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const base = "1a4696bee08f7957952ea869f23bd7783e524789";
const hashes = JSON.parse(
  readFileSync(new URL("./beta-onboarding-ui.json", import.meta.url), "utf8"),
);
export const betaOnboardingPaths = Object.keys(hashes);

// Check current bytes before passing the previous release to the older
// studio and presentation snapshots. No other TSX file is substituted.
export function beforeBetaOnboarding(path, source) {
  if (!Object.hasOwn(hashes, path)) return source;
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    hashes[path],
    path,
  );
  if (path === "app/beta/help/page.tsx") {
    assert.equal(
      execFileSync("git", ["ls-tree", base, "--", path], {
        cwd: new URL("../..", import.meta.url),
        encoding: "utf8",
      }),
      "",
    );
    return "";
  }
  return execFileSync("git", ["show", base + ":booking/" + path], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  });
}
