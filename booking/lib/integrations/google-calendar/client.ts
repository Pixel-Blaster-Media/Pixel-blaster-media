import "server-only";

import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";

import {
  refreshAccessToken,
  type TokenResponse,
} from "./oauth";
import {
  deleteGoogleCalendarEventStrict,
  insertGoogleCalendarEvent,
  updateGoogleCalendarEvent,
  GoogleCalendarError,
  type GoogleCalendarCreatedEvent,
  type GoogleCalendarMutationInput,
} from "./event-mutation-core";

export { GoogleCalendarError } from "./event-mutation-core";

type ConnectionRow =
  Database["public"]["Tables"]["google_calendar_connection"]["Row"];

/** 5-minute safety margin before the stored expiry — avoids mid-call token death. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** Bound every Google freeBusy caller, including customer availability. */
const FREE_BUSY_REQUEST_TIMEOUT_MS = 20_000;

function googleCalendarErrorReason(body: string): string | undefined {
  try {
    const payload = JSON.parse(body) as {
      error?: { errors?: Array<{ reason?: unknown }> };
    };
    const reason = payload.error?.errors?.find(
      (entry) => typeof entry.reason === "string",
    )?.reason;
    return typeof reason === "string" ? reason : undefined;
  } catch {
    return undefined;
  }
}

export interface GoogleCalendarClient {
  connectionId: number;
  calendarId: string;
  displayName: string;
  sourceColor: string;
  sourceType: "primary" | "external";
  showOnAdminCalendar: boolean;
  blockAvailability: boolean;
  writeBookings: boolean;
  /** ISO UTC timestamps where the connected calendar is BUSY within [from, to]. */
  getBusy(from: Date, to: Date): Promise<{ start: Date; end: Date }[]>;
  /** Calendar events in [from, to], used by the admin calendar display. */
  getEvents(from: Date, to: Date): Promise<GoogleCalendarEvent[]>;
  /** Create an event, returning Google's event id + html link for storage on the booking. */
  createEvent(input: CreateEventInput, eventId?: string): Promise<CreatedEvent>;
  /** Update an existing event's booking details in place. */
  updateEvent(eventId: string, input: CreateEventInput): Promise<CreatedEvent>;
  /** Delete only an owned event; markerless legacy adoption must be explicit. */
  deleteEvent(
    eventId: string,
    ownership: {
      bookingId: string;
      organizationId: string;
      allowMarkerlessLegacy?: boolean;
    },
  ): Promise<void>;
}

type CreateEventInput = GoogleCalendarMutationInput;
type CreatedEvent = GoogleCalendarCreatedEvent;

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start: Date;
  end: Date;
  allDay: boolean;
  transparent: boolean;
}

export interface GoogleCalendarSource {
  id: number;
  calendarId: string;
  displayName: string;
  sourceColor: string;
  googleAccountEmail: string;
  sourceType: "primary" | "external";
  showOnAdminCalendar: boolean;
  blockAvailability: boolean;
  writeBookings: boolean;
  connectedAt: string;
}

export interface CalendarConnectionScope {
  organizationId?: string;
}

function organizationId(scope?: CalendarConnectionScope): string {
  return scope?.organizationId ?? DEFAULT_ORGANIZATION_ID;
}

export async function getGoogleCalendarConnection(
  scope?: CalendarConnectionScope,
): Promise<ConnectionRow | null> {
  const supabase = getServiceSupabase();
  const orgId = organizationId(scope);
  const scoped = await supabase
    .from("google_calendar_connection")
    .select("*")
    .eq("organization_id", orgId)
    .eq("write_bookings", true)
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<ConnectionRow>();

  if (scoped.error) {
    throw new Error("Load Google Calendar connection failed");
  }
  return scoped.data ?? null;
}

async function getGoogleCalendarConnections(
  scope?: CalendarConnectionScope & {
    showOnAdminCalendar?: boolean;
    blockAvailability?: boolean;
  },
): Promise<ConnectionRow[]> {
  const supabase = getServiceSupabase();
  const orgId = organizationId(scope);
  let query = supabase
    .from("google_calendar_connection")
    .select("*")
    .eq("organization_id", orgId)
    .order("write_bookings", { ascending: false })
    .order("connected_at", { ascending: true });

  if (typeof scope?.showOnAdminCalendar === "boolean") {
    query = query.eq("show_on_admin_calendar", scope.showOnAdminCalendar);
  }
  if (typeof scope?.blockAvailability === "boolean") {
    query = query.eq("block_availability", scope.blockAvailability);
  }

  const result = await query.returns<ConnectionRow[]>();
  if (result.error) {
    throw new Error("Load Google Calendar connections failed");
  }
  return result.data ?? [];
}

export async function getGoogleCalendarSources(
  scope?: CalendarConnectionScope,
): Promise<GoogleCalendarSource[]> {
  const rows = await getGoogleCalendarConnections(scope);
  return rows.map(calendarSourceFromRow);
}

/**
 * Load the connection row + (if needed) refresh the access token. Returns
 * null when the admin hasn't connected a calendar yet — availability code
 * should treat this as "no additional busy blocks to union in" and move on.
 */
export async function getGoogleCalendarClient(
  scope?: CalendarConnectionScope,
): Promise<GoogleCalendarClient | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  const conn = await getGoogleCalendarConnection(scope);
  if (!conn) return null;

  return clientFromConnection(conn, clientId, clientSecret);
}

export async function getGoogleCalendarClients(
  scope?: CalendarConnectionScope & {
    showOnAdminCalendar?: boolean;
    blockAvailability?: boolean;
  },
): Promise<GoogleCalendarClient[]> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const rows = await getGoogleCalendarConnections(scope);
  if (rows.length === 0) return [];
  if (!clientId || !clientSecret) {
    if (scope?.blockAvailability) throw new Error("Google Calendar configuration is unavailable");
    return [];
  }
  // Each organization has at most one write target. A filter may have
  // excluded that row, in which case its shared token is still needed.
  const primary = rows.find((row) => row.write_bookings);
  const filtered = scope?.blockAvailability !== undefined || scope?.showOnAdminCalendar !== undefined;
  const tokenSource = primary ?? (filtered ? await getGoogleCalendarConnection({
    organizationId: organizationId(scope),
  }) : null) ?? rows[0];
  return clientsForRows(rows, tokenSource, clientId, clientSecret);
}

/** One request-scoped read for the sidebar and visible calendars. Keep the
 * connection rows on the server, including the primary if it's hidden. */
export async function loadAdminCalendarConnections(organizationId: string) {
  const rows = await getGoogleCalendarConnections({ organizationId });
  return {
    sources: rows.map(calendarSourceFromRow),
    async visibleClients(): Promise<GoogleCalendarClient[]> {
      const visible = rows.filter((row) => row.show_on_admin_calendar === true);
      const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
      if (!visible.length) return [];
      if (!clientId || !clientSecret) throw new Error("Google Calendar configuration is unavailable");
      const tokenSource = rows.find((row) => row.write_bookings) ?? visible[0];
      return clientsForRows(visible, tokenSource, clientId, clientSecret);
    },
  };
}

async function clientsForRows(
  rows: ConnectionRow[],
  sharedTokenSource: ConnectionRow,
  clientId: string,
  clientSecret: string,
): Promise<GoogleCalendarClient[]> {
  const sharedAccessToken = await ensureAccessToken(
    sharedTokenSource,
    clientId,
    clientSecret,
  );
  return Promise.all(
    rows.map((row) =>
      clientFromConnection(row, clientId, clientSecret, sharedAccessToken),
    ),
  );
}

async function clientFromConnection(
  conn: ConnectionRow,
  clientId: string,
  clientSecret: string,
  sharedAccessToken?: string,
): Promise<GoogleCalendarClient> {
  const accessToken =
    sharedAccessToken ?? await ensureAccessToken(conn, clientId, clientSecret);
  const calendarId = conn.calendar_id || "primary";

  return {
    connectionId: conn.id,
    calendarId,
    displayName: calendarSourceName(conn),
    sourceColor: calendarSourceColor(conn),
    sourceType: conn.source_type ?? "primary",
    showOnAdminCalendar: conn.show_on_admin_calendar ?? true,
    blockAvailability: conn.block_availability ?? true,
    writeBookings: conn.write_bookings ?? true,
    async getBusy(from, to) {
      return queryFreeBusy(accessToken, calendarId, from, to);
    },
    async getEvents(from, to) {
      return listEvents(accessToken, calendarId, from, to);
    },
    async createEvent(input, eventId) {
      return insertGoogleCalendarEvent({
        fetchImpl: fetch,
        accessToken,
        calendarId,
        input,
        eventId,
      });
    },
    async updateEvent(eventId, input) {
      return updateGoogleCalendarEvent({
        fetchImpl: fetch,
        accessToken,
        calendarId,
        eventId,
        input,
      });
    },

    async deleteEvent(eventId, ownership) {
      await deleteGoogleCalendarEventStrict({
        fetchImpl: fetch,
        accessToken,
        calendarId,
        eventId,
        ...ownership,
      });
    },
  };
}

function calendarSourceFromRow(conn: ConnectionRow): GoogleCalendarSource {
  return {
    id: conn.id,
    calendarId: conn.calendar_id || "primary",
    displayName: calendarSourceName(conn),
    sourceColor: calendarSourceColor(conn),
    googleAccountEmail: conn.google_account_email,
    sourceType: conn.source_type ?? "primary",
    showOnAdminCalendar: conn.show_on_admin_calendar ?? true,
    blockAvailability: conn.block_availability ?? true,
    writeBookings: conn.write_bookings ?? true,
    connectedAt: conn.connected_at,
  };
}

function calendarSourceColor(conn: ConnectionRow): string {
  return conn.source_color || (conn.write_bookings ? "#3f7356" : "#2f80b7");
}

function calendarSourceName(conn: ConnectionRow): string {
  return (
    conn.display_name?.trim() ||
    (conn.write_bookings ? "Main booking calendar" : null) ||
    conn.calendar_id ||
    conn.google_account_email ||
    "Google Calendar"
  );
}

async function ensureAccessToken(
  conn: ConnectionRow,
  clientId: string,
  clientSecret: string,
): Promise<string> {
  const now = Date.now();
  const expires = conn.access_token_expires_at
    ? new Date(conn.access_token_expires_at).getTime()
    : 0;
  if (conn.access_token && expires - REFRESH_MARGIN_MS > now) {
    return conn.access_token;
  }

  const refreshed = await refreshAccessToken({
    refreshToken: conn.refresh_token,
    clientId,
    clientSecret,
  });

  const expiresAt = new Date(
    Date.now() + refreshed.expires_in * 1000,
  ).toISOString();

  const supabase = getServiceSupabase();
  await supabase
    .from("google_calendar_connection")
    .update({
      access_token: refreshed.access_token,
      access_token_expires_at: expiresAt,
      // Google re-issues the refresh_token only on explicit re-consent; the
      // refresh call normally returns nothing here. Keep the existing one.
      ...(refreshed.refresh_token
        ? { refresh_token: refreshed.refresh_token }
        : {}),
    })
    .eq("id", conn.id);

  return refreshed.access_token;
}

async function queryFreeBusy(
  accessToken: string,
  calendarId: string,
  from: Date,
  to: Date,
): Promise<{ start: Date; end: Date }[]> {
  const res = await fetch(
    "https://www.googleapis.com/calendar/v3/freeBusy",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        items: [{ id: calendarId }],
      }),
      signal: AbortSignal.timeout(FREE_BUSY_REQUEST_TIMEOUT_MS),
    },
  );

  if (!res.ok) {
    const body = await res.text();
    throw new GoogleCalendarError(
      `Google Calendar freeBusy query failed (${res.status})`,
      res.status,
      googleCalendarErrorReason(body),
    );
  }

  const json = (await res.json()) as {
    calendars?: Record<string, { busy?: { start: string; end: string }[] }>;
  };
  const busy = json.calendars?.[calendarId]?.busy ?? [];
  return busy.map((b) => ({
    start: new Date(b.start),
    end: new Date(b.end),
  }));
}

async function listEvents(
  accessToken: string,
  calendarId: string,
  from: Date,
  to: Date,
): Promise<GoogleCalendarEvent[]> {
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
  );
  url.searchParams.set("timeMin", from.toISOString());
  url.searchParams.set("timeMax", to.toISOString());
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("showDeleted", "false");

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new GoogleCalendarError(
      `Google Calendar events.list failed (${res.status})`,
      res.status,
    );
  }

  const json = (await res.json()) as {
    items?: Array<{
      id?: string;
      summary?: string;
      description?: string;
      location?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      transparency?: string;
    }>;
  };

  return (json.items ?? [])
    .map((event) => normalizeListedEvent(event))
    .filter((event): event is GoogleCalendarEvent => Boolean(event));
}

function normalizeListedEvent(event: {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  transparency?: string;
}): GoogleCalendarEvent | null {
  if (!event.id) return null;
  const startRaw = event.start?.dateTime ?? event.start?.date;
  const endRaw = event.end?.dateTime ?? event.end?.date;
  if (!startRaw || !endRaw) return null;

  const allDay = Boolean(event.start?.date);
  return {
    id: event.id,
    summary: event.summary?.trim() || "Google Calendar event",
    description: event.description,
    location: event.location,
    htmlLink: event.htmlLink,
    start: allDay ? dateOnlyToUtc(event.start?.date ?? startRaw) : new Date(startRaw),
    end: allDay ? dateOnlyToUtc(event.end?.date ?? endRaw) : new Date(endRaw),
    allDay,
    transparent: event.transparency === "transparent",
  };
}

function dateOnlyToUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export async function persistTokens(args: {
  organizationId?: string;
  googleAccountEmail: string;
  refreshToken: string;
  accessToken: string;
  expiresInSeconds: number;
  calendarId?: string;
  connectedBy?: string | null;
}): Promise<void> {
  const supabase = getServiceSupabase();
  const expiresAt = new Date(
    Date.now() + args.expiresInSeconds * 1000,
  ).toISOString();
  const tokenPayload = {
    google_account_email: args.googleAccountEmail,
    refresh_token: args.refreshToken,
    access_token: args.accessToken,
    access_token_expires_at: expiresAt,
    connected_by: args.connectedBy ?? null,
  };
  const sourcePayload = {
    ...tokenPayload,
    organization_id: organizationId(args),
    calendar_id: args.calendarId ?? "primary",
    display_name: "Main booking calendar",
    source_color: "#3f7356",
    source_type: "primary" as const,
    show_on_admin_calendar: true,
    block_availability: true,
    write_bookings: true,
  };

  const existing = await getGoogleCalendarConnection({
    organizationId: organizationId(args),
  });
  if (existing) {
    const updated = await supabase
      .from("google_calendar_connection")
      .update(tokenPayload)
      .eq("organization_id", organizationId(args))
      .eq("id", existing.id);
    if (updated.error) {
      throw new Error("Save Google Calendar connection failed");
    }
    return;
  }

  const inserted = await supabase
    .from("google_calendar_connection")
    .insert(sourcePayload);
  if (inserted.error) {
    throw new Error("Save Google Calendar connection failed");
  }
}

export async function deleteGoogleCalendarConnection(
  scope: CalendarConnectionScope & { organizationId: string },
): Promise<ConnectionRow | null> {
  const supabase = getServiceSupabase();
  const orgId = organizationId(scope);
  const conn = await getGoogleCalendarConnection(scope);
  const deleted = await supabase
    .from("google_calendar_connection")
    .delete()
    .eq("organization_id", orgId);
  if (deleted.error) {
    throw new Error("Delete Google Calendar connections failed");
  }
  return conn;
}

export function tokensFromExchange(tr: TokenResponse): {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string | null;
} {
  return {
    accessToken: tr.access_token,
    expiresInSeconds: tr.expires_in,
    refreshToken: tr.refresh_token ?? null,
  };
}
