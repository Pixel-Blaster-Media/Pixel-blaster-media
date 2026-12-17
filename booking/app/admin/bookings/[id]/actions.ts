"use server";

import { createHash } from "node:crypto";
import {
  addressFor,
  chooseBanner,
  defaultForm,
  formatAddress,
  preferences,
  savedDefaults,
  validateSetup,
  type Order,
  type Setup,
} from "@/lib/integrations/iguide/setup";
import { BOOKING_QUOTE_CHANGED_MESSAGE } from "@/lib/booking/quote";

import { revalidatePath } from "next/cache";

import {
  requireAdmin,
  type AdminContext,
} from "@/lib/auth/require-admin";
import {
  businessDateTimeLocalToUtc,
} from "@/lib/booking/availability";
import { rescheduleCalendarShoot } from "@/app/admin/calendar/actions";
import { syncStoredBookingGoogleCalendarEvent } from "@/lib/booking/calendar-event-service";
import { nextBookingStatuses } from "@/lib/booking/booking-status";
import { validateManualDeliveryKind } from "@/lib/booking/manual-delivery-kind";
import { cancelBooking } from "@/lib/booking/cancel";
import { totalDurationMinutes } from "@/lib/booking/services";
import {
  computeCartTotals,
  getFullCatalog,
  validateCart,
  type Catalog,
  type CatalogItemRow,
} from "@/lib/booking/catalog";
import { buildDeliveryLinks } from "@/lib/booking/delivery-links";
import { currentListingRow } from "@/lib/booking/listing-media";
import {resolveFinalsDelivery} from '@/lib/media/finals/delivery';
import {createProductionFinalsRuntime} from '@/lib/media/finals/production';
import {currentFinals,currentFinalsDto} from '@/lib/media/finals/application';
import { createManageToken } from "@/lib/booking/manage-token";
import { syncRealtorCalendarEventsBestEffort } from "@/lib/booking/realtor-calendar-fanout";
import { sendEmail } from "@/lib/email/resend";
import { getOrganizationEmailSettings } from "@/lib/email/settings";
import {
  bookingGoogleCalendarLink,
  bookingIcsCalendarLink,
  deliveryReadyEmail,
  resolveIGuideDeliveryCoverUrl,
  resolveIGuideDeliveryMeasurements,
  shootConfirmedEmail,
} from "@/lib/email/templates";
import {
  createEnhance,
  createListing,
  createUpload,
  type FotelloShotType,
} from "@/lib/integrations/fotello/client";
import { syncEnhance } from "@/lib/integrations/fotello/sync";
import {
  parseIGuideAlias,
  parseIGuidePortalId,
} from "@/lib/integrations/iguide/parse-id";
import { getCredential } from "@/lib/integrations/credentials";
import {
  isIGuidePhotoZipUrl,
  type IGuidePhotoZipKind,
} from "@/lib/integrations/iguide/photo-downloads";

import {
  createIGuide as createIGuideInPortal,
  readStitchOrder,
  listIGuideBanners,
  listIGuidePeople,
  listIGuides,
} from "@/lib/integrations/iguide/portal-client";
import {
  recordIGuideCreateJob,
  syncIGuideForBooking,
} from "@/lib/integrations/iguide/sync";
import {
  createInvoiceForBooking,
  adoptInvoiceForBooking,
  requestInvoiceForBooking,
  refreshInvoiceStatus as refreshInvoiceInQBO,
} from "@/lib/integrations/quickbooks/invoice";
import { sendPushBestEffort } from "@/lib/notifications/push";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  BookingStatus,
  DeliverableType,
  Json,
  ListingWebsiteTemplate,
} from "@/lib/supabase/database.types";

interface BookingStatusRow {
  lifecycle_version: number;
  status: BookingStatus;
}

interface BookingMinimalRow {
  id: string;
  property_id: string;
}

interface BookingFotelloRow {
  id: string;
  property_id: string;
  fotello_listing_id: string | null;
  properties: {
    street_address: string;
    city: string | null;
  } | null;
}

interface BookingWithIGuideRow {
  id: string;
  organization_id: string;
  property_id: string;
  iguide_id: string | null;
  iguide_portal_id: string | null;
}

interface ExistingIGuideBookingRow {
  id: string;
  scheduled_at: string | null;
  properties: {
    street_address: string;
    city: string | null;
  } | null;
}

interface BookingForIGuideCreateRow {
  status: BookingStatus;
  id: string;
  owner_id: string;
  lifecycle_version: number;
  organization_id: string;
  property_id: string;
  unit_number: string | null;
  iguide_id: string | null;
  iguide_portal_id: string | null;
  properties: {
    street_address: string;
    city: string | null;
    province: string | null;
    postal_code: string | null;
  } | null;
  profiles: {
    id: string;
    organization_id: string;
    full_name: string | null;
    phone: string | null;
    brokerage: string | null;
    email: string;
  } | null;
}

interface BookingForInvoiceRow {
  id: string;
  services: string[];
  add_ons: string[];
  property_id: string;
  owner_id: string;
  properties: {
    street_address: string;
    city: string | null;
    postal_code: string | null;
  } | null;
  profiles: {
    email: string;
    full_name: string | null;
    phone: string | null;
    brokerage: string | null;
  } | null;
}

interface BookingForDeliveryEmailRow {
  iguide_id: string | null;
  iguide_portal_id: string | null;
  realtor_media_access: "view" | "download";
  status: string;
  id: string;
  property_id: string;
  quickbooks_invoice_url: string | null;
  properties: {
    street_address: string;
  } | null;
  profiles: {
    email: string;
    full_name: string | null;
    delivery_cc_emails: string[] | null;
  } | null;
}

interface ReadyDeliverableRow {
  id: string;
  type: DeliverableType;
  url: string;
  source: string;
  thumbnail_url: string | null;
  metadata: Json | null;
  ready_at: string | null;
}

interface BookingForListingWebsiteRow {
  id: string;
  property_id: string;
  owner_id: string;
  properties: {
    street_address: string;
    city: string | null;
  } | null;
  profiles: {
    email: string;
    full_name: string | null;
    phone: string | null;
    brokerage: string | null;
  } | null;
}

interface BookingForManualEditRow {
  lifecycle_version: number;
  id: string;
  organization_id: string;
  property_id: string;
  owner_id: string;
  scheduled_at: string | null;
  scheduled_ends_at: string | null;
  basement_duration_minutes: number;
  services: string[];
  add_ons: string[];
  google_calendar_event_id: string | null;
  suppress_realtor_notifications: boolean;
  properties: {
    street_address: string;
    city: string | null;
    province: string | null;
    postal_code: string | null;
  } | null;
  profiles: {
    email: string;
    full_name: string | null;
    phone: string | null;
    brokerage: string | null;
    delivery_cc_emails: string[] | null;
  } | null;
}

const VALID_DELIVERABLE_TYPES: DeliverableType[] = [
  "photo_gallery",
  "virtual_tour",
  "floor_plan",
  "video",
  "aerial",
];

export interface ActionResult {
  ok: boolean;
  lifecycleVersion?: number;
  error?: string;
  confirmationSent?: boolean;
  warning?: string;
}

function combineActionWarnings(
  ...warnings: Array<string | null | undefined>
): string | undefined {
  const combined = warnings.filter((warning): warning is string => Boolean(warning)).join(" ");
  return combined || undefined;
}

const LISTING_WEBSITE_TEMPLATES: ListingWebsiteTemplate[] = [
  "estate_cinematic",
  "clean_mls_plus",
  "modern_forest",
  "editorial_magazine",
];

const LISTING_WEBSITE_INCLUDED_SECTIONS = [
  "photos",
  "tour",
  "floor_plans",
  "video",
  "property_websites",
] as const;

async function requireAdminForBooking(
  bookingId: string,
): Promise<AdminContext | null> {
  const admin = await requireAdmin();
  const service = getServiceSupabase();
  const { data, error } = await service
    .from("bookings")
    .select("id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .maybeSingle<{ id: string }>();

  if (error || !data) return null;
  return admin;
}

/**
 * Move a booking forward in the status pipeline.
 *
 * The set of allowed transitions lives in `nextBookingStatuses` and is
 * re-validated server-side here so a manipulated client can't jump
 * straight from `confirmed` → `delivered`.
 */
export async function updateBookingStatus(
  bookingId: string,
  next: BookingStatus,
): Promise<ActionResult> {
  if (next === "cancelled") {
    return cancelBookingAsAdmin(bookingId);
  }
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const service = getServiceSupabase();

  const { data: current, error: loadErr } = await service
    .from("bookings")
    .select("status, lifecycle_version")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingStatusRow>();

  if (loadErr || !current) return { ok: false, error: "Booking not found." };

  const allowed = nextBookingStatuses(current.status);
  if (!allowed.includes(next)) {
    return {
      ok: false,
      error: `Can't move from ${current.status} to ${next}.`,
    };
  }

  const { data: updatedBooking, error } = await service
    .from("bookings")
    .update({ status: next })
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .eq("status", current.status)
    .eq("lifecycle_version", current.lifecycle_version)
    .select("id")
    .maybeSingle();

  if (error || !updatedBooking) return { ok: false, error: "Booking changed. Reload before updating its status." };

  revalidatePath("/admin/bookings");
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

/**
 * Admin-initiated cancel — includes side effects the pipeline button
 * doesn't (delete Google Calendar event, email the realtor). Use this
 * for user-facing "cancellations", and reserve `updateBookingStatus`
 * for normal pipeline progression.
 */
export async function cancelBookingAsAdmin(
  bookingId: string,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const result = await cancelBooking(bookingId, "admin", {
    organizationId: admin.organizationId,
  });
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/admin/bookings");
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true, warning: result.warning };
}

/**
 * Admin manual edit path for fixing booking data after creation.
 *
 * Address changes create/reuse a property row and repoint this booking, instead
 * of renaming the old property record. That preserves history when the old
 * address has previous shoots attached.
 */
export async function updateBookingDetails(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const requestId = formData.get("admin_request_id");
  const versionToken = formData.get("lifecycle_version");
  if (
    formData.getAll("admin_request_id").length !== 1 ||
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
    formData.getAll("lifecycle_version").length !== 1 ||
    typeof versionToken !== "string" ||
    !/^[1-9][0-9]*$/.test(versionToken) ||
    !Number.isSafeInteger(Number(versionToken))
  ) {
    return { ok: false, error: "Booking edit identity is missing or invalid. Reload and try again." };
  }

  const streetAddress = str(formData, "street_address");
  const city = str(formData, "city") || null;
  const province = str(formData, "province") || "ON";
  const postalCode = str(formData, "postal_code") || null;
  const unitNumber = str(formData, "unit_number") || null;
  const scheduledRaw = str(formData, "scheduled_at");
  const squareFootage = parseOptionalInt(str(formData, "square_footage"));
  const clientNotes = str(formData, "client_notes") || null;
  const contactName = str(formData, "contact_name");
  const contactPhone = str(formData, "contact_phone") || null;
  const brokerage = str(formData, "brokerage") || null;
  const shouldSendConfirmation = formData.get("send_confirmation") === "on";
  const selectedCatalogIds = formData
    .getAll("catalog_item_id")
    .map((value) => String(value).trim())
    .filter(Boolean);

  if (!streetAddress) return { ok: false, error: "Address is required." };
  if (!contactName) return { ok: false, error: "Realtor name is required." };

  const scheduledAt = scheduledRaw
    ? businessDateTimeLocalToUtc(scheduledRaw)
    : null;
  if (scheduledRaw && !scheduledAt) {
    return { ok: false, error: "Pick a valid date and time." };
  }

  const service = getServiceSupabase();
  const { data: booking, error: bookingError } = await service
    .from("bookings")
    .select(
      "id, lifecycle_version, organization_id, property_id, owner_id, scheduled_at, scheduled_ends_at, basement_duration_minutes, services, add_ons, google_calendar_event_id, suppress_realtor_notifications, properties(street_address, city, province, postal_code), profiles(email, full_name, phone, brokerage, delivery_cc_emails)",
    )
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingForManualEditRow>();

  if (bookingError || !booking) {
    return { ok: false, error: "Booking not found." };
  }

  const catalog = await getFullCatalog({ organizationId: admin.organizationId });
  const catalogItems = catalogRows(catalog);
  const byId = new Map(catalogItems.map((item) => [item.id, item]));
  const shouldReplaceCatalogItems = selectedCatalogIds.length > 0;
  const cart = selectedCatalogIds
    .map((catalogItemId) => ({ catalogItemId, quantity: 1 }));
  if (shouldReplaceCatalogItems) {
    const cartError = validateCart(cart, catalog);
    if (cartError) return { ok: false, error: cartError };
  }

  const selectedItems = shouldReplaceCatalogItems
    ? cart
        .map((line) => byId.get(line.catalogItemId))
        .filter((item): item is CatalogItemRow => Boolean(item))
    : catalogItems.filter((item) =>
        [...booking.services, ...booking.add_ons].includes(item.slug),
      );
  const currentSlugs = new Set([...booking.services, ...booking.add_ons]);
  if (
    shouldReplaceCatalogItems &&
    selectedItems.some((item) => !item.active && !currentSlugs.has(item.slug))
  ) {
    return {
      ok: false,
      error: "Inactive packages can be retained but cannot be newly added.",
    };
  }
  const totals = shouldReplaceCatalogItems
    ? computeCartTotals(cart, catalog, squareFootage, booking.basement_duration_minutes === 15)
    : null;
  const existingDuration =
    booking.scheduled_at && booking.scheduled_ends_at
      ? Math.max(
          Math.round(
            (new Date(booking.scheduled_ends_at).getTime() -
              new Date(booking.scheduled_at).getTime()) /
              60_000,
          ),
          30,
        )
      : Math.max(totalDurationMinutes(booking.services, booking.add_ons), 60);
  const duration = shouldReplaceCatalogItems
    ? Math.max(totals?.totalDurationMinutes ?? 0, 60)
    : existingDuration;
  const scheduledEndsAt = scheduledAt
    ? new Date(scheduledAt.getTime() + duration * 60_000)
    : null;

  // Admin edits intentionally bypass availability checks so the photographer
  // can double-book or override blocked/external calendar time. Public
  // realtor-facing booking and self-serve reschedule flows still reject
  // conflicts before they write.

  const { data: saved, error: updateError } = await service.rpc("save_admin_booking_aggregate", {
    p_organization_id: admin.organizationId,
    p_actor_id: admin.userId,
    p_request_id: requestId,
    p_booking_id: booking.id,
    p_expected_version: Number(versionToken),
    p_input: {
      quote_policy_version: str(formData, "quote_policy_version"),
      owner_id: booking.owner_id, street_address: streetAddress, city, province,
      contact_name: contactName, contact_phone: contactPhone, brokerage,
      postal_code: postalCode, unit_number: unitNumber, client_notes: clientNotes,
      scheduled_at: scheduledAt?.toISOString() ?? booking.scheduled_at,
      square_footage: squareFootage,
      catalog_item_ids: selectedItems.map(item => item.id),
    },
  });
  if (updateError?.code === "PB005") return { ok: false, error: BOOKING_QUOTE_CHANGED_MESSAGE };
  if (updateError || !saved) return { ok: false, error: "Booking changed or could not be saved. Reload and try again." };
  if (saved.replayed) return { ok: true, lifecycleVersion: saved.lifecycle_version };
  const lineItemWarning: string | undefined = undefined;

  const profileChanged =
    booking.profiles?.full_name !== contactName ||
    booking.profiles?.phone !== contactPhone ||
    booking.profiles?.brokerage !== brokerage;
  let profileUpdated = !profileChanged;
  let profileWarning: string | undefined;
  if (profileChanged) {
    const { data: updatedProfile, error: profileError } = await service
      .from("profiles")
      .update({
        full_name: contactName,
        phone: contactPhone,
        brokerage,
      })
      .eq("id", booking.owner_id)
      .eq("organization_id", admin.organizationId)
      .select("id")
      .maybeSingle<{ id: string }>();
    profileUpdated = Boolean(updatedProfile) && !profileError;
    if (!profileUpdated) {
      profileWarning =
        "Booking saved, but the shared realtor details did not update.";
    }
  }

  const calendarSynced = await syncGoogleCalendarEventBestEffort({
    organizationId: admin.organizationId,
    bookingId: booking.id,
  });
  const linkedRealtorEventsSynced =
    profileChanged && profileUpdated
      ? await syncRealtorCalendarEventsBestEffort({
          organizationId: admin.organizationId,
          ownerId: booking.owner_id,
          excludeBookingId: booking.id,
        })
      : true;

  let confirmationSent = false;
  const shouldAttemptConfirmation = Boolean(
    shouldSendConfirmation &&
      !lineItemWarning &&
      !booking.suppress_realtor_notifications &&
      booking.profiles?.email,
  );
  if (shouldAttemptConfirmation && booking.profiles?.email) {
    confirmationSent = await sendBookingConfirmationEmailBestEffort({
      bookingId: booking.id,
      organizationId: admin.organizationId,
      email: booking.profiles.email,
      ccEmails: booking.profiles.delivery_cc_emails ?? [],
      contactName: profileUpdated
        ? contactName
        : (booking.profiles.full_name ?? booking.profiles.email),
    });
  }

  await service.from("assistant_action_logs").insert({
    organization_id: admin.organizationId,
    actor_profile_id: admin.userId,
    action_type: "manual_booking_edit",
    target_booking_id: booking.id,
    target_realtor_id: booking.owner_id,
    label: "Manual booking edit",
    details: `Edited booking details for ${streetAddress}${city ? `, ${city}` : ""}.`,
    payload: {
      old_property_id: booking.property_id,
      new_property_id: saved.property_id,
      scheduled_at: scheduledAt?.toISOString() ?? null,
      scheduled_ends_at: scheduledEndsAt?.toISOString() ?? null,
      catalog_item_ids: selectedItems.map(item => item.id),
    },
    result_status: "success",
    result_message: "Booking details updated from admin edit form.",
    undo_payload: {
      booking_id: booking.id,
      old_property_id: booking.property_id,
      new_property_id: saved.property_id,
    },
  });

  revalidatePath("/admin/bookings");
  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/bookings/${bookingId}`);
  return {
    ok: true,
    confirmationSent,
    lifecycleVersion: saved.lifecycle_version,
    warning: combineActionWarnings(
      lineItemWarning,
      profileWarning,
      calendarSynced
        ? undefined
        : "Booking saved, but Google Calendar did not sync. Check the event before the shoot.",
      linkedRealtorEventsSynced
        ? undefined
        : "Realtor details saved, but one or more of their other linked Google Calendar events did not sync.",
      shouldSendConfirmation && !confirmationSent
        ? "The confirmation email was not sent."
        : undefined,
    ),
  };
}

/** Address-only save; never reconstructs schedule, services, quote, or realtor details. */
export async function updateBookingAddressFromCalendar(
  bookingId: string, formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const fields = ["admin_request_id", "lifecycle_version", "street_address", "unit_number", "city", "province", "postal_code"];
  if (fields.some(key => formData.getAll(key).length !== 1 || typeof formData.get(key) !== "string")) {
    return { ok: false, error: "Address form is incomplete. Reopen the shoot and try again." };
  }
  const requestId = String(formData.get("admin_request_id"));
  const version = String(formData.get("lifecycle_version"));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
      !/^[1-9][0-9]*$/.test(version) || !Number.isSafeInteger(Number(version))) {
    return { ok: false, error: "Reopen this shoot to edit the current address." };
  }
  const street = str(formData, "street_address");
  if (!street) return { ok: false, error: "Enter a street address." };
  const { data, error } = await getServiceSupabase().rpc("save_admin_booking_address", {
    p_organization_id: admin.organizationId, p_actor_id: admin.userId, p_booking_id: bookingId,
    p_request_id: requestId, p_expected_version: Number(version), p_street: street,
    p_unit: str(formData, "unit_number"), p_city: str(formData, "city"),
    p_province: str(formData, "province"), p_postal: str(formData, "postal_code"),
  });
  if (error || !data) return { ok: false, error: error?.code === "PB004"
    ? "This shoot changed. Refresh the calendar, reopen it, and try again."
    : error?.code === "PB007" ? "This shoot already has linked media or a listing page. No address was changed. Review the links in Open job before moving it."
    : error?.code === "23503" ? "This address is linked to existing records and cannot be safely moved."
    : "Could not save the address. Check the fields and try again." };
  const synced = !data.changed || data.replayed || await syncGoogleCalendarEventBestEffort({
    organizationId: admin.organizationId, bookingId,
  });
  revalidatePath("/admin/calendar");
  revalidatePath("/admin/bookings");
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true, lifecycleVersion: data.lifecycle_version,
    warning: !synced || (data.changed && data.replayed)
      ? "Address saved. Verify the updated location on the Google event before the shoot." : undefined };
}

/**
 * Focused package editor used by the calendar quick-view card. It deliberately
 * changes only the catalog selection and the derived end time; property,
 * realtor, notes, and start time stay untouched.
 */
export async function updateBookingServicesFromCalendar(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const requestId = formData.get("admin_request_id");
  const versionToken = formData.get("lifecycle_version");
  if (
    formData.getAll("admin_request_id").length !== 1 ||
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
    formData.getAll("lifecycle_version").length !== 1 ||
    typeof versionToken !== "string" ||
    !/^[1-9][0-9]*$/.test(versionToken) ||
    !Number.isSafeInteger(Number(versionToken))
  ) {
    return { ok: false, error: "Booking edit identity is missing or invalid. Reload and try again." };
  }

  const shouldSendConfirmation = formData.get("send_confirmation") === "on";
  const selectedCatalogIds = formData
    .getAll("catalog_item_id")
    .map((value) => String(value).trim())
    .filter(Boolean);
  if (selectedCatalogIds.length === 0) {
    return { ok: false, error: "Pick at least one package or service." };
  }

  const service = getServiceSupabase();
  const { data: booking, error: bookingError } = await service
    .from("bookings")
    .select(
      "id, lifecycle_version, organization_id, owner_id, scheduled_at, scheduled_ends_at, basement_duration_minutes, services, add_ons, square_footage, unit_number, client_notes, google_calendar_event_id, quickbooks_invoice_id, suppress_realtor_notifications, properties(street_address, city, province, postal_code), profiles(email, full_name, phone, brokerage, delivery_cc_emails)",
    )
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<{
      id: string;
      organization_id: string;
      owner_id: string;
      scheduled_at: string | null;
      scheduled_ends_at: string | null;
      basement_duration_minutes: number;
      services: string[];
      add_ons: string[];
      square_footage: number | null;
      unit_number: string | null;
      client_notes: string | null;
      google_calendar_event_id: string | null;
      quickbooks_invoice_id: string | null;
      lifecycle_version: number;
      suppress_realtor_notifications: boolean;
      properties: {
        street_address: string;
        city: string | null;
        province: string | null;
        postal_code: string | null;
      } | null;
      profiles: {
        email: string;
        full_name: string | null;
        phone: string | null;
        brokerage: string | null;
        delivery_cc_emails: string[] | null;
      } | null;
    }>();

  if (bookingError || !booking) {
    return { ok: false, error: "Booking not found." };
  }
  if (!booking.properties) {
    return { ok: false, error: "This booking has no property address." };
  }

  const catalog = await getFullCatalog({ organizationId: admin.organizationId });
  const catalogItems = catalogRows(catalog);
  const byId = new Map(catalogItems.map((item) => [item.id, item]));
  const currentSlugs = new Set([...booking.services, ...booking.add_ons]);
  const cart = selectedCatalogIds.map((catalogItemId) => ({
    catalogItemId,
    quantity: 1,
  }));
  if (cart.some((line) => !byId.has(line.catalogItemId))) {
    return {
      ok: false,
      error: "One of those services no longer exists. Refresh and try again.",
    };
  }
  const selectedItems = cart
    .map((line) => byId.get(line.catalogItemId))
    .filter((item): item is CatalogItemRow => Boolean(item));
  if (
    selectedItems.some(
      (item) => !item.active && !currentSlugs.has(item.slug),
    )
  ) {
    return {
      ok: false,
      error: "An inactive service cannot be newly added to this booking.",
    };
  }
  const cartError = validateCart(cart, catalog);
  if (cartError) return { ok: false, error: cartError };

  const totals = computeCartTotals(cart, catalog, booking.square_footage, booking.basement_duration_minutes === 15);
  const durationMinutes = Math.max(totals.totalDurationMinutes, 60);
  const scheduledAt = booking.scheduled_at
    ? new Date(booking.scheduled_at)
    : null;
  const scheduledEndsAt = scheduledAt
    ? new Date(scheduledAt.getTime() + durationMinutes * 60_000)
    : null;
  const legacyServices = selectedItems
    .filter((item) => item.kind !== "addon")
    .map((item) => item.slug);
  const legacyAddons = selectedItems
    .filter((item) => item.kind === "addon")
    .map((item) => item.slug);

  const { data: saved, error: updateError } = await service.rpc("save_admin_booking_aggregate", {
    p_organization_id: admin.organizationId, p_actor_id: admin.userId,
    p_request_id: requestId,
    p_booking_id: booking.id,
    p_expected_version: Number(versionToken),
    p_input: {
      quote_policy_version: str(formData, "quote_policy_version"),
      owner_id: booking.owner_id, street_address: booking.properties.street_address,
      city: booking.properties.city, province: booking.properties.province,
      postal_code: booking.properties.postal_code, unit_number: booking.unit_number,
      client_notes: booking.client_notes, scheduled_at: booking.scheduled_at,
      square_footage: booking.square_footage, catalog_item_ids: selectedCatalogIds,
    },
  });
  if (updateError?.code === "PB005") return { ok: false, error: BOOKING_QUOTE_CHANGED_MESSAGE };
  if (updateError || !saved) return { ok: false, error: "Booking changed or could not be saved. Reload and try again." };
  if (saved.replayed) return { ok: true };
  const lineItemWarning: string | undefined = undefined;

  const calendarSynced = await syncGoogleCalendarEventBestEffort({
    organizationId: admin.organizationId,
    bookingId: booking.id,
  });

  let confirmationSent = false;
  if (
    !lineItemWarning &&
    shouldSendConfirmation &&
    !booking.suppress_realtor_notifications &&
    booking.profiles?.email
  ) {
    confirmationSent = await sendBookingConfirmationEmailBestEffort({
      bookingId: booking.id,
      organizationId: admin.organizationId,
      email: booking.profiles.email,
      ccEmails: booking.profiles.delivery_cc_emails ?? [],
      contactName:
        booking.profiles.full_name ?? booking.profiles.email,
    });
  }

  await service.from("assistant_action_logs").insert({
    organization_id: admin.organizationId,
    actor_profile_id: admin.userId,
    action_type: "calendar_booking_services_edit",
    target_booking_id: booking.id,
    target_realtor_id: booking.owner_id,
    label: "Calendar package edit",
    details: `Updated package and add-ons for ${booking.properties.street_address}.`,
    payload: {
      old_services: booking.services,
      old_add_ons: booking.add_ons,
      services: legacyServices,
      add_ons: legacyAddons,
      scheduled_ends_at: scheduledEndsAt?.toISOString() ?? null,
      total_price_cents: totals.totalPriceCents,
      duration_minutes: durationMinutes,
    },
    result_status: lineItemWarning ? "failed" : "success",
    result_message:
      lineItemWarning ?? "Booking package updated from the calendar quick view.",
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/admin/bookings");
  revalidatePath(`/admin/bookings/${booking.id}`);

  const warning = combineActionWarnings(
    lineItemWarning,
    !calendarSynced
      ? "Package updated, but Google Calendar did not sync. Check the event before the shoot."
      : undefined,
    booking.quickbooks_invoice_id
      ? "This booking already has an invoice; review it before sending."
      : undefined,
    shouldSendConfirmation && !confirmationSent
      ? "The confirmation email was not sent."
      : undefined,
  );
  return { ok: true, confirmationSent, warning };
}

/**
 * Explicit reschedule action for the booking detail screen. This reuses the
 * calendar move flow so duration, Google Calendar replacement, cache refresh,
 * and audit logging stay identical to drag-to-reschedule.
 */
export async function rescheduleBookingFromDetails(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const scheduledRaw = str(formData, "scheduled_at");
  const shouldSendConfirmation = formData.get("send_confirmation") === "on";
  if (!scheduledRaw) return { ok: false, error: "Pick a new date and time." };

  const scheduledAt = businessDateTimeLocalToUtc(scheduledRaw);
  if (!scheduledAt) return { ok: false, error: "Pick a valid date and time." };

  const dateInput = scheduledRaw.slice(0, 10);
  const timeInput = scheduledRaw.slice(11, 16);
  const [hourRaw, minuteRaw] = timeInput.split(":");
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(dateInput) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute)
  ) {
    return { ok: false, error: "Pick a valid date and time." };
  }

  const result = await rescheduleCalendarShoot(
    bookingId,
    dateInput,
    hour * 60 + minute,
  );

  if (!result.ok) return { ok: false, error: result.error };

  const confirmationSent = shouldSendConfirmation
    ? await sendConfirmationForExistingBookingBestEffort(bookingId)
    : false;

  return {
    ok: true,
    confirmationSent,
    warning: combineActionWarnings(
      result.warning,
      shouldSendConfirmation && !confirmationSent
        ? "Booking rescheduled, but the confirmation email was not sent."
        : undefined,
    ),
  };
}

/**
 * Manual deliverable entry — the Phase 3 fallback before the iGuide /
 * Fotello sync goes live in Phase 4/5. Source is always 'manual' here.
 *
 * Uses the service-role client so the deliverables RLS policy
 * (admin-write-only) is bypassed via privilege rather than relying on
 * the RLS check being satisfied, which keeps this insert path simple.
 */
export async function addManualDeliverable(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const type = (formData.get("type") as string | null) ?? "";
  const url = ((formData.get("url") as string | null) ?? "").trim();
  const thumbnail =
    ((formData.get("thumbnail_url") as string | null) ?? "").trim() || null;
  const deliveryKind =
    ((formData.get("delivery_kind") as string | null) ?? "").trim() || null;
  const deliveryLabel =
    ((formData.get("delivery_label") as string | null) ?? "").trim() || null;

  if (!VALID_DELIVERABLE_TYPES.includes(type as DeliverableType)) {
    return { ok: false, error: "Pick a deliverable type." };
  }
  if (!url) {
    return { ok: false, error: "URL is required." };
  }
  const deliveryKindError = validateManualDeliveryKind(
    type as DeliverableType,
    deliveryKind,
  );
  if (deliveryKindError) return { ok: false, error: deliveryKindError };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "URL must start with https://." };
    }
  } catch {
    return { ok: false, error: "URL doesn't look valid." };
  }

  const service = getServiceSupabase();
  const { data: booking, error: bookErr } = await service
    .from("bookings")
    .select("id, property_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingMinimalRow>();

  if (bookErr || !booking) return { ok: false, error: "Booking not found." };

  const { error } = await service.from("deliverables").insert({
    booking_id: booking.id,
    property_id: booking.property_id,
    type: type as DeliverableType,
    source: "manual",
    url,
    thumbnail_url: thumbnail,
    metadata: {
      ...(deliveryKind ? { delivery_kind: deliveryKind } : {}),
      ...(deliveryLabel ? { delivery_label: deliveryLabel } : {}),
    },
    ready_at: new Date().toISOString(),
  });

  if (error) return { ok: false, error: "Could not complete this action." };

  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

export async function deleteDeliverable(
  bookingId: string,
  deliverableId: string,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const service = getServiceSupabase();
  const { error } = await service
    .from("deliverables")
    .delete()
    .eq("id", deliverableId)
    .eq("booking_id", bookingId);

  if (error) return { ok: false, error: "Could not complete this action." };
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

export async function saveListingWebsite(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult & { slug?: string; publicUrl?: string }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const service = getServiceSupabase();
  const { data: booking, error: bookingError } = await service
    .from("bookings")
    .select(
      "id, property_id, owner_id, properties(street_address, city), profiles(email, full_name, phone, brokerage)",
    )
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingForListingWebsiteRow>();

  if (bookingError || !booking) return { ok: false, error: "Booking not found." };
  if (!booking.properties) {
    return { ok: false, error: "Booking needs a property before a website can be saved." };
  }

  const template = ((formData.get("template") as string | null) ??
    "clean_mls_plus") as ListingWebsiteTemplate;
  if (!LISTING_WEBSITE_TEMPLATES.includes(template)) {
    return { ok: false, error: "Pick a valid website template." };
  }

  const existingSlug =
    ((formData.get("existing_slug") as string | null) ?? "").trim();
  const requestedSlug =
    ((formData.get("slug") as string | null) ?? "").trim();
  const slug = normalizeSlug(
    requestedSlug ||
      existingSlug ||
      [booking.properties.street_address, booking.properties.city]
        .filter(Boolean)
        .join(" "),
  );
  if (!slug) return { ok: false, error: "Website slug is required." };

  const headline = cleanOptional(formData.get("headline"));
  const description = cleanOptional(formData.get("description"));
  const heroImageUrl = cleanOptional(formData.get("hero_image_url"));
  const agentName = cleanOptional(formData.get("agent_name"));
  const agentEmail = cleanOptional(formData.get("agent_email"));
  const agentPhone = cleanOptional(formData.get("agent_phone"));
  const brokerageName = cleanOptional(formData.get("brokerage_name"));
  const ctaText = cleanOptional(formData.get("cta_text")) ?? "Contact agent";
  const ctaUrl = cleanOptional(formData.get("cta_url"));
  const isPublished = formData.get("is_published") === "on";
  const featureBullets = parseFeatureBullets(
    (formData.get("feature_bullets") as string | null) ?? "",
  );
  const includedSections = parseListingWebsiteSections(formData);
  const galleryImageUrls = parseGalleryImageUrls(formData);

  for (const [label, value] of [
    ["Hero image URL", heroImageUrl],
    ["CTA URL", ctaUrl],
  ] as const) {
    if (value && !isSafePublicUrl(value)) {
      return { ok: false, error: `${label} must start with https://, mailto:, or tel:.` };
    }
  }

  const { data: slugOwner, error: slugError } = await service
    .from("listing_websites")
    .select("property_id")
    .eq("slug", slug)
    .maybeSingle<{ property_id: string }>();
  if (slugError) return { ok: false, error: "Could not validate the listing URL." };
  if (slugOwner && slugOwner.property_id !== booking.property_id) {
    return { ok: false, error: "That public URL is already in use. Try a slightly different slug." };
  }

  const { error } = await service.from("listing_websites").upsert(
    {
      organization_id: admin.organizationId,
      property_id: booking.property_id,
      booking_id: booking.id,
      owner_id: booking.owner_id,
      template,
      slug,
      is_published: isPublished,
      headline,
      description,
      feature_bullets: featureBullets,
      included_sections: includedSections,
      gallery_image_urls: galleryImageUrls,
      hero_image_url: heroImageUrl,
      agent_name: agentName ?? booking.profiles?.full_name ?? null,
      agent_email: agentEmail ?? booking.profiles?.email ?? null,
      agent_phone: agentPhone ?? booking.profiles?.phone ?? null,
      brokerage_name: brokerageName ?? booking.profiles?.brokerage ?? null,
      cta_text: ctaText,
      cta_url: ctaUrl,
    },
    { onConflict: "property_id" },
  );

  if (error) return { ok: false, error: "Could not complete this action." };

  revalidatePath(`/admin/bookings/${bookingId}`);
  revalidatePath(`/listings/${slug}`);
  return {
    ok: true,
    slug,
    publicUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/listings/${slug}`,
  };
}

export async function sendDeliveryReadyEmail(
  bookingId: string,
  extraRecipientsInput = "",
): Promise<
  ActionResult & { resent?: boolean; sentAt?: string; recipientCount?: number; billingWarning?: string }
> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const service = getServiceSupabase();

  const { data: booking, error: bookingError } = await service
    .from("bookings")
    .select(
      "id, property_id, iguide_id, iguide_portal_id, realtor_media_access, status, quickbooks_invoice_url, properties(street_address), profiles(email, full_name, delivery_cc_emails)",
    )
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingForDeliveryEmailRow>();

  if (bookingError || !booking) {
    return { ok: false, error: "Booking not found." };
  }
  if (booking.status === "cancelled" || booking.realtor_media_access !== "download") {
    return {ok:false,error:"Enable View & download for this booking before sending files."};
  }
  if (!booking.properties) {
    return { ok: false, error: "Booking has no property." };
  }
  if (!booking.profiles) {
    return { ok: false, error: "Booking has no realtor email." };
  }

  let routes = null;
  if (process.env.REALTOR_COMMUNICATION_PREFERENCES === "1") {
    try {
      const { bookingRoutes } = await import("@/lib/realtors/email-routes");
      routes = await bookingRoutes(admin.organizationId, booking.id);
    } catch {
      return {ok:false, error:"Couldn’t verify delivery recipients. Please refresh and try again."};
    }
  }
  const primaryRecipient = routes?.delivery ?? booking.profiles.email;
  const { data: existing } = await service
    .from("booking_notifications")
    .select("id")
    .eq("booking_id", booking.id)
    .eq("kind", "delivery_ready")
    .eq("recipient_email", primaryRecipient)
    .maybeSingle<{ id: string }>();

  const { data: deliverables } = await service
    .from("deliverables")
    .select("id, type, url, source, thumbnail_url, metadata, ready_at")
    .eq("organization_id", admin.organizationId)
    .eq("property_id", booking.property_id)
    .eq("booking_id", booking.id)
    .not("ready_at", "is", null)
    .returns<ReadyDeliverableRow[]>();

  const ready = (deliverables ?? []).filter(
    (deliverable) =>
      deliverable.source !== "fotello" &&
      deliverable.url &&
      deliverable.url !== "about:blank" &&
      currentListingRow(deliverable, booking),
  );
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const finalsIdentity={actorId:admin.userId,operator:true,scope:{organizationId:admin.organizationId,bookingId:booking.id,propertyId:booking.property_id}};
  const readFinals=async()=>{
    const runtime=await createProductionFinalsRuntime(finalsIdentity);
    if(!runtime)return null;
    const dto=currentFinalsDto(await currentFinals(runtime,finalsIdentity),finalsIdentity);
    if(dto.gallery)dto.gallery.downloads=dto.gallery.downloads.map(link=>({...link,url:appUrl.replace(/\/+$/, '')+link.url}));
    return dto;
  };
  // Email links must resolve against the layout at download time. Never put
  // an unfiltered, signed iGUIDE ZIP (or its credentials) in a new message.
  const listingUrl = `${appUrl}/portal/${booking.property_id}?booking=${booking.id}`;
  const incumbentLinks = buildDeliveryLinks(ready, appUrl).filter(link => !(link.source === "iguide" && link.slot));
  if (ready.some(row => row.source === "iguide" && row.type === "photo_gallery")) {
    incumbentLinks.push({ category: "photos", source: "iguide", label: "Open photo gallery", url: listingUrl });
  }
  if ((await resolveFinalsDelivery(incumbentLinks,readFinals)).length === 0) {
    return {
      ok: false,
      error: "No ready deliverables yet. Add iGUIDE links or a video link before sending.",
    };
  }

  const extraRecipients = parseRecipientEmails(extraRecipientsInput);
  const ccRecipients = uniqueEmails([
    admin.email,
    ...(booking.profiles.delivery_cc_emails ?? []),
    ...(routes?.copies ?? []),
    ...extraRecipients,
  ]).filter((email) => email.toLowerCase() !== primaryRecipient.toLowerCase());

  // Billing (best-effort): when the company bills after delivery, make sure
  // a QuickBooks invoice exists and ride the payment link along with the
  // delivery email. Never block delivery on billing — any failure just
  // means the email goes out without the pay link, exactly as before.
  let invoiceUrl: string | null = null;
  let billingWarning: string | undefined;
  const emailSettings = await getOrganizationEmailSettings(
    admin.organizationId,
  );
  if (emailSettings.invoiceTiming === "on_delivery") {
    invoiceUrl = booking.quickbooks_invoice_url;
    if (!invoiceUrl) {
      try {
        const invoiceResult = await createInvoiceForBookingId(
          booking.id,
          admin.organizationId,
        );
        if (invoiceResult.ok) {
          invoiceUrl = invoiceResult.invoiceUrl ?? null;
        } else {
          billingWarning = 'Media delivery is available; billing needs attention. The invoice was not confirmed.';
        }
      } catch {
        billingWarning = 'Media delivery is available; billing needs attention. The invoice outcome is unresolved.';
      }
    }
  }

  const linkedTours = ready.filter((asset) => asset.source === "iguide" && asset.type === "virtual_tour");
  const [coverUrl, measurements] = linkedTours.length === 1
    ? await Promise.all([
        resolveIGuideDeliveryCoverUrl(linkedTours[0].url, linkedTours[0].thumbnail_url),
        resolveIGuideDeliveryMeasurements(linkedTours[0].url),
      ])
    : [null, null];

  // Re-read after awaited billing and cover lookup, immediately before constructing the email.
  const deliveryLinks=await resolveFinalsDelivery(incumbentLinks,readFinals);
  if(!deliveryLinks.length)return {ok:false,error:'No currently confirmed media is available for delivery.',billingWarning};
  const gate = await service.from("bookings").select("realtor_media_access,status,iguide_id,iguide_portal_id")
    .eq("organization_id",admin.organizationId).eq("id",booking.id).eq("property_id",booking.property_id).maybeSingle();
  if (gate.error || gate.data?.realtor_media_access !== "download" || gate.data.status === "cancelled" ||
      gate.data.iguide_id !== booking.iguide_id || gate.data.iguide_portal_id !== booking.iguide_portal_id)
    return {ok:false,error:"Delivery access changed. Review this booking before sending.",billingWarning};
  const email = deliveryReadyEmail({
    contactName: booking.profiles.full_name ?? booking.profiles.email,
    streetAddress: booking.properties.street_address,
    portalLink: listingUrl,
    deliverables: deliveryLinks,
    invoiceUrl: routes ? null : invoiceUrl,
    coverUrl,
    measurements,
  });

  const sent = await sendEmail({
    to: primaryRecipient,
    ...(ccRecipients.length > 0 ? { cc: ccRecipients } : {}),
    subject: email.subject,
    html: email.html,
    organizationId: admin.organizationId,
  });
  if (!sent.ok) return { ok: false, error: "Delivery email could not be sent.", billingWarning };
  if (sent.skipped) return { ok: false, error: 'Delivery email was skipped because email is not configured. Media access is unchanged.', billingWarning };

  const sentAt = new Date().toISOString();
  const notificationRows = [primaryRecipient, ...ccRecipients].map(
    (recipientEmail) => ({
      booking_id: booking.id,
      kind: "delivery_ready",
      recipient_email: recipientEmail,
      sent_at: sentAt,
    }),
  );
  const { error: notificationError } = await service
    .from("booking_notifications")
    .upsert(notificationRows, {
      onConflict: "booking_id,kind,recipient_email",
    });
  if (notificationError) {
    return {
      ok: false,
      error: "The delivery email was sent, but its notification record could not be saved. Investigate before resending.",
      billingWarning,
    };
  }

  await sendPushBestEffort(admin.organizationId, {
    title: existing ? "Media delivery resent" : "Media delivery sent",
    body: booking.properties.street_address,
    url: `/admin/bookings/${booking.id}`,
    tag: `media-delivery-${booking.id}`,
  });

  revalidatePath(`/admin/bookings/${bookingId}`);
  return {
    ok: true,
    resent: Boolean(existing),
    sentAt,
    recipientCount: notificationRows.length,
    billingWarning,
  };
}

function parseRecipientEmails(input: string): string[] {
  return uniqueEmails(
    input
      .split(/[\s,;]+/)
      .map((email) => email.trim())
      .filter(Boolean)
      .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)),
  );
}

function uniqueEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const email of emails) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(email);
  }
  return unique;
}

function cleanOptional(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeSlug(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function parseFeatureBullets(input: string): string[] {
  const seen = new Set<string>();
  const bullets: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const cleaned = line.replace(/^[-*•]\s*/, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    bullets.push(cleaned);
    if (bullets.length >= 8) break;
  }
  return bullets;
}

function parseListingWebsiteSections(formData: FormData): string[] {
  const selected = formData
    .getAll("included_sections")
    .filter((value): value is string => typeof value === "string")
    .filter((value) =>
      (LISTING_WEBSITE_INCLUDED_SECTIONS as readonly string[]).includes(value),
    );
  return selected.length > 0
    ? selected
    : [...LISTING_WEBSITE_INCLUDED_SECTIONS];
}

function parseGalleryImageUrls(formData: FormData): string[] {
  return formData
    .getAll("gallery_image_urls")
    .filter((value): value is string => typeof value === "string")
    .filter(isSafePublicUrl)
    .slice(0, 48);
}

function isSafePublicUrl(url: string): boolean {
  try {
    if (url.startsWith("mailto:") || url.startsWith("tel:")) return true;
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Save (or clear) an iGuide reference on a booking. Auto-detects whether
 * the pasted value is a Portal ID (`igXXXXX…` or a manage.youriguide.com
 * URL) or a public alias/URL, and routes to the right column:
 *
 *   - Portal ID → iguide_portal_id (immutable; enables Portal API sync)
 *   - Alias/URL → iguide_id (mutable slug; enables RESO fallback)
 *
 * Clearing the field wipes both columns so they can't drift.
 */
export async function saveIGuideId(
  bookingId: string,
  rawInput: string,
): Promise<
  ActionResult & {
    iguideId?: string | null;
    portalId?: string | null;
  }
> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const trimmed = rawInput.trim();
  const { data: locked, error: lockError } = await getServiceSupabase()
    .from("iguide_jobs")
    .select("id")
    .eq("organization_id", admin.organizationId)
    .eq("booking_id", bookingId)
    .in("status", [
      "creating",
      "starting",
      "uploading",
      "discarding",
      "submitting",
      "processing",
      "needs_review",
    ])
    .maybeSingle();
  if (lockError || locked)
    return { ok: false, error: "Check the active iGUIDE work order before changing this link." };

  if (trimmed === "") {
    const service = getServiceSupabase();
    const { error } = await service
      .from("bookings")
      .update({ iguide_id: null, iguide_portal_id: null })
      .eq("id", bookingId)
      .eq("organization_id", admin.organizationId);
    if (error) return { ok: false, error: "Could not complete this action." };
    revalidatePath(`/admin/bookings/${bookingId}`);
    return { ok: true, iguideId: null, portalId: null };
  }

  // Try portal id first — it's the higher-signal match ("igXXXXX" is
  // unambiguous, whereas a bare alphanumeric string could be either).
  const portalId = parseIGuidePortalId(trimmed);
  const alias = portalId ? null : parseIGuideAlias(trimmed);

  if (!portalId && !alias) {
    return {
      ok: false,
      error:
        "Couldn't parse that. Paste the tour's alias (e.g. 1044_rest_acres_rd_brant_on), a youriguide.com URL, or the Portal ID from manage.youriguide.com (e.g. igYGFV5GG6V8DD1).",
    };
  }

  const service = getServiceSupabase();
  const update: BookingUpdatePayload = {};
  if (portalId) {
    const { data: existing, error: existingError } = await service
      .from("bookings")
      .select("id, scheduled_at, properties(street_address, city)")
      .eq("iguide_portal_id", portalId)
      .eq("organization_id", admin.organizationId)
      .neq("id", bookingId)
      .maybeSingle<ExistingIGuideBookingRow>();

    if (existingError) {
      return { ok: false, error: "Could not validate the iGUIDE link." };
    }
    if (existing) {
      const address = [
        existing.properties?.street_address,
        existing.properties?.city,
      ]
        .filter(Boolean)
        .join(", ");
      return {
        ok: false,
        error: `That iGUIDE is already linked to another booking${
          address ? ` for ${address}` : ""
        }. Open /admin/bookings/${existing.id} and clear its iGUIDE link first if this tour belongs here instead.`,
      };
    }
    update.iguide_portal_id = portalId;
  }
  if (alias) {
    update.iguide_id = alias;
  }

  const { error } = await service
    .from("bookings")
    .update(update)
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId);

  if (error) return { ok: false, error: "Could not complete this action." };

  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true, iguideId: alias, portalId };
}

export interface ExistingIGuideOption {
  id: string;
  alias: string | null;
  address: string | null;
  status: string | null;
  updatedAt: string | null;
}

export async function listExistingIGuides(
  bookingId: string,
): Promise<
  | { ok: true; tours: ExistingIGuideOption[] }
  | { ok: false; error: string }
> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const result = await listIGuides({ organizationId: admin.organizationId });
  if (!result.ok) {
    return {
      ok: false,
      error:
        result.status === 401 || result.status === 403
          ? "Your iGUIDE token needs the iguide.list permission before tours can be selected here."
          : "Could not load iGUIDEs from the portal.",
    };
  }

  const tours = (result.data ?? [])
    .map((tour) => ({
      id: tour.id,
      alias: tour.alias ?? null,
      address: tour.address ?? null,
      status: tour.status ?? null,
      updatedAt: tour.updatedAt ?? tour.createdAt ?? null,
    }))
    .sort((a, b) => {
      const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return bTime - aTime;
    });

  return { ok: true, tours };
}

type BookingUpdatePayload = {
  iguide_id?: string | null;
  iguide_portal_id?: string | null;
};

/**
 * Sync deliverables for the iGuide tour tagged on this booking. Uses
 * the authenticated Portal API when possible (requires the booking to
 * carry an `iguide_portal_id`, which the webhook sets automatically);
 * falls back to the public RESO autofill endpoint keyed by alias when
 * the portal id isn't known yet.
 */
export async function syncIGuide(
  bookingId: string,
): Promise<ActionResult & { upserts?: number; address?: string; portalId?: string }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select("id, organization_id, property_id, iguide_id, iguide_portal_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingWithIGuideRow>();

  if (error || !booking) return { ok: false, error: "Booking not found." };
  if (!booking.iguide_id && !booking.iguide_portal_id) {
    return {
      ok: false,
      error: "No iGuide alias or portal ID on this booking — paste a URL above first.",
    };
  }

  const result = await syncIGuideForBooking(booking, {
    organizationId: admin.organizationId,
  });
  if (!result.ok) return { ok: false, error: "Could not synchronize this iGUIDE." };

  revalidatePath(`/admin/bookings/${bookingId}`);
  return {
    ok: true,
    upserts: result.upserts,
    address: result.address,
    portalId: result.portalId,
  };
}

export async function saveIGuidePhotoDownloads(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const mlsUrl =
    ((formData.get("mls_photo_zip_url") as string | null) ?? "").trim() ||
    null;
  const highResUrl =
    ((formData.get("high_res_photo_zip_url") as string | null) ?? "").trim() ||
    null;

  if (mlsUrl) {
    const error = validateIGuidePhotoZipUrl(mlsUrl, "mls");
    if (error) return { ok: false, error: `MLS photos: ${error}` };
  }
  if (highResUrl) {
    const error = validateIGuidePhotoZipUrl(highResUrl, "high_res");
    if (error) return { ok: false, error: `High-res photos: ${error}` };
  }

  const service = getServiceSupabase();
  const { data: booking, error: bookingError } = await service
    .from("bookings")
    .select("id, property_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingMinimalRow>();

  if (bookingError || !booking) return { ok: false, error: "Booking not found." };

  const externalId = `${booking.id}:iguide-photo-downloads`;

  if (!mlsUrl && !highResUrl) {
    const { error } = await service
      .from("deliverables")
      .delete()
      .eq("source", "iguide")
      .eq("external_id", externalId);
    if (error) return { ok: false, error: "Could not complete this action." };
    revalidatePath(`/admin/bookings/${bookingId}`);
    return { ok: true };
  }

  const { error } = await service.from("deliverables").upsert(
    {
      booking_id: booking.id,
      property_id: booking.property_id,
      type: "photo_gallery",
      source: "iguide",
      external_id: externalId,
      url: mlsUrl ?? highResUrl ?? "about:blank",
      embed_html: null,
      thumbnail_url: null,
      metadata: {
        delivery_label: "iGUIDE photo downloads",
        image_urls: [],
        mls_photo_zip_url: mlsUrl,
        high_res_photo_zip_url: highResUrl,
        manual_entry: true,
        last_synced_at: new Date().toISOString(),
      },
      ready_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,source,external_id" },
  );

  if (error) return { ok: false, error: "Could not complete this action." };

  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

function validateIGuidePhotoZipUrl(
  rawUrl: string,
  kind: IGuidePhotoZipKind,
): string | null {
  try {
    new URL(rawUrl);
  } catch {
    return "URL doesn't look valid.";
  }

  if (!isIGuidePhotoZipUrl(rawUrl, kind)) {
    const expectedFile =
      kind === "mls" ? "gallery-low-res ZIP" : "gallery ZIP";
    return `paste the ${expectedFile} download link from the iGUIDE report.`;
  }

  return null;
}

/** A read-only check for a scan sent directly from PLANIX. Never uploads
 * data, changes the tour, starts processing, or sends the delivery email. */
export async function checkIGuideUpload(
  bookingId: string,
  expectedTour: string,
  expectedOrder: string,
) {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return "unavailable";
  const { organizationId } = admin;
  const db = getServiceSupabase();
  const { data: job, error } = await db
    .from("iguide_jobs")
    .select("property_id,iguide_id,work_order_id,status")
    .eq("booking_id", bookingId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (
    error ||
    !job ||
    !job.work_order_id ||
    job.iguide_id !== expectedTour ||
    job.work_order_id !== expectedOrder
  )
    return "unavailable";
  const { data: booking, error: bookError } = await db
    .from("bookings")
    .select("id")
    .eq("id", bookingId)
    .eq("organization_id", organizationId)
    .eq("property_id", job.property_id)
    .eq("iguide_portal_id", job.iguide_id)
    .neq("status", "cancelled")
    .maybeSingle();
  if (bookError || !booking) return "unavailable";
  if (job.status === "ready") return "synced";
  const order = await readStitchOrder({
    organizationId,
    tour: job.iguide_id,
    order: job.work_order_id,
  });
  if (!order) return "unavailable";
  switch (order.status) {
    case "empty":
      return order.stitchDataId ? "received" : "waiting";
    case "done":
      return "done";
    case "rejected":
    case "cancelled":
    case "exception":
      return "review";
    case "pending_draft":
    case "pending_qa":
    case "pending_publish":
    case "on_hold":
      return "received";
    default:
      return "unavailable";
  }
}

const setupColumns =
  "id,status,organization_id,property_id,owner_id,lifecycle_version,unit_number,iguide_id,iguide_portal_id,properties(street_address,city,province,postal_code),profiles(id,organization_id,full_name,email,phone,brokerage)";
async function readSetupBooking(bookingId: string, organizationId: string) {
  const { data, error } = await getServiceSupabase()
    .from("bookings")
    .select(setupColumns)
    .eq("id", bookingId)
    .eq("organization_id", organizationId)
    .single<BookingForIGuideCreateRow>();
  if (
    error ||
    !data ||
    !data.properties ||
    data.status === "cancelled" ||
    data.iguide_id ||
    data.iguide_portal_id ||
    (data.profiles &&
      (data.owner_id !== data.profiles.id || data.profiles.organization_id !== organizationId))
  )
    return null;
  const address = addressFor(data.properties, data.unit_number);
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        organizationId,
        data.id,
        data.owner_id,
        data.property_id,
        data.lifecycle_version,
        address,
        data.profiles?.email,
      ]),
    )
    .digest("hex");
  return { booking: data, address, revision };
}

export async function loadIGuideSetup(
  bookingId: string,
): Promise<{ ok: true; setup: Setup } | { ok: false; error: string }> {
  const admin = await requireAdminForBooking(bookingId);
  const source = admin && (await readSetupBooking(bookingId, admin.organizationId));
  if (!admin || !source)
    return {
      ok: false,
      error: "This booking is unavailable or already linked. Reload to check its tour.",
    };
  const { booking, address, revision } = source;
  const { organizationId } = admin;
  const profile = booking.profiles;
  // Query just the small preset on the most recent opted-in job. Never send the
  // provider receipt or credentials to a browser, even for an active transfer.
  const [saved, banners] = await Promise.all([
    profile
      ? getServiceSupabase()
          .from("iguide_jobs")
          .select("preset:raw_create_response->pbmPreferencesV1")
          .eq("organization_id", organizationId)
          .eq("raw_create_response->pbmPreferencesV1->>ownerId", profile.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle<{ preset: unknown }>()
      : Promise.resolve({ data: null, error: null }),
    listIGuideBanners({ organizationId }).catch(() => null),
  ]);
  const previous = savedDefaults(saved.data?.preset);
  const email = profile?.email ?? "";
  const choice = chooseBanner(banners, email, previous);
  const initial = { ...defaultForm(address), ...previous, bannerId: choice.id };
  // If the saved choice can't be retrieved, show the access decision explicitly.
  if (saved.error) initial.protected = true;
  return {
    ok: true,
    setup: {
      revision,
      name: profile?.full_name || email || "No realtor assigned",
      email,
      brokerage: profile?.brokerage ?? "",
      phone: profile?.phone ?? "",
      initial,
      banners: banners ?? [],
      branding: choice.reason,
      preference: saved.error ? "unavailable" : previous ? "saved" : "new",
      canRemember: !!profile && !saved.error,
    },
  };
}

export async function listIGuideTeam(bookingId: string) {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return null;
  return listIGuidePeople({ organizationId: admin.organizationId }).catch(() => null);
}

export async function createIGuideForBooking(
  bookingId: string,
  order: Order,
): Promise<ActionResult & { iguideId?: string; portalId?: string; workOrderId?: string | null }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const service = getServiceSupabase();
  const source = await readSetupBooking(bookingId, admin.organizationId);
  if (!source || order?.confirmed !== true || order.revision !== source.revision)
    return {
      ok: false,
      error: "Review this booking again. Its address, realtor or link may have changed.",
    };
  const { booking } = source;
  const checked = validateSetup(order.values);
  if (!checked.ok) return checked;
  const input = checked.payload;
  if (order.values.remember && !booking.profiles)
    return { ok: false, error: "Choose a realtor before saving preferences." };
  if (input.defaultView?.bannerId) {
    const banners = await listIGuideBanners({ organizationId: admin.organizationId }).catch(
      () => null,
    );
    const banner = banners?.find((b) => b.id === input.defaultView?.bannerId);
    if (!banner || JSON.stringify(banner) !== JSON.stringify(order.banner))
      return {
        ok: false,
        error: "Reopen setup to check this banner. It changed or is no longer available.",
      };
  }

  const webhookConfig = await buildIGuideWebhookConfig(admin.organizationId);
  if (!webhookConfig.ok) {
    return { ok: false, error: webhookConfig.error };
  }

  // Operator permissions, banner lookup and hook configuration can take time.
  const latest = await readSetupBooking(bookingId, admin.organizationId);
  if (!latest || latest.revision !== source.revision)
    return { ok: false, error: "Booking changed. Reopen setup and verify the property." };

  // The unique booking_id constraint wins before any external effect. A lost
  // create response needs review, never a second tour from a blind retry.
  const claimId = crypto.randomUUID();
  const { error: claimError } = await service.from("iguide_jobs").insert({
    id: claimId,
    organization_id: admin.organizationId,
    booking_id: booking.id,
    property_id: booking.property_id,
    iguide_id: "pending:" + claimId,
    status: "creating",
    match_source: "booking_created",
  });
  if (claimError)
    return {
      ok: false,
      error: "Check the existing iGUIDE job for this booking before creating another.",
    };

  const result = await createIGuideInPortal(
    { ...input, webhooks: webhookConfig.webhooks },
    { organizationId: admin.organizationId },
  );

  if (!result.ok || !result.data?.id || parseIGuidePortalId(result.data.id) !== result.data.id) {
    const rejected = [400, 401, 403, 422].includes(result.status);
    const pending = service.from("iguide_jobs");
    if (rejected) {
      // Only release our own unlinked placeholder on a definite rejection.
      await pending
        .delete()
        .eq("organization_id", admin.organizationId)
        .eq("id", claimId)
        .eq("status", "creating")
        .eq("iguide_id", "pending:" + claimId);
    } else {
      await pending
        .update({ status: "needs_review" })
        .eq("organization_id", admin.organizationId)
        .eq("id", claimId)
        .eq("status", "creating");
    }
    return {
      ok: false,
      error: rejected
        ? "iGUIDE rejected this setup. Check the address, package, access settings and API permissions."
        : "Creation unconfirmed. Check your iGUIDE portal before trying again.",
    };
  }

  const { id, alias, workOrderId, defaultViewId } = result.data;
  const recorded = await recordIGuideCreateJob({
    claimId,
    organizationId: admin.organizationId,
    bookingId: booking.id,
    propertyId: booking.property_id,
    iguideId: id,
    alias,
    workOrderId,
    defaultViewId,
    rawCreateResponse: {
      id,
      alias,
      workOrderId,
      defaultViewId,
      pbmPackage: input.type,
      pbmAddress: formatAddress(order.values.address),
      ...(order.values.remember
        ? { pbmPreferencesV1: { ownerId: booking.owner_id, ...preferences(order.values) } }
        : {}),
    },
  });
  if (!recorded.ok)
    return {
      ok: false,
      error: "iGUIDE created a tour but its reference could not be confirmed. Check the portal.",
    };
  const { error: updateErr, data: linked } = await service
    .from("bookings")
    .update({ iguide_portal_id: id, iguide_id: alias ?? null })
    .eq("id", booking.id)
    .eq("organization_id", admin.organizationId)
    .eq("property_id", booking.property_id)
    .eq("owner_id", booking.owner_id)
    .eq("lifecycle_version", booking.lifecycle_version)
    .neq("status", "cancelled")
    .is("iguide_portal_id", null)
    .is("iguide_id", null)
    .select("id")
    .maybeSingle();
  if (updateErr || !linked)
    return {
      ok: false,
      error: "Tour created but the booking changed. Review the link before uploading.",
    };

  revalidatePath(`/admin/bookings/${bookingId}`);
  return {
    ok: true,
    iguideId: result.data.alias,
    portalId: result.data.id,
    workOrderId: result.data.workOrderId ?? null,
  };
}

async function buildIGuideWebhookConfig(organizationId: string): Promise<
  | {
      ok: true;
      webhooks: Array<{
        event: "*";
        url: string;
      }>;
    }
  | { ok: false; error: string }
> {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  const secret = await getCredential(
    "iguide",
    "webhook_secret",
    "IGUIDE_WEBHOOK_SECRET",
    organizationId,
  );

  if (!appUrl) {
    return {
      ok: false,
      error:
        "NEXT_PUBLIC_APP_URL is required before creating iGUIDEs from the app so iGUIDE knows where to send webhooks.",
    };
  }
  if (!secret) {
    return {
      ok: false,
      error:
        "iGUIDE webhook secret is missing. Add it in Integrations or set IGUIDE_WEBHOOK_SECRET before creating iGUIDEs from the app.",
    };
  }

  const webhookUrl = new URL("/api/integrations/iguide/webhook", appUrl);
  webhookUrl.searchParams.set("secret", normalizeWebhookSecret(secret));

  return {
    ok: true,
    webhooks: [
      {
        event: "*",
        url: webhookUrl.toString(),
      },
    ],
  };
}

function normalizeWebhookSecret(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    return url.searchParams.get("secret")?.trim() || trimmed;
  } catch {
    return trimmed;
  }
}

// ---------------------------------------------------------------------------
// QuickBooks invoicing (Phase 7)
// ---------------------------------------------------------------------------

export async function createInvoice(
  bookingId: string,
): Promise<
  ActionResult & {
    invoiceUrl?: string;
    invoiceNumber?: string;
    totalCents?: number;
  }
> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const result = await createInvoiceForBookingId(
    bookingId,
    admin.organizationId,
  );
  revalidatePath(`/admin/bookings/${bookingId}`);
  return result;
}

async function hasUnresolvedAmbiguousQuickBooksJob(
  bookingId: string,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await getServiceSupabase()
    .from("integration_jobs")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("booking_id", bookingId)
    .eq("job_type", "quickbooks.invoice.create")
    .eq("status", "dead_letter")
    .is("reconciled_at", null)
    .in("last_error_code", [
      "ambiguous_provider_result",
      "lease_expired_ambiguous",
      "local_persistence_failed",
      "unsafe_retryable_status",
    ])
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (error) {
    console.warn("[qbo.invoice] ambiguous outbox guard failed closed");
    return true;
  }
  return Boolean(data);
}

/**
 * Load the booking fields QuickBooks needs and create the invoice.
 *
 * Shared by the manual "Create invoice" button and the automatic
 * on-delivery flow so both paths use identical guards. Idempotent —
 * createInvoiceForBooking short-circuits (returning the existing URL)
 * if the booking already has an invoice.
 */
async function createInvoiceForBookingId(
  bookingId: string,
  organizationId: string,
): Promise<
  ActionResult & {
    invoiceUrl?: string;
    invoiceNumber?: string;
    totalCents?: number;
  }
> {
  if(!await requestInvoiceForBooking(organizationId,bookingId)) return {ok:false,error:'Billing intent could not be saved; manual follow-up required.'};
  if (await hasUnresolvedAmbiguousQuickBooksJob(bookingId, organizationId)) {
    return {
      ok: false,
      error:
        "QuickBooks has an unresolved ambiguous outbox result. Reconcile it in Integration jobs before creating an invoice.",
    };
  }

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select(
      "id, services, add_ons, property_id, owner_id, properties(street_address, city, postal_code), profiles(email, full_name, phone, brokerage)",
    )
    .eq("id", bookingId)
    .eq("organization_id", organizationId)
    .single<BookingForInvoiceRow>();

  if (error || !booking) return { ok: false, error: "Booking not found." };
  if (!booking.profiles) {
    return { ok: false, error: "Booking has no realtor — can't invoice." };
  }
  if (!booking.properties) {
    return { ok: false, error: "Booking has no property — can't invoice." };
  }

  const result = await createInvoiceForBooking({
    bookingId: booking.id,
    services: booking.services,
    addOns: booking.add_ons,
    realtor: booking.profiles,
    property: booking.properties,
  });

  if (!result.ok) return { ok: false, error: "Could not create the invoice." };
  return {
    ok: true,
    invoiceUrl: result.invoiceUrl,
    invoiceNumber: result.invoiceNumber,
    totalCents: result.totalCents,
  };
}

export async function adoptInvoice(bookingId:string,invoiceId:string,note:string):Promise<ActionResult> {
  const admin=await requireAdminForBooking(bookingId);
  if(!admin) return {ok:false,error:'Booking not found.'};
  const result=await adoptInvoiceForBooking(admin.organizationId,bookingId,admin.userId,invoiceId,note);
  revalidatePath(`/admin/bookings/${bookingId}`);
  return result;
}

export async function refreshInvoice(
  bookingId: string,
): Promise<ActionResult & { status?: string }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const result = await refreshInvoiceInQBO(bookingId);
  if (!result.ok) return { ok: false, error: "Could not refresh the invoice." };
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true, status: result.status };
}

// ---------------------------------------------------------------------------
// Fotello (Phase 5)
// ---------------------------------------------------------------------------

export async function saveFotelloListingId(
  bookingId: string,
  rawInput: string,
): Promise<ActionResult & { listingId?: string | null }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const trimmed = extractFotelloListingId(rawInput);
  const listingId = trimmed === "" ? null : trimmed;
  // Fotello listing ids are Firebase-style strings; we don't enforce a
  // format beyond "not whitespace" — the API will reject bad ids when
  // we use them, and surfacing that error is fine.

  const service = getServiceSupabase();
  const { error } = await service
    .from("bookings")
    .update({ fotello_listing_id: listingId })
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId);

  if (error) return { ok: false, error: "Could not complete this action." };
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true, listingId };
}

const FOTELLO_DELIVERY_LINKS = [
  {
    field: "listing_share_url",
    kind: "listing_share",
    label: "Fotello listing share link",
    type: "photo_gallery",
  },
  {
    field: "branded_property_website_url",
    kind: "branded_property_website",
    label: "Fotello branded property website",
    type: "virtual_tour",
  },
  {
    field: "unbranded_property_website_url",
    kind: "unbranded_property_website",
    label: "Fotello unbranded property website",
    type: "virtual_tour",
  },
] as const;

export async function saveFotelloDeliveryLinks(
  bookingId: string,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select("id, property_id, fotello_listing_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<{
      id: string;
      property_id: string;
      fotello_listing_id: string | null;
    }>();

  if (error || !booking) return { ok: false, error: "Booking not found." };

  const rows = [];
  for (const link of FOTELLO_DELIVERY_LINKS) {
    const rawUrl = ((formData.get(link.field) as string | null) ?? "").trim();
    if (!rawUrl) continue;

    const urlError = validateHttpsUrl(rawUrl);
    if (urlError) return { ok: false, error: `${link.label}: ${urlError}` };

    rows.push({
      booking_id: booking.id,
      property_id: booking.property_id,
      type: link.type as DeliverableType,
      source: "fotello" as const,
      external_id: `${booking.id}:${link.kind}`,
      url: rawUrl,
      embed_html: null,
      thumbnail_url: null,
      metadata: {
        delivery_kind: link.kind,
        delivery_label: link.label,
        fotello_listing_id: booking.fotello_listing_id,
        last_synced_at: new Date().toISOString(),
      },
      ready_at: new Date().toISOString(),
    });
  }

  const externalIds = FOTELLO_DELIVERY_LINKS.map(
    (link) => `${booking.id}:${link.kind}`,
  );
  const { error: deleteError } = await service
    .from("deliverables")
    .delete()
    .eq("booking_id", booking.id)
    .eq("source", "fotello")
    .in("external_id", externalIds);
  if (deleteError) {
    return { ok: false, error: "Could not replace provider delivery links." };
  }

  if (rows.length > 0) {
    const { error: insertError } = await service
      .from("deliverables")
      .insert(rows);
    if (insertError) {
      return { ok: false, error: "Could not save provider delivery links." };
    }
  }

  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

function validateHttpsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" ? null : "URL must start with https://.";
  } catch {
    return "URL doesn't look valid.";
  }
}

function extractFotelloListingId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";

  try {
    const url = new URL(trimmed);
    const segments = url.pathname.split("/").filter(Boolean);
    const listingIndex = segments.findIndex((segment) => segment === "listings");
    if (listingIndex >= 0 && segments[listingIndex + 1]) {
      return segments[listingIndex + 1];
    }
  } catch {
    // Not a URL; treat it as the ID itself.
  }

  return trimmed;
}

export async function prepareFotelloUpload(
  bookingId: string,
  filenames: string[],
): Promise<
  ActionResult & {
    listingId?: string;
    uploads?: Array<{ id: string; url: string; expires: string }>;
  }
> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const cleanFilenames = filenames
    .map((filename) => filename.trim())
    .filter(Boolean)
    .slice(0, 100);
  if (cleanFilenames.length === 0) {
    return { ok: false, error: "Pick at least one photo." };
  }

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select("id, property_id, fotello_listing_id, properties(street_address, city)")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<BookingFotelloRow>();

  if (error || !booking) return { ok: false, error: "Booking not found." };

  try {
    let listingId = booking.fotello_listing_id;
    if (!listingId) {
      const listing = await createListing(
        fotelloListingName(booking),
        admin.organizationId,
      );
      listingId = listing.id;
      const { error: updateError } = await service
        .from("bookings")
        .update({ fotello_listing_id: listingId })
        .eq("id", booking.id)
        .eq("organization_id", admin.organizationId);
      if (updateError) return { ok: false, error: "Could not save the provider link." };
    }

    const uploads = await Promise.all(
      cleanFilenames.map((filename) =>
        createUpload(filename, admin.organizationId),
      ),
    );
    revalidatePath(`/admin/bookings/${bookingId}`);
    return {
      ok: true,
      listingId,
      uploads: uploads.map((upload) => ({
        id: upload.id,
        url: upload.url,
        expires: upload.expires,
      })),
    };
  } catch {
    return {
      ok: false,
      error: "Fotello could not prepare uploads.",
    };
  }
}

export async function startFotelloEnhance(
  bookingId: string,
  uploadIds: string[],
  listingId: string,
): Promise<ActionResult & { enhanceId?: string; status?: string }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };

  const cleanUploadIds = uploadIds.map((id) => id.trim()).filter(Boolean);
  const cleanListingId = listingId.trim();
  if (cleanUploadIds.length === 0) {
    return { ok: false, error: "No Fotello upload IDs were provided." };
  }
  if (!cleanListingId) {
    return { ok: false, error: "Missing Fotello listing ID." };
  }

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select("id, property_id, fotello_listing_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<{
      id: string;
      property_id: string;
      fotello_listing_id: string | null;
    }>();

  if (error || !booking) return { ok: false, error: "Booking not found." };
  if (booking.fotello_listing_id !== cleanListingId) {
    const { error: updateError } = await service
      .from("bookings")
      .update({ fotello_listing_id: cleanListingId })
      .eq("id", booking.id)
      .eq("organization_id", admin.organizationId);
    if (updateError) return { ok: false, error: "Could not save the provider link." };
  }

  try {
    const enhance = await createEnhance(
      {
        uploadIds: cleanUploadIds,
        listingId: cleanListingId,
      },
      admin.organizationId,
    );
    const result = await syncEnhance({
      enhanceId: enhance.id,
      organizationId: admin.organizationId,
      booking: {
        id: booking.id,
        property_id: booking.property_id,
        fotello_listing_id: cleanListingId,
      },
    });

    revalidatePath(`/admin/bookings/${bookingId}`);
    if (!result.ok) {
      return { ok: false, error: "Fotello could not synchronize this enhance." };
    }
    return { ok: true, enhanceId: enhance.id, status: result.status };
  } catch {
    return {
      ok: false,
      error: "Fotello could not start enhance.",
    };
  }
}

/**
 * Track (or refresh) a Fotello enhance against the booking. If the
 * enhance is already `completed`, the sync run will upsert a
 * photo_gallery deliverable immediately. If it's in progress, we still
 * write a placeholder row so the admin can see it pending; the next
 * refresh will flip it to ready.
 */
export async function trackFotelloEnhance(
  bookingId: string,
  enhanceId: string,
  shotType: FotelloShotType,
): Promise<ActionResult & { status?: string }> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const trimmed = enhanceId.trim();
  if (!trimmed) return { ok: false, error: "Enhance ID is required." };

  const service = getServiceSupabase();
  const { data: booking, error } = await service
    .from("bookings")
    .select("id, property_id, fotello_listing_id")
    .eq("id", bookingId)
    .eq("organization_id", admin.organizationId)
    .single<{
      id: string;
      property_id: string;
      fotello_listing_id: string | null;
    }>();

  if (error || !booking) return { ok: false, error: "Booking not found." };

  const result = await syncEnhance({
    enhanceId: trimmed,
    organizationId: admin.organizationId,
    booking,
    shotType,
  });

  revalidatePath(`/admin/bookings/${bookingId}`);
  if (!result.ok) {
    return { ok: false, error: "Fotello could not synchronize this enhance." };
  }
  return { ok: true, status: result.status };
}

function fotelloListingName(booking: BookingFotelloRow): string {
  const address = [
    booking.properties?.street_address,
    booking.properties?.city,
  ]
    .filter(Boolean)
    .join(", ");
  return address || `Booking ${booking.id}`;
}

/** Untrack (delete) a Fotello-sourced deliverable row. */
export async function untrackFotelloEnhance(
  bookingId: string,
  deliverableId: string,
): Promise<ActionResult> {
  const admin = await requireAdminForBooking(bookingId);
  if (!admin) return { ok: false, error: "Booking not found." };
  const service = getServiceSupabase();
  const { error } = await service
    .from("deliverables")
    .delete()
    .eq("id", deliverableId)
    .eq("booking_id", bookingId)
    .eq("source", "fotello");
  if (error) return { ok: false, error: "Could not complete this action." };
  revalidatePath(`/admin/bookings/${bookingId}`);
  return { ok: true };
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

function parseOptionalInt(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : null;
}

function catalogRows(catalog: Catalog): CatalogItemRow[] {
  return [...catalog.bundles, ...catalog.aLaCarte, ...catalog.addons];
}


async function sendConfirmationForExistingBookingBestEffort(
  bookingId: string,
): Promise<boolean> {
  try {
    const admin = await requireAdminForBooking(bookingId);
    if (!admin) return false;

    const service = getServiceSupabase();
    const { data: booking, error } = await service
      .from("bookings")
      .select(
        "id, organization_id, scheduled_at, services, suppress_realtor_notifications, properties(street_address), profiles(email, full_name, delivery_cc_emails)",
      )
      .eq("id", bookingId)
      .eq("organization_id", admin.organizationId)
      .single<{
        id: string;
        organization_id: string;
        scheduled_at: string | null;
        services: string[];
        suppress_realtor_notifications: boolean;
        properties: { street_address: string } | null;
        profiles: {
          email: string;
          full_name: string | null;
          delivery_cc_emails: string[] | null;
        } | null;
      }>();

    if (
      error ||
      booking?.suppress_realtor_notifications ||
      !booking?.profiles?.email ||
      !booking.properties
    )
      return false;

    return await sendBookingConfirmationEmailBestEffort({
      bookingId: booking.id,
      organizationId: booking.organization_id,
      email: booking.profiles.email,
      ccEmails: booking.profiles.delivery_cc_emails ?? [],
      contactName: booking.profiles.full_name ?? booking.profiles.email,
    });
  } catch {
    console.warn("[booking-edit] confirmation resend failed");
    return false;
  }
}

async function sendBookingConfirmationEmailBestEffort(args: {
  bookingId: string;
  organizationId: string;
  email: string;
  ccEmails: string[];
  contactName: string;
}): Promise<boolean> {
  const routes = process.env.REALTOR_COMMUNICATION_PREFERENCES === "1"
    ? await (await import("@/lib/realtors/email-routes")).bookingRoutes(args.organizationId, args.bookingId)
    : null;
  const recipient = routes?.booking ?? args.email;
  const alternate = recipient.toLowerCase() !== args.email.toLowerCase();
  const service = getServiceSupabase();
  const appUrl = safeEmailAppUrl(process.env.NEXT_PUBLIC_APP_URL);
  const emailSettings = await getOrganizationEmailSettings(args.organizationId);
  const [{ data: booking, error: bookingError }, { data: lineItems }] =
    await Promise.all([
      service
        .from("bookings")
        .select(
          "scheduled_at, scheduled_ends_at, basement_duration_minutes, services, add_ons, unit_number, quickbooks_invoice_url, properties(street_address, city, postal_code)",
        )
        .eq("organization_id", args.organizationId)
        .eq("id", args.bookingId)
        .single<{
          scheduled_at: string | null;
          scheduled_ends_at: string | null;
          services: string[];
          add_ons: string[];
          unit_number: string | null;
          quickbooks_invoice_url: string | null;
          properties: {
            street_address: string;
            city: string | null;
            postal_code: string | null;
          } | null;
        }>(),
      service
        .from("booking_line_items")
        .select("item_name, item_kind")
        .eq("booking_id", args.bookingId)
        .returns<
          Array<{
            item_name: string;
            item_kind: "bundle" | "a_la_carte" | "addon";
          }>
        >(),
    ]);
  if (bookingError || !booking?.properties) {
    console.warn("[booking-edit] confirmation booking lookup failed");
    return false;
  }

  const streetAddress = booking.unit_number
    ? `${booking.properties.street_address}, Unit ${booking.unit_number}`
    : booking.properties.street_address;
  const services = lineItems?.length
    ? lineItems
        .filter((item) => item.item_kind !== "addon")
        .map((item) => item.item_name)
    : booking.services;
  const addOns = lineItems?.length
    ? lineItems
        .filter((item) => item.item_kind === "addon")
        .map((item) => item.item_name)
    : booking.add_ons;
  let portalLink = appUrl ? new URL("/portal", appUrl).toString() : "";
  let manageLink: string | null = null;
  if (appUrl && !alternate) {
    try {
      manageLink = new URL(
        `/book/manage/${createManageToken(args.bookingId)}`,
        appUrl,
      ).toString();
    } catch {
      console.warn("[booking-edit] confirmation manage link failed");
    }
  }
  let usedFallbackLink = false;

  if (appUrl && !alternate) {
    const redirectTo = new URL("/auth/callback", appUrl);
    redirectTo.searchParams.set("next", "/portal");
    try {
      const { data, error } = await service.auth.admin.generateLink({
        type: "magiclink",
        email: args.email,
        options: { redirectTo: redirectTo.toString() },
      });
      if (error || !data?.properties?.action_link) {
        const fallback = new URL("/auth/sign-in", appUrl);
        fallback.searchParams.set("audience", "realtor");
        fallback.searchParams.set("next", "/portal");
        portalLink = fallback.toString();
        usedFallbackLink = true;
      } else {
        portalLink = data.properties.action_link;
      }
    } catch {
      console.warn("[booking-edit] confirmation magic link failed");
      const fallback = new URL("/auth/sign-in", appUrl);
      fallback.searchParams.set("audience", "realtor");
      fallback.searchParams.set("next", "/portal");
      portalLink = fallback.toString();
      usedFallbackLink = true;
    }
  }

  const startAt = booking.scheduled_at ? new Date(booking.scheduled_at) : null;
  const endAt = booking.scheduled_ends_at
    ? new Date(booking.scheduled_ends_at)
    : null;
  const fullAddress = [
    streetAddress,
    booking.properties.city,
    booking.properties.postal_code,
  ]
    .filter(Boolean)
    .join(", ");
  const googleCalendarLink =
    startAt && endAt
      ? bookingGoogleCalendarLink({
          title: `${emailSettings.organizationName} — media shoot`,
          start: startAt,
          end: endAt,
          location: fullAddress,
          details: `Services: ${services.join(", ")}${addOns.length ? `\nAdd-ons: ${addOns.join(", ")}` : ""}`,
        })
      : null;
  const calendarDownloadLink =
    appUrl && startAt && endAt
      ? bookingIcsCalendarLink(appUrl, {
          start: startAt,
          end: endAt,
          address: fullAddress,
          services: [...services, ...addOns].join(", "),
          organizationName: emailSettings.organizationName,
        })
      : null;

  const mail = shootConfirmedEmail({
    contactName: args.contactName,
    streetAddress,
    city: booking.properties.city,
    scheduledAt: booking.scheduled_at,
    scheduledEndsAt: booking.scheduled_ends_at,
    services,
    addOns,
    portalLink,
    manageLink,
    googleCalendarLink,
    calendarDownloadLink,
    invoiceLink: routes ? null : booking.quickbooks_invoice_url,
    companyName: emailSettings.organizationName,
  });
  const ccRecipients = process.env.REALTOR_COMMUNICATION_PREFERENCES === "1" ? [] : uniqueEmails(args.ccEmails).filter(
    (email) => email.toLowerCase() !== args.email.toLowerCase(),
  );

  const result = await sendEmail({
    to: recipient,
    ...(ccRecipients.length > 0 ? { cc: ccRecipients } : {}),
    subject: mail.subject,
    html: mail.html,
    organizationId: args.organizationId,
    replyTo: emailSettings.replyToEmail ?? undefined,
  });

  const sentAt = new Date().toISOString();
  const status: "sent" | "skipped" | "failed" = result.ok
    ? result.skipped
      ? "skipped"
      : "sent"
    : "failed";
  const notificationRows = [recipient, ...ccRecipients].map(
    (recipientEmail) => ({
      booking_id: args.bookingId,
      kind: "shoot_confirmed",
      recipient_email: recipientEmail,
      status,
      provider_message_id: result.id ?? null,
      error: result.ok ? null : "Email delivery failed.",
      metadata: {
        resentFromAdminEdit: true,
        usedFallbackLink,
        emailSkipped: Boolean(result.skipped),
      },
      sent_at: sentAt,
    }),
  );

  const { error } = await service
    .from("booking_notifications")
    .upsert(notificationRows, {
      onConflict: "booking_id,kind,recipient_email",
    });
  if (error && error.code !== "23505") {
    console.warn("[booking-edit] confirmation notification log failed");
  }
  if (!result.ok) {
    console.warn("[booking-edit] confirmation send failed");
  }
  return result.ok && !result.skipped;
}

async function syncGoogleCalendarEventBestEffort(args: {
  organizationId: string;
  bookingId: string;
}): Promise<boolean> {
  try {
    const result = await syncStoredBookingGoogleCalendarEvent({
      organizationId: args.organizationId,
      bookingId: args.bookingId,
    });
    return result.ok;
  } catch {
    console.warn("[booking-edit] google calendar sync failed");
    return false;
  }
}

function safeEmailAppUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
