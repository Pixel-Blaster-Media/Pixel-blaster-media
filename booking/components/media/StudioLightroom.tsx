"use client";

import { useState } from "react";
import { Check, Download, Upload } from "lucide-react";

export type LightroomPhoto = { id: string; label: string; url: string };
type Mode = "iguide" | "uploads" | "fotello";
type Draft = { file: File; id?: string };

async function upload(bookingId: string, file: File) {
  const response = await fetch("/api/admin/lightroom/" + bookingId, {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op: "upload" }),
  });
  if (!response.ok) throw Error("Cannot prepare this upload. Check the booking and refresh.");
  const { id, url } = await response.json();
  const target = new URL(url);
  if (target.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin ||
      !target.pathname.startsWith("/storage/v1/object/upload/sign/pbm-lightroom-private-v1/studio/") ||
      !target.pathname.endsWith("/sources/" + id + ".jpg")) throw Error("Invalid destination");
  const put = await fetch(target, {
    method: "PUT", body: file, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "false", "Cache-Control": "max-age=0" },
    signal: AbortSignal.timeout(180000),
  });
  if (!put.ok) throw Error("Upload failed");
  return id as string;
}

export function StudioSources({ bookingId, photos, fotello, batch, busy, send }: {
  bookingId: string; photos: LightroomPhoto[]; fotello: number; batch?: string | null;
  busy: boolean; send: (fields: object) => Promise<unknown>;
}) {
  const [source, setSource] = useState<Mode>();
  const [selection, setSelection] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft[]>([]);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const options: [Mode, string][] = [];
  if (photos.length) options.push(["iguide", "iGUIDE"]);
  if (fotello) options.push(["fotello", "Fotello"]);
  options.push(["uploads", "Upload JPEGs"]);
  const mode = options.find(([key]) => key === source)?.[0] ?? options[0][0];
  const selected = photos.filter((p) => selection.includes(p.id));
  const count = mode === "iguide" ? selected.length : mode === "fotello" ? fotello : draft.length;
  const disabled = busy || !!progress;

  async function submit() {
    if (disabled || !count) return;
    setError("");
    try {
      if (mode === "uploads") {
        const files = [...draft];
        for (const [i, entry] of files.entries()) {
          if (entry.id) continue;
          setProgress("Uploading " + (i + 1) + " of " + files.length + "…");
          files[i] = { ...entry, id: await upload(bookingId, entry.file) };
          setDraft([...files]);
        }
        setProgress("Starting sync…");
        await send({ source: mode, versions: files.map((f) => f.id) });
      } else if (mode === "iguide") {
        await send({ source: mode, versions: selected.map((p) => p.id) });
      } else {
        await send({ source: mode, count, batch });
      }
    } catch {
      setError("Upload interrupted. Check your connection and try again. Keep this page open while uploading.");
    } finally {
      setProgress("");
    }
  }

  return (
    <div className="min-w-0 space-y-3">
      <p>Send one set of photos for this booking. Edit in <strong>Recently Added</strong> on your iPad and flag your Picks to bring them back here privately.</p>
      {options.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Photo source">
          {options.map(([key, title]) => (
            <button type="button" key={key} disabled={disabled} aria-pressed={key === mode}
              className={key === mode ? "studio-primary" : "studio-secondary"}
              onClick={() => { setSource(key); setError(""); }}>{title}</button>
          ))}
        </div>
      )}
      {mode === "iguide" && (
        <>
          <p className="text-realtor-muted">Choose up to 100 visible photos in gallery order.</p>
          <div className="grid max-h-80 grid-cols-3 gap-2 overflow-auto p-1 sm:grid-cols-5 lg:grid-cols-6">
            {photos.map((p, i) => {
              const on = selection.includes(p.id);
              return (
                <button key={p.id} type="button" aria-pressed={on} aria-label={"Photo " + (i + 1)} disabled={disabled || (!on && selected.length >= 100)}
                  className={"relative overflow-hidden rounded-lg " + (on ? "ring-2 ring-realtor-primary ring-offset-1" : "")}
                  onClick={() => setSelection((ids) => on ? ids.filter(id => id !== p.id) : [...ids, p.id])}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img loading="lazy" src={p.url} alt="" referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover" />
                  <span className="absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/80 text-xs font-bold text-white">
                    {on ? <Check size={16} aria-hidden /> : i + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {mode === "uploads" && (
        <>
          <label className="relative flex min-h-16 cursor-pointer flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-realtor-primary/40 bg-white p-3 font-semibold focus-within:ring-2">
            <Upload size={18} aria-hidden />{draft.length ? "Change JPEGs" : "Choose JPEGs"}
            <input type="file" accept="image/jpeg,.jpg,.jpeg" multiple aria-label="Choose JPEGs" disabled={disabled}
              className="absolute inset-0 w-full cursor-pointer opacity-0"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (!files.length) return;
                if (files.length > 100 || files.some((f) => !f.size || f.size > 32 * 1024 * 1024 ||
                    (f.type ? f.type !== "image/jpeg" : !/\.jpe?g$/i.test(f.name)))) {
                  setDraft([]);
                  setError("Choose up to 100 JPEGs, each 32 MB or smaller.");
                  return;
                }
                setDraft(files.map((file) => ({ file })));
                setError("");
              }} />
          </label>
          {draft.length > 0 && <p className="break-all">{draft.slice(0, 3).map(({ file }) => file.name).join(", ")}{count > 3 && " and " + (count - 3) + " more"}</p>}
          <p className="text-xs text-realtor-muted">Up to 100 JPEGs, 32 MB each. Keep this page open until the upload finishes.</p>
        </>
      )}
      {mode === "fotello" && <p>All {count} shots from this booking’s Fotello order will sync as editing finishes. This won’t order new edits.</p>}
      {error && <p role="alert" className="text-amber-900">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="studio-primary" disabled={disabled || !count} onClick={submit}>
          {progress || (count ? "Send " + count + (count === 1 ? " photo" : " photos") + " to Lightroom" : "Send to Lightroom")}
        </button>
        <span className="text-xs text-realtor-muted">Uses Adobe storage. No client delivery.</span>
      </div>
    </div>
  );
}

export function StudioReview({ bookingId, versions }: { bookingId: string; versions: string[] }) {
  return (
    <section className="space-y-2" aria-label="Private Lightroom Picks">
      <p className="font-semibold">Your Picks · Private review</p>
      <p className="text-realtor-muted">Download the full-size edits here. The realtor gallery stays unchanged.</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {versions.map((v, index) => {
          const url = "/api/admin/lightroom/" + bookingId + "/review/" + v;
          return (
            <figure key={v} className="min-w-0 overflow-hidden rounded-lg border border-realtor-primary/10 bg-white">
              <a href={url} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={"Preview Pick " + (index + 1)} loading="lazy" className="aspect-[4/3] w-full object-contain" />
              </a>
              <a href={url + "?download=1"} download className="flex min-h-11 flex-wrap items-center justify-center gap-1 p-2 text-xs font-semibold">
                <Download size={14} aria-hidden /> Download {index + 1}
              </a>
            </figure>
          );
        })}
      </div>
    </section>
  );
}
