"use client";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Expand, ImageOff, X } from "lucide-react";
import { reviewGroups } from "@/lib/integrations/fotello/brackets";
import { drawPreview, type LocalPhoto } from "@/lib/integrations/fotello/preview";
import type { Exposure } from "@/lib/integrations/fotello/editor";

const grid =
  "grid max-h-[min(58dvh,42rem)] grid-cols-2 gap-2 overflow-y-auto p-1 sm:gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";
const badge = "rounded bg-black/70 px-1.5 py-1 text-[11px] font-semibold leading-none text-[#fff]";
const target = "inline-flex size-11 shrink-0 items-center justify-center rounded-md";

function LocalImage({ photo, large = false }: { photo?: LocalPhoto; large?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState<LocalPhoto>();
  const unavailable = !photo?.preview || failed === photo;
  useEffect(() => {
    const el = canvas.current;
    if (!el || unavailable || !photo) return;
    let task: AbortController | undefined;
    function release() {
      task?.abort();
      task = undefined;
      // Release the backing store as soon as a tile leaves the scroll area.
      if (el) el.width = el.height = 0;
    }
    function render() {
      if (task || !el || !photo) return;
      const controller = new AbortController();
      task = controller;
      void drawPreview(photo, el, large ? 2048 : 480, controller.signal).catch(() => {
        if (!controller.signal.aborted) setFailed(photo);
      });
    }
    if (large || typeof IntersectionObserver === "undefined") {
      render();
      return release;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) render();
        else release();
      },
      { rootMargin: "180px" },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      release();
    };
  }, [photo, large, unavailable]);
  if (unavailable)
    return (
      <span className="flex h-full w-full items-center justify-center gap-1 bg-realtor-soft text-xs text-realtor-muted">
        <ImageOff size={15} aria-hidden /> No preview
      </span>
    );
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={"Preview of " + photo.file.name}
      className="block h-full w-full object-contain"
    />
  );
}

function Filename({ name }: { name: string }) {
  // Retain the distinguishing frame number at the end of long DJI filenames.
  return (
    <span dir="rtl" title={name} className="block truncate text-left text-xs font-medium">
      <bdi dir="ltr">{name}</bdi>
    </span>
  );
}

function PhotoCheck({
  label,
  count,
  total,
  toggle,
}: {
  label: string;
  count: number;
  total: number;
  toggle: (include: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="size-5 shrink-0 cursor-pointer rounded accent-realtor-primary ring-2 ring-white"
      ref={(el) => {
        if (el) el.indeterminate = count > 0 && count < total;
      }}
      checked={count === total}
      onChange={(e) => toggle(e.target.checked)}
    />
  );
}

export function PhotoGrid({
  rows,
  skipped,
  byFile,
  toggle,
  adjust,
  finished = false,
}: {
  rows: ReturnType<typeof reviewGroups<LocalPhoto>>["rows"];
  skipped: ReadonlySet<LocalPhoto>;
  byFile: boolean;
  toggle: (photos: LocalPhoto[], include: boolean) => void;
  adjust: (index: number) => void;
  finished?: boolean;
}) {
  const [view, setView] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  const frames = rows.flatMap(({ members, selected, start, cover }, group) =>
    members.map((photo, i) => ({
      photo,
      members,
      selected,
      group,
      i,
      index: start + i,
      cover: photo === cover,
    })),
  );
  const current = view !== undefined ? frames[view] : undefined;
  function check(frame: (typeof frames)[number]) {
    const whole = !byFile && frame.members.length > 1;
    return (
      <PhotoCheck
        label={whole ? "Include HDR set " + (frame.group + 1) : "Include " + frame.photo.file.name}
        count={whole ? frame.selected.length : Number(!skipped.has(frame.photo))}
        total={whole ? frame.members.length : 1}
        toggle={(include) => toggle(whole ? frame.members : [frame.photo], include)}
      />
    );
  }
  function move(delta: number) {
    if (current && frames[current.index + delta]) setView(current.index + delta);
  }
  return (
    <>
      <ol
        className={finished
          ? grid + " !max-h-[clamp(10rem,calc(100dvh_-_27rem_-_env(safe-area-inset-bottom)),42rem)]"
          : grid}
        aria-label={finished ? "Finished photos" : byFile ? "Original files" : "Photo groups"}
      >
        {frames.map((frame) => {
          if (!byFile && !frame.cover) return null;
          const { photo, members, selected, group, index, i } = frame;
          const included = byFile ? !skipped.has(photo) : selected.length > 0;
          const count = members.length;
          const caption =
            finished ? (included ? "Selected" : "") : count === 1
              ? "Single"
              : byFile
                ? "Set " + (group + 1) + " · " + (i + 1) + "/" + count
                : "HDR · " + (included && selected.length < count ? selected.length + "/" : "") + count;
          return (
            <li key={byFile ? index : group} className="min-w-0">
              <div
                className={
                  "relative rounded-lg border bg-white " +
                  (included
                    ? "border-realtor-primary ring-1 ring-realtor-primary"
                    : "border-realtor-primary/20")
                }
              >
                <label className="block cursor-pointer rounded-lg focus-within:ring-2 focus-within:ring-realtor-primary focus-within:ring-offset-2">
                  <span
                    className={
                      "block aspect-[3/2] overflow-hidden rounded-t-[7px] bg-realtor-soft " +
                      (included ? "" : "opacity-50")
                    }
                  >
                    <LocalImage photo={photo} />
                  </span>
                  <span className="absolute left-0 top-0 grid size-11 place-items-center">
                    {check(frame)}
                  </span>
                  <span className="block space-y-1 px-2 py-2">
                    <Filename name={photo.file.name} />
                    <span className="flex flex-wrap items-center justify-between gap-1 text-xs text-realtor-muted">
                      <span className="font-semibold">{caption}</span>
                      {!included
                        ? "Skipped"
                        : byFile && photo.ev !== undefined
                          ? (photo.ev > 0 ? "+" : "") + Number(photo.ev.toFixed(1)) + " EV"
                          : null}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  className={target + " absolute right-0 top-0"}
                  aria-label={"Enlarge " + photo.file.name}
                  onClick={() => {
                    setView(index);
                    dialog.current?.showModal();
                  }}
                >
                  <span className={badge + " !p-1.5"}>
                    <Expand size={15} />
                  </span>
                </button>
              </div>
              {byFile && index > 0 && (
                <button
                  className="min-h-11 w-full text-xs font-semibold underline underline-offset-2"
                  type="button"
                  onClick={() => adjust(index)}
                >
                  {i === 0 ? "Join previous" : "Split here"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <dialog
        ref={dialog}
        aria-label="Photo preview"
        className="m-auto w-[min(94vw,68rem)] overflow-auto rounded-xl bg-white p-3 text-realtor-text backdrop:bg-black/75"
        onClose={() => setView(undefined)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") move(1);
          if (e.key === "ArrowLeft") move(-1);
        }}
      >
        <div className="flex items-center justify-between gap-2 pb-2">
          <div aria-live="polite" className="min-w-0 break-all text-sm font-semibold">
            {current?.photo.file.name}
            {current && (
              <p className="text-xs font-normal text-realtor-muted">
                {current.index + 1} of {frames.length} ·{" "}
                {finished ? "Finished photo" : current.members.length === 1
                  ? "Single"
                  : "HDR set " +
                    (current.group + 1) +
                    " · " +
                    (current.i + 1) +
                    "/" +
                    current.members.length}
                {current.photo.ev !== undefined && " · " + Number(current.photo.ev.toFixed(1)) + " EV"}
              </p>
            )}
          </div>
          <button
            type="button"
            className={target}
            aria-label="Close preview"
            onClick={() => dialog.current?.close()}
          >
            <X size={21} />
          </button>
        </div>
        {current && (
          <>
            <div className="h-[min(65dvh,70vw)] rounded-lg bg-realtor-soft">
              <LocalImage key={current.index} photo={current.photo} large />
            </div>
            <div className="flex items-center justify-between gap-1 pt-2">
              <button
                type="button"
                className={target + " disabled:opacity-40"}
                aria-label="Previous photo"
                disabled={!current.index}
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </button>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
                {check(current)}
                {!byFile && current.members.length > 1 ? "Include HDR set" : "Include photo"}
              </label>
              <button
                type="button"
                className={target + " disabled:opacity-40"}
                aria-label="Next photo"
                disabled={current.index === frames.length - 1}
                onClick={() => move(1)}
              >
                <ChevronRight />
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

export function UploadPhotos({
  files,
  previews,
  uploading,
}: {
  files: Exposure[];
  previews: ReadonlyMap<string, LocalPhoto>;
  uploading: boolean;
}) {
  const active = uploading && files.find((file) => !file.ready);
  return (
    <ol className={grid + " !max-h-64"} aria-label="Upload progress">
      {files.map((file) => (
        <li key={file.hash} className="min-w-0 space-y-1">
          <div className="relative aspect-[3/2] overflow-hidden rounded-md bg-realtor-soft">
            <LocalImage photo={previews.get(file.hash)} />
            <span className={badge + " absolute bottom-1 left-1 flex items-center gap-1"}>
              {file.ready ? (
                <>
                  <Check size={13} /> Uploaded
                </>
              ) : !previews.has(file.hash) ? (
                "File needed"
              ) : file === active ? (
                "Uploading…"
              ) : (
                "Queued"
              )}
            </span>
          </div>
          <Filename name={file.name} />
        </li>
      ))}
    </ol>
  );
}
