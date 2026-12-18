import Link from "next/link";
import { CalendarDays, ChevronRight, Search } from "lucide-react";

import {
  parseAdminSearchCursor,
  type BookingSearchCursor,
} from "@/lib/booking/admin-search-cursor";
import { BUSINESS_TZ, businessDateTimeLocalToUtc } from "@/lib/booking/availability";
import { BOOKING_STATUSES, isCancellable } from "@/lib/booking/booking-status";
import { labelForService } from "@/lib/booking/services";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getServerSupabase } from "@/lib/supabase/server";
import type { BookingStatus, Database } from "@/lib/supabase/database.types";

import AdminPageHeading from "../AdminPageHeading";
import CancelBookingButton from "./CancelBookingButton";

export const metadata = { title: "Bookings" };
export const dynamic = "force-dynamic";

interface BookingRow {
  _cursor?: BookingSearchCursor;
  id: string;
  status: BookingStatus;
  scheduled_at: string | null;
  unit_number?: string | null;
  services: string[];
  created_at: string;
  properties: { street_address: string; city: string | null } | null;
  profiles: { full_name: string | null; email: string } | null;
}

const FILTERS: { id: "active" | "all" | BookingStatus; label: string }[] = [
  { id: "all", label: "All statuses" },
  { id: "active", label: "Active" },
  { id: "requested", label: "Requested" },
  { id: "confirmed", label: "Confirmed" },
  { id: "shot", label: "Shot" },
  { id: "editing", label: "Editing" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
];

const VIEWS = [
  { id: "recent", label: "Recent", href: "/admin/bookings" },
  { id: "agenda", label: "Agenda", href: "/admin/bookings?view=agenda" },
  { id: "all", label: "All bookings", href: "/admin/bookings?filter=all" },
] as const;

const dateKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TZ,
  hour: "numeric",
  minute: "2-digit",
});
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TZ,
  weekday: "long",
  month: "short",
  day: "numeric",
});

function dayLabel(iso: string, today: string) {
  const date = new Date(iso);
  const key = dateKey.format(date);
  // Compare local calendar dates, even across a 23 or 25 hour day.
  const distance = (Date.parse(key) - Date.parse(today)) / 86400000;
  const relative =
    distance === 0 ? "Today" : distance === 1 ? "Tomorrow" : distance === -1 ? "Yesterday" : null;
  const year = key.slice(0, 4) === today.slice(0, 4) ? "" : `, ${key.slice(0, 4)}`;
  return `${relative ? relative + " · " : ""}${dateLabel.format(date)}${year}`;
}

type Params = { view?: string; filter?: string; q?: string; after?: string };

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q.trim() : "";
  // A search always covers the archive, including unscheduled and cancelled work.
  const view =
    search || params.filter || params.view === "all"
      ? "all"
      : params.view === "agenda"
        ? "agenda"
        : "recent";
  const filter = FILTERS.find((f) => f.id === params.filter)?.id ?? "all";
  const after = parseAdminSearchCursor(params.after, "booking");
  const admin = await requireAdmin();
  const supabase = await getServerSupabase();
  const now = new Date();
  const today = dateKey.format(now);
  const start = businessDateTimeLocalToUtc(`${today}T00:00`)?.toISOString();
  if (!start) return <p role="alert">Could not load the schedule.</p>;

  const loadRows = async () => {
    if (view === "all") {
      const args: Database["public"]["Functions"]["admin_booking_search"]["Args"] = {
        p_organization_id: admin.organizationId,
        p_query: search,
        p_filter: filter,
        p_after: after,
      };
      // SSR 0.5 loses RPC inference; args remain checked against Database.
      return supabase.rpc("admin_booking_search", args as never);
    }

    const ascending = view === "agenda";
    const schedule = supabase
      .from("bookings")
      .select(
        "id, status, scheduled_at, unit_number, services, created_at, properties!inner(street_address, city), profiles!inner(full_name, email)",
      )
      .eq("organization_id", admin.organizationId)
      .eq("properties.organization_id", admin.organizationId)
      .eq("profiles.organization_id", admin.organizationId)
      .neq("status", "cancelled");
    if (ascending) schedule.gte("scheduled_at", start);
    else schedule.lte("scheduled_at", now.toISOString());
    // Use only the validated timestamp and UUID. Preserve SQL microseconds for ties.
    if (after?.scheduled_at) {
      const op = ascending ? "gt" : "lt";
      schedule.or(
        `scheduled_at.${op}.${after.scheduled_at},and(scheduled_at.eq.${after.scheduled_at},id.${op}.${after.id})`,
      );
    }
    return schedule.order("scheduled_at", { ascending }).order("id", { ascending }).limit(51);
  };

  const [{ data, error }, unscheduled] = await Promise.all([
    loadRows(),
    view === "all"
      ? null
      : supabase
          .from("bookings")
          .select("id", { head: true, count: "exact" })
          .eq("organization_id", admin.organizationId)
          .eq("status", "requested")
          .is("scheduled_at", null),
  ]);
  if (error)
    return (
      <p role="alert" className="text-sm text-red-700">
        Could not load bookings: {error.message}
      </p>
    );

  const rows = (data ?? []) as unknown as BookingRow[];
  const bookings = rows.slice(0, 50);
  const last = bookings.at(-1);
  const firstParams = new URLSearchParams(view === "all" ? { filter } : { view });
  if (search) firstParams.set("q", search);
  const nextParams = new URLSearchParams(firstParams);
  if (last) nextParams.set("after", JSON.stringify(last._cursor ?? scheduleCursor(last)));

  const groups = new Map<string, BookingRow[]>();
  for (const booking of bookings) {
    const heading =
      view !== "all" && booking.scheduled_at ? dayLabel(booking.scheduled_at, today) : "";
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading)!.push(booking);
  }

  return (
    <div className="studio-index">
      <AdminPageHeading
        eyebrow="Work queue"
        title="Bookings"
        actions={
          <Link href="/admin/calendar" className="studio-link">
            <CalendarDays size={17} aria-hidden="true" /> Calendar
          </Link>
        }
      />
      <nav className="studio-views" aria-label="Booking views">
        {VIEWS.map((tab) => (
          <Link key={tab.id} href={tab.href} aria-current={view === tab.id ? "page" : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      <form
        className="studio-find"
        action="/admin/bookings"
        role="search"
        key={`${view}-${filter}-${search}`}
      >
        <label className="studio-find-field">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Search bookings by address, realtor or service</span>
          <input
            id="booking-search"
            name="q"
            type="search"
            defaultValue={search}
            placeholder={filter === "all" ? "Search all bookings" : "Address, realtor or service"}
          />
        </label>
        {view === "all" ? (
          <select aria-label="Booking status" name="filter" defaultValue={filter}>
            {FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        ) : (
          <input type="hidden" name="filter" value="all" />
        )}
        <button type="submit" className="studio-primary">
          Search
        </button>
      </form>
      <div className="studio-list-caption">
        <p>
          {view === "recent"
            ? "Past shoots, newest first"
            : view === "agenda"
              ? "Today and upcoming shoots"
              : `${bookings.length} ${filter === "active" ? "active " : ""}booking${bookings.length === 1 ? "" : "s"} shown`}
        </p>
        {search || filter !== "all" ? (
          <Link href="/admin/bookings?filter=all">Clear filters</Link>
        ) : null}
        {unscheduled?.count ? (
          <Link href="/admin/bookings?filter=active">{unscheduled.count} to schedule →</Link>
        ) : null}
      </div>
      {after ? (
        <Link className="studio-link" href={`/admin/bookings?${firstParams}`}>
          ← First page
        </Link>
      ) : null}
      {bookings.length ? (
        <section aria-label="Bookings">
          {[...groups].map(([heading, entries]) => (
            <div key={heading} className="shoot-day">
              {heading && <h2>{heading}</h2>}
              <ul>
                {entries.map((booking) => (
                  <BookingListItem key={booking.id} booking={booking} showDate={view === "all"} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : (
        <div className="studio-empty">
          <p>
            {search
              ? `No bookings matched “${search}”.`
              : view === "recent"
                ? "No past shoots yet."
                : view === "agenda"
                  ? "No shoots on the schedule."
                  : "No bookings in this view."}
          </p>
          <Link
            className="studio-link"
            href={view === "recent" ? "/admin/bookings?view=agenda" : "/admin/bookings?filter=all"}
          >
            {view === "recent" ? "See agenda" : "View all bookings"} →
          </Link>
        </div>
      )}
      {rows.length > 50 ? (
        <nav aria-label="Job result pages">
          <Link className="studio-link" href={`/admin/bookings?${nextParams}`}>
            {view === "recent" ? "Older shoots" : view === "agenda" ? "Later shoots" : "Next page"}{" "}
            →
          </Link>
        </nav>
      ) : null}
    </div>
  );
}

function scheduleCursor(row: BookingRow): BookingSearchCursor {
  return { id: row.id, scheduled_at: row.scheduled_at, created_at: row.created_at, priority: 1 };
}

function BookingListItem({ booking, showDate }: { booking: BookingRow; showDate: boolean }) {
  const property = booking.properties;
  const profile = booking.profiles;
  const at = booking.scheduled_at && new Date(booking.scheduled_at);
  const address = [
    property?.street_address || "Address not set",
    booking.unit_number && `Unit ${booking.unit_number}`,
  ]
    .filter(Boolean)
    .join(", ");
  const services = booking.services.map(labelForService).join(", ");
  return (
    <li className="studio-booking-row">
      <Link href={`/admin/bookings/${booking.id}`} prefetch={false} className="shoot-entry">
        <span className="shoot-entry-time">
          {at ? (
            <time dateTime={booking.scheduled_at!}>
              {showDate && (
                <span>
                  {at.toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    timeZone: BUSINESS_TZ,
                  })}
                </span>
              )}
              {clock.format(at)}
            </time>
          ) : (
            "Needs scheduling"
          )}
        </span>
        <span className="shoot-property">
          <strong>{address}</strong>
          {property?.city && <span>{property.city}</span>}
        </span>
        <span className="shoot-client">
          {profile?.full_name || profile?.email || "Unknown realtor"}
          {services && <span>{services}</span>}
        </span>
        <span className="shoot-status" data-status={booking.status}>
          {BOOKING_STATUSES[booking.status]?.label ?? booking.status}
        </span>
        <ChevronRight className="shoot-chevron" aria-hidden="true" size={18} />
      </Link>
      {showDate && isCancellable(booking.status) && (
        <CancelBookingButton bookingId={booking.id} label="Cancel" compact />
      )}
    </li>
  );
}
