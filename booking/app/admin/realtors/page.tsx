import type { Metadata } from "next";
import Link from "next/link";
import { parseAdminSearchCursor, type RealtorSearchCursor } from "@/lib/booking/admin-search-cursor";
import { BOOKING_STATUSES } from "@/lib/booking/booking-status";
import { requireAdmin } from "@/lib/auth/require-admin";
import PhoneRequests from "./PhoneRequests";
import { methodsEnabled } from "@/lib/realtors/sign-in-methods";
import { getServerSupabase, getServiceSupabase } from "@/lib/supabase/server";
import type { BookingStatus, Database, Json } from "@/lib/supabase/database.types";
import { parseRealtorAIMemory } from "@/lib/realtors/memory";
import AdminPageHeading from "../AdminPageHeading";
import RealtorProfileCard, { type RealtorProfileView } from "./RealtorProfileCard";

export const metadata: Metadata = { title: "Realtors" };
export const dynamic = "force-dynamic";

export default async function RealtorsPage({ searchParams }: {
  searchParams: Promise<{ q?: string; after?: string }>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim();
  const after = parseAdminSearchCursor(params.after, "realtor");
  const admin = await requireAdmin();
  const supabase = await getServerSupabase();
  const args: Database["public"]["Functions"]["admin_realtor_search"]["Args"] = {
    p_organization_id: admin.organizationId, p_query: q, p_after: after,
  };
  // SSR 0.5 loses RPC inference; args remain checked against Database.
  const [{data, error}, inbox] = await Promise.all([
    supabase.rpc("admin_realtor_search", args as never),
    methodsEnabled() ? getServiceSupabase().from("realtor_phone_requests")
      .select("id, phone, created_at, owner:profiles!phone_request_owner!inner(full_name,email,phone)", {count:"exact"})
      .eq("organization_id",admin.organizationId).eq("status","pending")
      .eq("owner.role","realtor").is("owner.archived_at",null)
      .order("created_at").order("id").limit(20) : null,
  ]);
  if (error) return <p className="text-sm text-red-700">Could not load realtors: {error.message}</p>;
  const rows = (data ?? []) as unknown as (Omit<RealtorProfileView, "ai_memory"> & { ai_memory: Json; _cursor: RealtorSearchCursor })[];
  const hasMore = rows.length > 50;
  const realtorViews = rows.slice(0, 50).map((profile) => ({
    ...profile,
    ai_memory: parseRealtorAIMemory(profile.ai_memory),
    latestBooking: profile.latestBooking ? {
      ...profile.latestBooking,
      status: BOOKING_STATUSES[profile.latestBooking.status as BookingStatus]?.label ?? profile.latestBooking.status,
    } : null,
  }));
  const nextParams = new URLSearchParams({ q, after: JSON.stringify(realtorViews.at(-1)?._cursor ?? null) });
  return (
    <div className="space-y-4">
      <AdminPageHeading
        eyebrow="Clients" title="Realtors"
        meta={`${realtorViews.length} profile${realtorViews.length === 1 ? "" : "s"} shown`}
        actions={
          <form className="flex w-full gap-2 sm:w-auto">
            <label className="sr-only" htmlFor="realtor-search">Search realtors</label>
            <input id="realtor-search" name="q" defaultValue={q}
              className="admin-input min-w-0 sm:w-72" placeholder="Search name, email, brokerage" />
            <button type="submit" className="min-h-11 rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white">Search</button>
          </form>
        }
      />
      {inbox && (inbox.error ?
        <p role="alert" className="text-sm text-red-800">Couldn’t load sign-in phone requests. Refresh to try again.</p> :
        <PhoneRequests requests={inbox.data.flatMap(r => r.phone ? [{...r,phone:r.phone}] : [])} count={inbox.count ?? inbox.data.length} />)}
      <nav aria-label="Realtor result pages" className="flex flex-wrap gap-4 text-sm text-realtor-primary">
        <span>Up to 50 results per page · alphabetical order · counts include full history</span>
        {after ? <Link href={`/admin/realtors?${new URLSearchParams({ q })}`}>First page</Link> : null}
        {hasMore ? <Link href={`/admin/realtors?${nextParams}`}>Next page</Link> : null}
      </nav>
      <div className="grid gap-4">
        {realtorViews.map((realtor) => <RealtorProfileCard key={realtor.id} realtor={realtor} />)}
      </div>
      {realtorViews.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-realtor-primary/20 bg-white/60 px-4 py-8 text-center text-sm text-realtor-muted">No realtors found.</p>
      ) : null}
    </div>
  );
}
