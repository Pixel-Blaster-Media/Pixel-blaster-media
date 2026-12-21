import type { ListingEdit } from "./listing-edits";
import { listingPhotos } from "./iguide-photo-keys";
import { buildDeliveryLinks, type DeliveryLinkInput } from "./delivery-links";
import { currentListingRow, listingMedia, type MediaLink } from "./listing-media";
import { selectDeliverySources, type DeliverySourceCandidate } from "./delivery-source-policy";

export type DeliveryRow = DeliveryLinkInput & {
  ready_at: string | null;
  thumbnail_url: string | null;
  booking_id: string;
};
export type DeliveryBooking = {
  id: string;
  property_id: string;
  organization_id: string;
  owner_id: string;
  iguide_id: string | null;
  iguide_portal_id: string | null;
  status: string;
  realtor_media_access: "view" | "download";
  allow_staging_requests: boolean;
};

export function readyMedia(rows: DeliveryRow[], booking: DeliveryBooking) {
  return rows.filter(
    (row) =>
      booking.status !== "cancelled" &&
      row.booking_id === booking.id &&
      row.ready_at &&
      row.source !== "fotello" &&
      currentListingRow(row, booking),
  );
}

function streaming(item: MediaLink) {
  return /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|facebook\.com|tiktok\.com)$/.test(
    new URL(item.url).hostname,
  );
}

export function realtorMedia(
  rows: DeliveryRow[],
  booking: DeliveryBooking,
  pixel: DeliverySourceCandidate[],
  website: string | null,
  edits: ListingEdit[] = [],
) {
  const ready = readyMedia(rows, booking);
  const media = listingMedia(ready, booking);
  const download = booking.realtor_media_access === "download" && booking.status !== "cancelled";
  const embed = media.tourEmbed;
  const tours = download ? media.tours : [];
  const videos = media.videos
    .filter((v) => download || streaming(v))
    .map((v) => ({ ...v, streaming: streaming(v) }));
  const { photos: gallery, previewOnly } = listingPhotos(booking.id, media, edits);
  const photos = gallery.map((photo, index) =>
    download
      ? photo
      : {
          id: photo.id,
          label: "Photo " + (index + 1),
          url: "/api/listing-proof/" + booking.id + "?photo=" + index,
        },
  );
  const plans = (items: MediaLink[]) =>
    items.map((item) => (download ? item : { ...item, url: item.url + "&preview=1" }));
  const pdfs = download
    ? media.pdfs.map((item) => {
        const url = new URL(item.url);
        return url.hostname === "youriguide.com" &&
          url.pathname.includes("/doc/") &&
          url.pathname.endsWith(".pdf")
          ? { ...item, url: "/api/iguide/download?url=" + encodeURIComponent(item.url) }
          : item;
      })
    : [];
  // Separate sources have separate saved orders. Never substitute a provider
  // archive for one of the photographer's two arranged download sizes.
  const downloads: DeliverySourceCandidate[] = download
    ? selectDeliverySources(pixel, {
        pixelFallbackEnabled: true,
        pixelPackageSetComplete: pixel.length === 2,
      })
    : [];
  const edited = gallery.some(p => p.url.startsWith("/api/listing-proof/"));
  if (download && photos.length && !previewOnly) {
    const base = "/api/bookings/" + booking.id + "/iguide-photos?size=";
    downloads.push(
      { source: "iguide", category: "photos", label: edited ? "Listing photos ZIP" : "iGUIDE gallery ZIP", url: base + "gallery" },
      { source: "iguide", category: "photos", label: edited ? "Listing MLS export (provisional)" : "iGUIDE MLS export (provisional)", url: base + "mls" },
    );
  } else if (download && !downloads.length) {
    for (const zip of buildDeliveryLinks(ready, "").filter((item) => item.source === "iguide" && item.slot)) {
      downloads.push({ ...zip, label: "iGUIDE original · " + zip.label });
    }
  }
  return {
    download,
    photos,
    ...(edited && { edited: true }),
    previewOnly,
    cover: download && !edited ? media.cover : photos[0]?.url,
    photoLinks: download ? media.photoLinks : [],
    downloads,
    pdfs,
    videos,
    tours,
    embed,
    floors: { feet: plans(media.floors.feet), metres: plans(media.floors.metres) },
    website: download && website ? "/listings/" + encodeURIComponent(website) : null,
  };
}
export type RealtorMedia = ReturnType<typeof realtorMedia>;
