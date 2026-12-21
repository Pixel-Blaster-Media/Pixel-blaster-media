import { ConnectLightroom, LightroomTrial } from "@/components/media/LightroomSync";
import {allowed as canLinkLightroom,connectionConfig as lightroomConfig} from "@/lib/integrations/lightroom/oauth";
import {account as lightroomAccount} from "@/lib/integrations/lightroom/account";
import SettingsSections from "../SettingsSections";
import { ChevronRight } from "lucide-react";
import { fotelloStudioMode } from "@/lib/integrations/fotello/access";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { requireAdmin } from "@/lib/auth/require-admin";
import {
  getGoogleCalendarConnection,
  getGoogleCalendarSources,
} from "@/lib/integrations/google-calendar/client";
import { googleCalendarRedirectUri } from "@/lib/integrations/google-calendar/redirect-uri";
import { getCredentialSource } from "@/lib/integrations/credentials";
import { isPhotoEditingProviderEnabled } from "@/lib/integrations/provider-enablement";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { canadianCatalog, mappingMatches, type Catalog } from "@/lib/integrations/quickbooks/canada";
import { getQBClient } from "@/lib/integrations/quickbooks/client";
import { getQuickBooksConnectConfiguration, quickBooksConnectErrorMessage } from "@/lib/integrations/quickbooks/connect-config";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";

import ConnectButton from "./ConnectButton";
import CopyTextButton from "./CopyTextButton";
import CredentialsForm, {
  type CredentialFieldStatus,
} from "./CredentialsForm";
import DisconnectButton from "./DisconnectButton";
import EmailTester from "./EmailTester";
import GoogleConnectButton from "./GoogleConnectButton";
import GoogleDisconnectButton from "./GoogleDisconnectButton";
import GoogleCalendarTester from "./GoogleCalendarTester";
import IGuideTester from "./IGuideTester";
import ItemPicker from "./ItemPicker";
import OpenAITester from "./OpenAITester";
import ProviderEnablementToggle from "./ProviderEnablementToggle";
import {
  addExternalGoogleCalendarSource,
  deleteGoogleCalendarSource,
  updateGoogleCalendarSource,
} from "./actions";

export const metadata: Metadata = { title: "Connections" };
export const dynamic = "force-dynamic";

type ConnectionRow =
  Database["public"]["Tables"]["quickbooks_connection"]["Row"];

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{
    qbo_connected?: string;
    qbo_error?: string;
    google_connected?: string;
    google_error?: string;
    google_connect_host?: string;
    lightroom?: string;
  }>;
}) {
  const admin = await requireAdmin();
  const isDefaultOrganization = admin.organizationId === DEFAULT_ORGANIZATION_ID;
  const studioMode = fotelloStudioMode(admin.organizationId);
  const params = await searchParams;
  const lr = lightroomConfig();
  const showLightroom = canLinkLightroom(lr, admin);
  // Sign-in can keep the query string while losing the #lightroom fragment.
  const openLightroom = showLightroom && (
    params.lightroom === "open" || params.lightroom === "connected" || params.lightroom === "failed"
  );
  const lrAccount = showLightroom ? await lightroomAccount(lr).catch(() => undefined) : undefined;
  const lightroom = lrAccount === undefined ? null : !!lrAccount;
  const supabase = getServiceSupabase();
  const { data: connection, error: qbReadError } = await supabase
    .from("quickbooks_connection")
    .select("company_name,environment,connected_at,default_item_id,taxable_code,untaxed_code,tax_percent,invoice_mode,settings_version")
    .eq("organization_id", admin.organizationId)
    .maybeSingle<ConnectionRow>();
  const googleConnection = await getGoogleCalendarConnection({
    organizationId: admin.organizationId,
  });
  const googleSources = await getGoogleCalendarSources({
    organizationId: admin.organizationId,
  });

  let catalog: Catalog | null = null;
  if (connection) {
    try {
      const qb = await getQBClient({ organizationId: admin.organizationId, settingsVersion: connection.settings_version });
      catalog = await canadianCatalog(qb);
    } catch { /* Keep the disconnect and pause controls available. */ }
  }

  const flashError = params.qbo_error;
  const flashOk = params.qbo_connected === "1";
  const googleFlashError = params.google_error;
  const googleFlashOk = params.google_connected === "1";
  const googleConnectHostReady = params.google_connect_host === "1";

  // Per-provider credential status — strictly server-side so we can
  // show whether each field is set without ever leaking values.
  const [
    resendApiKeyStatus,
    autoHDRApiKeyStatus,
    autoenhanceApiKeyStatus,
    autoenhanceWebhookStatus,
    openAiApiKeyStatus,
    openAiModelStatus,
    googleMapsApiKeyStatus,
    iguideAppIdStatus,
    iguideAppTokenStatus,
    iguideWebhookStatus,
    fotelloStatus,
  ]: CredentialFieldStatus[] = await Promise.all([
    isDefaultOrganization
      ? getCredentialSource(
          "resend",
          "api_key",
          "RESEND_API_KEY",
          admin.organizationId,
        )
      : Promise.resolve({ source: "none" as const }),
    getCredentialSource(
      "autohdr",
      "api_key",
      "AUTOHDR_API_KEY",
      admin.organizationId,
    ),
    getCredentialSource(
      "autoenhance",
      "api_key",
      "AUTOENHANCE_API_KEY",
      admin.organizationId,
    ),
    getCredentialSource(
      "autoenhance",
      "webhook_secret",
      "AUTOENHANCE_WEBHOOK_SECRET",
      admin.organizationId,
    ),
    getCredentialSource(
      "openai",
      "api_key",
      "OPENAI_API_KEY",
      admin.organizationId,
    ),
    getCredentialSource(
      "openai",
      "model",
      "OPENAI_ASSISTANT_MODEL",
      admin.organizationId,
    ),
    getCredentialSource(
      "google_maps",
      "api_key",
      "GOOGLE_MAPS_SERVER_API_KEY",
      admin.organizationId,
    ),
    getCredentialSource("iguide", "app_id", "IGUIDE_APP_ID", admin.organizationId),
    getCredentialSource(
      "iguide",
      "app_token",
      "IGUIDE_APP_TOKEN",
      admin.organizationId,
    ),
    getCredentialSource(
      "iguide",
      "webhook_secret",
      "IGUIDE_WEBHOOK_SECRET",
      admin.organizationId,
    ),
    studioMode
      ? getCredentialSource("fotello", "api_key", "FOTELLO_API_KEY", admin.organizationId)
      : Promise.resolve({ source: "none" as const }),
  ]);

  const [autoHDREnabled, autoenhanceEnabled] = await Promise.all([
    isPhotoEditingProviderEnabled("autohdr", admin.organizationId),
    isPhotoEditingProviderEnabled("autoenhance", admin.organizationId),
  ]);

  const resendConfigured = resendApiKeyStatus.source !== "none";
  const autoHDRConfigured = autoHDRApiKeyStatus.source !== "none";
  const autoenhanceConfigured = autoenhanceApiKeyStatus.source !== "none";
  const autoenhanceReady =
    autoenhanceConfigured && autoenhanceWebhookStatus.source !== "none";
  const quickBooksConnectConfig = getQuickBooksConnectConfiguration(process.env, admin.organizationId);
  const cronSecretLength = process.env.CRON_SECRET?.length ?? 0;
  const quickBooksScheduleConfigured = cronSecretLength >= 32 && cronSecretLength <= 512;
  const quickBooksConfigured = quickBooksConnectConfig.ok;
  const quickBooksReady = Boolean(
    quickBooksConfigured && connection && catalog && catalog.company === connection.company_name &&
    connection.invoice_mode !== "paused" && mappingMatches(catalog, connection),
  );
  const quickBooksStatus = qbReadError ? "Unavailable" : !connection
    ? "Not connected" : !quickBooksConfigured ? "Needs credentials"
    : !catalog ? "Needs attention" : connection.invoice_mode === "paused" ? "Invoicing paused"
    : !quickBooksReady ? "Review settings"
    : connection.invoice_mode === "automatic" ? "Automatic" : "Manual approval";
  const openAiConfigured = openAiApiKeyStatus.source !== "none";
  const googleMapsConfigured = googleMapsApiKeyStatus.source !== "none";
  const iguideConfigured =
    iguideAppIdStatus.source !== "none" &&
    iguideAppTokenStatus.source !== "none";
  const iguideWebhookConfigured = iguideWebhookStatus.source !== "none";
  const iguideStarted = [
    iguideAppIdStatus,
    iguideAppTokenStatus,
    iguideWebhookStatus,
  ].some((status) => status.source !== "none");
  const iguideReady = iguideConfigured && iguideWebhookConfigured;

  const emailFrom = isDefaultOrganization ? process.env.EMAIL_FROM ?? null : null;
  const adminEmail = isDefaultOrganization
    ? process.env.ADMIN_NOTIFICATION_EMAIL ?? ""
    : "";
  const googleConfigured = Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
  );
  const googleReady = Boolean(googleConnection && googleConfigured);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  const resolvedGoogleRedirectUri = (() => {
    try {
      return googleCalendarRedirectUri(
        appUrl,
        process.env.GOOGLE_CALENDAR_REDIRECT_URI,
      );
    } catch {
      return "Invalid Google Calendar redirect configuration";
    }
  })();
  const iguideWebhookUrlBase = appUrl
    ? `${appUrl}/api/integrations/iguide/webhook?secret=`
    : "/api/integrations/iguide/webhook?secret=";
  const autoenhanceWebhookUrl = `${appUrl || ""}/api/integrations/autoenhance/webhook?org=${admin.organizationId}`;

  return (
    <div className="setting-page setting-connections">
      <header className="max-w-3xl">
        <Link
          href="/admin/settings"
          className="text-sm font-semibold text-realtor-primary hover:text-realtor-text"
        >
          ← Settings
        </Link>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-realtor-text">
          Connections
        </h1>
        <p className="mt-2 text-sm leading-6 text-realtor-muted">
          Most photo companies only need calendar and email to start.
        </p>
        <Link
          href="/admin/integrations/jobs"
          className="mt-3 inline-flex text-sm font-semibold text-realtor-primary hover:text-realtor-text"
        >
          Review integration issues →
        </Link>
      </header>

      {flashError ? (
        <p
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {quickBooksConnectErrorMessage(flashError)}
        </p>
      ) : null}
      {flashOk && connection?.invoice_mode === "paused" ? (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          QuickBooks connected. Invoicing stays paused until you confirm the company, service and tax settings.
        </p>
      ) : null}
      {googleFlashError ? (
        <p
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {googleFlashError === "missing_calendar_scopes" ? (
            <>
              Google did not grant both event access and busy-time access. Your
              existing connection was kept. Reconnect and approve both Calendar
              permissions.
            </>
          ) : googleFlashError === "google_account_mismatch" ? (
            <>
              That is a different Google account from the connected calendar.
              Your existing connection was kept. Disconnect first to switch
              accounts.
            </>
          ) : googleFlashError === "missing_account_email" ? (
            <>
              Google did not return the connected account email. Your existing
              connection was kept; retry consent and approve account access.
            </>
          ) : googleFlashError === "state_context_mismatch" ? (
            <>
              Your signed-in admin changed during Google consent. Nothing was
              connected or replaced. Return here and try again without switching
              accounts.
            </>
          ) : (
            <>
              Google Calendar connection failed. Nothing was connected or
              replaced. Double-check that your OAuth app&apos;s authorized redirect URI matches{" "}
              <code className="break-all">{resolvedGoogleRedirectUri}</code>
              .
            </>
          )}
        </p>
      ) : null}
      {googleConnectHostReady ? (
        <p
          role="status"
          className="rounded-2xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
        >
          You&apos;re now on Pixel Blaster&apos;s canonical signed-in address. Tap
          the Google Calendar button again to continue.
        </p>
      ) : null}
      {googleFlashOk ? (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          Google Calendar connected. Busy blocks from{" "}
          {googleConnection?.google_account_email ?? "your calendar"} now hide
          booking slots, and new bookings land on your calendar automatically.
        </p>
      ) : null}

      <SettingsSections
        label="Connections"
        initial={
          openLightroom ? "lightroom" :
          flashError || flashOk ? "quickbooks" :
          googleFlashError || googleFlashOk || googleConnectHostReady ? "google-calendar" : undefined
        }
        directory={(
          <section aria-label="Integration status at a glance" className="connection-groups">
          <ConnectionGroup title="Booking essentials">
            <IntegrationOverviewRow
              href="#google-calendar"
              name="Google Calendar"
              purpose="Availability and booking sync"
              status={googleReady ? "Connected" : googleConnection ? "Needs attention" : "Connect"}
              tone={googleReady ? "ready" : "attention"}
            />
            <IntegrationOverviewRow
              href="#email-delivery"
              name="Email delivery"
              purpose="Confirmations and notifications"
              status={isDefaultOrganization ? (resendConfigured && emailFrom ? "Configured" : "Needs attention") : "Platform managed"}
              tone={isDefaultOrganization && !(resendConfigured && emailFrom) ? "attention" : "ready"}
            />
          </ConnectionGroup>

          <ConnectionGroup title="Production workflow">
            <IntegrationOverviewRow
              href="#iguide"
              name="iGUIDE"
              purpose="Tours, floor plans and automatic sync"
              status={iguideReady ? "Ready" : iguideStarted ? "Finish setup" : "Optional"}
              tone={iguideReady ? "ready" : iguideStarted ? "attention" : "neutral"}
            />
            {studioMode && (
              <IntegrationOverviewRow
                href="#fotello"
                name="Fotello"
                purpose="Photo editing and downloads"
                status={fotelloStatus.source === "none" ? "Needs key" : studioMode === "review" ? "Review only" : "Key configured"}
                tone={fotelloStatus.source === "none" ? "attention" : "ready"}
              />
            )}
            {showLightroom && <IntegrationOverviewRow
              href="#lightroom" name="Lightroom Cloud" purpose={lr?.testOnly ? "iPad test with sample images" : "iPad albums and private photo review"}
              status={lightroom === null ? "Unavailable" : lightroom ? "Connected" : "Connect"}
              tone={lightroom ? "ready" : "attention"}
            />}
            <IntegrationOverviewRow
              href="#autohdr"
              name="AutoHDR"
              purpose="HDR photo editing"
              status={!autoHDREnabled ? "Off" : autoHDRConfigured ? "On · gated" : "Needs key"}
              tone={!autoHDREnabled ? "neutral" : "attention"}
            />
            <IntegrationOverviewRow
              href="#autoenhance"
              name="Autoenhance"
              purpose="Photo enhancement"
              status={!autoenhanceEnabled ? "Off" : autoenhanceReady ? "Ready" : autoenhanceConfigured ? "Needs webhook" : "Needs key"}
              tone={!autoenhanceEnabled ? "neutral" : autoenhanceReady ? "ready" : "attention"}
            />
            <IntegrationOverviewRow
              href="#quickbooks"
              name="QuickBooks"
              purpose="Invoices and service mapping"
              status={connection ? quickBooksStatus : "Optional"}
              tone={quickBooksReady ? "ready" : connection ? "attention" : "neutral"}
            />
          </ConnectionGroup>

          <ConnectionGroup title="Optional helpers">
            <IntegrationOverviewRow
              href="#ai-assistant"
              name="AI assistant"
              purpose="Admin planning and writing tools"
              status={openAiConfigured ? "Configured" : "Optional"}
              tone={openAiConfigured ? "ready" : "neutral"}
            />
            <IntegrationOverviewRow
              href="#google-maps"
              name="Google Maps"
              purpose="Drive-time and route warnings"
              status={googleMapsConfigured ? "Enhanced routes" : "Basic fallback"}
              tone={googleMapsConfigured ? "ready" : "neutral"}
            />
          </ConnectionGroup>
      </section>
        )}
        panels={[
        { id: "google-calendar", title: "Google Calendar", detail: "calendar-configuration", content: (
      <section id="google-calendar" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              Google Calendar
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Blocks public booking times when your calendars are busy and
              adds confirmed shoots to the booking calendar.
            </p>
          </div>
          {googleReady ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Connected
            </span>
          ) : googleConnection ? (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
              Needs env vars
            </span>
          ) : googleConfigured ? (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
              Not connected
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              Not configured
            </span>
          )}
        </div>

        <details
          id="calendar-configuration"
          open={!googleReady}
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Manage connection & calendars
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        {googleConnection ? (
          <div className="mt-5 space-y-4">
            {!googleConfigured ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="font-semibold">
                  Google Calendar is connected, but it cannot sync bookings yet.
                </p>
                {isDefaultOrganization ? (
                  <p className="mt-1">
                    <code>GOOGLE_CLIENT_ID</code> and{" "}
                    <code>GOOGLE_CLIENT_SECRET</code> are blank in the app
                    environment. Add those values in Vercel, redeploy, then use
                    the test below.
                  </p>
                ) : (
                  <p className="mt-1">
                    Platform setup needs attention. Contact the platform
                    administrator; your company does not need to provide Google
                    developer credentials.
                  </p>
                )}
              </div>
            ) : null}
            <dl className="grid gap-y-1 text-sm md:grid-cols-[180px_1fr]">
              <dt className="text-realtor-muted">Connected account</dt>
              <dd className="text-realtor-text">
                <code className="text-xs">
                  {googleConnection.google_account_email}
                </code>
              </dd>
              <dt className="text-realtor-muted">Calendar</dt>
              <dd className="text-realtor-text">
                <code className="text-xs">{googleConnection.calendar_id}</code>
              </dd>
              <dt className="text-realtor-muted">Connected</dt>
              <dd className="text-realtor-text">
                {new Date(googleConnection.connected_at).toLocaleString()}
              </dd>
            </dl>
            <GoogleCalendarTester />
            <div className="rounded-2xl border border-realtor-primary/15 bg-white/70 p-4 text-sm text-realtor-text">
              <p className="font-semibold">Manage busy-time access</p>
              <p className="mt-1 text-xs leading-5 text-realtor-muted">
                If busy times stop blocking booking slots, reconnect to refresh
                Google permissions. Your current connection stays active unless
                the new Google consent succeeds.
              </p>
              <div className="mt-3">
                <GoogleConnectButton label="Reconnect Google Calendar" />
              </div>
            </div>
            <GoogleDisconnectButton />

            <div className="rounded-2xl border border-realtor-primary/15 bg-white/70 p-4">
              <div className="flex flex-col gap-1 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-sm font-semibold text-realtor-text">
                    Calendar sources
                  </p>
                  <p className="mt-1 text-xs leading-5 text-realtor-muted">
                    Keep your main calendar as the booking write target. Add
                    shared subcontractor or personal calendars here when you
                    want them to show on the admin calendar or block public
                    booking slots.
                  </p>
                </div>
                <Link
                  href="/admin/calendar"
                  className="shrink-0 rounded-full border border-realtor-primary/20 bg-white px-3 py-1.5 text-xs font-semibold text-realtor-primary transition hover:border-realtor-primary/40 hover:bg-realtor-primary/5"
                >
                  Open calendar
                </Link>
              </div>

              <div className="mt-4 space-y-3">
                {googleSources.map((source) =>
                  source.writeBookings ? (
                    <div
                      key={source.id}
                      className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-emerald-950">
                            {source.displayName}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-emerald-800">
                            {source.calendarId} · {source.googleAccountEmail}
                          </p>
                        </div>
                        <span className="rounded-full bg-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
                          booking write target
                        </span>
                      </div>
                    </div>
                  ) : (
                    <form
                      key={source.id}
                      action={updateGoogleCalendarSource}
                      className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/70 p-3"
                    >
                      <input type="hidden" name="source_id" value={source.id} />
                      <div className="grid gap-3 md:grid-cols-[1fr_1.4fr_auto] md:items-end">
                        <label className="block">
                          <span className="text-xs text-realtor-muted">
                            Label
                          </span>
                          <input
                            name="display_name"
                            defaultValue={source.displayName}
                            className="admin-input mt-1"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs text-realtor-muted">
                            Google calendar ID
                          </span>
                          <input
                            name="calendar_id"
                            defaultValue={source.calendarId}
                            className="admin-input mt-1 font-mono text-xs"
                          />
                        </label>
                        <button
                          type="submit"
                          className="rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-realtor-primary/90"
                        >
                          Save
                        </button>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-realtor-muted">
                        <label className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            name="show_on_admin_calendar"
                            defaultChecked={source.showOnAdminCalendar}
                            className="h-4 w-4 rounded border-realtor-primary/25 text-realtor-primary"
                          />
                          Show on admin calendar
                        </label>
                        <label className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            name="block_availability"
                            defaultChecked={source.blockAvailability}
                            className="h-4 w-4 rounded border-realtor-primary/25 text-realtor-primary"
                          />
                          Block online booking
                        </label>
                      </div>
                    </form>
                  ),
                )}
              </div>

              <form
                action={addExternalGoogleCalendarSource}
                className="mt-4 rounded-2xl border border-dashed border-realtor-primary/25 bg-realtor-primary/5 p-3"
              >
                <p className="text-sm font-semibold text-realtor-text">
                  Add external calendar
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1.4fr_auto] md:items-end">
                  <label className="block">
                    <span className="text-xs text-realtor-muted">Label</span>
                    <input
                      name="display_name"
                      placeholder="Subcontractor shoots"
                      className="admin-input mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-realtor-muted">
                      Google calendar ID
                    </span>
                    <input
                      name="calendar_id"
                      required
                      placeholder="example@gmail.com or calendar ID"
                      className="admin-input mt-1 font-mono text-xs"
                    />
                  </label>
                  <button
                    type="submit"
                    className="rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-realtor-primary/90"
                  >
                    Add
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-realtor-muted">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="show_on_admin_calendar"
                      defaultChecked
                      className="h-4 w-4 rounded border-realtor-primary/25 text-realtor-primary"
                    />
                    Show on admin calendar
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="block_availability"
                      defaultChecked
                      className="h-4 w-4 rounded border-realtor-primary/25 text-realtor-primary"
                    />
                    Block online booking
                  </label>
                </div>
              </form>

              {googleSources.some((source) => !source.writeBookings) ? (
                <div className="mt-3 space-y-2">
                  {googleSources
                    .filter((source) => !source.writeBookings)
                    .map((source) => (
                      <form
                        key={`delete-${source.id}`}
                        action={deleteGoogleCalendarSource}
                      >
                        <input
                          type="hidden"
                          name="source_id"
                          value={source.id}
                        />
                        <button
                          type="submit"
                          className="text-xs font-semibold text-red-700 underline-offset-4 hover:underline"
                        >
                          Remove {source.displayName}
                        </button>
                      </form>
                    ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : googleConfigured ? (
          <div className="mt-5 space-y-3">
            {isDefaultOrganization ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="font-semibold">Seeing &quot;Access blocked&quot;?</p>
                <p className="mt-1 text-xs leading-5">
                  The Google OAuth app is probably still in testing mode. Add
                  this photographer&apos;s Google account as a test user in Google
                  Cloud&apos;s OAuth consent screen, or publish and verify the app
                  before inviting outside companies.
                </p>
              </div>
            ) : null}
            <p className="text-sm text-realtor-muted">
              Click Connect, approve the access request on Google, and you&apos;ll
              land back here. You can disconnect anytime — revokes access on
              Google&apos;s end too.
            </p>
            <GoogleConnectButton />
          </div>
        ) : isDefaultOrganization ? (
          <div className="mt-5 space-y-3">
            <p className="text-sm text-realtor-muted">
              First-time platform setup:
            </p>
            <ol className="list-inside list-decimal space-y-1 text-sm text-realtor-muted">
              <li>
                Create an OAuth 2.0 Client ID at{" "}
                <a
                  className="text-realtor-primary underline"
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noopener"
                >
                  console.cloud.google.com
                </a>
                .
              </li>
              <li>
                Enable the <strong>Google Calendar API</strong> for the same
                Google Cloud project.
              </li>
              <li>
                Set Authorized redirect URI to{" "}
                <code className="break-all text-xs">
                  {resolvedGoogleRedirectUri}
                </code>
                .
              </li>
              <li>
                Copy the Client ID + Client Secret into{" "}
                <code>GOOGLE_CLIENT_ID</code> /{" "}
                <code>GOOGLE_CLIENT_SECRET</code> env vars in Vercel, redeploy.
              </li>
              <li>Refresh this page and click Connect.</li>
            </ol>
          </div>
        ) : (
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">
              Calendar connection is unavailable right now.
            </p>
            <p className="mt-1 leading-5">
              Platform setup needs attention. Your company does not need to
              provide Google developer credentials; contact the platform
              administrator before connecting a calendar.
            </p>
          </div>
        )}
          </div>
        </details>
      </section>
        ) },
        { id: "email-delivery", title: "Email delivery", detail: "email-configuration", content: (
      isDefaultOrganization ? (
      <section id="email-delivery" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              Email (Resend)
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Sends booking confirmations and admin alerts. Supabase sign-in
              emails are configured separately under Auth → SMTP.
            </p>
          </div>
          {resendConfigured && emailFrom ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Configured
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
              Not configured
            </span>
          )}
        </div>

        <details
          id="email-configuration"
          open={!(resendConfigured && emailFrom)}
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Configuration & diagnostics
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        <CredentialsForm
          provider="resend"
          fields={[
            {
              name: "api_key",
              label: "Resend API key",
              helper:
                "Starts with re_. Create at resend.com/api-keys with Sending access on pixelblastermedia.com.",
            },
          ]}
          statuses={{ api_key: resendApiKeyStatus }}
        />

        <div className="mt-5 space-y-4 border-t border-realtor-primary/10 pt-4">
          <dl className="grid gap-y-1 text-sm md:grid-cols-[180px_1fr]">
            <dt className="text-realtor-muted">EMAIL_FROM</dt>
            <dd className="text-realtor-text">
              {emailFrom ? (
                <code className="text-xs">{emailFrom}</code>
              ) : (
                <span className="text-amber-700">not set in Vercel env</span>
              )}
            </dd>
            <dt className="text-realtor-muted">ADMIN_NOTIFICATION_EMAIL</dt>
            <dd className="text-realtor-text">
              {adminEmail ? (
                <code className="text-xs">{adminEmail}</code>
              ) : (
                <span className="text-realtor-muted">—</span>
              )}
            </dd>
          </dl>

          <div>
            <p className="text-xs uppercase tracking-wider text-realtor-primary">
              Send test email
            </p>
            <p className="mt-1 text-xs text-realtor-muted">
              Sends a plain test email via the same pipeline that powers
              booking confirmations. The result below shows exactly what
              Resend returned — no guesswork.
            </p>
            <div className="mt-3">
              <EmailTester defaultTo={adminEmail} />
            </div>
          </div>
        </div>
          </div>
        </details>
      </section>
      ) : (
        <section id="email-delivery" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-realtor-text">
                Email delivery
              </h2>
              <p className="mt-1 text-sm leading-6 text-realtor-muted">
                Email sending is handled by the platform for beta companies, so
                new businesses do not need their own Resend account or API key.
                Set the sender name, reply-to email, and admin alert inbox in
                Business profile.
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Platform managed
            </span>
          </div>

          <Link
            href="/admin/settings/business#email"
            className="mt-4 inline-flex rounded-full border border-realtor-primary/20 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary transition hover:border-realtor-primary/40 hover:bg-realtor-primary/5"
          >
            Edit email identity
          </Link>
        </section>
      )
        ) },
        { id: "iguide", title: "iGUIDE", detail: "iguide-configuration", content: (
      <section id="iguide" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">iGUIDE</h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Matches portal tours to bookings and syncs ready deliverables.
            </p>
          </div>
          {iguideReady ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Ready
            </span>
          ) : iguideStarted ? (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
              Finish setup
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-realtor-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              Optional
            </span>
          )}
        </div>

        <details
          id="iguide-configuration"
          open={iguideStarted && !iguideReady}
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Configuration & diagnostics
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            Portal search is now supported
          </p>
          <p className="mt-1 text-xs leading-relaxed text-realtor-muted">
            iGUIDE added the list endpoint to its public documentation in July
            2026. Include <strong>iguide.list</strong>, then use the test button
            below to confirm this token can see portal tours. Manual paste and
            ready webhooks remain available either way.
          </p>
        </div>

        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            What to copy from iGUIDE
          </p>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-sm text-realtor-muted">
            <li>
              In iGUIDE, go to{" "}
              <strong>Settings → API Management → API Tokens</strong>.
            </li>
            <li>
              Copy iGUIDE&apos;s <strong>Client ID</strong> into{" "}
              <strong>iGUIDE Client ID</strong> below.
            </li>
            <li>
              Copy iGUIDE&apos;s <strong>Token</strong> into{" "}
              <strong>iGUIDE Token</strong> below.
            </li>
            <li>
              Give that token these permissions: <strong>iguide.read</strong>,{" "}
              <strong>iguide.write</strong>, <strong>iguide.process</strong>, and{" "}
              <strong>iguide.events</strong>. Add <strong>iguide.list</strong> for
              portal tour search and <strong>viewer.data</strong> to import individual photos and measurements.
            </li>
            <li>
              Make up a long random <strong>Webhook secret</strong>, save it
              below, then add it to the end of the webhook URL in iGUIDE.
            </li>
          </ol>
        </div>

        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-white/70 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-realtor-primary">
            Webhook URL for iGUIDE
          </p>
          <p className="mt-1 text-xs text-realtor-muted">
            After saving the webhook secret below, paste this into iGUIDE&apos;s
            webhook setup and put your secret after the equals sign.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-xl border border-realtor-primary/15 bg-white px-3 py-2 text-xs text-realtor-text">
              {iguideWebhookUrlBase}YOUR_SECRET_HERE
            </code>
            <CopyTextButton value={`${iguideWebhookUrlBase}YOUR_SECRET_HERE`} />
          </div>
        </div>

        <CredentialsForm
          provider="iguide"
          fields={[
            {
              name: "app_id",
              label: "iGUIDE Client ID",
              helper:
                "In iGUIDE this may be labelled Client ID. It is the short ID beside the token.",
              type: "text",
            },
            {
              name: "app_token",
              label: "iGUIDE Token",
              helper:
                "In iGUIDE this is labelled Token. It is the long secret value shown when the token is created.",
            },
            {
              name: "webhook_secret",
              label: "Webhook secret",
              helper:
                "You choose this. Use a long random value and put the same value after secret= in iGUIDE. If you paste the whole webhook URL here by mistake, we will save just the secret.",
            },
          ]}
          statuses={{
            app_id: iguideAppIdStatus,
            app_token: iguideAppTokenStatus,
            webhook_secret: iguideWebhookStatus,
          }}
        />
        <IGuideTester disabled={!iguideConfigured} />
        {!iguideWebhookConfigured ? (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
            The API credentials can be tested, but automatic ready-event syncing
            stays off until a webhook secret is saved and the matching URL is
            added in iGUIDE.
          </p>
        ) : null}
          </div>
        </details>
      </section>
        ) },
        ...(studioMode ? [{
          id: "fotello", title: "Fotello", detail: "fotello-configuration", content: (
            <section id="fotello" className="realtor-elevated-panel rounded-2xl p-5">
              <h2 className="text-lg font-semibold">Fotello</h2>
              <p className="mt-1 text-sm text-realtor-muted">
                {studioMode === "review"
                  ? "This studio can review existing Fotello listings and download edits."
                  : "Open a booking and choose Photos to upload originals or check finished edits."}
              </p>
              <Link href="/admin/bookings" className="studio-secondary mt-4">Recent bookings</Link>
              <details id="fotello-configuration" open={fotelloStatus.source==="none"}
                className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55">
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
                  Team API key · {fotelloStatus.source==="none"?"Setup needed":"Configured"}
                </summary>
                <div className="border-t border-realtor-primary/10 p-4">
                  <CredentialsForm provider="fotello"
                    fields={[{name:"api_key",label:"Fotello team API key",helper:"Use the same team that owns your listings. Saving a key does not order an edit."}]}
                    statuses={{api_key:fotelloStatus}}/>
                </div>
              </details>
            </section>
          )
        }] : []),
        ...(showLightroom ? [{
          id: "lightroom", title: "Lightroom Cloud", content: (
            <section id="lightroom" className="realtor-elevated-panel space-y-4 rounded-2xl p-5">
              <h2 className="text-lg font-semibold">Lightroom Cloud</h2>
              {params.lightroom === "failed" && <p role="alert">Connection failed. Check your Lightroom API access and try the same Adobe account.</p>}
              {lightroom === null ? <p>Connection settings are currently unavailable.</p> : <>
                {lr?.testOnly ? <>
                  <p className="text-sm leading-6">{lightroom ? "Connected for testing. Booking sync is off." :
                    "Connect the Adobe account you use on your iPad to try three sample images. Booking sync stays off."}</p>
                  {lightroom && <LightroomTrial started={!!lrAccount?.sample} />}
                </> : <>
                <p className="text-sm leading-6">{lightroom ? "Connected. Open Photos on a booking to start a sync." :
                  "Connect the Adobe account you use on your iPad. Choose how to sync after connecting."}</p>
                <ol className="list-decimal space-y-2 pl-5 text-sm leading-6">
                  <li>{lr?.studio ? "Choose iGUIDE photos, upload JPEGs or sync a Fotello order." : "Send Fotello shots or uploaded photos to a private Lightroom album."}</li>
                  <li>Open Recently Added on your iPad and flag your keepers as Picks.</li>
                  <li>{lr?.studio ? "Review Picks in Photos. Only edits you choose are added to the shared listing." : "Review the returned JPEGs in the booking before you approve delivery."}</li>
                </ol>
                </>}
                <div className="flex flex-wrap gap-2">
                  {!lr?.testOnly && lightroom && <Link href="/admin/bookings" className="studio-primary">Open bookings</Link>}
                  <ConnectLightroom connected={lightroom} />
                </div>
                {!lr?.testOnly && lrAccount && <div className="space-y-2 rounded-xl border border-realtor-border p-4">
                  <h3 className="font-semibold">Automatic Fotello import · {lrAccount.auto_fotello ? "On" : "Off"}</h3>
                  <p className="text-sm leading-6">Send each new Fotello batch you submit here to a private album named after the property. Only eligible bookings are included. Existing batches and active syncs stay as they are.</p>
                  <form method="post" action={"/api/admin/lightroom/connect?automatic=" + (lrAccount.auto_fotello ? "off" : "on")}>
                    <button className="studio-secondary">{lrAccount.auto_fotello ? "Turn off automatic import" : "Turn on automatic import"}</button>
                  </form>
                </div>}
                {lightroom && <details>
                  <summary className="cursor-pointer py-3 text-sm font-semibold">Disconnect Lightroom</summary>
                  <p className="mb-3 text-sm">This clears the studio connection and pauses its syncs. Photos stay in each account. Revoke app access in Adobe to remove the permission.</p>
                  <form method="post" action="/api/admin/lightroom/connect?disconnect=1">
                    <button className="studio-secondary">Disconnect and pause syncs</button>
                  </form>
                </details>}
              </>}
            </section>
          )
        }] : []),
        { id: "autohdr", title: "AutoHDR", content: (
      <section id="autohdr" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">AutoHDR</h2>
            <p className="mt-1 text-sm text-realtor-muted">
              You can save your AutoHDR key now. Photo uploads from bookings are still unavailable.
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
            {!autoHDREnabled ? "Off" : autoHDRConfigured ? "On · gated" : "API key needed"}
          </span>
        </div>
        <CredentialsForm
          provider="autohdr"
          fields={[{
            name: "api_key",
            label: "AutoHDR API key",
            helper: "Paste the partner API key supplied by AutoHDR. It stays server-side and is never shown back in full.",
          }]}
          statuses={{ api_key: autoHDRApiKeyStatus }}
        />
        <ProviderEnablementToggle
          provider="autohdr"
          name="AutoHDR"
          enabled={autoHDREnabled}
          helper="Show AutoHDR as the preferred editor. This setting does not send photos."
        />
      </section>
        ) },
        { id: "autoenhance", title: "Autoenhance", detail: "autoenhance-configuration", content: (
      <section id="autoenhance" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              Autoenhance.ai
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Enhances booking photos and sends completed JPEGs to the linked
              iGUIDE gallery.
            </p>
          </div>
          {!autoenhanceEnabled ? (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-realtor-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              Off
            </span>
          ) : autoenhanceReady ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Ready
            </span>
          ) : autoenhanceConfigured ? (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
              Needs webhook
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-realtor-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              Optional
            </span>
          )}
        </div>

        <ProviderEnablementToggle
          provider="autoenhance"
          name="Autoenhance"
          enabled={autoenhanceEnabled}
          helper="When off, Autoenhance is hidden from booking media tools and new prepare, process, refresh, webhook, and scheduled work is blocked. Saved credentials are retained. An upload already started in an open browser may finish because Autoenhance’s issued upload URL cannot be revoked by Pixel."
        />

        <details
          id="autoenhance-configuration"
          open={autoenhanceEnabled && autoenhanceConfigured && !autoenhanceReady}
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Configuration & diagnostics
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            Automatic completion updates
          </p>
          <p className="mt-1 text-xs leading-relaxed text-realtor-muted">
            Add this URL as the webhook URL in Autoenhance&apos;s API settings.
            Paste the same long random value into Autoenhance&apos;s authentication
            field and the Webhook secret field below. The secret and API key
            remain server-side.
          </p>
          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-realtor-primary/15 bg-white/80 p-3 sm:flex-row sm:items-center sm:justify-between">
            <code className="min-w-0 break-all text-[11px] text-realtor-text">
              {autoenhanceWebhookUrl}
            </code>
            <CopyTextButton value={autoenhanceWebhookUrl} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${
                autoenhanceWebhookStatus.source === "none"
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              {autoenhanceWebhookStatus.source === "none"
                ? "Webhook secret needed"
                : "Webhook authentication saved"}
            </span>
            <Link
              href="/admin/autoenhance-test"
              className="rounded-full border border-realtor-primary/20 bg-white px-3 py-1.5 text-xs font-semibold text-realtor-primary transition hover:border-realtor-primary/40 hover:bg-realtor-primary/5"
            >
              Open test sandbox
            </Link>
          </div>
        </div>

        <CredentialsForm
          provider="autoenhance"
          fields={[
            {
              name: "api_key",
              label: "Autoenhance API key",
              helper:
                "Create this in Autoenhance. For Vercel env fallback use AUTOENHANCE_API_KEY.",
            },
            {
              name: "webhook_secret",
              label: "Webhook secret",
              helper:
                "Use the exact same random secret in Autoenhance's webhook authentication field. For Vercel fallback use AUTOENHANCE_WEBHOOK_SECRET.",
            },
          ]}
          statuses={{
            api_key: autoenhanceApiKeyStatus,
            webhook_secret: autoenhanceWebhookStatus,
          }}
        />
          </div>
        </details>
      </section>
        ) },
        { id: "quickbooks", title: "QuickBooks", detail: "quickbooks-configuration", content: (
      <section id="quickbooks" className="scroll-mt-24 realtor-elevated-panel min-w-0 rounded-2xl p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              QuickBooks Online
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Create invoices for shoots and track what clients still owe.
            </p>
          </div>
          <span
            className={
              "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider " +
              (quickBooksReady
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : connection
                  ? "border-amber-200 bg-amber-50 text-amber-700"
                  : "border-realtor-primary/15 bg-white text-realtor-muted")
            }
          >
            {quickBooksStatus}
          </span>
        </div>

        {connection && !quickBooksScheduleConfigured &&
          <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Scheduled balance checks need setup. Use Refresh status on a booking to check its balance.
          </p>}
        <details
          id="quickbooks-configuration"
          open={Boolean((connection && !quickBooksReady) || !quickBooksConfigured || flashError)}
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Manage connection & invoice mapping
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        {qbReadError ? (
          <p className="mt-4 text-sm" role="alert">We couldn’t check your connection. Reload this page before making changes.</p>
        ) : connection ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl bg-realtor-soft p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-realtor-muted">
                {connection.environment === "production" ? "Live QuickBooks company" : "Test company · sandbox"}
              </p>
              <p className="mt-1 break-words font-semibold">{catalog?.company || connection.company_name || "Check connection"}</p>
              <p className="mt-1 text-sm">{quickBooksStatus}</p>
              {quickBooksReady && <p className="mt-2 text-sm">
                Open a booking and choose Details → Invoice and billing to review or check an invoice.
              </p>}
            </div>
            {!catalog && <p role="alert" className="text-sm text-amber-900">
              We couldn’t verify the company, services or sales tax codes. Reload this page or reconnect to QuickBooks.
            </p>}
            <ItemPicker key={connection.settings_version} catalog={catalog} version={connection.settings_version}
              environment={connection.environment} current={{
                item: connection.default_item_id ?? "", taxable: connection.taxable_code ?? "",
                untaxed: connection.untaxed_code ?? "", mode: connection.invoice_mode,
              }} />
            <div className="flex flex-wrap items-center gap-3 border-t border-realtor-primary/15 pt-3">
              {!catalog && quickBooksConfigured && <ConnectButton />}
              <DisconnectButton />
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-3">
            <p className="text-sm text-realtor-muted">
              Choose your Canadian QuickBooks Online company in Intuit. You’ll review its service and sales tax codes here before creating invoices.
            </p>
            {quickBooksConnectConfig.ok ? <>
              <p className="text-sm font-semibold">{quickBooksConnectConfig.environment === "production" ? "Live connection" : "Sandbox connection"}</p>
              <details className="text-sm text-realtor-muted">
                <summary className="cursor-pointer py-2">Intuit app setup</summary>
                Use this exact redirect address in Intuit
                <code className="block break-all text-xs">{quickBooksConnectConfig.redirectUri}</code>
              </details>
            </> :
              <p className="text-sm">{quickBooksConnectConfig.code === "studio_unavailable"
                ? quickBooksConnectConfig.message
                : "The site owner needs to finish Intuit app setup. Keep using QuickBooks as usual until the connection is ready."}</p>}
            <ConnectButton configurationError={quickBooksConnectConfig.ok ? undefined : "QuickBooks setup is pending."} />
          </div>
        )}
          </div>
        </details>
      </section>
        ) },
        { id: "ai-assistant", title: "AI assistant", detail: "ai-configuration", content: (
      <section id="ai-assistant" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              AI Assistant
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Powers admin planning and realtor-facing copy tools. Use the
              platform key or this company&apos;s own OpenAI key.
            </p>
          </div>
          {openAiConfigured ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              Configured
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-realtor-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              Optional
            </span>
          )}
        </div>

        <details
          id="ai-configuration"
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Configuration & diagnostics
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            How this works
          </p>
          <p className="mt-1 text-xs leading-relaxed text-realtor-muted">
            If a company saves its own key, its assistant calls OpenAI with
            that key. If not, the app falls back to the platform
            <code className="mx-1">OPENAI_API_KEY</code>. Anything that changes
            bookings still asks for confirmation first.
          </p>
        </div>

        <CredentialsForm
          provider="openai"
          fields={[
            {
              name: "api_key",
              label: "OpenAI API key",
              helper:
                "Starts with sk-. Create it in the OpenAI dashboard. We store it server-side only.",
            },
            {
              name: "model",
              label: "Model override",
              helper:
                "Optional. Leave blank to use the platform default model.",
              type: "text",
            },
          ]}
          statuses={{
            api_key: openAiApiKeyStatus,
            model: openAiModelStatus,
          }}
        />
        <OpenAITester />
          </div>
        </details>
      </section>
        ) },
        { id: "google-maps", title: "Google Maps", detail: "maps-configuration", content: (
      <section id="google-maps" className="scroll-mt-24 realtor-elevated-panel rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-realtor-text">
              Google Maps Routes
            </h2>
            <p className="mt-1 text-sm text-realtor-muted">
              Adds accurate drive-time warnings to Today. Without it, basic
              schedule and city checks still work.
            </p>
          </div>
          {googleMapsConfigured ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
              V2 enabled
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-realtor-primary/15 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
              V1 fallback
            </span>
          )}
        </div>

        <details
          id="maps-configuration"
          className="mt-5 rounded-xl border border-realtor-primary/12 bg-white/55"
        >
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-realtor-primary">
            Configuration & diagnostics
          </summary>
          <div className="border-t border-realtor-primary/10 px-4 pb-4">
        <div className="mt-4 rounded-2xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            Cost-safe fallback
          </p>
          <p className="mt-1 text-xs leading-relaxed text-realtor-muted">
            Use a server-side Google Maps key with the Routes API enabled.
            Keep your browser Places key separate. The app only calls this
            from server code and only requests route duration and distance.
          </p>
        </div>

        <CredentialsForm
          provider="google_maps"
          fields={[
            {
              name: "api_key",
              label: "Google Maps server API key",
              helper:
                "Enable Routes API. For Vercel env fallback use GOOGLE_MAPS_SERVER_API_KEY.",
            },
          ]}
          statuses={{ api_key: googleMapsApiKeyStatus }}
        />
          </div>
        </details>
      </section>
        ) },
        ]}
      />
    </div>
  );
}

function ConnectionGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="setting-list divide-y divide-realtor-primary/10">
        {children}
      </div>
    </section>
  );
}

function IntegrationOverviewRow({
  href,
  name,
  purpose,
  status,
  tone,
}: {
  href: string;
  name: string;
  purpose: string;
  status: string;
  tone: "ready" | "attention" | "neutral";
}) {
  const statusClass =
    tone === "ready"
      ? "bg-emerald-50 text-emerald-800"
      : tone === "attention"
        ? "bg-amber-50 text-amber-900"
        : "bg-realtor-soft text-realtor-muted";

  return (
    <a href={href} className="setting-row">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-realtor-text">
          {name}
        </span>
        <span className="mt-1 block text-xs leading-5 text-realtor-muted">
          {purpose}
        </span>
      </span>
      <span className={`setting-status ${statusClass}`}>
        {status}
      </span>
      <ChevronRight size={17} aria-hidden />
    </a>
  );
}
