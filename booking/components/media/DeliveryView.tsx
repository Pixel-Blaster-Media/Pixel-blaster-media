"use client";
/* eslint-disable @next/next/no-img-element -- Session-bound media cannot pass through a shared optimizer. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Download, Files, LockKeyhole, MapPin, X } from "lucide-react";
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
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#081c22]/90 via-[#102329]/50 to-black/20" />
        <div className="flex min-h-48 flex-col justify-between gap-6 p-6 sm:min-h-56 sm:flex-row sm:items-center sm:p-9">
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
                  ? "Ready to download"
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
          {canSave && (
            <button
              type="button"
              onClick={showDownloads}
              disabled={editing}
              className={button + " shrink-0 !bg-white shadow-sm disabled:cursor-default disabled:opacity-80"}
            >
              <Download size={18} />
              {editing ? "Save or cancel to download" : "Download files"}
            </button>
          )}
        </div>
      </header>
      {download && !editing && (mls || full || unbranded || pdfs.length > 0 || plans > 0 || website) && (
        <section
          aria-label="Get ready to list"
          className="rounded-2xl border border-realtor-primary/15 bg-white px-4 py-4 sm:px-5"
        >
          <h2 className="text-lg font-semibold tracking-tight">Get ready to list</h2>
          {(mls || full) && (
            <p className="mt-1 text-sm text-realtor-muted">
              {picked.length || (!media.previewOnly && photos.length)
                ? "Saved order · Hidden photos excluded · MLS size is provisional."
                : "Original iGUIDE archive · Provider order and filenames."}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-stretch gap-2 max-sm:[&>*]:w-full">
            {mls && (
              <a
                className={button + " !bg-realtor-primary !text-white"}
                href={portalFile(mls.url)}
                target="_blank"
                rel="noreferrer"
              >
                <Download size={16} />
                MLS photos · ZIP
              </a>
            )}
            {full && (
              <a className={button} href={portalFile(full.url)} target="_blank" rel="noreferrer">
                <Download size={16} />
                Full size · ZIP
              </a>
            )}
            {unbranded && <CopyLinkButton url={unbranded.url} label="Copy unbranded tour" />}
            {pdfs.length === 1 ? (
              <a className={button} href={pdfs[0].url} target="_blank" rel="noreferrer">
                <Download size={16} />
                Floor plans
              </a>
            ) : (
              (pdfs.length > 1 || plans > 0) && (
                <button type="button" className={button} onClick={() => setChosen("plans")}>
                  Choose floor plans
                </button>
              )
            )}
            {website && (
              <a className={button} href={website} target="_blank" rel="noreferrer">
                <ArrowUpRight size={16} />
                View website
              </a>
            )}
          </div>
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
        <section className="space-y-4">
          <div className="flex flex-wrap gap-3">{links(tours, false, true)}</div>
          {embed && <TourPreview src={embed} share={download} />}
        </section>
      )}
      {active === "plans" && (
        <section className="space-y-4">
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
                    setChosen("plans");
                    dialog.current?.close();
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
