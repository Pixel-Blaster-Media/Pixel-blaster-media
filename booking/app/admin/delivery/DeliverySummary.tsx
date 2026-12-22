import Link from "next/link";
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
  const s = await reviewDelivery(org, id, actor).catch(() => null);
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
            ? "Email paused · Review again"
            : needReview
              ? "Photo request pending"
              : j?.state === "sent" || r.previous
                ? "Delivery email sent"
                : r.headline;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{title}</strong>
        {!compact && r?.contents.photos ? (
          <span className="text-xs text-realtor-muted">
            · {r.contents.photos} visible {r.contents.photos === 1 ? "photo" : "photos"}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {r?.checks.map((c, n) => {
          const ready = c.state === "ready";
          return (
            <Link
              key={n}
              prefetch={false}
              href={"/admin/bookings/" + id + "?tab=" + c.tab}
              className={
                "rounded-full border px-2.5 py-1 text-xs " +
                (ready
                  ? "border-teal-200 bg-teal-50 text-teal-800"
                  : c.canWait
                    ? "border-realtor-primary/15 bg-realtor-primary/5"
                    : "border-amber-200 bg-amber-50 text-amber-900")
              }
            >
              {ready ? "✓ " : ""}
              {c.label}
              {c.canWait ? " · Later" : c.state === "confirm" ? " · Review" : !ready ? " · " + c.hint : ""}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
