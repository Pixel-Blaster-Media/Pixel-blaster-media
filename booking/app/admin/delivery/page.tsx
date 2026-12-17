import { Suspense } from "react";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getServerSupabase } from "@/lib/supabase/server";
import DeliverySummary from "./DeliverySummary";

export const dynamic = "force-dynamic";
export default async function DeliveryQueue({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; filter?: string }>;
}) {
  const admin = await requireAdmin();
  const args = await searchParams;
  const page = Math.max(1, Math.min(10000, Number.parseInt(args.page ?? "", 10) || 1));
  const all = args.filter === "all";
  const db = await getServerSupabase();
  const query = db
    .from("bookings")
    .select("id,status,unit_number,properties(street_address,city),profiles(full_name)")
    .eq("organization_id", admin.organizationId)
    .neq("status", "cancelled");
  if (!all)
    query
      .in("status", ["confirmed", "shot", "editing"])
      .or("scheduled_at.is.null,scheduled_at.lte." + new Date().toISOString());
  const { data, error } = await query
    .order("updated_at", { ascending: false })
    .order("id")
    .range((page - 1) * 10, page * 10)
    .returns<
      {
        id: string;
        unit_number: string | null;
        properties: { street_address: string; city: string } | null;
        profiles: { full_name: string | null } | null;
      }[]
    >();
  const base = "/admin/delivery?filter=" + (all ? "all" : "current") + "&page=";
  return (
    <main className="space-y-5">
      <Link href="/admin/today" className="text-sm font-semibold text-realtor-primary">
        ← Today
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold">Deliveries</h1>
        <nav className="flex gap-4 text-sm">
          <Link className={!all ? "font-bold underline" : ""} href="/admin/delivery">
            Current shoots
          </Link>
          <Link className={all ? "font-bold underline" : ""} href="/admin/delivery?filter=all">
            All bookings
          </Link>
        </nav>
      </div>
      <p className="text-sm text-realtor-muted">Most recently updated first · Toronto time</p>
      {error ? (
        <p role="alert">Couldn’t load bookings.</p>
      ) : !data?.length ? (
        <p>No more shoots here.</p>
      ) : (
        data.slice(0, 10).map((b) => (
          <article
            key={b.id}
            className="studio-panel grid items-center gap-4 p-5 lg:grid-cols-[1fr_1.4fr_auto]"
          >
            <div>
              <h2 className="font-semibold">
                {[b.unit_number, b.properties?.street_address, b.properties?.city]
                  .filter(Boolean)
                  .join(" · ") || "Check address"}
              </h2>
              <p className="mt-1 text-sm text-realtor-muted">{b.profiles?.full_name || "Check realtor"}</p>
            </div>
            <Suspense fallback={<p className="text-sm">Checking files…</p>}>
              <DeliverySummary id={b.id} org={admin.organizationId} actor={admin.userId} />
            </Suspense>
            <Link
              prefetch={false}
              href={"/admin/bookings/" + b.id + "?tab=delivery"}
              className="studio-secondary text-sm"
            >
              Review delivery →
            </Link>
          </article>
        ))
      )}
      <div className="flex gap-4 text-sm font-semibold">
        {page > 1 && <Link href={base + (page - 1)}>Previous</Link>}
        {data && data.length > 10 && <Link href={base + (page + 1)}>Next</Link>}
      </div>
    </main>
  );
}
