"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  cleanText,
  createCompanyWorkspaceWithInvitation,
  normalizeCompanySlug,
} from "@/lib/platform/company-setup";
import {
  BETA_INVITE_COOKIE,
  getActiveBetaCompanyInvite,
} from "@/lib/platform/beta-invites";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { companySignInPath } from "@/lib/platform/company-welcome";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface BetaCompanySetupResult {
  ok: boolean;
  error?: string;
}

interface BeginOnboardingResult {
  invitation_id: string;
  organization_id: string;
  email: string;
  auth_provisioning_key: string;
  state: "started" | "resumed";
}

export async function acceptBetaCompanyInvite(
  _previous: BetaCompanySetupResult | null,
  formData: FormData,
): Promise<BetaCompanySetupResult> {
  const cookieStore = await cookies();
  const token = cookieStore.get(BETA_INVITE_COOKIE)?.value ?? "";
  const invite = await getActiveBetaCompanyInvite(token);
  if (!invite || formData.get("invitation_id") !== invite.id) {
    return {
      ok: false,
      error:
        "This invitation changed or is no longer available. Reopen the correct invitation from your inbox.",
    };
  }

  const companyName = cleanText(formData.get("company_name"));
  const slug = normalizeCompanySlug(cleanText(formData.get("slug")));
  const adminName = cleanText(formData.get("admin_name"));
  const primaryColor = cleanText(formData.get("primary_color")) || "#3f7f5f";
  const accentColor = cleanText(formData.get("accent_color")) || "#c9a35b";
  const copyCatalog = formData.get("copy_catalog") === "on";
  if (
    companyName.length < 2 ||
    companyName.length > 80 ||
    adminName.length < 2 ||
    adminName.length > 80
  ) {
    return {
      ok: false,
      error: "Use 2 to 80 characters for both your name and the company name.",
    };
  }
  if (!slug) {
    return {
      ok: false,
      error:
        "Choose a booking handle with letters or numbers, like forest-media.",
    };
  }
  const service = getServiceSupabase();
  const { data: beginData, error: beginError } = await service.rpc(
    "begin_beta_company_onboarding",
    {
      p_token_hash: invite.tokenHash,
      p_admin_name: adminName,
      p_company_name: companyName,
      p_company_slug: slug,
      p_primary_color: primaryColor,
      p_accent_color: accentColor,
      p_copy_catalog: copyCatalog,
      p_source_catalog_organization_id: DEFAULT_ORGANIZATION_ID,
    },
  );
  const begin = parseBeginResult(beginData);
  if (beginError?.code === "23505") {
    return {
      ok: false,
      error:
        "That booking handle is already taken. Choose a different handle and try again.",
    };
  }
  if (
    beginError ||
    !begin ||
    begin.invitation_id !== invite.id ||
    begin.email !== invite.email
  ) {
    return {
      ok: false,
      error: `Company setup could not start safely. Retry the same details or contact support (reference ${invite.id.slice(0, 8)}).`,
    };
  }

  const result = await createCompanyWorkspaceWithInvitation({
    companyName,
    slug,
    adminName,
    adminEmail: invite.email,
    primaryColor,
    accentColor,
    copyCatalog,
    sourceCatalogOrganizationId: DEFAULT_ORGANIZATION_ID,
    invitationId: invite.id,
    organizationId: begin.organization_id,
    authProvisioningKey: begin.auth_provisioning_key,
  });
  if (!result.ok || !result.slug) {
    return {
      ok: false,
      error: `We saved your details but couldn't finish setup. Retry with the same details or contact the person who invited you (reference ${invite.id.slice(0, 8)}).`,
    };
  }

  const { data: authUserId, error: authLookupError } = await service.rpc(
    "find_company_invitation_auth_user",
    { p_invitation_id: invite.id },
  );
  if (authLookupError || typeof authUserId !== "string") {
    return {
      ok: false,
      error: `The workspace was provisioned, but owner verification needs support (reference ${invite.id.slice(0, 8)}). Do not resubmit different company details.`,
    };
  }

  const { data: completed, error: completeError } = await service.rpc(
    "complete_beta_company_onboarding",
    { p_token_hash: invite.tokenHash, p_auth_user_id: authUserId },
  );
  if (completeError || completed !== true) {
    return {
      ok: false,
      error: `The workspace was provisioned, but final confirmation needs support (reference ${invite.id.slice(0, 8)}). Check the owner invitation email and do not resubmit different details.`,
    };
  }

  cookieStore.set(BETA_INVITE_COOKIE, "", {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/beta",
    maxAge: 0,
  });
  // Clearing the cookie re-renders the server page. Keep the next step
  // independent of the now-consumed invite, including on a browser refresh.
  redirect(
    companySignInPath(result.invitationSent ? "created" : "unconfirmed"),
  );
}

function parseBeginResult(value: unknown): BeginOnboardingResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.invitation_id !== "string" ||
    typeof row.organization_id !== "string" ||
    typeof row.email !== "string" ||
    typeof row.auth_provisioning_key !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.auth_provisioning_key) ||
    (row.state !== "started" && row.state !== "resumed")
  ) {
    return null;
  }
  return row as unknown as BeginOnboardingResult;
}
