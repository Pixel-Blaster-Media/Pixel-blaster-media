import { bookingDurationMinutes, overageSummary } from "@/lib/booking/quote";
import { readPublicWizardState, loadPrivateWizardState, loadCompletedWizardReceipt } from "@/lib/booking/wizard-draft";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getActiveCatalog, getCatalogItemPrice } from "@/lib/booking/catalog";
import {
  getSelectedServiceCapabilities,
  isCatalogAddonEligible,
} from "@/lib/booking/catalog-eligibility";
import { distinctServices } from "@/lib/booking/catalog-rules";
import { formatSlotLabel } from "@/lib/booking/slot-display";
import {
  parseWizardState,
  serializeWizardState,
  stepCompleteness,
} from "@/lib/booking/wizard-state";
import { getCurrentUser } from "@/lib/auth/current-user";
import { resolvePublicBookingOrganization } from "@/lib/organizations/public-booking";
import type { UserRole } from "@/lib/supabase/database.types";

import OrderCover from "../_editorial/OrderCover";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import BookingBrandHeader, {
  BookingBrandFrame,
} from "../_components/BookingBrandHeader";
import Stepper from "../_components/Stepper";
import ConfirmForm from "./ConfirmForm";
import ConfirmUpsellPanel from "./ConfirmUpsellPanel";

export const metadata: Metadata = {
  title: "Book a shoot · confirm",
};
export const dynamic = "force-dynamic";

interface SessionProfile {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  brokerage: string | null;
  role: UserRole;
}

export default async function BookStep4Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawSearchParams = await searchParams;
  const state = readPublicWizardState(rawSearchParams, "/book/confirm");
  const selectionNotice =
    rawSearchParams.selection_notice === "addon_changed"
      ? "An add-on was removed because it is not available with the selected services."
      : null;
  const organization = await resolvePublicBookingOrganization(
    state.organizationSlug,
  );
  if (!organization) notFound();
  const completed = await loadCompletedWizardReceipt(state.draftId, organization.id);
  if (completed) {
    return <BookingBrandFrame organization={organization}>
      <ConfirmForm requestId="" state={state} profile={null} items={[]} completedResult={completed} />
    </BookingBrandFrame>;
  }
  let scopedState = await loadPrivateWizardState({ ...state, organizationSlug: organization.slug }, organization.id);
  const c = stepCompleteness(scopedState);
  if (!c.step1) redirect(`/book?${serializeForRedirect(scopedState)}`);
  if (!c.step2) redirect(`/book/property?${serializeForRedirect(scopedState)}`);
  if (!c.step3) redirect(`/book/schedule?${serializeForRedirect(scopedState)}`);

  const [profile, catalog] = await Promise.all([
    loadSessionProfile(),
    getActiveCatalog({ organizationId: organization.id }),
  ]);

  const bySlug = new Map<string, (typeof catalog.bundles)[number]>();
  for (const r of catalog.bundles) bySlug.set(r.slug, r);
  for (const r of catalog.aLaCarte) bySlug.set(r.slug, r);
  for (const r of catalog.addons) bySlug.set(r.slug, r);

  const selectedItems = distinctServices(scopedState.services
    .map((s) => bySlug.get(s))
    .filter((x): x is NonNullable<typeof x> => Boolean(x && x.kind !== "addon"))
  );
  const selectedCapabilities = getSelectedServiceCapabilities(selectedItems);
  const selectedAddons = scopedState.addOns
    .map((s) => bySlug.get(s))
    .filter((x): x is NonNullable<typeof x> => Boolean(x && x.kind === "addon"))
    .filter((item, index, items) =>
      items.findIndex((candidate) => candidate.id === item.id) === index,
    )
    .filter((addon) =>
      isCatalogAddonEligible(addon, selectedCapabilities),
    );
  const normalizedServices = selectedItems.map((item) => item.slug);
  const normalizedAddons = selectedAddons.map((item) => item.slug);
  if (
    normalizedServices.length !== scopedState.services.length ||
    normalizedAddons.length !== scopedState.addOns.length
  ) {
    const query = serializeWizardState({
      ...scopedState,
      services: normalizedServices,
      addOns: normalizedAddons,
    });
    query.delete("slot");
    query.set("selection_notice", "addon_changed");
    redirect(`/book?${query.toString()}`);
  }
  scopedState = {
    ...scopedState,
    services: normalizedServices,
    addOns: normalizedAddons,
  };

  const pricedItems = [...selectedItems, ...selectedAddons].map((item) => ({
    item,
    price: getCatalogItemPrice(item, scopedState.squareFootage),
  }));
  const totalCents = pricedItems.reduce(
    (n, row) => n + row.price.totalPriceCents,
    0,
  );
  const duration = bookingDurationMinutes(
    selectedItems.reduce((n, i) => n + i.duration_minutes, 0) +
      selectedAddons.reduce((n, a) => n + a.duration_minutes, 0),
    scopedState.includeBasement,
  );

  const whenLabel = scopedState.slot
    ? formatSlotLabel(new Date(scopedState.slot))
    : "";
  const addressLine = [
    scopedState.streetAddress,
    scopedState.unitNumber && `Unit ${scopedState.unitNumber}`,
    scopedState.city,
    scopedState.postalCode,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <BookingBrandFrame organization={organization}>
      <ConfirmForm
        key={JSON.stringify([scopedState.draftId, organization.id, profile?.id, scopedState.slot])}
        requestId={randomUUID()}
        state={scopedState}
        profile={profile}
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
      >
        <BookingBrandHeader organization={organization} compact />
        <Stepper current={4} state={scopedState} />

        {selectionNotice ? (
          <p role="status" className="rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {selectionNotice}
          </p>
        ) : null}

        <section className="pbm-step-title">
          {organization.id === DEFAULT_ORGANIZATION_ID ? <>
            <h2>Review + confirm</h2>
            <h1>Your <em>shoot</em></h1>
          </> : <h1 className="text-lg font-semibold text-realtor-text md:text-xl">Review + confirm</h1>}
          {profile ? (
            <p className="mt-1 text-sm text-realtor-muted">
              <strong className="pbm-welcome" role="status">Welcome back{profile.fullName ? ", " + profile.fullName.split(" ")[0] : ""}!</strong>{" "}
              Signed in as{" "}
              <span className="text-realtor-text">
                {profile.fullName ?? profile.email}
              </span>
              . One click and you&apos;re booked.
            </p>
          ) : (
            <p className="mt-1 text-sm text-realtor-muted">
              Sign in to use your saved details or fill in the form below.
              We’ll verify new accounts by email before booking.
            </p>
          )}
        </section>

        {/* Summary first so customers confirm their existing choice before add-ons. */}
        <section className="pbm-review realtor-elevated-panel rounded-3xl p-4 text-sm md:p-5">
          {organization.id === DEFAULT_ORGANIZATION_ID && selectedItems.length > 0 &&
            <OrderCover slug={selectedItems[0].slug} title={selectedItems[0].name} />}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-realtor-primary/10 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-realtor-primary">
                Booking summary · Estimated total in CAD
              </p>
              <h3 className="mt-1 text-base font-semibold text-realtor-text">
                {addressLine}
              </h3>
            </div>
            <div className="rounded-2xl bg-realtor-surface-muted/70 px-4 py-3 text-right ring-1 ring-realtor-primary/10">
              <p className="text-xl font-semibold text-realtor-text">
                ${(totalCents / 100).toFixed(0)}
              </p>
              <p className="text-[11px] uppercase tracking-wider text-realtor-muted">
                ~{duration} min
              </p>
            </div>
          </div>

          <dl className="mt-4 grid gap-3">
            <Row
              label="Services"
              value={
                <span>
                  {selectedItems.map((s) => s.name).join(", ")}
                  {selectedAddons.length ? (
                    <span className="text-realtor-muted">
                      {" · "}
                      {selectedAddons.map((a) => a.name).join(", ")}
                    </span>
                  ) : null}
                </span>
              }
            />
            <Row label="Address" value={addressLine} />
            {scopedState.squareFootage != null ? (
              <Row
                label="Size"
                value={`${scopedState.squareFootage} sqft (approx.)`}
              />
            ) : null}
            {scopedState.isVacant ? (
              <Row
                label="Occupancy"
                value={
                  scopedState.isVacant === "vacant"
                    ? "Vacant"
                    : scopedState.isVacant === "partial"
                      ? "Partially occupied"
                      : "Occupied"
                }
              />
            ) : null}
            {scopedState.includeBasement != null ? (
              <Row
                label="Basement"
                value={scopedState.includeBasement ? "Include in shoot" : "Skip"}
              />
            ) : null}
            {scopedState.shotRequests.length || scopedState.shootNotes ? (
              <Row
                label="Shot notes"
                value={
                  <span className="space-y-1">
                    {scopedState.shotRequests.length ? (
                      <span className="block">
                        {scopedState.shotRequests
                          .map(formatShotRequest)
                          .join(", ")}
                      </span>
                    ) : null}
                    {scopedState.shootNotes ? (
                      <span className="block text-realtor-muted">
                        {scopedState.shootNotes}
                      </span>
                    ) : null}
                  </span>
                }
              />
            ) : null}
            <Row label="When" value={whenLabel} />
            {pricedItems.some((row) => row.price.overageCents > 0) ? (
              <Row
                label="Sqft pricing"
                value={
                  <span className="space-y-1">
                    {pricedItems
                      .filter((row) => row.price.overageCents > 0)
                      .map((row) => (
                        <span key={row.item.id} className="block">
                          {row.item.name} · {overageSummary(row.price)}
                        </span>
                      ))}
                  </span>
                }
              />
            ) : null}
          </dl>
          <p className="mt-3 border-t border-realtor-primary/10 pt-3 text-[11px] text-realtor-muted">
            Payment happens after the shoot. The invoice reflects the verified property size and services.
            {!scopedState.squareFootage ? " This estimate excludes extra square footage until size is confirmed." : null}
            {organization.slug === "pixelblastermedia" ? " Travel within about 30 km of our Hamilton service area is included. We review fees for longer trips before invoicing." : null}
          </p>
        </section>

        <ConfirmUpsellPanel
          state={scopedState}
          catalog={[...catalog.bundles, ...catalog.aLaCarte, ...catalog.addons].map(
            (item) => ({
              slug: item.slug,
              name: item.name,
              kind: item.kind,
              price_cents: item.price_cents,
              sqft_pricing_enabled: item.sqft_pricing_enabled,
              included_sqft: item.included_sqft,
              overage_increment_sqft: item.overage_increment_sqft,
              overage_price_cents: item.overage_price_cents,
              video_overage_threshold_sqft: item.video_overage_threshold_sqft,
              video_overage_price_cents: item.video_overage_price_cents,
              duration_minutes: item.duration_minutes,
              is_photo: item.is_photo,
              is_video: item.is_video,
              is_iguide: item.is_iguide,
              is_aerial: item.is_aerial,
              require_has_video: item.require_has_video,
              require_has_media: item.require_has_media,
              require_has_iguide: item.require_has_iguide,
              exclude_has_aerial: item.exclude_has_aerial,
            }),
          )}
        />
      </ConfirmForm>
    </BookingBrandFrame>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-1 rounded-2xl border border-realtor-primary/10 bg-realtor-surface/55 p-3 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[11px] uppercase tracking-wider text-realtor-muted">
        {label}
      </dt>
      <dd className="min-w-0 text-realtor-text/90">{value}</dd>
    </div>
  );
}

async function loadSessionProfile(): Promise<SessionProfile | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  return {
    id: user.userId,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    brokerage: user.brokerage,
    role: user.role,
  };
}

function serializeForRedirect(state: ReturnType<typeof parseWizardState>) {
  return serializeWizardState(state).toString();
}

function formatShotRequest(slug: string): string {
  return (
    {
      pool: "Pool / backyard",
      view: "View / exterior",
      upgrades: "Upgrades / details",
      basement: "Basement",
      mechanicals: "Mechanicals",
      neighbourhood: "Neighbourhood",
    } satisfies Record<string, string>
  )[slug] ?? slug;
}
