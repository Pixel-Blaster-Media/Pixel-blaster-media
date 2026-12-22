"use client";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  Aperture,
  ArrowUpRight,
  Download,
  Link2,
  LockKeyhole,
  RefreshCw,
  Upload,
} from "lucide-react";
import { useFinalsDirty } from "@/components/media/FinalsNavigationOwner";
import {
  action,
  inspectFiles,
  prepareUpload,
  putFile,
  reviewFiles,
} from "@/lib/integrations/fotello/browser";
import type { LocalPhoto } from "@/lib/integrations/fotello/preview";
import { describeGroups } from "@/lib/integrations/fotello/brackets";
import {
  canSend,
  EditorError,
  FORMATS,
  MAX_FILES,
  isProcessing,
  type Counts,
  type Snapshot,
  type Settings,
} from "@/lib/integrations/fotello/editor";
import { EditSetup } from "./FotelloSetup";
import { UploadPhotos } from "./FotelloPhotos";

type Review = Awaited<ReturnType<typeof reviewFiles>>;
type Selection = Map<string, LocalPhoto>;
const secondary = "studio-secondary gap-2 disabled:opacity-50";
const text = "text-sm leading-relaxed text-realtor-muted";

export default function FotelloEditor({
  bookingId, onSession, onReceive, refreshRef,
}: {
  bookingId: string;
  onSession?: (session: Snapshot) => void;
  onReceive?: () => void;
  refreshRef?: Ref<() => Promise<void>>;
}) {
  const endpoint = "/api/admin/fotello/" + bookingId;
  const [session, setSession] = useState<Snapshot>();
  useEffect(() => {
    if (session) onSession?.(session);
  }, [session, onSession]);
  const [picks, setPicks] = useState<Review[]>([]);
  const [selection, setSelection] = useState<Selection>();
  const [link, setLink] = useState("");
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [approved, setApproved] = useState<string | null>(null);
  const confirmation = JSON.stringify([session?.revision, session?.name]);
  const confirmed = approved === confirmation;
  function setConfirmed(value: boolean) {
    setApproved(value ? confirmation : null);
  }
  const [counts, setCounts] = useState<Counts>();
  const [archive, setArchive] = useState<string>();
  const [preview, setPreview] = useState<{ url: string; index: number }>();
  const current = useRef<AbortController | null>(null);
  const paused = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const batch = session?.batch;
  const shots = batch?.shots ?? [];
  const ready = shots.filter((s) => s.status === "completed").length;
  const waiting = shots.filter((s) => s.status === "waiting").length;
  const uploaded = batch?.files.filter((f) => f.ready).length ?? 0;
  const processing = shots.some(isProcessing) && !session?.claim;
  const needed = batch?.files.filter((f) => !f.ready && !selection?.has(f.hash)).length ?? 0;
  const dirty =
    (!batch && !!picks.length) ||
    (!!selection?.size && !!batch && uploaded < batch.files.length) ||
    (!!busy && busy !== "Checking Fotello…");
  useFinalsDirty(dirty);
  const run = useCallback(
    async (message: string, fn: (signal: AbortSignal) => Promise<void>) => {
      if (current.current) return;
      const controller = new AbortController();
      current.current = controller;
      paused.current = false;
      setBusy(message);
      setError("");
      try {
        await fn(controller.signal);
      } catch (reason) {
        if (controller.signal.aborted) return;
        setApproved(null);
        setError(
          reason instanceof EditorError
            ? reason.message
            : "Connection interrupted. Check progress before continuing.",
        );
        // Re-read the journal after a lost response. Never retry a write.
        try {
          const res = await action(endpoint, controller.signal, "status");
          setSession(res.session);
        } catch {
          /* preserve original error */
        }
      } finally {
        if (!controller.signal.aborted) {
          current.current = null;
          setBusy("");
        }
      }
    },
    [endpoint],
  );

  const refresh = useCallback(
    (poll = false) =>
      run("Checking Fotello…", async (signal) => {
        const result = await action(endpoint, signal, "status");
        const s = result.session;
        setSession(s);
        if (poll && !s.claim && s.batch?.shots.some(isProcessing)) {
          const next = await action(endpoint, signal, "poll", s.revision);
          setSession(next.session);
        }
      }),
    [endpoint, run],
  );
  useImperativeHandle(refreshRef, () => () => refresh(true), [refresh]);
  useEffect(() => {
    void refresh();
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, [refresh]);
  useEffect(() => {
    if (!processing || error || busy) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh(true);
    }, 12000);
    return () => clearInterval(timer);
  }, [processing, error, busy, refresh]);
  useEffect(() => {
    if (!archive && !preview) return;
    const timer = setTimeout(
      () => {
        setArchive(undefined);
        setPreview(undefined);
      },
      50 * 60 * 1000,
    );
    return () => clearTimeout(timer);
  }, [archive, preview]);

  function manage(op: "link" | "unlink" | "discard" | "download" | "photo", index?: number) {
    if (!session) return;
    void run(
      op === "download"
        ? "Preparing originals…"
        : op === "photo"
          ? "Opening finished photo…"
          : "Checking Fotello…",
      async (signal) => {
        const res = await action(endpoint, signal, op, session.revision, { listing: link, index });
        setSession(res.session);
        if (op === "photo" && res.url && index !== undefined) {
          setPreview({ index, url: res.url });
          return;
        }
        setCounts(res.counts);
        setArchive(res.url);
        setLink("");
        setLinking(false);
        setPicks([]);
        setSelection(undefined);
        setPreview(undefined);
        setConfirmed(false);
      },
    );
  }

  async function upload(signal: AbortSignal, start: Snapshot, picked: Selection) {
    let s = start;
    const files = s.batch!.files;
    const missing = files.filter((f) => !f.ready);
    if (missing.some((f) => !picked.has(f.hash)))
      throw new EditorError(
        "Select the same originals for this shoot. Some remaining files didn’t match.",
      );
    let done = files.length - missing.length;
    for (const file of missing) {
      if (paused.current) break;
      signal.throwIfAborted();
      setBusy("Uploading " + (done + 1) + " of " + files.length + "…");
      const ticket = await action(endpoint, signal, "ticket", s.revision, { hash: file.hash });
      const uploadId = ticket.session.batch?.files.find((f) => f.hash === file.hash)?.uploadId;
      if (!ticket.url || !uploadId)
        throw new EditorError("Couldn’t verify the upload destination.");
      await putFile(ticket.url, picked.get(file.hash)!.file, signal);
      const res = await action(endpoint, signal, "uploaded", ticket.session.revision, {
        hash: file.hash,
        uploadId,
      });
      s = res.session;
      setSession(s);
      done++;
    }
  }
  function pick(files: File[]) {
    if (!session?.canEdit || !files.length) return;
    void run("Checking files…", async (signal) => {
      if (!batch) {
        if (picks.reduce((n, pick) => n + pick.photos.length, files.length) > MAX_FILES)
          throw new EditorError(
            "Choose up to " + MAX_FILES + " files in total. Your earlier choices are still here.",
          );
        const local = await reviewFiles(files, signal, setBusy);
        setPicks((old) => [...old, local]);
        return;
      }
      const chosen = await inspectFiles(files, signal, setBusy);
      signal.throwIfAborted();
      // A shoot can span more than one card or folder. Keep only matches for
      // the current draft and wait for every missing original before resuming.
      const matches: Selection = new Map();
      for (const { hash } of batch.files) {
        const photo = chosen.previews.get(hash) ?? selection?.get(hash);
        if (photo) matches.set(hash, photo);
      }
      setSelection(matches);
      if (batch.files.every((f) => f.ready || matches.has(f.hash)))
        await upload(signal, session, matches);
    });
  }
  function start(photos: LocalPhoto[], groups: number[], settings: Settings) {
    if (!session?.canEdit || batch || !picks.length || !photos.length) return;
    void run("Checking files…", async (signal) => {
      const picked = await prepareUpload(photos, signal, setBusy);
      setBusy("Saving groups…");
      const result = await action(endpoint, signal, "draft", session.revision, {
        files: picked.items,
        groups,
        settings,
      });
      setSelection(picked.previews);
      setPicks([]);
      setSession(result.session);
      await upload(signal, result.session, picked.previews);
    });
  }
  function send() {
    if (!confirmed || !session) return;
    setConfirmed(false);
    setSelection(undefined);
    void run("Sending edits…", async (signal) => {
      let s = session;
      while (canSend(s) && !paused.current) {
        signal.throwIfAborted();
        const total = s.batch!.shots.length;
        const sent = total - s.batch!.shots.filter((f) => f.status === "waiting").length;
        setBusy(
          s.listingId ? "Sending edit " + (sent + 1) + " of " + total + "…" : "Creating listing…",
        );
        const result = await action(endpoint, signal, "send", s.revision, {
          confirmCharges: true,
          name: session.name,
        });
        s = result.session;
        setSession(s);
      }
    });
  }
  const listing = session?.listingId;
  const empty = session && !batch && !listing;
  const showLink = linking || !session?.canEdit;
  const finished = shots.flatMap((s, i) => (s.status === "completed" ? [i] : []));
  const position = preview ? finished.indexOf(preview.index) : -1;
  return (
    <section
      aria-label="Fotello editing"
      aria-busy={!!busy}
      className="min-w-0 space-y-4 rounded-xl border border-realtor-primary/15 bg-white p-4 sm:p-5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-realtor-primary/10 text-realtor-primary">
            <Aperture size={23} />
          </span>
          <div>
            <h3 className="text-lg font-semibold leading-tight tracking-tight">Fotello</h3>
            <p className="mt-1 flex items-center gap-1 text-xs text-realtor-muted">
              <LockKeyhole size={12} />
              Studio only
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {listing && (
            <a
              className={secondary}
              rel="noopener noreferrer"
              target="_blank"
              href={"https://app.fotello.co/dashboard/listings/" + listing + "?tab=photos"}
            >
              Open Fotello <ArrowUpRight size={16} />
            </a>
          )}
          {(!session || listing || batch || error) && (
            <button
              type="button"
              disabled={!!busy}
              className={secondary}
              onClick={() => void refresh(true)}
            >
              <RefreshCw size={15} />
              Refresh
            </button>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        aria-label="Choose originals"
        accept={FORMATS}
        disabled={!!busy || !session?.canEdit}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          pick(files);
        }}
      />
      {empty && (!picks.length || !session.canEdit) && (
        <div className="space-y-3">
          {!showLink ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-semibold">Edit this shoot</h4>
                <p className={text}>
                  Choose RAW, JPEG or TIFF files. Preview and check the photos you want before uploading.
                </p>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <button
                  type="button"
                  className="studio-primary grow"
                  disabled={!!busy}
                  onClick={() => input.current?.click()}
                >
                  <Upload size={16} />
                  Choose photos
                </button>
                <button
                  type="button"
                  className={secondary + " grow"}
                  disabled={!!busy}
                  onClick={() => setLinking(true)}
                >
                  <Link2 size={16} />
                  Link existing
                </button>
              </div>
            </div>
          ) : (
            <>
              <label className="block text-sm font-semibold">
                Link a Fotello listing
                <input
                  className="mt-2 block min-h-11 w-full min-w-0 rounded-md border border-realtor-primary/15 px-3 text-base font-normal"
                  value={link}
                  placeholder="Listing link or ID"
                  autoComplete="off"
                  onChange={(e) => setLink(e.target.value)}
                />
              </label>
              <p className={text}>
                Use the listing for {session.name}. This checks for finished photos without ordering
                edits or notifying the realtor.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="studio-primary"
                  disabled={!!busy || !link.trim()}
                  onClick={() => manage("link")}
                >
                  Check & link
                </button>
                {session.canEdit && (
                  <button
                    type="button"
                    className={secondary}
                    disabled={!!busy}
                    onClick={() => {
                      setLinking(false);
                      setError("");
                    }}
                  >
                    Back
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {empty && session.canEdit && picks.length > 0 && (
        <fieldset disabled={!!busy} className="min-w-0">
          <EditSetup
            picks={picks}
            onStart={start}
            onAdd={() => input.current?.click()}
            onCancel={() => {
              setPicks([]);
              setError("");
            }}
          />
        </fieldset>
      )}
      {batch && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <h4 className="font-semibold">
              {!listing
                ? uploaded + " of " + batch.files.length + " files uploaded"
                : ready + " of " + shots.length + " edits ready"}
            </h4>
            <progress
              aria-label={listing ? "Finished edits" : "Uploaded files"}
              className="block h-2 w-full overflow-hidden rounded-full accent-realtor-primary"
              value={listing ? ready : uploaded}
              max={listing ? shots.length : batch.files.length}
            />
            <p className={text}>
              {describeGroups(shots.map((shot) => shot.count))} ·{" "}
              <span className="capitalize">{batch.settings.style}</span> ·{" "}
              {batch.settings.shotType === "auto" ? "Automatic detection" : batch.settings.shotType}
              {processing && " · Checking progress automatically"}
            </p>
          </div>
          {!listing && selection && session?.canEdit && (
            <UploadPhotos
              files={batch.files}
              previews={selection}
              uploading={busy.startsWith("Uploading")}
            />
          )}
          {session?.claim && (
            <p role="alert" className="text-sm text-amber-900">
              Waiting for a receipt from Fotello. Refresh to check. If this persists, check your
              Fotello dashboard before continuing. This request won’t be sent again.
            </p>
          )}
          {shots.some((s) => s.status === "locked") && (
            <p role="alert" className="text-sm text-amber-900">
              Fotello reached the listing limit. Sending stopped. Check the plan in Fotello.
            </p>
          )}
          {shots.some((s) => s.status === "failed") && (
            <p role="alert" className="text-sm text-amber-900">
              An edit failed. Check it in Fotello. Successful edits are still available.
            </p>
          )}
          {!busy && !session?.claim && session?.canEdit && (
            <>
              {uploaded < batch.files.length && (
                <div className="space-y-2">
                  <p className={text}>
                    {selection && needed
                      ? "Choose " + needed + (needed === 1 ? " more original" : " more originals") +
                        " to resume. You can select one folder at a time."
                      : "Resume with the same original files. Completed uploads are skipped."}
                  </p>
                  <button
                    type="button"
                    className="studio-primary"
                    onClick={() =>
                      selection && !needed
                        ? void run("Resuming…", (signal) => upload(signal, session, selection))
                        : input.current?.click()
                    }
                  >
                    {selection && needed ? "Choose missing files" : "Resume upload"}
                  </button>
                  {selection && !needed && (
                    <button
                      type="button"
                      className="ml-3 min-h-11 text-sm font-semibold underline"
                      onClick={() => input.current?.click()}
                    >
                      Reselect files
                    </button>
                  )}
                </div>
              )}
              {canSend(session) && (
                <div className="space-y-3 rounded-lg bg-realtor-bg p-3">
                  <h4 className="break-words font-semibold">{session.name}</h4>
                  <label className="flex min-h-11 items-start gap-3 text-sm leading-relaxed">
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-realtor-primary"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    <span>
                      {listing ? "I approve the remaining " : "I approve one new listing and "}
                      {waiting} {waiting === 1 ? "edit" : "edits"}.{" "}
                      {!listing && "Fotello uses one listing credit. "}
                      {listing
                        ? "Edits over the plan limit may cost extra."
                        : "Pay-as-you-go charges may apply if I have no credits or exceed my plan limit."}{" "}
                      Nothing goes to the realtor.
                    </span>
                  </label>
                  <button
                    type="button"
                    className="studio-primary w-full sm:w-auto"
                    disabled={!confirmed}
                    onClick={send}
                  >
                    Send to Fotello
                  </button>
                </div>
              )}
              {!listing && (
                <button
                  type="button"
                  className="min-h-11 text-sm font-semibold underline"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Discard these groups? Files already uploaded to Fotello will stay there. No edits will be ordered.",
                      )
                    )
                      manage("discard");
                  }}
                >
                  Discard draft
                </button>
              )}
            </>
          )}
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold">Edit details</summary>
            <ol className="max-h-56 divide-y overflow-auto">
              {shots.map((s, i) => (
                <li
                  className="flex min-h-11 flex-wrap items-center justify-between gap-1 py-1"
                  key={i}
                >
                  <span>
                    #{i + 1} · {s.count === 1 ? "Single" : "HDR · " + s.count + " files"}
                  </span>
                  {s.status === "completed" ? (
                    <button
                      type="button"
                      className="min-h-11 font-semibold underline"
                      disabled={!!busy}
                      onClick={() => manage("photo", i)}
                    >
                      Review #{i + 1}
                    </button>
                  ) : (
                    <span className="capitalize">{s.status.replace("_", " ")}</span>
                  )}
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
      {listing && (
        <div className="space-y-3">
          <p className={text}>
            {processing && !busy && !session?.claim && !canSend(session)
              ? "Fotello is processing. You can close this tab and check back later. "
              : ""}
            {onReceive
              ? "Use From Fotello to choose finished photos for the listing."
              : "Private edits only. Check the count, download originals, then finish locally. Upload only your final JPEGs to the listing."}
          </p>
          {counts && (
            <p className="text-sm font-semibold">
              {counts.processed} of {Math.max(counts.total, shots.length)} photos available
              {counts.processed < Math.max(counts.total, shots.length)
                ? ". Some files are missing. Check Fotello before delivery."
                : "."}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {onReceive && (!batch || !!ready) && (
              <button type="button" className="studio-primary" disabled={!!busy} onClick={onReceive}>
                Bring in finished photos
              </button>
            )}
            {!!ready && !preview && (
              <button
                type="button"
                className={onReceive ? secondary : "studio-primary"}
                disabled={!!busy}
                onClick={() => manage("photo", finished[0])}
              >
                Review edits
              </button>
            )}
            {(!batch || (ready > 0 && !processing && !session.claim && !canSend(session))) && (
              <button
                type="button"
                className={secondary}
                disabled={!!busy}
                onClick={() => manage("download")}
              >
                <Download size={16} />
                {archive ? "Refresh ZIP" : "Prepare ZIP"}
              </button>
            )}
            {archive && (
              <a
                href={archive}
                target="_blank"
                rel="noopener noreferrer"
                className="studio-primary"
              >
                Download originals
              </a>
            )}
            {!batch && !session?.legacy && (
              <button
                type="button"
                className="min-h-11 text-sm font-semibold underline sm:ml-auto"
                disabled={!!busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Remove the link from this booking? Photos will stay in Fotello.",
                    )
                  )
                    manage("unlink");
                }}
              >
                Unlink
              </button>
            )}
          </div>
          {preview && (
            <div className="space-y-2 rounded-lg border border-realtor-primary/15 p-2">
              {/* A temporary, authenticated original must never enter the shared image cache. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="max-h-[62vh] w-full rounded-md bg-realtor-bg object-contain"
                alt={"Finished edit " + (preview.index + 1)}
                src={preview.url}
                referrerPolicy="no-referrer"
                onError={() => {
                  setPreview(undefined);
                  setError("The photo link expired or couldn’t load. Open the edit again.");
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!!busy || position <= 0}
                  className={secondary}
                  onClick={() => manage("photo", finished[position - 1])}
                >
                  Previous
                </button>
                <a
                  className="inline-flex min-h-11 items-center text-sm font-semibold underline"
                  href={preview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open #{preview.index + 1} <ArrowUpRight size={16} />
                </a>
                <button
                  type="button"
                  disabled={!!busy || position + 1 >= finished.length}
                  className={secondary}
                  onClick={() => manage("photo", finished[position + 1])}
                >
                  Next
                </button>
                <button
                  type="button"
                  className="min-h-11 text-sm font-semibold underline"
                  onClick={() => setPreview(undefined)}
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {!!busy && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="status">
          <span>{busy} Keep this tab open until the step finishes.</span>
          {/^(Uploading|Sending edit|Creating listing)/.test(busy) && (
            <button
              type="button"
              className={secondary}
              onClick={() => {
                paused.current = true;
                setBusy("Pausing after this step…");
              }}
            >
              Pause
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
