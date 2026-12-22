import "server-only";
import sharp from "sharp";
import { boundedMediaResponse } from "@/lib/integrations/iguide/bounded-media";
import { galleryFiles, galleryResponse, unavailablePhotos } from "@/lib/media/gallery-download";
import { transformFinalJpeg } from "@/lib/media/finals/transforms";
import { deliveryBookingReader, readDeliveryRows, type Viewer } from "./delivery-reader";
import { readDownloadLayout, verifyDownload } from "./download-layout";
import { readListingEdits, readListingJpeg } from "./listing-edits";
import { listingPhotos } from "./iguide-photo-keys";
import { listingMedia } from "./listing-media";
import { readyMedia } from "./realtor-media";
import { buildDeliveryLinks } from "./delivery-links";

// URLs come exclusively from the current authorized release, never a query.
export async function loadPhoto(url: string, mls: boolean, parent: AbortSignal) {
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !/(^|\.)youriguide\.com$/.test(parsed.hostname)
  )
    throw Error("Unsupported photo");
  const signal = AbortSignal.any([parent, AbortSignal.timeout(15_000)]);
  const source = await fetch(parsed, { cache: "no-store", redirect: "error", signal });
  const image = await boundedMediaResponse(source, {
    signal,
    maxBytes: 32 * 1024 * 1024,
    allowedTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
  });
  const bytes = Buffer.from(await image.arrayBuffer());
  signal.throwIfAborted();
  const jpeg =
    image.headers.get("content-type") === "image/jpeg"
      ? bytes
      : await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" })
          .timeout({ seconds: 10 })
          .rotate()
          .jpeg({ quality: 95 })
          .toBuffer();
  return mls ? (await transformFinalJpeg(jpeg, "mls", { signal })).bytes : jpeg;
}

export async function downloadIGuidePhotos(
  viewer: Viewer,
  bookingId: string,
  query: URLSearchParams,
  requestSignal: AbortSignal,
  legacyZip?: URL,
) {
  const readBooking = await deliveryBookingReader(viewer, bookingId);
  const booking = await readBooking();
  if (!booking || booking.realtor_media_access !== "download") return unavailablePhotos();
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(250_000)]);
  const load = async () => {
    const { data, error } = await readDeliveryRows(booking);
    if (error || !data) throw Error("Unavailable media");
    const ready = readyMedia(data, booking);
    const media = listingMedia(ready, booking);
    const edits = await readListingEdits(booking);
    const gallery = listingPhotos(booking.id, media, edits);
    const photos = gallery.previewOnly ? [] : gallery.photos;
    return { ready, photos, source: gallery.photos, edits };
  };
  const [{ ready, photos, source, edits }, layout] = await Promise.all([
    load(),
    readDownloadLayout(booking, "iguide", signal),
  ]);
  if (!photos.length) {
    // The only pass-through is a currently supplied ZIP with no individual
    // gallery or prior curation. Never silently replace a gallery by its cover.
    if (
      legacyZip && !edits.length &&
      (!layout.revision ||
        (source.length === 1 &&
          !layout.hidden.length &&
          layout.order.length === 1 &&
          layout.order[0] === source[0].id)) &&
      buildDeliveryLinks(ready, "", { iGuidePhotoLinks: "provider" }).some((link) => {
        if (link.source !== "iguide" || !link.slot) return false;
        const current = new URL(link.url);
        return current.origin === legacyZip.origin && current.pathname === legacyZip.pathname;
      })
    )
      return null;
    return unavailablePhotos();
  }
  const single = query.get("single"),
    mls = query.get("size") === "mls";
  if (query.size !== 1 || (!single && !mls && query.get("size") !== "gallery")) return unavailablePhotos();
  const files = galleryFiles(
    photos.map((photo) => ({
      id: photo.id,
      async load(s: AbortSignal) {
        if (!photo.url.startsWith("/api/listing-proof/")) return loadPhoto(photo.url, mls, s);
        const edit = edits.find(e => e.id === photo.id);
        if (!edit) throw Error("Missing edit");
        const bytes = await readListingJpeg(booking, edit);
        return mls ? (await transformFinalJpeg(bytes, "mls", { signal: s })).bytes : bytes;
      },
    })),
    layout,
    single ? [single] : undefined,
  );
  if (!files.length) return unavailablePhotos();
  return galleryResponse({
    files,
    single: !!single,
    signal,
    archive: mls ? "iguide-mls.zip" : "iguide-photos.zip",
    async verify() {
      await verifyDownload(booking, "iguide", layout, signal);
      const current = await readBooking();
      if (
        !current ||
        current.iguide_id !== booking.iguide_id ||
        current.iguide_portal_id !== booking.iguide_portal_id ||
        current.owner_id !== booking.owner_id ||
        current.property_id !== booking.property_id ||
        current.organization_id !== booking.organization_id ||
        current.realtor_media_access !== "download"
      )
        throw Error("Listing changed");
      const latest = await load();
      const next = latest.photos;
      if (JSON.stringify(latest.edits) !== JSON.stringify(edits) ||
          next.length !== photos.length || next.some((photo, i) => photo.id !== photos[i].id))
        throw Error("Gallery changed");
    },
  });
}
