import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { HOSTING_ORG, hostingAvailable, streamStatus } from "./video-stream";
import { privateVideo } from "./videos";

// The existing authenticated integration worker checks the small active set.
// The upload grant is valid for six hours. Allow two more for encoding. Older
// transfers can still be checked by an operator from the Videos tab.
export async function completeBookingVideos() {
  if (!hostingAvailable(HOSTING_ORG)) return;
  const service = getServiceSupabase();
  const { data, error } = await service
    .from("booking_video_uploads")
    .select("id,booking_id,stream_uid,actor_id")
    .match({ organization_id: HOSTING_ORG, state: "uploading" })
    .gt("expires_at", new Date(Date.now() - 2 * 60 * 60_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(12);
  if (error) throw new Error("Could not check pending videos.");
  const checks = await Promise.allSettled(
    (data ?? []).map(async (row) => {
      if (!row.stream_uid) return;
      const video = await streamStatus(row.id, row.stream_uid);
      if (video.status !== "ready") return;
      // The same transaction as foreground completion verifies the original
      // operator still belongs to the studio, locks the booking and rejects
      // cancellations, transfers, removals and mismatched files. No send or share.
      const result = await service.rpc("manage_booking_video", {
        p_org: HOSTING_ORG,
        p_actor: row.actor_id,
        p_booking: row.booking_id,
        p_id: row.id,
        p_action: "finish",
        p_input: {
          ...video,
          uid: row.stream_uid,
          url: privateVideo(row.booking_id, row.id),
        },
      });
      if (result.error) throw new Error("Could not finish a video.");
    }),
  );
  if (checks.some((r) => r.status === "rejected"))
    throw new Error("Some videos still need verification.");
}
