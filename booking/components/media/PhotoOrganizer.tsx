"use client";
/* eslint-disable @next/next/no-img-element -- Signed-in proofs must bypass shared optimization. */
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  Eye,
  EyeOff,
  GripVertical,
  LayoutGrid,
  Undo2,
  Users,
} from "lucide-react";
import {
  dropGroup,
  moveGroup,
  reconcile,
  setVisibility,
  visiblePhotos,
  type GalleryPhoto,
  type Layout,
  type SavedLayout,
} from "../../lib/media/gallery-layout";
import { useFinalsDirty } from "./FinalsNavigationOwner";

const button =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-3 py-2 text-sm font-semibold text-realtor-primary hover:bg-realtor-primary/5 disabled:cursor-default disabled:opacity-45 focus-visible:outline focus-visible:outline-2";
const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold !text-white hover:bg-realtor-primary-dark disabled:opacity-45";
const empty: SavedLayout = { order: [], hidden: [], revision: null };
type Settings = {
  bookingId?: string;
  gallery: string;
  preview?: boolean;
  paused?: boolean;
  onCover?: (url: string) => void;
  onOrganizing?: (open: boolean) => void;
};
function requestSignal(controller: AbortController, ms: number) {
  return typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.any([controller.signal, AbortSignal.timeout(ms)])
    : controller.signal;
}
function responseLayout(data: SavedLayout) {
  if (
    !data ||
    !Array.isArray(data.order) ||
    !Array.isArray(data.hidden) ||
    !(typeof data.revision === "string" || data.revision === null)
  )
    throw Error();
  return data;
}

export function useSharedGallery<T extends GalleryPhoto>(photos: T[], settings: Settings) {
  const { bookingId, gallery, preview, paused, onCover, onOrganizing } = settings;
  const url = bookingId
    ? "/api/bookings/" + bookingId + "/photo-layout?" + new URLSearchParams({ gallery })
    : null;
  const [snapshot, setSnapshot] = useState<{ url: string; layout: SavedLayout }>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, edit] = useState(false);
  useEffect(() => onOrganizing?.(editing), [onOrganizing, editing]);
  const [attempt, reload] = useState(0);
  const opener = useRef<HTMLButtonElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const saved = snapshot?.url === url ? snapshot?.layout : undefined;
  const ready = !url || !!saved;
  const layout = reconcile(
    saved ?? empty,
    photos.map((photo) => photo.id),
  );
  const visible = ready ? visiblePhotos(photos, layout) : [];
  const cover = visible[0]?.url ?? "";
  useEffect(() => {
    if (ready) onCover?.(cover);
  }, [ready, cover, onCover]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (!url || typeof BroadcastChannel === "undefined") return;
    let bus: BroadcastChannel;
    try {
      bus = new BroadcastChannel("gallery:" + url);
    } catch {
      return;
    }
    channel.current = bus;
    return () => {
      bus.close();
      channel.current = null;
    };
  }, [url]);

  // Stop background reads during an edit, selection or lightbox session.
  // The server checks the original revision again on every save.
  useEffect(() => {
    if (!url || paused || editing) return;
    let active: AbortController | undefined;
    async function refresh() {
      if (!url || active || document.visibilityState === "hidden") return;
      const controller = (active = new AbortController());
      try {
        const result = await fetch(url, {
          signal: requestSignal(controller, 15000),
          cache: "no-store",
          redirect: "error",
        });
        if (!result.ok) throw Error();
        const data = responseLayout(await result.json());
        if (!controller.signal.aborted) {
          setSnapshot((previous) =>
            previous?.url === url && previous.layout.revision === data.revision
              ? previous
              : { url, layout: data },
          );
          setFailure("");
        }
      } catch {
        if (!controller.signal.aborted) setFailure(url);
      } finally {
        active = undefined;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    channel.current?.addEventListener("message", refresh);
    const bus = channel.current;
    return () => {
      active?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      bus?.removeEventListener("message", refresh);
    };
  }, [url, paused, editing, attempt]);

  function close() {
    edit(false);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }
  const organizer =
    editing && url && saved ? (
      <Organizer
        key={url}
        url={url}
        photos={photos}
        initial={layout}
        revision={saved.revision}
        cancel={close}
        refresh={() => {
          close();
          reload((n) => n + 1);
        }}
        finish={(value) => {
          setSnapshot({ url, layout: value });
          setFailure("");
          setNotice("Gallery saved for both of you.");
          close();
          channel.current?.postMessage("saved");
        }}
      />
    ) : null;
  const trigger =
    url && !preview && !editing && saved ? (
      <button
        ref={opener}
        type="button"
        className={button}
        onClick={() => {
          setNotice("");
          edit(true);
        }}
      >
        <LayoutGrid aria-hidden size={16} />
        Organize photos
      </button>
    ) : null;
  const status =
    editing || !url ? null : !ready && failure !== url ? (
      <p className="text-sm text-realtor-muted" role="status">
        Loading gallery…
      </p>
    ) : failure === url ? (
      <p className="text-sm text-amber-900" role="alert">
        Couldn’t load the shared layout.{" "}
        <button className="min-h-11 underline" onClick={() => reload((n) => n + 1)} type="button">
          Retry
        </button>
      </p>
    ) : notice || layout.hidden.length ? (
      <p className="text-sm text-realtor-muted" role="status">
        {notice}{" "}
        {layout.hidden.length > 0 &&
          (layout.hidden.length === photos.length
            ? "All photos are hidden."
            : layout.hidden.length + " hidden.")}{" "}
        {layout.hidden.length > 0 && !preview && "Open Organize photos to restore them."}
      </p>
    ) : null;
  return { visible, organizer, trigger, status, ready, customized: !!saved?.revision };
}

type Drag = { ids: string[]; target: string; after: boolean };
function Organizer({
  url,
  photos,
  initial,
  revision,
  finish,
  cancel,
  refresh,
}: {
  url: string;
  photos: GalleryPhoto[];
  initial: Layout;
  revision: string | null;
  finish: (layout: SavedLayout) => void;
  cancel: () => void;
  refresh: () => void;
}) {
  const [history, setHistory] = useState<Layout[]>([initial]);
  const [displayHidden, show] = useState(initial.hidden.length === photos.length);
  const [selected, select] = useState<string[]>([]);
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [drag, setDrag] = useState<Drag>();
  const [announcement, announce] = useState("");
  const anchor = useRef("");
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const initialLayout = history[0];
  const layout = history[history.length - 1];
  const dirty = JSON.stringify(layout) !== JSON.stringify(initialLayout);
  const hidden = new Set(layout.hidden);
  const shown = layout.order.filter((id) => hidden.has(id) === displayHidden);
  const byId = new Map(photos.map((photo) => [photo.id, photo]));
  const available = shown.length - selected.length + 1;
  const chosen = new Set(selected);
  const drop = useRef<Drag | undefined>(undefined);
  const saving = useRef<AbortController | null>(null);
  useFinalsDirty(dirty || busy);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    return () => saving.current?.abort();
  }, []);
  function clear() {
    select([]);
    anchor.current = "";
    setPlace("");
  }
  function change(next: Layout, message: string) {
    if (busy || JSON.stringify(next) === JSON.stringify(layout)) return;
    setHistory((old) => [...old, next]);
    announce(message);
    setPlace("");
  }
  function move(position: number) {
    if (!selected.length || position < 1 || position > available) return;
    change(
      moveGroup(layout, selected, position),
      "Moved " + selected.length + " to position " + position + ".",
    );
  }
  function toggle(id: string, range: boolean) {
    if (range && shown.includes(anchor.current)) {
      const a = shown.indexOf(anchor.current),
        b = shown.indexOf(id);
      select([...new Set([...selected, ...shown.slice(Math.min(a, b), Math.max(a, b) + 1)])]);
    } else {
      select(chosen.has(id) ? selected.filter((k) => k !== id) : [...selected, id]);
      anchor.current = id;
    }
    setPlace("");
  }
  function hideOrRestore() {
    change(
      setVisibility(layout, selected, displayHidden),
      displayHidden ? "Restored selected photos." : "Hid selected photos.",
    );
    if (displayHidden && shown.length === selected.length) show(false);
    clear();
  }
  function startDrag(id: string) {
    const ids = chosen.has(id) ? selected : [id];
    select(ids);
    anchor.current = id;
    drop.current = { ids, target: "", after: false };
    setDrag(drop.current);
  }
  function hover(card: HTMLElement, x: number) {
    const current = drop.current;
    if (!current) return;
    const rect = card.getBoundingClientRect();
    const target = card.dataset.photoKey ?? "";
    const after = x > rect.left + rect.width / 2;
    if (current.target === target && current.after === after) return;
    drop.current = { ...current, target, after };
    setDrag(drop.current);
  }
  function endDrag(commit: boolean) {
    const current = drop.current;
    if (commit && current?.target)
      change(
        dropGroup(layout, current.ids, current.target, current.after),
        current.ids.length === 1 ? "Moved one photo." : "Moved " + current.ids.length + " photos.",
      );
    drop.current = undefined;
    setDrag(undefined);
  }
  async function save() {
    if (lock.current || !dirty || conflict) return;
    const controller = new AbortController();
    lock.current = true;
    saving.current = controller;
    setBusy(true);
    setError("");
    try {
      const reply = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...layout, revision }),
        signal: requestSignal(controller, 30000),
        redirect: "error",
      });
      const value = await reply.json();
      if (controller.signal.aborted) return;
      if (!reply.ok) {
        if (reply.status === 409) setConflict(true);
        setError(value.error || "Couldn’t save the gallery. Try again.");
        return;
      }
      finish(responseLayout(value));
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t confirm the save. Your changes are still here.");
    } finally {
      lock.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const segment = (hidden: boolean, label: string, n: number) => (
    <button
      type="button"
      className={
        "flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold " +
        (displayHidden === hidden ? "bg-white text-realtor-primary shadow-sm" : "text-realtor-muted")
      }
      aria-pressed={displayHidden === hidden}
      disabled={busy}
      onClick={() => {
        show(hidden);
        clear();
      }}
    >
      {hidden ? <EyeOff aria-hidden size={16} /> : <Eye aria-hidden size={16} />}
      {label} ({n})
    </button>
  );
  return (
    <section aria-label="Shared photo layout" aria-busy={busy} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            tabIndex={-1}
            ref={heading}
            className="flex items-center gap-2 text-lg font-semibold tracking-tight focus:outline-none"
          >
            <Users size={18} aria-hidden />
            Shared gallery
          </h3>
          <p className="mt-1 max-w-xl text-sm text-realtor-muted">
            Both of you see saved changes. Realtor downloads include only visible photos, numbered in this
            order.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy || !dirty || conflict}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          {error}{" "}
          {conflict && (
            <button type="button" className="min-h-11 font-semibold underline" onClick={refresh}>
              Load latest layout
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-realtor-primary/5 p-1">
          {segment(false, "Visible", photos.length - hidden.size)}
          {segment(true, "Hidden", hidden.size)}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button
            type="button"
            className="min-h-11 font-semibold text-realtor-primary"
            disabled={busy || !shown.length}
            onClick={() => {
              clear();
              if (selected.length !== shown.length) select(shown);
            }}
          >
            {selected.length && selected.length === shown.length ? "Clear selection" : "Select all"}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1 font-semibold disabled:opacity-45"
            disabled={busy || history.length === 1}
            onClick={() => {
              setHistory((old) => old.slice(0, -1));
              clear();
              announce("Undid your last change.");
            }}
          >
            <Undo2 size={17} aria-hidden />
            Undo
          </button>
        </div>
      </div>
      <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-realtor-primary/15 bg-white p-2.5 shadow-sm">
        {!selected.length ? (
          <p className="px-1 py-1.5 text-sm text-realtor-muted">
            {displayHidden
              ? "Select hidden photos to bring them back."
              : "Select one or more photos, then drag or choose a position."}
          </p>
        ) : (
          <>
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-semibold text-realtor-primary"
              disabled={busy}
              aria-label={"Clear " + selected.length + " selected"}
              onClick={clear}
            >
              <span>{selected.length} selected</span> ×
            </button>
            {!displayHidden && selected.length < shown.length && (
              <>
                <button type="button" disabled={busy} className={button} onClick={() => move(1)}>
                  <ArrowUpToLine aria-hidden size={16} />
                  First
                </button>
                <button type="button" disabled={busy} className={button} onClick={() => move(available)}>
                  <ArrowDownToLine aria-hidden size={16} />
                  Last
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    Position
                    <input
                      type="number"
                      min={1}
                      max={available}
                      inputMode="numeric"
                      value={place}
                      placeholder={"1–" + available}
                      disabled={busy}
                      className="min-h-11 w-20 rounded-lg border border-realtor-primary/25 bg-white px-2"
                      onChange={(e) => setPlace(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          move(Number(place));
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={button}
                    disabled={
                      busy ||
                      !Number.isInteger(Number(place)) ||
                      Number(place) < 1 ||
                      Number(place) > available
                    }
                    onClick={() => move(Number(place))}
                  >
                    Move
                  </button>
                </div>
              </>
            )}
            <button type="button" className={button + " ml-auto"} disabled={busy} onClick={hideOrRestore}>
              {displayHidden ? <Eye size={17} aria-hidden /> : <EyeOff size={17} aria-hidden />}
              {displayHidden ? "Restore" : "Hide"} ({selected.length})
            </button>
          </>
        )}
      </div>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {!shown.length && (
        <p className="rounded-xl border border-dashed border-realtor-primary/20 p-5 text-center text-sm text-realtor-muted">
          {displayHidden ? "No hidden photos." : "All photos are hidden. Open Hidden to restore them."}
        </p>
      )}
      <div
        className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4"
        aria-label={displayHidden ? "Hidden photos" : "Visible photos"}
      >
        {shown.map((id, index) => {
          const photo = byId.get(id);
          if (!photo) return null;
          const checked = chosen.has(id),
            target = drag && drag.target === id && !drag.ids.includes(id);
          return (
            <div
              key={id}
              data-photo-key={id}
              className={
                "relative min-w-0 rounded-xl " +
                (checked ? "ring-[3px] ring-realtor-primary ring-offset-2" : "")
              }
              draggable={!busy && !displayHidden}
              onDragStart={(e) => {
                if (displayHidden || busy) {
                  e.preventDefault();
                  return;
                }
                startDrag(id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", "Gallery selection");
              }}
              onDragOver={(e) => {
                if (drop.current) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  hover(e.currentTarget, e.clientX);
                }
              }}
              onDrop={(e) => {
                if (drop.current) {
                  e.preventDefault();
                  hover(e.currentTarget, e.clientX);
                  endDrag(true);
                }
              }}
              onDragEnd={() => endDrag(false)}
            >
              <button
                type="button"
                className="relative block w-full select-none overflow-hidden rounded-xl bg-slate-100 text-left focus-visible:outline focus-visible:outline-2"
                aria-pressed={checked}
                disabled={busy}
                aria-label={"Select " + photo.label}
                onClick={(e) => toggle(id, e.shiftKey)}
              >
                <img
                  draggable={false}
                  alt=""
                  referrerPolicy="no-referrer"
                  src={photo.url}
                  loading="lazy"
                  className={
                    "pointer-events-none aspect-[3/2] w-full object-cover " +
                    (displayHidden ? "opacity-70" : "")
                  }
                />
                <span
                  aria-hidden
                  className={
                    "absolute left-2 top-2 grid h-6 w-6 place-items-center rounded-md border-2 border-white shadow-sm " +
                    (checked ? "bg-realtor-primary !text-white" : "bg-white/85")
                  }
                >
                  {checked && <Check size={17} strokeWidth={3} />}
                </span>
                <span className="absolute inset-x-0 bottom-0 flex min-w-0 items-center gap-2 bg-gradient-to-t from-black/90 to-transparent px-2 pb-2 pt-7 text-xs font-semibold !text-white sm:px-3 sm:pb-3 sm:text-sm">
                  {!displayHidden && (
                    <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 font-semibold text-slate-900">
                      {index + 1}
                    </span>
                  )}
                  <span className="truncate">{photo.label}</span>
                </span>
              </button>
              {!displayHidden && !busy && (
                <span
                  className="absolute right-1 top-1 flex h-10 w-10 touch-none select-none items-center justify-center rounded-lg bg-black/55 !text-white sm:cursor-grab"
                  aria-hidden
                  onPointerDown={(e) => {
                    if (e.pointerType === "mouse" || !e.isPrimary) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    startDrag(id);
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerType === "mouse" || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const card = document
                      .elementFromPoint(e.clientX, e.clientY)
                      ?.closest<HTMLElement>("[data-photo-key]");
                    if (card && e.currentTarget.parentElement?.parentElement === card.parentElement)
                      hover(card, e.clientX);
                  }}
                  onPointerUp={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) endDrag(true);
                  }}
                  onPointerCancel={() => endDrag(false)}
                >
                  <GripVertical size={20} />
                </span>
              )}
              {target && (
                <span
                  aria-hidden
                  className={
                    "pointer-events-none absolute inset-y-0 w-1 rounded-full bg-realtor-primary " +
                    (drag.after ? "-right-2" : "-left-2")
                  }
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-realtor-muted">Hidden photos stay available to both of you under Hidden.</p>
        <button
          type="button"
          className="min-h-11 font-semibold text-realtor-primary"
          disabled={busy}
          onClick={() => {
            change(
              reconcile(
                { order: [], hidden: layout.hidden },
                photos.map((p) => p.id),
              ),
              "Restored the original order.",
            );
            clear();
          }}
        >
          Reset order
        </button>
      </div>
    </section>
  );
}
