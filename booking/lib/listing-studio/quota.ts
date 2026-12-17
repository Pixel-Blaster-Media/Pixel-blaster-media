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
): Promise<QuotaResult> {
  if (kind !== "photo" && kind !== "copy") return "unavailable";
  try {
    for (let index = 1; index <= LISTING_STUDIO_CAP[kind]; index++) {
      const outcome = await claim(index);
      if (outcome === "created") return "ok";
      if (outcome !== "occupied") return "unavailable";
    }
    return "limited";
  } catch {
    return "unavailable";
  }
}
