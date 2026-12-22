import FloorPlanRenders from "@/components/media/FloorPlanRenders";
import FotelloEditor from "./FotelloEditor";
import BookingPhotoTools from "./BookingPhotoTools";
import IGuidePhotoImport from "./IGuidePhotoImport";
import BookingLightroom from "@/components/media/BookingLightroom";
import TourPreview from "@/components/media/TourPreview";
import FloorPlanPreview from "@/components/media/FloorPlanPreview";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Download, FileText, Video } from "lucide-react";
import type { ListingEdit } from "@/lib/booking/listing-edits";
import {keyedPhotos, listingPhotos} from "@/lib/booking/iguide-photo-keys";
import PhotoFinalsWorkspace from "@/components/media/PhotoFinalsWorkspace";
import type { DeliverySourceCandidate } from "@/lib/booking/delivery-source-policy";
import type { IGuidePhotoOffer, ListingMedia, MediaLink } from "@/lib/booking/listing-media";
import type { WorkspaceTabId } from "./BookingWorkspaceTabs";
import ListingGallery, { PlanGallery, ReleaseWatch } from "./ListingGallery";

function Links({ items, download = false }: { items: MediaLink[]; download?: boolean }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map(({ label, url }) => (
        <a
          key={url}
          href={url}
          rel="noopener noreferrer"
          target={download ? undefined : "_blank"}
          className="studio-secondary gap-2 text-sm hover:bg-realtor-primary/5"
        >
          {download ? <Download aria-hidden size={16} /> : null}
          {label}
          {!download ? <ArrowUpRight aria-hidden size={16} /> : null}
        </a>
      ))}
    </div>
  );
}

export default function MediaWorkflow({
  tab,
  bookingId,
  listing,
  edits = [],
  photoOffer,
  linked,
  cancelled,
  fotelloEnabled = false,
  directPhotos = false,
  photoFinalsEnabled = false,
  lightroomEnabled = false,
  renderPlans = false,
  photoDownloads = false,
  packageType,
  incumbent,
  autoHDREnabled,
  autoenhanceEnabled,
  iGuide,
  autoenhance,
  video,
  manualLinks,
  order = [],
}: {
  tab: WorkspaceTabId;
  bookingId: string;
  listing: ListingMedia;
  edits?: ListingEdit[];
  photoOffer?: IGuidePhotoOffer | null;
  linked: boolean;
  cancelled: boolean;
  fotelloEnabled?: boolean;
  directPhotos?: boolean;
  photoFinalsEnabled?: boolean;
  lightroomEnabled?: boolean;
  renderPlans?: boolean;
  photoDownloads?: boolean;
  packageType?: string | null;
  incumbent: DeliverySourceCandidate[];
  autoHDREnabled: boolean;
  autoenhanceEnabled: boolean;
  iGuide: ReactNode;
  autoenhance: ReactNode;
  video: ReactNode;
  manualLinks: ReactNode;
  order?: string[];
}) {
  const { photoLinks, floors, pdfs, videos, tours, received } = listing;
  const { photos, previewOnly } = listingPhotos(bookingId, listing, edits);
  const kind = listing.packageType ?? packageType;
  const waiting = linked && !received && !cancelled;
  const hasFloors = floors.feet.length > 0 || floors.metres.length > 0;
  const setup = !cancelled && (
    <Link
      href={"/admin/bookings/" + bookingId + "?tab=tours"}
      className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-realtor-primary hover:underline"
    >
      {linked ? "Manage iGUIDE" : "Set up iGUIDE"}
      <ArrowUpRight aria-hidden size={16} />
    </Link>
  );

  if (tab === "videos")
    return (
      <>
        {videos.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Video size={21} aria-hidden />
            <h2 className="font-semibold">Saved videos</h2>
            <Links items={videos} />
          </div>
        )}
        {video}
        {manualLinks}
      </>
    );

  if (tab === "tours")
    return (
      <>
        <ReleaseWatch waiting={waiting} />
        {tours.length > 0 ? (
          <section className="studio-panel min-w-0 space-y-4 overflow-hidden p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Virtual tour</h2>
              <Links items={tours} />
            </div>
            {listing.tourEmbed && <TourPreview src={listing.tourEmbed} share />}
            {tours.some((item) => item.label === "Unbranded tour") && (
              <p className="text-sm text-realtor-muted">Use the unbranded link when a listing service requires it.</p>
            )}
          </section>
        ) : (
          received && (
            <p className="text-sm text-realtor-muted">
              {kind === "photos"
                ? "This iGUIDE package includes photos only."
                : "No virtual tour was included."}
            </p>
          )
        )}
        {received ? (
          <details className="border border-realtor-primary/15 bg-white px-4 py-2">
            <summary className="cursor-pointer text-sm font-semibold">
              Manage iGUIDE &amp; sync again
            </summary>
            <div className="py-3">{iGuide}</div>
          </details>
        ) : (
          iGuide
        )}
        {manualLinks}
      </>
    );

  if (tab === "plans")
    return (
      <>
        <ReleaseWatch waiting={waiting} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Floor plans</h2>
          <Links items={pdfs} />
        </div>
        {renderPlans && !cancelled && <FloorPlanRenders key={bookingId} bookingId={bookingId} />}
        <FloorPlanPreview pdfs={pdfs} />
        {hasFloors ? (
          <PlanGallery floors={floors} />
        ) : (
          !pdfs.length && (
            <section className="studio-panel flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center">
              <FileText size={32} className="text-realtor-primary" aria-hidden />
              <p className="font-semibold">
                {waiting && kind !== "photos" && kind !== "radix"
                  ? "Waiting for iGUIDE"
                  : "No floor plans yet"}
              </p>
              <p className="max-w-md text-sm text-realtor-muted">
                {kind === "photos" || kind === "radix"
                  ? "This package does not include floor plans."
                  : received
                    ? "This release did not include a floor plan. You can add a link below."
                    : cancelled
                      ? "This booking was cancelled."
                      : "Available PDFs and floor images appear here when the linked iGUIDE is released."}
              </p>
              {setup}
            </section>
          )
        )}
        {manualLinks}
      </>
    );

  return (
    <>
      <ReleaseWatch waiting={waiting} />
      {directPhotos && !cancelled && (
        <BookingPhotoTools key={bookingId} bookingId={bookingId} fotello={fotelloEnabled}
          iGuideOffer={linked ? photoOffer : null}
          fotelloInGallery={edits.filter(edit => edit.source === "fotello").length}
          lightroom={lightroomEnabled && <BookingLightroom bookingId={bookingId}
            studioPhotos={photoDownloads && !listing.previewOnly ? keyedPhotos(listing.photos) : []} />} />
      )}
      {!directPhotos && !cancelled && linked && photoOffer && (
        <IGuidePhotoImport key={photoOffer.batch} bookingId={bookingId} offer={photoOffer} />
      )}
      {!cancelled && (!directPhotos || waiting) && (linked || order.some((slug) => ["blue_print","ultimate","social_media_plus","social_media_special","iguide_tour","iguide_measurements"].includes(slug))) && (
        <section className="studio-panel space-y-1 px-4 py-3 text-sm" aria-label="Shoot progress">
          <h2 className="font-semibold">
            {!linked ? "Connect this shoot to iGUIDE" : waiting ? "Waiting for iGUIDE" :
              previewOnly || !photos.length ? "Check the finished photos" : "Check the gallery order"}
          </h2>
          <p className="text-realtor-muted">
            {!linked ? "Start here or choose an existing tour. Check the unit and shoot date." :
              waiting ? "After PLANIX shows Uploaded, you can close this tab. Check the linked job before uploading again." :
              "Finish locally, add final JPEGs to the linked iGUIDE, then sync. Check exterior, foyer and interiors before sending."}
          </p>
          <div className="flex flex-wrap gap-x-5">
            <Link prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-realtor-primary underline"
              href={`/admin/bookings/${bookingId}?tab=tours#iguide`}>
              {linked ? "Check iGUIDE & sync" : "Set up or link iGUIDE"}
            </Link>
            {received && <Link prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-realtor-primary underline"
              href={`/admin/bookings/${bookingId}?tab=delivery`}>Review delivery</Link>}
          </div>
        </section>
      )}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            {previewOnly
              ? "iGUIDE cover only"
              : photos.length
                ? photos.length + (photos.length === 1 ? " photo" : " photos")
                : directPhotos ? "Listing gallery" : "Photos"}
          </h2>
          <p className="mt-1 text-sm text-realtor-muted">
            {photos.length || incumbent.length
              ? previewOnly || !photos.length
                ? incumbent.length
                  ? "The individual photos haven’t synced. You can still try the gallery ZIP."
                  : "iGUIDE hasn’t supplied individual photos yet."
                : edits.length ? "Shared listing photos" : "From iGUIDE"
              : directPhotos
                ? "Photos you add will appear here for sorting and review."
              : waiting
                ? "iGUIDE photos will appear here if included at release."
                : received
                  ? "No gallery was included in this release. Add your finished photos here."
                  : "Add your finished photos or connect an iGUIDE gallery."}
          </p>
        </div>
        {edits.length > 0 && photoDownloads && photos.length > 0 && !previewOnly ? (
          <Links download items={[
            { label: "MLS ZIP", url: "/api/bookings/" + bookingId + "/iguide-photos?size=mls" },
            { label: "High-res ZIP", url: "/api/bookings/" + bookingId + "/iguide-photos?size=gallery" },
          ]} />
        ) : incumbent.length ? (
          <Links
            items={incumbent.map((item) => ({
              url: item.url,
              label: item.slot === "photos_mls" ? "MLS ZIP" : "High-res ZIP",
            }))}
            download
          />
        ) : (
          !directPhotos && setup
        )}
      </div>
      {lightroomEnabled && !directPhotos && !cancelled && (
        <BookingLightroom key={"lr-" + bookingId} bookingId={bookingId}
          studioPhotos={photoDownloads && !listing.previewOnly ? keyedPhotos(listing.photos) : []} />
      )}
      {fotelloEnabled && !directPhotos && !cancelled && <FotelloEditor key={bookingId} bookingId={bookingId} />}
      <Links items={photoLinks} />
      {!cancelled && linked && (previewOnly || (!photos.length && incumbent.length > 0)) ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <p>
            To arrange or stage these photos, check that the iGUIDE gallery is published and the
            connected API token has <strong>viewer.data</strong> access.
          </p>
          <div className="flex flex-wrap gap-x-5 font-semibold underline">
            <Link className="inline-flex min-h-11 items-center" href="/admin/settings/integrations">
              Check connection
            </Link>
            <Link className="inline-flex min-h-11 items-center" prefetch={false}
              href={"/admin/bookings/" + bookingId + "?tab=tours#iguide"}>
              Go to iGUIDE sync
            </Link>
          </div>
        </div>
      ) : !directPhotos && !cancelled && !photos.length && (
        <p className="text-sm text-realtor-muted">
          Virtual staging and decluttering need individual photos. Connect an iGUIDE gallery to prepare a room or open an approved photo if your studio has AI editing enabled.
        </p>
      )}
      <ListingGallery operator download={photoDownloads && !previewOnly} feedbackEnabled={!previewOnly} items={photos} bookingId={cancelled || previewOnly ? undefined : bookingId}>
        {photoFinalsEnabled && <PhotoFinalsWorkspace bookingId={bookingId} operator incumbent={incumbent} />}
      </ListingGallery>
      {autoHDREnabled || autoenhanceEnabled ? (
        <details className="border border-realtor-primary/15 bg-white px-4 py-2">
          <summary className="cursor-pointer text-sm font-semibold">Photo editing tools</summary>
          {autoHDREnabled ? (
            <p className="mb-3 text-sm text-realtor-muted">
              AutoHDR uploads are unavailable for this booking.
            </p>
          ) : null}
          {autoenhanceEnabled ? <div className="py-3">{autoenhance}</div> : null}
        </details>
      ) : null}
      {manualLinks}
    </>
  );
}
