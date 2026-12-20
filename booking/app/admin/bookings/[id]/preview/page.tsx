import Link from "next/link";
import { requireAdmin } from "@/lib/auth/require-admin";
import ListingDelivery from "@/components/media/ListingDelivery";

export const dynamic = "force-dynamic";

export default async function RealtorPreview({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const admin = await requireAdmin();
  const { id } = await params;
  return (
    <div className="realtor-theme mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-realtor-primary/5 p-4 text-sm">
        <p>
          <strong>Realtor view</strong> · Staging requests are disabled in this preview.
        </p>
        <Link className="font-semibold text-realtor-primary" href={"/admin/bookings/" + id + "?tab=media"}>
          Back to studio
        </Link>
      </div>
      <ListingDelivery bookingId={id} viewer={{ ...admin, role: "admin" }} tab={(await searchParams).tab} />
    </div>
  );
}
