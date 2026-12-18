import { listingStudioApprovedGallery } from "./client-rollout";
import { pilotIncludes, type StudioIdentity } from "./quota";

// A separate approval for an exact iGUIDE delivery. This does not enable Finals,
// authorize private uploads, grant a save receipt or expand access to realtors.
export type IGuideTrial = StudioIdentity & {
  bookingId: string;
  propertyId: string;
  ownerId: string;
  portalId: string;
  deliveryId: string;
  galleryDigest: string;
  expiresAt: string;
};

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function iguideTrial(
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): IGuideTrial | null {
  const key = env.LISTING_STUDIO_IGUIDE_GATEWAY_KEY;
  const json = env.LISTING_STUDIO_IGUIDE_TRIAL;
  if (
    env.VERCEL_ENV !== "production" ||
    !key ||
    key.length < 24 ||
    key.length > 512 ||
    !/^vck_[a-zA-Z0-9_-]+$/.test(key) ||
    [env.OPENAI_API_KEY, env.AI_GATEWAY_API_KEY, env.LISTING_STUDIO_CLIENT_OPENAI_API_KEY].some(
      (x) => x?.trim() === key,
    ) ||
    !json ||
    json.length > 2048
  )
    return null;
  try {
    const scope: IGuideTrial = JSON.parse(json);
    if (
      !scope ||
      typeof scope !== "object" ||
      Object.keys(scope).sort().join(",") !==
        "bookingId,deliveryId,expiresAt,galleryDigest,organizationId,ownerId,portalId,propertyId,userId" ||
      Object.values(scope).some((value) => typeof value !== "string") ||
      ![scope.ownerId, scope.deliveryId, scope.userId].every((id) => uuid.test(id)) ||
      !/^ig[A-Za-z0-9]{4,32}$/.test(scope.portalId) ||
      !/^[0-9a-f]{64}$/.test(scope.galleryDigest) ||
      !listingStudioApprovedGallery(scope, env) ||
      !pilotIncludes(env.LISTING_STUDIO_PILOT_USERS, scope) ||
      env.LISTING_STUDIO_PILOT_USERS !== scope.organizationId + ":" + scope.userId
    )
      return null;
    const end = Date.parse(scope.expiresAt);
    return end > now && end <= now + 30 * 86400000 ? scope : null;
  } catch {
    return null;
  }
}
