import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

import { requireAdmin } from "@/lib/auth/require-admin";
import { randomUUID } from "node:crypto";
import { sealQuickBooks } from "@/lib/integrations/quickbooks/token-store";
import { canadianCompany } from "@/lib/integrations/quickbooks/canada";
import { createQBOTransport } from "@/lib/integrations/quickbooks/transport";
import { apiBaseUrl, exchangeCodeForTokens } from "@/lib/integrations/quickbooks/oauth";
import { quickBooksOAuthStateMatchesAdmin } from "@/lib/integrations/quickbooks/oauth-state";
import { getQuickBooksConnectConfiguration } from "@/lib/integrations/quickbooks/connect-config";
import { getServiceSupabase } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function returnToSettings(url: URL) {
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

const STATE_COOKIE = "qbo_oauth_state";

type MutableCookieStore = {
  get(name: string): { value: string } | undefined;
  delete(name: string): void;
};

/**
 * Intuit redirects the admin back here after consent. Params:
 *   - ?code=...      — one-time authorization code
 *   - ?state=...     — echo of our CSRF token (matches cookie)
 *   - ?realmId=...   — the QB company id
 *
 * We:
 *   1. Validate state against the cookie we set when the admin
 *      initiated the flow.
 *   2. Exchange the code for access + refresh tokens.
 *   3. Upsert the singleton `quickbooks_connection` row.
 *   4. Redirect back to the integrations settings page with a flash.
 */
export async function GET(request: NextRequest) {
  // Must be admin — no anon / realtor QB connections.
  const admin = await requireAdmin();

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const realmId = url.searchParams.get("realmId");
  const errorParam = url.searchParams.get("error");

  const config = getQuickBooksConnectConfiguration(process.env, admin.organizationId);
  const settingsUrl = new URL(
    "/admin/settings/integrations#quickbooks",
    config.ok ? config.redirectUri : url.origin,
  );

  const cookieStore = (await cookies()) as unknown as MutableCookieStore;
  const expectedState = cookieStore.get(STATE_COOKIE)?.value;
  if (!state || !expectedState || expectedState !== state) {
    settingsUrl.searchParams.set("qbo_error", "state_mismatch");
    return returnToSettings(settingsUrl);
  }

  // Burn the state cookie before handling either success or denial so it
  // cannot be replayed.
  cookieStore.delete(STATE_COOKIE);

  if (!quickBooksOAuthStateMatchesAdmin(state, admin.userId, admin.organizationId)) {
    settingsUrl.searchParams.set("qbo_error", "state_context_mismatch");
    return returnToSettings(settingsUrl);
  }

  if (errorParam) {
    settingsUrl.searchParams.set(
      "qbo_error",
      errorParam === "access_denied" ? "access_denied" : "authorization_failed",
    );
    return returnToSettings(settingsUrl);
  }

  if (
    !code ||
    !realmId ||
    !/^[0-9]{1,64}$/.test(realmId) ||
    url.searchParams.getAll("realmId").length !== 1 ||
    url.searchParams.getAll("code").length !== 1 ||
    url.searchParams.getAll("state").length !== 1
  ) {
    settingsUrl.searchParams.set("qbo_error", "missing_params");
    return returnToSettings(settingsUrl);
  }

  if (!config.ok) {
    settingsUrl.searchParams.set("qbo_error", config.code);
    return returnToSettings(settingsUrl);
  }

  let tokens;
  try {
    tokens = await exchangeCodeForTokens({
      code,
      redirectUri: config.redirectUri,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    });
  } catch {
    console.error("[qbo.callback] token exchange failed");
    settingsUrl.searchParams.set("qbo_error", "token_exchange_failed");
    return returnToSettings(settingsUrl);
  }

  let companyName: string;
  try {
    companyName = await canadianCompany({
      realmId,
      request: createQBOTransport({
        base: apiBaseUrl(config.environment),
        realmId,
        accessToken: tokens.access_token,
      }),
    });
  } catch {
    settingsUrl.searchParams.set("qbo_error", "company_verification");
    return returnToSettings(settingsUrl);
  }

  let sealed;
  try {
    sealed = sealQuickBooks(config, admin.organizationId, {
      realmId, refreshToken: tokens.refresh_token, accessToken: tokens.access_token,
    });
  } catch {
    settingsUrl.searchParams.set("qbo_error", "persist_failed");
    return returnToSettings(settingsUrl);
  }
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

  const supabase = getServiceSupabase();
  const { error } = await supabase.from("quickbooks_connection").upsert(
    {
      organization_id: admin.organizationId,
      environment: config.environment,
      ...sealed,
      access_token_expires_at: expiresAt,
      connected_by: admin.userId,
      connected_at: new Date().toISOString(),
      company_name: companyName,
      // Never inherit billing permission across authorizations.
      invoice_mode: "paused",
      default_item_id: null,
      taxable_code: null,
      untaxed_code: null,
      tax_percent: null,
      token_version: randomUUID(),
      refresh_until: null,
    },
    { onConflict: "organization_id" },
  );

  if (error) {
    console.error("[qbo.callback] persist failed");
    settingsUrl.searchParams.set("qbo_error", "persist_failed");
    return returnToSettings(settingsUrl);
  }

  settingsUrl.searchParams.set("qbo_connected", "1");
  return returnToSettings(settingsUrl);
}
