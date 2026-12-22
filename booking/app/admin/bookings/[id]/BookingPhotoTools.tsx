"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Aperture, ArrowRight, CheckCircle2, Cloud, ImagePlus, Upload } from "lucide-react";
import { useFinalsDirty } from "@/components/media/FinalsNavigationOwner";
import type { IGuidePhotoOffer } from "@/lib/booking/listing-media";
import {
  listingClient,
  type From,
  type Library,
  type Picked,
  type Revision,
} from "@/lib/booking/finished-client";
import { finishedFiles, fotelloPreview, type PhotoChoice } from "@/lib/booking/finished-files";
import { action } from "@/lib/integrations/fotello/browser";
import { reviewGroups } from "@/lib/integrations/fotello/brackets";
import { EditorError, isProcessing, type Snapshot } from "@/lib/integrations/fotello/editor";
import type { LocalPhoto } from "@/lib/integrations/fotello/preview";
import FotelloEditor from "./FotelloEditor";
import IGuidePhotoImport from "./IGuidePhotoImport";
import { PhotoGrid } from "./FotelloPhotos";

const small = "text-sm leading-relaxed text-realtor-muted";
const link = "min-h-11 text-sm font-semibold underline underline-offset-4 disabled:opacity-40";
const secondary = "studio-secondary gap-2 disabled:opacity-50";
const card =
  "flex min-w-0 items-center gap-3 rounded-xl border border-realtor-primary/20 bg-white p-4 text-left hover:border-realtor-primary focus-visible:ring-2 disabled:opacity-50";
const icon =
  "grid size-10 shrink-0 place-items-center rounded-lg bg-realtor-primary/10 text-realtor-primary";
const summary =
  "flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 px-1 py-2 text-sm font-semibold";
const count = (n: number) => n + (n === 1 ? " photo" : " photos");
type Notice = { text: string; undo?: Revision };

export default function BookingPhotoTools({
  bookingId,
  fotello,
  fotelloInGallery = 0,
  iGuideOffer,
  lightroom,
}: {
  bookingId: string;
  fotello: boolean;
  fotelloInGallery?: number;
  iGuideOffer?: IGuidePhotoOffer | null;
  lightroom?: ReactNode;
}) {
  const router = useRouter();
  const [session, setSession] = useState<Snapshot>();
  const [showLightroom, setShowLightroom] = useState(false);
  const [source, setSource] = useState<From>();
  const [library, setLibrary] = useState<Library>();
  const [choices, setChoices] = useState<PhotoChoice[]>([]);
  const [skipped, setSkipped] = useState<Set<LocalPhoto>>(new Set());
  const [archive, setArchive] = useState<string>();
  const [already, setAlready] = useState(0);
  const [imported, setImported] = useState(fotelloInGallery);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const order = useRef<HTMLDetailsElement>(null);
  const refreshRef = useRef<() => Promise<void>>(null);
  const active = useRef<AbortController | null>(null);
  const verified = useRef(new Map<string, Picked>());
  const reviewing = busy.startsWith("Loading");
  const committing = busy === "Adding to listing…" || busy === "Undoing…";
  const shots = session?.batch?.shots ?? [];
  const ready = shots.filter((s) => s.status === "completed").length;
  const waiting = shots.some(isProcessing);
  const label =
    ready && imported
      ? ready > imported
        ? ready - imported + " to add · " + imported + " in gallery"
        : waiting
          ? "More edits in progress"
          : "All edits added"
      : ready
        ? ready + (ready === 1 ? " edit ready" : " edits ready")
        : waiting
          ? "Editing in progress"
          : session?.listingId && !shots.length
            ? "Get the linked gallery"
            : "Choose finished edits";
  const selected = choices.filter((p) => !skipped.has(p));
  const hasChoices = choices.length > 0;
  useFinalsDirty(!!busy || hasChoices);
  // The expanded panel can be taller than the initial page. Align it once
  // after loading, without moving someone who has already scrolled past it.
  const loaded = hasChoices && !reviewing;
  useEffect(() => {
    const el = panel.current;
    if (loaded && el && el.getBoundingClientRect().top >= 0) el.scrollIntoView({ block: "start" });
  }, [loaded]);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!archive) return;
    const timer = setTimeout(() => setArchive(undefined), 50 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [archive]);

  function reveal() {
    panel.current?.scrollIntoView({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }
  function reset() {
    active.current?.abort();
    active.current = null;
    setBusy("");
    setError("");
    setSource(undefined);
    setChoices([]);
    setLibrary(undefined);
    setSkipped(new Set());
    setArchive(undefined);
    setAlready(0);
    verified.current.clear();
  }
  async function run(message: string, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(message);
    setError("");
    try {
      await task(controller.signal);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(
        e instanceof EditorError
          ? e.message
          : "Connection interrupted. Check the gallery before retrying.",
      );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy("");
      }
    }
  }

  function receive(files?: File[]) {
    if (active.current || (!files && choices.length)) return;
    const from = files ? "device" : "fotello";
    reset();
    setSource(from);
    reveal();
    void run("Loading photos…", async (signal) => {
      if (!files && waiting) {
        await refreshRef.current?.();
        signal.throwIfAborted();
      }
      const current = await listingClient(bookingId, signal).status(from);
      signal.throwIfAborted();
      setLibrary(current);
      if (files) {
        const local = await finishedFiles(files, signal);
        signal.throwIfAborted();
        setChoices(local);
        return;
      }
      const all = current.ready ?? [];
      const todo = all.filter((p) => !p.added);
      setAlready(all.length - todo.length);
      setImported(all.length - todo.length);
      const api = listingClient(bookingId, signal, current);
      let failed = 0;
      // Load small groups in parallel but keep the shoot order stable as they appear.
      for (let i = 0; i < todo.length; i += 3) {
        signal.throwIfAborted();
        setBusy("Loading previews… " + i + " of " + todo.length);
        const group = todo.slice(i, i + 3);
        const responses = await Promise.allSettled(group.map((item) => api.preview(item.receipt)));
        signal.throwIfAborted();
        const next: PhotoChoice[] = [];
        for (const [index, response] of responses.entries()) {
          if (response.status === "rejected") {
            const e = response.reason;
            if (
              e instanceof EditorError &&
              (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 503)
            )
              throw e;
            failed++;
          } else if (response.value.added) {
            setAlready((n) => n + 1);
          } else if (response.value.image) {
            const item = group[index];
            next.push(fotelloPreview(item.index, response.value.image, item.receipt));
          } else {
            failed++;
          }
        }
        if (next.length) setChoices((old) => [...old, ...next]);
      }
      if (failed)
        setError(count(failed) + " unavailable. Reopen From Fotello to retry or use the full-size ZIP.");
    });
  }

  function getArchive() {
    void run("Preparing ZIP…", async (signal) => {
      const url = "/api/admin/fotello/" + bookingId;
      const { session: s } = await action(url, signal, "status");
      if (
        !s.listingId ||
        (session && s.listingId !== session.listingId) ||
        (library && library.name !== s.name)
      )
        throw new EditorError("The Fotello link changed. Reopen the booking to review it.");
      const result = await action(url, signal, "download", s.revision);
      signal.throwIfAborted();
      if (!result.url || !result.counts?.processed)
        throw new EditorError("No finished JPEGs available yet.");
      setArchive(result.url);
    });
  }
  function showOrder() {
    reset();
    if (!order.current) return;
    order.current.open = true;
    requestAnimationFrame(() => order.current?.scrollIntoView({ block: "start" }));
  }
  function add() {
    if (!source || !library || !selected.length) return;
    void run("Checking photos…", async (signal) => {
      const result = await listingClient(bookingId, signal, library).add(
        source,
        selected,
        setBusy,
        verified.current,
      );
      signal.throwIfAborted();
      const skippedCount = selected.length - result.count;
      setImported(result.fotello);
      setNotice({
        text:
          count(result.count) +
          " added to the listing." +
          (skippedCount ? " " + skippedCount + " already in the gallery." : ""),
        undo: { key: library.key, gallery: result.gallery },
      });
      reset();
      router.refresh();
      reveal();
    });
  }
  function undo(revision: Revision) {
    void run("Undoing…", async (signal) => {
      const result = await listingClient(bookingId, signal, revision).undo();
      signal.throwIfAborted();
      setImported(result.fotello);
      setNotice({ text: "Removed the last addition. Your originals are safe." });
      router.refresh();
    });
  }

  return (
    <section
      aria-label="Add to listing"
      className="studio-panel min-w-0 !scroll-mt-3 space-y-3 p-4 focus:outline-none sm:p-5 md:!scroll-mt-20"
      tabIndex={-1}
      ref={panel}
    >
      <input
        type="file"
        hidden
        multiple
        accept="image/jpeg,.jpg,.jpeg,.zip"
        aria-label="Choose finished JPEGs or Fotello ZIP"
        ref={input}
        disabled={!!busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) receive(files);
        }}
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            {!source ? "Add to listing" : source === "fotello" ? "From Fotello" : "Your photos"}
          </h2>
          <p className={small}>
            {source && library ? library.name : "Review finished photos without ordering new edits."}
          </p>
        </div>
        {source && (
          <button
            type="button"
            className={link}
            disabled={committing}
            onClick={() => {
              reset();
              reveal();
            }}
          >
            {busy ? "Cancel" : "Back"}
          </button>
        )}
      </div>
      {!source && (
        <>
          <div className={"grid gap-3 " + (fotello ? "sm:grid-cols-2" : "")}>
            {fotello && (
              <button type="button" className={card} disabled={!!busy} onClick={() => receive()}>
                <span className={icon}>
                  <Aperture aria-hidden size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">From Fotello</span>
                  <span className={ready ? "text-sm font-medium text-emerald-800" : small}>{label}</span>
                </span>
                <ArrowRight size={18} aria-hidden />
              </button>
            )}
            <button
              type="button"
              className={card}
              disabled={!!busy}
              onClick={() => input.current?.click()}
            >
              <span className={icon}>
                <ImagePlus aria-hidden size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Upload my photos</span>
                <span className={small}>Finished JPEGs or Fotello ZIP</span>
              </span>
              <ArrowRight size={18} aria-hidden />
            </button>
          </div>
          {!busy && iGuideOffer && (
            <IGuidePhotoImport
              key={iGuideOffer.batch}
              bookingId={bookingId}
              offer={iGuideOffer}
              onAdded={(text) => setNotice({ text })}
            />
          )}
          {notice && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-950"
            >
              <CheckCircle2 aria-hidden size={18} />
              <span className="min-w-0 flex-1">{notice.text}</span>
              {notice.undo && (
                <button
                  type="button"
                  className={link}
                  disabled={!!busy}
                  onClick={() => undo(notice.undo!)}
                >
                  Undo
                </button>
              )}
            </div>
          )}
        </>
      )}
      {source === "fotello" && library && (
        <div className="space-y-2 text-sm">
          {!library.linked && !library.total ? (
            <>
              <p>No Fotello job is linked to this shoot yet.</p>
              <button type="button" className={secondary} onClick={showOrder}>
                Open Fotello setup
              </button>
            </>
          ) : !library.total ? (
            <p>Download this linked job’s ZIP, then choose it here to review your photos.</p>
          ) : (
            <p>
              {library.ready?.length} of {library.total} edits ready.
              {already ? " " + already + " already included." : ""}
            </p>
          )}
          {!!library.total && library.ready?.length === already && !busy && waiting && (
            <button type="button" className={secondary} onClick={() => receive()}>
              Check again
            </button>
          )}
          {!!library.total && !library.ready?.length && !busy && !waiting && (
            <button type="button" className={secondary} onClick={showOrder}>
              Check Fotello job
            </button>
          )}
          {library.linked && (!library.total || !!error || !!archive) && !busy && (
            <div className="flex flex-wrap items-center gap-2">
              {archive ? (
                <a className={secondary} href={archive} target="_blank" rel="noopener noreferrer">
                  Download ZIP
                </a>
              ) : (
                <button type="button" className={secondary} onClick={getArchive}>
                  Prepare full-size ZIP
                </button>
              )}
              <button type="button" className={secondary} onClick={() => input.current?.click()}>
                {choices.length ? "Use ZIP instead" : "Choose ZIP or JPEGs"}
              </button>
            </div>
          )}
        </div>
      )}
      {!!choices.length && library && (
        <fieldset disabled={!!busy && !reviewing} className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 text-sm">
            <strong className="mr-auto">
              {selected.length} of {choices.length} selected
            </strong>
            <button
              className={link}
              type="button"
              disabled={!!busy || !skipped.size}
              onClick={() => setSkipped(new Set())}
            >
              Select all
            </button>
            <button
              className={link}
              type="button"
              disabled={!!busy || !selected.length}
              onClick={() => setSkipped(new Set(choices))}
            >
              Clear
            </button>
          </div>
          <PhotoGrid
            finished
            rows={
              reviewGroups(
                choices,
                choices.map(() => 1),
                skipped,
              ).rows
            }
            skipped={skipped}
            byFile={false}
            adjust={() => {}}
            toggle={(photos, include) =>
              setSkipped((old) => {
                const next = new Set(old);
                for (const photo of photos)
                  if (include) next.delete(photo);
                  else next.add(photo);
                return next;
              })
            }
          />
          <p className={small}>
            Only checked photos will be added to the shared gallery
            {library.download ? " with downloads enabled" : " for viewing only"}. No email will be sent.
          </p>
          <button
            type="button"
            className="studio-primary w-full disabled:opacity-50 sm:w-auto"
            disabled={!!busy || !selected.length}
            onClick={add}
          >
            Add {count(selected.length)} to listing
          </button>
        </fieldset>
      )}
      {busy && (
        <p role="status" className="text-sm font-medium">
          {busy}
        </p>
      )}
      {error && (
        <p role="alert" className="break-words text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      {(fotello || lightroom) && (
        <div
          hidden={!!source}
          className="divide-y divide-realtor-primary/10 border-t border-realtor-primary/10"
        >
          {fotello && (
            <details ref={order} className="group scroll-mt-20">
              <summary className={summary}>
                <Upload size={16} aria-hidden />
                <span>{session && !session.canEdit ? "Fotello job" : "Send originals to Fotello"}</span>
                <span className="ml-auto text-xs font-normal text-realtor-muted">
                  {session && !session.canEdit ? "Manage link" : "Fees may apply"}
                </span>
                <ArrowRight aria-hidden className="group-open:rotate-90" size={16} />
              </summary>
              <FotelloEditor
                bookingId={bookingId}
                refreshRef={refreshRef}
                onSession={setSession}
                onReceive={() => {
                  if (order.current) order.current.open = false;
                  receive();
                }}
              />
            </details>
          )}
          {lightroom && (
            <details
              className="group"
              onToggle={(e) => {
                if (e.currentTarget.open) setShowLightroom(true);
              }}
            >
              <summary className={summary}>
                <Cloud size={16} aria-hidden />
                Lightroom Cloud
                <span className="ml-auto text-xs font-normal text-realtor-muted">
                  Optional touch-ups
                </span>
                <ArrowRight aria-hidden className="group-open:rotate-90" size={16} />
              </summary>
              {showLightroom && lightroom}
            </details>
          )}
        </div>
      )}
    </section>
  );
}
