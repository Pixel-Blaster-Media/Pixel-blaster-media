import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sendPushToProfile } from "@/lib/notifications/push";

type Booking = { id: string; organization_id: string; owner_id: string; property_id: string };
export function scopeOf(b: Booking) {
  return {
    booking_id: b.id,
    organization_id: b.organization_id,
    owner_id: b.owner_id,
    property_id: b.property_id,
  };
}
export async function recordActivity(
  b: Booking,
  actor: "studio" | "realtor" | "system",
  message: string,
  dedupe?: string,
) {
  try {
    const { error } = await getServiceSupabase()
      .from("listing_activity")
      .insert({ ...scopeOf(b), actor, message, dedupe });
    if (error && error.code !== "23505") console.warn("[listing] Could not record activity", error.code);
    return !error;
  } catch {
    return false;
  }
}
export async function alertStudio(b: Booking, title: string, body: string, tab = "delivery") {
  const db = getServiceSupabase();
  const { data } = await db
    .from("organization_members")
    .select("profile_id")
    .eq("organization_id", b.organization_id)
    .in("role", ["owner", "admin"]);
  if (!data?.length) return;
  const { data: people } = await db
    .from("profiles")
    .select("id")
    .eq("organization_id", b.organization_id)
    .in(
      "id",
      data.map((m) => m.profile_id),
    )
    .is("archived_at", null);
  await Promise.allSettled(
    (people ?? []).map((p) =>
      sendPushToProfile(b.organization_id, p.id, {
        title,
        body,
        url: "/admin/bookings/" + b.id + "?tab=" + tab,
        tag: "listing-" + tab + "-" + b.id,
      }),
    ),
  );
}

export const events = {
  open: "Opened the gallery",
  mls: "Requested MLS photos",
  full: "Requested full-size photos",
  gallery: "Requested a photo download",
  plans: "Requested floor plans",
  video: "Requested video",
  kit: "Exported marketing material",
};

export async function realtorEvent(b: Booking, event: keyof typeof events) {
  const bucket = Math.floor(Date.now() / (event === "open" ? 300000 : 10000));
  await recordActivity(b, "realtor", events[event], event + "-" + bucket);
}
