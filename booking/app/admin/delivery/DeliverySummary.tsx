import Link from "next/link";
import { getServiceSupabase } from "@/lib/supabase/server";
import { reviewDelivery } from "@/lib/listing-workflow/review";

export default async function DeliverySummary({
  org,
  actor,
  id,
  compact = false,
}: {
  org: string;
  actor: string;
  id: string;
  compact?: boolean;
}) {
  const [s, last] = await Promise.all([
    reviewDelivery(org, id, actor).catch(() => null),
    compact
      ? null
      : getServiceSupabase()
          .from("listing_activity")
          .select("message")
          .eq("organization_id", org)
          .eq("booking_id", id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
  ]);
  const r = s?.review,
    j = r?.job;
  const needReview = r?.checks.some((c) => c.label === "Photo requests");
  const title = !r
    ? "Check booking and access"
    : j?.state === "check"
      ? "Check email outcome"
      : j?.state === "sending"
        ? "Sending"
        : j?.state === "scheduled"
          ? j.changed
            ? "Changed · Review again"
            : "Scheduled · " +
              new Date(j.due).toLocaleString("en-CA", {
                timeZone: "America/Toronto",
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })
          : j?.state === "paused"
            ? "Paused · Review again"
            : needReview
              ? "Photo request pending"
              : j?.state === "sent" || r.previous
                ? "Delivered"
                : r.headline;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{title}</strong>
        {last?.data && <span className="text-xs text-realtor-muted">· {last.data.message}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {r?.checks.map((c, n) => {
          const pendingApproval =
            c.label === "Listing photos" &&
            r.photoApproval &&
            (!j || j.changed || !["sent", "sending", "scheduled"].includes(j.state));
          const ready = c.state === "ready" && !pendingApproval;
          return (
            <Link
              key={n}
              prefetch={false}
              href={"/admin/bookings/" + id + "?tab=" + c.tab}
              className={
                "rounded-full border px-2.5 py-1 text-xs " +
                (ready
                  ? "border-teal-200 bg-teal-50 text-teal-800"
                  : "border-amber-200 bg-amber-50 text-amber-900")
              }
            >
              {ready ? "✓ " : ""}
              {c.label}
              {pendingApproval ? " · Confirm" : c.state === "confirm" ? " · Check" : ""}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
