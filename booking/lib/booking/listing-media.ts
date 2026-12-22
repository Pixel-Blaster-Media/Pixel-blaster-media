import type { Json } from "@/lib/supabase/database.types";
import { iguideEmbedUrl, parseIGuideAlias } from "@/lib/integrations/iguide/parse-id";
import { metadataString, type DeliveryLinkInput } from "./delivery-links";

type ListingRow = DeliveryLinkInput & { ready_at: string | null; thumbnail_url: string | null };
type Booking = { iguide_portal_id: string | null; iguide_id: string | null };
export type MediaLink = { url: string; label: string };
export type PlanUnit = "feet" | "metres";
export type ListingMedia = ReturnType<typeof listingMedia>;
export type IGuidePhotoOffer = { batch: string; count: number };

function object(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function currentListingRow(row: ListingRow, booking: Booking) {
  if (row.source !== "iguide") return true;
  const meta = object(row.metadata);
  if (meta.portal_id && meta.portal_id !== booking.iguide_portal_id) return false;
  if (meta.manual_entry === true) {
    // Old overrides have no portal_id. A relink must retire both sizes, even
    // when only one URL in the pair belongs to the previous shoot.
    const links = [row.url, metadataString(meta, "mls_photo_zip_url"), metadataString(meta, "high_res_photo_zip_url")];
    return !!booking.iguide_id && links.every((url) => !url || parseIGuideAlias(url) === booking.iguide_id);
  }
  const alias = metadataString(row.metadata, "alias") ?? parseIGuideAlias(row.url);
  if (booking.iguide_id && alias) return booking.iguide_id === alias;
  return Boolean(meta.portal_id && meta.portal_id === booking.iguide_portal_id);
}

function trusted(value: unknown, provider = true) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (provider && (url.port || !/(^|\.)youriguide\.com$/i.test(url.hostname))) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function add(links: MediaLink[], label: string, url: string | null) {
  if (url && !links.some((item) => item.url === url)) links.push({ label, url });
}

function galleryUrl(value: unknown, booking: Booking) {
  const url = trusted(value);
  if (!url || /\.(zip|pdf|mp4)(\?|$)|\/doc\/floor_/i.test(url)) return null;
  if (new URL(url).hostname === "youriguide.com" && booking.iguide_id &&
      parseIGuideAlias(url) !== booking.iguide_id) return null;
  return url;
}

// Admin only. Count usable individual images with the same URL and tour
// checks as the gallery. Never pass a pending provider row to the client.
export function pendingIGuidePhotos(
  rows: (ListingRow & { external_id: string | null })[],
  booking: Booking & { id: string; status: string },
): IGuidePhotoOffer | null {
  if (booking.status === "cancelled" || !booking.iguide_id) return null;
  const row = rows.find(item => item.source === "iguide" && item.type === "photo_gallery"
    && item.external_id === booking.id + ":iguide-photos" && item.ready_at === null);
  if (!row) return null;
  const meta = object(row.metadata);
  const batch = metadataString(meta, "pbm_photo_batch");
  if (!batch || meta.manual_entry === true || meta.alias !== booking.iguide_id || (meta.portal_id ?? null) !== booking.iguide_portal_id ||
      meta.photo_source !== "gallery" || !Array.isArray(meta.image_urls) || !meta.image_urls.length) return null;
  const photos = new Set<string>();
  for (const value of meta.image_urls) {
    const url = galleryUrl(value, booking);
    if (!url || /\/doc\/(front\.image|embed_preview|floor-page|floorplan)/i.test(url)) return null;
    photos.add(url);
  }
  return photos.size === meta.image_urls.length ? { batch, count: photos.size } : null;
}

// Each tab reads only the assets that were actually supplied. Delivery's
// legacy convenience links are not evidence that a file exists.
export function listingMedia(rows: ListingRow[], booking: Booking) {
  const pictures: MediaLink[] = [],
    previews: MediaLink[] = [],
    tours: MediaLink[] = [];
  const pdfs: MediaLink[] = [],
    videos: MediaLink[] = [],
    photoLinks: MediaLink[] = [];
  const floors: Record<PlanUnit, MediaLink[]> = { feet: [], metres: [] };
  let cover: string | null = null;
  let tourEmbed: string | null = null;
  let received = false;
  let appendIGuide = false;
  let packageType: string | null = null;
  for (const row of rows) {
    if (!row.ready_at || row.source === "fotello" || !currentListingRow(row, booking)) continue;
    const meta = object(row.metadata);
    const label = metadataString(row.metadata, "delivery_label");
    if (row.source !== "iguide") {
      const url = trusted(row.url, false);
      if (row.type === "video" || row.type === "aerial") add(videos, label ?? "Video", url);
      if (row.type === "photo_gallery") add(photoLinks, label ?? "Photo gallery", url);
      if (row.type === "virtual_tour") add(tours, label ?? "Virtual tour", url);
      if (row.type === "floor_plan") add(pdfs, label ?? "Floor plan", url);
      continue;
    }
    if (meta.manual_entry === true) continue;
    received = true;
    packageType ??= metadataString(row.metadata, "iguide_type");
    const asset = (value: unknown) => {
      const url = trusted(value);
      return url && (!booking.iguide_id || parseIGuideAlias(url) === booking.iguide_id)
        ? url
        : null;
    };
    if (row.type === "virtual_tour") {
      const branded = asset(meta.branded_url) ?? asset(row.url);
      const alias = branded && parseIGuideAlias(branded);
      if (alias && (!booking.iguide_id || booking.iguide_id === alias)) tourEmbed ??= iguideEmbedUrl(alias);
      add(tours, "Branded tour", branded);
      add(tours, "Unbranded tour", asset(meta.unbranded_url));
      cover = asset(row.thumbnail_url);
    }
    if (row.type === "photo_gallery" && Array.isArray(meta.image_urls)) {
      if (meta.pbm_photo_batch) appendIGuide = true;
      const gallery = meta.photo_source === "gallery" || meta.source_api === "reso_autofill";
      for (const value of meta.image_urls) {
        const url = galleryUrl(value, booking);
        if (!url) continue;
        const file = new URL(url).pathname.split("/").pop() ?? "";
        const preview =
          !gallery && (meta.photo_source === "preview" || /front\.image|embed_preview/i.test(file));
        if (preview) {
          if (!/embed_preview/i.test(file)) add(previews, "Gallery preview", asset(url));
        } else {
          add(
            pictures,
            file.match(/\.(avif|jpe?g|png|webp)$/i) ? file : "Photo " + (pictures.length + 1),
            url,
          );
        }
      }
    }
    if (row.type === "floor_plan") {
      add(pdfs, "PDF · Feet", asset(meta.pdf_imperial));
      add(pdfs, "PDF · Metres", asset(meta.pdf_metric));
      add(pdfs, "Floor plan", asset(meta.floor_url));
      for (const unit of ["feet", "metres"] as const) {
        const list = unit === "feet" ? meta.jpg_imperial : meta.jpg_metric;
        if (!Array.isArray(list)) continue;
        for (const entry of list) {
          const floor = object(entry);
          const url = asset(floor.url);
          if (!url) continue;
          const parsed = new URL(url);
          if (
            parsed.hostname !== "youriguide.com" ||
            !/\/doc\/floor_[^/]+\.jpe?g$/i.test(parsed.pathname)
          )
            continue;
          const title = metadataString(floor, "floorName") ?? "Floor " + (floors[unit].length + 1);
          add(
            floors[unit],
            title,
            "/api/iguide/download?url=" + encodeURIComponent(parsed.origin + parsed.pathname),
          );
        }
      }
    }
  }
  return {
    ...(appendIGuide && { appendIGuide: true }),
    photos: pictures.length ? pictures : previews,
    previewOnly: !pictures.length && previews.length > 0,
    cover: cover ?? pictures[0]?.url ?? null,
    pdfs,
    floors,
    tours,
    tourEmbed,
    videos,
    photoLinks,
    received,
    packageType,
  };
}
