import { keyedPhotos } from "./iguide-photo-keys";
import { buildDeliveryLinks, type DeliveryLinkInput } from "./delivery-links";
import { currentListingRow, listingMedia, type MediaLink } from "./listing-media";
import { selectDeliverySources, type DeliverySourceCandidate } from "./delivery-source-policy";
import { iguideEmbedUrl, parseIGuideAlias } from "@/lib/integrations/iguide/parse-id";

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
) {
  const ready = readyMedia(rows, booking);
  const media = listingMedia(ready, booking);
  const download = booking.realtor_media_access === "download" && booking.status !== "cancelled";
  const publicTour = media.tours.find((t) => parseIGuideAlias(t.url) === booking.iguide_id);
  const embed = publicTour && booking.iguide_id ? iguideEmbedUrl(booking.iguide_id) : null;
  const tours = download ? media.tours : [];
  const videos = media.videos
    .filter((v) => download || streaming(v))
    .map((v) => ({ ...v, streaming: streaming(v) }));
  const photos = keyedPhotos(media.photos).map((photo, index) =>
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
  const zips = download
    ? buildDeliveryLinks(ready, "").filter((item) => item.source === "iguide" && item.slot)
    : [];
  const downloads = download
    ? selectDeliverySources([...zips, ...pixel], {
        pixelFallbackEnabled: true,
        pixelPackageSetComplete: pixel.length === 2,
      })
    : [];
  return {
    download,
    photos,
    previewOnly: media.previewOnly,
    cover: download ? media.cover : photos[0]?.url,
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
