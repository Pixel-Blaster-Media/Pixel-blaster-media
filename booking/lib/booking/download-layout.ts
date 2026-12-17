import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { UUID } from "@/lib/media/finals/manifest";
import { validLayout, type SavedLayout } from "@/lib/media/gallery-layout";
import type { DeliveryBooking } from "./realtor-media";

type Booking = Pick<DeliveryBooking, "id" | "organization_id" | "property_id" | "owner_id">;

// Only call after an authorized booking read. Missing rows mean original
// order. Query failures and malformed rows must never mean "show everything".
export async function readDownloadLayout(
  booking: Booking,
  gallery: string,
  signal: AbortSignal,
): Promise<SavedLayout> {
  const { data, error } = await getServiceSupabase()
    .from("listing_gallery_layouts")
    .select("photo_order,hidden,revision")
    .match({
      booking_id: booking.id,
      organization_id: booking.organization_id,
      property_id: booking.property_id,
      owner_id: booking.owner_id,
      gallery,
    })
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { order: [], hidden: [], revision: null };
  const value = { order: data.photo_order, hidden: data.hidden, revision: data.revision };
  if (!UUID.test(value.revision) || !validLayout(value, value.order)) throw Error("Invalid gallery");
  return value;
}

export async function verifyDownload(
  booking: Booking,
  gallery: string,
  layout: SavedLayout,
  signal: AbortSignal,
) {
  const { data, error } = await getServiceSupabase()
    .from("bookings")
    .select("id")
    .match({
      id: booking.id,
      organization_id: booking.organization_id,
      property_id: booking.property_id,
      owner_id: booking.owner_id,
      realtor_media_access: "download",
    })
    .neq("status", "cancelled")
    .abortSignal(signal)
    .maybeSingle();
  if (error || !data || (await readDownloadLayout(booking, gallery, signal)).revision !== layout.revision)
    throw Error("Gallery or permissions changed");
}
