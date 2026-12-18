import Link from "next/link";
import { ChevronDown, History } from "lucide-react";
import { getServiceSupabase } from "@/lib/supabase/server";
import { reviewDelivery } from "@/lib/listing-workflow/review";
import { tomorrowMorning } from "@/lib/listing-workflow/checklist";
import DeliveryApproval from "./DeliveryApproval";

export default async function DeliveryDesk({
  organizationId: org,
  bookingId: id,
  actorId,
  testAddress,
}: {
  organizationId: string;
  bookingId: string;
  actorId: string;
  testAddress?: string;
}) {
  const db = getServiceSupabase();
  const [snapshot, history] = await Promise.all([
    reviewDelivery(org, id, actorId).catch(() => null),
    db
      .from("listing_activity")
      .select("id,actor,message,created_at")
      .eq("organization_id", org)
      .eq("booking_id", id)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);
  // Keep cancellation and provider reconciliation available even if a media
  // lookup failed. Otherwise use the same job the studio reviewed.
  const job = snapshot
    ? snapshot.job
    : (
        await db
          .from("listing_delivery_jobs")
          .select("id,state,due_at,detail,release_downloads")
          .eq("organization_id", org)
          .eq("booking_id", id)
          .maybeSingle()
      ).data;
  const cron = process.env.CRON_SECRET?.length ?? 0;
  return (
    <div className="mx-auto min-w-0 max-w-4xl space-y-3">
      <Link
        href="/admin/delivery"
        className="inline-flex min-h-10 items-center text-sm font-semibold text-realtor-primary hover:underline"
      >
        ← All deliveries
      </Link>
      <DeliveryApproval
        key={id}
        bookingId={id}
        review={snapshot?.review ?? null}
        job={
          job && {
            id: job.id,
            state: job.state,
            detail: job.detail,
            due_at: job.due_at,
            release_downloads: job.release_downloads,
          }
        }
        testAddress={testAddress}
        tomorrow={tomorrowMorning()}
        scheduleEnabled={process.env.LISTING_DELIVERY_AUTOMATION === "true" && cron >= 32 && cron <= 512}
      />
      <details className="studio-panel group min-w-0 px-4 text-sm sm:px-6">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 py-3 font-semibold [&::-webkit-details-marker]:hidden">
          <History size={17} aria-hidden />
          Activity history
          <ChevronDown className="ml-auto group-open:rotate-180" size={17} aria-hidden />
        </summary>
        {history.error ? (
          <p role="alert" className="pb-4">
            Activity is unavailable.
          </p>
        ) : !history.data?.length ? (
          <p className="pb-4 text-realtor-muted">No activity yet.</p>
        ) : (
          <>
            <p className="pb-3 text-xs text-realtor-muted">
              Newest first · Toronto time. Download requests show link use only.
            </p>
            <ol className="divide-y divide-realtor-primary/10 border-t border-realtor-primary/10">
              {history.data.map((e) => (
                <li key={e.id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <p className="[overflow-wrap:anywhere]">{e.message}</p>
                  <p className="text-xs leading-5 text-realtor-muted">
                    {e.actor === "realtor"
                      ? snapshot?.b.profiles.full_name || "Realtor"
                      : e.actor === "studio"
                        ? "Studio"
                        : "System"}{" "}
                    ·{" "}
                    <time dateTime={e.created_at}>
                      {new Date(e.created_at).toLocaleString("en-CA", {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: "America/Toronto",
                      })}
                    </time>
                  </p>
                </li>
              ))}
            </ol>
          </>
        )}
      </details>
    </div>
  );
}
