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
  source?: "fotello" | "device";
};

export type Addition = {
  asset: string;
  version: string;
  source: "fotello" | "device";
  receipt: string | null;
};

export function photoOperator(admin: { organizationId: string; userId: string }) {
  // The photographer can reuse the studio's designated operator ID. No
  // Adobe credentials, connection, sync setting or job required.
  const operator = process.env.STUDIO_PHOTO_OPERATOR_ID ?? process.env.LIGHTROOM_OPERATOR_ID;
  return admin.organizationId === DEFAULT_ORGANIZATION_ID && localId(operator) && admin.userId === operator;
}

export function canAddPhotos(admin: { organizationId: string; userId: string }, status: string) {
  return photoOperator(admin) && ["confirmed", "shot", "editing"].includes(status);
}

export function additions(value: unknown): Addition[] {
  if (!Array.isArray(value) || value.length > 1000 || new Set(value.map(p => p?.asset)).size !== value.length)
    throw Error("Invalid listing photos");
  return value.map(({ asset, version, source, receipt }) => {
    if (typeof asset !== "string" || !/^[a-f0-9]{32}$/.test(asset) || !localId(version) ||
      !(source === "device" && receipt === null ||
        source === "fotello" && typeof receipt === "string" && /^[a-f0-9]{64}$/.test(receipt)))
      throw Error("Invalid listing photo");
    return { asset, version, source, receipt };
  });
}

// Gallery readers only load the published references. The private queue
// stays out of listings, delivery reviews, proofs and archives.
export async function readAddedPhotos(b: Booking): Promise<ListingEdit[]> {
  if (b.organization_id !== DEFAULT_ORGANIZATION_ID || b.status === "cancelled") return [];
  const { data, error } = await getServiceSupabase().from("booking_listing_photos")
    .select("actor_id,published")
    .match({ organization_id: b.organization_id, booking_id: b.id, property_id: b.property_id, owner_id: b.owner_id })
    .maybeSingle();
  if (error) throw Error("Cannot verify listing photos");
  if (!data) return [];
  if (!localId(data.actor_id)) throw Error("Invalid listing photo owner");
  return additions(data.published).map(({ asset, version, source }) => ({
    id: asset, original: null, asset, version, actor: data.actor_id, source,
  }));
}

// Only after the booking has been authorized. A published choice survives
// Adobe reconnects, unflagging and subsequent edits. Never send this row to the browser.
export async function readListingEdits(b: Booking): Promise<ListingEdit[]> {
  const [picks, photos] = await Promise.all([readLightroomPicks(b), readAddedPhotos(b)]);
  return [...picks, ...photos];
}

export async function readLightroomPicks(b: Booking): Promise<ListingEdit[]> {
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
