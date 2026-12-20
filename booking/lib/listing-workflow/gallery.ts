import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { readDeliveryRows, type Viewer } from "@/lib/booking/delivery-reader";
import { readyMedia, type DeliveryBooking } from "@/lib/booking/realtor-media";
import { readListingEdits } from "@/lib/booking/listing-edits";
import { listingPhotos } from "@/lib/booking/iguide-photo-keys";
import { listingMedia } from "@/lib/booking/listing-media";
import { currentPhotos, layoutFor } from "./review";
import { scopeOf } from "./activity";

export async function galleryIds(b: DeliveryBooking, viewer: Viewer, gallery: string) {
  if (gallery === "iguide") {
    const rows = await readDeliveryRows(b);
    if (rows.error) throw Error("Photos unavailable");
    const media = listingMedia(readyMedia(rows.data ?? [], b), b);
    const current = listingPhotos(b.id, media, await readListingEdits(b));
    return current.previewOnly ? [] : current.photos.map((p) => p.id);
  }
  const current = await currentPhotos(b, viewer.userId, viewer.role === "admin");
  return current?.releaseId === gallery ? current.ids : [];
}
function profileAsset(value: string | null, b: DeliveryBooking) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith(
        "/storage/v1/object/public/profile-media/organizations/" +
          b.organization_id +
          "/realtors/" +
          b.owner_id +
          "/",
      ) &&
      url.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export async function marketingKit(b: DeliveryBooking, viewer: Viewer) {
  if (b.realtor_media_access !== "download") throw Error("Download required");
  const db = getServiceSupabase();
  const [agent, preferences, release, guide, listing] = await Promise.all([
    db
      .from("profiles")
      .select("full_name,email,phone,brokerage,profile_photo_url,brokerage_logo_url")
      .eq("id", b.owner_id)
      .eq("organization_id", b.organization_id)
      .is("archived_at", null)
      .single(),
    db
      .from("listing_preferences")
      .select("colour")
      .eq("owner_id", b.owner_id)
      .eq("organization_id", b.organization_id)
      .maybeSingle(),
    currentPhotos(b, viewer.userId, viewer.role === "admin"),
    galleryIds(b, viewer, "iguide"),
    db
      .from("listing_websites")
      .select("headline,feature_bullets")
      .match(scopeOf(b))
      .eq("is_published", true)
      .maybeSingle(),
  ]);
  if (agent.error || !agent.data || preferences.error || listing.error) throw Error("Profile unavailable");
  async function set(gallery: string, ids: string[]) {
    if (!ids.length) return [];
    const [layout, saved] = await Promise.all([
      layoutFor(b, gallery, ids),
      db
        .from("listing_photo_feedback")
        .select("photo_id")
        .match({ ...scopeOf(b), gallery })
        .eq("favourite", true),
    ]);
    if (saved.error) throw Error("Favourites unavailable");
    const picks = new Set(saved.data?.map((row) => row.photo_id));
    // Reuse the approved gallery previews. Making a kit should not open a
    // full ZIP download grant for every thumbnail on each format change.
    function source(id: string) {
      if (gallery === "iguide")
        return "/api/bookings/" + b.id + "/iguide-photos?single=" + encodeURIComponent(id);
      const [sourceId, mode] = id.split(":");
      if (mode)
        return (
          "/api/portal/photo-studio/" +
          b.property_id +
          "/copies?" +
          new URLSearchParams({ bookingId: b.id, sourceId, mode })
        );
      return "/api/photo-finals/" + b.id + "?image=" + sourceId;
    }
    return layout.visible.map((id) => ({
      id,
      gallery,
      favourite: picks.has(id),
      url: source(id),
    }));
  }
  const sets = await Promise.all([release ? set(release.releaseId, release.ids) : [], set("iguide", guide)]);
  const photos = sets.flat();
  const p = agent.data;
  return {
    name: p.full_name || "",
    contact: [p.phone, p.email].filter(Boolean).join("  ·  "),
    brokerage: p.brokerage || "",
    portrait: profileAsset(p.profile_photo_url, b),
    logo: profileAsset(p.brokerage_logo_url, b),
    colour: preferences.data?.colour ?? "#104C4A",
    photos,
    listing: listing.data,
  };
}
export type Kit = Awaited<ReturnType<typeof marketingKit>>;
