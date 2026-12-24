import "server-only";
import { createHash } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { readListingEdits } from "@/lib/booking/listing-edits";
import { readDeliveryRows } from "@/lib/booking/delivery-reader";
import { readyMedia, realtorMedia, type DeliveryBooking } from "@/lib/booking/realtor-media";
import { listingMedia } from "@/lib/booking/listing-media";
import { bookingRoutes, routingEnabled } from "@/lib/realtors/email-routes";
import { getOrganizationEmailSettings } from "@/lib/email/settings";
import { currentFinals, currentFinalsDto } from "@/lib/media/finals/application";
import { createProductionFinalsRuntime } from "@/lib/media/finals/production";
import { galleryCopyConfigured, getGalleryCopyRuntime } from "@/lib/media/photo-studio/gallery-r2";
import { readDownloadLayout } from "@/lib/booking/download-layout";
import { reconcile } from "@/lib/media/gallery-layout";
import { checklist, summary, validEmail } from "./checklist";
import { addressFor, formatAddress } from "@/lib/integrations/iguide/setup";
import { scopeOf } from "./activity";

type Order = DeliveryBooking & {
  lifecycle_version: number;
  services: string[];
  add_ons: string[];
  unit_number: string | null;
  scheduled_at: string | null;
  quickbooks_invoice_url: string | null;
  quickbooks_invoice_id: string | null;
  quickbooks_invoice_status: string | null;
  suppress_realtor_notifications: boolean;
  properties: {
    id: string;
    owner_id: string;
    organization_id: string;
    street_address: string;
    city: string | null;
    postal_code: string | null;
    province: string | null;
  };
  profiles: {
    id: string;
    organization_id: string;
    full_name: string | null;
    email: string;
    delivery_cc_emails: string[] | null;
    archived_at: string | null;
  };
};
export async function activeAdmin(org: string, user: string) {
  const db = getServiceSupabase();
  const [member, profile] = await Promise.all([
    db
      .from("organization_members")
      .select("profile_id")
      .eq("organization_id", org)
      .eq("profile_id", user)
      .in("role", ["owner", "admin"])
      .maybeSingle(),
    db
      .from("profiles")
      .select("email,full_name")
      .eq("organization_id", org)
      .eq("id", user)
      .is("archived_at", null)
      .maybeSingle(),
  ]);
  if (member.error || profile.error || !member.data || !profile.data) throw Error("Approver unavailable");
  return { organizationId: org, userId: user, email: profile.data.email, fullName: profile.data.full_name };
}

export async function currentPhotos(b: DeliveryBooking, actorId: string, operator: boolean) {
  const scope = { organizationId: b.organization_id, propertyId: b.property_id, bookingId: b.id };
  const identity = { scope, operator, actorId };
  const config = await createProductionFinalsRuntime(identity);
  if (!config) return null;
  const { gallery } = currentFinalsDto(await currentFinals(config, identity), identity);
  if (!gallery) return null;
  const ids = gallery.items.map((p) => p.id);
  const copies = galleryCopyConfigured()
    ? await getGalleryCopyRuntime().list({ ...scope, actorId, releaseId: gallery.releaseId }, ids)
    : [];
  return { ...gallery, ids: [...ids, ...copies.map((c) => c.sourceId + ":" + c.mode)] };
}

export async function layoutFor(
  b: Pick<DeliveryBooking, "organization_id" | "id" | "property_id" | "owner_id">,
  gallery: string,
  ids: string[],
) {
  const layout = await readDownloadLayout(b, gallery, AbortSignal.timeout(8000));
  const { order, hidden } = reconcile(layout, ids);
  const exclude = new Set(hidden);
  return { revision: layout.revision, visible: order.filter((id) => !exclude.has(id)) };
}

export async function reviewDelivery(org: string, id: string, actorId: string) {
  const db = getServiceSupabase();
  const { data: b, error } = await db
    .from("bookings")
    .select(
      "id,organization_id,property_id,owner_id,status,lifecycle_version,services,add_ons,scheduled_at,unit_number,iguide_id,iguide_portal_id,realtor_media_access,allow_staging_requests,suppress_realtor_notifications,quickbooks_invoice_url,quickbooks_invoice_id,quickbooks_invoice_status,properties(id,organization_id,owner_id,street_address,city,province,postal_code),profiles(id,organization_id,full_name,email,delivery_cc_emails,archived_at)",
    )
    .eq("organization_id", org)
    .eq("id", id)
    .maybeSingle<Order>();
  if (
    error ||
    !b ||
    !b.owner_id ||
    b.status === "cancelled" ||
    b.properties?.id !== b.property_id ||
    b.properties.organization_id !== org ||
    b.properties.owner_id !== b.owner_id ||
    b.profiles?.id !== b.owner_id ||
    b.profiles.organization_id !== org ||
    b.profiles.archived_at
  )
    throw Error("Booking unavailable");
  const scope = scopeOf(b),
    order = [...b.services, ...b.add_ons];
  const [rows, photos, catalog, feedback, staging, admin, routes, settings, job, website, prior, guideJob] =
    await Promise.all([
      readDeliveryRows(b),
      currentPhotos(b, actorId, true),
      order.length
        ? db
            .from("catalog_items")
            .select("slug,name,is_photo,is_video,is_iguide,is_aerial")
            .eq("organization_id", org)
            .in("slug", order)
        : { data: [], error: null },
      db
        .from("listing_photo_feedback")
        .select("gallery,photo_id,note")
        .match(scope)
        .eq("status", "open")
        .order("photo_id"),
      db.from("listing_staging_requests").select("release_id,id").match(scope).eq("status", "pending"),
      activeAdmin(org, actorId),
      routingEnabled() ? bookingRoutes(org, id) : null,
      getOrganizationEmailSettings(org, true),
      db.from("listing_delivery_jobs").select("*").match(scope).maybeSingle(),
      db
        .from("listing_websites")
        .select("slug")
        .eq("organization_id", org)
        .eq("booking_id", id)
        .eq("property_id", b.property_id)
        .eq("owner_id", b.owner_id)
        .eq("is_published", true)
        .maybeSingle(),
      db
        .from("booking_notifications")
        .select("sent_at")
        .eq("booking_id", id)
        .eq("kind", "delivery_ready")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      b.iguide_portal_id
        ? db
            .from("iguide_jobs")
            .select(
              "package_type:raw_create_response->>pbmPackage,order_address:raw_create_response->>pbmAddress",
            )
            .eq("booking_id", id)
            .eq("property_id", b.property_id)
            .eq("organization_id", org)
            .eq("iguide_id", b.iguide_portal_id)
            .maybeSingle<{ package_type: string | null; order_address: string | null }>()
        : { data: null, error: null },
    ]);
  if (
    rows.error ||
    catalog.error ||
    feedback.error ||
    staging.error ||
    job.error ||
    website.error ||
    prior.error ||
    guideJob.error
  )
    throw Error("Incomplete delivery data");
  const edits = await readListingEdits(b);
  const ready = readyMedia(rows.data ?? [], b);
  const media = listingMedia(ready, b);
  const assets = realtorMedia(
    ready,
    { ...b, realtor_media_access: "download" },
    photos?.downloads ?? [],
    website.data?.slug ?? null,
    edits,
  );
  const igIds = assets.previewOnly ? [] : assets.photos.map((p) => p.id);
  const [pixel, iguide] = await Promise.all([
    photos ? layoutFor(b, photos.releaseId, photos.ids) : null,
    layoutFor(b, "iguide", igIds),
  ]);
  const open = (feedback.data ?? []).filter((f) =>
    f.gallery === "iguide"
      ? igIds.includes(f.photo_id)
      : f.gallery === photos?.releaseId && photos.ids.includes(f.photo_id),
  );
  const pending = (staging.data ?? []).filter((f) => f.release_id === photos?.releaseId);
  const visible = (pixel?.visible.length ?? 0) + iguide.visible.length;
  const staged = pixel?.visible.filter((key) => key.endsWith(":stage")).length ?? 0;
  const external =
    assets.photoLinks.length > 0 ||
    (!igIds.length && !iguide.revision && assets.downloads.some((d) => d.source === "iguide" && d.slot));
  const photoApproval = visible > 0 || external;
  // Same two independent orders and cover priority as the portal. Project only
  // visible items. Never give the UI raw provider rows or storage locations.
  const originals = new Map(photos?.items.map((item) => [item.id, item.url]));
  const guide = new Map(assets.photos.map((item, index) => [item.id, index]));
  const galleries = [
    {
      label: "Finished JPEGs",
      items: (pixel?.visible ?? []).map((key) => {
        const [sourceId, mode] = key.split(":");
        const url = mode
          ? "/api/portal/photo-studio/" + b.property_id + "/copies?" +
            new URLSearchParams({ bookingId: id, sourceId, mode })
          : originals.get(sourceId);
        if (!url) throw Error("Missing final");
        return { url, edit: mode === "stage" ? "Staged" : mode ? "Edited" : "" };
      }),
    },
    {
      label: assets.edited ? "Listing photos" : "iGUIDE",
      items: iguide.visible.map((key) => {
        const index = guide.get(key);
        if (index === undefined) throw Error("Missing iGUIDE photo");
        const src = assets.photos[index].url;
        // Replacements and additions already use an authenticated,
        // version-specific preview. Keep that identity across order changes.
        if (src.startsWith("/api/listing-proof/" + id + "?edit=")) {
          const source = edits.find(photo => photo.id === key)?.source;
          return { url: src, edit: source === "fotello" ? "Fotello" : source === "device" ? "Studio" : "Lightroom" };
        }
        const url = new URL(src).search ? "/api/listing-proof/" + id + "?photo=" + index : src;
        return { url, edit: "" };
      }),
    },
  ].filter((group) => group.items.length);
  const contents = {
    photos: visible,
    staged,
    external,
    hidden: (photos?.ids.length ?? 0) + igIds.length - visible,
    // The two iGUIDE branding options are views of a single tour.
    tours: new Set(
      assets.tours.map((t) =>
        t.label === "Branded tour" || t.label === "Unbranded tour" ? "iguide" : t.url,
      ),
    ).size,
    planPdfs: assets.pdfs.length,
    floors: Math.max(assets.floors.feet.length, assets.floors.metres.length),
    videos: assets.videos.length,
    website: !!assets.website,
  };
  // Count distinct links in the realtor view, excluding separate aerials.
  const clips = assets.videos.filter((v) =>
    ready.some((r) => r.type === "video" && (v.url === r.url || v.url === r.url + "/")),
  );
  // A downloadable original beside the player is not proof that the
  // separately ordered social reel is ready. Keep link-only jobs usable.
  const playable = clips.filter(v => v.streaming);
  const filmEvidence = playable.length ? clips.filter(v =>
    v.streaming || (/\breel\b/i.test(v.label) && !playable.some(other => /\breel\b/i.test(other.label)))
  ) : clips;
  const checks = checklist(order, catalog.data ?? [], {
    photos: visible,
    external,
    tours: contents.tours,
    plans: assets.pdfs.length + assets.floors.feet.length + assets.floors.metres.length,
    videos: filmEvidence.length,
    reelOnly: filmEvidence.length === 1 && /\breel\b/i.test(filmEvidence[0].label),
    aerial: ready.some(
      (r) => r.type === "aerial" && assets.videos.some((v) => v.url === r.url || v.url === r.url + "/"),
    ),
    staged: staged > 0,
    linked: !!(b.iguide_id || b.iguide_portal_id),
    packageType: media.packageType ?? guideJob.data?.package_type,
    requests: open.length + pending.length,
  });
  const guideAddress = guideJob.data?.order_address;
  const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (
    media.received &&
    (!guideAddress ||
      normalized(guideAddress) !== normalized(formatAddress(addressFor(b.properties, b.unit_number))))
  ) {
    checks.push({
      label: "iGUIDE address and unit",
      tab: "tours",
      state: "confirm",
      hint: guideAddress ? "Verify against " + guideAddress : "Check the linked tour matches this listing",
    });
  }
  const recipient = routes?.delivery ?? b.profiles.email;
  const copies = [
    ...new Set(
      [admin.email, ...(b.profiles.delivery_cc_emails ?? []), ...(routes?.copies ?? [])].map((e) =>
        e.toLowerCase(),
      ),
    ),
  ]
    .filter((e) => e !== recipient.toLowerCase())
    .sort();
  const blocker = b.suppress_realtor_notifications
    ? "Realtor notifications are off"
    : !validEmail(recipient) || !copies.every(validEmail)
      ? "Check recipients"
      : !b.properties.street_address
        ? "Verify address"
        : null;
  const partial = checks.some((c) => c.canWait);
  const canSchedule = !blocker && !checks.some((c) => c.state === "missing" && !c.canWait);
  const eligible = canSchedule && b.realtor_media_access === "download";
  const headline = blocker ?? summary(checks, b.realtor_media_access === "download");
  const address = [
    b.unit_number && "Unit " + b.unit_number,
    b.properties.street_address,
    b.properties.city,
    b.properties.postal_code,
  ]
    .filter(Boolean)
    .join(", ");
  // Bind approvals to the entire reviewed booking. Only the exact expected
  // access and invoice writes may advance its lifecycle version during dispatch.
  const invoice = b.quickbooks_invoice_url;
  const fingerprintFor = (
    access: Order["realtor_media_access"],
    version: number,
    invoiceLink: string | null,
    invoiceStatus = b.quickbooks_invoice_status,
    invoiceId = b.quickbooks_invoice_id,
  ) =>
    createHash("sha256")
      .update(
        JSON.stringify([
          {
            ...b,
            realtor_media_access: access,
            lifecycle_version: version,
            quickbooks_invoice_url: invoiceLink,
            quickbooks_invoice_status: invoiceStatus,
            quickbooks_invoice_id: invoiceId,
          },
          ready,
          photos,
          pixel,
          iguide,
          // Keep outstanding approvals stable for untouched listings. Even an
          // in-place replacement changes the contents the operator reviewed.
          ...(edits.length ? [edits] : []),
          checks,
          recipient,
          copies,
          routes,
          admin,
          settings.invoiceTiming,
          settings.fromName,
          settings.replyToEmail,
          website.data,
          guideJob.data,
          prior.data,
        ]),
      )
      .digest("hex");
  const fingerprint = fingerprintFor(b.realtor_media_access, b.lifecycle_version, invoice);
  const current = job.data;
  return {
    b,
    fingerprintFor,
    admin,
    ready,
    assets,
    photos,
    pixel,
    iguide,
    invoice,
    routes,
    settings,
    job: current,
    review: {
      galleries,
      videoTitles: assets.videos.map(video => video.label),
      checks,
      blocker,
      headline,
      eligible,
      canSchedule,
      partial,
      invoiceOnSend: settings.invoiceTiming === "on_delivery" && !invoice,
      photoApproval,
      contents,
      access: b.realtor_media_access,
      address,
      recipientName: b.profiles.full_name,
      billingPending:
        settings.invoiceTiming === "on_delivery" &&
        b.quickbooks_invoice_status === "billing_pending" &&
        !invoice,
      fingerprint,
      recipient,
      copies,
      previous: prior.data?.sent_at ?? null,
      job: current
        ? {
            id: current.id,
            state: current.state,
            due: current.due_at,
            detail: current.detail,
            changed: current.fingerprint !== fingerprint && current.approved_by === actorId,
          }
        : null,
    },
  };
}
export type Review = Awaited<ReturnType<typeof reviewDelivery>>["review"];
