import "server-only";
import { createHash } from "node:crypto";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { getServerSupabase } from "@/lib/supabase/server";
import { deliveryBooking, readDeliveryRows } from "@/lib/booking/delivery-reader";
import { readDownloadLayout } from "@/lib/booking/download-layout";
import { keyedPhotos } from "@/lib/booking/iguide-photo-keys";
import { readyMedia } from "@/lib/booking/realtor-media";
import { listingMedia } from "@/lib/booking/listing-media";
import { activeAdmin } from "@/lib/listing-workflow/review";
import { iguideTrial, type IGuideTrial } from "./iguide-trial";
import { canUseStudioQuota } from "./pilot";

export async function resolveIGuideSource(trial: IGuideTrial) {
  const auth = await getCurrentUserResult();
  if (
    auth.kind !== "active" ||
    auth.profile.archivedAt ||
    auth.profile.role !== "admin" ||
    auth.profile.userId !== trial.userId ||
    auth.profile.organizationId !== trial.organizationId
  )
    return null;
  const { organizationId, userId, bookingId } = trial;
  const actor = { organizationId, userId, iguideBooking: bookingId };
  if (!canUseStudioQuota(actor) || iguideTrial()?.galleryDigest !== trial.galleryDigest)
    return null;
  const viewer = { organizationId, userId, role: "admin" as const };
  const supabase = await getServerSupabase();
  const [jwt, booking] = await Promise.all([
    supabase.auth.getClaims(),
    deliveryBooking(viewer, bookingId),
    activeAdmin(organizationId, userId),
  ]);
  const session = jwt.data?.claims?.session_id;
  if (
    jwt.error ||
    jwt.data?.claims?.sub !== userId ||
    typeof session !== "string" ||
    !session ||
    !booking ||
    booking.id !== bookingId ||
    booking.organization_id !== organizationId ||
    booking.owner_id !== trial.ownerId ||
    booking.property_id !== trial.propertyId ||
    booking.iguide_portal_id !== trial.portalId ||
    !booking.iguide_id ||
    booking.realtor_media_access !== "download"
  )
    return null;
  const [rows, layout] = await Promise.all([
    readDeliveryRows(booking),
    readDownloadLayout(booking, "iguide", AbortSignal.timeout(5000)),
  ]);
  if (rows.error || !rows.data) return null;
  const gallery = readyMedia(rows.data, booking).filter(
    (row) => row.source === "iguide" && row.type === "photo_gallery",
  );
  const row = gallery[0];
  const meta = row?.metadata;
  if (
    gallery.length !== 1 ||
    row.id !== trial.deliveryId ||
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta) ||
    meta.manual_entry === true ||
    meta.alias !== booking.iguide_id ||
    meta.portal_id !== trial.portalId ||
    meta.photo_source !== "gallery" ||
    !Array.isArray(meta.image_urls) ||
    meta.image_urls.length > 1000 ||
    !meta.image_urls.length ||
    !meta.image_urls.every(
      (url) =>
        typeof url === "string" &&
        url.startsWith("https://youriguide.com/" + booking.iguide_id + "/") &&
        !/[?#\\\s]/.test(url) &&
        /\.jpe?g$/i.test(url),
    ) ||
    createHash("sha256").update(meta.image_urls.join("\n")).digest("hex") !== trial.galleryDigest
  )
    return null;
  const media = listingMedia(gallery, booking);
  if (media.previewOnly || media.photos.length !== meta.image_urls.length) return null;
  const ids = keyedPhotos(media.photos)
    .filter((item) => !layout.hidden.includes(item.id))
    .map((item) => item.id);
  if (!ids.length) return null;
  return { actor, viewer, session, ids };
}
