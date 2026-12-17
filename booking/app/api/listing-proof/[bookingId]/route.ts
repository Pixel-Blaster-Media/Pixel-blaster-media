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
  if (query.size !== 1 || !index || !/^(0|[1-9]\d{0,3})$/.test(index)) return missing();
  try {
    const user = await getCurrentUserResult();
    if (user.kind !== "active" || user.profile.archivedAt) return missing();
    const booking = await deliveryBooking(user.profile, (await params).bookingId);
    if (!booking) return missing();
    const { data, error } = await readDeliveryRows(booking);
    if (error || !data) return missing();
    const item = listingMedia(readyMedia(data, booking), booking).photos[Number(index)];
    if (!item) return missing();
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
