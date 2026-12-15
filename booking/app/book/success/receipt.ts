import "server-only";
import { loadCompletedWizardReceipt } from "@/lib/booking/wizard-draft";
import { resolvePublicBookingOrganization } from "@/lib/organizations/public-booking";

/** The URL identifies a draft. Only the matching completed cookie is proof. */
export async function verifiedReceipt(draft: unknown, org: unknown) {
  if (typeof draft !== "string" || !/^[0-9a-f-]{36}$/.test(draft) ||
      typeof org !== "string" || !/^[a-z0-9-]{1,60}$/.test(org)) return null;
  const organization = await resolvePublicBookingOrganization(org);
  if (!organization || organization.slug !== org) return null;
  const completed = await loadCompletedWizardReceipt(draft, organization.id);
  if (!completed) return null;
  return { ...completed, query: new URLSearchParams({ org, draft }).toString() };
}
