import { createHash } from "node:crypto";
import type { ListingEdit } from "./listing-edits";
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

export function listingEditPreview(bookingId: string, id: string, version: string) {
  const tag = createHash("sha256").update([bookingId, id, version].join("/")).digest("hex");
  return "/api/listing-proof/" + bookingId + "?edit=" + tag;
}

// This is the shared listing gallery. Keep the original slot for replacements,
// give copies their own stable slot, and never turn a tour cover into a photo.
export function listingPhotos(bookingId: string, media: { photos: MediaLink[]; previewOnly: boolean; appendIGuide?: boolean }, edits: ListingEdit[] = []) {
  const source = keyedPhotos(media.photos);
  const originals = media.previewOnly ? [] : source;
  const ids = new Set(originals.map(p => p.id));
  const active = edits.filter(p => !p.original || ids.has(p.original));
  const photos = [...originals];
  const seen = new Set<string>();
  for (const edit of active) {
    const index = originals.findIndex(p => p.id === edit.id);
    if (seen.has(edit.id) || (index >= 0 && edit.id !== edit.original)) throw Error("Ambiguous gallery photo");
    seen.add(edit.id);
    const label = edit.source === "fotello" ? "Fotello edit" : edit.source === "device" ? "Studio photo" : "Lightroom edit";
    const item = { id: edit.id, label, url: listingEditPreview(bookingId, edit.id, edit.version) };
    if (index === -1) photos.push(item);
    else photos[index] = item;
  }
  if (photos.length > 1000 && active.length) throw Error("Gallery is full");
  // An optional import comes after the photographer's existing photos even
  // before a layout is saved. Replacements stay with their original slots.
  if (media.appendIGuide && originals.length && photos.length > originals.length)
    photos.push(...photos.splice(0, originals.length));
  return { photos: active.length ? photos : source, previewOnly: !active.length && media.previewOnly };
}
