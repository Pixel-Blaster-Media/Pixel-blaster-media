import { readListingEdits } from "@/lib/booking/listing-edits";
import { Suspense } from "react";
import { fetchIGuideRESO } from "@/lib/integrations/iguide/client";
import { notFound } from "next/navigation";
import { deliveryBooking, readDeliveryRows, type Viewer } from "@/lib/booking/delivery-reader";
import { realtorMedia } from "@/lib/booking/realtor-media";
import { videoDownloadLink } from "@/lib/booking/dropbox-download";
import { getServerSupabase } from "@/lib/supabase/server";
import { currentFinals, currentFinalsDto } from "@/lib/media/finals/application";
import { createProductionFinalsRuntime } from "@/lib/media/finals/production";
import { resumeAvailability } from "@/lib/media/finals/resume-availability";
import type { FinalsIdentity } from "@/lib/media/finals/http";
import DeliveryView from "./DeliveryView";

async function Areas({ alias, organizationId }: { alias: string; organizationId: string }) {
  const response = await fetchIGuideRESO(alias, { organizationId }).catch(() => null);
  if (!response?.ok || !response.data) return null;
  const info = response.data;
  const areas = [
    ["Interior area", info.AboveGradeInteriorArea],
    ["Exterior area", info.AboveGradeExteriorArea],
    ["Below grade interior", info.BelowGradeInteriorArea],
    ["Below grade exterior", info.BelowGradeExteriorArea],
    ["Finished area", info.AboveGradeFinishedArea],
    ["Living area", info.LivingArea],
  ].filter((row): row is [string, number] => typeof row[1] === "number" && Number.isFinite(row[1]));
  if (!areas.length) return null;
  const format = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
  return (
    <details className="rounded-xl border border-realtor-primary/20 p-4">
      <summary className="cursor-pointer font-semibold">Measurements from iGUIDE</summary>
      <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
        {areas.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2">
            <dt>{label}</dt>
            <dd className="font-semibold">{format.format(value)} sq ft</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

async function privatePhotos(identity: FinalsIdentity, download: boolean) {
  const runtime = await createProductionFinalsRuntime(identity);
  if (!runtime) return null;
  const state = await currentFinals(runtime, identity);
  const { gallery } = currentFinalsDto(state, identity);
  if (!gallery) return null;
  const resumable =
    download && !identity.operator
      ? await resumeAvailability(runtime, identity, state).catch(() => null)
      : null;
  return { gallery, resumable };
}

export default async function ListingDelivery({
  viewer,
  bookingId,
  propertyId,
  tab,
}: {
  viewer: Viewer;
  bookingId: string;
  propertyId?: string;
  tab?: string;
}) {
  const booking = await deliveryBooking(viewer, bookingId);
  if (!booking || (propertyId && booking.property_id !== propertyId)) notFound();
  const operator = viewer.role === "admin";
  const identity = {
    actorId: viewer.userId,
    operator,
    scope: {
      bookingId,
      propertyId: booking.property_id,
      organizationId: viewer.organizationId,
    },
  };
  const download = booking.realtor_media_access === "download";
  const db = await getServerSupabase();
  const [media, website, photos, edits] = await Promise.all([
    readDeliveryRows(booking),
    download
      ? db
          .from("listing_websites")
          .select("slug,booking_id")
          .eq("organization_id", viewer.organizationId)
          .eq("property_id", booking.property_id)
          .eq("is_published", true)
          .maybeSingle<{ slug: string; booking_id: string | null }>()
      : null,
    privatePhotos(identity, download).catch(() => false as const),
    readListingEdits(booking).catch(() => null),
  ]);
  const slug = website?.data?.booking_id === bookingId ? website.data.slug : null;
  const gallery = photos ? photos.gallery : null;
  // Never fall back to an unedited provider gallery on an approval lookup
  // failure. Independent website and delivered package links stay available.
  const assets = realtorMedia(edits ? media.data ?? [] : [], booking, gallery?.downloads ?? [], slug, edits ?? []);
  for (const video of assets.videos) {
    if (video.downloadUrl) video.downloadUrl = videoDownloadLink(video);
  }
  const items = (gallery?.items ?? []).map((item) =>
    operator && !download ? { ...item, url: item.url + "&preview=1" } : item,
  );
  return (
    <>
      {(media.error || website?.error || photos === false || !edits) && (
        <p role="alert" className="mb-4 rounded-xl border border-amber-200 p-4 text-sm">
          Some files couldn’t be loaded. Refresh the listing to try again.
        </p>
      )}
      <DeliveryView
        key={[booking.id, gallery?.releaseId, download, booking.allow_staging_requests].join(":")}
        bookingId={booking.id}
        propertyId={booking.property_id}
        address={[booking.unit_number && "Unit "+booking.unit_number,booking.properties.street_address].filter(Boolean).join(" · ")}
        location={[booking.properties.city, booking.properties.postal_code].filter(Boolean).join(" ")}
        media={assets}
        measurements={
          booking.iguide_id &&
          (assets.floors.feet.length ||
            assets.floors.metres.length ||
            (assets.embed && assets.pdfs.length)) ? (
            <Suspense fallback={null}>
              <Areas alias={booking.iguide_id} organizationId={viewer.organizationId} />
            </Suspense>
          ) : null
        }
        items={items}
        releaseId={gallery?.releaseId}
        requests={booking.allow_staging_requests}
        preview={operator}
        tab={tab}
        resumable={photos ? photos.resumable : null}
      />
    </>
  );
}
