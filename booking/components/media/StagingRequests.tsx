"use client";
import { useEffect, useRef, useState } from "react";
import RoomSuggestions from "./RoomSuggestions";
import { postWorkspace, workspace } from "./PhotoFeedback";
import { Sparkles } from "lucide-react";
import { PHOTO_STUDIO_STYLES, ROOM_TYPES } from "@/lib/media/photo-studio/options";
import type { StagingRequest } from "@/lib/media/photo-studio/request";

export type DeliveryContext = {
  propertyId: string;
  bookingId: string;
  releaseId: string;
  operator: boolean;
  viewOnly: boolean;
  requests: boolean;
  preview?: boolean;
};
const action =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/25 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary hover:bg-realtor-primary/5 disabled:opacity-50";
export default function StagingRequests({
  delivery,
  visible,
  preferred,
  suggest,
  selected,
  items,
  select,
  review,
  ready,
  roomEnabled,
}: {
  delivery: DeliveryContext;
  visible: { id: string; url: string }[];
  preferred?: string;
  suggest: (ids: string[]) => void;
  selected: string[];
  items: { id: string; url: string }[];
  select: (open: boolean) => void;
  review: (request: StagingRequest) => void;
  ready: boolean;
  roomEnabled: boolean;
}) {
  const { bookingId, propertyId, releaseId, operator, preview } = delivery;
  const url =
    "/api/portal/photo-studio/" + propertyId + "/requests?" + new URLSearchParams({ bookingId, releaseId });
  const [request, setRequest] = useState<StagingRequest | null>(null);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [version, refresh] = useState(0);
  const [room, setRoom] = useState<string>(ROOM_TYPES[0]);
  const [style, setStyle] = useState<string>(PHOTO_STUDIO_STYLES[0]);
  const lock = useRef(false);
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!controller.signal.aborted) setRequest(data.request);
      } catch {
        if (!controller.signal.aborted) setMessage("Couldn’t load requests. Refresh to check again.");
      }
    })();
    return () => controller.abort();
  }, [url, version, preview]);
  async function submit(body: unknown) {
    if (lock.current || preview) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const reply = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
      });
      const value = await reply.json();
      if (!reply.ok) {
        setMessage(value.error || "Couldn’t save this request.");
        return;
      }
      setMessage(operator ? "Request updated." : "Request saved for your photographer. No charge was made.");
      if (!operator && remember) {
        try {
          await postWorkspace(workspace(bookingId), { action: "style", value: style });
        } catch {
          setMessage("Request saved. Couldn’t remember the style for next time.");
        }
      }
      setOpen(false);
      select(false);
    } catch {
      setMessage("Couldn’t confirm your request. Check its status before trying again.");
    } finally {
      refresh((n) => n + 1);
      lock.current = false;
      setBusy(false);
    }
  }
  if (operator && !request && !message) return null;
  const pending = request?.status === "pending";
  return (
    <section aria-label="Staging requests" className="space-y-3 text-sm">
      {request && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-realtor-primary/5 p-4">
          <div>
            <strong>
              {pending
                ? "Staging requested"
                : request.status === "completed"
                  ? "Staging complete"
                  : "Request declined"}
            </strong>
            <p className="mt-1">
              {request.room} · {request.style} ·{" "}
              {request.ids.map((id) => "Photo " + (items.findIndex((p) => p.id === id) + 1)).join(", ")}
            </p>
          </div>
          {operator && pending && (
            <div className="flex flex-wrap gap-2">
              {ready && (request.ids.length === 1 || roomEnabled) && (
                <button className={action} disabled={busy} onClick={() => review(request)}>
                  Review request
                </button>
              )}
              <button
                className={action}
                disabled={busy}
                onClick={() => void submit({ id: request.id, status: "completed" })}
              >
                Mark complete
              </button>
              <button
                className={action}
                disabled={busy}
                onClick={() => void submit({ id: request.id, status: "declined" })}
              >
                Decline
              </button>
            </div>
          )}
        </div>
      )}
      {!operator && !pending && !open && (
        <button
          type="button"
          className={action}
          disabled={preview}
          onClick={() => {
            if (PHOTO_STUDIO_STYLES.some((s) => s === preferred)) setStyle(preferred!);
            setOpen(true);
            select(true);
            setMessage("");
          }}
        >
          <Sparkles size={16} />
          Request staging
        </button>
      )}
      {open && !pending && (
        <div className="space-y-3 rounded-xl border border-realtor-primary/15 bg-realtor-primary/5 p-4">
          <RoomSuggestions items={visible} anchor={selected[0]} choose={suggest} />
          <p className="font-semibold">Choose one photo or 3–5 angles of the same room below.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Room
              <select
                aria-label="Room"
                className="mt-1 block min-h-11 w-full rounded-lg border bg-white px-3"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
              >
                {ROOM_TYPES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Style
              <select
                aria-label="Style"
                className="mt-1 block min-h-11 w-full rounded-lg border bg-white px-3"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
              >
                {PHOTO_STUDIO_STYLES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember this style for my listings
          </label>
          <p className="text-realtor-muted">
            Your photographer will review the request. No payment or automatic edit.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={action + " !bg-realtor-primary !text-white"}
              disabled={busy || ![1, 3, 4, 5].includes(selected.length)}
              onClick={() => void submit({ room, style, ids: selected })}
            >
              Request review · {selected.length}
            </button>
            <button
              type="button"
              className={action}
              disabled={busy}
              onClick={() => {
                setOpen(false);
                select(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
