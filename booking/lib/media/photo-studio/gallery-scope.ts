import "server-only";
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { listingStudioApprovedGallery } from "@/lib/listing-studio/client-rollout";
import { isListingStudioPilot } from "@/lib/listing-studio/pilot";
import { getServerSupabase } from "@/lib/supabase/server";
import { common, currentFinals, currentFinalsDto, finalObjectResponse } from "@/lib/media/finals/application";
import { createProductionFinalsRuntime } from "@/lib/media/finals/production";
import { createFinalsApplicationDatabase } from "@/lib/media/finals/rpc-adapter";
import { packageRpc } from "@/lib/media/finals/package-runtime";
import { UUID } from "@/lib/media/finals/manifest";
import { galleryCopyConfigured } from "./gallery-r2";
import type { StudioGallery } from "./gallery-access";

export async function authorizeStudioProperty(propertyId: string) {
  if (!UUID.test(propertyId)) return null;
  const identity = await getCurrentUserResult();
  if (identity.kind !== "active" || identity.profile.archivedAt || identity.profile.role !== "admin")
    return null;
  const { userId, organizationId } = identity.profile;
  if (!isListingStudioPilot({ userId, organizationId })) return null;
  const supabase = await getServerSupabase();
  const { data, error } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return error || !data ? null : { userId, organizationId };
}

type DeliveryGallery = StudioGallery & {
  operator: boolean;
  ownerId: string;
  viewOnly: boolean;
  requests: boolean;
};

// Read access to delivered copies must survive switching off paid editing.
// No caller can supply a role, account, release ID or storage prefix.
export async function resolveDeliveryGallery(
  propertyId: string,
  bookingId: string,
): Promise<DeliveryGallery | null> {
  if (!UUID.test(propertyId) || !UUID.test(bookingId)) return null;
  const auth = await getCurrentUserResult();
  if (auth.kind !== "active" || auth.profile.archivedAt) return null;
  const { userId, organizationId, role } = auth.profile;
  const operator = role === "admin";
  const scope = { organizationId, bookingId, propertyId };
  const supabase = await getServerSupabase();
  const jwt = await supabase.auth.getClaims();
  const sessionId = jwt.data?.claims?.session_id;
  if (jwt.error || jwt.data?.claims?.sub !== userId || typeof sessionId !== "string" || !UUID.test(sessionId))
    return null;
  const { data, error } = await supabase
    .from("bookings")
    .select("id,status,owner_id,realtor_media_access,allow_staging_requests,properties(owner_id)")
    .eq("id", bookingId)
    .eq("organization_id", organizationId)
    .eq("property_id", propertyId)
    .maybeSingle<{
      owner_id: string;
      status: string;
      realtor_media_access: string;
      allow_staging_requests: boolean;
      properties: { owner_id: string } | null;
    }>();
  if (
    error ||
    !data ||
    data.status === "cancelled" ||
    !data.owner_id ||
    data.properties?.owner_id !== data.owner_id ||
    (!operator && data.owner_id !== userId)
  )
    return null;
  const identity = { actorId: userId, operator, scope };
  const config = await createProductionFinalsRuntime(identity);
  if (!config) return null;
  const finals = { ...config, db: createFinalsApplicationDatabase(config.db) };
  await packageRpc(finals.db, "photo_finals_access", { ...common(identity), p_operator: operator });
  const current = await currentFinals(finals, identity);
  const gallery = currentFinalsDto(current, identity).gallery;
  if (!gallery) return null;
  const sourceIds = gallery.items.map((i) => i.id);
  return {
    operator,
    ownerId: data.owner_id,
    viewOnly: data.realtor_media_access !== "download",
    requests: data.allow_staging_requests === true,
    scope: { ...scope, actorId: userId, releaseId: gallery.releaseId },
    sessionId,
    sourceIds,
    async readSource(id) {
      if (!operator || !sourceIds.includes(id)) return null;
      return finalObjectResponse(finals, identity, current, new URLSearchParams({ image: id }));
    },
  };
}

export async function resolveStudioGallery(
  propertyId: string,
  bookingId: string,
): Promise<StudioGallery | null> {
  const principal = await authorizeStudioProperty(propertyId);
  if (!principal || !listingStudioApprovedGallery({ ...principal, bookingId, propertyId })) return null;
  const gallery = await resolveDeliveryGallery(propertyId, bookingId);
  return gallery?.operator &&
    gallery.scope.actorId === principal.userId &&
    gallery.scope.organizationId === principal.organizationId
    ? gallery
    : null;
}

export async function resolveCopyGallery(propertyId: string, bookingId: string) {
  return galleryCopyConfigured() ? resolveStudioGallery(propertyId, bookingId) : null;
}
