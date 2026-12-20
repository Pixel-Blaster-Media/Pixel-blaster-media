import {recordActivity} from "@/lib/listing-workflow/activity";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { deliveryBooking, readDeliveryRows } from "@/lib/booking/delivery-reader";
import { readyMedia } from "@/lib/booking/realtor-media";
import { readListingEdits } from "@/lib/booking/listing-edits";
import { listingPhotos } from "@/lib/booking/iguide-photo-keys";
import { listingMedia } from "@/lib/booking/listing-media";
import { boundedFinalsJson, finalsJson } from "@/lib/media/finals/http";
import { UUID } from "@/lib/media/finals/manifest";
import { validLayout } from "@/lib/media/gallery-layout";
import { resolveDeliveryGallery } from "@/lib/media/photo-studio/gallery-scope";
import { galleryCopyConfigured, getGalleryCopyRuntime } from "@/lib/media/photo-studio/gallery-r2";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const missing = () => finalsJson({ error: "This gallery is unavailable." }, 404);
const changed = () =>
  finalsJson({ error: "Someone saved a new layout. Load their changes before editing again." }, 409);
const invalid = () => finalsJson({ error: "Check your photo selection." }, 400);

async function handle(req: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  const query = new URL(req.url).searchParams;
  const gallery = query.get("gallery");
  const { bookingId } = await params;
  if (!UUID.test(bookingId) || query.size !== 1 || !gallery || (gallery !== "iguide" && !UUID.test(gallery)))
    return missing();
  try {
    if (req.method === "POST" && !(await finalsRequestSameOrigin(req)))
      return finalsJson({ error: "Same-origin request required." }, 403);
    const auth = await getCurrentUserResult();
    if (auth.kind !== "active" || auth.profile.archivedAt) return missing();
    const booking = await deliveryBooking(auth.profile, bookingId);
    if (!booking) return missing();
    const scope = {
      booking_id: booking.id,
      organization_id: booking.organization_id,
      property_id: booking.property_id,
      owner_id: booking.owner_id,
      gallery,
    };
    const table = getServiceSupabase().from("listing_gallery_layouts");
    // A refresh only reads presentation IDs. Media permissions and the current
    // release remain independently enforced by the actual delivery routes.
    if (req.method === "GET") {
      const { data, error } = await table.select("photo_order,hidden,revision").match(scope).maybeSingle();
      if (error) throw error;
      return finalsJson({
        order: data?.photo_order ?? [],
        hidden: data?.hidden ?? [],
        revision: data?.revision ?? null,
      });
    }
    const body = await boundedFinalsJson(req, 96 * 1024).catch(() => null);
    if (!body || Object.keys(body).sort().join(",") !== "hidden,order,revision") return invalid();
    const { revision, order, hidden } = body;
    if (
      !(revision === null || (typeof revision === "string" && UUID.test(revision))) ||
      !Array.isArray(order) ||
      !Array.isArray(hidden) ||
      !order.length ||
      order.length > 1000 ||
      !validLayout({ order, hidden }, order) ||
      order.some((id) => typeof id !== "string" || id.length > 48)
    )
      return invalid();

    let ids: string[];
    if (gallery === "iguide") {
      const { data, error } = await readDeliveryRows(booking);
      if (error || !data) throw Error();
      const media = listingMedia(readyMedia(data, booking), booking);
      ids = listingPhotos(booking.id, media, await readListingEdits(booking)).photos.map(p => p.id);
    } else {
      const release = await resolveDeliveryGallery(booking.property_id, booking.id);
      if (
        !release ||
        release.scope.releaseId !== gallery ||
        release.scope.actorId !== auth.profile.userId ||
        release.scope.organizationId !== booking.organization_id ||
        release.ownerId !== booking.owner_id
      )
        return missing();
      const copies = galleryCopyConfigured()
        ? await getGalleryCopyRuntime().list(release.scope, release.sourceIds)
        : [];
      ids = [...release.sourceIds, ...copies.map((copy) => copy.sourceId + ":" + copy.mode)];
    }
    if (!validLayout({ order, hidden }, ids))
      return finalsJson({ error: "The photos changed. Refresh the listing and try again." }, 412);

    // Insert once. Later writes must match exactly the revision the editor saw.
    const patch = { photo_order: order, hidden };
    const write =
      revision === null
        ? table.insert({ ...scope, ...patch })
        : table.update(patch).match(scope).eq("revision", revision);
    const { data, error } = await write.select("revision").maybeSingle();
    if (error?.code === "23505" || (!error && !data)) return changed();
    if (error || !data) throw Error();
    await recordActivity(booking,auth.profile.role==="admin"?"studio":"realtor",
      "Gallery layout saved · "+(order.length-hidden.length)+" visible · "+hidden.length+" hidden");
    return finalsJson({ order, hidden, revision: data.revision });
  } catch {
    return finalsJson({ error: "Couldn’t reach the shared gallery. Try again." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
