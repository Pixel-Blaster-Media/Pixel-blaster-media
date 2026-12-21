"use client";
/* eslint-disable @next/next/no-img-element -- Session-bound media cannot pass through a shared optimizer. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Download, Files, LockKeyhole, MapPin, X, Orbit, Map } from "lucide-react";
import ListingGallery, { PlanGallery } from "@/app/admin/bookings/[id]/ListingGallery";
import CopyLinkButton from "@/app/portal/[propertyId]/CopyLinkButton";
import type { RealtorMedia } from "@/lib/booking/realtor-media";
import TourPreview from "@/components/media/TourPreview";
import FloorPlanPreview from "@/components/media/FloorPlanPreview";
import type { MediaLink } from "@/lib/booking/listing-media";
import { postWorkspace, workspace } from "./PhotoFeedback";
import ResumableDownload from "./ResumableDownload";
import FinalsGallery from "./FinalsGallery";

const MarketingKit = lazy(() => import("./MarketingKit"));
type Props = {
  bookingId: string;
  propertyId: string;
  releaseId?: string;
  address: string;
  location: string;
  items: { id: string; url: string }[];
  media: RealtorMedia;
  measurements?: React.ReactNode;
  tab?: string;
  requests: boolean;
  preview: boolean;
  resumable: { identity: string; packageIds: string[] } | null;
};
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary hover:bg-realtor-primary/5";
function links(items: MediaLink[], download = false, copy = false) {
  return items.map((item) => (
    <div key={item.url} className="flex flex-wrap items-center gap-3">
      <a className={button} href={item.url} download={download || undefined} target="_blank" rel="noreferrer">
        {download ? <Download size={16} /> : <ArrowUpRight size={16} />}
        {item.label}
      </a>
      {copy && <CopyLinkButton url={item.url} />}
    </div>
  ));
}

export default function DeliveryView({
  bookingId,
  propertyId,
  releaseId,
  address,
  location,
  items,
  media,
  measurements,
  requests,
  preview,
  resumable,
  tab,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState(tab);
  const [coverError, setCoverError] = useState("");
  const [resumeAllowed, setResumeAllowed] = useState(false);
  const [editingPhotos, setEditingPhotos] = useState(false);
  const [editingIGuide, setEditingIGuide] = useState(false);
  const editing = editingPhotos || editingIGuide;
  const [firstUpload, setFirstUpload] = useState("");
  const [firstIGuide, setFirstIGuide] = useState("");
  const { download, photos, photoLinks, videos, tours, pdfs, floors, website, downloads, embed } = media;
  useEffect(() => {
    if (preview) return;
    const opened = () => {
      if (document.visibilityState === "visible")
        void postWorkspace(workspace(bookingId), { action: "event", event: "open" }).catch(() => {});
    };
    opened();
    document.addEventListener("visibilitychange", opened);
    return () => document.removeEventListener("visibilitychange", opened);
  }, [bookingId, preview]);
  const packages = downloads.filter((file) =>
    file.source === "iguide" ? !photos.length || !!firstIGuide : !items.length || !!firstUpload,
  );
  const picked = packages.filter((p) => p.source === "pixel_release");
  const primary = picked.length ? picked : packages;
  const mls = primary.find((p) => p.slot === "photos_mls" || p.url.endsWith("size=mls"));
  const full = primary.find((p) => p.slot === "photos_full_res" || p.url.endsWith("size=gallery"));
  const unbranded = tours.find((t) => t.label === "Unbranded tour");
  const portalFile = (url: string) =>
    preview && (url.includes("?download=") || url.startsWith("/api/iguide/download?"))
      ? url + "&arranged=1"
      : url;
  const plans = floors.feet.length + floors.metres.length;
  const tabs = [
    {
      id: "photos",
      label: "Photos",
      show: items.length + photos.length + photoLinks.length + downloads.length,
    },
    { id: "videos", label: "Videos", show: videos.length },
    { id: "tours", label: "Virtual tours", show: tours.length || embed },
    { id: "plans", label: "Floor plans", show: plans + pdfs.length },
    { id: "website", label: "Website", show: website },
    {
      id: "marketing",
      label: "Marketing kit",
      show: download && (items.length || (!media.previewOnly && photos.length)),
    },
  ].filter((t) => t.show);
  const active = tabs.some((t) => t.id === chosen) ? chosen : tabs[0]?.id;
  const cover = firstUpload || firstIGuide || (!items.length && !photos.length ? media.cover : null);
  const files = videos.filter((v) => !v.streaming);
  const canSave =
    download && !!(packages.length || pdfs.length || files.length || photoLinks.length || plans);
  const photoSave = download && !!(packages.length || photoLinks.length);
  const hasTour = !!(tours.length || embed);
  const hasPlans = !!(pdfs.length || plans);
  const tourPanel = useRef<HTMLElement>(null);
  const plansPanel = useRef<HTMLElement>(null);
  function view(section: "plans" | "tours") {
    setChosen(section);
    requestAnimationFrame(() => {
      const panel = section === "plans" ? plansPanel.current : tourPanel.current;
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "start" });
    });
  }
  const showDownloads = () => dialog.current?.showModal();
  return (
    <main
      className="min-w-0 space-y-5"
      onClickCapture={(e) => {
        if (preview || !download || !(e.target instanceof Element)) return;
        const href = e.target.closest("a")?.getAttribute("href");
        if (!href || href.startsWith("/api/photo-finals/")) return;
        const pkg = packages.find((p) => p.url === href);
        const event = pkg
          ? pkg.slot === "photos_mls" || href.endsWith("size=mls")
            ? "mls"
            : "full"
          : [...pdfs, ...floors.feet, ...floors.metres].some((p) => p.url === href)
            ? "plans"
            : files.some((f) => f.url === href)
              ? "video"
              : href.includes("?gallery=") ||
                  href.includes("iguide-photos?single=") ||
                  photoLinks.some((p) => p.url === href)
                ? "gallery"
                : null;
        if (event) void postWorkspace(workspace(bookingId), { action: "event", event }).catch(() => {});
      }}
    >
      <header className="relative isolate overflow-hidden rounded-2xl bg-[#123a40]">
        {cover && coverError !== cover && (
          <img
            src={cover}
            alt=""
            onError={() => setCoverError(cover)}
            referrerPolicy="no-referrer"
            className="absolute inset-0 -z-20 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#081c22]/90 via-[#102329]/75 to-black/60" />
        <div className="flex min-h-48 flex-col justify-between gap-5 p-5 sm:min-h-56 sm:p-8">
          <div className="min-w-0">
            <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.16em] !text-white">
              {!download ? (
                <LockKeyhole size={14} />
              ) : (
                <span className="block h-2 w-2 rounded-full bg-emerald-300" />
              )}
              {!download
                ? "View only"
                : canSave
                  ? "Downloads available"
                  : tabs.length
                    ? "Your listing"
                    : "In progress"}
            </span>
            <h1 className="mt-3 break-words text-3xl font-semibold leading-tight tracking-tight !text-white sm:text-4xl">
              {address}
            </h1>
            {location && (
              <p className="mt-2 flex items-center gap-2 text-sm !text-white">
                <MapPin size={16} />
                {location}
              </p>
            )}
          </div>
          {(canSave || hasTour || hasPlans) && (
            <div className="grid gap-2 sm:flex sm:flex-wrap" role="group" aria-label="Listing actions">
              {canSave && (
                <button type="button" onClick={showDownloads} disabled={editing}
                  className={button + " !bg-white shadow-sm disabled:opacity-80"}>
                  <Download size={18} aria-hidden />
                  {editing ? "Save or cancel to download" : photoSave ? "Download Photos" : "Download files"}
                </button>
              )}
              {hasTour && <button type="button" className={button} onClick={() => view("tours")}>
                <Orbit size={18} aria-hidden /> View 3D Tour
              </button>}
              {hasPlans && <button type="button" className={button} onClick={() => view("plans")}>
                <Map size={18} aria-hidden /> View Floor Plans
              </button>}
            </div>
          )}
        </div>
      </header>
      {cover && coverError === cover && (
        <p role="status" className="text-sm text-realtor-muted">Cover preview unavailable. Refresh for the latest files or try the other listing links.</p>
      )}
      {download && !editing && (mls || full || unbranded || pdfs.length > 0 || website) && (
        <section aria-label="Get ready to list" className="space-y-2">
          <div className="flex flex-wrap items-stretch gap-2 max-sm:[&>*]:grow">
            {mls && (
              <a className={button} href={portalFile(mls.url)} target="_blank" rel="noreferrer">
                <Download size={16} aria-hidden /> MLS photos · ZIP
              </a>
            )}
            {full && (
              <a className={button} href={portalFile(full.url)} target="_blank" rel="noreferrer">
                <Download size={16} aria-hidden /> Full size · ZIP
              </a>
            )}
            {unbranded && <CopyLinkButton url={unbranded.url} label="Copy unbranded tour" />}
            {pdfs.length === 1 && (
              <a className={button} href={pdfs[0].url} target="_blank" rel="noreferrer">
                <Download size={16} aria-hidden /> Download floor plans
              </a>
            )}
            {website && (
              <a className={button} href={website} target="_blank" rel="noreferrer">
                <ArrowUpRight size={16} aria-hidden /> View website
              </a>
            )}
          </div>
          {(mls || full) && (
            <p className="text-sm text-realtor-muted">
              {picked.length || (!media.previewOnly && photos.length)
                ? "Saved order · Hidden photos excluded · MLS size is provisional."
                : "Original iGUIDE archive · Provider order and filenames."}
            </p>
          )}
        </section>
      )}
      {tabs.length ? (
        <nav
          aria-label="Listing media"
          className="flex flex-wrap gap-x-5 border-b border-realtor-primary/15 sm:gap-x-8"
        >
          {tabs.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => setChosen(t.id)}
              aria-current={t.id === active ? "page" : undefined}
              className={
                "min-h-12 border-b-[3px] text-sm font-semibold transition " +
                (active === t.id
                  ? "border-realtor-primary text-realtor-primary"
                  : "border-transparent text-realtor-muted hover:text-realtor-primary")
              }
            >
              {t.label}
            </button>
          ))}
        </nav>
      ) : (
        <section className="rounded-2xl border border-realtor-primary/15 p-8 text-center">
          <Files className="mx-auto mb-3 text-realtor-primary" />
          <h2 className="text-lg font-semibold">Your shoot is on file</h2>
          <p className="mt-1 text-sm text-realtor-muted">
            Approved media will appear here when your photographer shares it.
          </p>
        </section>
      )}
      {/* Keep the active gallery mounted so drafts and selections survive a tab change. */}
      <section hidden={active !== "photos"} className="space-y-4">
        {releaseId && items.length > 0 && (
          <FinalsGallery
            items={items}
            onCover={setFirstUpload}
            onResumeAllowed={setResumeAllowed}
            onOrganizing={setEditingPhotos}
            delivery={{
              bookingId,
              propertyId,
              releaseId,
              operator: false,
              viewOnly: !download,
              requests,
              preview,
            }}
          />
        )}
        {photos.length > 0 && (
          <>
            <h2 className="text-lg font-semibold">
              {media.previewOnly ? "iGUIDE preview" : media.edited ? "Listing photos" : "iGUIDE photos"}
            </h2>
            <ListingGallery
              items={photos}
              feedbackEnabled={!media.previewOnly}
              requests={requests}
              bookingId={bookingId}
              preview={preview}
              onCover={setFirstIGuide}
              onOrganizing={setEditingIGuide}
              download={download && !media.previewOnly}
              savePhotos={!media.previewOnly}
            />
          </>
        )}
        {download && (
          <div className="flex flex-wrap items-center gap-3">
            {packages.length > 0 && !items.length && (
              <button className={button} disabled={editing} onClick={showDownloads}>
                <Download size={16} />
                Photo packages
              </button>
            )}
            {links(photoLinks)}
          </div>
        )}
      </section>
      {active === "marketing" &&
        (editing ? (
          <p>Save or cancel your gallery changes before making a kit.</p>
        ) : (
          <Suspense fallback={<p>Preparing marketing kit…</p>}>
            <MarketingKit bookingId={bookingId} address={address} location={location} preview={preview} />
          </Suspense>
        ))}
      {active === "videos" && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Videos</h2>
          <div className="flex flex-wrap gap-3">
            {links(
              videos.filter((v) => v.streaming),
              false,
              download,
            )}
            {download && links(files, true)}
          </div>
        </section>
      )}
      {active === "tours" && (
        <section ref={tourPanel} tabIndex={-1} aria-label="3D tour" className="scroll-mt-24 space-y-4">
          <h2 className="text-lg font-semibold">Interactive 3D tour</h2>
          <p className="text-sm text-realtor-muted">If the tour asks for access, contact your photographer. Other listing files are separate.</p>
          <div className="flex flex-wrap gap-3">{links(tours, false, true)}</div>
          {embed && <TourPreview src={embed} share={download} />}
        </section>
      )}
      {active === "plans" && (
        <section ref={plansPanel} tabIndex={-1} aria-label="Floor plans" className="scroll-mt-24 space-y-4">
          <h2 className="text-lg font-semibold">Floor plans</h2>
          <div className="flex flex-wrap gap-3">{links(pdfs, true)}</div>
          {download && <FloorPlanPreview pdfs={pdfs} />}
          {measurements}
          {plans > 0 && <PlanGallery floors={floors} download={download} />}
        </section>
      )}
      {active === "website" && website && (
        <section className="rounded-xl border border-realtor-primary/15 p-5">
          <h2 className="mb-3 text-xl font-semibold">{address}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {links([{ label: "Open listing website", url: website }])}
            <CopyLinkButton
              url={
                new URL(
                  website,
                  typeof window === "undefined" ? "https://example.invalid" : window.location.origin,
                ).href
              }
            />
          </div>
        </section>
      )}
      {canSave && (
        <dialog
          ref={dialog}
          className="realtor-theme m-auto max-h-[88dvh] w-[min(94vw,520px)] space-y-5 rounded-2xl bg-white p-6 text-realtor-text backdrop:bg-slate-950/60"
          aria-label="Download files"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Download files</h2>
            <button className="p-3" aria-label="Close downloads" onClick={() => dialog.current?.close()}>
              <X size={20} />
            </button>
          </div>
          {packages.length > 0 && (
            <section className="grid gap-3">
              <h3 className="font-semibold">Photo packages</h3>
              {items.length > 0 || (photos.length > 0 && !media.previewOnly) ? (
                <p className="text-sm leading-5 text-realtor-muted">
                  Each ZIP starts at 001 and follows the saved order. Hidden photos are skipped. Edited photos
                  keep their labels.
                </p>
              ) : (
                <p className="text-sm leading-5 text-realtor-muted">
                  iGUIDE supplied this ZIP without individual photos. It keeps the provider’s filenames and
                  order.
                </p>
              )}
              {packages.map((d) => {
                const id = d.source === "pixel_release" ? d.url.split("?download=")[1] : null;
                return id && resumeAllowed && resumable?.packageIds.includes(id) ? (
                  <ResumableDownload
                    key={id}
                    endpoint={"/api/photo-finals/" + bookingId + "/resume"}
                    identity={resumable.identity}
                    packageId={id}
                    onBegin={
                      preview
                        ? undefined
                        : () => {
                            void postWorkspace(workspace(bookingId), {
                              action: "event",
                              event: d.slot === "photos_mls" ? "mls" : "full",
                            }).catch(() => {});
                          }
                    }
                    packageType={d.slot === "photos_mls" ? "web" : "originals"}
                    label={d.label}
                  />
                ) : (
                  <a key={d.url} className={button} target="_blank" rel="noreferrer" href={portalFile(d.url)}>
                    <Download size={16} />
                    {d.label}
                  </a>
                );
              })}
            </section>
          )}
          {photoLinks.length > 0 && <div className="grid gap-2">{links(photoLinks)}</div>}
          {files.length > 0 && (
            <div className="grid gap-2">
              <h3 className="font-semibold">Video</h3>
              {links(files, true)}
            </div>
          )}
          {pdfs.length + plans > 0 && (
            <div className="grid gap-2">
              <h3 className="font-semibold">Floor plans</h3>
              {links(pdfs, true)}
              {plans > 0 && (
                <button
                  className={button}
                  onClick={() => {
                    dialog.current?.close();
                    view("plans");
                  }}
                >
                  Choose individual floors
                </button>
              )}
            </div>
          )}
        </dialog>
      )}
    </main>
  );
}
