import "server-only";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getServiceSupabase } from "@/lib/supabase/server";
import { deliveryBooking } from "./delivery-reader";
import { HOSTING_ORG, playerLocation } from "./video-stream";
import { privateVideo, videoId } from "./videos";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
export const unavailableVideo = () =>
  new Response(
    "This video is unavailable. Ask the studio for an updated link.",
    { status: 404, headers },
  );

type Grant = {
  id: string;
  booking_id: string;
  property_id: string;
  owner_id: string;
  stream_uid: string | null;
};
async function releaseMatches(row: Grant, share?: string) {
  if (!row.stream_uid) return false;
  const { data, error } = await getServiceSupabase()
    .from("deliverables")
    .select("metadata")
    .match({
      id: row.id,
      booking_id: row.booking_id,
      organization_id: HOSTING_ORG,
      property_id: row.property_id,
      source: "manual",
      type: "video",
      external_id: "booking-video:" + row.id,
      url: privateVideo(row.booking_id, row.id),
    })
    .not("ready_at", "is", null)
    .maybeSingle();
  const m = data?.metadata;
  return (
    !error &&
    !!m &&
    typeof m === "object" &&
    !Array.isArray(m) &&
    m.video_source === "stream" &&
    (!share || m.video_share === share)
  );
}

async function personal(bookingId: string, id: string) {
  if (!videoId(id) || !videoId(bookingId)) return;
  const current = await getCurrentUserResult();
  if (
    current.kind !== "active" ||
    current.profile.archivedAt ||
    current.profile.organizationId !== HOSTING_ORG
  )
    return;
  const profile = current.profile;
  if (profile.role === "admin") {
    const admin = await requireAdmin("json");
    if (
      admin.userId !== profile.userId ||
      admin.organizationId !== profile.organizationId
    )
      return;
  }
  const booking = await deliveryBooking(profile, bookingId);
  if (!booking) return;
  const { data, error } = await getServiceSupabase()
    .from("booking_video_uploads")
    .select("id,booking_id,owner_id,property_id,stream_uid")
    .match({
      organization_id: HOSTING_ORG,
      id,
      booking_id: bookingId,
      property_id: booking.property_id,
      owner_id: booking.owner_id,
      state: "ready",
    })
    .maybeSingle();
  if (!error && data && (await releaseMatches(data))) return data.stream_uid;
}

async function shared(key: string) {
  if (!videoId(key)) return;
  const service = getServiceSupabase();
  const { data: video, error } = await service
    .from("booking_video_uploads")
    .select("id,booking_id,owner_id,property_id,stream_uid")
    .match({ organization_id: HOSTING_ORG, state: "ready", share_id: key })
    .maybeSingle();
  if (error || !video) return;
  const scope = { organization_id: HOSTING_ORG, owner_id: video.owner_id };
  const [booking, property, ready] = await Promise.all([
    service
      .from("bookings")
      .select("id")
      .match({
        ...scope,
        id: video.booking_id,
        property_id: video.property_id,
        realtor_media_access: "download",
      })
      .neq("status", "cancelled")
      .maybeSingle(),
    service
      .from("properties")
      .select("id")
      .match({ ...scope, id: video.property_id })
      .maybeSingle(),
    releaseMatches(video, key),
  ]);
  if (
    booking.data &&
    !booking.error &&
    property.data &&
    !property.error &&
    ready
  )
    return video.stream_uid;
}

// A watch page contains no customer data. A public iframe follows a short-lived
// redirect to the player so the Booking app itself keeps its framing protections.
const watch =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="referrer" content="no-referrer"><title>Property video</title><style>body{margin:0;background:#101716}iframe{display:block;width:100%;height:100vh;height:100dvh;border:0}</style></head><body><iframe title="Property video" src="?embed=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></body></html>';

export async function videoResponse(
  request: Request,
  access: { bookingId: string; id: string } | { key: string },
) {
  try {
    const query = new URL(request.url).searchParams;
    const isShared = "key" in access;
    const poster = !isShared && query.get("poster") === "1";
    const autoplay = !isShared && query.get("play") === "1";
    const player = isShared && query.get("embed") === "1";
    if (query.size && (query.size !== 1 || (!poster && !player && !autoplay)))
      return unavailableVideo();
    const uid = isShared
      ? await shared(access.key)
      : await personal(access.bookingId, access.id);
    if (!uid) return unavailableVideo();
    if (isShared && !player)
      return new Response(watch, {
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    const location =
      (await playerLocation(uid, poster)) + (autoplay ? "&autoplay=true" : "");
    return new Response(null, {
      status: 307,
      headers: { ...headers, Location: location },
    });
  } catch {
    return unavailableVideo();
  }
}
