"use client";
/* eslint-disable @next/next/no-img-element -- These private URLs and the signed-in download route must bypass image optimization. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import {usePhotoFeedback,PhotoActions,FeedbackList} from "@/components/media/PhotoFeedback";
import IGuideStaging, { StagingButton } from "@/components/media/IGuideStaging";
import { numberedPhotos } from "@/lib/media/gallery-layout";
import { useSharedGallery } from "@/components/media/PhotoOrganizer";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Download, ImageOff, Upload, X, ZoomIn } from "lucide-react";
import type { ListingMedia, MediaLink, PlanUnit } from "@/lib/booking/listing-media";

// Refresh the signed-in booking only. Never trigger a provider sync, order,
// delivery or transfer on a timer. Leave active edits and file transfers alone.
export function ReleaseWatch({ waiting }: { waiting: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!waiting) return;
    const refresh = () => {
      if (
        document.visibilityState !== "visible" ||
        document.querySelector(
          'dialog[open], [aria-busy="true"], input:focus, textarea:focus, select:focus, #iguide details[open]',
        )
      )
        return;
      router.refresh();
    };
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [waiting, router]);
  return null;
}

export function MediaImage({ item, className }: { item: MediaLink; className: string }) {
  const [broken, setBroken] = useState("");
  return broken === item.url ? (
    <span className="flex h-full min-h-32 w-full flex-col items-center justify-center gap-2 bg-slate-100 p-4 text-sm text-slate-700">
      <ImageOff aria-hidden size={22} />
      Preview unavailable
    </span>
  ) : (
    <img
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      src={item.url}
      alt={item.label}
      className={className}
      onError={() => setBroken(item.url)}
    />
  );
}

export function PlanGallery({
  floors,
  download = true,
}: {
  floors: ListingMedia["floors"];
  download?: boolean;
}) {
  const [unit, setUnit] = useState<PlanUnit>(floors.feet.length ? "feet" : "metres");
  const shown = floors[unit].length ? unit : unit === "feet" ? "metres" : "feet";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-realtor-muted">Individual floors · {shown}</h3>
        {floors.feet.length > 0 && floors.metres.length > 0 && (
          <div
            role="group"
            aria-label="Floor plan units"
            className="flex gap-1 rounded-lg border border-realtor-primary/15 bg-white p-1"
          >
            {(["feet", "metres"] as const).map((key) => (
              <button
                type="button"
                key={key}
                className={
                  "min-h-10 rounded-md px-4 text-sm font-semibold " +
                  (key === shown ? "bg-realtor-primary text-white" : "text-realtor-muted")
                }
                aria-pressed={key === shown}
                onClick={() => setUnit(key)}
              >
                {key === "feet" ? "Feet" : "Metres"}
              </button>
            ))}
          </div>
        )}
      </div>
      <ListingGallery key={shown} items={floors[shown]} plan download={download} />
    </>
  );
}

export default function ListingGallery({
  items: source,
  bookingId,
  preview,
  operator=false,
  feedbackEnabled=false,
  requests = false,
  onCover,
  children,
  plan = false,
  savePhotos = false,
  onOrganizing,
  download = true,
}: {
  items: (MediaLink & { id?: string })[];
  bookingId?: string;
  preview?: boolean;
  operator?:boolean;
  feedbackEnabled?:boolean;
  requests?: boolean;
  onCover?: (url: string) => void;
  children?: ReactNode;
  plan?: boolean;
  savePhotos?: boolean;
  onOrganizing?: (open: boolean) => void;
  download?: boolean;
}) {
  const upload = useRef<HTMLDetailsElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(-1);
  const [staging, setStaging] = useState<string | null>(null);
  const shared = useSharedGallery(
    source.map((p, i) => ({ ...p, id: p.id ?? String(i) })),
    {
      bookingId: !plan && source.length && source.every((p) => p.id) ? bookingId : undefined,
      gallery: "iguide",
      preview,
      paused: index >= 0 || staging !== null,
      onCover,
      onOrganizing,
    },
  );
  const feedback=usePhotoFeedback(!preview&&feedbackEnabled&&!plan&&source.length?bookingId:undefined,"iguide",operator);
  const items = numberedPhotos(shared.visible);
  const active = items[index] ?? items[0];
  const stagingAvailable = !!bookingId && !plan && !preview && feedbackEnabled && shared.ready &&
    !shared.organizer && items.length > 0 && (operator || (requests && feedback.ready));
  function stagePhoto() {
    dialog.current?.close();
    setStaging(active.id);
  }
  const move = (by: number) => setIndex((n) => (n + by + items.length) % items.length);
  function openUploads() {
    const panel = upload.current;
    if (!panel) return;
    panel.open = true;
    const tools = panel.querySelector<HTMLDetailsElement>("[data-photo-uploads]");
    if (tools) tools.open = true;
    panel.querySelector("summary")?.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
  return (
    <>
      {(shared.trigger || (stagingAvailable && operator)) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {stagingAvailable && operator && (
            <StagingButton label="Virtual staging" open={() => setStaging("")} />
          )}
          {shared.trigger}
        </div>
      )}
      {stagingAvailable && !operator && (
        <p className="text-sm text-realtor-muted">Open a photo to request virtual staging from your photographer.</p>
      )}
      {stagingAvailable && bookingId && staging !== null && (
        <IGuideStaging key={bookingId} items={items} bookingId={bookingId} initial={staging}
          download={download} feedback={feedback} close={() => setStaging(null)} />
      )}
      {shared.status}
      {shared.organizer}
      {!shared.organizer&&shared.ready&&<FeedbackList feedback={feedback} items={items} open={i=>{setIndex(i);dialog.current?.showModal();}}/>}
      <div
        className={
          "grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4 " +
          (!plan && items.length > 1 ? "grid-cols-2 xl:grid-cols-3" : "grid-cols-1")
        }
      >
        {children && !shared.organizer && (
          <button
            type="button"
            onClick={openUploads}
            aria-controls="listing-uploads"
            className={
              "group flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-realtor-primary/30 bg-white p-5 text-center transition hover:border-realtor-primary hover:bg-realtor-primary/5 " +
              (items.length
                ? "max-sm:col-span-full max-sm:!flex-row max-sm:!p-2 sm:aspect-[3/2]"
                : "col-span-full min-h-56")
            }
          >
            <span className="sm:mb-1 rounded-full bg-realtor-primary/10 p-2 sm:p-3 text-realtor-primary transition group-hover:-translate-y-1">
              <Upload aria-hidden size={24} />
            </span>
            <strong className="text-base text-realtor-text">Add photos</strong>
            <span
              className={
                items.length ? "hidden text-sm text-realtor-muted sm:inline" : "text-sm text-realtor-muted"
              }
            >
              Upload or review finished JPEGs
            </span>
          </button>
        )}
        {!shared.organizer &&
          items.map((item, i) => (
            <div
              key={item.url}
              className={
                "min-w-0 overflow-hidden rounded-xl bg-white " +
                (plan ? "border border-realtor-primary/15" : "")
              }
            >
              <button
                type="button"
                aria-label={"Preview " + item.label}
                onClick={() => {
                  setIndex(i);
                  dialog.current?.showModal();
                }}
                className={
                  "group relative block w-full overflow-hidden rounded-xl text-left " +
                  (plan ? "aspect-[4/3] p-4" : "aspect-[3/2] bg-slate-100")
                }
              >
                <MediaImage
                  item={item}
                  className={
                    "h-full w-full " +
                    (plan
                      ? "object-contain"
                      : "object-cover transition-transform duration-300 motion-safe:group-hover:scale-105")
                  }
                />
                {!plan&&feedback.rows.some(r=>r.photo_id===item.id&&r.favourite)&&<span aria-label="Favourite" className="absolute right-2 top-2 rounded-full bg-white px-2 py-1 text-sm text-realtor-primary">♥</span>}
                {!plan && (
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-2 pb-2 pt-7 text-xs font-medium !text-white sm:px-4 sm:pb-3 sm:pt-9 sm:text-sm">
                    {savePhotos && download ? item.name : item.label}
                  </span>
                )}
                <span className="absolute right-3 top-3 rounded-lg bg-black/60 p-2 !text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                  <ZoomIn size={18} aria-hidden />
                </span>
              </button>
              {plan && (
                <div className="flex items-center justify-between gap-2 border-t border-realtor-primary/10 px-4 py-2 text-sm font-semibold">
                  <span className="break-words">{item.label}</span>
                  {download && (
                    <a
                      href={item.url}
                      className="inline-flex min-h-11 items-center gap-2 text-realtor-primary"
                      download
                      aria-label={"Download " + item.label + " JPEG"}
                    >
                      <Download size={17} aria-hidden />
                      JPG
                    </a>
                  )}
                </div>
              )}
            </div>
          ))}
      </div>
      {children && (
        <details
          ref={upload}
          id="listing-uploads"
          open
          className="border border-realtor-primary/15 bg-white px-4 py-2"
        >
          <summary className="cursor-pointer text-sm font-semibold">Your uploads &amp; approvals</summary>
          <div className="py-3">{children}</div>
        </details>
      )}
      <dialog
        ref={dialog}
        onClose={() => setIndex(-1)}
        aria-label={plan ? "Floor plan preview" : "Photo preview"}
        className="m-auto w-[min(95vw,1100px)] rounded-xl bg-white p-3 text-realtor-text shadow-xl backdrop:bg-black/75"
        onKeyDown={(e) => {
          if (items.length > 1 && e.key === "ArrowRight") move(1);
          if (items.length > 1 && e.key === "ArrowLeft") move(-1);
        }}
      >
        {active && index >= 0 && <><MediaImage item={active} className="max-h-[65dvh] w-full object-contain" />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {stagingAvailable && (operator || !feedback.rows.some(r => r.photo_id === active.id && r.status === "open")) && (
            <StagingButton label={operator ? "Stage this photo" : "Request virtual staging"} open={stagePhoto} />
          )}
          <PhotoActions key={active.id} feedback={feedback} item={active}/>
        </div></>}
        <div className="flex items-center gap-2 pt-2">
          <span className="min-w-0 flex-1 truncate pl-1 text-sm font-semibold">
            {index + 1} / {items.length} · {active?.label}
          </span>
          {savePhotos && !plan && download && bookingId && active && index >= 0 && (
            <a
              target="_blank"
              rel="noreferrer"
              className="grid min-h-11 min-w-11 place-items-center rounded-md bg-realtor-primary/10"
              href={"/api/bookings/" + bookingId + "/iguide-photos?single=" + encodeURIComponent(active.id)}
              aria-label={"Download " + active.name}
            >
              <Download size={19} aria-hidden />
            </a>
          )}
          {items.length > 1 && (
            <>
              <button type="button" className="p-3" onClick={() => move(-1)} aria-label="Previous image">
                <ChevronLeft size={20} />
              </button>
              <button type="button" className="p-3" onClick={() => move(1)} aria-label="Next image">
                <ChevronRight size={20} />
              </button>
            </>
          )}
          <button
            type="button"
            className="rounded-md bg-realtor-primary/10 p-3"
            onClick={() => dialog.current?.close()}
            aria-label="Close preview"
          >
            <X size={20} />
          </button>
        </div>
      </dialog>
    </>
  );
}
