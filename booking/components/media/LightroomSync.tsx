"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Cloud, Flag, RefreshCw } from "lucide-react";
import { StudioReview, StudioSources, type LightroomPhoto } from "./StudioLightroom";

type View = {
  connected: boolean;
  gallery?: string[];
  automatic?: boolean;
  name?: string;
  batch?: string;
  fotello?: number;
  job?: {
    name: string;
    source: string;
    linked: number;
    total: number;
    picked: number;
    returned: number;
    versions: string[];
    matched?: boolean;
    listing?: { version: string; current?: string; replace: boolean; preview: string }[];
    paused: boolean;
    revision: string;
    checked: string | null;
    working: boolean;
    issue: string | null;
  };
};
type Props = {
  bookingId: string;
  selected?: string[];
  busy?: boolean;
  studioPhotos?: LightroomPhoto[];
  onListingChange?: () => void;
  review?: (versions: string[]) => Promise<void>;
};
export default function LightroomSync({ bookingId, selected = [], busy = false, review, studioPhotos, onListingChange }: Props) {
  const [view, setView] = useState<View>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);
  const request = useCallback(
    async (op: string, fields: object = {}) => {
      if (active.current && op === "status") return;
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      if (op !== "status") {
        setPending(true);
        setMessage("");
      }
      try {
        const r = await fetch("/api/admin/lightroom/" + bookingId, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op, ...fields }),
        });
        const data = await r.json();
        if (controller.signal.aborted) return;
        if (data.disabled) {
          setView(undefined);
          return;
        }
        if (!r.ok) {
          setMessage(data.error || "Cannot check the Lightroom connection.");
          return;
        }
        setView(data);
        setMessage("");
        return data as View;
      } catch {
        if (!controller.signal.aborted) setMessage("Could not check Lightroom. Try again.");
      } finally {
        if (active.current === controller) {
          active.current = null;
          setPending(false);
        }
      }
    },
    [bookingId],
  );
  useEffect(() => {
    void request("status");
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [request]);
  const job = view?.job;
  useEffect(() => {
    if ((!job && !view?.connected) || job?.paused) return;
    const timer = setInterval(
      () => {
        if (!document.hidden) void request("status");
      },
      job?.working ? 5000 : 30000,
    );
    const refresh = () => {
      if (!document.hidden) void request("status");
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [job, request, view?.connected]);
  if (!view && !message) return null;
  const disabled = pending || busy;
  const count = view?.fotello ?? 0;
  const ready = !!job?.versions.length;
  const status = job?.paused
    ? "Paused"
    : job?.working || pending
      ? "Checking…"
      : job && job.linked < job.total
        ? "Sending photos"
        : ready
          ? "Ready for review"
          : job?.picked
            ? "Bringing back picks"
            : "Waiting for picks";
  return (
    <section
      aria-label="Lightroom Cloud"
      className="min-w-0 space-y-3 rounded-xl border border-realtor-primary/15 bg-realtor-soft/50 p-4 text-sm text-realtor-text"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Cloud size={19} aria-hidden /> Lightroom Cloud
        </h3>
        {job && <span className="rounded-md bg-white px-2 py-1 text-xs font-semibold">{status}</span>}
      </div>
      {message && (
        <p role="alert" className="text-amber-900">
          {message}
        </p>
      )}
      {!view ? (
        <button type="button" className="studio-secondary" onClick={() => void request("status")}>
          Try again
        </button>
      ) : !view.connected ? (
        <a className="studio-secondary" href="/admin/settings/integrations#lightroom">
          Connect Lightroom
        </a>
      ) : job ? (
        <>
          <p className="break-words font-medium">{job.name}</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-realtor-primary/10 bg-white p-3">
              <span className="block text-xs text-realtor-muted">In Lightroom</span>
              <strong className="mt-1 block text-lg">
                {job.linked} of {job.total}
              </strong>
            </div>
            <div className="rounded-lg border border-realtor-primary/10 bg-white p-3">
              <span className="block text-xs text-realtor-muted">Picks back here</span>
              <strong className="mt-1 block text-lg">
                {job.returned} of {job.picked}
              </strong>
            </div>
          </div>
          {job.issue && (
            <p role="alert" className="text-amber-900">
              {job.issue}
            </p>
          )}
          <p className="flex gap-2 text-sm leading-5 text-realtor-muted">
            <Flag size={16} aria-hidden className="mt-0.5 shrink-0" />
            {job.paused
              ? "Transfers are paused. Your existing photos stay in place."
              : "Open Recently Added in Lightroom and flag your finished photos as Picks. They come back here automatically for private review."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {ready && !job.issue && review && (
              <button
                type="button"
                className="studio-primary"
                disabled={disabled}
                onClick={async () => {
                  const latest = await request("status");
                  if (!latest?.job?.versions.length || latest.job.issue) return;
                  await review(latest.job.versions);
                }}
              >
                Select {job.versions.length} for review
              </button>
            )}
            {!job.paused && (
              <button
                type="button"
                className="studio-secondary gap-2"
                disabled={disabled || job.working}
                onClick={() => void request("check")}
              >
                <RefreshCw size={15} aria-hidden />
                Check now
              </button>
            )}
            <button
              type="button"
              className="studio-secondary"
              disabled={disabled}
              onClick={() => void request(job.paused ? "resume" : "pause", { revision: job.revision })}
            >
              {job.paused ? "Resume sync" : "Pause sync"}
            </button>
          </div>
          {studioPhotos && onListingChange && ((ready && !job.issue) || !!job.listing?.length) && (
            <StudioReview bookingId={bookingId} onListingChange={onListingChange} versions={job.issue ? [] : job.versions}
              matched={!!job.matched} listing={job.listing ?? []} busy={disabled || job.working}
              change={async (version, action) =>
                !!(await request("listing", { version, action, revision: job.revision }))?.job} />
          )}
          <p className="text-xs text-realtor-muted">
            {job.checked ? "Last checked " + new Date(job.checked).toLocaleString() : "First check pending"} ·{" "}
            {job.source}
          </p>
        </>
      ) : studioPhotos ? (
        <StudioSources bookingId={bookingId} busy={disabled} fotello={count} batch={view.batch}
          photos={(view.gallery ?? []).flatMap(id => studioPhotos.find(p => p.id === id) ?? [])}
          send={fields => request("start", fields)} />
      ) : (
        <>
          <p className="leading-6">
            Create an album for <strong>{view.name}</strong>. Flag finished photos as Picks on your iPad to
            bring the full-size edits back here.
          </p>
          {!count && (
            <p className="text-realtor-muted">
              {view.automatic
                ? "New Fotello batches you submit here sync automatically. You can also select uploaded JPEGs below."
                : "Submit a Fotello batch from this booking or select uploaded JPEGs below."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!!count && (
              <button
                type="button"
                className="studio-primary"
                disabled={disabled}
                onClick={() => void request("start", { source: "fotello", count, batch: view.batch })}
              >
                Sync {count} Fotello shots
              </button>
            )}
            {!!selected.length && (
              <button
                type="button"
                className="studio-secondary"
                disabled={disabled}
                onClick={() => void request("start", { source: "booking", versions: selected })}
              >
                Sync {selected.length} selected photos
              </button>
            )}
            {!count && !selected.length && (
              <button
                className="studio-secondary"
                type="button"
                disabled={disabled}
                onClick={() => void request("status")}
              >
                Check Fotello
              </button>
            )}
          </div>
          <p className="text-xs leading-5 text-realtor-muted">
            One source per booking. Sync uses your Adobe storage. Only you can approve delivery.
          </p>
        </>
      )}
    </section>
  );
}

/** Stay within the site's same-origin form policy. Only navigate to Adobe's authorize endpoint. */
export function ConnectLightroom({ connected }: { connected: boolean }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  async function begin() {
    setBusy(true);
    setError(false);
    try {
      const r = await fetch("/api/admin/lightroom/connect", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
      });
      if (!r.ok) throw new Error();
      const url = new URL((await r.json()).url);
      if (url.origin !== "https://ims-na1.adobelogin.com" || url.pathname !== "/ims/authorize/v2")
        throw new Error();
      window.location.assign(url.href);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={begin}
        disabled={busy}
        className={connected ? "studio-secondary" : "studio-primary"}
      >
        {busy ? "Opening Adobe…" : connected ? "Reconnect" : "Connect Lightroom"}
      </button>
      {error && (
        <p role="alert" className="text-sm">
          Could not open Adobe. Sign in to the studio and try again.
        </p>
      )}
    </>
  );
}

type SampleView = {
  name: string;
  linked: number;
  picked: number;
  returned: number;
  previews: { width: number; height: number; jpeg: string }[];
};

export function LightroomTrial({ started }: { started: boolean }) {
  const [view, setView] = useState<SampleView>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [until, setUntil] = useState(0);
  const active = useRef(false);
  const [intervalMs, setIntervalMs] = useState(20000);

  const request = useCallback(async (op: "start" | "check", manual: boolean) => {
    if (active.current) return;
    active.current = true;
    setError("");
    setPending(true);
    try {
      const r = await fetch("/api/admin/lightroom/sample", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op }),
      });
      const next = await r.json();
      if (!r.ok) {
        setError(next.error || "Sign in to the studio and check the Lightroom connection.");
        setUntil(0);
        return;
      }
      setView(next);
      // Allow time for Adobe's asynchronous exports. An explicit check is always immediate.
      setIntervalMs((ms) =>
        next.returned < next.picked ? (manual ? 10000 : Math.min(ms * 2, 60000)) : 20000,
      );
      if (next.previews.length >= 2 && next.linked === 3) setUntil(0);
      else if (manual) setUntil(Date.now() + 1200000);
    } catch {
      setUntil(0);
      setError("Check your connection and try again. The same sample album will be used.");
    } finally {
      setPending(false);
      active.current = false;
    }
  }, []);
  useEffect(() => {
    if (!until) return;
    function check() {
      if (Date.now() >= until) setUntil(0);
      else if (!document.hidden && !document.getElementById("lightroom")?.closest("[hidden]"))
        void request("check", false);
    }
    const id = window.setInterval(check, intervalMs);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [until, request, intervalMs]);

  const resume = started || !!view;
  return (
    <div className="space-y-3 rounded-xl border border-realtor-border p-4 text-sm leading-6">
      <h3 className="break-words text-base font-semibold">{view?.name || "Try it on your iPad"}</h3>
      {!view && (
        <p>
          {started
            ? "Your sample photos are linked. If you edited them in Recent Imports, check for your Picks here."
            : "This adds three colour cards to a private Lightroom album. The album stays in Adobe until you remove it. No Fotello credits or client photos are used."}
        </p>
      )}
      {view && (
        <>
          <p role="status">
            {view.linked} of 3 in Lightroom · {view.picked} picked · {view.returned} returned
          </p>
          {view.linked === 3 && view.picked < 2 && (
            <p>
              In Lightroom, open <strong>Recent Imports</strong>. Crop one card and flag green and blue as
              Picks. Let Lightroom sync, then come back here. You can skip reordering.
            </p>
          )}
          {view.linked === 3 && view.picked >= 2 && !view.previews.length && (
            <p>
              We found your Picks. Lightroom is preparing the full-size JPEGs. You can leave your flags as
              they are.
            </p>
          )}
          {view.linked === 3 && (
            <details>
              <summary className="cursor-pointer font-semibold">Where’s the album?</summary>
              <p>
                Adobe shows some partner albums under Connections. If this one is missing, edit the same
                photos in Recent Imports. Creating a new album won’t send its custom order back here.
              </p>
            </details>
          )}
          {!!view.previews.length && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {view.previews.map((image, i) => (
                <figure key={i}>
                  {/* Small in-memory test previews carry no image metadata. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="aspect-[8/5] w-full rounded-lg bg-black/5 object-contain"
                    alt={"Lightroom Pick " + (i + 1)}
                    src={"data:image/jpeg;base64," + image.jpeg}
                  />
                  <figcaption className="text-xs mt-1">
                    {i + 1} · {image.width} × {image.height}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {view.previews.length >= 2 && (
            <p>
              Check the crop and order above. These previews are private and stay out of client galleries.
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="studio-primary"
          type="button"
          disabled={pending}
          onClick={() => void request(resume ? "check" : "start", true)}
        >
          {pending ? (resume ? "Checking…" : "Sending…") : resume ? "Check for edits" : "Send 3 test images"}
        </button>
        {until > 0 && (
          <button className="studio-secondary" type="button" onClick={() => setUntil(0)}>
            Pause checks
          </button>
        )}
      </div>
      {until > 0 && (
        <p className="text-xs">Checks automatically while this page is visible, for up to 20 minutes.</p>
      )}
    </div>
  );
}
