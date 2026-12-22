"use client";

import { useEffect, useRef, useState } from "react";
import {
  Box,
  ChevronsLeftRight,
  Download,
  LockKeyhole,
  Monitor,
  Copy,
  Check,
  Settings2,
} from "lucide-react";
import {
  reasons,
  variant,
  type Panel,
  type Review,
} from "@/lib/floor-plans/model";

function Compare({ endpoint, job }: { endpoint: string; job: Review }) {
  const [level, setLevel] = useState(0);
  const [split, setSplit] = useState(50);
  const [failed, setFailed] = useState(false);
  const src = (i: number) =>
    endpoint + "?revision=" + job.revision + "&image=" + (2 * level + i);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-w-0 max-w-full items-center gap-2 font-medium">
          Floor
          <select
            className="min-w-0 max-w-52 rounded-lg border border-realtor-primary/20 bg-white p-2"
            value={level}
            onChange={(e) => {
              setLevel(Number(e.target.value));
              setFailed(false);
            }}
          >
            {job.levels.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          {[0, 1].map((i) => (
            <a
              key={i}
              className="studio-secondary gap-1 !text-realtor-primary-dark"
              download
              href={src(i) + "&download=1"}
              aria-label={
                "Download " + variant(i) + " for " + job.levels[level]
              }
            >
              <Download size={15} aria-hidden />
              {variant(i)}
            </a>
          ))}
        </div>
      </div>
      {failed ? (
        <p role="alert">
          Image unavailable. Refresh the booking to verify the current plan.
        </p>
      ) : (
        <div
          className="relative isolate overflow-hidden rounded-lg bg-white focus-within:ring-2 focus-within:ring-realtor-primary"
          key={level}
        >
          {/* Same-origin private JPEGs must never pass through a shared image cache. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="block max-h-[65vh] w-full object-contain"
            src={src(1)}
            onError={() => setFailed(true)}
            alt={job.levels[level] + " with virtual staging"}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="absolute inset-0 h-full w-full object-contain"
            src={src(0)}
            alt={job.levels[level] + " unfurnished"}
            style={{ clipPath: "inset(0 " + (100 - split) + "% 0 0)" }}
            onError={() => setFailed(true)}
          />
          {split > 24 && (
            <span className="absolute left-2 top-2 rounded bg-white/90 px-2 py-1 text-xs font-semibold">
              Standard
            </span>
          )}
          {split < 76 && (
            <span className="absolute right-2 top-2 rounded bg-white/90 px-2 py-1 text-xs font-semibold">
              Premium
            </span>
          )}
          <div
            className="absolute inset-y-0 w-0.5 bg-white shadow"
            style={{ left: split + "%" }}
          >
            <span className="absolute top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-realtor-primary text-white shadow">
              <ChevronsLeftRight size={20} aria-hidden />
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={split}
            onChange={(e) => setSplit(Number(e.target.value))}
            className="absolute inset-0 m-0 h-full w-full cursor-ew-resize touch-pan-y opacity-0"
            aria-label="Compare Standard on the left with Premium on the right"
            aria-valuetext={split + "% Standard"}
          />
        </div>
      )}
      <p className="text-xs leading-5 text-realtor-muted">
        Drag to compare the unfurnished and virtually staged views. Check both
        against the original PDF. Fixtures, finishes, furniture and stairs are
        illustrative.
      </p>
    </>
  );
}

type Action = "queue" | "cancel" | "pair" | "disconnect";
type Pairing = { code: string; revision: string; expires: string };

export default function FloorPlanRenders({ bookingId }: { bookingId: string }) {
  const endpoint = "/api/admin/floor-plans/" + bookingId;
  const [panel, setPanel] = useState<Panel | null>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [replace, setReplace] = useState(false);
  const [settings, setSettings] = useState(false);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [copied, setCopied] = useState(false);
  const current = useRef<AbortController | null>(null);
  const job = panel?.job;
  const waiting = job?.state === "queued" || job?.state === "rendering";
  const [refresh, setRefresh] = useState(0);
  const disconnected = panel?.device.state === "disconnected";
  const online = panel?.device.state === "online";
  const interval = pairing ? 4000 : waiting ? 15000 : 60000;

  useEffect(() => {
    const check = async () => {
      if (document.hidden || current.current) return;
      const controller = new AbortController();
      current.current = controller;
      try {
        const res = await fetch(endpoint, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (res.status === 404 || res.status === 403) {
          setPanel(null);
          setPairing(null);
        } else if (res.ok) {
          const updated: Panel = await res.json();
          if (controller.signal.aborted) return;
          setPanel(updated);
          setPairing((value) =>
            value &&
            value.revision === updated.device.revision &&
            Date.parse(value.expires) > Date.now()
              ? value
              : null,
          );
        } else throw new Error();
        setProblem("");
      } catch {
        if (!controller.signal.aborted)
          setProblem("Couldn’t verify the latest 3D plans.");
      } finally {
        if (current.current === controller) current.current = null;
      }
    };
    void check();
    const timer = setInterval(check, interval);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      current.current?.abort();
      current.current = null;
    };
  }, [endpoint, interval, refresh]);

  async function send(action: Action) {
    if (busy || !panel) return;
    setBusy(true);
    setReplace(false);
    setSettings(false);
    setCopied(false);
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const revision =
      action === "pair" || action === "disconnect"
        ? panel.device.revision
        : (job?.revision ?? null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(20000),
        ]),
        body: JSON.stringify({ action, revision }),
      });
      if (!response.ok) {
        setProblem(
          response.status === 409
            ? "The booking or Mac connection changed."
            : action === "pair"
              ? "Couldn’t prepare the private Mac connection. Check storage and try again."
              : "Couldn’t confirm the latest 3D plans.",
        );
        return;
      }
      const { device, job: updated, pairing: issued } = await response.json();
      if (controller.signal.aborted) return;
      setPanel({ device, job: updated });
      setPairing(issued?.code ? issued : null);
      setProblem("");
    } catch {
      if (!controller.signal.aborted)
        setProblem("Couldn’t confirm that change.");
    } finally {
      if (current.current === controller) current.current = null;
      setBusy(false);
    }
  }
  if (!panel && !problem) return null;
  return (
    <section
      aria-label="3D floor plans"
      className="min-w-0 space-y-3 rounded-xl border border-realtor-primary/20 bg-realtor-soft/50 p-4 text-sm text-realtor-text"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Box size={18} aria-hidden />
          3D floor plans
        </h3>
        <span className="flex items-center gap-1 text-xs font-medium">
          <LockKeyhole size={13} aria-hidden />
          Only you
        </span>
      </div>
      {problem ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          {problem}
          <button
            type="button"
            className="studio-secondary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            Check again
          </button>
        </div>
      ) : (
        <>
          {job?.state === "ready" && (
            <Compare key={job.revision} job={job} endpoint={endpoint} />
          )}
          <div role="status" className="leading-relaxed">
            {!job &&
              "Create an unfurnished Standard view and a virtually staged Premium view of each supported floor."}
            {job?.state === "queued" &&
              (online
                ? "Queued. Your Mac mini will pick this up within a minute."
                : "Queued. Rendering starts when your Mac mini reconnects.")}
            {job?.state === "rendering" &&
              (job.levels.length
                ? "Rendering " +
                  (job.levels[Math.floor(job.completed / 2)] ?? "floor") +
                  " · " +
                  variant(job.completed) +
                  " · " +
                  job.completed +
                  " of " +
                  job.levels.length * 2 +
                  " saved"
                : "Reading the iGUIDE plan…")}
            {job?.issue && reasons[job.issue]}
            {job?.state === "cancelled" && "Rendering cancelled."}
          </div>
          {waiting && !!job?.levels.length && (
            <progress
              aria-label="3D views saved"
              value={job.completed}
              max={job.levels.length * 2}
              className="block h-1.5 w-full accent-realtor-primary"
            />
          )}
          {disconnected && pairing && (
            <div className="space-y-2 rounded-lg border border-realtor-primary/15 bg-white p-3">
              <p>
                Open <strong>Connect Mac mini.command</strong> on your Mac and
                paste this one-time code. It expires in five minutes.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code
                  id="floor-pair-code"
                  className="select-all break-all rounded bg-realtor-soft px-2 py-1.5"
                >
                  {pairing.code}
                </code>
                <button
                  className="studio-secondary gap-1"
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(pairing.code);
                      setCopied(true);
                    } catch {
                      window
                        .getSelection()
                        ?.selectAllChildren(
                          document.getElementById("floor-pair-code")!,
                        );
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? "Copied" : "Copy code"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="studio-secondary"
                  onClick={() => send("disconnect")}
                >
                  Cancel pairing
                </button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {waiting && (
                <button
                  type="button"
                  disabled={busy}
                  className="studio-secondary"
                  onClick={() => send("cancel")}
                >
                  Cancel render
                </button>
              )}
              {disconnected
                ? !pairing && (
                    <button
                      type="button"
                      disabled={busy}
                      className="studio-primary"
                      onClick={() => send("pair")}
                    >
                      <Monitor size={16} aria-hidden />
                      Connect Mac mini
                    </button>
                  )
                : !waiting &&
                  (job?.state === "ready" && !replace ? (
                    <button
                      type="button"
                      disabled={busy}
                      className="studio-secondary"
                      onClick={() => setReplace(true)}
                    >
                      Regenerate…
                    </button>
                  ) : (
                    <>
                      {replace && (
                        <p className="w-full">
                          Save any copies you want to keep before replacing
                          these previews.
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        className="studio-primary"
                        onClick={() => send("queue")}
                      >
                        {busy
                          ? "Saving…"
                          : replace
                            ? "Replace previews"
                            : job?.state === "failed"
                              ? "Retry render"
                              : "Create 3D plans"}
                      </button>
                      {replace && (
                        <button
                          type="button"
                          disabled={busy}
                          className="studio-secondary"
                          onClick={() => setReplace(false)}
                        >
                          Keep current
                        </button>
                      )}
                    </>
                  ))}
            </div>
            {!disconnected && (
              <button
                type="button"
                aria-expanded={settings}
                className="inline-flex min-h-11 flex-wrap items-center gap-2 text-xs font-medium"
                onClick={() => setSettings(!settings)}
              >
                <span
                  className={
                    "h-2 w-2 rounded-full " +
                    (online ? "bg-realtor-primary" : "bg-realtor-muted")
                  }
                />
                Mac mini ·{" "}
                {online
                  ? "Connected"
                  : job?.state === "rendering"
                    ? "Rendering"
                    : "Last seen over 2 min ago"}
                <Settings2 size={15} aria-hidden />
              </button>
            )}
          </div>
          {settings && !disconnected && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-3">
              <p className="flex-1 basis-52">
                Disconnecting stops this Mac from saving more views. Your
                existing previews stay private.
              </p>
              <button
                type="button"
                disabled={busy}
                className="studio-secondary"
                onClick={() => send("disconnect")}
              >
                Disconnect Mac mini
              </button>
            </div>
          )}
          <p className="text-xs leading-5 text-realtor-muted">
            {!disconnected &&
              !online &&
              !waiting &&
              "Open the worker on your Mac mini to start queued renders. "}
            {disconnected &&
              !pairing &&
              "Connect once, then choose which bookings to render. "}
            Nothing is sent to the realtor.
          </p>
        </>
      )}
    </section>
  );
}
