import Link from "next/link";
import { requireAdmin } from "@/lib/auth/require-admin";
import TourDirectory from "./TourDirectory";

import { getServerSupabase } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";

import LinkEventForm from "./LinkEventForm";
import { ignoreIGuideWebhookEvents, linkManualIGuideToBooking } from "./actions";

export const metadata = { title: "iGUIDE" };
export const dynamic = "force-dynamic";

interface IGuideEventRow {
  id: string;
  event_type: string;
  iguide_id: string;
  work_order_id: string | null;
  alias: string | null;
  payload_json: Json;
  match_status: string;
  matched_booking_id: string | null;
  match_source: string | null;
  received_at: string;
  last_error: string | null;
}

interface BookingOptionRow {
  id: string;
  scheduled_at: string | null;
  status: string;
  properties: {
    street_address: string;
    city: string | null;
    postal_code: string | null;
  } | null;
  profiles: {
    full_name: string | null;
    email: string;
  } | null;
}

interface LinkedIGuideBookingRow extends BookingOptionRow {
  iguide_id: string | null;
  iguide_portal_id: string | null;
}

export default async function IGuideReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const admin = await requireAdmin();
  const reviewEnabled = process.env.ENABLE_IGUIDE_REVIEW === "1";

  const params = await searchParams;
  const view = params.view === "all" ? "all" : "likely";
  const supabase = await getServerSupabase();
  const [{ data: events, error: eventError }, { data: bookings, error: bookingError }] =
    await Promise.all([
      reviewEnabled
        ? supabase
            .from("iguide_webhook_events")
            .select(
              "id, event_type, iguide_id, work_order_id, alias, payload_json, match_status, matched_booking_id, match_source, received_at, last_error",
            )
            .eq("organization_id", admin.organizationId)
            .in("match_status", ["received", "unmatched", "failed"])
            .order("received_at", { ascending: false })
            .limit(200)
            .returns<IGuideEventRow[]>()
        : { data: [], error: null },
      supabase
        .from("bookings")
        .select(
          "id, scheduled_at, status, iguide_id, iguide_portal_id, properties(street_address, city, postal_code), profiles(full_name, email)",
        )
        .eq("organization_id", admin.organizationId)
        .in("status", ["requested", "confirmed", "shot", "editing", "delivered"])
        .order("scheduled_at", { ascending: false, nullsFirst: false })
        .limit(200)
        .returns<LinkedIGuideBookingRow[]>(),
    ]);
  if (bookingError) {
    return (
      <div role="alert" className="studio-panel p-5">
        <h1 className="text-2xl font-semibold">iGUIDE</h1>
        <p>
          Couldn’t load your shoots. Try again or{" "}
          <Link className="underline" href="/admin/bookings">
            open Bookings
          </Link>
          .
        </p>
      </div>
    );
  }

  const bookingOptions = (bookings ?? []).map((booking) => ({
    id: booking.id,
    label: formatBookingLabel(booking),
    normalizedAddress: normalizeAddress(
      [
        booking.properties?.street_address,
        booking.properties?.city,
        booking.properties?.postal_code,
      ]
        .filter(Boolean)
        .join(" "),
    ),
    postal: normalizePostalCode(booking.properties?.postal_code),
  }));
  const reviewItems = (events ?? []).map((event) => {
    const details = eventDetails(event.payload_json);
    const suggested = suggestBooking(details, bookingOptions);
    const hasSamePostal = Boolean(
      details.postal && bookingOptions.some((booking) => booking.postal === details.postal),
    );
    return { event, details, suggested, hasSamePostal };
  });
  const likelyItems = reviewItems.filter((item) => item.suggested || item.hasSamePostal);
  const unrelatedItems = reviewItems.filter((item) => !item.suggested && !item.hasSamePostal);
  const visibleItems = view === "all" ? reviewItems : likelyItems;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">iGUIDE</h1>
          <p className="mt-1 text-sm text-realtor-muted">
            Open a shoot to connect a tour, or sync a linked shoot to refresh its media.
          </p>
        </div>
        <Link className="studio-secondary" href="/admin/settings/integrations">
          iGUIDE settings
        </Link>
      </header>
      <TourDirectory
        shoots={(bookings ?? []).map((b) => ({
          id: b.id,
          address: formatBookingAddress(b),
          date: formatBookingDate(b.scheduled_at),
          realtor: b.profiles?.full_name ?? "",
          linked: Boolean(b.iguide_id || b.iguide_portal_id),
        }))}
      />
      {reviewEnabled && (
        <>
          <h2 className="text-xl font-semibold">Match incoming tours</h2>
          {eventError && (
            <p role="alert">
              We couldn’t load incoming iGUIDEs. Your bookings are still available above.
            </p>
          )}
          <section className="rounded-2xl border border-realtor-primary/20 bg-realtor-primary/10 p-4">
            <div>
              <h2 className="text-sm font-semibold text-realtor-text">Link an iGUIDE manually</h2>
              <p className="mt-1 text-xs text-realtor-muted">
                For existing iGUIDEs, paste the public tour URL, unbranded URL, manage URL, alias,
                or Portal ID here. Pick the booking and the site will save it and try to sync
                deliverables.
              </p>
            </div>
            <form
              action={linkManualIGuideToBooking}
              className="mt-4 grid gap-2 lg:grid-cols-[minmax(220px,1fr)_minmax(260px,420px)_auto]"
            >
              <input
                type="text"
                name="iguide_ref"
                required
                placeholder="Paste iGUIDE link, alias, or Portal ID"
                className="rounded-full border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text placeholder-realtor-muted/60 focus:outline-none focus:ring-2 focus:ring-realtor-primary/60"
              />
              <select
                name="booking_id"
                required
                className="min-w-0 rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text focus:outline-none focus:ring-2 focus:ring-realtor-primary/60"
                defaultValue=""
              >
                <option value="" disabled>
                  Pick booking
                </option>
                {bookingOptions.map((booking) => (
                  <option key={booking.id} value={booking.id}>
                    {booking.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white hover:bg-realtor-primary/90"
              >
                Link + sync
              </button>
            </form>
          </section>

          {!eventError && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <nav className="flex gap-1 text-xs">
                  <Link
                    href="/admin/iguide"
                    className={
                      "rounded-full border px-3 py-1.5 transition " +
                      (view === "likely"
                        ? "border-realtor-primary bg-realtor-primary/15 text-realtor-primary"
                        : "border-realtor-primary/15 text-realtor-muted hover:border-realtor-primary/40 hover:text-realtor-primary")
                    }
                  >
                    Likely matches ({likelyItems.length})
                  </Link>
                  <Link
                    href="/admin/iguide?view=all"
                    className={
                      "rounded-full border px-3 py-1.5 transition " +
                      (view === "all"
                        ? "border-realtor-primary bg-realtor-primary/15 text-realtor-primary"
                        : "border-realtor-primary/15 text-realtor-muted hover:border-realtor-primary/40 hover:text-realtor-primary")
                    }
                  >
                    All unmatched ({reviewItems.length})
                  </Link>
                </nav>
                {view === "likely" && unrelatedItems.length > 0 ? (
                  <form action={ignoreIGuideWebhookEvents}>
                    {unrelatedItems.map((item) => (
                      <input
                        key={item.event.id}
                        type="hidden"
                        name="event_id"
                        value={item.event.id}
                      />
                    ))}
                    <button
                      type="submit"
                      className="rounded-full border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:border-red-300 hover:bg-red-50"
                    >
                      Hide {unrelatedItems.length} unrelated iGUIDEs
                    </button>
                  </form>
                ) : null}
              </div>

              {visibleItems.length > 0 ? (
                <ul className="space-y-3">
                  {visibleItems.map(({ event, details, suggested, hasSamePostal }) => {
                    const status = statusCopy(event.match_status);
                    return (
                      <li
                        key={event.id}
                        className="rounded-2xl border border-realtor-primary/15 bg-realtor-surface/85 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-realtor-text">
                              {details.address || event.alias || event.iguide_id}
                            </p>
                            <p className="mt-1 text-sm text-realtor-muted">
                              {suggested
                                ? "Possible match found. Check the dropdown, then link it."
                                : hasSamePostal
                                  ? "Same postal code as a booking. Choose carefully before linking."
                                  : "No matching postal code in current bookings. This is probably unrelated."}
                            </p>
                            <p className="mt-1 text-xs text-realtor-muted">
                              Portal ID:{" "}
                              <code className="rounded bg-white/65 px-1 py-0.5 text-[11px] text-realtor-text/90">
                                {event.iguide_id}
                              </code>
                              {event.work_order_id ? ` · Work order ${event.work_order_id}` : ""}
                              {event.alias ? ` · ${event.alias}` : ""}
                            </p>
                            {event.last_error ? (
                              <p className="mt-1 text-xs text-red-700">{event.last_error}</p>
                            ) : null}
                          </div>
                          <div className="text-right">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${status.classes}`}
                            >
                              {status.label}
                            </span>
                            <p className="mt-1 text-[10px] text-realtor-muted">
                              {new Date(event.received_at).toLocaleString()}
                            </p>
                          </div>
                        </div>

                        <LinkEventForm
                          eventId={event.id}
                          bookings={bookingOptions}
                          suggestedBookingId={suggested?.id ?? null}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="rounded-2xl border border-dashed border-realtor-primary/15 bg-realtor-surface/60 px-4 py-8 text-center">
                  <p className="text-sm text-realtor-muted">
                    {view === "likely" && unrelatedItems.length > 0
                      ? "No likely matches. The remaining iGUIDEs look unrelated to current bookings."
                      : "Nothing to review. If an iGUIDE comes in and the site cannot match it, it will show up here."}
                  </p>
                  {view === "likely" && unrelatedItems.length > 0 ? (
                    <Link
                      href="/admin/iguide?view=all"
                      className="mt-3 inline-flex rounded-full border border-realtor-primary/15 px-3 py-1.5 text-xs text-realtor-primary hover:border-realtor-primary/40"
                    >
                      See all unmatched iGUIDEs
                    </Link>
                  ) : null}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function statusCopy(status: string): { label: string; classes: string } {
  if (status === "failed") {
    return {
      label: "Needs help",
      classes: "border-red-200 text-red-700",
    };
  }
  if (status === "received") {
    return {
      label: "New",
      classes: "border-realtor-primary/50 text-realtor-primary",
    };
  }
  return {
    label: "Needs review",
    classes: "border-amber-200 text-amber-800",
  };
}

function formatBookingLabel(booking: BookingOptionRow): string {
  const address = formatBookingAddress(booking);
  const realtor = booking.profiles?.full_name ?? booking.profiles?.email ?? "No realtor";
  const date = formatBookingDate(booking.scheduled_at);
  return `${address || "No address"} - ${realtor} - ${date}`;
}

function formatBookingAddress(booking: BookingOptionRow): string {
  return (
    [booking.properties?.street_address, booking.properties?.city, booking.properties?.postal_code]
      .filter(Boolean)
      .join(", ") || "No address"
  );
}

function formatBookingDate(value: string | null): string {
  return value
    ? new Date(value).toLocaleDateString("en-CA", {
        timeZone: "America/Toronto",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "No date";
}

function eventDetails(payload: Json): {
  address: string;
  postal: string;
  normalizedAddress: string;
} {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { address: "", postal: "", normalizedAddress: "" };
  }
  const property = (payload as Record<string, unknown>).property;
  if (!property || typeof property !== "object" || Array.isArray(property)) {
    return { address: "", postal: "", normalizedAddress: "" };
  }
  const p = property as Record<string, unknown>;
  const address =
    stringValue(p.fullAddress) ||
    [
      stringValue(p.streetNumber),
      stringValue(p.streetName),
      stringValue(p.city),
      stringValue(p.postalCode),
    ]
      .filter(Boolean)
      .join(" ");
  return {
    address,
    postal: normalizePostalCode(stringValue(p.postalCode)),
    normalizedAddress: normalizeAddress(address),
  };
}

function suggestBooking(
  details: ReturnType<typeof eventDetails>,
  bookings: Array<{ id: string; normalizedAddress: string; postal: string }>,
) {
  if (!details.normalizedAddress || !details.postal) return null;
  const matches = bookings.filter(
    (booking) =>
      booking.postal === details.postal &&
      (booking.normalizedAddress === details.normalizedAddress ||
        booking.normalizedAddress.includes(details.normalizedAddress) ||
        details.normalizedAddress.includes(booking.normalizedAddress)),
  );
  return matches.length === 1 ? matches[0] : null;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizePostalCode(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, "").toUpperCase();
}

function normalizeAddress(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\b(street|st)\b/g, "st")
    .replace(/\b(avenue|ave)\b/g, "ave")
    .replace(/\b(road|rd)\b/g, "rd")
    .replace(/\b(drive|dr)\b/g, "dr")
    .replace(/\b(court|ct)\b/g, "ct")
    .replace(/\b(lane|ln)\b/g, "ln")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}
