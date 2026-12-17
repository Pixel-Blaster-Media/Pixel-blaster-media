import "server-only";

import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";

import {
  fetchIGuideRESO,
  findMediaByCategory,
  type IGuideRESOMedia,
  type IGuideRESOResponse,
} from "./client";
import {
  iguideEmbedHtml,
  iguideUnbrandedUrl,
  iguideViewerUrl,
  parseIGuideAlias,
  parseIGuidePortalId,
} from "./parse-id";
import { isIGuidePhotoZipUrl, type IGuidePhotoZipKind } from "./photo-downloads";
import {
  getAssetUrls,
  hasPortalCredentials,
  type IGuideMediaUrls,
  type IGuideReadyEvent,
} from "./portal-client";

type BookingUpdate = Database["public"]["Tables"]["bookings"]["Update"];
type IGuideJobInsert = Database["public"]["Tables"]["iguide_jobs"]["Insert"];
type IGuideWebhookEventInsert =
  Database["public"]["Tables"]["iguide_webhook_events"]["Insert"];

type DeliverableInsert =
  Database["public"]["Tables"]["deliverables"]["Insert"];

export interface SyncIGuideResult {
  ok: boolean;
  /** Number of deliverables created or refreshed. */
  upserts: number;
  error?: string;
  /** Useful surface in admin UI when sync ran successfully. */
  address?: string;
  /** Portal ID we discovered during sync (if the booking only knew the alias). */
  portalId?: string;
  /** Webhook events that were deliberately acknowledged without syncing. */
  skipped?: "unmatched" | "not_owned";
}

interface BookingTarget {
  status?: string;
  id: string;
  organization_id?: string | null;
  property_id: string;
  iguide_id: string | null;
  iguide_portal_id: string | null;
}

interface PropertyMatchBooking extends BookingTarget {
  scheduled_at: string | null;
  status: string;
  unit_number: string | null;
  properties: {
    street_address: string;
    city: string | null;
    postal_code: string | null;
  } | null;
}

interface WebhookRecord {
  id: string;
}

interface IGuideOrganizationScope {
  organizationId?: string;
}

interface ReadyEventMatch {
  booking: BookingTarget | null;
  source: string;
  error?: string;
}

/**
 * Sync iGuide-derived deliverables onto a booking.
 *
 * Resolution order:
 *   1. If the booking has an `iguide_portal_id` (set by a prior webhook
 *      delivery), use the authenticated Portal API. That's the richest
 *      source and keeps us on supported endpoints.
 *   2. Otherwise fall back to the public RESO autofill endpoint keyed by
 *      the alias slug. Works without credentials — used for tours that
 *      were pasted in manually before we ever saw a webhook for them.
 *
 * Idempotent — the (source, external_id) unique index dedupes re-syncs.
 */
export async function syncIGuideForBooking(
  booking: BookingTarget,
  scope?: { organizationId?: string },
): Promise<SyncIGuideResult> {
  const organizationId = resolveOrganizationId(booking, scope);
  const alias = booking.iguide_id?.trim() || null;
  const portalId = booking.iguide_portal_id?.trim() || null;

  if (!alias && !portalId) {
    return {
      ok: false,
      upserts: 0,
      error: "Booking has no iGuide alias or portal ID yet.",
    };
  }

  // Prefer the Portal API when we have the portal id + credentials.
  if (portalId && (await hasPortalCredentials({ organizationId }))) {
    const res = await getAssetUrls(portalId, { organizationId });
    if (res.ok && res.data) {
      return persistFromAssetUrls({
        booking,
        organizationId,
        portalId,
        fallbackAlias: alias,
        data: res.data,
      });
    }
    // Portal API failed — log and fall through to RESO if we have an alias.
    console.warn(
      `[iguide.sync] Portal API asset-urls failed for ${portalId}: ${res.error}. Falling back to RESO.`,
    );
    if (!alias) {
      return {
        ok: false,
        upserts: 0,
        error:
          "iGUIDE accepted the Portal ID, but the API could not read this tour's asset links. Paste the public youriguide.com tour URL too, then sync again.",
      };
    }
  }

  // Fallback: public RESO autofill keyed by alias.
  if (!alias) {
    return {
      ok: false,
      upserts: 0,
      error:
        "This booking only has an iGUIDE Portal ID. Paste the public youriguide.com tour URL so the app has a fallback link to sync.",
    };
  }
  const fetched = await fetchIGuideRESO(alias);
  if (!fetched.ok || !fetched.data) {
    return {
      ok: false,
      upserts: 0,
      error: fetched.error ?? `iGuide fetch failed (${fetched.status}).`,
    };
  }

  return persistFromRESO({ booking, alias, data: fetched.data });
}

/**
 * Apply a full ready-event payload (from webhook delivery or Portal API
 * on-demand fetch) to a booking. Also backfills the booking's
 * `iguide_portal_id` if it wasn't set yet — this is how we promote a
 * pasted-alias booking into a Portal-API-first booking.
 */
export async function syncIGuideFromReadyEvent(
  booking: BookingTarget,
  event: IGuideReadyEvent,
  matchSource = "manual",
  scope?: { organizationId?: string },
): Promise<SyncIGuideResult> {
  const supabase = getServiceSupabase();
  const organizationId = resolveOrganizationId(booking, scope);

  const portalId = parseIGuidePortalId(event.iguideId);
  if (!portalId) {
    return {
      ok: false,
      upserts: 0,
      error: "iGUIDE sent an invalid Portal ID.",
    };
  }
  const alias = readyEventAlias(event, booking.iguide_id);
  if (!alias) {
    return {
      ok: false,
      upserts: 0,
      error:
        "iGUIDE did not provide a usable public tour alias yet. Wait until publishing finishes, then sync again.",
      portalId,
    };
  }

  // Recheck the association after ownership verification and event storage.
  // A cancelled shoot or a changed link must never be restored by a late callback.
  const updates: BookingUpdate = {};
  if (portalId && booking.iguide_portal_id !== portalId) {
    updates.iguide_portal_id = portalId;
  }
  if (alias && booking.iguide_id !== alias) {
    updates.iguide_id = alias;
  }
  const table = supabase.from("bookings");
  const check = (
    Object.keys(updates).length ? table.update(updates).select("id") : table.select("id")
  )
    .eq("id", booking.id)
    .eq("organization_id", organizationId)
    .eq("property_id", booking.property_id)
    .neq("status", "cancelled");
  if (booking.iguide_portal_id) check.eq("iguide_portal_id", booking.iguide_portal_id);
  else check.is("iguide_portal_id", null);
  if (booking.iguide_id) check.eq("iguide_id", booking.iguide_id);
  else check.is("iguide_id", null);
  const { data: valid, error: checkError } = await check.maybeSingle();
  if (checkError || !valid) {
    return {
      ok: false,
      upserts: 0,
      error: "The booking or its iGUIDE link changed during release. Check the current booking.",
      portalId,
    };
  }

  const rows = buildDeliverableRowsFromMedia({
    bookingId: booking.id,
    propertyId: booking.property_id,
    alias,
    portalId,
    media: pickPreferredLanguage(event.urls?.mediaUrls),
    photoUrls: [],
    event,
  });
  const { upserts, error } = await upsertDeliverables(rows);
  if (error) return { ok: false, upserts, error, portalId };

  await upsertIGuideJobFromReadyEvent(booking, event, matchSource, {
    organizationId,
  });

  // A provider refresh can add ZIPs or individual gallery images. The
  // verified ready event remains useful even if either read is unavailable.
  const assets = await hasPortalCredentials({ organizationId })
    ? await getAssetUrls(portalId, { organizationId })
    : null;
  const enriched = await persistFromAssetUrls({
    booking: {
      ...booking,
      organization_id: organizationId,
      iguide_id: alias,
      iguide_portal_id: portalId,
    },
    organizationId,
    portalId,
    fallbackAlias: alias,
    data: assets?.ok && assets.data ? assets.data : { languages: event.urls?.mediaUrls },
    event,
  });
  if (!enriched.ok) {
    console.warn(
      `[iguide.sync] Ready-event asset enrichment failed for ${portalId}: ${enriched.error}`,
    );
  }

  return {
    ok: true,
    upserts: Math.max(upserts, enriched.upserts),
    address: event.property?.fullAddress,
    portalId,
  };
}

// ---------------------------------------------------------------------------
// Internal: Portal-API path (asset-urls)
// ---------------------------------------------------------------------------

async function persistFromAssetUrls({
  booking,
  organizationId,
  portalId,
  fallbackAlias,
  data,
  event,
}: {
  event?: IGuideReadyEvent;
  booking: BookingTarget;
  organizationId: string;
  portalId: string;
  fallbackAlias: string | null;
  data: { languages?: Record<string, IGuideMediaUrls | undefined> };
}): Promise<SyncIGuideResult> {
  const media = pickPreferredLanguage(data.languages);
  const alias = deriveAliasFromMedia(media) ?? fallbackAlias;
  if (event && alias !== fallbackAlias) {
    return {ok: false, upserts: 0, portalId, error: "The asset URLs belong to another tour."};
  }
  if (!alias) {
    return {
      ok: false,
      upserts: 0,
      portalId,
      error:
        "iGUIDE returned the asset list, but it did not include a public tour alias yet. Wait until the ready event arrives or paste the public tour URL.",
    };
  }
  if (alias !== fallbackAlias && booking.iguide_id !== alias) {
    const { error } = await getServiceSupabase()
      .from("bookings")
      .update({ iguide_id: alias })
      .eq("id", booking.id)
      .eq("property_id", booking.property_id)
      .eq("iguide_portal_id", portalId)
      .neq("status", "cancelled")
      .eq("organization_id", organizationId);
    if (error) {
      console.warn(
        `[iguide.sync] Failed to backfill alias on booking ${booking.id}: ${error.message}`,
      );
    }
  }
  const rows = buildDeliverableRowsFromMedia({
    bookingId: booking.id,
    propertyId: booking.property_id,
    alias,
    portalId,
    media,
    event,
    photoUrls: await fetchRESOPhotoUrls(alias),
  });
  const { data: stillLinked, error: linkError } = await getServiceSupabase()
    .from("bookings")
    .select("id")
    .eq("id", booking.id)
    .eq("organization_id", organizationId)
    .eq("property_id", booking.property_id)
    .eq("iguide_portal_id", portalId)
    .eq("iguide_id", alias)
    .neq("status", "cancelled")
    .maybeSingle();
  if (linkError || !stillLinked)
    return {
      ok: false,
      upserts: 0,
      error: "The iGUIDE booking changed while loading media.",
      portalId,
    };
  const { upserts, error } = await upsertDeliverables(rows);
  if (error) return { ok: false, upserts, error, portalId };
  return { ok: true, upserts, portalId };
}

function pickPreferredLanguage(
  languages: Record<string, IGuideMediaUrls | undefined> | undefined,
): IGuideMediaUrls {
  if (!languages) return {};
  // English when available; otherwise any first entry we find.
  const media =
    languages.en ??
    Object.values(languages).find((v): v is IGuideMediaUrls => !!v) ??
    {};
  return sanitizeMediaUrls(media);
}

function deriveAliasFromMedia(media: IGuideMediaUrls): string | null {
  const candidates = [
    media.pdfImperial,
    media.pdfMetric,
    media.galleryFrontImage,
    media.embedImage,
    media.galleryZip,
    media.galleryLowResZip,
    media.galleryLowRes,
    media.galleryMlsZip,
    media.offlineZip,
    media.sphereZip,
    media.svgZip,
    media.dxfZip,
    ...(media.jpgImperial ?? []).map((item) => item.url),
    ...(media.jpgMetric ?? []).map((item) => item.url),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const alias = parseIGuideAlias(candidate);
    if (alias) return alias;
  }
  return null;
}

// Use one representation for the ready webhook and the authenticated refresh.
// A cover is a preview, never evidence of a complete photo set.
function buildDeliverableRowsFromMedia({
  bookingId,
  propertyId,
  alias,
  portalId,
  media,
  photoUrls,
  event,
}: {
  bookingId: string;
  propertyId: string;
  alias: string;
  portalId: string;
  media: IGuideMediaUrls;
  photoUrls: string[];
  event?: IGuideReadyEvent;
}): DeliverableInsert[] {
  const fromTour = (url?: string) => {
    const safe = safeIGuideUrl(url);
    return safe && parseIGuideAlias(safe) === alias ? safe : null;
  };
  const branded = fromTour(event?.urls?.publicUrl) ?? iguideViewerUrl(alias);
  const unbranded = fromTour(event?.urls?.unbrandedUrl) ?? iguideUnbrandedUrl(alias);
  const previews = uniqueStrings([fromTour(media.galleryFrontImage), fromTour(media.embedImage)]);
  const downloads = photoDownloadUrlsFromMedia(media, event?.authtoken);
  const mls = fromTour(downloads.mls ?? undefined);
  const highRes = fromTour(downloads.highRes ?? undefined);
  const kind =
    typeof event?.billingInfo?.iguideType === "string"
      ? event.billingInfo.iguideType.toLowerCase()
      : null;
  const metadata = { portal_id: portalId, alias, iguide_type: kind, asset_manifest: "1" };
  const common = {
    booking_id: bookingId,
    property_id: propertyId,
    source: "iguide" as const,
    ready_at: new Date().toISOString(),
    thumbnail_url: previews[0] ?? photoUrls[0] ?? null,
  };
  const rows: DeliverableInsert[] = [];
  if (kind !== "photos")
    rows.push({
      ...common,
      type: "virtual_tour",
      external_id: bookingId + ":iguide-tour",
      url: branded,
      embed_html: iguideEmbedHtml(alias),
      metadata: {
        ...metadata,
        branded_url: branded,
        unbranded_url: unbranded,
        ...(event
          ? {
              embed_url: fromTour(event.urls?.embeddedUrl),
              addons: event.billingInfo?.addons ?? [],
              billable_area_sqft: event.billingInfo?.billableAreaSqFeet ?? null,
              billable_area_sqm: event.billingInfo?.billableAreaSqMeters ?? null,
              address: event.property?.fullAddress ?? null,
            }
          : {}),
      },
    });

  const floorImages = (items: IGuideMediaUrls["jpgImperial"]) =>
    (items ?? [])
      .filter((item) => fromTour(item.url))
      .map((item) => {
        // Private JPGs use the signed-in download proxy, which obtains a fresh token.
        const url = new URL(item.url);
        return { id: item.id, floorName: item.floorName, url: url.origin + url.pathname };
      });
  const imperial = floorImages(media.jpgImperial);
  const metric = floorImages(media.jpgMetric);
  const feet = fromTour(media.pdfImperial);
  const metres = fromTour(media.pdfMetric);
  const plan = feet ?? metres ?? imperial[0]?.url ?? metric[0]?.url;
  if (kind !== "photos" && kind !== "radix" && plan)
    rows.push({
      ...common,
      type: "floor_plan",
      external_id: bookingId + ":iguide-floorplan",
      url: plan,
      thumbnail_url: null,
      metadata: {
        ...metadata,
        pdf_imperial: feet,
        pdf_metric: metres,
        jpg_imperial: imperial,
        jpg_metric: metric,
      },
    });

  const images = photoUrls.length ? photoUrls : previews;
  const photoLink = images[0] ?? mls ?? highRes;
  if (photoLink && (photoUrls.length || fromTour(media.galleryFrontImage) || mls || highRes))
    rows.push({
      ...common,
      type: "photo_gallery",
      external_id: bookingId + ":iguide-photos",
      url: photoLink,
      thumbnail_url: images[0] ?? null,
      metadata: {
        ...metadata,
        delivery_label: "iGUIDE photo gallery",
        image_urls: images,
        photo_source: photoUrls.length ? "gallery" : "preview",
        mls_photo_zip_url: mls,
        high_res_photo_zip_url: highRes,
      },
    });
  return rows;
}

// ---------------------------------------------------------------------------
// Internal: fallback RESO-autofill path (used when we only know the alias
// and have no Portal credentials). This is a subset of the old behaviour.
// ---------------------------------------------------------------------------

async function persistFromRESO({
  booking,
  alias,
  data,
}: {
  booking: BookingTarget;
  alias: string;
  data: IGuideRESOResponse;
}): Promise<SyncIGuideResult> {
  const rows = buildDeliverableRowsFromRESO(booking, alias, data);
  if (booking.iguide_portal_id) {
    for (const row of rows) {
      row.metadata = { ...fields(row.metadata), portal_id: booking.iguide_portal_id };
    }
  }
  const { upserts, error } = await upsertDeliverables(rows);
  if (error) return { ok: false, upserts, error };
  return {
    ok: true,
    upserts,
    address: formatAddressFromRESO(data),
  };
}

function buildDeliverableRowsFromRESO(
  booking: BookingTarget,
  alias: string,
  reso: IGuideRESOResponse,
): DeliverableInsert[] {
  const now = new Date().toISOString();
  const photoUrls = photoUrlsFromRESO(reso, alias);
  const thumbnailUrl = photoUrls[0] ?? null;
  const suppliedPlan = safeIGuideUrl(findMediaByCategory(reso.Media, "floor plan")?.MediaURL);
  const floorPlanUrl =
    suppliedPlan && parseIGuideAlias(suppliedPlan) === alias ? suppliedPlan : null;

  const rows: DeliverableInsert[] = [
    {
      booking_id: booking.id,
      property_id: booking.property_id,
      type: "virtual_tour",
      source: "iguide",
      external_id: `${booking.id}:iguide-tour`,
      url: iguideViewerUrl(alias),
      embed_html: iguideEmbedHtml(alias),
      thumbnail_url: thumbnailUrl,
      metadata: {
        alias,
        source_api: "reso_autofill",
        asset_manifest: "1",
        branded_url: iguideViewerUrl(alias),
        unbranded_url: iguideUnbrandedUrl(alias),
        living_area: reso.LivingArea ?? null,
      },
      ready_at: now,
    },
  ];
  if (floorPlanUrl)
    rows.push({
      booking_id: booking.id,
      property_id: booking.property_id,
      type: "floor_plan",
      source: "iguide",
      external_id: `${booking.id}:iguide-floorplan`,
      url: floorPlanUrl,
      thumbnail_url: null,
      metadata: {
        alias,
        source_api: "reso_autofill",
        asset_manifest: "1",
        floor_url: floorPlanUrl,
      },
      ready_at: now,
    });

  if (photoUrls.length > 0) {
    rows.push({
      booking_id: booking.id,
      property_id: booking.property_id,
      type: "photo_gallery",
      source: "iguide",
      external_id: `${booking.id}:iguide-photos`,
      url: photoUrls[0],
      thumbnail_url: thumbnailUrl,
      metadata: {
        alias,
        source_api: "reso_autofill",
        asset_manifest: "1",
        photo_source: "gallery",
        delivery_label: "iGUIDE photo gallery",
        image_urls: photoUrls,
      },
      ready_at: now,
    });
  }

  return rows;
}

function photoUrlsFromRESO(reso: IGuideRESOResponse, alias: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const media of Array.isArray(reso.Media) ? reso.Media : []) {
    if (!media || !isPhotoMedia(media) || !media.MediaURL) continue;
    const url = safeIGuideUrl(media.MediaURL);
    if (
      !url ||
      seen.has(url) ||
      (new URL(url).hostname === "youriguide.com" && parseIGuideAlias(url) !== alias)
    )
      continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function photoDownloadUrlsFromMedia(
  media: IGuideMediaUrls,
  accessToken?: string | null,
): {
  mls: string | null;
  highRes: string | null;
} {
  return {
    mls: usableIGuidePhotoZipUrl(media.galleryLowResZip, accessToken, "mls") ??
      usableIGuidePhotoZipUrl(media.galleryLowRes, accessToken, "mls") ??
      usableIGuidePhotoZipUrl(media.galleryMlsZip, accessToken, "mls"),
    highRes: usableIGuidePhotoZipUrl(media.galleryZip, accessToken, "high_res"),
  };
}

function usableIGuidePhotoZipUrl(
  url: string | null | undefined,
  accessToken?: string | null,
  kind?: IGuidePhotoZipKind,
): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!isIGuidePhotoZipUrl(url, kind)) return null;
    if (
      accessToken &&
      accessToken !== "[redacted]" &&
      !parsed.searchParams.has("accessToken")
    ) {
      parsed.searchParams.set("accessToken", accessToken);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchRESOPhotoUrls(alias: string): Promise<string[]> {
  const fetched = await fetchIGuideRESO(alias);
  if (!fetched.ok || !fetched.data) return [];
  return photoUrlsFromRESO(fetched.data, alias);
}

function readyEventAlias(
  event: IGuideReadyEvent,
  fallbackAlias: string | null | undefined,
): string | null {
  const candidates = [
    event.iguideAlias,
    event.urls?.publicUrl,
    event.urls?.unbrandedUrl,
    event.urls?.embeddedUrl,
    fallbackAlias,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const alias = parseIGuideAlias(candidate);
    if (alias) return alias;
  }
  return null;
}

function sanitizeMediaUrls(media: IGuideMediaUrls): IGuideMediaUrls {
  const sanitizeFloors = (
    floors: Array<{ id: number; floorName: string; url: string }> | undefined,
  ) =>
    (Array.isArray(floors) ? floors : [])
      .map((floor, index) => {
        const url = safeIGuideUrl(floor?.url);
        if (!url || !/\/doc\/floor_[^/]+\.jpe?g$/i.test(new URL(url).pathname)) return null;
        return {
          id: Number.isInteger(floor.id) ? floor.id : index,
          floorName: typeof floor.floorName === "string" ? floor.floorName.trim().slice(0, 100) : "",
          url,
        };
      })
      .filter(
        (floor): floor is { id: number; floorName: string; url: string } =>
          floor !== null,
      );

  return {
    galleryFrontImage: safeIGuideUrl(media.galleryFrontImage) ?? undefined,
    pdfMetric: safeIGuideUrl(media.pdfMetric) ?? undefined,
    pdfImperial: safeIGuideUrl(media.pdfImperial) ?? undefined,
    galleryZip: safeIGuideUrl(media.galleryZip) ?? undefined,
    galleryMlsZip: safeIGuideUrl(media.galleryMlsZip) ?? undefined,
    galleryLowRes: safeIGuideUrl(media.galleryLowRes) ?? undefined,
    galleryLowResZip: safeIGuideUrl(media.galleryLowResZip) ?? undefined,
    sphereZip: safeIGuideUrl(media.sphereZip) ?? undefined,
    offlineZip: safeIGuideUrl(media.offlineZip) ?? undefined,
    svgZip: safeIGuideUrl(media.svgZip) ?? undefined,
    dxfZip: safeIGuideUrl(media.dxfZip) ?? undefined,
    embedImage: safeIGuideUrl(media.embedImage) ?? undefined,
    jpgMetric: sanitizeFloors(media.jpgMetric),
    jpgImperial: sanitizeFloors(media.jpgImperial),
  };
}

function safeIGuideUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return null;
    if (hostname !== "youriguide.com" && !hostname.endsWith(".youriguide.com")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function isPhotoMedia(media: IGuideRESOMedia): boolean {
  const haystack = [media.MediaCategory, media.MediaType, media.ResourceName]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();
  if (/floor[ _-]?plan|video|tour|panorama|logo|document/.test(haystack)) return false;
  if (media.MediaURL && /\/doc\/(floor_|floorplan|embed_preview)|\.(zip|pdf|mp4)(\?|$)/i.test(media.MediaURL)) return false;
  if (haystack.includes("photo") || haystack.includes("image")) return true;
  return Boolean(media.MediaURL && /\.(jpg|jpeg|png|webp)$/i.test(media.MediaURL));
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    unique.push(value);
  }
  return unique;
}

function formatAddressFromRESO(reso: IGuideRESOResponse): string {
  const street = [reso.StreetNumber, reso.StreetName]
    .filter(Boolean)
    .join(" ");
  const cityProv = [reso.City, reso.StateOrProvince]
    .filter(Boolean)
    .join(", ");
  return [street, cityProv, reso.PostalCode].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// Shared DB helpers
// ---------------------------------------------------------------------------

function fields(value: Json | undefined): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// Release and asset-urls responses are complementary. Keep missing formats
// from this exact tour only. A replacement gallery supersedes the previous list.
function mergeReleaseRow(row: DeliverableInsert, previous: Json) {
  const old = fields(previous);
  const update = fields(row.metadata);
  const result = { ...old };
  for (const [key, value] of Object.entries(update)) {
    if (value == null || (Array.isArray(value) && !value.length)) continue;
    result[key] = value;
  }
  if (
    row.type === "photo_gallery" &&
    old.photo_source === "gallery" &&
    update.photo_source !== "gallery"
  ) {
    result.image_urls = old.image_urls;
    result.photo_source = old.photo_source;
    if (Array.isArray(old.image_urls) && typeof old.image_urls[0] === "string") {
      row.thumbnail_url = row.url = old.image_urls[0];
    }
  }
  if (row.type === "floor_plan") {
    const pdf = result.pdf_imperial ?? result.pdf_metric;
    if (typeof pdf === "string") row.url = pdf;
  }
  row.metadata = result;
}

async function upsertDeliverables(
  rows: DeliverableInsert[],
): Promise<{ upserts: number; error?: string }> {
  if (rows.length === 0) return { upserts: 0 };
  const supabase = getServiceSupabase();
  const bookingId = rows[0].booking_id;
  if (!bookingId || rows.some((row) => row.booking_id !== bookingId)) {
    return { upserts: 0, error: "iGUIDE sync produced inconsistent booking data." };
  }

  const { data: existing, error: existingError } = await supabase
    .from("deliverables")
    .select("id, external_id, metadata, property_id, type")
    .eq("booking_id", bookingId)
    .eq("source", "iguide")
    .returns<
      Array<{
        id: string;
        external_id: string | null;
        metadata: Json;
        property_id: string;
        type: string;
      }>
    >();
  if (existingError) return { upserts: 0, error: "Could not check existing iGUIDE media." };
  const manifest = fields(rows[0].metadata);
  const propertyId = rows[0].property_id;
  const sameTour = (existing ?? []).filter((row) => {
    const old = fields(row.metadata);
    return (
      row.property_id === propertyId &&
      old.alias === manifest.alias &&
      (old.portal_id ?? null) === (manifest.portal_id ?? null) &&
      row.external_id?.startsWith(bookingId + ":iguide-") &&
      isManagedIGuideExternalId(row.external_id)
    );
  });
  const kind =
    manifest.iguide_type ?? sameTour.map((row) => fields(row.metadata).iguide_type).find(Boolean);
  const allowed = (type: string) =>
    (kind !== "photos" || type === "photo_gallery") && (kind !== "radix" || type !== "floor_plan");
  rows = rows.filter((row) => allowed(row.type));
  for (const row of rows) {
    const old = sameTour.find(
      (item) => item.external_id === row.external_id && item.type === row.type,
    );
    if (old) mergeReleaseRow(row, old.metadata);
  }
  if (!rows.length) return { upserts: 0 };

  // PostgREST executes a multi-row upsert in one transaction. This prevents a
  // failed floor-plan or gallery row from leaving only part of the delivery
  // refreshed.
  const { error: upsertError } = await supabase
    .from("deliverables")
    .upsert(rows, { onConflict: "organization_id,source,external_id" });
  if (upsertError) {
    console.error("[iguide.sync] deliverable upsert failed", upsertError);
    return {
      upserts: 0,
      error: `iGUIDE media could not be saved: ${upsertError.message}`,
    };
  }
  const upserts = rows.length;

  // Earlier versions keyed rows by alias or Portal ID. A relink or promotion
  // from alias -> Portal ID could therefore leave two tours and two floor plans
  // on one booking. Keep the manual photo-override row, but remove stale rows
  // managed by this sync only after every current row saved successfully.
  const activeExternalIds = new Set(rows.map((row) => row.external_id));
  for (const row of sameTour) {
    if (allowed(row.type)) activeExternalIds.add(row.external_id);
  }
  const staleIds = (existing ?? [])
    .filter(
      (row) =>
        row.external_id &&
        isManagedIGuideExternalId(row.external_id) &&
        !activeExternalIds.has(row.external_id),
    )
    .map((row) => row.id);
  if (staleIds.length > 0) {
    const { error: cleanupError } = await supabase
      .from("deliverables")
      .delete()
      .eq("booking_id", bookingId)
      .eq("source", "iguide")
      .in("id", staleIds);
    if (cleanupError) {
      return {
        upserts,
        error: `iGUIDE media saved, but stale-link cleanup failed: ${cleanupError.message}`,
      };
    }
  }

  return { upserts };
}

function isManagedIGuideExternalId(externalId: string): boolean {
  return (
    externalId.endsWith("/tour") ||
    externalId.endsWith("/floorplan") ||
    externalId.endsWith("/photos") ||
    externalId.endsWith(":iguide-tour") ||
    externalId.endsWith(":iguide-floorplan") ||
    externalId.endsWith(":iguide-photos")
  );
}

/**
 * Look up a booking by either its portal id (preferred) or alias and
 * sync deliverables. Used by the webhook handler.
 */
export async function syncIGuideFromWebhook(
  event: IGuideReadyEvent,
  scope?: IGuideOrganizationScope,
): Promise<SyncIGuideResult & { bookingId?: string }> {
  const organizationId = scope?.organizationId ?? DEFAULT_ORGANIZATION_ID;

  const portalId = parseIGuidePortalId(event.iguideId ?? "");
  if (!portalId) {
    return {
      ok: true,
      upserts: 0,
      skipped: "not_owned",
    };
  }

  const matched = await findBookingForReadyEvent(event, { organizationId });
  if (matched.error) {
    return { ok: false, upserts: 0, error: matched.error };
  }
  const booking = matched.booking;

  if (
    !booking ||
    booking.status === "cancelled" ||
    (booking.iguide_portal_id && booking.iguide_portal_id !== portalId)
  ) {
    // This endpoint has historically received a global stream of unrelated
    // iGUIDEs. Keeping every unmatched payload grew the inbox by hundreds of
    // rows per day. A real booking still matches by a pre-recorded job, saved
    // Portal ID/alias, or one exact address; everything else is acknowledged
    // without retaining another company's property data.
    return {
      ok: true,
      upserts: 0,
      skipped: "unmatched",
    };
  }

  if (matched.source === "exact_address") {
    const ownership = await verifyWebhookTourOwnership(portalId, organizationId);
    if (ownership.error) {
      return { ok: false, upserts: 0, error: ownership.error };
    }
    if (!ownership.owned) {
      return { ok: true, upserts: 0, skipped: "not_owned" };
    }
  }

  const webhookRecord = await saveWebhookEvent(event, { organizationId });
  const result = await syncIGuideFromReadyEvent(booking, event, matched.source, {
    organizationId,
  });
  if (webhookRecord) {
    await updateWebhookEvent(
      webhookRecord.id,
      {
        match_status: result.ok ? "processed" : "failed",
        matched_booking_id: booking.id,
        match_source: matched.source,
        processed_at: result.ok ? new Date().toISOString() : null,
        last_error: result.ok ? null : result.error ?? "Sync failed.",
      },
      { organizationId },
    );
  }
  return { ...result, bookingId: booking.id };
}

async function verifyWebhookTourOwnership(
  portalId: string,
  organizationId: string,
): Promise<{ owned: boolean; error?: string }> {
  if (!(await hasPortalCredentials({ organizationId }))) {
    return { owned: false };
  }

  const result = await getAssetUrls(portalId, { organizationId });
  if (result.ok) return { owned: true };
  if (result.status === 404) return { owned: false };
  return {
    owned: false,
    error:
      result.status === 401
        ? "iGUIDE could not verify tour ownership. Check that the saved token includes iguide.read."
        : `iGUIDE ownership check failed (${result.status || "network"}).`,
  };
}

async function saveWebhookEvent(
  event: IGuideReadyEvent,
  scope: Required<IGuideOrganizationScope>,
): Promise<WebhookRecord | null> {
  const supabase = getServiceSupabase();
  const eventType = event.type ?? "ready";
  const portalId = event.iguideId;
  const workOrderId = event.workOrderId ?? null;
  const { organizationId } = scope;

  const existingQuery = supabase
    .from("iguide_webhook_events")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("event_type", eventType)
    .eq("iguide_id", portalId);

  const { data: existing } = workOrderId
    ? await existingQuery.eq("work_order_id", workOrderId).maybeSingle<WebhookRecord>()
    : await existingQuery.is("work_order_id", null).maybeSingle<WebhookRecord>();

  const payload: IGuideWebhookEventInsert = {
    organization_id: organizationId,
    event_type: eventType,
    iguide_id: portalId,
    work_order_id: workOrderId,
    alias: event.iguideAlias ?? null,
    payload_json: redactReadyEvent(event),
    match_status: "received",
  };

  if (existing) {
    const { error } = await supabase
      .from("iguide_webhook_events")
      .update(payload)
      .eq("id", existing.id)
      .eq("organization_id", organizationId);
    if (error) {
      console.warn("[iguide.webhook] failed to update event inbox", error);
      return null;
    }
    return existing;
  }

  const { data, error } = await supabase
    .from("iguide_webhook_events")
    .insert(payload)
    .select("id")
    .single<WebhookRecord>();
  if (error) {
    console.warn("[iguide.webhook] failed to save event inbox", error);
    return null;
  }
  return data;
}

async function updateWebhookEvent(
  id: string,
  updates: Database["public"]["Tables"]["iguide_webhook_events"]["Update"],
  scope?: IGuideOrganizationScope,
) {
  let query = getServiceSupabase()
    .from("iguide_webhook_events")
    .update(updates)
    .eq("id", id);
  if (scope?.organizationId) {
    query = query.eq("organization_id", scope.organizationId);
  }
  const { error } = await query;
  if (error) console.warn("[iguide.webhook] failed to update event status", error);
}

async function findBookingForReadyEvent(
  event: IGuideReadyEvent,
  scope: Required<IGuideOrganizationScope>,
): Promise<ReadyEventMatch> {
  const supabase = getServiceSupabase();
  const portalId = parseIGuidePortalId(event.iguideId ?? "");
  const alias = readyEventAlias(event, null);
  const { organizationId } = scope;

  if (portalId) {
    const { data: job, error: jobError } = await supabase
      .from("iguide_jobs")
      .select(
        "booking_id, property_id, work_order_id, match_source, bookings(id, status, organization_id, property_id, iguide_id, iguide_portal_id)",
      )
      .eq("organization_id", organizationId)
      .eq("iguide_id", portalId)
      .maybeSingle<{
        booking_id: string;
        property_id: string;
        work_order_id: string | null;
        match_source: string;
        bookings: BookingTarget | null;
      }>();
    if (jobError) {
      return {
        booking: null,
        source: "lookup_failed",
        error: `Could not look up the iGUIDE job: ${jobError.message}`,
      };
    }
    if (job) {
      const b = job.bookings;
      if (
        !b ||
        b.status === "cancelled" ||
        b.organization_id !== organizationId ||
        b.id !== job.booking_id ||
        b.property_id !== job.property_id ||
        b.iguide_portal_id !== portalId ||
        (job.match_source === "booking_created" &&
          job.work_order_id &&
          job.work_order_id !== event.workOrderId)
      )
        return { booking: null, source: "stale_job" };
      return { booking: b, source: "job_iguide_id" };
    }

    const { data, error } = await supabase
      .from("bookings")
      .select("id, status, organization_id, property_id, iguide_id, iguide_portal_id")
      .eq("organization_id", organizationId)
      .eq("iguide_portal_id", portalId)
      .maybeSingle<BookingTarget>();
    if (error) {
      return {
        booking: null,
        source: "lookup_failed",
        error: `Could not look up the booking by iGUIDE Portal ID: ${error.message}`,
      };
    }
    if (data) return { booking: data, source: "booking_portal_id" };
  }

  if (alias) {
    const { data, error } = await supabase
      .from("bookings")
      .select("id, status, organization_id, property_id, iguide_id, iguide_portal_id")
      .eq("organization_id", organizationId)
      .eq("iguide_id", alias)
      .maybeSingle<BookingTarget>();
    if (error) {
      return {
        booking: null,
        source: "lookup_failed",
        error: `Could not look up the booking by iGUIDE alias: ${error.message}`,
      };
    }
    if (data) return { booking: data, source: "booking_alias" };
  }

  const addressMatch = await findSingleBookingByAddress(event.property, {
    organizationId,
  });
  if (addressMatch.error) {
    return { booking: null, source: "lookup_failed", error: addressMatch.error };
  }
  if (addressMatch.booking) {
    return { booking: addressMatch.booking, source: "exact_address" };
  }

  return { booking: null, source: "unmatched" };
}

async function findSingleBookingByAddress(
  property: IGuideReadyEvent["property"],
  scope: Required<IGuideOrganizationScope>,
): Promise<{ booking: BookingTarget | null; error?: string }> {
  const target = normalizeAddress(
    [
      property?.streetNumber,
      property?.streetName,
      property?.unit,
      property?.city,
      property?.postalCode,
    ]
      .filter(Boolean)
      .join(" "),
  );
  const postal = normalizePostalCode(property?.postalCode);
  if (!target || !postal || !property?.streetNumber || !property.streetName || !property.city)
    return { booking: null };

  const { data, error } = await getServiceSupabase()
    .from("bookings")
    .select(
      "id, organization_id, property_id, iguide_id, iguide_portal_id, scheduled_at, status, unit_number, properties(street_address, city, postal_code)",
    )
    .eq("organization_id", scope.organizationId)
    .in("status", ["requested", "confirmed", "shot", "editing", "delivered"])
    .returns<PropertyMatchBooking[]>();

  if (error || !data) {
    return {
      booking: null,
      error: error
        ? `Could not match the iGUIDE property address: ${error.message}`
        : "Could not match the iGUIDE property address.",
    };
  }

  const matches = data.filter((booking) => {
    const dbPostal = normalizePostalCode(booking.properties?.postal_code);
    if (dbPostal !== postal) return false;
    const dbAddress = normalizeAddress(
      [
        booking.properties?.street_address,
        booking.unit_number,
        booking.properties?.city,
        booking.properties?.postal_code,
      ]
        .filter(Boolean)
        .join(" "),
    );
    return dbAddress === target;
  });

  if (matches.length !== 1) return { booking: null };
  const match = matches[0];
  if (match.iguide_portal_id || match.iguide_id) return { booking: null };
  return {
    booking: {
      id: match.id,
      organization_id: match.organization_id,
      property_id: match.property_id,
      iguide_id: match.iguide_id,
      iguide_portal_id: match.iguide_portal_id,
    },
  };
}

async function upsertIGuideJobFromReadyEvent(
  booking: BookingTarget,
  event: IGuideReadyEvent,
  matchSource: string,
  scope?: IGuideOrganizationScope,
) {
  const supabase = getServiceSupabase();
  const organizationId = resolveOrganizationId(booking, scope);
  const row: IGuideJobInsert = {
    organization_id: organizationId,
    booking_id: booking.id,
    property_id: booking.property_id,
    iguide_id: parseIGuidePortalId(event.iguideId) ?? event.iguideId.trim(),
    alias: readyEventAlias(event, booking.iguide_id),
    work_order_id: event.workOrderId ?? null,
    default_view_id: event.defaultViewId ?? null,
    status: "ready",
    match_source: matchSource,
    raw_ready_event: redactReadyEvent(event),
  };
  const { error } = await supabase
    .from("iguide_jobs")
    .upsert(row, { onConflict: "organization_id,iguide_id" });
  if (error) console.warn("[iguide.sync] failed to upsert job", error);
}

export async function recordIGuideCreateJob(input: {
  claimId: string;
  organizationId?: string;
  bookingId: string;
  propertyId: string;
  iguideId: string;
  alias?: string | null;
  workOrderId?: string | null;
  defaultViewId?: string | null;
  rawCreateResponse: unknown;
}): Promise<{ ok: boolean; error?: string }> {
  const organizationId = input.organizationId ?? DEFAULT_ORGANIZATION_ID;
  const row: IGuideJobInsert = {
    organization_id: organizationId,
    booking_id: input.bookingId,
    property_id: input.propertyId,
    iguide_id: input.iguideId,
    alias: input.alias ?? null,
    work_order_id: input.workOrderId ?? null,
    default_view_id: input.defaultViewId ?? null,
    status: "created",
    match_source: "booking_created",
    raw_create_response: asJsonObject(input.rawCreateResponse),
  };
  const { data, error } = await getServiceSupabase()
    .from("iguide_jobs")
    .update(row)
    .eq("id", input.claimId)
    .eq("booking_id", input.bookingId)
    .eq("property_id", input.propertyId)
    .eq("organization_id", organizationId)
    .eq("iguide_id", "pending:" + input.claimId)
    .eq("status", "creating")
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, error: "iGUIDE creation claim changed." };
  return { ok: true };
}

function resolveOrganizationId(
  booking?: Pick<BookingTarget, "organization_id"> | null,
  scope?: IGuideOrganizationScope,
): string {
  return (
    scope?.organizationId ??
    booking?.organization_id ??
    DEFAULT_ORGANIZATION_ID
  );
}

function redactReadyEvent(event: IGuideReadyEvent): Json {
  const copy = { ...event } as Record<string, unknown>;
  if ("authtoken" in copy) copy.authtoken = "[redacted]";
  return copy as Json;
}

function asJsonObject(value: unknown): Json {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Json;
  }
  return {};
}

function normalizePostalCode(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, "").toUpperCase();
}

function normalizeAddress(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\b(street|st)\b/g, "st")
    .replace(/\b(avenue|ave)\b/g, "ave")
    .replace(/\b(road|rd)\b/g, "rd")
    .replace(/\b(drive|dr)\b/g, "dr")
    .replace(/\b(court|ct)\b/g, "ct")
    .replace(/\b(lane|ln)\b/g, "ln")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}
