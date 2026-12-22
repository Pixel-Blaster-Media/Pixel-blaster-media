import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin, AdminAccessError } from "@/lib/auth/require-admin";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { deliveryBooking } from "@/lib/booking/delivery-reader";
import {
  validStreamUploadCapability,
  validUploadFingerprint,
} from "@/lib/booking/catalog-upload-policy";
import {
  VIDEO_LIMIT,
  dropboxLink,
  httpsVideoLink,
  privateVideo,
  videoId,
  videoProvider,
} from "@/lib/booking/videos";
import {
  hostingAvailable,
  removeStream,
  reserveStream,
  streamStatus,
  verifyReservation,
} from "@/lib/booking/video-stream";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const send = (data: object, status = 200) =>
  Response.json(data, { status, headers });
const fail = (error: string, status = 400) => send({ error }, status);
const missing = () => fail("This booking or video is unavailable.", 404);
const titleOf = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";

async function manage(request: Request, context: Context) {
  try {
    const { id: booking } = await context.params;
    if (!videoId(booking) || new URL(request.url).search) return missing();
    const admin = await requireAdmin("json");
    const org = admin.organizationId;
    let body: Record<string, unknown> = {};
    if (request.method === "POST") {
      if (!(await finalsRequestSameOrigin(request)))
        return fail("Please reopen Booking and try again.", 403);
      const read = await readBoundedJsonBody(request, 8192);
      if (
        !read.ok ||
        !read.value ||
        typeof read.value !== "object" ||
        Array.isArray(read.value)
      )
        return fail("Invalid request.");
      body = read.value as Record<string, unknown>;
    }
    const { action } = body;
    // The RPC also checks the operator, owner, property, team and booking under lock.
    // Revocation and cleanup are still allowed after cancellation.
    const grant = await deliveryBooking({ ...admin, role: "admin" }, booking);
    const service = getServiceSupabase();
    const scope = { organization_id: org, booking_id: booking };
    if (request.method === "GET") {
      if (!hostingAvailable(org)) return send({ pending: [] });
      // A cancelled shoot can still have a paid copy that needs cleanup.
      const parent =
        grant ??
        (
          await service
            .from("bookings")
            .select("owner_id,property_id")
            .match({ organization_id: org, id: booking, status: "cancelled" })
            .maybeSingle()
        ).data;
      if (!parent) return missing();
      const { data, error } = await service
        .from("booking_video_uploads")
        .select("id,title,state,expires_at")
        .match({
          ...scope,
          property_id: parent.property_id,
          owner_id: parent.owner_id,
        })
        .neq("state", "ready")
        .order("created_at", { ascending: false });
      if (error) return fail("Could not load unfinished videos.", 503);
      return send({ pending: data });
    }
    if (!grant && action !== "remove" && action !== "unshare") return missing();
    const id =
      action === "add" || action === "reserve" ? randomUUID() : body.id;
    if (!videoId(id) || typeof action !== "string")
      return fail("Select a video.");
    async function change(op: string, input: Json = {}) {
      const { error, data } = await service.rpc("manage_booking_video", {
        p_org: org,
        p_actor: admin.userId,
        p_booking: booking,
        p_id: id as string,
        p_action: op,
        p_input: input,
      });
      if (error || !data) throw new Error("Video update failed.");
      return data;
    }
    const updated = () => {
      revalidatePath("/admin/bookings/" + booking);
      return send({ status: "ready" });
    };
    const title = titleOf(body.title);
    if (
      ["add", "rename", "reserve"].includes(action) &&
      (!title || title.length > 100)
    )
      return fail("Use a name between 1 and 100 characters.");
    if (action === "add") {
      const url =
        typeof body.url === "string" && httpsVideoLink(body.url.trim())?.href;
      if (!url || url.length > 2048)
        return fail("Paste a complete HTTPS link.");
      const provider = videoProvider(url);
      const { source } = body;
      let play = false;
      let download = false;
      if (source === "dropbox") {
        const shared = dropboxLink(url);
        if (!shared) return fail("Paste a Dropbox shared file or folder link.");
        download = body.download === true;
        play = body.play === true;
        if (!download && !play)
          return fail("Choose playback, download or both.");
        if (play && !shared.preview)
          return fail(
            "Playback needs a Dropbox link to one MP4. Folders can be downloads.",
          );
      } else if (source === "youtube" || source === "vimeo") {
        if (provider?.provider.toLowerCase() !== source)
          return fail(
            source === "youtube"
              ? "Paste a YouTube video or Shorts link."
              : "Paste a Vimeo video link, including any privacy code.",
          );
        play = true;
      } else if (source === "link") {
        if (provider || dropboxLink(url))
          return fail("Choose the matching video service for this link.");
        play = body.play === true;
        download = !play;
      } else return fail("Choose a video source.");
      const result = await change("add", {
        title,
        url,
        source,
        download,
        kind: play ? "streaming" : "download",
      });
      if (result === "duplicate")
        return fail("This link is already on the booking.", 409);
      return updated();
    }
    if (action === "reserve") {
      if (!grant || !hostingAvailable(org)) return missing();
      const { size, fingerprint } = body;
      if (
        typeof size !== "number" ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > VIDEO_LIMIT ||
        !validUploadFingerprint(fingerprint) ||
        body.type !== "video/mp4"
      )
        return fail("Choose an MP4 up to 5 GB.");
      const session = await change("reserve", { title, size, fingerprint });
      if (session === "busy")
        return fail(
          "Finish or remove an unfinished upload before starting another.",
          409,
        );
      if (!videoId(session)) return missing();
      const match = {
        ...scope,
        id: session,
        owner_id: grant.owner_id,
        property_id: grant.property_id,
      };
      const { data: row, error } = await service
        .from("booking_video_uploads")
        .select("size_bytes,state,stream_uid,upload_url,expires_at")
        .match(match)
        .maybeSingle();
      if (error || !row || row.size_bytes !== size) return missing();
      if (row.state === "ready")
        return fail("This video is already on the booking.", 409);
      if (Date.parse(row.expires_at) <= Date.now())
        return fail(
          "Upload expired. Check its status before removing it and starting again.",
          409,
        );
      let uid = row.stream_uid,
        url = row.upload_url;
      if (id === session && row.state === "reserved") {
        const prepared = await reserveStream(id, size, row.expires_at);
        uid = prepared.uid;
        url = prepared.url;
        const result = await service
          .from("booking_video_uploads")
          .update({ stream_uid: uid, upload_url: url, state: "uploading" })
          .match({ ...match, state: "reserved" })
          .select("id")
          .maybeSingle();
        if (result.error) throw new Error("Could not record upload.");
        if (!result.data) {
          await removeStream(session, uid);
          return missing();
        }
      } else if (row.state !== "uploading") {
        return fail(
          "This upload is still being prepared. If it stays here, remove it and try again.",
          409,
        );
      }
      if (!uid || !validStreamUploadCapability(url)) return missing();
      await verifyReservation(session, uid, row.expires_at);
      return send({ id: session, uploadUrl: url });
    }
    if (action === "finish") {
      if (!grant || !hostingAvailable(org)) return missing();
      const { data: row, error } = await service
        .from("booking_video_uploads")
        .select("state,stream_uid")
        .match({
          ...scope,
          id,
          owner_id: grant.owner_id,
          property_id: grant.property_id,
        })
        .maybeSingle();
      if (error || !row?.stream_uid) return missing();
      if (row.state === "ready") return updated();
      if (row.state !== "uploading") return missing();
      const current = await streamStatus(id, row.stream_uid);
      if (current.status !== "ready") return send({ status: current.status });
      await change("finish", {
        ...current,
        uid: row.stream_uid,
        url: privateVideo(booking, id),
      });
      return updated();
    }
    if (action === "remove") {
      if ((await change("remove")) === "removing") {
        const match = { ...scope, id, state: "removing" as const };
        try {
          const { data: row, error } = await service
            .from("booking_video_uploads")
            .select("stream_uid")
            .match(match)
            .maybeSingle();
          if (error) throw new Error();
          if (row?.stream_uid) await removeStream(id, row.stream_uid);
          const removed = await service
            .from("booking_video_uploads")
            .delete()
            .match(match);
          if (removed.error) throw new Error();
        } catch {
          revalidatePath("/admin/bookings/" + booking);
          return fail(
            "Removed from delivery. Retry cleanup to delete the hosted copy.",
            503,
          );
        }
      }
      return updated();
    }
    if (
      !["main", "rename", "share", "unshare", "website", "hide"].includes(
        action,
      )
    )
      return fail("Invalid video action.");
    await change(action, action === "rename" ? { title } : {});
    return updated();
  } catch (error) {
    if (error instanceof AdminAccessError)
      return fail(
        "Please sign in to your studio again.",
        error.kind === "unauthenticated" ? 401 : 403,
      );
    return fail(
      "Could not confirm the change. Check the booking before trying again.",
      503,
    );
  }
}
export { manage as GET, manage as POST };
