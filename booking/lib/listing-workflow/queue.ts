import "server-only";
import { randomUUID } from "node:crypto";
import type { AdminContext } from "@/lib/auth/require-admin";
import type { DeliveryJob } from "@/lib/supabase/database.types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/resend";
import {
  deliveryReadyEmail,
  resolveIGuideDeliveryCoverUrl,
  resolveIGuideDeliveryMeasurements,
} from "@/lib/email/templates";
import type { DeliveryLinkCategory } from "@/lib/booking/delivery-links";
import { alertStudio, recordActivity, scopeOf } from "./activity";
import { mailCopies, scheduleTime } from "./checklist";
import { reviewDelivery } from "./review";

type Invoice = (b: string, admin: AdminContext) => Promise<{ ok: boolean; invoiceUrl?: string }>;
export type Approval = { fingerprint: string; previousId: string | null; confirmed: boolean; when: string };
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
  const { b, review: r, job } = await reviewDelivery(admin.organizationId, id, admin.userId);
  if (b.realtor_media_access !== "download")
    return { ok: false, error: "Enable View & download before approving delivery." };
  if (
    !r.eligible ||
    r.fingerprint !== approval.fingerprint ||
    (job?.id ?? null) !== approval.previousId ||
    (job && !["sent", "paused", "cancelled"].includes(job.state))
  )
    return { ok: false, error: stale };
  if (r.checks.some((c) => c.state === "confirm") && approval.confirmed !== true)
    return { ok: false, error: "Confirm the coverage marked for review." };
  const next = {
    id: randomUUID(),
    approved_by: admin.userId,
    fingerprint: r.fingerprint,
    extras,
    due_at: when,
    state: approval.when ? ("scheduled" as const) : ("sending" as const),
    detail: null,
  };
  const write = job ? table().update(next).match(match(job)) : table().insert({ ...scopeOf(b), ...next });
  const saved = await write.select("*").maybeSingle();
  if (saved.error || !saved.data) return { ok: false, error: stale };
  if (saved.data.state === "scheduled")
    return { ok: true, message: "Delivery scheduled. We’ll check the files again before sending." };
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
export function emailLinks(snapshot: Snapshot, origin: string, portal: string) {
  const { assets, pixel, iguide } = snapshot;
  const links: { label: string; url: string; category: DeliveryLinkCategory }[] = [];
  // Never issue provider photo credentials, hidden galleries, or inferred plans.
  if (pixel?.visible.length)
    for (const file of assets.downloads.filter((d) => d.source === "pixel_release"))
      links.push({ label: file.label, url: origin + file.url, category: "photos" });
  if (
    iguide.visible.length ||
    assets.photoLinks.length ||
    assets.downloads.some((d) => d.source === "iguide" && d.slot)
  )
    links.push({ label: "Open photo gallery", url: portal, category: "photos" });
  for (const t of assets.tours) links.push({ ...t, category: "tour" });
  for (const t of assets.videos) links.push({ ...t, category: "video" });
  for (const t of assets.pdfs)
    links.push({ ...t, url: new URL(t.url, origin).href, category: "floor_plans" });
  if (!assets.pdfs.length && (assets.floors.feet.length || assets.floors.metres.length))
    links.push({ label: "View floor plans", url: portal, category: "floor_plans" });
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

async function dispatch(job: DeliveryJob, invoice: Invoice): Promise<Result> {
  let attempted = false;
  let billingWarning: string | undefined;
  const read = async () => {
    const s = await reviewDelivery(job.organization_id, job.booking_id, job.approved_by);
    if (
      s.job?.id !== job.id ||
      s.job.state !== "sending" ||
      s.review.fingerprint !== job.fingerprint ||
      !s.review.eligible
    )
      throw Error("Review changed");
    return s;
  };
  try {
    const initial = await read();
    const app = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "");
    if (app.protocol !== "https:" || app.username || app.password) throw Error("Invalid app origin");
    const listingUrl = app.origin + "/portal/" + job.property_id + "?booking=" + job.booking_id;
    if (!emailLinks(initial, app.origin, listingUrl).length) throw Error("No media");
    const tours = initial.ready.filter((a) => a.source === "iguide" && a.type === "virtual_tour");
    const [coverUrl, measurements] =
      tours.length === 1
        ? await Promise.all([
            resolveIGuideDeliveryCoverUrl(tours[0].url, tours[0].thumbnail_url),
            resolveIGuideDeliveryMeasurements(tours[0].url),
          ])
        : [null, null];
    let invoiceUrl: string | null = null;
    if (initial.settings.invoiceTiming === "on_delivery") {
      invoiceUrl = initial.invoice;
      if (!invoiceUrl) {
        await read();
        const result = await invoice(job.booking_id, initial.admin).catch(() => null);
        if (result?.ok) invoiceUrl = result.invoiceUrl ?? null;
        else
          billingWarning =
            "Media delivery is available. Your billing needs attention. The invoice was not confirmed.";
      }
    }
    const latest = await read();
    const { review, b } = latest;
    const links = emailLinks(latest, app.origin, listingUrl);
    if (!links.length) throw Error("Missing files");
    const cc = [...new Set([...review.copies, ...job.extras])].filter(
      (e) => e !== review.recipient.toLowerCase(),
    );
    const email = deliveryReadyEmail({
      contactName: b.profiles.full_name || b.profiles.email,
      streetAddress: review.address,
      portalLink: listingUrl,
      deliverables: links,
      invoiceUrl: latest.routes ? null : invoiceUrl,
      coverUrl,
      measurements,
    });
    attempted = true;
    const sent = await sendEmail({
      to: review.recipient,
      cc: cc.length ? cc : undefined,
      organizationId: job.organization_id,
      idempotencyKey: "listing-delivery-" + job.id,
      subject: email.subject,
      html: email.html,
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
    const error = attempted
      ? uncertain
      : "Files, access or recipients changed, or could not be verified. Review the delivery again.";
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
