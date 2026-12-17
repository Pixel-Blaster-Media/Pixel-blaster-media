import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { boundedFinalsJson, finalsJson } from "@/lib/media/finals/http";
import { UUID } from "@/lib/media/finals/manifest";
import { resolveDeliveryGallery } from "@/lib/media/photo-studio/gallery-scope";
import { parseSelection } from "@/lib/media/photo-studio/request";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const missing = () => finalsJson({ error: "Reopen the listing to check staging access." }, 404);
const conflict = () => finalsJson({ error: "The gallery or request has changed. Refresh the listing." }, 409);

async function handle(req: Request, { params }: { params: Promise<{ propertyId: string }> }) {
  const { propertyId } = await params;
  const query = new URL(req.url).searchParams;
  const bookingId = query.get("bookingId");
  const releaseId = query.get("releaseId");
  if (query.size !== 2 || !bookingId || !releaseId || !UUID.test(releaseId)) return missing();
  try {
    if (req.method === "POST" && !(await finalsRequestSameOrigin(req)))
      return finalsJson({ error: "Same-origin request required." }, 403);
    const body = req.method === "POST" ? await boundedFinalsJson(req).catch(() => null) : null;
    const gallery = await resolveDeliveryGallery(propertyId, bookingId);
    if (!gallery || gallery.scope.releaseId !== releaseId || (!gallery.operator && !gallery.requests))
      return missing();
    const { organizationId } = gallery.scope;
    const booking={id:bookingId,organization_id:organizationId,property_id:propertyId,owner_id:gallery.ownerId};
    const db = getServiceSupabase().from("listing_staging_requests");
    if (req.method === "GET") {
      const { data, error } = await db
        .select("id,source_ids,room,style,status")
        .eq("organization_id", organizationId)
        .eq("owner_id", gallery.ownerId)
        .eq("property_id", propertyId)
        .eq("booking_id", bookingId)
        .eq("release_id", releaseId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return finalsJson({ request: null });
      const selection = parseSelection(
        { ids: data.source_ids, room: data.room, style: data.style },
        gallery.sourceIds,
      );
      if (!selection) return conflict();
      return finalsJson({ request: { ...selection, id: data.id, status: data.status } });
    }
    if (gallery.operator) {
      if (
        !body ||
        Object.keys(body).sort().join(",") !== "id,status" ||
        typeof body.id !== "string" ||
        !UUID.test(body.id) ||
        (body.status !== "completed" && body.status !== "declined")
      )
        return conflict();
      const { data, error } = await db
        .update({ status: body.status, resolved_at: new Date().toISOString() })
        .eq("organization_id", organizationId)
        .eq("owner_id", gallery.ownerId)
        .eq("property_id", propertyId)
        .eq("booking_id", bookingId)
        .eq("release_id", releaseId)
        .eq("id", body.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (error || !data) return conflict();
      const {recordActivity}=await import("@/lib/listing-workflow/activity");
      await recordActivity(booking,"studio","Staging request "+body.status);
      return finalsJson({ ok: true });
    }
    const selection = parseSelection(body, gallery.sourceIds);
    if (!selection) return finalsJson({ error: "Select one photo or 3–5 angles of the same room." }, 400);
    const {layoutFor}=await import("@/lib/listing-workflow/review");
    const {visible}=await layoutFor(booking,gallery.scope.releaseId,gallery.sourceIds);
    if(!selection.ids.every(id=>visible.includes(id)))return conflict();
    const { error } = await db.insert({
      organization_id: organizationId,
      booking_id: bookingId,
      property_id: propertyId,
      owner_id: gallery.ownerId,
      release_id: releaseId,
      source_ids: selection.ids,
      room: selection.room,
      style: selection.style,
    });
    if (error) return conflict();
    const {recordActivity,alertStudio}=await import("@/lib/listing-workflow/activity");
    const detail=selection.room+" · "+selection.style+" · "+selection.ids.length+" photo"+(selection.ids.length===1?"":"s");
    await recordActivity(booking,"realtor","Staging requested · "+detail);
    await alertStudio(booking,"Staging requested",detail,"media").catch(()=>{});
    return finalsJson({ ok: true }, 201);
  } catch {
    return finalsJson({ error: "Staging requests are temporarily unavailable." }, 503);
  }
}
export const GET = handle;
export const POST = handle;
