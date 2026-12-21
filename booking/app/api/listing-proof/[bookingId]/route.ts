import sharp from "sharp";
import { readListingEdits, readListingJpeg } from "@/lib/booking/listing-edits";
import { listingPhotos } from "@/lib/booking/iguide-photo-keys";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { deliveryBooking, readDeliveryRows } from "@/lib/booking/delivery-reader";
import { listingMedia } from "@/lib/booking/listing-media";
import { readyMedia } from "@/lib/booking/realtor-media";
import { boundedMediaResponse } from "@/lib/integrations/iguide/bounded-media";
import { proofResponse } from "@/lib/media/proof";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  const missing = () =>
    new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const query = new URL(req.url).searchParams;
  const index = query.get("photo");
  const tag = query.get("edit");
  if (query.size !== 1 || !(index && /^(0|[1-9]\d{0,3})$/.test(index) || tag && /^[a-f0-9]{64}$/.test(tag)))
    return missing();
  try {
    const user = await getCurrentUserResult();
    if (user.kind !== "active" || user.profile.archivedAt) return missing();
    const booking = await deliveryBooking(user.profile, (await params).bookingId);
    if (!booking) return missing();
    const { data, error } = await readDeliveryRows(booking);
    if (error || !data) return missing();
    const media = listingMedia(readyMedia(data, booking), booking);
    const edits = await readListingEdits(booking);
    const { photos } = listingPhotos(booking.id, media, edits);
    const item = tag ? photos.find(p => p.url === "/api/listing-proof/" + booking.id + "?edit=" + tag)
      : photos[Number(index)];
    if (!item) return missing();
    if (item.url.startsWith("/api/listing-proof/")) {
      const edit = edits.find(e => e.id === item.id);
      if (!edit) return missing();
      const bytes = await readListingJpeg(booking, edit);
      const fresh = await deliveryBooking(user.profile, booking.id);
      if (!fresh || fresh.owner_id !== booking.owner_id || fresh.property_id !== booking.property_id ||
          fresh.iguide_id !== booking.iguide_id || fresh.iguide_portal_id !== booking.iguide_portal_id)
        return missing();
      if (!tag || fresh.realtor_media_access !== "download" || booking.realtor_media_access !== "download")
        return await proofResponse(new Response(new Uint8Array(bytes)));
      const preview = await sharp(bytes).rotate().resize(1800, 1400,
        { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
      return new Response(new Uint8Array(preview), {
        headers: {
          "Content-Type": "image/jpeg", "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
          "Content-Security-Policy": "default-src 'none'",
        },
      });
    }
    const url = new URL(item.url);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !/(^|\.)youriguide\.com$/.test(url.hostname)
    )
      return missing();
    const signal = AbortSignal.timeout(12000);
    const source = await fetch(url, { cache: "no-store", redirect: "error", signal });
    if (!source.ok) return missing();
    return await proofResponse(
      await boundedMediaResponse(source, {
        maxBytes: 16 * 1024 * 1024,
        signal,
        allowedTypes: ["image/jpeg", "image/png"],
      }),
    );
  } catch {
    return missing();
  }
}
