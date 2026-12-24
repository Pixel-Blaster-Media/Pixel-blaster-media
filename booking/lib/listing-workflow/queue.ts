import "server-only";
import { clientInvoiceLink } from "@/lib/integrations/quickbooks/links";
import { randomUUID } from "node:crypto";
import type { AdminContext } from "@/lib/auth/require-admin";
import type { DeliveryJob } from "@/lib/supabase/database.types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { videoDownloadLink } from "@/lib/booking/dropbox-download";
import { prepareDeliveryEmail } from "@/lib/email/resend";
import {
  deliveryReadyEmail,
  type DeliveryEmailLink,
  resolveIGuideDeliveryCoverUrl,
  resolveIGuideDeliveryMeasurements,
} from "@/lib/email/templates";
import { currentReport, reportFiles, reportPath, tourLink, type ReportFile } from "@/lib/booking/iguide-report";
import { alertStudio, recordActivity, scopeOf } from "./activity";
import { mailCopies, scheduleTime, validEmail } from "./checklist";
import { reviewDelivery } from "./review";

type Invoice = (b: string, admin: AdminContext) => Promise<{ ok: boolean; invoiceUrl?: string; reconciliationRecorded?: boolean }>;
export type Approval = {
  fingerprint: string;
  previousId: string | null;
  confirmed: boolean;
  partial?: boolean;
  photosConfirmed?: boolean;
  releaseDownloads?: boolean;
  when: string;
};
type Result = {
  ok: boolean;
  error?: string;
  message?: string;
  sentAt?: string;
  recipientCount?: number;
  billingWarning?: string;
  resent?: boolean;
};
const stale = "This delivery has changed. Refresh the booking and review the latest files and recipients.";
const uncertain = "Check the email provider before resending. Delivery could not be confirmed.";
const table = () => getServiceSupabase().from("listing_delivery_jobs");
const match = (j: DeliveryJob) => ({
  id: j.id,
  booking_id: j.booking_id,
  organization_id: j.organization_id,
  state: j.state,
});

export async function approveDelivery(
  admin: AdminContext,
  id: string,
  extra: string,
  approval: Approval,
  invoice: Invoice,
): Promise<Result> {
  if (!approval || typeof approval.when !== "string") return { ok: false, error: stale };
  const when = approval.when ? scheduleTime(approval.when) : new Date().toISOString();
  if (!when)
    return { ok: false, error: "Choose a future Toronto time outside the daylight saving changeover." };
  let extras: string[];
  try {
    extras = mailCopies(extra);
  } catch {
    return { ok: false, error: "Check the extra email addresses. Use up to 10." };
  }
  const snapshot = await reviewDelivery(admin.organizationId, id, admin.userId);
  const { b, review: r, job } = snapshot;
  const hold = approval.releaseDownloads === true;
  if (hold && !approval.when) return { ok: false, error: "Choose a scheduled time to release downloads." };
  if (!hold && b.realtor_media_access !== "download")
    return { ok: false, error: "Enable View & download before approving delivery." };
  if (
    !r.canSchedule ||
    // A partial delivery requires the studio's explicit action on the same
    // review. An older client or assistant cannot silently skip a product.
    r.partial !== (approval.partial === true) ||
    r.fingerprint !== approval.fingerprint ||
    (job?.id ?? null) !== approval.previousId ||
    (job && !["sent", "paused", "cancelled"].includes(job.state))
  )
    return { ok: false, error: stale };
  if (
    r.checks.some((c) => c.state === "confirm" && c.label !== "Listing photos") &&
    approval.confirmed !== true
  )
    return { ok: false, error: "Confirm the coverage marked for review." };
  if (r.photoApproval && approval.photosConfirmed !== true)
    return {
      ok: false,
      error: "Confirm that all photos are uploaded and the visible selection is complete.",
    };
  // The insert trigger switches an open gallery to proof mode in the same
  // transaction as scheduling. The worker must see exactly that new version.
  const expectedVersion = b.lifecycle_version + Number(hold && b.realtor_media_access === "download");
  const next = {
    id: randomUUID(),
    approved_by: admin.userId,
    fingerprint: hold ? snapshot.fingerprintFor("view", expectedVersion, snapshot.invoice) : r.fingerprint,
    booking_version: b.lifecycle_version,
    photos_confirmed: r.photoApproval && approval.photosConfirmed === true,
    release_downloads: hold,
    extras,
    due_at: when,
    state: approval.when ? ("scheduled" as const) : ("sending" as const),
    detail: null,
  };
  const write = job ? table().update(next).match(match(job)) : table().insert({ ...scopeOf(b), ...next });
  const saved = await write.select("*").maybeSingle();
  if (saved.error || !saved.data) return { ok: false, error: stale };
  if (saved.data.state === "scheduled")
    return {
      ok: true,
      message: hold
        ? "Scheduled. Only previews are available until delivery."
        : "Delivery scheduled. We’ll check the files again before sending.",
    };
  return dispatch(saved.data, invoice);
}

export async function manageDelivery(
  admin: AdminContext,
  id: string,
  jobId: string,
  action: "cancel" | "sent" | "unsent",
): Promise<Result> {
  if (!["cancel", "sent", "unsent"].includes(action)) return { ok: false, error: stale };
  const { error, data } = await table()
    .update({
      state: action === "sent" ? "sent" : "cancelled",
      detail: action === "cancel" ? null : "Email outcome checked by the studio.",
    })
    .match({
      id: jobId,
      booking_id: id,
      organization_id: admin.organizationId,
      state: action === "cancel" ? "scheduled" : "check",
    })
    .select("id")
    .maybeSingle();
  return error || !data
    ? { ok: false, error: stale }
    : { ok: true, message: action === "cancel" ? "Schedule cancelled." : "Email outcome recorded." };
}

type Snapshot = Awaited<ReturnType<typeof reviewDelivery>>;
export function emailLinks(snapshot: Snapshot, origin: string, portal: string, documents: ReportFile[] = []) {
  const { assets, pixel, iguide, b, ready } = snapshot;
  const links: DeliveryEmailLink[] = [];
  const report = currentReport(b, ready);
  const fileLink = (name: string) => origin + reportPath(b, name);
  // Never issue provider photo credentials, hidden galleries, or inferred plans.
  if (pixel?.visible.length)
    for (const file of assets.downloads.filter((d) => d.source === "pixel_release"))
      links.push({ label: file.label, url: origin + file.url, category: "photos" });
  if (iguide.visible.length || snapshot.review.contents.external)
    links.push({ label: "Open photo gallery", url: portal, category: "photos" });
  if (iguide.visible.length && ready.some(row => row.source === "iguide" && row.type === "photo_gallery")) {
    links.push(
      { label: "Full-size photos (ZIP)", url: fileLink("photos-full.zip"), category: "photos" },
      { label: "MLS-size photos (ZIP)", url: fileLink("photos-mls.zip"), category: "photos" },
    );
  }
  for (const t of assets.tours) {
    const url = tourLink(t.url, b.iguide_id);
    if (url) links.push({ ...t, url, category: "tour" });
  }
  for (const video of assets.videos)
    links.push({
      label: video.label,
      url: videoDownloadLink(video, origin) ?? video.share ?? video.url,
      category: "video",
      download: video.download,
    });
  for (const file of documents) {
    // The offline tour can include the original gallery. Never expose a
    // second way to download withheld images or superseded originals.
    if (file.archive === "offline" &&
        (!iguide.visible.length || assets.edited || iguide.visible.length !== assets.photos.length)) continue;
    links.push({
      label: file.label, url: fileLink(file.name), unit: file.unit,
      category: file.archive ? "tour" : "floor_plans",
    });
  }
  for (const t of assets.pdfs) {
    if (t.url.startsWith("/api/iguide/download?") || report?.media.pdfs.some(item => item.url === t.url)) continue;
    links.push({ ...t, url: new URL(t.url, origin).href, category: "floor_plans" });
  }
  if (!links.some(t => t.category === "floor_plans") &&
      (assets.pdfs.length || assets.floors.feet.length || assets.floors.metres.length))
    links.push({ label: "View floor plans", url: portal + (portal.includes("?") ? "&" : "?") + "tab=plans", category: "floor_plans" });
  if (report?.tour) {
    const alias = report.alias;
    links.push(
      { label: "Feature sheet creator", url: "https://manage.youriguide.com/feature_sheet/?g=" + alias, category: "tools" },
      { label: "Embed the tour", url: "https://manage.youriguide.com/embed/" + alias + "/", category: "tools" },
      { label: "Create a virtual showing", url: "https://show.youriguide.com/create?url=" +
        encodeURIComponent("https://youriguide.com/" + alias + "/"), category: "tools" },
    );
  }
  if (assets.website)
    links.push({ label: "Listing website", url: origin + assets.website, category: "other" });
  if (links.length && !links.some((link) => link.url === portal))
    links.push({ label: "Open your listing", url: portal, category: "other" });
  return links;
}

async function settle(job: DeliveryJob, state: "sent" | "paused" | "check", detail: string | null) {
  const result = await table().update({ state, detail }).match(match(job)).select("id").maybeSingle();
  if (result.error || !result.data) throw Error("Delivery settlement failed");
  const booking = { ...job, id: job.booking_id };
  await alertStudio(
    booking,
    state === "sent" ? "Media delivery sent" : state === "paused" ? "Delivery paused" : "Check delivery",
    detail ?? "Open the booking to see delivery activity.",
  ).catch(() => {});
}

const setupError = "Email is not configured. Check the sender and mail credentials before delivery.";

function appOrigin() {
  const app = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "");
  if (app.protocol !== "https:" || app.username || app.password) throw Error("Invalid app origin");
  return app.origin;
}
async function tourDetails(snapshot: Snapshot) {
  const report = currentReport(snapshot.b, snapshot.ready);
  if (!report) return { coverUrl: null, measurements: null, documents: [] };
  const { tour } = report;
  const publicTour = "https://youriguide.com/" + report.alias + "/";
  const unmodified = !snapshot.assets.edited && snapshot.iguide.visible.length === snapshot.assets.photos.length;
  const [coverUrl, measurements, documents] = await Promise.all([
    tour && unmodified ? resolveIGuideDeliveryCoverUrl(publicTour, tour.thumbnail_url) : null,
    tour ? resolveIGuideDeliveryMeasurements(publicTour) : null,
    reportFiles(snapshot.b, report, AbortSignal.timeout(4500), unmodified),
  ]);
  return { coverUrl, measurements, documents };
}
function renderDelivery(
  snapshot: Snapshot,
  origin: string,
  details: Awaited<ReturnType<typeof tourDetails>>,
  invoice: string | null,
  test = false,
) {
  const { b, review } = snapshot;
  const listingUrl = test
    ? origin + "/admin/bookings/" + b.id + "/preview"
    : origin + "/portal/" + b.property_id + "?booking=" + b.id;
  const links = emailLinks(snapshot, origin, listingUrl, details.documents);
  if (!links.length) throw Error("Missing files");
  // Administrative direct ZIPs ordinarily include the studio archive. The test
  // must follow the realtor's saved arrangement, even for a signed-in operator.
  if (test)
    for (const link of links) {
      if (review.access !== "download" && link.url.startsWith(origin + "/portal/delivery/")) {
        link.url = listingUrl;
      } else if (link.url.startsWith(origin + "/api/photo-finals/" + b.id + "?download=")) {
        link.url = review.access === "download" ? link.url + "&arranged=1" : listingUrl;
      }
    }
  return deliveryReadyEmail({
    contactName: b.profiles.full_name || b.profiles.email,
    streetAddress: review.address,
    portalLink: listingUrl,
    deliverables: links,
    pending: review.checks.filter((c) => c.canWait).map((c) => c.label),
    update: !!review.previous,
    invoiceUrl: test || snapshot.routes ? null : clientInvoiceLink(invoice, origin, b.id),
    coverUrl: details.coverUrl,
    measurements: details.measurements,
  });
}

// A separate action with no recipient parameter, no invoice callback, no queue
// mutation and no delivery receipt. Never use the booking's saved CC list.
export async function sendDeliveryTest(
  admin: AdminContext,
  id: string,
  fingerprint: string,
): Promise<Result> {
  const identity = admin.verifiedIdentity;
  if (!identity || identity.id !== admin.userId || !identity.email || !validEmail(identity.email))
    return { ok: false, error: "Sign in with an email address to receive a test." };
  const snapshot = await reviewDelivery(admin.organizationId, id, admin.userId);
  if (snapshot.review.fingerprint !== fingerprint) return { ok: false, error: stale };
  const origin = appOrigin();
  const send = await prepareDeliveryEmail(admin.organizationId, snapshot.settings).catch(() => null);
  if (!send) return { ok: false, error: setupError };
  const details = await tourDetails(snapshot);
  const current = await reviewDelivery(admin.organizationId, id, admin.userId);
  if (current.review.fingerprint !== fingerprint) return { ok: false, error: stale };
  const template = renderDelivery(current, origin, details, null, true);
  // Keep repeated clicks from duplicating a test while the page refreshes.
  const dedupe = "test-" + admin.userId + "-" + Math.floor(Date.now() / 30000);
  if (!(await recordActivity(current.b, "studio", "Studio requested a test email", dedupe)))
    return { ok: false, error: "Wait 30 seconds before requesting another test." };
  const sent = await send({
    to: identity.email,
    subject: "[TEST] " + template.subject,
    html: template.html,
    text: template.text,
    idempotencyKey: "listing-" + id + "-" + dedupe,
  });
  return sent.ok && !sent.skipped
    ? { ok: true, message: "Test sent only to " + identity.email + "." }
    : { ok: false, error: "Test email could not be confirmed. Check your inbox and email settings." };
}

async function dispatch(job: DeliveryJob, invoice: Invoice): Promise<Result> {
  let attempted = false;
  let released = false;
  let billingWarning: string | undefined;
  const read = async (expected = job.fingerprint, ...alternates: string[]) => {
    const s = await reviewDelivery(job.organization_id, job.booking_id, job.approved_by);
    if (
      s.job?.id !== job.id ||
      s.job.state !== "sending" ||
      (s.review.fingerprint !== expected && !alternates.includes(s.review.fingerprint)) ||
      (s.review.photoApproval && !job.photos_confirmed) ||
      !s.review.canSchedule ||
      s.review.access !== (job.release_downloads && !released ? "view" : "download")
    )
      throw Error("Review changed");
    return s;
  };
  try {
    const initial = await read();
    const origin = appOrigin();
    const send = await prepareDeliveryEmail(job.organization_id, initial.settings).catch(() => null);
    if (!send) {
      await settle(job, "paused", setupError);
      return { ok: false, error: setupError };
    }
    const details = await tourDetails(initial);
    // Validate every link and render the template before taking a billing action.
    renderDelivery(initial, origin, details, null);
    let invoiceUrl: string | null = null;
    const billingUpdates: string[] = [];
    if (initial.settings.invoiceTiming === "on_delivery") {
      invoiceUrl = initial.invoice;
      if (!invoiceUrl) {
        await read();
        const result = await invoice(job.booking_id, initial.admin).catch(() => null);
        const {
          quickbooks_invoice_status: status,
          quickbooks_invoice_id: id,
          lifecycle_version: version,
        } = initial.b;
        const access = initial.review.access;
        // request_quickbooks_invoice records the first billing intent even if
        // QuickBooks is offline. It updates the booking once, from null only.
        // Project from the approved snapshot, never from the re-read booking.
        if (result?.ok && result.invoiceUrl) {
          invoiceUrl = result.invoiceUrl;
          const invoiceId = new URL(invoiceUrl).searchParams.get("txnId");
          if (
            !id &&
            (status === null || status === "billing_pending") &&
            invoiceId &&
            /^\d{1,64}$/.test(invoiceId)
          ) {
            // begin and finish each write once, in addition to a new intent.
            const after = version + (status === null ? 3 : 2);
            for (const settled of ["open", "partial", "paid"])
              billingUpdates.push(initial.fingerprintFor(access, after, invoiceUrl, settled, invoiceId));
          } else {
            billingUpdates.push(initial.fingerprintFor(access, version + 1, invoiceUrl));
          }
        } else {
          billingWarning = "Your billing needs attention. No invoice was included. Check QuickBooks first.";
          if (!id && result?.reconciliationRecorded && (status === null || status === "billing_pending")) {
            // Allow only the exact recorded request, claim and failed receipt.
            // A missing write, active claim or unrelated edit still stops delivery.
            const after = version + (status === null ? 3 : 2);
            billingUpdates.push(initial.fingerprintFor(access, after, null, "reconciliation_required", null));
          } else if (!id && status === null) {
            billingUpdates.push(initial.fingerprintFor(access, version + 1, null, "billing_pending"));
          }
        }
      }
    }
    let latest = await read(job.fingerprint, ...billingUpdates);
    if (invoiceUrl && invoiceUrl !== latest.invoice) throw Error("Invoice could not be verified");
    if (job.release_downloads) {
      const version = latest.b.lifecycle_version;
      const unlock = await getServiceSupabase().rpc("release_listing_downloads", {
        p_job: job.id,
        p_org: job.organization_id,
        p_version: version,
        p_fingerprint: job.fingerprint,
      });
      if (unlock.error || unlock.data !== true) throw Error("Could not release gallery");
      released = true;
      latest = await read(latest.fingerprintFor("download", version + 1, latest.invoice));
    }
    const { review, b } = latest;
    const cc = [...new Set([...review.copies, ...job.extras])].filter(
      (e) => e !== review.recipient.toLowerCase(),
    );
    const email = renderDelivery(latest, origin, details, invoiceUrl);
    attempted = true;
    const sent = await send({
      to: review.recipient,
      cc: cc.length ? cc : undefined,
      idempotencyKey: "listing-delivery-" + job.id,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    if (sent.skipped) {
      const error = "Email was skipped because delivery is not configured.";
      await settle(job, "paused", [error, billingWarning].filter(Boolean).join(" "));
      return { ok: false, error, billingWarning };
    }
    if (!sent.ok) throw Error("Provider outcome unknown");
    const sentAt = new Date().toISOString();
    const recipients = [review.recipient, ...cc];
    const result = await getServiceSupabase()
      .from("booking_notifications")
      .upsert(
        recipients.map((recipient_email) => ({
          recipient_email,
          booking_id: b.id,
          kind: "delivery_ready",
          sent_at: sentAt,
        })),
        { onConflict: "booking_id,kind,recipient_email" },
      );
    if (result.error) {
      const error =
        "The delivery email was sent, but its notification record could not be saved. Check the activity before resending.";
      await settle(job, "sent", [error, billingWarning].filter(Boolean).join(" "));
      return { ok: false, error, billingWarning, sentAt };
    }
    await settle(job, "sent", billingWarning ?? null);
    return {
      ok: true,
      sentAt,
      resent: !!review.previous,
      recipientCount: recipients.length,
      billingWarning,
      message: "Delivery email sent.",
    };
  } catch {
    const error =
      (released ? "Downloads opened. Check access before retrying. " : "") +
      (attempted
        ? uncertain
        : "Files, access or recipients changed, or could not be verified. Review the delivery again.");
    await settle(
      job,
      attempted ? "check" : "paused",
      [error, billingWarning].filter(Boolean).join(" "),
    ).catch(() => {});
    return { ok: false, error, billingWarning };
  }
}

export async function tick(invoice: Invoice, deadline: number) {
  const db = getServiceSupabase();
  const now = Date.now();
  // A lost worker might have reached Resend. Quarantine it for reconciliation.
  const lost = await table()
    .update({ state: "check", detail: uncertain })
    .eq("state", "sending")
    .lt("updated_at", new Date(now - 15 * 60000).toISOString());
  const due = await table()
    .select("*")
    .eq("state", "scheduled")
    .lte("due_at", new Date(now).toISOString())
    .order("due_at")
    .limit(10);
  if (lost.error || due.error) throw Error("Delivery queue unavailable");
  let processed = 0,
    alerts = 0;
  for (const job of due.data ?? []) {
    if (Date.now() > deadline) break;
    const claim = await table().update({ state: "sending" }).match(match(job)).select("*").maybeSingle();
    if (claim.error || !claim.data) continue;
    await dispatch(claim.data, invoice);
    processed++;
  }
  if (Date.now() < deadline) {
    const watch = await db.rpc("listing_watch_batch", {});
    if (watch.error) throw Error("Review queue unavailable");
    for (const item of watch.data ?? []) {
      if (Date.now() > deadline) break;
      try {
        const { review, b } = await reviewDelivery(item.organization_id, item.booking_id, item.admin_id);
        if (review.checks.some((c) => c.state === "missing") || review.previous || review.job) continue;
        if (await recordActivity(b, "system", "Media ready for studio review", "ready")) {
          await alertStudio(b, "Ready for review", review.address);
          alerts++;
        }
      } catch {
        continue;
      }
    }
  }
  return { processed, alerts };
}
