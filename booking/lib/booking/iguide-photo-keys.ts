import { createHash } from "node:crypto";
import type { MediaLink } from "./listing-media";

// Both the real image and its proof get the same opaque key. Never persist
// access tokens, signed URLs, filenames or an index into a changing feed.
export function keyedPhotos(items: MediaLink[]) {
  const matches = new Map<string, number>();
  return items.map((item) => {
    const url = new URL(item.url);
    const path = url.origin + url.pathname;
    const occurrence = matches.get(path) ?? 0;
    matches.set(path, occurrence + 1);
    const id = createHash("sha256")
      .update(path + "#" + occurrence)
      .digest("hex")
      .slice(0, 32);
    return { ...item, id };
  });
}
