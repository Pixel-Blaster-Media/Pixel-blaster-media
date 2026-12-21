import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";
import { BUSINESS_TZ } from "@/lib/booking/availability";
import { BOOKING_STATUSES } from "@/lib/booking/booking-status";
import { latestPortalBooking } from "@/lib/booking/latest-portal-booking";
import { getServerSupabase } from "@/lib/supabase/server";
import type { BookingStatus } from "@/lib/supabase/database.types";
import ListingDelivery from "@/components/media/ListingDelivery";
import RebookForm from "../book/RebookForm";

export const dynamic = "force-dynamic";

type Shoot = {
  id: string;
  status: BookingStatus;
  scheduled_at: string | null;
  created_at: string;
  quickbooks_invoice_number: string | null;
  quickbooks_invoice_url: string | null;
  quickbooks_invoice_status: string | null;
  quickbooks_invoice_total_cents: number | null;
};
function date(shoot: Shoot) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TZ,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(shoot.scheduled_at ?? shoot.created_at));
}

export default async function PropertyDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertyId: string }>;
  searchParams: Promise<{ booked?: string; booking?: string; tab?: string }>;
}) {
  const { propertyId } = await params;
  const query = await searchParams;
  const path = "/portal/" + encodeURIComponent(propertyId);
  const listingPath = typeof query.booking === "string" ? path + "?booking=" + encodeURIComponent(query.booking) : path;
  const user = await requireUser(listingPath);
  const db = await getServerSupabase();
  const { data, error, status } = await db
    .from("properties")
    .select(
      "id,street_address,bookings(id,status,scheduled_at,created_at,quickbooks_invoice_number,quickbooks_invoice_url,quickbooks_invoice_status,quickbooks_invoice_total_cents)",
    )
    .eq("organization_id", user.organizationId)
    .eq("owner_id", user.userId)
    .eq("id", propertyId)
    .maybeSingle<{ id: string; street_address: string; bookings: Shoot[] }>();
  if (error && (status === 0 || status >= 500))
    return (
      <p role="alert">
        We couldn’t load this listing.{" "}
        <Link className="inline-flex min-h-11 items-center underline" href={listingPath}>
          Retry
        </Link>
      </p>
    );
  if (!data) notFound();
  const shoots = data.bookings.filter((b) => b.status !== "cancelled");
  const shoot = query.booking ? shoots.find((b) => b.id === query.booking) : latestPortalBooking(shoots);
  if (query.booking && !shoot) notFound();
  return (
    <div className="realtor-theme min-w-0 space-y-5">
      {query.booked === "1" && (
        <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">
          Your booking is confirmed. You can return here with the same email and password.
        </p>
      )}
      {shoots.length > 1 && (
        <nav aria-label="Shoots at this property" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Shoot</span>
          {shoots.map((b) => (
            <Link
              key={b.id}
              href={path + "?booking=" + b.id}
              aria-current={b.id === shoot?.id ? "page" : undefined}
              className="rounded-lg border border-realtor-primary/20 p-3 aria-[current=page]:bg-realtor-primary/10"
            >
              {date(b)}
            </Link>
          ))}
        </nav>
      )}
      {shoot ? (
        <ListingDelivery viewer={user} bookingId={shoot.id} propertyId={propertyId} tab={query.tab} />
      ) : (
        <section className="rounded-2xl border p-6">
          <h1 className="text-2xl font-semibold">{data.street_address}</h1>
          <p className="mt-2 text-realtor-muted">There are no active shoots for this property.</p>
        </section>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-realtor-primary/15 py-4 text-sm text-realtor-muted">
        {shoot && (
          <span>
            {BOOKING_STATUSES[shoot.status].label} ·{" "}
            {shoot.scheduled_at ? date(shoot) : "Date to be confirmed"}
          </span>
        )}
        {shoot?.quickbooks_invoice_url && (
          <a
            href={shoot.quickbooks_invoice_url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-realtor-primary underline"
          >
            Invoice {shoot.quickbooks_invoice_number}
            {shoot.quickbooks_invoice_total_cents != null &&
              " · " +
                new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(
                  shoot.quickbooks_invoice_total_cents / 100,
                )}
            {shoot.quickbooks_invoice_status && " · " + shoot.quickbooks_invoice_status}
          </a>
        )}
        <RebookForm bookingId={shoot?.id} propertyId={data.id} />
      </footer>
    </div>
  );
}
