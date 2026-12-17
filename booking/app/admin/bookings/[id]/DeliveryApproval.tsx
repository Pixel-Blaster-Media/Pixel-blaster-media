"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock3, Eye, Send } from "lucide-react";
import type { DeliveryJob } from "@/lib/supabase/database.types";
import type { Review } from "@/lib/listing-workflow/review";
import { manageScheduledDelivery, sendDeliveryReadyEmail, sendTestDeliveryEmail } from "./actions";

const secondary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-4 text-sm font-semibold text-realtor-primary disabled:opacity-50";
const date = (value: string) =>
  new Date(value).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
  });
function ContentSummary({ data: d }: { data: Review["contents"] }) {
  const amount = (n: number, label: string) => (n ? n + " " + label + (n === 1 ? "" : "s") : "");
  const parts = [
    amount(d.photos, "photo"),
    d.staged ? d.staged + " staged" : "",
    amount(d.tours, "tour"),
    amount(d.planPdfs, "floor plan PDF"),
    amount(d.floors, "floor") + (d.floors ? " with images" : ""),
    amount(d.videos, "video"),
    d.website ? "Listing website" : "",
    d.external ? "External photo package" : "",
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div className="rounded-xl bg-realtor-primary/5 p-4" aria-label="Delivery summary">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
        What the realtor gets
      </h3>
      <p className="mt-1 text-base font-semibold leading-6">{parts.join(" · ")}</p>
      {d.photos > 0 && (
        <p className="mt-1 text-xs leading-5 text-realtor-muted">
          Saved order{d.staged ? " · Staged copies included in total" : ""}
          {d.hidden ? " · " + d.hidden + " hidden and excluded" : ""}
        </p>
      )}
    </div>
  );
}
export default function DeliveryApproval({
  bookingId,
  review: r,
  job,
  tomorrow,
  scheduleEnabled,
  testAddress,
}: {
  bookingId: string;
  review: Review | null;
  job: Pick<
    DeliveryJob,
    "id" | "state" | "due_at" | "detail" | "release_downloads" | "photos_confirmed"
  > | null;
  tomorrow: string;
  scheduleEnabled: boolean;
  testAddress?: string;
}) {
  const [extras, setExtras] = useState(""),
    [when, setWhen] = useState(r?.access === "view" && scheduleEnabled ? tomorrow : ""),
    [hold, setHold] = useState(r?.access === "view"),
    [photosConfirmed, setPhotosConfirmed] = useState(false),
    [confirmed, confirm] = useState(false);
  const [pending, run] = useTransition(),
    [message, report] = useState("");
  const router = useRouter();
  const required = r?.checks.filter((c) => c.state === "confirm" && c.label !== "Listing photos") ?? [];
  const busy = job && ["sending", "scheduled", "check"].includes(job.state);
  const url = "/admin/bookings/" + bookingId;
  const showForm = !!r && !busy && (r.eligible || (scheduleEnabled && r.canSchedule));
  const galleryChecked = photosConfirmed || !!(busy && job?.photos_confirmed && !r?.job?.changed);
  const needsPhotos = !!r?.photoApproval && !galleryChecked;
  const isChecked = (c: Review["checks"][number]) =>
    c.label === "Listing photos"
      ? galleryChecked && c.state !== "missing"
      : c.state === "ready" || (c.state === "confirm" && confirmed);
  const readyCount = r?.checks.filter(isChecked).length;
  function testEmail() {
    if (!r || pending) return;
    run(async () => {
      try {
        const result = await sendTestDeliveryEmail(bookingId, r.fingerprint);
        report(result.message || result.error || "Check your inbox for the test.");
      } catch {
        report("Couldn’t confirm the test email. Check your inbox.");
      }
    });
  }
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
                photosConfirmed,
                releaseDownloads: !!when && hold,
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
              <p>
                {job.release_downloads
                  ? "Only previews are available. Cancelling keeps downloads closed."
                  : "Downloads are already open. Only the email is scheduled."}
              </p>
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
            <h2 className="text-xl font-semibold">
              {r.canSchedule && r.photoApproval && galleryChecked ? "Delivery checklist" : r.headline}
            </h2>
            <span className="text-sm font-semibold text-realtor-primary">
              {readyCount} of {r.checks.length} ready
            </span>
          </div>
          <p className="text-sm">{r.address}</p>
          {r.contents && <ContentSummary data={r.contents} />}
          <ul className="divide-y divide-realtor-primary/10 border-y border-realtor-primary/15">
            {r.checks.map((c, i) => (
              <li key={i}>
                <a
                  className="flex min-h-14 items-center justify-between gap-4 py-2 text-sm hover:underline"
                  href={url + "?tab=" + c.tab}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    {isChecked(c) ? (
                      <CheckCircle2 className="shrink-0 text-teal-700" size={18} />
                    ) : (
                      <Clock3 className="shrink-0 text-amber-700" size={18} />
                    )}
                    {c.label}
                  </span>
                  <span className="text-right text-xs">
                    {c.state === "ready" && !(needsPhotos && c.label === "Listing photos")
                      ? c.label === "Listing photos"
                        ? c.hint
                        : "Ready"
                      : c.hint + " →"}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <a className={secondary} href={url + "/preview"} target="_blank" rel="noreferrer">
              <Eye size={16} />
              Realtor view
            </a>
            {testAddress && r.canSchedule && (
              <button type="button" className={secondary} disabled={pending} onClick={testEmail}>
                <Send size={15} />
                Send test to myself
              </button>
            )}
          </div>
          {testAddress && r.canSchedule && (
            <p className="break-words text-xs leading-5 text-realtor-muted">
              Test goes only to {testAddress}. It skips billing and leaves access unchanged.
            </p>
          )}
          {r.canSchedule && r.access === "view" && !busy && !scheduleEnabled && (
            <p className="text-sm">
              Choose View &amp; download in Realtor access when you’re ready to deliver.
            </p>
          )}
          {r.previous && <p className="text-xs text-teal-800">Last sent {date(r.previous)} Toronto</p>}
          <div className="space-y-1 break-all text-sm">
            <p>
              <strong>To</strong> · {r.recipient}
            </p>
            {!!r.copies.length && <p className="text-realtor-muted">CC · {r.copies.join(", ")}</p>}
          </div>
          {showForm && (
            <fieldset disabled={pending} className="min-w-0 space-y-4">
              {r.photoApproval && (
                <label className="flex items-start gap-3 rounded-xl border border-realtor-primary/20 bg-realtor-primary/5 p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0"
                    checked={photosConfirmed}
                    onChange={(e) => setPhotosConfirmed(e.target.checked)}
                  />
                  <span>
                    <strong className="block">All photos uploaded</strong>I’ve checked the final selection and
                    order.
                  </span>
                </label>
              )}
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
                  {r.access !== "view" && (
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
                  )}
                  {when && r.access === "download" && (
                    <label className="flex items-start gap-3 pt-1 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 shrink-0"
                        checked={hold}
                        onChange={(e) => setHold(e.target.checked)}
                      />
                      Hold downloads until delivery
                    </label>
                  )}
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
                  ? hold
                    ? "Only previews will be available until the scheduled checks pass. Cancelling keeps downloads closed. "
                    : "Only the email is scheduled. Downloads stay open. "
                  : ""}
                Your existing billing settings apply at send time.
              </p>
              <button
                className={secondary + " w-full !bg-realtor-primary !text-white"}
                disabled={needsPhotos || (!!required.length && !confirmed)}
                onClick={() => submit("approve")}
              >
                <Send size={16} />
                {pending
                  ? "Checking…"
                  : when
                    ? hold
                      ? "Schedule downloads and email"
                      : "Approve and schedule"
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
