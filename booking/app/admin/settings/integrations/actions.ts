"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/require-admin";
import {
  clearCredentialFields,
  getCredential,
  getCredentialSource,
  saveCredentials,
} from "@/lib/integrations/credentials";
import {
  filterIntegrationCredentialFieldNames,
  filterIntegrationCredentialFields,
  isIntegrationCredentialProvider,
} from "@/lib/integrations/credential-policy";
import { sendEmail } from "@/lib/email/resend";
import {
  listIGuides,
  testPortalCredentials,
} from "@/lib/integrations/iguide/portal-client";
import {
  buildAuthorizeUrl as buildGoogleAuthorizeUrl,
  revokeToken as revokeGoogleToken,
} from "@/lib/integrations/google-calendar/oauth";
import { buildGoogleCalendarOAuthState } from "@/lib/integrations/google-calendar/oauth-state";
import {
  googleCalendarCanonicalConnectPageUri,
  googleCalendarRedirectUri,
} from "@/lib/integrations/google-calendar/redirect-uri";
import {
  deleteGoogleCalendarConnection,
  getGoogleCalendarClient,
  getGoogleCalendarConnection,
  GoogleCalendarError,
} from "@/lib/integrations/google-calendar/client";
import { getQBClient } from "@/lib/integrations/quickbooks/client";
import { canadianCatalog, mappingMatches, type BillingMode } from "@/lib/integrations/quickbooks/canada";
import { openQuickBooks } from "@/lib/integrations/quickbooks/token-store";
import { buildAuthorizeUrl, revokeQuickBooksToken } from "@/lib/integrations/quickbooks/oauth";
import { buildQuickBooksOAuthState } from "@/lib/integrations/quickbooks/oauth-state";
import { getQuickBooksConnectConfiguration } from "@/lib/integrations/quickbooks/connect-config";
import { getServiceSupabase } from "@/lib/supabase/server";

const STATE_COOKIE = "qbo_oauth_state";
const GOOGLE_STATE_COOKIE = "google_oauth_state";

type MutableCookieStore = {
  set(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: "lax";
      path: string;
      maxAge: number;
    },
  ): void;
};

/**
 * Kick off the QuickBooks OAuth consent flow.
 *
 * We mint a CSRF token, drop it in a short-lived cookie, and redirect
 * the admin to Intuit's consent page. The callback route validates the
 * returned `state` against this cookie.
 */
export async function startQuickBooksConnect(): Promise<void> {
  const admin = await requireAdmin();

  const config = getQuickBooksConnectConfiguration(process.env, admin.organizationId);
  if (!config.ok) {
    redirect(`/admin/settings/integrations?qbo_error=${config.code}#quickbooks`);
  }

  const state = buildQuickBooksOAuthState(
    admin.userId,
    admin.organizationId,
  );
  const cookieStore = (await cookies()) as unknown as MutableCookieStore;
  cookieStore.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60, // 10 min — long enough to complete consent, short enough to be safe
  });

  const authUrl = buildAuthorizeUrl({
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    state,
  });
  redirect(authUrl);
}

// Remove locally even if Intuit is down. Never claim remote revocation on a failed request.
export async function disconnectQuickBooks(): Promise<void> {
  const admin = await requireAdmin();
  const { data, error } = await getServiceSupabase().from("quickbooks_connection")
    .delete().eq("organization_id", admin.organizationId)
    .select("organization_id,realm_id,refresh_token,environment")
    .maybeSingle<{ organization_id: string; realm_id: string; refresh_token: string; environment: string }>();
  revalidatePath("/admin/settings/integrations");
  if (error) redirect("/admin/settings/integrations?qbo_error=disconnect_failed#quickbooks");
  if (!data) return;
  const config = getQuickBooksConnectConfiguration(process.env, admin.organizationId);
  try {
    if (!config.ok || data.environment !== config.environment) throw new Error();
    await revokeQuickBooksToken(openQuickBooks(config, data).refreshToken, config.clientId, config.clientSecret);
  } catch {
    redirect("/admin/settings/integrations?qbo_error=disconnected_locally#quickbooks");
  }
}

/**
 * Send a diagnostic email via the Resend wrapper. Returns the exact
 * outcome the wrapper reports — success ids, skip reasons, or the raw
 * Resend error — so the admin can paste it into chat and diagnose
 * without ever sharing the API key.
 */
export async function sendTestEmail(
  to: string,
): Promise<{
  ok: boolean;
  skipped?: boolean;
  id?: string;
  error?: string;
  /** What the server saw in env — helps when "skipped" is the answer. */
  config: {
    resendApiKeyPresent: boolean;
    emailFrom: string | null;
  };
}> {
  const admin = await requireAdmin();

  const trimmed = to.trim();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return {
      ok: false,
      error: "Enter a valid email address.",
      config: {
        resendApiKeyPresent: !!(await getCredential(
          "resend",
          "api_key",
          "RESEND_API_KEY",
          admin.organizationId,
        )),
        emailFrom: process.env.EMAIL_FROM ?? null,
      },
    };
  }

  const res = await sendEmail({
    to: trimmed,
    subject: "Pixel Blaster — test email",
    organizationId: admin.organizationId,
    html: `
      <!doctype html>
      <html><body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0b0f10;color:#e8eef0;padding:32px">
        <h1 style="color:#fff;margin:0 0 12px">It works.</h1>
        <p>This is a test email from your Pixel Blaster booking admin.</p>
        <p>If you got this, Resend is wired up correctly.</p>
        <p style="color:#8a979c;font-size:12px;margin-top:24px">Sent ${new Date().toISOString()}</p>
      </body></html>
    `,
  });

  return {
    ...res,
    config: {
      resendApiKeyPresent: !!(await getCredential(
        "resend",
        "api_key",
        "RESEND_API_KEY",
        admin.organizationId,
      )),
      emailFrom: process.env.EMAIL_FROM ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// Generic per-provider credential save / clear actions, used by the
// per-integration forms on the page. Validates every field passed in is
// in the provider's allowlist so the form can't be coaxed into writing
// arbitrary keys.
// ---------------------------------------------------------------------------

export async function saveIntegrationCredentials(
  provider: string,
  rawFields: Record<string, string>,
): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  if (!isIntegrationCredentialProvider(provider)) {
    return { ok: false, error: `Unknown provider "${provider}".` };
  }

  const fields = filterIntegrationCredentialFields(provider, rawFields);
  if (provider === "iguide" && fields.webhook_secret) {
    fields.webhook_secret = normalizeIGuideWebhookSecret(fields.webhook_secret);
  }

  if (Object.keys(fields).length === 0) {
    return { ok: false, error: "No valid fields to save." };
  }

  const result = await saveCredentials(
    provider,
    fields,
    admin.userId,
    admin.organizationId,
  );
  if (!result.ok) return result;
  revalidatePath("/admin/settings/integrations");
  return { ok: true };
}

export async function clearIntegrationCredentials(
  provider: string,
  fields: string[],
): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  if (!isIntegrationCredentialProvider(provider)) {
    return { ok: false, error: `Unknown provider "${provider}".` };
  }
  const valid = filterIntegrationCredentialFieldNames(provider, fields);
  if (valid.length === 0) {
    return { ok: false, error: "Nothing valid to clear." };
  }
  const result = await clearCredentialFields(
    provider,
    valid,
    admin.organizationId,
  );
  if (!result.ok) return result;
  revalidatePath("/admin/settings/integrations");
  return { ok: true };
}

export async function testIGuideCredentials(): Promise<{
  ok: boolean;
  error?: string;
  appIdLast4?: string;
  portalList?: "available" | "permission_needed" | "unavailable";
  portalTourCount?: number;
}> {
  const admin = await requireAdmin();
  const scope = {
    organizationId: admin.organizationId,
  };
  const result = await testPortalCredentials(scope);
  if (!result.ok || !result.data?.appId) {
    return {
      ok: false,
      error:
        result.error ??
        "iGUIDE did not accept the saved App ID and App Token.",
    };
  }
  const portalList = await listIGuides(scope);
  return {
    ok: true,
    appIdLast4: result.data.appId.slice(-4),
    portalList: portalList.ok
      ? "available"
      : portalList.status === 401 || portalList.status === 403
        ? "permission_needed"
        : "unavailable",
    portalTourCount: portalList.ok ? portalList.data?.length ?? 0 : undefined,
  };
}

export async function testOpenAICredentials(): Promise<{
  ok: boolean;
  error?: string;
  model?: string;
  source: "company" | "platform" | "none";
}> {
  const admin = await requireAdmin();
  const apiKey = await getCredential(
    "openai",
    "api_key",
    "OPENAI_API_KEY",
    admin.organizationId,
  );
  const model =
    (await getCredential(
      "openai",
      "model",
      "OPENAI_ASSISTANT_MODEL",
      admin.organizationId,
    )) ||
    process.env.OPENAI_MODEL ||
    "gpt-5.4-mini";

  if (!apiKey) {
    return {
      ok: false,
      error: "No OpenAI API key is saved for this company and no platform fallback is configured.",
      source: "none",
    };
  }

  const source =
    (await getCredentialSource(
      "openai",
      "api_key",
      "OPENAI_API_KEY",
      admin.organizationId,
    )).source === "db"
      ? "company"
      : "platform";

  try {
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input: "Reply with exactly: ok",
        max_output_tokens: 20,
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      return {
        ok: false,
        error: `OpenAI rejected the test (${res.status}). ${body.slice(0, 220)}`,
        model,
        source,
      };
    }

    return { ok: true, model, source };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "OpenAI test failed.",
      model,
      source,
    };
  }
}

function normalizeIGuideWebhookSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    return url.searchParams.get("secret")?.trim() || trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Kick off the Google Calendar OAuth consent flow. Same pattern as the
 * QuickBooks connect action: mint a CSRF token, drop it in a short-lived
 * cookie, redirect to Google's consent screen. The callback route
 * validates the echoed state against the cookie.
 */
export async function startGoogleCalendarConnect(): Promise<void> {
  const admin = await requireAdmin();

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;

  if (!clientId || !appUrl) {
    throw new Error(
      "GOOGLE_CLIENT_ID and NEXT_PUBLIC_APP_URL must be set before connecting.",
    );
  }

  const redirectUri = googleCalendarRedirectUri(
    appUrl,
    process.env.GOOGLE_CALENDAR_REDIRECT_URI,
  );
  const requestHeaders = await headers();
  const requestHost =
    requestHeaders.get("host") ?? requestHeaders.get("x-forwarded-host");
  const requestOrigin = requestHeaders.get("origin");
  const requestReferer = requestHeaders.get("referer");
  const canonicalConnectPage = googleCalendarCanonicalConnectPageUri(
    appUrl,
    requestHost,
    requestOrigin,
    requestReferer,
  );
  if (canonicalConnectPage) redirect(canonicalConnectPage);

  const state = buildGoogleCalendarOAuthState(
    admin.userId,
    admin.organizationId,
  );
  const cookieStore = (await cookies()) as unknown as MutableCookieStore;
  cookieStore.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60,
  });

  const authUrl = buildGoogleAuthorizeUrl({ clientId, redirectUri, state });
  redirect(authUrl);
}

/**
 * Disconnect wipes the row. Best-effort call to Google's revoke endpoint
 * so the refresh token is invalidated on Google's side too — any cached
 * access tokens stop working immediately.
 */
export async function disconnectGoogleCalendar(): Promise<void> {
  const admin = await requireAdmin();
  const conn = await getGoogleCalendarConnection({
    organizationId: admin.organizationId,
  });
  if (conn?.refresh_token) {
    await revokeGoogleToken(conn.refresh_token);
  }

  await deleteGoogleCalendarConnection({ organizationId: admin.organizationId });
  revalidatePath("/admin/settings/integrations");
}

export async function addExternalGoogleCalendarSource(
  formData: FormData,
): Promise<void> {
  const admin = await requireAdmin();
  const name = String(formData.get("display_name") ?? "").trim();
  const calendarId = String(formData.get("calendar_id") ?? "").trim();
  const showOnAdmin = formData.get("show_on_admin_calendar") === "on";
  const blockAvailability = formData.get("block_availability") === "on";

  if (!calendarId) return;

  const primary = await getGoogleCalendarConnection({
    organizationId: admin.organizationId,
  });
  if (!primary) return;

  const supabase = getServiceSupabase();
  await supabase.from("google_calendar_connection").upsert(
    {
      organization_id: admin.organizationId,
      google_account_email: primary.google_account_email,
      calendar_id: calendarId,
      display_name: name || calendarId,
      source_color: "#2f80b7",
      source_type: "external",
      show_on_admin_calendar: showOnAdmin,
      block_availability: blockAvailability,
      write_bookings: false,
      refresh_token: primary.refresh_token,
      access_token: primary.access_token,
      access_token_expires_at: primary.access_token_expires_at,
      connected_by: admin.userId,
    },
    { onConflict: "organization_id,calendar_id" },
  );
  revalidatePath("/admin/settings/integrations");
  revalidatePath("/admin/calendar");
}

export async function updateGoogleCalendarSource(
  formData: FormData,
): Promise<void> {
  const admin = await requireAdmin();
  const id = Number(formData.get("source_id"));
  if (!Number.isInteger(id)) return;

  const name = String(formData.get("display_name") ?? "").trim();
  const calendarId = String(formData.get("calendar_id") ?? "").trim();
  const supabase = getServiceSupabase();
  await supabase
    .from("google_calendar_connection")
    .update({
      display_name: name || null,
      calendar_id: calendarId || "primary",
      show_on_admin_calendar: formData.get("show_on_admin_calendar") === "on",
      block_availability: formData.get("block_availability") === "on",
    })
    .eq("organization_id", admin.organizationId)
    .eq("id", id)
    .eq("write_bookings", false);
  revalidatePath("/admin/settings/integrations");
  revalidatePath("/admin/calendar");
}

export async function deleteGoogleCalendarSource(
  formData: FormData,
): Promise<void> {
  const admin = await requireAdmin();
  const id = Number(formData.get("source_id"));
  if (!Number.isInteger(id)) return;

  const supabase = getServiceSupabase();
  await supabase
    .from("google_calendar_connection")
    .delete()
    .eq("organization_id", admin.organizationId)
    .eq("id", id)
    .eq("write_bookings", false);
  revalidatePath("/admin/settings/integrations");
  revalidatePath("/admin/calendar");
}

export async function testGoogleCalendarConnection(): Promise<{
  ok: boolean;
  eventUrl?: string;
  calendarId?: string;
  error?: string;
  config: {
    clientIdPresent: boolean;
    clientSecretPresent: boolean;
    connectionPresent: boolean;
  };
}> {
  const admin = await requireAdmin();

  const conn = await getGoogleCalendarConnection({
    organizationId: admin.organizationId,
  });

  const config = {
    clientIdPresent: Boolean(process.env.GOOGLE_CLIENT_ID),
    clientSecretPresent: Boolean(process.env.GOOGLE_CLIENT_SECRET),
    connectionPresent: Boolean(conn),
  };

  if (!config.clientIdPresent || !config.clientSecretPresent) {
    return {
      ok: false,
      error:
        "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set before calendar sync can work.",
      config,
    };
  }

  if (!config.connectionPresent) {
    return {
      ok: false,
      error: "Google Calendar is not connected yet. Click Connect first.",
      config,
    };
  }

  try {
    const client = await getGoogleCalendarClient({
      organizationId: admin.organizationId,
    });
    if (!client) {
      return {
        ok: false,
        error: "Google Calendar client could not be created.",
        config,
      };
    }

    const start = new Date(Date.now() + 15 * 60_000);
    const end = new Date(start.getTime() + 15 * 60_000);

    // Availability checks and event writes use different Google scopes. Verify
    // free/busy first so a stale OAuth grant cannot produce a false-green test.
    try {
      await client.getBusy(start, end);
    } catch (err) {
      if (
        err instanceof GoogleCalendarError &&
        err.status === 403 &&
        err.reason === "insufficientPermissions"
      ) {
        return {
          ok: false,
          error:
            "Busy-time access is missing. Reconnect Google Calendar to approve the free/busy permission, then run this test again.",
          config,
        };
      }
      throw err;
    }

    const event = await client.createEvent({
      summary: "Pixel Blaster calendar sync test",
      description:
        "This short test event was created from the booking admin integrations page. You can delete it.",
      startISO: start.toISOString(),
      endISO: end.toISOString(),
    });

    return {
      ok: true,
      eventUrl: event.htmlLink,
      calendarId: client.calendarId,
      config,
    };
  } catch {
    return {
      ok: false,
      error: "Google Calendar connection test failed.",
      config,
    };
  }
}

export async function saveQuickBooksMapping(input: {
  version: string; company: string; item: string; taxable: string;
  untaxed: string; percent: number; mode: BillingMode;
}): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  const failure = { ok: false, error: "Reload QuickBooks settings and verify the company, service and sales tax codes." };
  if (!input || !["paused","manual","automatic"].includes(input.mode) || !/^[a-f0-9-]{36}$/.test(input.version)) return failure;
  try {
    const service = getServiceSupabase();
    // Pausing must work even when the provider is unreachable.
    if (input.mode === "paused") {
      const paused = await service.from("quickbooks_connection").update({invoice_mode:"paused"})
        .eq("organization_id",admin.organizationId).eq("settings_version",input.version).select("id").maybeSingle();
      if (!paused.data || paused.error) return failure;
    } else {
      const qb = await getQBClient({ organizationId: admin.organizationId, settingsVersion: input.version });
      const catalog = await canadianCatalog(qb);
      const mapping = { default_item_id: input.item, taxable_code: input.taxable,
        untaxed_code: input.untaxed || null, tax_percent: input.percent };
      if (catalog.company !== input.company || !mappingMatches(catalog,mapping) ||
          (input.mode === "automatic" && input.percent !== 13)) return failure;
      const { data,error } = await service.from("quickbooks_connection")
        .update({ ...mapping, company_name: catalog.company, invoice_mode: input.mode })
        .eq("organization_id",admin.organizationId).eq("settings_version",input.version)
        .eq("environment",qb.environment).eq("realm_id",qb.companyRef).select("id").maybeSingle();
      if (error || !data) return failure;
    }
    revalidatePath("/admin/settings/integrations");
    return { ok: true };
  } catch { return failure; }
}
