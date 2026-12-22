import "server-only";
import { getServerSupabase, getServiceSupabase } from "@/lib/supabase/server";
import { UUID } from "@/lib/media/finals/manifest";
import type { DeliveryBooking, DeliveryRow } from "./realtor-media";

export type Viewer = { userId: string; organizationId: string; role: "admin" | "realtor" };

export async function deliveryBooking(viewer: Viewer, bookingId: string) {
  const read = await deliveryBookingReader(viewer, bookingId);
  return read();
}

// A ZIP stream can finish after Next's request cookie scope has ended. Bind
// the viewer's RLS client now, but issue a fresh booking query on every read.
export async function deliveryBookingReader(viewer: Viewer, bookingId: string) {
  if (!UUID.test(bookingId)) return async () => null;
  const db = await getServerSupabase();
  return () => readBooking(db, viewer, bookingId);
}

async function readBooking(
  db: Awaited<ReturnType<typeof getServerSupabase>>,
  viewer: Viewer,
  bookingId: string,
) {
  const { data, error } = await db
    .from("bookings")
    .select(
      "id,owner_id,organization_id,property_id,status,realtor_media_access,allow_staging_requests,unit_number,iguide_id,iguide_portal_id,properties(id,owner_id,street_address,city,postal_code)",
    )
    .eq("organization_id", viewer.organizationId)
    .eq("id", bookingId)
    .maybeSingle<
      DeliveryBooking & {
        unit_number: string | null;
        properties: {
          id: string;
          owner_id: string;
          street_address: string;
          city: string | null;
          postal_code: string | null;
        } | null;
      }
    >();
  if (error) throw new Error("Could not check the booking.");
  if (
    !data ||
    data.status === "cancelled" ||
    !data.properties ||
    data.properties.id !== data.property_id ||
    data.properties.owner_id !== data.owner_id ||
    (viewer.role !== "admin" && data.owner_id !== viewer.userId)
  )
    return null;
  return { ...data, properties: data.properties };
}

// Only after the user-scoped read above. Raw provider rows are never passed to
// a client component. Proofs must be readable even when direct RLS reads are off.
export async function readDeliveryRows(booking: DeliveryBooking) {
  return getServiceSupabase()
    .from("deliverables")
    .select("id,booking_id,type,source,url,thumbnail_url,metadata,ready_at")
    .eq("organization_id", booking.organization_id)
    .eq("property_id", booking.property_id)
    .eq("booking_id", booking.id)
    .not("ready_at", "is", null)
    .neq("source", "fotello")
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .returns<DeliveryRow[]>();
}
