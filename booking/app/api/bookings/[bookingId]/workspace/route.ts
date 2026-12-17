import { randomUUID } from "node:crypto";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { deliveryBooking } from "@/lib/booking/delivery-reader";
import { getServiceSupabase } from "@/lib/supabase/server";
import { UUID } from "@/lib/media/finals/manifest";
import { boundedFinalsJson, finalsJson } from "@/lib/media/finals/http";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { alertStudio, recordActivity, scopeOf, realtorEvent, events } from "@/lib/listing-workflow/activity";
import { galleryIds, marketingKit } from "@/lib/listing-workflow/gallery";
import { activeAdmin, layoutFor } from "@/lib/listing-workflow/review";
import { stagingRequest } from "@/lib/media/photo-studio/iguide-staging";
import { PHOTO_STUDIO_STYLES } from "@/lib/media/photo-studio/options";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const missing = () => finalsJson({ error: "Reopen the listing to check access." }, 404);
const conflict = () => finalsJson({ error: "This photo changed. Refresh before trying again." }, 409);
const invalid = () => finalsJson({ error: "Check your request." }, 400);
const fields = "photo_id,favourite,note,status,revision";
async function handle(req: Request, context: { params: Promise<{ bookingId: string }> }) {
  try {
    const { bookingId } = await context.params;
    const post = req.method === "POST";
    if (post && !(await finalsRequestSameOrigin(req)))
      return finalsJson({ error: "Same-origin request required." }, 403);
    const auth = await getCurrentUserResult();
    if (auth.kind !== "active" || auth.profile.archivedAt) return missing();
    const b = await deliveryBooking(auth.profile, bookingId);
    if (!b) return missing();
    const staff = auth.profile.role === "admin",
      download = b.realtor_media_access === "download";
    if (staff && !(await activeAdmin(b.organization_id, auth.profile.userId).catch(() => null)))
      return missing();
    const db = getServiceSupabase(),
      scope = scopeOf(b);
    const query = new URL(req.url).searchParams;
    const body = post ? await boundedFinalsJson(req, 4096).catch(() => null) : null;
    if (post && !body) return invalid();
    const prefs = { organization_id: b.organization_id, owner_id: b.owner_id };
    if (!query.size && body) {
      if (staff) return missing();
      if (body.action === "event") {
        if (
          typeof body.event !== "string" ||
          !Object.hasOwn(events, body.event) ||
          (body.event !== "open" && !download)
        )
          return invalid();
        await realtorEvent(b, body.event as keyof typeof events);
        return finalsJson({ ok: true });
      }
      const value =
        body.action === "colour" &&
        download &&
        typeof body.value === "string" &&
        /^#[a-fA-F0-9]{6}$/.test(body.value)
          ? { colour: body.value }
          : body.action === "style" &&
              b.allow_staging_requests &&
              typeof body.value === "string" &&
              PHOTO_STUDIO_STYLES.some((s) => s === body.value)
            ? { style: body.value }
            : null;
      if (!value) return invalid();
      const result = await db
        .from("listing_preferences")
        .upsert({ ...prefs, ...value }, { onConflict: "organization_id,owner_id" });
      if (result.error) throw result.error;
      return finalsJson({ ok: true });
    }
    if (!post && query.size === 1 && query.get("view") === "kit") {
      if (!download) return missing();
      return finalsJson(await marketingKit(b, auth.profile));
    }
    const gallery = query.get("gallery");
    if (query.size !== 1 || !gallery || (gallery !== "iguide" && !UUID.test(gallery))) return missing();
    const ids = await galleryIds(b, auth.profile, gallery);
    if (!ids.length) return missing();
    const filter = { ...scope, gallery };
    const table = () => db.from("listing_photo_feedback");
    if (!body) {
      const [feedback, pref] = await Promise.all([
        table().select(fields).match(filter).limit(1000),
        db.from("listing_preferences").select("style").match(prefs).maybeSingle(),
      ]);
      if (feedback.error || pref.error) throw Error();
      return finalsJson({
        rows: feedback.data.filter((row) => ids.includes(row.photo_id)),
        style: pref.data?.style ?? null,
      });
    }
    const { action, photo, revision, value } = body;
    if (
      typeof photo !== "string" ||
      !ids.includes(photo) ||
      !(revision === null || (typeof revision === "string" && UUID.test(revision)))
    )
      return conflict();
    const { visible } = await layoutFor(b, gallery, ids);
    if (!staff && !visible.includes(photo)) return conflict();
    const key = { ...filter, photo_id: photo };
    const patch = { revision: randomUUID(), updated_at: new Date().toISOString() };
    // Requests go to the photographer as a single open edit, never to an AI provider.
    const request = action === "stage" && gallery === "iguide" && b.allow_staging_requests && !staff
      ? stagingRequest(value)?.note
      : action === "note" && typeof value === "string" ? value.trim() : "";
    let write;
    if (staff) {
      if (!revision || action !== "resolve" || (value !== "completed" && value !== "declined"))
        return invalid();
      write = table()
        .update({ ...patch, status: value })
        .match({ ...key, revision, status: "open" });
    } else if (action === "favourite" && typeof value === "boolean") {
      write = revision
        ? table()
            .update({ ...patch, favourite: value })
            .match({ ...key, revision })
        : table().insert({ ...key, favourite: value });
    } else if (request && request.length <= 600) {
      const update = { ...patch, note: request, status: "open" as const };
      write = revision
        ? table()
            .update(update)
            .match({ ...key, revision })
            .or("status.is.null,status.neq.open")
        : table().insert({ ...key, ...update });
    } else return invalid();
    const saved = await write.select(fields).maybeSingle();
    if (saved.error || !saved.data) return conflict();
    if (action !== "favourite") {
      const number = visible.indexOf(photo) + 1;
      const label =
        (gallery === "iguide" ? "iGUIDE" : "Gallery") +
        (number ? " · Photo " + String(number).padStart(3, "0") + " at the time" : " · Hidden photo");
      await recordActivity(
        b,
        staff ? "studio" : "realtor",
        (staff ? "Edit request " + value : "Edit requested") + " · " + label,
      );
      if (!staff)
        await alertStudio(b, "Photo edit requested", b.properties.street_address, "media").catch(() => {});
    }
    return finalsJson({ row: saved.data });
  } catch {
    return finalsJson({ error: "Couldn’t reach this listing. Refresh to try again." }, 503);
  }
}
export const GET = handle;
export const POST = handle;
