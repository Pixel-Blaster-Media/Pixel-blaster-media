import Link from "next/link";
import type { Metadata } from "next";

import { latestPortalBooking } from "@/lib/booking/latest-portal-booking";
import { BOOKING_STATUSES } from "@/lib/booking/booking-status";
import { BUSINESS_TZ } from "@/lib/booking/availability";
import { requireUser } from "@/lib/auth/require-user";
import { getServerSupabase } from "@/lib/supabase/server";
import type {
  BookingStatus,
  DeliverableType,
} from "@/lib/supabase/database.types";

import ArchiveListingButton from "./ArchiveListingButton";
import RebookForm from "./book/RebookForm";

export const metadata: Metadata = { title: "My listings" };
export const dynamic = "force-dynamic";

interface PropertyRow {
  id: string;
  street_address: string;
  city: string | null;
  postal_code: string | null;
  archived_at: string | null;
  bookings: {
    id: string;
    status: BookingStatus;
    scheduled_at: string | null;
    created_at: string;
  }[];
}

interface DeliverableRow {
  property_id: string;
  type: DeliverableType;
  ready_at: string | null;
  thumbnail_url: string | null;
}

interface PropertyMediaSummary {
  readyCount: number;
  hasPhotos: boolean;
  hasTour: boolean;
  hasFloorPlan: boolean;
  hasVideo: boolean;
}

export default async function PortalIndex({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string; password_updated?: string }>;
}) {
  const params = await searchParams;
  const user = await requireUser("/portal");
  const supabase = await getServerSupabase();
  const archivedView = params.archived === "1";

  // RLS scopes these selects to the current user — realtors only see
  // their own properties / bookings / deliverables.
  let query = supabase
    .from("properties")
    .select(
      "id, street_address, city, postal_code, archived_at, bookings(id, status, scheduled_at, created_at)",
    )
    .eq("owner_id", user.userId)
    .eq("organization_id", user.organizationId)
    .order("created_at", { ascending: false });
  query = archivedView
    ? query.not("archived_at", "is", null)
    : query.is("archived_at", null);
  const { data: properties, error: listingsError } = await query.returns<PropertyRow[]>();
  const retryHref = archivedView ? "/portal?archived=1" : "/portal";
  if (listingsError || !properties) {
    return (
      <section className="realtor-elevated-panel space-y-4 rounded-3xl p-6" role="alert">
        <h1 className="text-xl font-semibold text-realtor-text">
          We couldn’t load your {archivedView ? "archived " : ""}listings
        </h1>
        <p className="text-sm text-realtor-muted">
          Your bookings haven’t changed. Please try again in a moment.
        </p>
        <a href={retryHref} className="inline-flex min-h-11 items-center font-semibold text-realtor-primary underline">
          Retry
        </a>
        <SettingsLink />
      </section>
    );
  }
  if (properties.length === 0) {
    return <EmptyState archivedView={archivedView} />;
  }

  // Media may be unavailable even when the listing itself loaded.
  const { data: deliverables, error: mediaError } = await supabase
    .from("deliverables")
    .select("property_id, type, ready_at, thumbnail_url")
    .in("property_id", properties.map((p) => p.id))
    .order("created_at", { ascending: false })
    .returns<DeliverableRow[]>();
  const mediaUnavailable = Boolean(mediaError || !deliverables);
  const thumbnails = new Map<string, string>();
  const mediaByProperty = new Map<string, PropertyMediaSummary>();
  if (!mediaUnavailable && deliverables) {
    for (const d of deliverables) {
      if (d.thumbnail_url && !thumbnails.has(d.property_id)) {
        thumbnails.set(d.property_id, d.thumbnail_url);
      }
      const current =
        mediaByProperty.get(d.property_id) ?? emptyMediaSummary();
      if (d.ready_at) current.readyCount += 1;
      if (d.ready_at && d.type === "photo_gallery") current.hasPhotos = true;
      if (d.ready_at && d.type === "virtual_tour") current.hasTour = true;
      if (d.ready_at && d.type === "floor_plan") current.hasFloorPlan = true;
      if (d.ready_at && (d.type === "video" || d.type === "aerial")) {
        current.hasVideo = true;
      }
      mediaByProperty.set(d.property_id, current);
    }
  }

  return (
    <div className="realtor-theme space-y-6">
      {params.password_updated === "1" ? (
        <section className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-4">
          <p className="text-sm font-semibold text-realtor-text">
            Your password has been updated.
          </p>
          <p className="mt-1 text-xs text-realtor-muted">
            Use this password next time you sign in to your media portal.
          </p>
        </section>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-realtor-primary">
            Welcome back{user.fullName ? ", " + user.fullName.trim().split(/\s+/)[0] : ""}
          </p>
          <h1 className="mt-1 text-3xl font-bold text-realtor-text">My <em>listings</em></h1>
          <p className="mt-2 max-w-2xl text-sm text-realtor-muted">
            Open a listing to grab photos, tours, floor plans, video links, and
            property website links in one place.
          </p>
        </div>
        <Link
          href="/portal/book"
          className="rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-realtor-primary/20 transition hover:bg-realtor-primary-light"
        >
          Book another shoot →
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        <SettingsLink />
        <PortalTab href="/portal" active={!archivedView}>
          Active listings
        </PortalTab>
        <PortalTab href="/portal?archived=1" active={archivedView}>
          Archived
        </PortalTab>
      </div>

      {mediaUnavailable ? (
        <p role="alert" className="text-sm text-realtor-text">
          We couldn’t load media previews. Open a listing to check its files or{" "}
          <a href={retryHref} className="font-semibold underline">retry</a>.
        </p>
      ) : null}

      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {properties.map((p) => {
          const latestBooking = latestPortalBooking(p.bookings);
          const meta = latestBooking
            ? BOOKING_STATUSES[latestBooking.status]
            : null;
          const thumb = thumbnails.get(p.id);
          const media = mediaByProperty.get(p.id) ?? emptyMediaSummary();
          const dateLabel = latestBooking?.scheduled_at
            ? formatDate(latestBooking.scheduled_at)
            : null;

          return (
            <li key={p.id}>
              <article className="realtor-package-card group flex h-full min-w-0 flex-col overflow-hidden rounded-3xl border transition hover:border-realtor-primary/40">
                <Link
                  href={`/portal/${p.id}`}
                  className="relative block aspect-[4/3] w-full overflow-hidden bg-realtor-surface-muted focus:outline-none focus:ring-2 focus:ring-realtor-primary/50"
                >
                  {thumb ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={thumb}
                      alt=""
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-realtor-muted">
                      {mediaUnavailable ? "Open listing" : "No preview yet"}
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-realtor-text/0 transition duration-200 group-hover:bg-realtor-text/32">
                    <span className="translate-y-2 rounded-full bg-realtor-surface px-4 py-2 text-sm font-semibold text-realtor-primary opacity-0 shadow-lg shadow-realtor-text/10 transition duration-200 group-hover:translate-y-0 group-hover:opacity-100">
                      Open media →
                    </span>
                  </div>
                  <span className="absolute left-3 top-3 rounded-full bg-realtor-surface/92 px-3 py-1 text-xs font-semibold text-realtor-primary shadow-sm">
                    Open media
                  </span>
                </Link>
                <div className="flex flex-1 flex-col space-y-3 p-4">
                  <div>
                    <p className="font-semibold text-realtor-text">
                      {p.street_address}
                    </p>
                    <p className="text-xs text-realtor-muted">
                      {[p.city, p.postal_code].filter(Boolean).join(" ")}
                    </p>
                  </div>
                  {meta ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${meta.pill}`}
                      >
                        {meta.label}
                      </span>
                      {dateLabel ? (
                        <span className="text-[11px] text-realtor-muted">
                          {dateLabel}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {mediaUnavailable ? null : (
                    <>
                      <MediaChips media={media} />
                      <p className="mt-auto rounded-2xl border border-realtor-primary/10 bg-realtor-surface-muted/70 px-3 py-2 text-xs text-realtor-muted">
                        {media.readyCount > 0
                          ? `${media.readyCount} media item${media.readyCount === 1 ? "" : "s"} ready`
                          : "Media will appear here after delivery."}
                      </p>
                    </>
                  )}
                  <div className="flex flex-wrap items-center gap-2 border-t border-realtor-primary/10 pt-3">
                    <RebookForm
                      propertyId={p.id}
                      bookingId={latestBooking?.id}
                      buttonClassName="rounded-full bg-realtor-primary px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-realtor-primary/15 transition hover:bg-realtor-primary-light"
                    />
                    <ArchiveListingButton
                      propertyId={p.id}
                      archived={Boolean(p.archived_at)}
                    />
                  </div>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PortalTab({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={
        "rounded-full border px-3 py-1.5 text-xs font-semibold transition " +
        (active
          ? "border-realtor-primary bg-realtor-primary/15 text-realtor-primary"
          : "border-realtor-primary/15 text-realtor-muted hover:border-realtor-primary/35 hover:text-realtor-text")
      }
    >
      {children}
    </Link>
  );
}

function emptyMediaSummary(): PropertyMediaSummary {
  return {
    readyCount: 0,
    hasPhotos: false,
    hasTour: false,
    hasFloorPlan: false,
    hasVideo: false,
  };
}

function MediaChips({ media }: { media: PropertyMediaSummary }) {
  const chips = [
    media.hasPhotos ? "Photos" : null,
    media.hasTour ? "Tour" : null,
    media.hasFloorPlan ? "Floor plan" : null,
    media.hasVideo ? "Video" : null,
  ].filter((chip): chip is string => Boolean(chip));

  if (chips.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-realtor-primary/15 bg-realtor-surface-muted/70 px-3 py-2 text-xs text-realtor-muted">
        Nothing delivered yet.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <span
          key={chip}
          className="rounded-full border border-realtor-primary/25 bg-realtor-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-realtor-primary"
        >
          {chip}
        </span>
      ))}
    </div>
  );
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function SettingsLink() {
  return process.env.REALTOR_CONTACT_METHODS === "1" ? (
    <Link href="/portal/account" prefetch={false} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-realtor-primary-dark underline underline-offset-4">
      Account settings
    </Link>
  ) : null;
}

function EmptyState({ archivedView }: { archivedView: boolean }) {
  return (
    <div className="realtor-elevated-panel mx-auto max-w-lg rounded-3xl border border-dashed border-realtor-primary/15 p-8 text-center">
      <p className="text-xs uppercase tracking-[0.2em] text-realtor-primary">
        {archivedView ? "Archive is empty" : "Nothing here yet"}
      </p>
      <h1 className="mt-3 text-2xl font-bold text-realtor-text">
        {archivedView
          ? "Archived listings will appear here"
          : "Your listings will appear here"}
      </h1>
      <p className="mt-3 text-sm text-realtor-muted">
        {archivedView
          ? "Archive old shoots from the active dashboard when you want to keep things tidy."
          : "Once we've confirmed a shoot for you, it'll show up as a listing with photos, virtual tour, and floor plan — all in one place."}
      </p>
      <a
        href={archivedView ? "/portal" : "/portal/book"}
        className="mt-6 inline-block rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-realtor-primary/20 transition hover:bg-realtor-primary-light"
      >
        {archivedView ? "Back to active listings" : "Book a shoot"}
      </a>
      <SettingsLink />
    </div>
  );
}
