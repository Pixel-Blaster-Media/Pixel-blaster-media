import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { privateStore } from "@/lib/integrations/lightroom/storage";
import { localId, type Plan } from "@/lib/integrations/lightroom/sync";
import type { DeliveryBooking } from "./realtor-media";

type Booking = Pick<DeliveryBooking, "id" | "organization_id" | "property_id" | "owner_id" | "status">;
export type ListingEdit = {
  id: string;
  original: string | null;
  asset: string;
  version: string;
  actor: string;
};

// Only after the booking has been authorized. A published choice survives
// Adobe reconnects, unflagging and subsequent edits. Never send this row to the browser.
export async function readListingEdits(b: Booking): Promise<ListingEdit[]> {
  if (b.organization_id !== DEFAULT_ORGANIZATION_ID || b.status === "cancelled") return [];
  const { data, error } = await getServiceSupabase().from("booking_lightroom_jobs")
    .select("actor_id,state")
    .match({ organization_id: b.organization_id, booking_id: b.id, property_id: b.property_id, owner_id: b.owner_id })
    .maybeSingle();
  if (error) throw Error("Cannot verify listing edits");
  if (!data) return [];
  const state = data.state as unknown as Plan;
  if (state.listingPicks === undefined) return [];
  if (!["iguide", "fotello", "uploads"].includes(state.studio ?? "") || !Array.isArray(state.listingPicks) || state.listingPicks.length > 100 ||
      new Set(state.listingPicks.map(p => p.asset)).size !== state.listingPicks.length)
    throw Error("Invalid listing edits");
  return state.listingPicks.map(({ asset, version, replace }) => {
    const item = state.items.find(i => i.id === asset);
    const original = state.studio === "iguide" && item ? item.source : null;
    if (!item || !localId(version) || typeof replace !== "boolean" || !/^[a-f0-9]{32}$/.test(asset) ||
        (original !== null && !/^[a-f0-9]{32}$/.test(original)) || (replace && !original))
      throw Error("Invalid listing photo");
    return { id: replace && original ? original : asset, asset, version, original, actor: data.actor_id };
  });
}

// Never resolve a raw version from a browser. Check the persisted choice again after I/O.
export async function readListingJpeg(b: Booking, edit: ListingEdit) {
  const store = await privateStore({
    scope: { bookingId: b.id, organizationId: b.organization_id, propertyId: b.property_id },
    ownerId: b.owner_id,
    actorId: edit.actor,
  });
  const bytes = await store.pick(edit.version, edit.asset);
  if (!(await readListingEdits(b)).some(p => p.id === edit.id && p.actor === edit.actor &&
    p.version === edit.version && p.asset === edit.asset)) throw Error("Listing photo changed");
  return bytes;
}
