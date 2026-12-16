import { bookingDurationMinutes } from "@/lib/booking/quote";
import { readPublicWizardState, loadPrivateWizardState } from "@/lib/booking/wizard-draft";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { needsCartReview } from "@/lib/booking/catalog-rules";
import { getActiveCatalog } from "@/lib/booking/catalog";
import { formatSlotLabel, loadSlotsForNextDays } from "@/lib/booking/slot-display";
import { requiresCustomerBookingNotice } from "@/lib/booking/notice-settings";
import {
  parseWizardState,
  serializeWizardState,
  stepCompleteness,
} from "@/lib/booking/wizard-state";
import { resolvePublicBookingOrganization } from "@/lib/organizations/public-booking";

import BookingTotalBar from "../_components/BookingTotalBar";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import BookingBrandHeader, {
  BookingBrandFrame,
} from "../_components/BookingBrandHeader";
import Stepper from "../_components/Stepper";
import CalendarPicker from "./CalendarPicker";

export const metadata: Metadata = {
  title: "Book a shoot · pick a time",
};
export const dynamic = "force-dynamic";

export default async function BookStep3Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const state = readPublicWizardState(await searchParams, "/book/schedule");
  const organization = await resolvePublicBookingOrganization(
    state.organizationSlug,
  );
  if (!organization) notFound();
  const scopedState = await loadPrivateWizardState({ ...state, organizationSlug: organization.slug }, organization.id);
  const c = stepCompleteness(scopedState);
  if (!c.step1) redirect(`/book?${serializeForRedirect(scopedState)}`);
  if (!c.step2) redirect(`/book/property?${serializeForRedirect(scopedState)}`);

  // Compute slot duration from selected items (same logic as the
  // unified action) so the grid only shows times that fit.
  // Start the studio notice lookup alongside the catalog. Availability uses
  // the same request-scoped read when computing the earliest opening.
  const [catalog, noticeRequired] = await Promise.all([
    getActiveCatalog({ organizationId: organization.id }),
    requiresCustomerBookingNotice(organization.id),
  ]);
  if (needsCartReview(catalog, scopedState)) {
    const review = serializeWizardState({ ...scopedState, slot: null });
    review.set("selection_notice", "addon_changed");
    redirect(`/book?${review.toString()}`);
  }
  const bySlug = new Map<string, (typeof catalog.bundles)[number]>();
  for (const r of catalog.bundles) bySlug.set(r.slug, r);
  for (const r of catalog.aLaCarte) bySlug.set(r.slug, r);
  for (const r of catalog.addons) bySlug.set(r.slug, r);

  const duration = bookingDurationMinutes(
    scopedState.services.reduce(
      (n, s) => n + (bySlug.get(s)?.duration_minutes ?? 0),
      0,
    ) +
      scopedState.addOns.reduce(
        (n, s) => n + (bySlug.get(s)?.duration_minutes ?? 0),
        0,
      ),
    scopedState.includeBasement,
  );

  const daysOfSlots = await loadSlotsForNextDays(duration, 28, {
    organizationId: organization.id,
  });
  const selectedSlot = daysOfSlots.some((day) => day.slots.some((slot) => slot.start === scopedState.slot))
    ? scopedState.slot : null;

  return (
    <BookingBrandFrame organization={organization}>
      <BookingBrandHeader organization={organization} compact />
      <Stepper current={3} state={{ ...scopedState, slot: selectedSlot }} />

      <section className="pbm-step-title">
        {organization.id === DEFAULT_ORGANIZATION_ID ? <>
          <h2>When works for you?</h2>
          <h1>Date <em>&amp; time</em></h1>
        </> : <h1 className="text-lg font-semibold text-realtor-text md:text-xl">When works for you?</h1>}
        <p className="mt-1 text-sm text-realtor-muted">
          A dot marks a day with openings. Pick a day to see the times, then
          choose a time to continue.
        </p>
        {noticeRequired ? <p className="mt-2 text-sm text-realtor-muted">
          Please book at least 24 hours ahead. Times are shown in Eastern Time.
          {" "}{organization.contactEmail ? <a className="font-semibold underline" href={`mailto:${organization.contactEmail}`}>Contact the studio</a> : "Contact the studio"} if you need an earlier appointment.
        </p> : null}
      </section>

      <CalendarPicker
        daysOfSlots={daysOfSlots}
        selectedSlot={selectedSlot}
        contactEmail={organization.contactEmail}
      />

      {selectedSlot ? (
        <p className="text-sm text-realtor-text">
          Previously selected time — {formatSlotLabel(new Date(selectedSlot))}.
          Choose another time above or continue with this one.
        </p>
      ) : null}
      <BookingTotalBar
        items={[...catalog.bundles, ...catalog.aLaCarte, ...catalog.addons].map(
          (item) => ({
            slug: item.slug,
            name: item.name,
            price_cents: item.price_cents,
            duration_minutes: item.duration_minutes,
            sqft_pricing_enabled: item.sqft_pricing_enabled,
            included_sqft: item.included_sqft,
            overage_increment_sqft: item.overage_increment_sqft,
            overage_price_cents: item.overage_price_cents,
            video_overage_threshold_sqft: item.video_overage_threshold_sqft,
            video_overage_price_cents: item.video_overage_price_cents,
          }),
        )}
        selectedSlugs={scopedState.services}
        selectedAddOnSlugs={scopedState.addOns}
        squareFootage={scopedState.squareFootage}
        includeBasement={scopedState.includeBasement}
        href={
          selectedSlot
            ? `/book/confirm?${serializeForRedirect(scopedState)}`
            : undefined
        }
        disabled={!selectedSlot}
        ctaLabel={selectedSlot ? "Keep selected time" : "Pick a time"}
      />
    </BookingBrandFrame>
  );
}

function serializeForRedirect(state: ReturnType<typeof parseWizardState>) {
  return serializeWizardState(state).toString();
}
