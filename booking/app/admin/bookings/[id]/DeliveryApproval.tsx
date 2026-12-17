"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock3, Eye, Send } from "lucide-react";
import type { DeliveryJob } from "@/lib/supabase/database.types";
import type { Review } from "@/lib/listing-workflow/review";
import { manageScheduledDelivery, sendDeliveryReadyEmail } from "./actions";

const secondary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-4 text-sm font-semibold text-realtor-primary disabled:opacity-50";
const date = (value: string) =>
  new Date(value).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
  });
export default function DeliveryApproval({
  bookingId,
  review: r,
  job,
  tomorrow,
  scheduleEnabled,
}: {
  bookingId: string;
  review: Review | null;
  job: Pick<DeliveryJob, "id" | "state" | "due_at" | "detail"> | null;
  tomorrow: string;
  scheduleEnabled: boolean;
}) {
  const [extras, setExtras] = useState(""),
    [when, setWhen] = useState(""),
    [confirmed, confirm] = useState(false);
  const [pending, run] = useTransition(),
    [message, report] = useState("");
  const router = useRouter();
  const required = r?.checks.filter((c) => c.state === "confirm") ?? [];
  const busy = job && ["sending", "scheduled", "check"].includes(job.state);
  const url = "/admin/bookings/" + bookingId;
  function submit(action: "cancel" | "sent" | "unsent" | "approve") {
    if (pending) return;
    run(async () => {
      try {
        const reply =
          action === "approve" && r
            ? await sendDeliveryReadyEmail(bookingId, extras, {
                previousId: job?.id ?? null,
                when,
                fingerprint: r.fingerprint,
                confirmed,
              })
            : job && action !== "approve"
              ? await manageScheduledDelivery(bookingId, job.id, action)
              : null;
        report(
          [
            reply?.error || reply?.message,
            "billingWarning" in (reply ?? {}) ? (reply as { billingWarning?: string }).billingWarning : null,
          ]
            .filter(Boolean)
            .join(" "),
        );
      } catch {
        report("We couldn’t confirm the outcome. Check the activity before trying again.");
      }
      router.refresh();
    });
  }
  return (
    <section className="min-w-0 space-y-4">
      {job && job.state !== "cancelled" && (
        <div className="studio-panel space-y-2 p-4 text-sm" role="status">
          <p className="font-semibold">
            {job.state === "sent"
              ? "Delivery sent"
              : job.state === "scheduled"
                ? "Scheduled for " + date(job.due_at) + " Toronto"
                : job.state === "sending"
                  ? "Sending · Refresh to check progress"
                  : job.state === "check"
                    ? "Check the email provider"
                    : "Paused for review"}
          </p>
          {job.detail && <p>{job.detail}</p>}
          {job.state === "scheduled" && (
            <>
              {r?.job?.changed && (
                <p role="alert" className="text-amber-800">
                  This booking has changed. Delivery will be held. Cancel and review again to approve the
                  changes.
                </p>
              )}
              <button disabled={pending} className={secondary} onClick={() => submit("cancel")}>
                Cancel schedule
              </button>
            </>
          )}
          {job.state === "check" && (
            <div className="flex flex-wrap gap-2">
              <button disabled={pending} className={secondary} onClick={() => submit("sent")}>
                Verified sent
              </button>
              <button disabled={pending} className={secondary} onClick={() => submit("unsent")}>
                Verified unsent
              </button>
            </div>
          )}
        </div>
      )}
      {r ? (
        <div className="studio-panel min-w-0 space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">{r.headline}</h2>
            <span className="text-sm font-semibold text-realtor-primary">
              {r.checks.filter((c) => c.state === "ready").length} of {r.checks.length} ready
            </span>
          </div>
          <p className="text-sm">{r.address}</p>
          <ul className="divide-y divide-realtor-primary/10 border-y border-realtor-primary/15">
            {r.checks.map((c, i) => (
              <li key={i}>
                <a
                  className="flex min-h-14 items-center justify-between gap-4 py-2 text-sm hover:underline"
                  href={url + "?tab=" + c.tab}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    {c.state === "ready" ? (
                      <CheckCircle2 className="shrink-0 text-teal-700" size={18} />
                    ) : (
                      <Clock3 className="shrink-0 text-amber-700" size={18} />
                    )}
                    {c.label}
                  </span>
                  <span className="text-right text-xs">
                    {c.state === "ready" ? (c.label === "Listing photos" ? c.hint : "Ready") : c.hint + " →"}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <a className={secondary} href={url + "/preview"} target="_blank" rel="noreferrer">
            <Eye size={16} />
            Realtor view
          </a>
          {r.previous && <p className="text-xs text-teal-800">Last sent {date(r.previous)} Toronto</p>}
          <div className="space-y-1 break-all text-sm">
            <p>
              <strong>To</strong> · {r.recipient}
            </p>
            {!!r.copies.length && <p className="text-realtor-muted">CC · {r.copies.join(", ")}</p>}
          </div>
          {!busy && r.eligible && (
            <fieldset disabled={pending} className="min-w-0 space-y-4">
              <label className="block text-sm font-medium">
                Extra recipients for this delivery
                <input
                  className="mt-1 min-h-11 w-full rounded-xl border bg-white px-3 text-base"
                  placeholder="Optional email addresses"
                  value={extras}
                  onChange={(e) => setExtras(e.target.value)}
                  maxLength={2000}
                />
              </label>
              {required.length > 0 && (
                <label className="flex items-start gap-3 rounded-xl bg-amber-50 p-3 text-sm">
                  <input
                    className="mt-1"
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => confirm(e.target.checked)}
                  />
                  I checked {required.map((c) => c.label).join(", ")} in the delivered files.
                </label>
              )}
              {scheduleEnabled && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {["Send now", "Schedule"].map((title, i) => (
                      <button
                        type="button"
                        key={title}
                        className={secondary + " aria-pressed:!bg-realtor-primary aria-pressed:!text-white"}
                        aria-pressed={i ? !!when : !when}
                        onClick={() => setWhen(i ? tomorrow : "")}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                  {when && (
                    <label className="block text-sm">
                      Toronto time · Checked every five minutes
                      <input
                        className="mt-1 min-h-11 w-full min-w-0 rounded-xl border bg-white px-3 text-base"
                        type="datetime-local"
                        value={when}
                        onChange={(e) => setWhen(e.target.value || tomorrow)}
                      />
                    </label>
                  )}
                </div>
              )}
              <p className="text-xs leading-5 text-realtor-muted">
                {when
                  ? "Only the email is scheduled. Access stays open. Changes pause the send for another review. "
                  : ""}
                Your existing billing settings apply at send time.
              </p>
              <button
                className={secondary + " w-full !bg-realtor-primary !text-white"}
                disabled={!!required.length && !confirmed}
                onClick={() => submit("approve")}
              >
                <Send size={16} />
                {pending
                  ? "Checking…"
                  : when
                    ? "Approve and schedule"
                    : r.previous || job?.state === "sent"
                      ? "Approve and resend"
                      : "Approve and send"}
              </button>
            </fieldset>
          )}
        </div>
      ) : (
        <p className="studio-panel p-4 text-sm">
          Delivery unavailable. Check the booking, assigned realtor and media access before trying again.
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
