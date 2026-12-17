"use client";
/* eslint-disable @next/next/no-img-element -- Same private thumbnails as the signed-in gallery. */

import { useEffect, useRef, useState } from "react";
import { Download, Sparkles, X } from "lucide-react";
import {
  PHOTO_STUDIO_STYLES,
  ROOM_TYPES,
  STYLE_DETAILS,
  type Room,
  type Style,
} from "@/lib/media/photo-studio/options";
import {
  stagingArchive,
  stagingInstructions,
  stagingRequest,
  type Angle,
} from "@/lib/media/photo-studio/iguide-staging";
import type { usePhotoFeedback } from "./PhotoFeedback";

const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary disabled:opacity-50";
const primary = button + " !bg-realtor-primary !text-white";
const select =
  "mt-1 block min-h-11 w-full rounded-lg border border-realtor-primary/20 bg-white px-3 text-base font-normal";

export function StagingButton({ label, open }: { label: string; open: () => void }) {
  return (
    <button type="button" className={primary} onClick={open}>
      <Sparkles size={17} aria-hidden />
      {label}
    </button>
  );
}

export default function IGuideStaging({
  bookingId,
  items,
  initial,
  download,
  feedback,
  close,
}: {
  bookingId: string;
  items: Angle[];
  initial: string;
  download: boolean;
  feedback: ReturnType<typeof usePhotoFeedback>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const transfer = useRef<AbortController | null>(null);
  const [ids, setIds] = useState(initial ? [initial] : []);
  const angles = ids.flatMap((id) => items.filter((item) => item.id === id));
  const note = feedback.rows.find((row) => row.photo_id === initial && row.status === "open")?.note;
  const requested = note?.startsWith("Virtual staging · ")
    ? stagingRequest(note.slice("Virtual staging · ".length))
    : null;
  const [room, setRoom] = useState<Room>(requested?.room ?? ROOM_TYPES[0]);
  const [style, setStyle] = useState<Style>(
    requested?.style ??
      PHOTO_STUDIO_STYLES.find((s) => s === feedback.style) ??
      PHOTO_STUDIO_STYLES[0],
  );
  const [declutter, setDeclutter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [copied, setCopied] = useState("");
  const staff = feedback.staff;
  const plan = { room, style, declutter };
  const instructions = angles.length
    ? stagingInstructions(
        angles.map((a) => a.name),
        plan,
      )
    : "";
  const selected = !!angles.length && angles.length === ids.length;
  const locked = busy || feedback.busy;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      transfer.current?.abort();
      node.close();
    };
  }, []);

  async function prepare() {
    if (!selected || !staff || !download || transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setBusy(true);
    report("");
    try {
      const archive = await stagingArchive(bookingId, angles, plan, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([new Uint8Array(archive)], { type: "application/zip" }),
      );
      link.download = declutter ? "declutter.zip" : "virtual-staging.zip";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      if (!controller.signal.aborted)
        report("Couldn’t prepare this ZIP. Refresh the gallery or choose fewer photos.");
    } finally {
      transfer.current = null;
      setBusy(false);
    }
  }

  async function request() {
    if (!staff && selected && (await feedback.change(initial, "stage", room + " · " + style)))
      close();
  }

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label="Virtual staging"
      className="m-auto max-h-[92dvh] w-[min(96vw,1080px)] max-w-none overflow-y-auto rounded-2xl bg-white p-0 text-realtor-text shadow-xl backdrop:bg-black/70"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-realtor-primary/10 bg-white px-4 py-2 sm:px-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Sparkles size={20} aria-hidden />
          {staff ? "Virtual staging" : "Request virtual staging"}
        </h2>
        <button type="button" aria-label="Close staging" onClick={close} className="p-3">
          <X size={20} />
        </button>
      </header>
      {staff && (
        <p className="bg-realtor-primary/5 px-4 py-3 text-sm leading-relaxed sm:px-6">
          AI editing is off for iGUIDE photos.{" "}
          {download
            ? "Prepare a ZIP with the photos and editing instructions. Your originals stay unchanged."
            : "Copy your editing instructions. Photo downloads are off for this booking."}
        </p>
      )}
      <div className="grid gap-5 p-4 sm:p-6 md:grid-cols-[minmax(0,1.6fr)_minmax(265px,1fr)]">
        {staff ? (
          <section className="min-w-0 space-y-3">
            <h3 className="flex flex-wrap justify-between gap-2 font-semibold">
              Choose angles of one room{" "}
              <span className="text-realtor-muted" aria-live="polite">
                {angles.length} / 5
              </span>
            </h3>
            <p className="text-sm text-realtor-muted">
              Pick the clearest view first. It will be the reference for the other angles.
            </p>
            <div className="grid max-h-[35dvh] grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3 md:max-h-[58dvh]">
              {items.map((item) => {
                const n = ids.indexOf(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busy || (n < 0 && ids.length >= 5)}
                    aria-pressed={n >= 0}
                    aria-label={"Select " + item.name}
                    onClick={() =>
                      setIds(n < 0 ? [...ids, item.id] : ids.filter((id) => id !== item.id))
                    }
                    className="relative aspect-[3/2] overflow-hidden rounded-lg bg-stone-100 aria-pressed:ring-2 aria-pressed:ring-realtor-primary aria-pressed:ring-offset-1 disabled:opacity-50"
                  >
                    <img
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                      alt=""
                      src={item.url}
                    />
                    <span className="absolute bottom-1 left-1 rounded-md bg-black/75 px-2 py-1 text-xs !text-white">
                      {item.name}
                    </span>
                    {n >= 0 && (
                      <span className="absolute right-1 top-1 rounded-md bg-realtor-primary px-2 py-1 text-xs font-semibold !text-white">
                        {n === 0 ? "Reference" : n + 1}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ) : (
          selected && (
            <img
              src={angles[0].url}
              alt={angles[0].name}
              className="max-h-[53dvh] w-full rounded-xl object-contain"
              referrerPolicy="no-referrer"
            />
          )
        )}
        <div className="min-w-0 space-y-4 text-sm">
          {staff && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Editing task">
              {["Stage", "Declutter"].map((name, i) => (
                <button
                  type="button"
                  key={name}
                  disabled={busy}
                  className={declutter === !!i ? primary : button}
                  aria-pressed={declutter === !!i}
                  onClick={() => setDeclutter(!!i)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <label className="block font-semibold">
            Room
            <select
              className={select}
              value={room}
              disabled={locked}
              onChange={(e) => setRoom(e.target.value as Room)}
            >
              {ROOM_TYPES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          {!declutter && (
            <>
              <label className="block font-semibold">
                Style
                <select
                  className={select}
                  value={style}
                  disabled={locked}
                  onChange={(e) => setStyle(e.target.value as Style)}
                >
                  {PHOTO_STUDIO_STYLES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <div className="flex gap-1" aria-hidden>
                {STYLE_DETAILS[style].colours.map((color) => (
                  <span
                    key={color}
                    className="h-5 flex-1 rounded-md"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <p className="text-realtor-muted">{STYLE_DETAILS[style].description}</p>
            </>
          )}
          {staff ? (
            <>
              {download && (
                <button
                  type="button"
                  className={primary + " w-full"}
                  disabled={!selected || busy}
                  aria-busy={busy}
                  onClick={prepare}
                >
                  <Download size={17} aria-hidden />
                  {busy
                    ? "Preparing…"
                    : declutter
                      ? "Download decluttering ZIP"
                      : "Download staging ZIP"}
                </button>
              )}
              {selected && (
                <>
                  <button
                    type="button"
                    className={button + " w-full"}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(instructions);
                        setCopied(instructions);
                        report("");
                      } catch {
                        report("Open Editing instructions below to copy the text.");
                      }
                    }}
                  >
                    {copied === instructions ? "Instructions copied" : "Copy instructions"}
                  </button>
                  <details>
                    <summary className="cursor-pointer font-semibold">Editing instructions</summary>
                    <p className="mt-2 select-text whitespace-pre-line">{instructions}</p>
                  </details>
                </>
              )}
            </>
          ) : (
            <>
              <p>Your photographer will review this request. No photo is generated or replaced.</p>
              <button
                type="button"
                disabled={!selected || locked || !!note}
                className={primary}
                onClick={request}
              >
                {feedback.busy ? "Sending…" : note ? "Request pending" : "Send staging request"}
              </button>
            </>
          )}
          {(error || (!staff && feedback.error)) && (
            <p role="alert" className="text-amber-800">
              {error || feedback.error}
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
