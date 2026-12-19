import DeliverySummary from "../delivery/DeliverySummary";
import Link from "next/link";
import {
  CalendarDays,
  ChevronDown,
  Mail,
  MapPin,
  Phone,
  Route,
  ScanLine,
  Send,
} from "lucide-react";
import type { Metadata } from "next";

import { BOOKING_STATUSES } from "@/lib/booking/booking-status";
import { BUSINESS_TZ, businessDateTimeLocalToUtc } from "@/lib/booking/availability";
import type { InternalShootNotesSnapshot } from "@/lib/booking/internal-shoot-notes-core";
import { loadBookingInternalNotes } from "@/lib/booking/internal-shoot-notes-server";
import { labelForAddOn, labelForService } from "@/lib/booking/services";
import { requireAdmin } from "@/lib/auth/require-admin";
import { parseRealtorAIMemory, summarizeRealtorAIMemory } from "@/lib/realtors/memory";
import { getServerSupabase } from "@/lib/supabase/server";
import { Suspense, type ReactNode } from "react";
import { loadShootWeather, type ShootWeather } from "./weather";
import type { BookingStatus, Json } from "@/lib/supabase/database.types";
import AdminPageHeading from "../AdminPageHeading";
import InternalShootNotesEditor from "../internal-shoot-notes/InternalShootNotesEditor";
import { loadTodayCommandPreferences } from "./actions";
import DailyAIBriefPanel from "./DailyAIBriefPanel";
import OfflineTodaySnapshot, { type OfflineTodayData } from "./OfflineTodaySnapshot";
import type { TodayCommandPreferences } from "./preferences";

export const metadata: Metadata = { title: "Today" };
export const dynamic = "force-dynamic";

interface BookingRow {
  id: string;
  status: BookingStatus;
  scheduled_at: string | null;
  scheduled_ends_at: string | null;
  services: string[];
  add_ons: string[];
  square_footage: number | null;
  client_notes: string | null;
  unit_number: string | null;
  iguide_id: string | null;
  iguide_portal_id: string | null;
  properties: {
    street_address: string;
    city: string | null;
    province: string | null;
    postal_code: string | null;
  } | null;
  profiles: {
    full_name: string | null;
    email: string;
    phone: string | null;
    brokerage: string | null;
    internal_notes: string | null;
    delivery_cc_emails: string[] | null;
    ai_memory: Json | null;
  } | null;
}

export default async function AdminTodayPage() {
  const now = Date.now();
  const todayKey = localDateKey(new Date(now));
  const start = businessDateTimeLocalToUtc(`${todayKey}T00:00`);
  const end = businessDateTimeLocalToUtc(`${addDaysKey(todayKey, 1)}T00:00`);

  if (!start || !end) {
    return <p className="text-sm text-red-700">Could not build today view.</p>;
  }

  const admin = await requireAdmin();
  const supabase = await getServerSupabase();
  const { data: bookings, error } = await supabase
    .from("bookings")
    .select(
      "id, status, scheduled_at, scheduled_ends_at, services, add_ons, square_footage, client_notes, unit_number, iguide_id, iguide_portal_id, properties(street_address, city, province, postal_code), profiles(full_name, email, phone, brokerage, internal_notes, delivery_cc_emails, ai_memory)",
    )
    .eq("organization_id", admin.organizationId)
    .not("scheduled_at", "is", null)
    .gte("scheduled_at", start.toISOString())
    .lt("scheduled_at", end.toISOString())
    .neq("status", "cancelled")
    .order("scheduled_at", { ascending: true })
    .returns<BookingRow[]>();

  if (error) {
    return (
      <p className="text-sm text-red-700">Could not load today&apos;s shoots: {error.message}</p>
    );
  }

  const bookingIds = (bookings ?? []).map((booking) => booking.id);
  const [privateNotesByBooking, preferences] = await Promise.all([
    loadBookingInternalNotes({
      organizationId: admin.organizationId,
      actorId: admin.userId,
      bookingIds,
    }),
    loadTodayCommandPreferences(admin.organizationId),
  ]);

  const offlineTodayData: OfflineTodayData = {
    dateLabel: formatFullDate(start),
    updatedAt: new Date().toISOString(),
    shoots: (bookings ?? []).map((booking) => ({
      id: booking.id,
      time: booking.scheduled_at ? formatTime(booking.scheduled_at) : "Time TBD",
      address: booking.properties?.street_address ?? "Address not set",
      city: booking.properties?.city ?? "",
      packageName: booking.services.map(labelForService).join(", ") || "Package not set",
      status: BOOKING_STATUSES[booking.status].label,
    })),
  };

  const shoots = bookings ?? [];
  const next = shoots.find(
    (booking) =>
      (booking.status === "confirmed" || booking.status === "requested") &&
      booking.scheduled_at &&
      (Date.parse(booking.scheduled_at) >= now ||
        (booking.scheduled_ends_at && Date.parse(booking.scheduled_ends_at) > now)),
  );
  const routeHref = googleDayRouteHref(shoots);

  return (
    <div className="studio-index day-sheet">
      <OfflineTodaySnapshot userId={admin.userId} data={offlineTodayData} />
      <AdminPageHeading
        eyebrow={formatFullDate(start)}
        title="Today"
        meta={`${shoots.length} shoot${shoots.length === 1 ? "" : "s"}`}
        actions={
          routeHref ? (
            <a className="studio-link" href={routeHref} target="_blank" rel="noopener noreferrer">
              <Route size={17} aria-hidden="true" /> Open route
            </a>
          ) : undefined
        }
      />
      {shoots.length ? (
        <ol className="day-schedule" aria-label="Today’s shoots">
          {shoots.map((booking, index) => (
            <ShootCard
              key={booking.id}
              booking={booking}
              draftScope={admin.userId}
              privateShootNotes={
                privateNotesByBooking.get(booking.id) ?? { notes: null, revision: 0 }
              }
              org={admin.organizationId}
              preferences={preferences}
              spacing={preferences.showRouteWarnings ? routeSpacing(booking, shoots[index + 1]) : null}
              focus={
                booking === next && booking.scheduled_at
                  ? Date.parse(booking.scheduled_at) <= now
                    ? "Now"
                    : "Up next"
                  : null
              }
              weather={
                <Suspense fallback={<WeatherPlaceholder />}>
                  <DeferredShootWeather booking={booking} organizationId={admin.organizationId} />
                </Suspense>
              }
            />
          ))}
        </ol>
      ) : (
        <div className="studio-empty">
          <p>No shoots scheduled today.</p>
          <Link className="studio-link" href="/admin/bookings?view=agenda">
            See upcoming shoots →
          </Link>
        </div>
      )}
      <div className="day-links">
        <Link href="/admin/calendar" className="studio-link">
          <CalendarDays size={16} aria-hidden="true" />
          Calendar
        </Link>
        <Link href="/admin/delivery" className="studio-link">
          <Send size={16} aria-hidden="true" />
          Review deliveries
        </Link>
      </div>
      {preferences.showShootBrief && shoots.length > 0 && (
        <details className="day-extra">
          <summary>
            Daily AI brief
            <ChevronDown aria-hidden="true" size={16} />
          </summary>
          <DailyAIBriefPanel />
        </details>
      )}
    </div>
  );
}

function routeSpacing(booking: BookingRow, next?: BookingRow): string | null {
  if (!booking.scheduled_ends_at || !next?.scheduled_at) return null;
  const gap = Math.round((Date.parse(next.scheduled_at) - Date.parse(booking.scheduled_ends_at)) / 60000);
  if (!Number.isFinite(gap)) return null;
  const nextCity = next.properties?.city;
  const city = nextCity && nextCity !== booking.properties?.city ? " in " + nextCity : "";
  if (gap < 0) return "Next shoot" + city + " overlaps by " + Math.abs(gap) + " min";
  if (gap === 0) return "Back-to-back with the next shoot" + city;
  return gap + " min until the next shoot" + city;
}

function ShootCard({
  booking,
  draftScope,
  privateShootNotes,
  org,
  preferences,
  spacing,
  focus,
  weather,
}: {
  booking: BookingRow;
  draftScope: string;
  privateShootNotes: InternalShootNotesSnapshot;
  org: string;
  preferences: TodayCommandPreferences;
  spacing: string | null;
  focus: "Now" | "Up next" | null;
  weather: ReactNode;
}) {
  const property = booking.properties;
  const profile = booking.profiles;
  const addressLine = [
    property?.street_address,
    booking.unit_number ? `Unit ${booking.unit_number}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const services = [
    ...booking.services.map(labelForService),
    ...booking.add_ons.map(labelForAddOn),
  ];
  const agentMemory = preferences.showAgentMemory
    ? [
        profile?.internal_notes,
        ...summarizeRealtorAIMemory(parseRealtorAIMemory(profile?.ai_memory)),
      ].filter(Boolean)
    : [];
  const mapHref = googleMapHref(booking);

  return (
    <li className="day-shoot" data-focus={focus ? true : undefined}>
      <details open={Boolean(focus)}>
        <summary>
          <span className="day-hour">
            {booking.scheduled_at ? (
              <time dateTime={booking.scheduled_at}>{formatTime(booking.scheduled_at)}</time>
            ) : (
              "No time"
            )}
            {booking.scheduled_ends_at && (
              <time dateTime={booking.scheduled_ends_at}>
                {formatTime(booking.scheduled_ends_at)}
              </time>
            )}
          </span>
          <span className="day-place">
            <strong>{addressLine || "Address not set"}</strong>
            <span>{[property?.city, property?.postal_code].filter(Boolean).join(" ")}</span>
          </span>
          <span className="day-service">
            {profile?.full_name || profile?.email || "Unknown realtor"}
            <span>{services.join(" · ") || "No services listed"}</span>
          </span>
          <span className="day-state">
            {focus && <strong>{focus}</strong>}
            {(!focus || booking.status !== "confirmed") && (
              <span className="shoot-status" data-status={booking.status}>
                {BOOKING_STATUSES[booking.status].label}
              </span>
            )}
            {focus && booking.status === "confirmed" && <span className="sr-only">Confirmed</span>}
            <ChevronDown size={17} aria-hidden="true" />
          </span>
        </summary>
        <div className="day-details">
          <div className="day-actions">
            <Link className="studio-primary" href={`/admin/bookings/${booking.id}`}>
              Open booking
            </Link>
            {mapHref && (
              <a href={mapHref} target="_blank" rel="noopener noreferrer">
                <MapPin size={16} aria-hidden="true" />
                Map
              </a>
            )}
            {profile?.phone && (
              <a href={`tel:${profile.phone}`}>
                <Phone size={16} aria-hidden="true" />
                Call
              </a>
            )}
            {profile?.email && (
              <a href={`mailto:${profile.email}`}>
                <Mail size={16} aria-hidden="true" />
                Email
              </a>
            )}
          </div>
          {spacing && <p className="flex items-center gap-2 text-sm text-realtor-muted"><Route size={15} aria-hidden="true" />{spacing}</p>}
          <div className="day-media">
            {["confirmed", "shot", "editing"].includes(booking.status) && (
              <Link href={`/admin/bookings/${booking.id}?tab=tours#iguide`} prefetch={false}>
                <ScanLine size={15} aria-hidden="true" />
                Upload iGUIDE
              </Link>
            )}
            <Link href={`/admin/bookings/${booking.id}?tab=photos`} prefetch={false}>
              Add media
            </Link>
            <Link href={`/admin/bookings/${booking.id}?tab=delivery`} prefetch={false}>
              Delivery
            </Link>
          </div>
          {preferences.showBookingNotes && booking.client_notes && (
            <p className="day-note">
              <strong>Realtor notes</strong>
              {booking.client_notes}
            </p>
          )}
          {weather}
          {preferences.showBookingNotes && (
            <details className="day-extra">
              <summary>
                Private shoot notes{privateShootNotes.notes && <span>Saved</span>}
                <ChevronDown aria-hidden="true" size={16} />
              </summary>
              <InternalShootNotesEditor
                bookingId={booking.id}
                draftScope={draftScope}
                initialNotes={privateShootNotes.notes}
                initialRevision={privateShootNotes.revision}
              />
            </details>
          )}
          {(preferences.showShootBrief || agentMemory.length > 0 || profile?.brokerage) && (
            <details className="day-extra">
              <summary>
                Shoot details
                <ChevronDown aria-hidden="true" size={16} />
              </summary>
              {profile?.brokerage && <p>{profile.brokerage}</p>}
              {preferences.showShootBrief && (
                <ul className="list-disc pl-5">
                  {shootBriefItems(booking, preferences).map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
              {agentMemory.length > 0 && (
                <p className="whitespace-pre-wrap">
                  <strong>Agent memory</strong>
                  {"\n"}
                  {agentMemory.join("\n")}
                </p>
              )}
            </details>
          )}
          {preferences.showDeliverables && (
            <details className="day-extra">
              <summary>
                Delivery checklist
                <ChevronDown aria-hidden="true" size={16} />
              </summary>
              <Suspense fallback={<p>Checking the order…</p>}>
                <DeliverySummary org={org} actor={draftScope} id={booking.id} compact />
              </Suspense>
            </details>
          )}
        </div>
      </details>
    </li>
  );
}

function WeatherPlaceholder() {
  return (
    <span className="studio-weather studio-weather-placeholder" role="status">
      <span aria-hidden="true">◌</span> Loading forecast…
    </span>
  );
}

async function DeferredShootWeather({
  booking,
  organizationId,
}: {
  booking: BookingRow;
  organizationId: string;
}) {
  const weather = await loadShootWeather(booking, organizationId);
  return (
    <span className="studio-weather" aria-live="polite">
      <ShootWeatherLine weather={weather} />
    </span>
  );
}

function ShootWeatherLine({ weather }: { weather: ShootWeather | null }) {
  if (!weather) return <span>Forecast unavailable</span>;
  const condition =
    weather.temperatureC != null
      ? `${Math.round(weather.temperatureC)}°${weather.weatherCode != null ? ` ${shortWeatherLabel(weather.weatherCode)}` : ""}`
      : weather.weatherCode != null
        ? shortWeatherLabel(weather.weatherCode)
        : null;
  const chips = [
    condition,
    weather.windKph != null ? `${Math.round(weather.windKph)} km/h wind` : null,
    weather.cloudCover != null ? `${weather.cloudCover}% clouds` : null,
    weather.precipitationProbability != null ? `${weather.precipitationProbability}% rain` : null,
  ].filter((chip): chip is string => Boolean(chip));

  if (!chips.length) return <span>Forecast unavailable</span>;

  return (
    <>
      {chips.map((chip) => (
        <span
          key={chip}
          className="whitespace-nowrap text-xs font-medium after:ml-1.5 after:text-realtor-muted/40 after:content-['•'] last:after:hidden"
        >
          {chip}
        </span>
      ))}
    </>
  );
}

function shortWeatherLabel(code: number): string {
  if (code === 0) return "clear";
  if (code <= 3) return "cloudy";
  if (code <= 48) return "fog";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "showers";
  if (code <= 86) return "snow";
  if (code <= 99) return "storm";
  return "weather";
}

function googleDayRouteHref(bookings: BookingRow[]): string | undefined {
  const addresses = bookings.map(fullAddress).filter(Boolean);
  if (addresses.length === 0) return undefined;
  if (addresses.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addresses[0])}`;
  }
  const qs = new URLSearchParams({
    api: "1",
    origin: addresses[0],
    destination: addresses[addresses.length - 1],
    travelmode: "driving",
  });
  const waypoints = addresses.slice(1, -1);
  if (waypoints.length > 0) qs.set("waypoints", waypoints.join("|"));
  return `https://www.google.com/maps/dir/?${qs.toString()}`;
}

function googleMapHref(booking: BookingRow): string | undefined {
  const query = fullAddress(booking);
  if (!query) return undefined;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function fullAddress(booking: BookingRow): string {
  return [
    booking.properties?.street_address,
    booking.unit_number ? `Unit ${booking.unit_number}` : null,
    booking.properties?.city,
    booking.properties?.province,
    booking.properties?.postal_code,
  ]
    .filter(Boolean)
    .join(", ");
}

function shootBriefItems(booking: BookingRow, preferences: TodayCommandPreferences): string[] {
  const items: string[] = [];
  const serviceText = [...booking.services, ...booking.add_ons].join(" ").toLowerCase();

  if (booking.square_footage && booking.square_footage >= 3000) {
    items.push("Allow extra time for exteriors and floor plans at this larger property.");
  }
  if (serviceText.includes("iguide") || booking.iguide_id || booking.iguide_portal_id) {
    items.push("Confirm basement access and measurements before leaving.");
  }
  if (serviceText.includes("video") || serviceText.includes("reel")) {
    items.push("Capture vertical clips, exterior movement and an intro or outro.");
  }
  if (preferences.showAgentMemory && booking.profiles?.delivery_cc_emails?.length) {
    items.push(
      `${booking.profiles.delivery_cc_emails.length} saved CC email${booking.profiles.delivery_cc_emails.length === 1 ? "" : "s"} will be included on delivery.`,
    );
  }

  return items.length
    ? items.slice(0, 6)
    : ["Check access, lights, the lockbox and any must-have rooms on arrival."];
}

function localDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function addDaysKey(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatFullDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(date);
}

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
