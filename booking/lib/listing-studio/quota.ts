export const LISTING_STUDIO_CAP = { photo: 10, copy: 30 } as const;
export type StudioKind = keyof typeof LISTING_STUDIO_CAP;
export type StudioIdentity = { organizationId: string; userId: string };
export type QuotaResult = "ok" | "limited" | "unavailable";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function pilotIncludes(allowlist: string | undefined, identity: StudioIdentity): boolean {
  const { organizationId, userId } = identity;
  if (!UUID.test(organizationId) || !UUID.test(userId) || !allowlist || allowlist.length > 8192) return false;
  const target = `${organizationId}:${userId}`.toLowerCase();
  return allowlist.split(",").some((entry) => entry.trim().toLowerCase() === target);
}

/** Each success consumes a durable, create-only slot, even if the provider later fails.
 * An ambiguous storage response fails closed, so it can never buy an extra generation. */
export async function claimStudioSlot(
  kind: StudioKind,
  claim: (index: number) => Promise<"created" | "occupied">,
  minimumAvailable = 1,
): Promise<QuotaResult> {
  if (kind !== "photo" && kind !== "copy") return "unavailable";
  const limit = LISTING_STUDIO_CAP[kind];
  if (!Number.isSafeInteger(minimumAvailable) || minimumAvailable < 1 || minimumAvailable > limit) return "unavailable";
  try {
    // Markers are immutable, non-expiring and always filled in order. A room
    // of five can start at slot 6 of 10 but never slot 7. This consumes only
    // the first attempt and remains valid if a concurrent claim wins the race.
    for (let index = 1; index <= limit - minimumAvailable + 1; index++) {
      const outcome = await claim(index);
      if (outcome === "created") return "ok";
      if (outcome !== "occupied") return "unavailable";
    }
    return "limited";
  } catch {
    return "unavailable";
  }
}

/** A bounded, read-only balance for the gallery. Never authorize a charge
 * from this snapshot. Reject gaps, truncated results and unknown markers. */
export function remainingPhotoCredits(prefix: string, keys: readonly (string | undefined)[], truncated: boolean | undefined) {
  if (truncated !== false || keys.length > LISTING_STUDIO_CAP.photo) return null;
  const seen = new Set(keys);
  for (let i = 1; i <= keys.length; i++) if (!seen.has(prefix + i)) return null;
  return LISTING_STUDIO_CAP.photo - keys.length;
}
