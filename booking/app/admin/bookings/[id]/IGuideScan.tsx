"use client";

import { useEffect, useRef, useState } from "react";
import { checkStitchFile, SCAN_PART } from "@/lib/integrations/iguide/stitch-file";

type Upload = { nonce: string; size: number };
type Props = {
  bookingId: string;
  address: string;
  tour: string;
  order: string;
  status: string;
  onActivity: (active: boolean, submitted?: boolean) => void;
};
const solid =
  "min-h-11 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondary =
  "min-h-11 rounded-xl border border-realtor-primary/25 px-4 py-2 text-sm font-semibold text-realtor-primary";
const sizeLabel = (n: number) => (n / (1024 * 1024)).toFixed(1) + " MB";
class ScanError extends Error {}

export default function IGuideScan({ bookingId, address, tour, order, status, onActivity }: Props) {
  const [step, setStep] = useState(status);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [transfer, setTransfer] = useState<Upload | null>(null);
  const [sent, setSent] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const running = useRef(false);
  const paused = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      paused.current = true;
    };
  }, []);

  async function ask(op: string, extra: Record<string, unknown> = {}) {
    const response = await fetch("/api/admin/iguide/scan/" + encodeURIComponent(bookingId), {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(95000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, tour, order, ...extra }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok)
      throw new ScanError(data.error || "Reload this booking and check iGUIDE.");
    return data;
  }
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    paused.current = false;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(
        error instanceof ScanError
          ? error.message
          : "Connection interrupted. Check this booking before trying again.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function choose(next: File | undefined) {
    setFile(null);
    if (!next) return;
    const problem = await checkStitchFile(next);
    if (problem) throw new ScanError(problem);
    setFile(next);
  }
  async function upload() {
    if (!file) return;
    let tx = transfer;
    if (!tx) {
      // If a start response is lost, rediscover it instead of issuing another permit.
      setStep("uploading");
      onActivity(true);
      const started = await ask("start", { size: file.size });
      tx = { nonce: started.nonce, size: started.size };
      setTransfer(tx);
    }
    for (let offset = sent; offset < file.size; offset += SCAN_PART) {
      if (!live.current || paused.current) return;
      const part = offset / SCAN_PART + 1;
      const { url } = await ask("sign", { nonce: tx.nonce, part });
      const target = new URL(url);
      if (
        !/^https:\/\/s3\.[a-z]{2}-[a-z]+-\d\.amazonaws\.com$/.test(target.origin) ||
        !target.pathname.startsWith("/iguides.plntr.ca/stitch-data/") ||
        target.username ||
        target.password
      )
        throw new ScanError("Unexpected destination. Reload this booking.");
      if (!live.current || paused.current) return;
      const bytes = file.slice(offset, offset + SCAN_PART);
      const res = await fetch(url, {
        method: "PUT",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        body: bytes,
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok)
        throw new ScanError(
          "This part did not upload. Retry it or discard the unfinished transfer.",
        );
      setSent(offset + bytes.size);
    }
    setStep("review");
  }
  async function recover() {
    const previous = await ask("recover");
    setTransfer({ nonce: previous.nonce, size: previous.size });
    setFile(null);
    setSent(0);
    setStep("recovered");
  }
  async function discard() {
    if (
      !transfer ||
      !window.confirm("Discard this unfinished scan upload? The booking and tour stay linked.")
    )
      return;
    await ask("discard", { nonce: transfer.nonce });
    setFile(null);
    setTransfer(null);
    setConfirmed(false);
    setSent(0);
    setStep("created");
    onActivity(false);
  }
  async function submit() {
    if (!confirmed || !transfer) return;
    setStep("submitting");
    try {
      const result = await ask("submit", { nonce: transfer.nonce, confirm: true });
      if (!result.submitted) throw new Error();
      setStep("processing");
      setTransfer(null);
      setFile(null);
      onActivity(false, true);
    } catch {
      setConfirmed(false);
      setStep("needs_review");
      throw new ScanError(
        "Submission unconfirmed. Check the work order in iGUIDE before trying again.",
      );
    }
  }
  const showReview = step === "review";
  return (
    <section
      aria-label="iGUIDE scan"
      className="min-w-0 space-y-3 rounded-xl border border-realtor-primary/20 bg-white p-4 text-sm text-realtor-text"
    >
      <div>
        <h3 className="text-base font-semibold">Upload iGUIDE scan</h3>
        <p className="break-words font-medium">{address}</p>
        <p className="break-all text-xs text-realtor-muted">
          Tour {tour} · Work order {order}
        </p>
      </div>
      {step === "created" && (
        <>
          <p>
            Select the original Stitch TAR from Files or Downloads. Keep this page open during the
            transfer.
          </p>
          <label className="block font-semibold">
            Scan file
            <input
              type="file"
              className="mt-2 block min-h-11 w-full min-w-0 max-w-full text-xs font-normal file:mr-2 file:min-h-11 file:rounded-lg file:border-0 file:px-3"
              disabled={busy}
              onChange={(e) => {
                const next = e.target.files?.[0];
                void run(() => choose(next));
              }}
            />
          </label>
          {file && (
            <p className="break-all text-xs">
              {file.name} · {sizeLabel(file.size)}
            </p>
          )}
          <button
            className={solid}
            type="button"
            disabled={!file || busy}
            onClick={() => void run(upload)}
          >
            Upload to this booking
          </button>
          <p className="text-xs text-realtor-muted">
            Your scan goes to iGUIDE. You’ll confirm processing separately.
          </p>
        </>
      )}
      {step === "uploading" && (
        <div className="space-y-2">
          {transfer && (
            <>
              <progress
                aria-label="Scan upload"
                className="block w-full"
                max={transfer.size}
                value={sent}
              />
              <p role="status">
                {busy ? "Uploading" : "Paused"} · {Math.floor((sent / transfer.size) * 100)}% of{" "}
                {sizeLabel(transfer.size)}
              </p>
            </>
          )}
          {busy &&
            (transfer ? (
              <button
                className={secondary}
                type="button"
                onClick={() => {
                  paused.current = true;
                  setMessage("Pausing after this part…");
                }}
              >
                Pause
              </button>
            ) : (
              <p role="status">Checking work order…</p>
            ))}
          {!busy &&
            (transfer && file ? (
              <button className={solid} type="button" onClick={() => void run(upload)}>
                Resume upload
              </button>
            ) : (
              <button className={secondary} type="button" onClick={() => void run(recover)}>
                Check previous upload
              </button>
            ))}
          {!busy && !transfer && (
            <button className={secondary} type="button" onClick={() => window.location.reload()}>
              Reload booking
            </button>
          )}
        </div>
      )}
      {step === "recovered" && transfer && (
        <p>
          An unfinished {sizeLabel(transfer.size)} transfer belongs to this booking. Finish it in
          the original tab or discard it here and choose the file again.
        </p>
      )}
      {showReview && transfer && (
        <>
          <p className="break-all">
            {file?.name} · {sizeLabel(transfer.size)}
          </p>
          <label className="flex min-h-11 items-start gap-3">
            <input
              className="mt-1 h-5 w-5 shrink-0"
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              This scan belongs to this booking. Submit it for iGUIDE processing. Standard provider
              fees may apply.
            </span>
          </label>
          <button
            type="button"
            className={solid}
            disabled={busy || !confirmed}
            onClick={() => void run(submit)}
          >
            Submit for processing
          </button>
        </>
      )}
      {transfer && !busy && (showReview || step === "uploading" || step === "recovered") && (
        <button type="button" className={secondary + " block"} onClick={() => void run(discard)}>
          Discard unfinished upload
        </button>
      )}
      {step === "starting" && (
        <p role="status">
          An upload is starting. Keep the original tab open and reload this booking to check
          progress.
        </p>
      )}
      {step === "submitting" && <p role="status">Checking all parts and submitting to iGUIDE…</p>}
      {step === "processing" && (
        <p role="status">
          Submitted to iGUIDE. When the release arrives, this booking will receive the available
          tour and floor plans. You can close the page.
        </p>
      )}
      {["needs_review", "discarding"].includes(step) && (
        <p>Check this work order in iGUIDE. Do not resubmit until the result is known.</p>
      )}
      {message && (
        <p role="status" className="text-sm text-amber-900">
          {message}
        </p>
      )}
    </section>
  );
}
