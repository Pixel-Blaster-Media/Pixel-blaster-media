import type { QBOEnvironment } from "./oauth";

export const QUICKBOOKS_CALLBACK_PATH = "/api/integrations/quickbooks/callback";

type ConfigurationError = "not_configured" | "invalid_app_url" | "invalid_environment" | "studio_unavailable";
export type QuickBooksConnectConfiguration =
  | { ok: false; code: ConfigurationError; message: string }
  | {
      ok: true;
      clientId: string;
      clientSecret: string;
      tokenKey: string;
      companyKey: string;
      redirectUri: string;
      environment: QBOEnvironment;
      organizationId: string | null;
    };

/** Server callers share one preflight. Never send a successful result to a client. */
export function getQuickBooksConnectConfiguration(
  env: Record<string, string | undefined>,
  studio?: string,
): QuickBooksConnectConfiguration {
  // Optional single-studio rollout. The server rechecks the restriction at
  // consent, on the callback, and before reading any accounting records.
  const organizationId = env.QUICKBOOKS_ORGANIZATION_ID?.trim().toLowerCase() ?? null;
  if (
    organizationId !== null &&
    (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(organizationId) ||
      (studio !== undefined && studio !== organizationId))
  ) {
    return {
      ok: false,
      code: "studio_unavailable",
      message: quickBooksConnectErrorMessage("studio_unavailable"),
    };
  }
  const required = ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET", "NEXT_PUBLIC_APP_URL"] as const;
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) {
    return {
      ok: false,
      code: "not_configured",
      message: `QuickBooks connection setup is incomplete. Configure ${missing.join(", ")} on the booking app, then reload this page.`,
    };
  }
  const tokenKey = env.QUICKBOOKS_TOKEN_KEY?.trim().toLowerCase() ?? "";
  const companyKey = env.QUICKBOOKS_COMPANY_KEY?.trim().toLowerCase() ?? "";
  if (!/^[a-f0-9]{64}$/.test(tokenKey) || !/^[a-f0-9]{64}$/.test(companyKey) || tokenKey === companyKey) {
    return { ok: false, code: "not_configured", message: "QuickBooks secure storage needs setup." };
  }
  const environment = env.QUICKBOOKS_ENVIRONMENT?.trim() || "sandbox";
  if (environment !== "sandbox" && environment !== "production") {
    return {
      ok: false,
      code: "invalid_environment",
      message: quickBooksConnectErrorMessage("invalid_environment"),
    };
  }
  const appUrl = env.NEXT_PUBLIC_APP_URL!.trim();
  let app: URL;
  try {
    app = new URL(appUrl);
  } catch {
    return { ok: false, code: "invalid_app_url", message: quickBooksConnectErrorMessage("invalid_app_url") };
  }
  const localSandbox =
    environment === "sandbox" &&
    app.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);
  if (
    (app.protocol !== "https:" && !localSandbox) ||
    app.username ||
    app.password ||
    app.pathname !== "/" ||
    app.search ||
    app.hash ||
    /[\s\\]/.test(appUrl)
  ) {
    return { ok: false, code: "invalid_app_url", message: quickBooksConnectErrorMessage("invalid_app_url") };
  }
  return {
    ok: true,
    organizationId,
    tokenKey,
    companyKey,
    clientId: env.QUICKBOOKS_CLIENT_ID!.trim(),
    clientSecret: env.QUICKBOOKS_CLIENT_SECRET!.trim(),
    redirectUri: new URL(QUICKBOOKS_CALLBACK_PATH, app.origin).toString(),
    environment,
  };
}

/** Only allowlisted guidance is displayed; provider error text is never echoed. */
export function quickBooksConnectErrorMessage(code: string): string {
  switch (code) {
    case "studio_unavailable":
      return "QuickBooks connections are not enabled for this studio.";
    case "not_configured":
      return "QuickBooks connection setup is incomplete. Check the server credentials, secure storage and booking app URL.";
    case "invalid_app_url":
      return "QuickBooks cannot connect because NEXT_PUBLIC_APP_URL is not a valid secure app URL. Correct it on the booking app, then try again.";
    case "invalid_environment":
      return "QUICKBOOKS_ENVIRONMENT must be sandbox or production. Use the matching Intuit app credentials.";
    case "state_mismatch":
    case "state_context_mismatch":
      return "The QuickBooks connection session expired or changed. Open Connections on the booking app and start again with the same admin account.";
    case "access_denied":
      return "QuickBooks access was not granted. Your existing connection has not been changed.";
    case "token_exchange_failed":
      return "QuickBooks could not complete authorization. Check that the Intuit credentials and registered redirect URI match this booking app, then try again.";
    case "persist_failed":
      return "QuickBooks authorized access, but the booking app could not save the connection. Contact the administrator before retrying.";
    case "company_verification":
      return "Check that you selected a Canadian QuickBooks Online company with sales tax set up, then reconnect.";
    case "disconnected_locally":
      return "Booking disconnected. Finish removing access in the QuickBooks Apps page.";
    case "disconnect_failed":
      return "The connection changed. Reload this page and try disconnecting again.";
    default:
      return "QuickBooks could not start or complete the connection. Reload Connections and try again. If it continues, contact the administrator.";
  }
}
