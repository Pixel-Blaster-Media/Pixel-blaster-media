import { readPublicWizardState, loadPrivateWizardState } from "@/lib/booking/wizard-draft";
import { distinctServices } from "@/lib/booking/catalog-rules";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import type { CatalogItemDTO } from "@/lib/booking/catalog-dto";
import { getActiveCatalogExamples } from "@/lib/booking/catalog-examples";
import {
  getSelectedServiceCapabilities,
  isCatalogAddonEligible,
} from "@/lib/booking/catalog-eligibility";
import {
  getActiveCatalog,
  type CatalogItemRow,
} from "@/lib/booking/catalog";
import { publicAIRecommendationsEnabled } from "@/lib/booking/public-ai-recommendations";
import { resolvePublicBookingOrganization } from "@/lib/organizations/public-booking";

import AIPackageRecommender from "./_components/AIPackageRecommender";
import BookingBrandHeader, {
  BookingBrandFrame,
} from "./_components/BookingBrandHeader";
import PackageAccordion from "./_components/PackageAccordion";
import Stepper from "./_components/Stepper";

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  alternates: { canonical: "https://pixelblastermedia.com/book" },
  title: "Book a shoot · pick your services",
};
export const dynamic = "force-dynamic";

export default async function BookStep1Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawSearchParams = await searchParams;
  const state = readPublicWizardState(rawSearchParams, "/book");
  const selectionNoticeRequested =
    rawSearchParams.selection_notice === "addon_changed";
  const organization = await resolvePublicBookingOrganization(
    state.organizationSlug,
  );
  if (!organization) notFound();
  const scopedState = await loadPrivateWizardState({ ...state, organizationSlug: organization.slug }, organization.id);
  const [catalog, examplesByItem] = await Promise.all([
    getActiveCatalog({ organizationId: organization.id }),
    getActiveCatalogExamples(organization.id),
  ]);

  const bundles = catalog.bundles.map((row) =>
    toDTO(row, examplesByItem.get(row.id) ?? []),
  );
  const aLaCarte = catalog.aLaCarte.map((row) =>
    toDTO(row, examplesByItem.get(row.id) ?? []),
  );
  const addons = catalog.addons.map((row) =>
    toDTO(row, examplesByItem.get(row.id) ?? []),
  );

  // Only keep slugs that exist in the live catalog so a stale URL
  // doesn't show a phantom selection.
  const bySlug = new Map([...bundles, ...aLaCarte].map(item => [item.slug, item]));
  const validAddonSlugs = new Set(addons.map((a) => a.slug));
  const selected = distinctServices(state.services.map(slug => bySlug.get(slug))
    .filter((item): item is CatalogItemDTO => Boolean(item)));
  const selectedSlugs = selected.map(item => item.slug);
  const selectedCapabilities = getSelectedServiceCapabilities(selected);
  const selectedAddOnSlugs = state.addOns.filter((slug) => {
    if (!validAddonSlugs.has(slug)) return false;
    const addon = addons.find((item) => item.slug === slug);
    return Boolean(
      addon && isCatalogAddonEligible(addon, selectedCapabilities),
    );
  });
  const selectionNotice =
    selectionNoticeRequested ||
    selectedSlugs.length !== state.services.length ||
    selectedAddOnSlugs.length !== state.addOns.length
      ? "We removed duplicate or unavailable items. Check your package and price before continuing."
      : null;

  return (
    <BookingBrandFrame organization={organization}>
      <BookingBrandHeader organization={organization} />
      <Stepper current={1} state={scopedState} />

      {selectionNotice ? (
        <p role="status" className="rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {selectionNotice}
        </p>
      ) : null}

      {publicAIRecommendationsEnabled() ? (
        <AIPackageRecommender
          bundles={bundles}
          aLaCarte={aLaCarte}
          addons={addons}
          organizationSlug={organization.slug}
          initialState={scopedState}
        />
      ) : null}

      {organization.id !== DEFAULT_ORGANIZATION_ID && <div className="space-y-1 text-sm text-realtor-muted">
        <p>Pay after the shoot. Have your portal password ready or create one and verify your email by code.</p>
        <details>
          <summary className="cursor-pointer font-semibold text-realtor-text underline underline-offset-2">How size and travel affect your estimate</summary>
          <p className="mt-1">
            We verify property size and services before invoicing.{" "}
            {organization.slug === "pixelblastermedia" ? "Travel within about 30 km of our Hamilton service area is included. We review fees for longer trips before invoicing." : null}
          </p>
        </details>
      </div>}

      <PackageAccordion
        editorial={organization.id === DEFAULT_ORGANIZATION_ID}
        key={JSON.stringify([organization.id, state.draftId, selectedSlugs, selectedAddOnSlugs])}
        bundles={bundles}
        aLaCarte={aLaCarte}
        addons={addons}
        squareFootage={scopedState.squareFootage}
        includeBasement={scopedState.includeBasement}
      />
    </BookingBrandFrame>
  );
}

function toDTO(
  r: CatalogItemRow,
  examples: CatalogItemDTO["examples"],
): CatalogItemDTO {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    duration_minutes: r.duration_minutes,
    price_cents: r.price_cents,
    sqft_pricing_enabled: r.sqft_pricing_enabled,
    included_sqft: r.included_sqft,
    overage_increment_sqft: r.overage_increment_sqft,
    overage_price_cents: r.overage_price_cents,
    video_overage_threshold_sqft: r.video_overage_threshold_sqft,
    video_overage_price_cents: r.video_overage_price_cents,
    kind: r.kind,
    is_photo: r.is_photo,
    is_video: r.is_video,
    is_iguide: r.is_iguide,
    is_aerial: r.is_aerial,
    require_has_video: r.require_has_video,
    require_has_media: r.require_has_media,
    require_has_iguide: r.require_has_iguide,
    exclude_has_aerial: r.exclude_has_aerial,
    display_order: r.display_order,
    badge: r.badge,
    highlight: r.highlight,
    ideal_for: r.ideal_for,
    examples,
  };
}
