import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { readDeliveryRows } from "@/lib/booking/delivery-reader";
import { readAddedPhotos, readLightroomPicks } from "@/lib/booking/listing-edits";
import { readDownloadLayout } from "@/lib/booking/download-layout";
import { readyMedia } from "@/lib/booking/realtor-media";
import { keyedPhotos } from "@/lib/booking/iguide-photo-keys";
import { listingMedia } from "@/lib/booking/listing-media";
import { loadPhoto } from "@/lib/booking/iguide-download";
import { reconcile, visiblePhotos } from "@/lib/media/gallery-layout";
import { check } from "./client";
import { validate } from "./media";
import type { Identity } from "./storage";
export { privateStore, bucketName } from "./storage";

async function currentBooking({ scope, ownerId }: Identity) {
  const { data: b, error } = await getServiceSupabase().from("bookings")
    .select("id,organization_id,property_id,owner_id,status,realtor_media_access,allow_staging_requests,iguide_id,iguide_portal_id")
    .match({ organization_id: scope.organizationId, property_id: scope.propertyId, id: scope.bookingId, owner_id: ownerId })
    .in("status", ["confirmed", "shot", "editing"]).maybeSingle();
  check(!error && b, "changed");
  return b;
}

export async function checkGalleryCapacity(identity: Identity, additions: number, direct = false) {
  const b = await currentBooking(identity);
  const rows = await readDeliveryRows(b);
  check(!rows.error && rows.data);
  const media = listingMedia(readyMedia(rows.data, b), b);
  const other = direct ? await readLightroomPicks(b) : await readAddedPhotos(b);
  const copies = other.filter(photo => photo.id !== photo.original).length;
  check((media.previewOnly ? 0 : media.photos.length) + additions + copies <= 1000, "size");
}

// The worker distinguishes hidden, already-linked items from a revoked gallery.
// Only visible originals can ever start an import.
export async function sourceGallery(identity: Identity) {
  const empty = { ids: [] as string[], visible: [] as ReturnType<typeof keyedPhotos> };
  const b = await currentBooking(identity);
  if (b.realtor_media_access !== "download" || (!b.iguide_id && !b.iguide_portal_id)) return empty;
  const rows = await readDeliveryRows(b);
  check(!rows.error && rows.data);
  const media = listingMedia(readyMedia(rows.data, b), b);
  if (media.previewOnly || !media.photos.length) return empty;
  const photos = keyedPhotos(media.photos);
  const layout = await readDownloadLayout(b, "iguide", AbortSignal.timeout(8000));
  const ids = photos.map(p => p.id);
  return { ids, visible: visiblePhotos(photos, reconcile(layout, ids)) };
}

export async function galleryFor(identity: Identity) {
  return (await sourceGallery(identity)).visible;
}

export async function galleryPhoto(identity: Identity, id: string) {
  const find = async () => (await galleryFor(identity)).find((p) => p.id === id);
  const photo = await find();
  check(photo, "changed");
  const bytes = await validate(await loadPhoto(photo.url, false, AbortSignal.timeout(17000)));
  check(await find(), "changed");
  return bytes;
}
