import "server-only";

import { randomUUID } from "node:crypto";
import { getQuickBooksConnectConfiguration, type QuickBooksConnectConfiguration } from "./connect-config";
import { openQuickBooks, sealQuickBooks } from "./token-store";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";

import { apiBaseUrl, refreshAccessToken, type QBOEnvironment } from "./oauth";

/**
 * Authenticated QuickBooks Online REST client.
 *
 * Usage:
 *   const qb = await getQBClient({ organizationId });     // throws if not connected
 *   const customer = await qb.query(...);
 *
 * Auto-refreshes the access token when it's within 60s of expiry, and
 * persists the new tokens back to `quickbooks_connection`. Refresh
 * tokens themselves rotate on every refresh — Intuit issues a new one
 * each time, and the old one stops working after a grace window.
 */

type ConnectionRow = Database["public"]["Tables"]["quickbooks_connection"]["Row"];

import { createQBOTransport, QBOError } from "./transport";
export { QBOError } from "./transport";

export interface QBOClient {
  environment: QBOEnvironment;
  /** Private provider identifier for requests to Intuit only. */
  realmId: string;
  /** Workspace-independent company reference for database comparisons. */
  companyRef: string;
  /** Raw request helper — returns parsed JSON. */
  request<T = unknown>(
    path: string,
    init?: {
      method?: "GET" | "POST" | "PUT";
      body?: Record<string, unknown>;
      query?: Record<string, string>;
    },
  ): Promise<T>;
  /** QBO's pseudo-SQL query endpoint. */
  query<T = unknown>(queryString: string): Promise<T>;
}

export interface QBConnectionScope {
  organizationId: string;
  settingsVersion?: string;
}

/**
 * Load the singleton connection row, refresh the token if needed, and
 * return a client. Throws if no connection exists — caller should
 * surface that as "connect QuickBooks first" in the UI.
 */
export async function getQBClient(scope: QBConnectionScope): Promise<QBOClient> {
  const supabase = getServiceSupabase();
  const orgId = scope.organizationId;
  const { data: conn, error } = await supabase
    .from("quickbooks_connection")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle<ConnectionRow>();

  if (error) throw new Error("Unable to read QuickBooks connection.");
  if (!conn) throw new QBOError("QuickBooks is not connected.", 401, "");

  const config = getQuickBooksConnectConfiguration(process.env, orgId);
  if (
    !config.ok ||
    config.environment !== conn.environment ||
    !/^[0-9]{1,64}$/.test(conn.realm_id) ||
    (scope.settingsVersion && scope.settingsVersion !== conn.settings_version)
  ) {
    throw new QBOError("Check the company and environment in QuickBooks settings.", 409);
  }
  const session = openQuickBooks(config, conn);
  const accessToken = await ensureFreshToken(conn, config, session);
  const base = apiBaseUrl(conn.environment);

  const request = createQBOTransport({ base, realmId: session.realmId, accessToken });

  return {
    environment: conn.environment,
    realmId: session.realmId,
    companyRef: conn.realm_id,
    request,
    query<T = unknown>(q: string) {
      return request<T>("/query", { query: { query: q } });
    },
  };
}

/**
 * Check the stored access token; if it's missing or within 60s of
 * expiry, refresh via the refresh_token and persist both new tokens.
 */
async function ensureFreshToken(
  conn: ConnectionRow,
  config: Extract<QuickBooksConnectConfiguration, { ok: true }>,
  session: ReturnType<typeof openQuickBooks>,
): Promise<string> {
  const now = Date.now();
  const expiresAt = conn.access_token_expires_at ? new Date(conn.access_token_expires_at).getTime() : 0;

  if (expiresAt - now > 60_000) {
    return session.accessToken;
  }

  // Compare-and-swap on a non-secret version. An overlapping request must not
  // rotate the same refresh token or overwrite a newer OAuth connection.
  const supabase = getServiceSupabase();
  const claim = randomUUID();
  const { data: lease, error } = await supabase
    .from("quickbooks_connection")
    .update({ token_version: claim, refresh_until: new Date(now + 30_000).toISOString() })
    .eq("organization_id", conn.organization_id)
    .eq("settings_version", conn.settings_version)
    .eq("token_version", conn.token_version)
    .or("refresh_until.is.null,refresh_until.lt." + new Date(now).toISOString())
    .select("id")
    .maybeSingle();
  if (error || !lease) throw new QBOError("QuickBooks is reconnecting. Try again shortly.", 409);

  const tokens = await refreshAccessToken({
    refreshToken: session.refreshToken, clientId: config.clientId, clientSecret: config.clientSecret,
  });
  const sealed = sealQuickBooks(config, conn.organization_id, {
    realmId: session.realmId, refreshToken: tokens.refresh_token, accessToken: tokens.access_token,
  });
  const { data: saved, error: saveError } = await supabase
    .from("quickbooks_connection")
    .update({
      refresh_token: sealed.refresh_token,
      access_token: null,
      access_token_expires_at: new Date(now + tokens.expires_in * 1000).toISOString(),
      token_version: randomUUID(),
      refresh_until: null,
    })
    .eq("organization_id", conn.organization_id)
    .eq("token_version", claim)
    .eq("realm_id", conn.realm_id)
    .eq("environment", conn.environment)
    .select("id")
    .maybeSingle();
  if (saveError || !saved)
    throw new QBOError("QuickBooks session could not be saved. Reconnect in Settings.", 409);
  return tokens.access_token;
}
