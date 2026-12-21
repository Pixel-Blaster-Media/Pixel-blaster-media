"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, MessageCircle, CheckCircle2, X } from "lucide-react";
import type { PhotoFeedback } from "@/lib/supabase/database.types";

type Row = Pick<PhotoFeedback, "photo_id" | "note" | "favourite" | "status" | "revision">;
type Item = { id: string; url?: string; name?: string; label?: string };
type Feedback = ReturnType<typeof usePhotoFeedback>;
const control =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-3 py-2 text-sm font-semibold text-realtor-primary disabled:opacity-50";
export function workspace(id: string) {
  return "/api/bookings/" + id + "/workspace";
}
export async function postWorkspace(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    body: JSON.stringify(body),
    keepalive: true,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Couldn’t save changes.");
  return result;
}

export function usePhotoFeedback(booking: string | undefined, gallery: string, staff: boolean) {
  const url = booking && gallery ? workspace(booking) + "?gallery=" + gallery : "";
  const [state, setState] = useState<{ url: string; rows: Row[]; style?: string }>();
  const [busy, setBusy] = useState(false),
    [error, report] = useState("");
  const lock = useRef(false);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (!url || lock.current) return;
      try {
        const res = await fetch(url, { cache: "no-store", signal });
        const result = await res.json();
        if (!res.ok || !Array.isArray(result.rows)) throw Error();
        if (!signal?.aborted && !lock.current) {
          setState({ url, rows: result.rows, style: result.style });
          report("");
        }
      } catch {
        if (!signal?.aborted) report("Photo notes are unavailable. Refresh to try again.");
      }
    },
    [url],
  );
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const check = () => {
      if (!document.hidden) void refresh(controller.signal);
    };
    check();
    window.addEventListener("focus", check);
    const timer = staff ? window.setInterval(check, 45000) : null;
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [refresh, url, staff]);
  const rows = state?.url === url ? state.rows : [];
  async function change(id: string, action: string, value: string | boolean) {
    if (!url || lock.current) return false;
    lock.current = true;
    setBusy(true);
    report("");
    try {
      const revision = rows.find((r) => r.photo_id === id)?.revision ?? null;
      const { row } = await postWorkspace(url, { action, value, photo: id, revision });
      setState((s) =>
        s && s.url === url ? { ...s, rows: [...s.rows.filter((r) => r.photo_id !== id), row] } : s,
      );
      return true;
    } catch (e) {
      report(e instanceof Error ? e.message : "Couldn’t confirm this change. Refresh to check.");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    enabled: !!url,
    ready: !!url && state?.url === url,
    staff,
    busy,
    rows,
    error,
    change,
    style: state?.url === url ? state.style : undefined,
  };
}

export function FeedbackList({
  feedback: f,
  items,
  open,
}: {
  feedback: Feedback;
  items: Item[];
  open: (index: number) => void;
}) {
  if (!f.enabled) return null;
  const requests = f.rows.filter((r) => r.status === "open");
  const favourites = new Set(f.rows.filter((r) => r.favourite).map((r) => r.photo_id));
  const picks = items.map((item, index) => ({ item, index })).filter(({ item }) => favourites.has(item.id));
  const count = picks.length;
  return (
    <>
      {f.error && (
        <p role="alert" className="text-sm text-amber-800">
          {f.error}
        </p>
      )}
      {!!count && (
        <p className="flex items-center gap-2 text-sm text-realtor-primary">
          <Heart size={16} fill="currentColor" />
          {count} visible favourite{count === 1 ? "" : "s"} ·{" "}
          {f.staff ? "Realtor’s picks" : "Used first in your marketing kit"}
        </p>
      )}
      {f.staff && !!count && (
        <div role="group" aria-label="Realtor’s picks" className="flex gap-2 overflow-x-auto pb-2">
          {picks.map(({ item, index }) => (
            <button key={item.id} type="button" className="min-h-11 min-w-16 shrink-0 text-sm"
              aria-label={"Open favourite photo " + (index + 1)} onClick={() => open(index)}>
              {item.url && (
                /* eslint-disable-next-line @next/next/no-img-element -- Only the authenticated viewer may fetch this. */
                <img src={item.url} referrerPolicy="no-referrer" loading="lazy" alt="" className="h-16 w-24 rounded-lg object-cover" />
              )}
              {item.name || item.label || "Photo " + (index + 1)}
            </button>
          ))}
        </div>
      )}
      {!!requests.length && (
        <details open={f.staff} className="rounded-xl border border-realtor-primary/15 p-4 text-sm">
          <summary className="min-h-11 cursor-pointer font-semibold">Open photo requests · {requests.length}</summary>
          {requests.map((row) => {
            const index = items.findIndex((p) => p.id === row.photo_id);
            return (
              <div
                key={row.photo_id}
                className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3"
              >
                {f.staff && index >= 0 && items[index].url && (
                  <button type="button" aria-label={"Review request for photo " + (index + 1)} onClick={() => open(index)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- Private session-bound thumbnail. */}
                    <img src={items[index].url} referrerPolicy="no-referrer" loading="lazy" alt=""
                      className="h-16 w-24 rounded-lg object-cover" />
                  </button>
                )}
                <div className="min-w-0 flex-1 basis-44">
                  <strong>
                    {index >= 0 ? items[index].name || items[index].label : "Hidden photo · Restore to view"}
                  </strong>
                  <p className="mt-1 whitespace-pre-wrap break-words">{row.note}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {index >= 0 && (
                    <button className={control} onClick={() => open(index)}>
                      View photo
                    </button>
                  )}
                  {f.staff && <Resolve id={row.photo_id} feedback={f} />}
                </div>
              </div>
            );
          })}
        </details>
      )}
    </>
  );
}
function Resolve({ id, feedback: f }: { id: string; feedback: Feedback }) {
  return (
    <>
      {(["completed", "declined"] as const).map((status) => (
        <button
          key={status}
          disabled={f.busy}
          className={control}
          onClick={() => void f.change(id, "resolve", status)}
        >
          {status === "completed" ? "Mark complete" : "Decline"}
        </button>
      ))}
    </>
  );
}
export function PhotoActions({ item, feedback: f }: { item: Item; feedback: Feedback }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState("");
  if (!f.enabled) return null;
  const row = f.rows.find((r) => r.photo_id === item.id);
  if (f.staff && !row?.note) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 text-sm">
      {!f.staff && (
        <button
          disabled={!f.ready || f.busy}
          className={control}
          aria-pressed={!!row?.favourite}
          onClick={() => void f.change(item.id, "favourite", !row?.favourite)}
        >
          <Heart size={17} fill={row?.favourite ? "currentColor" : "none"} />
          Favourite
        </button>
      )}
      <button className={control} disabled={!f.ready} onClick={() => dialog.current?.showModal()}>
        <MessageCircle size={16} />
        {row?.status === "open" ? "View request" : row?.status ? "Edit history" : "Request edit"}
      </button>
      {f.error && <p role="alert">{f.error}</p>}
      <dialog
        ref={dialog}
        className="realtor-theme m-auto w-[min(94vw,480px)] space-y-4 rounded-2xl bg-white p-5 text-left text-realtor-text backdrop:bg-black/60"
        onKeyDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        aria-label="Photo edit request"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">Photo edit · {item.name || item.label}</h3>
          <button aria-label="Close request" className="p-2" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        {row?.note && (
          <div className="rounded-xl bg-realtor-primary/5 p-3">
            <p className="flex items-center gap-2 font-semibold">
              <CheckCircle2 size={16} />
              {row.status === "open"
                ? "Sent to photographer"
                : row.status === "completed"
                  ? "Completed"
                  : "Declined"}
            </p>
            <p className="mt-2 whitespace-pre-wrap break-words">{row.note}</p>
          </div>
        )}
        {f.staff && row?.status === "open" && <Resolve id={item.id} feedback={f} />}
        {!f.staff && row?.status !== "open" && (
          <>
            <label className="block font-medium">
              What would you like changed?
              <textarea
                className="mt-2 min-h-28 w-full rounded-xl border border-slate-300 p-3 text-base"
                maxLength={600}
                placeholder="Please use this as the cover, or remove the bins by the driveway."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <p className="text-xs text-realtor-muted">
              Your photographer reviews this note. No automatic edit or charge.
            </p>
            <button
              className={control + " !bg-realtor-primary !text-white"}
              disabled={f.busy || !note.trim()}
              onClick={async () => {
                if (await f.change(item.id, "note", note.trim())) setNote("");
              }}
            >
              Send request
            </button>
          </>
        )}
        {f.error && <p role="alert">{f.error}</p>}
      </dialog>
    </div>
  );
}
