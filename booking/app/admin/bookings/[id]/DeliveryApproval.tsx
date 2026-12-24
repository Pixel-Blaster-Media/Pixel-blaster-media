"use client";
/* eslint-disable @next/next/no-img-element -- Authenticated gallery thumbnails must bypass shared optimization. */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CalendarDays, CheckCircle2, ChevronRight, Eye, Mail, Send } from "lucide-react";
import type { DeliveryJob } from "@/lib/supabase/database.types";
import type { Review } from "@/lib/listing-workflow/review";
import { manageScheduledDelivery, sendDeliveryReadyEmail, sendTestDeliveryEmail } from "./actions";

type Props = {
  bookingId: string;
  review: Review | null;
  job: Pick<DeliveryJob, "id" | "state" | "due_at" | "detail" | "release_downloads"> | null;
  tomorrow: string;
  scheduleEnabled: boolean;
  testAddress?: string;
};
type Action = "cancel" | "sent" | "unsent" | "approve" | "test";
type Options = { extras: string; when: string; hold: boolean; confirmed: boolean };
type Notice = { error: boolean; text: string; jobId?: string; action: Action };
const secondary = "studio-secondary gap-2 disabled:opacity-50";
const field =
  "mt-1 min-h-11 w-full min-w-0 rounded-md border border-realtor-primary/20 bg-white px-3 text-base";
const date = (value: string) =>
  new Date(value).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
  });
const amount = (n: number, label: string) => (n ? n + " " + label + (n === 1 ? "" : "s") : "");
const join = (...items: string[]) => items.filter(Boolean).join(" · ");

function ReviewGallery({ review: r, url }: { review: Review; url: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const [expanded, expand] = useState(false);
  const d = r.contents;
  const destinations = [
    { tab: "photos", label: "Photos & ZIPs", show: d.photos || d.external },
    { tab: "tours", label: "3D tour", show: d.tours },
    { tab: "plans", label: "Floor plans", show: d.planPdfs || d.floors },
    { tab: "videos", label: "Videos", show: d.videos },
  ].filter((link) => link.show);
  if (!destinations.length) return null;
  return (
    <section aria-label="Review gallery order" className="min-w-0 space-y-3">
      {r.galleries.map((group, i) => (
        <div key={group.label}>
          <h3 className="mb-2 font-semibold">{group.label} · {group.items.length} visible</h3>
          <ol
            aria-label={group.label + " photo order"}
            tabIndex={!expanded && group.items.length > 1 ? 0 : undefined}
            className={expanded ? "grid grid-cols-3 gap-2 sm:grid-cols-5" : "flex gap-2 overflow-x-auto pb-2"}
          >
            {group.items.map(({ url: src, edit }, j) => (
              <li key={src} className={expanded ? "min-w-0" : "w-28 shrink-0"}>
                <img src={src} referrerPolicy="no-referrer" loading="lazy"
                  alt={group.label + " photo " + (j + 1)}
                  onError={() => setFailed((old) => old.includes(src) ? old : [...old, src])}
                  className="aspect-[3/2] w-full rounded-lg bg-stone-100 object-contain" />
                <span className="mt-1 block text-xs font-semibold">
                  {String(j + 1).padStart(3, "0")}{!i && !j && " · Cover"}{edit && " · " + edit}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {d.photos > 3 && <button type="button" className={secondary} onClick={() => expand(!expanded)}
        aria-expanded={expanded}>{expanded ? "Collapse photos" : "See all in order"}</button>}
      {failed.length > 0 && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
        {failed.length} photo previews couldn’t load. Check the source and refresh before sending.
      </p>}
      <div>
        <p className="font-semibold">Check the realtor links</p>
        <div className="flex flex-wrap gap-x-4">
          {destinations.map(({ tab, label }) => (
            <a key={tab} className="inline-flex min-h-11 items-center font-semibold text-realtor-primary underline"
              href={url + "/preview?tab=" + tab} target="_blank" rel="noreferrer">{label}</a>
          ))}
        </div>
        <p className="text-xs leading-5 text-realtor-muted">
          {r.access === "view" ? "Downloads are locked. " : ""}
          Check the count and open the links. A saved link can expire or require access.
          {d.photos > 0 && " Cover shows the first visible listing photo. The email may use the iGUIDE cover."}
        </p>
      </div>
    </section>
  );
}

// Availability is a projection of the files the realtor will receive. Signing off
// on their order or a linked tour never changes which files are available.
function Contents({ review: r, url }: { review: Review; url: string }) {
  const d = r.contents;
  const rows: { label: string; tab: string; info: string }[] = [];
  if (d.photos || d.external)
    rows.push({
      label: "Listing photos",
      tab: "media",
      info: join(
        d.photos ? d.photos + " visible" : "",
        d.staged ? d.staged + " staged" : "",
        d.hidden ? d.hidden + " hidden and excluded" : "",
        d.external ? "External photo package" : "",
      ),
    });
  if (d.tours) rows.push({ label: "Virtual tour", tab: "tours", info: amount(d.tours, "tour") });
  if (d.floors || d.planPdfs)
    rows.push({
      label: "Floor plans",
      tab: "plans",
      info: join(amount(d.planPdfs, "PDF"), amount(d.floors, "floor")),
    });
  if (d.videos) {
    const titles = r.checks.filter((c) => c.tab === "videos" && c.state === "ready").map((c) => c.label);
    rows.push({
      label: titles.length ? titles.join(" & ") : "Videos",
      tab: "videos",
      info: join(amount(d.videos, "video"), ...r.videoTitles),
    });
  }
  if (d.website) rows.push({ label: "Listing website", tab: "website", info: "Published" });
  const missing = r.checks.filter((c) => c.state === "missing" && !c.canWait);
  const later = r.checks.filter((c) => c.canWait);
  return (
    <section className="space-y-3" aria-label="Delivery contents">
      {(r.blocker || missing.length > 0) && (
        <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <h3 className="flex items-center gap-2 font-semibold">
            <AlertCircle size={16} aria-hidden />
            Before you can send
          </h3>
          {r.blocker && <p>{r.blocker}</p>}
          {missing.map((c, i) => (
            <a
              key={i}
              href={url + "?tab=" + c.tab}
              className="flex min-h-11 items-center justify-between gap-2 py-1 hover:underline"
            >
              <span>
                <strong>{c.label}</strong> · {c.hint}
              </span>
              <ChevronRight size={16} className="shrink-0" aria-hidden />
            </a>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">
            {r.partial ? "Ready now" : "Included in delivery"}
          </h3>
          <ul className="grid gap-2 min-[370px]:grid-cols-2">
            {rows.map((row) => (
              <li key={row.tab} className="min-w-0">
                <a
                  href={url + "?tab=" + row.tab}
                  className="flex h-full items-center gap-2 rounded-lg border border-realtor-primary/15 px-2.5 py-2 text-[13px] sm:gap-3 sm:px-3 sm:py-2.5 sm:text-sm hover:border-realtor-primary/40 hover:bg-realtor-primary/5"
                >
                  <CheckCircle2 className="shrink-0 text-teal-700" size={19} aria-hidden />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="sr-only">Included · </span>
                    <strong className="block font-semibold">{row.label}</strong>
                    <span className="block text-xs leading-5 text-realtor-muted">{row.info}</span>
                  </span>
                  <ChevronRight
                    size={16}
                    className="ml-auto shrink-0 text-realtor-muted min-[370px]:max-sm:hidden"
                    aria-hidden
                  />
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {later.length > 0 && (
        <div className="rounded-lg bg-realtor-primary/5 px-3 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-realtor-muted">Still to come</h3>
          <div className="flex flex-wrap gap-x-4">
            {later.map((c) => (
              <a
                key={c.label}
                href={url + "?tab=" + c.tab}
                className="inline-flex min-h-11 items-center gap-1 font-semibold hover:underline"
              >
                {c.label}
                <ChevronRight size={16} aria-hidden />
              </a>
            ))}
          </div>
          <p className="text-sm leading-5 text-realtor-muted">
            The email shows what’s pending. Send an update when the rest is ready.
          </p>
        </div>
      )}
    </section>
  );
}

type Submit = (action: Action, options?: Options) => void;
function Outcome({
  job,
  review: r,
  pending,
  submit,
}: Pick<Props, "job" | "review"> & { pending: boolean; submit: Submit }) {
  if (!job || job.state === "cancelled") return null;
  const paused = job.state === "paused";
  const sent = job.state === "sent";
  const manual = job.state === "check";
  const scheduled = job.state === "scheduled";
  const oldWarning =
    paused &&
    r?.billingPending &&
    job.detail ===
      "Files, access or recipients changed, or could not be verified. Review the delivery again. Media delivery is available. Your billing needs attention. The invoice was not confirmed.";
  return (
    <div
      role="status"
      className={
        "space-y-2 rounded-lg p-4 text-sm " +
        (manual || paused
          ? "bg-amber-50 text-amber-950"
          : sent
            ? "bg-teal-50 text-teal-950"
            : "bg-realtor-primary/5")
      }
    >
      <p className="font-semibold">
        {sent
          ? "Delivery email sent" + (r?.previous ? " · " + date(r.previous) + " Toronto" : "")
          : scheduled
            ? "Scheduled for " + date(job.due_at) + " Toronto"
            : paused
              ? "Last attempt paused before sending"
              : manual
                ? "Check whether the email went out"
                : "Sending… Refresh to check progress."}
      </p>
      {oldWarning ? (
        <p>Review the files and recipients before trying again.</p>
      ) : (
        job.detail && <p>{job.detail}</p>
      )}
      {scheduled && (
        <>
          <p>
            {job.release_downloads
              ? "Only previews are available. Cancelling keeps downloads closed."
              : "Downloads are already open. Only the email is scheduled."}
          </p>
          {r?.job?.changed && (
            <p role="alert" className="text-amber-900">
              This booking changed. Cancel the schedule and review the changes before sending.
            </p>
          )}
          <button type="button" disabled={pending} className={secondary} onClick={() => submit("cancel")}>
            Cancel schedule
          </button>
        </>
      )}
      {manual && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} className={secondary} onClick={() => submit("sent")}>
            Verified sent
          </button>
          <button type="button" disabled={pending} className={secondary} onClick={() => submit("unsent")}>
            Verified unsent
          </button>
        </div>
      )}
    </div>
  );
}

function ReviewPanel({
  review: r,
  job,
  bookingId,
  tomorrow,
  scheduleEnabled,
  testAddress,
  pending,
  submit,
}: Props & { review: Review; pending: boolean; submit: Submit }) {
  const [extras, setExtras] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [when, setWhen] = useState(r.access === "view" && scheduleEnabled ? tomorrow : "");
  const [hold, setHold] = useState(r.access === "view");
  const [confirmed, setConfirmed] = useState(false);
  const busy = job && ["sending", "scheduled", "check"].includes(job.state);
  const canApprove = !busy && (r.eligible || (r.canSchedule && scheduleEnabled));
  const resend = !!r.previous || job?.state === "sent";
  const required = r.checks.filter((c) => c.state === "confirm");
  const prompts = required.filter(
    (c) => c.label !== "Listing photos" && c.hint !== "Check the linked tour matches this listing",
  );
  const items = [
    ...(r.contents.photos ? ["the final photos", "their order"] : []),
    ...(r.contents.external ? ["the external photo package"] : []),
    ...required
      .filter((c) => c.label !== "Listing photos")
      .map((c) => (c.label === "iGUIDE address and unit" ? "the iGUIDE address and unit" : c.label)),
  ];
  const needsCheck = r.photoApproval || required.length > 0 || resend;
  const url = "/admin/bookings/" + bookingId;
  return (
    <div className="studio-panel min-w-0 space-y-3 p-4 text-sm sm:space-y-5 sm:p-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
        <h2 className="text-xl font-semibold sm:text-2xl">Ready-to-send review</h2>
        <a
          className={secondary + " sm:row-span-2"}
          aria-label="Realtor preview"
          href={url + "/preview"}
          target="_blank"
          rel="noreferrer"
        >
          <Eye size={16} aria-hidden />
          <span>
            <span className="hidden sm:inline">Realtor </span>Preview
          </span>
        </a>
        <p className="col-span-full text-realtor-muted [overflow-wrap:anywhere] sm:col-span-1">{r.address}</p>
      </div>
      <div className="space-y-2 border-y border-realtor-primary/10 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <dl className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-y-1 [overflow-wrap:anywhere]">
            <dt className="font-semibold">To</dt>
            <dd>
              <span className="font-semibold">{r.recipientName}</span>{" "}
              <span className="text-realtor-muted">{r.recipient}</span>
            </dd>
            {r.copies.length > 0 && (
              <>
                <dt className="font-semibold">Cc</dt>
                <dd className="text-realtor-muted">{r.copies.join(", ")}</dd>
              </>
            )}
          </dl>
          {canApprove && !showCc && (
            <button
              type="button"
              className="min-h-11 shrink-0 px-1 font-semibold hover:underline"
              disabled={pending}
              onClick={() => setShowCc(true)}
            >
              + Add Cc
            </button>
          )}
        </div>
        {canApprove && showCc && (
          <label className="block pb-1">
            Extra recipients for this email
            <input
              className={field}
              disabled={pending}
              value={extras}
              onChange={(e) => setExtras(e.target.value)}
              inputMode="email"
              maxLength={2000}
              placeholder="Separate addresses with commas"
            />
          </label>
        )}
      </div>
      <Contents review={r} url={url} />
      <ReviewGallery review={r} url={url} />
      {r.canSchedule && r.access === "view" && !busy && (
        <p className="rounded-lg bg-realtor-primary/5 p-3">
          Preview only. To send now, choose <strong>View &amp; download</strong> in Realtor access above.
        </p>
      )}
      {r.previous && job?.state !== "sent" && (
        <p className="font-semibold">Last sent {date(r.previous)} Toronto</p>
      )}
      {(canApprove || (testAddress && r.canSchedule)) && (
        <div className="flex flex-wrap items-center gap-x-4 border-t border-realtor-primary/10 pt-1 text-[13px] sm:gap-5 sm:text-sm">
          {testAddress && r.canSchedule && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline"
              title={"Only to " + testAddress + ". Skips billing and leaves access unchanged."}
              disabled={pending}
              onClick={() => submit("test")}
            >
              <Mail size={16} aria-hidden />
              Send test to myself
            </button>
          )}
          {canApprove && scheduleEnabled && r.access === "download" && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline"
              aria-expanded={!!when}
              disabled={pending}
              onClick={() => setWhen(when ? "" : tomorrow)}
            >
              <CalendarDays size={16} aria-hidden />
              {when ? "Switch to send now" : "Schedule for later"}
            </button>
          )}
        </div>
      )}
      {canApprove && (
        <fieldset disabled={pending} className="min-w-0 space-y-4">
          {when && (
            <div className="space-y-3 rounded-lg bg-realtor-primary/5 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="min-w-0">
                  Toronto time
                  <input
                    type="datetime-local"
                    className={field}
                    value={when}
                    onChange={(e) => setWhen(e.target.value || tomorrow)}
                  />
                </label>
                {r.access === "download" && (
                  <label>
                    Download access
                    <select
                      className={field}
                      value={hold ? "hold" : "open"}
                      onChange={(e) => setHold(e.target.value === "hold")}
                    >
                      <option value="open">Keep downloads open</option>
                      <option value="hold">Hold until delivery</option>
                    </select>
                  </label>
                )}
              </div>
              <p className="text-xs leading-5">
                {hold
                  ? "Preview only until the scheduled checks pass. Cancelling keeps downloads closed."
                  : "Only the email is scheduled. Downloads stay open."}{" "}
                Checked every five minutes.
              </p>
            </div>
          )}
          {prompts.length > 0 && (
            <div className="space-y-1">
              {prompts.map((c, i) => (
                <a
                  key={i}
                  href={url + "?tab=" + c.tab}
                  className="flex min-h-11 items-center justify-between gap-2 py-1 text-sm hover:underline"
                >
                  <span>
                    <strong>{c.label}</strong> · {c.hint}
                  </span>
                  <ChevronRight size={16} className="shrink-0" aria-hidden />
                </a>
              ))}
            </div>
          )}
          {resend && (
            <p className="text-sm text-realtor-muted">
              This sends all current links, including the media you sent earlier.
            </p>
          )}
          {r.partial && r.invoiceOnSend && !r.billingPending && (
            <p className="text-sm text-realtor-muted">
              This delivery will request an invoice for the full booking.
            </p>
          )}
          {r.billingPending && (
            <p className="text-sm text-amber-900">
              Invoice pending. You can still send the media without it.
            </p>
          )}
          {needsCheck && (
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg bg-realtor-primary/5 px-3 py-2.5">
              <input
                type="checkbox"
                checked={confirmed}
                className="h-5 w-5 shrink-0"
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span className="leading-5">
                {items.length
                  ? "I’ve checked " + new Intl.ListFormat("en-CA").format(items) + "."
                  : "I’ve reviewed this listing for redelivery."}
              </span>
            </label>
          )}
          <button
            type="button"
            className="studio-primary w-full disabled:!cursor-not-allowed"
            disabled={needsCheck && !confirmed}
            onClick={() => submit("approve", { extras, when, hold, confirmed })}
          >
            <Send size={16} aria-hidden />
            {pending
              ? "Checking…"
              : when
                ? hold
                  ? "Schedule downloads and email"
                  : "Schedule delivery email"
                : resend
                  ? "Send update"
                  : r.partial
                    ? "Send available media"
                    : "Send delivery email"}
          </button>
        </fieldset>
      )}
    </div>
  );
}

export default function DeliveryApproval(props: Props) {
  const { bookingId, review: r, job } = props;
  const [pending, run] = useTransition();
  const [notice, report] = useState<Notice | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const router = useRouter();
  function submit(action: Action, options?: Options) {
    if (pending || submitting.current) return;
    submitting.current = true;
    run(async () => {
      try {
        let result: { ok: boolean; message?: string; error?: string; billingWarning?: string };
        if (action === "test" && r) result = await sendTestDeliveryEmail(bookingId, r.fingerprint);
        else if (action === "approve" && r && options) {
          result = await sendDeliveryReadyEmail(bookingId, options.extras, {
            previousId: job?.id ?? null,
            when: options.when,
            fingerprint: r.fingerprint,
            partial: r.partial,
            confirmed: options.confirmed,
            photosConfirmed: r.photoApproval && options.confirmed,
            releaseDownloads: !!options.when && options.hold,
          });
        } else if (job && action !== "approve" && action !== "test")
          result = await manageScheduledDelivery(bookingId, job.id, action);
        else return;
        report({
          error: !result.ok,
          action,
          jobId: job?.id,
          text: [result.error || result.message, result.billingWarning].filter(Boolean).join(" "),
        });
      } catch {
        report({
          error: true,
          action,
          jobId: job?.id,
          text:
            action === "test"
              ? "Couldn’t confirm the test email. Check your inbox."
              : "We couldn’t confirm the outcome. Check the email provider before sending again.",
        });
      } finally {
        submitting.current = false;
      }
      if (action !== "test") router.refresh();
      top.current?.scrollIntoView({ block: "nearest" });
    });
  }
  // Only the form resets on new data. Keep action errors that have no saved
  // job record, but never echo a result already shown in the current job.
  const saved = notice?.action === "approve" && job && job.id !== notice.jobId && job.state !== "cancelled";
  return (
    <section className="min-w-0 space-y-3" aria-busy={pending}>
      <div ref={top} className="space-y-3">
        {notice && !saved && notice.text && (
          <p
            role={notice.error ? "alert" : "status"}
            className={
              "rounded-lg p-3 text-sm [overflow-wrap:anywhere] " +
              (notice.error ? "bg-amber-50 text-amber-950" : "bg-teal-50 text-teal-950")
            }
          >
            {notice.text}
          </p>
        )}
        <Outcome job={job} review={r} pending={pending} submit={submit} />
      </div>
      {r ? (
        <ReviewPanel
          key={[r.fingerprint, job?.id, job?.state].join("/")}
          {...props}
          review={r}
          pending={pending}
          submit={submit}
        />
      ) : (
        <p role="alert" className="studio-panel p-4 text-sm">
          Delivery unavailable. Check the booking, assigned realtor and media access before trying again.
        </p>
      )}
    </section>
  );
}
