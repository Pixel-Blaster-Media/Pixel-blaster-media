"use client";
/* eslint-disable @next/next/no-img-element -- Session-bound private images bypass shared optimization. */
import { useEffect, useId, useRef, useState } from "react";
import PhotoStudio, { type StudioBalance } from "./PhotoStudio";
import StagingRequests, { type DeliveryContext } from "./StagingRequests";
import type { StagingRequest } from "../../lib/media/photo-studio/request";
import { numberedPhotos } from "../../lib/media/gallery-layout";
import { usePhotoFeedback, PhotoActions, FeedbackList } from "./PhotoFeedback";
import StageRoom from "./StageRoom";
import { useSharedGallery } from "./PhotoOrganizer";

type Item = {
  downloadUrl?: string;
  id: string;
  url: string;
  label?: string;
  original?: string;
  name?: string;
};
type Saved = { sourceId: string; mode: "stage" | "declutter" };
// Only the isolated review host supplies a tool. No production endpoint,
// session flag or gallery mutation is introduced by this slot.
type PhotoTool = (item: Item) => React.ReactNode;
type StudioContext = {
  propertyId: string;
  bookingId: string;
  fixturePreview?: boolean;
  presetsOnly?: boolean;
  roomEnabled?: boolean;
  balance?: StudioBalance;
};
const control =
  "min-h-11 min-w-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";
function usePhotoBalance(url: string | null): StudioBalance | undefined {
  const [revision, refresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{ url: string; revision: number; remaining: number | null }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void (async () => {
      let remaining: number | null = null;
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        const value = response.ok ? (await response.json())?.remaining : null;
        if (Number.isSafeInteger(value) && value >= 0) remaining = value;
      } catch {
        /* The server still enforces the quota on every attempt. */
      }
      if (!controller.signal.aborted) setSnapshot({ url, revision, remaining });
    })();
    return () => controller.abort();
  }, [url, revision]);
  if (!url) return undefined;
  return {
    remaining: snapshot?.url === url && snapshot.revision === revision ? snapshot.remaining : undefined,
    refresh: () => refresh((n) => n + 1),
  };
}
export default function FinalsGallery({
  items,
  studio: context,
  delivery,
  onCover,
  onOrganizing,
  onResumeAllowed,
  photoTool,
}: {
  photoTool?: PhotoTool;
  onOrganizing?: (open: boolean) => void;
  onResumeAllowed?: (allowed: boolean) => void;
  onCover?: (url: string) => void;
  items: Item[];
  studio?: StudioContext;
  delivery?: DeliveryContext;
}) {
  const galleryId = useId();
  const feedback = usePhotoFeedback(
    delivery?.preview ? undefined : delivery?.bookingId,
    delivery?.releaseId ?? "",
    !!delivery?.operator,
  );
  const [filter, setFilter] = useState("all");
  const [active, setActive] = useState<number | null>(null);
  const [openEditor, setOpenEditor] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [saved, setSaved] = useState<Saved[]>([]);
  const base =
    context?.presetsOnly && !context.fixturePreview ? "/api/portal/photo-studio/" + context.propertyId : null;
  const root = delivery
    ? "/api/portal/photo-studio/" + delivery.propertyId + "/copies"
    : base
      ? base + "/copies"
      : null;
  const bookingId = delivery?.bookingId ?? context?.bookingId;
  const [purpose, choose] = useState<"request" | "download" | "stage" | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, report] = useState("");
  const [loadedCopies, setLoadedCopies] = useState(false);
  const [preset, setPreset] = useState<StagingRequest>();
  const [roomPreset, setRoomPreset] = useState<StagingRequest>();
  const stage = useRef<HTMLDetailsElement>(null);
  const balance = usePhotoBalance(
    base && bookingId ? base + "/credits?" + new URLSearchParams({ bookingId }) : null,
  );
  const studio = context ? { ...context, balance } : undefined;
  useEffect(() => {
    if (!root || !bookingId) return;
    const c = new AbortController();
    const query = new URLSearchParams({ bookingId });
    void (async () => {
      try {
        const reply = await fetch(root + "?" + query, { cache: "no-store", signal: c.signal });
        const value = reply.ok ? await reply.json() : null;
        if (c.signal.aborted) return;
        setLoadedCopies(reply.status === 404 || Array.isArray(value?.copies));
        const copyRows: unknown[] = Array.isArray(value?.copies) ? value.copies.slice(0, 200) : [];
        const seen = new Set<string>();
        setSaved(
          copyRows.flatMap((x: unknown) => {
            if (!x || typeof x !== "object") return [];
            const { sourceId, mode } = x as { sourceId?: unknown; mode?: unknown };
            if (
              typeof sourceId !== "string" ||
              !/^[a-f0-9-]{36}$/.test(sourceId) ||
              (mode !== "stage" && mode !== "declutter")
            )
              return [];
            const key = sourceId + ":" + mode;
            if (seen.has(key)) return [];
            seen.add(key);
            return [{ sourceId, mode }];
          }),
        );
      } catch {
        if (!c.signal.aborted) setSaved([]);
      }
    })();
    return () => c.abort();
  }, [root, bookingId, generation]);
  const canSave = delivery && !delivery.operator && !delivery.viewOnly;
  const sourcePhotos: (Item & { label: string })[] = items.map((item, index) => ({
    ...item,
    label: "Photo " + (index + 1),
  }));
  if (root && bookingId)
    for (const { sourceId, mode } of saved) {
      const i = items.findIndex((item) => item.id === sourceId);
      if (i < 0) continue;
      const url =
        root +
        "?" +
        new URLSearchParams({ bookingId, sourceId, mode }) +
        (delivery?.preview && delivery.viewOnly ? "&preview=1" : "");
      const label = mode === "stage" ? "Virtually staged" : "AI edited";
      sourcePhotos.push({
        id: sourceId + ":" + mode,
        original: sourceId,
        url,
        label: label + " · Photo " + (i + 1),
      });
    }
  const shared = useSharedGallery(sourcePhotos, {
    bookingId: delivery?.bookingId,
    gallery: delivery?.releaseId ?? "",
    preview: delivery?.preview,
    paused: !!purpose || active !== null,
    onCover,
    onOrganizing,
  });
  const original = shared.ready && !shared.customized && loadedCopies && !saved.length;
  useEffect(() => onResumeAllowed?.(original), [onResumeAllowed, original]);
  const downloadUrl = (params: Record<string, string>) =>
    delivery
      ? "/api/photo-finals/" +
        bookingId +
        "?" +
        new URLSearchParams({ gallery: delivery.releaseId, ...params })
      : undefined;
  const photos = numberedPhotos(shared.visible).map((photo) => ({
    ...photo,
    downloadUrl: canSave ? downloadUrl({ single: photo.id }) : undefined,
  }));
  const originals = photos.filter((p) => !p.original);
  const start = (value: typeof purpose) => {
    setSelected([]);
    if (value === "request" || value === "stage") setFilter("all");
    choose(value);
    report("");
  };
  function review(request: StagingRequest) {
    if (request.ids.some((id) => !photos.some((photo) => photo.id === id))) {
      report("Restore the hidden photos in this request before reviewing it.");
      return;
    }
    report("");
    if (request.ids.length === 1) {
      setPreset(request);
      setActive(photos.findIndex((p) => p.id === request.ids[0]));
    } else if (stage.current) {
      setRoomPreset(request);
      stage.current.open = true;
      stage.current.scrollIntoView({ block: "start" });
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">
          {delivery?.operator ? "Approved photos" : "Photos"}{" "}
          <span className="ml-1 rounded-lg bg-realtor-primary/10 px-2 py-1 align-middle text-xs font-semibold text-realtor-primary">
            {photos.length}
          </span>
        </h2>
        {saved.length > 0 && !purpose && !shared.organizer && (
          <select
            aria-label="Filter photos"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="mr-auto min-h-11 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="all">All photos</option>
            <option value="originals">Originals</option>
            <option value="edits">Edited copies</option>
          </select>
        )}
        {studio && !shared.organizer && originals.length > 0 && (!purpose || purpose === "stage") && (
          <button type="button" className={control} aria-pressed={purpose === "stage"}
            onClick={() => start(purpose === "stage" ? null : "stage")}>
            {purpose === "stage" ? "Cancel staging" : "Virtual staging & decluttering"}
          </button>
        )}
        {!purpose && shared.trigger}
        {canSave && photos.length > 0 && !shared.organizer && purpose !== "request" && (
          <div className="flex flex-wrap items-center gap-2">
            {purpose === "download" ? (
              <>
                <button className={control} onClick={() => start(null)}>
                  Cancel
                </button>
                <a
                  className={control + " inline-flex items-center aria-disabled:opacity-50"}
                  aria-disabled={!selected.length}
                  href={selected.length ? downloadUrl({ pick: selected.join(",") }) : undefined}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download selected ({selected.length})
                </a>
              </>
            ) : (
              <button className={control} onClick={() => start("download")}>
                Select for download
              </button>
            )}
          </div>
        )}
      </div>
      {shared.status}
      {shared.organizer}
      {!shared.organizer && !purpose && shared.ready && (
        <FeedbackList
          feedback={feedback}
          items={photos}
          open={(i) => {
            setPreset(undefined);
            setActive(i);
          }}
        />
      )}
      {!shared.organizer &&
        photos.length > 0 &&
        saved.length > 0 &&
        ((filter === "edits" && !photos.some((p) => p.original)) ||
          (filter === "originals" && photos.every((p) => p.original))) && (
          <p className="text-sm text-realtor-muted">
            No visible photos match this filter.{" "}
            <button type="button" className="min-h-11 underline" onClick={() => setFilter("all")}>
              Show all photos
            </button>
          </p>
        )}
      {purpose === "download" && (
        <p className="text-xs text-realtor-muted">
          Choose up to 50 photos. Your ZIP keeps the file numbers shown here, in gallery order.
        </p>
      )}
      {purpose === "stage" && <p role="status" className="text-sm">Choose an original photo below to open the editor.</p>}
      {message && <p role="status">{message}</p>}
      {!shared.organizer &&
        shared.ready &&
        delivery &&
        (delivery.operator || (delivery.requests && photos.some((p) => !p.original))) &&
        purpose !== "download" && purpose !== "stage" && (
          <StagingRequests
            delivery={delivery}
            items={items}
            visible={originals}
            suggest={setSelected}
            preferred={feedback.style}
            selected={selected}
            select={(open) => start(open ? "request" : null)}
            review={review}
            ready={!!studio}
            roomEnabled={!!studio?.roomEnabled && !!studio.presetsOnly && items.length >= 3}
          />
        )}
      {studio?.presetsOnly && studio.roomEnabled && (delivery ? originals : items).length >= 3 && (
        <details
          hidden={!!shared.organizer}
          ref={stage}
          className="realtor-theme mb-4 rounded-xl border border-stone-200 bg-white p-4"
        >
          <summary className="cursor-pointer py-2 text-sm font-semibold">
            Stage a Room · Select 3–5 angles
          </summary>
          <div className="mt-4">
            <StageRoom
              key={roomPreset?.id}
              {...studio}
              items={delivery ? originals : items}
              preset={roomPreset}
              onCopySaved={() => setGeneration((n) => n + 1)}
            />
          </div>
        </details>
      )}
      <div aria-label="Approved gallery" className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {!shared.organizer &&
          photos.map((item, index) => {
            if (
              saved.length &&
              ((filter === "edits" && !item.original) || (filter === "originals" && item.original))
            )
              return null;
            const checked = selected.includes(item.id);
            const blocked =
              !!purpose &&
              ((!checked && selected.length >= (purpose === "request" ? 5 : 50)) ||
                ((purpose === "request" || purpose === "stage") && !!item.original));
            return (
              <button
                key={item.id}
                type="button"
                disabled={blocked}
                aria-pressed={purpose ? checked : undefined}
                aria-describedby={canSave && purpose !== "request" ? galleryId + index : undefined}
                aria-label={
                  purpose
                    ? "Select " + item.label
                    : item.original
                      ? item.label
                      : "Enlarge " + item.label.toLowerCase()
                }
                onClick={() => {
                  if (!purpose || purpose === "stage") {
                    setOpenEditor(purpose === "stage");
                    choose(null);
                    setPreset(undefined);
                    setActive(index);
                    return;
                  }
                  setSelected(checked ? selected.filter((id) => id !== item.id) : [...selected, item.id]);
                }}
                className={
                  "group relative min-h-11 min-w-0 overflow-hidden rounded-xl bg-slate-100 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 " +
                  (checked ? "ring-2 ring-realtor-primary ring-offset-2" : "")
                }
              >
                <img
                  src={item.url}
                  alt={item.original ? item.label : "Approved " + item.label.toLowerCase()}
                  className="aspect-[3/2] w-full object-cover motion-safe:transition-transform group-hover:scale-105"
                  loading="lazy"
                />
                <span
                  id={galleryId + index}
                  className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-2 pt-6 text-xs font-medium !text-white sm:p-3 sm:pt-9 sm:text-sm"
                >
                  {canSave && purpose !== "request" ? item.name : item.label}
                </span>
                {!purpose && feedback.rows.some((r) => r.photo_id === item.id && r.favourite) && (
                  <span
                    aria-label="Favourite"
                    className="absolute right-2 top-2 rounded-full bg-white px-2 py-1 text-sm text-realtor-primary"
                  >
                    ♥
                  </span>
                )}
                {purpose && (
                  <span
                    className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-md bg-white text-sm font-bold text-realtor-primary shadow-sm"
                    aria-hidden
                  >
                    {checked ? (purpose === "download" ? "✓" : selected.indexOf(item.id) + 1) : ""}
                  </span>
                )}
              </button>
            );
          })}
        {active !== null && photos[active] && (
          <Preview
            items={photos}
            photoTool={delivery?.operator && !delivery.preview ? photoTool : undefined}
            initial={active}
            openEditor={openEditor}
            feedback={feedback}
            studio={studio}
            canSave={!!canSave}
            preset={preset}
            close={() => {
              setOpenEditor(false);
              setActive(null);
              setPreset(undefined);
            }}
            onCopySaved={() => setGeneration((n) => n + 1)}
          />
        )}
      </div>
    </>
  );
}
function Preview({
  items,
  photoTool,
  initial,
  openEditor,
  close,
  studio,
  onCopySaved,
  canSave,
  feedback,
  preset,
}: {
  canSave: boolean;
  photoTool?: PhotoTool;
  feedback: ReturnType<typeof usePhotoFeedback>;
  preset?: StagingRequest;
  items: Item[];
  initial: number;
  openEditor: boolean;
  close: () => void;
  studio?: StudioContext;
  onCopySaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(initial);
  const [editing, setEditing] = useState(!!preset || openEditor);
  const editControl = useRef<HTMLButtonElement>(null),
    backControl = useRef<HTMLButtonElement>(null);
  const changedMode = useRef(false);
  useEffect(() => {
    if (changedMode.current) (editing ? backControl : editControl).current?.focus();
  }, [editing]);
  const selectMode = (next: boolean) => {
    changedMode.current = true;
    setEditing(next);
  };
  useEffect(() => {
    const node = dialog.current!,
      opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    node.showModal();
    return () => {
      node.close();
      document.body.style.overflow = overflow;
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const move = (n: number) => setIndex((n + items.length) % items.length);
  return (
    <dialog
      ref={dialog}
      aria-label="Photo preview"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (editing || e.currentTarget.querySelector("dialog[open]")) return;
        if (e.key === "Tab") {
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]),a[href]"),
          ).filter((b) => b.getClientRects().length);
          const first = buttons[0],
            last = buttons[buttons.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          move(index + 1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          move(index - 1);
        } else if (e.key === "Home") {
          e.preventDefault();
          setIndex(0);
        } else if (e.key === "End") {
          e.preventDefault();
          setIndex(items.length - 1);
        }
      }}
      className={
        "m-auto w-[min(100%,1100px)] max-w-full rounded-md border border-slate-300 bg-slate-50 text-slate-900 backdrop:bg-slate-950/70 " +
        (editing ? "overflow-y-auto realtor-theme" : "overflow-y-auto")
      }
      style={{
        maxHeight: "100dvh",
        padding:
          "max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))",
      }}
    >
      {editing && studio ? (
        <div className="space-y-3">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" ref={backControl} className={control} onClick={() => selectMode(false)}>
              Back to {items[index].label?.toLowerCase()}
            </button>
            <button type="button" className={control} onClick={close}>
              Close preview
            </button>
          </header>
          <PhotoStudio
            {...studio}
            preset={preset}
            initialGalleryImageId={items[index].id}
            onCopySaved={onCopySaved}
          />
        </div>
      ) : (
        <div
          className="flex min-h-0 flex-col gap-3"
          style={{
            maxHeight: "calc(100dvh - 48px - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
          }}
        >
          <header className="flex shrink-0 items-center justify-between gap-2">
            <p aria-live="polite" className="text-sm">
              {items[index].label} · {index + 1} of {items.length}
            </p>
            <button autoFocus className={control} onClick={close}>
              Close preview
            </button>
          </header>
          <img
            src={items[index].url}
            alt={items[index].label}
            className="min-h-0 w-full flex-1 object-contain"
            style={{
              maxHeight: "calc(100dvh - 230px - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
            }}
          />
          {(canSave || items[index].original || items.some((p) => p.original === items[index].id)) && (
            <div className="flex flex-wrap items-center justify-center gap-3 text-sm font-semibold text-realtor-primary">
              {items[index].original && items.some((p) => p.id === items[index].original) && (
                <button
                  className="min-h-11 underline"
                  onClick={() => setIndex(items.findIndex((p) => p.id === items[index].original))}
                >
                  View original
                </button>
              )}
              {items.map(
                (p, i) =>
                  p.original === items[index].id && (
                    <button key={p.id} className="min-h-11 underline" onClick={() => setIndex(i)}>
                      {p.id.endsWith(":stage") ? "View staged copy" : "View edited copy"}
                    </button>
                  ),
              )}
              {canSave && (
                <a
                  className="inline-flex min-h-11 items-center underline"
                  href={items[index].downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download {items[index].name}
                </a>
              )}
            </div>
          )}
          <PhotoActions key={items[index].id} feedback={feedback} item={items[index]} />
          {!items[index].original && photoTool?.(items[index])}
          <nav aria-label="Photo controls" className="flex shrink-0 justify-between gap-2">
            <button className={control} onClick={() => move(index - 1)}>
              Previous photo
            </button>
            {studio && !items[index].original && (
              <button type="button" ref={editControl} className={control} onClick={() => selectMode(true)}>
                Edit with AI
              </button>
            )}
            <button className={control} onClick={() => move(index + 1)}>
              Next photo
            </button>
          </nav>
          <div aria-label="Photo thumbnails" className="flex shrink-0 gap-2 overflow-x-auto">
            {items.map((item, n) => (
              <button
                key={item.id}
                aria-label={"Preview photo " + (n + 1)}
                aria-pressed={n === index}
                onClick={() => setIndex(n)}
                className={
                  "min-h-11 min-w-11 shrink-0 overflow-hidden rounded border-2 " +
                  (n === index ? "border-blue-600" : "border-transparent")
                }
              >
                <img src={item.url} alt="" className="h-11 w-16 object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
    </dialog>
  );
}
