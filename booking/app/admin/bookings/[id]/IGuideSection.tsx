"use client";

import IGuideSetup from "./IGuideSetup";
import { formatAddress, type Order, type Setup } from "@/lib/integrations/iguide/setup";
import IGuideScan from "./IGuideScan";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import {
  createIGuideForBooking,
  loadIGuideSetup,
  checkIGuideUpload,
  listExistingIGuides,
  saveIGuideId,
  saveIGuidePhotoDownloads,
  syncIGuide,
  type ExistingIGuideOption,
} from "./actions";

const checkLabels = {
  synced: "Release received. The available iGUIDE media has been synced to this booking.",
  done: "iGUIDE is finished. Sync the available media to this booking.",
  received: "Upload received. iGUIDE is processing this job. No further upload is needed.",
  waiting: "Waiting for scan data. If you just uploaded, wait about 10 minutes and check again.",
  review: "This work order needs attention. Check the linked job in iGUIDE before trying again.",
  unavailable: "Status unavailable. Check the linked iGUIDE job before uploading.",
} as const;

export default function IGuideSection({
  bookingId,
  scanAddress,
  fileUpload,
  cancelled,
  initialIGuideId,
  initialPortalId,
  portalApiConfigured,
  job,
  initialPhotoDownloads,
}: {
  bookingId: string;
  scanAddress?: string;
  fileUpload?: boolean;
  cancelled?: boolean;
  initialIGuideId: string | null;
  initialPortalId: string | null;
  portalApiConfigured: boolean;
  job: {
    package_type?: string | null;
    order_address?: string | null;
    iguide_id: string;
    status: string;
    work_order_id: string | null;
    default_view_id: string | null;
    match_source: string;
  } | null;
  initialPhotoDownloads: {
    mls: string | null;
    highRes: string | null;
  };
}) {
  // The input is a free-form paste field — admin can type an alias, a
  // youriguide.com URL, a portal id, or a manage.youriguide.com URL.
  // The server action detects which and stores on the right column.
  const [inputValue, setInputValue] = useState("");
  const [savedId, setSavedId] = useState(initialIGuideId);
  const [portalId, setPortalId] = useState(initialPortalId);
  const [created, setCreated] = useState<{
    tour: string;
    order: string;
    packageType: string;
    address: string;
  } | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [preparing, startPreparing] = useTransition();
  const [checking, startChecking] = useTransition();
  const [fileActive, setFileActive] = useState(false);
  const [fromFiles, setFromFiles] = useState(false);
  const [preparedFile, setPreparedFile] = useState<File>();
  const panel = useRef<HTMLDivElement>(null);
  // A Today shortcut can point inside the collapsed controls for a released tour.
  useEffect(() => {
    const reveal = () => {
      if (window.location.hash !== "#iguide" || !panel.current) return;
      const disclosure = panel.current.closest("details");
      if (disclosure) disclosure.open = true;
      panel.current.focus({ preventScroll: true });
      panel.current.scrollIntoView({ block: "start" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [bookingId]);
  useEffect(() => {
    if (created || setup) {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "start" });
    }
  }, [created, setup]);
  const [submittedHere, setSubmittedHere] = useState(false);
  const [checked, setChecked] = useState<keyof typeof checkLabels | null>(null);
  const [saving, startSaving] = useTransition();
  const [syncing, startSyncing] = useTransition();
  const [creating, startCreating] = useTransition();
  const [photoSaving, startPhotoSaving] = useTransition();
  const [tourLoading, startTourLoading] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [okMessage, setOkMessage] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [tourPickerOpen, setTourPickerOpen] = useState(false);
  const [tourSearch, setTourSearch] = useState("");
  const [portalTours, setPortalTours] = useState<ExistingIGuideOption[] | null>(null);

  function onSave() {
    setError(null);
    setOkMessage(null);
    startSaving(async () => {
      const res = await saveIGuideId(bookingId, inputValue);
      if (!res.ok) {
        setError(res.error ?? "Save failed.");
        return;
      }
      if (inputValue.trim() === "") {
        // Cleared both — reset state.
        setSavedId(null);
        setPortalId(null);
        setInputValue("");
        setOkMessage("Cleared.");
        return;
      }
      if (res.portalId !== undefined && res.portalId !== null) {
        setPortalId(res.portalId);
      }
      if (res.iguideId !== undefined && res.iguideId !== null) {
        setSavedId(res.iguideId);
      }
      setInputValue("");
      setOkMessage(res.portalId ? "Portal ID saved." : "Alias saved.");
    });
  }

  function onClear() {
    setError(null);
    setOkMessage(null);
    startSaving(async () => {
      const res = await saveIGuideId(bookingId, "");
      if (!res.ok) {
        setError(res.error ?? "Clear failed.");
        return;
      }
      setSavedId(null);
      setPortalId(null);
      setInputValue("");
      setOkMessage("Cleared.");
    });
  }

  function onSync() {
    setError(null);
    setOkMessage(null);
    startSyncing(async () => {
      const res = await syncIGuide(bookingId);
      if (!res.ok) {
        setError(res.error ?? "Sync failed.");
        return;
      }
      if (res.portalId) setPortalId(res.portalId);
      if (res.alias) setSavedId(res.alias);
      if (res.guidance) {
        setError("Partial sync. " + res.guidance);
        return;
      }
      setOkMessage(`Media refreshed${res.address ? ` for ${res.address}` : ""}.`);
    });
  }

  function prepare() {
    setError(null);
    setOkMessage(null);
    setTourPickerOpen(false);
    startPreparing(async () => {
      try {
        const result = await loadIGuideSetup(bookingId);
        if (result.ok) setSetup(result.setup);
        else setError(result.error);
      } catch {
        setError("Could not load iGUIDE settings. Try opening setup again.");
      }
    });
  }

  function onCreate(order: Order, selected?: File) {
    if (creating || !setup) return;
    setError(null);
    setOkMessage(null);
    startCreating(async () => {
      try {
        const res = await createIGuideForBooking(bookingId, order);
        if (!res.ok) {
          setError(res.error ?? "Could not create this iGUIDE.");
          return;
        }
        setSetup(null);
        if (res.portalId) {
          setPortalId(res.portalId);
          const file =
            fileUpload && scanAddress && res.workOrderId && order.values.type !== "photos"
              ? selected
              : undefined;
          setPreparedFile(file);
          setFromFiles(!!file);
          setCreated({
            tour: res.portalId,
            order: res.workOrderId ?? "",
            packageType: order.values.type,
            address: formatAddress(order.values.address),
          });
        }
        if (res.iguideId) setSavedId(res.iguideId);
        if (order.values.type === "photos")
          setOkMessage(
            "Photo gallery created. Use the linked iGUIDE to add photos, then sync this booking.",
          );
        else if (!scanAddress || !res.workOrderId)
          setOkMessage("Tour created. Use this same job for the scan.");
      } catch {
        setSetup(null);
        setError(
          "Creation unconfirmed. Check the iGUIDE Portal and reload this booking before trying again.",
        );
      }
    });
  }

  function openTourPicker() {
    setTourPickerOpen((open) => !open);
    if (portalTours || tourLoading) return;
    setError(null);
    startTourLoading(async () => {
      const result = await listExistingIGuides(bookingId);
      if (!result.ok) {
        setError(result.error);
        setTourPickerOpen(false);
        return;
      }
      setPortalTours(result.tours);
    });
  }

  function selectPortalTour(tour: ExistingIGuideOption) {
    setError(null);
    setOkMessage(null);
    startSaving(async () => {
      const saved = await saveIGuideId(bookingId, tour.id);
      if (!saved.ok) {
        setError(saved.error ?? "Could not link that iGUIDE.");
        return;
      }

      setPortalId(saved.portalId ?? tour.id);
      if (tour.alias) {
        const aliasSaved = await saveIGuideId(bookingId, tour.alias);
        if (!aliasSaved.ok) {
          setError(
            `The Portal ID was linked, but its public alias could not be saved: ${
              aliasSaved.error ?? "save failed"
            }`,
          );
          return;
        }
        if (aliasSaved.iguideId) setSavedId(aliasSaved.iguideId);
      }
      setTourPickerOpen(false);
      setTourSearch("");

      const synced = await syncIGuide(bookingId);
      if (!synced.ok) {
        setError(`iGUIDE linked, but its media did not sync yet: ${synced.error ?? "sync failed"}`);
        return;
      }
      if (synced.portalId) setPortalId(synced.portalId);
      if (synced.alias) setSavedId(synced.alias);
      if (synced.guidance) {
        setError("Tour linked. " + synced.guidance);
        return;
      }
      setOkMessage("Tour linked and media refreshed.");
    });
  }

  const hasLink = Boolean(savedId || portalId);
  const canSave = inputValue.trim() !== "";
  const canCreate =
    portalApiConfigured && !hasLink && !creating && !preparing && !saving && !job && !cancelled;
  const order =
    created?.tour === portalId
      ? created.order
      : job?.match_source === "booking_created" && job.iguide_id === portalId
        ? job.work_order_id
        : null;
  const phase =
    job?.iguide_id === portalId ? job.status : created?.tour === portalId ? "created" : undefined;
  const photoOnly = (created?.packageType ?? job?.package_type) === "photos";
  const linkedAddress = created?.address || job?.order_address || scanAddress;
  const linkedScan =
    !photoOnly &&
    scanAddress &&
    linkedAddress &&
    order &&
    portalId &&
    phase &&
    !cancelled &&
    phase !== "ready";
  const waiting = phase === "created" && (!checked || checked === "waiting");
  const showFile = fileUpload && (fileActive || phase !== "created" || (waiting && fromFiles));
  function onCheck() {
    if (!portalId || !order) return;
    startChecking(async () => {
      try {
        setOkMessage(null);
        setError(null);
        const status = await checkIGuideUpload(bookingId, portalId, order);
        setChecked(submittedHere && status === "waiting" ? "received" : status);
      } catch {
        setChecked("unavailable");
      }
    });
  }
  const filteredPortalTours = useMemo(() => {
    const query = tourSearch.trim().toLowerCase();
    if (!query) return portalTours ?? [];
    return (portalTours ?? []).filter((tour) =>
      [tour.address, tour.alias, tour.id, tour.status]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(query)),
    );
  }, [portalTours, tourSearch]);

  if (setup && !hasLink && !cancelled)
    return (
      <div
        id="iguide"
        ref={panel}
        tabIndex={-1}
        className="min-w-0 scroll-mt-24 rounded-2xl border border-realtor-primary/20 bg-realtor-primary/5 p-3 sm:p-4"
      >
        <IGuideSetup
          setup={setup}
          fileUpload={!!fileUpload && !!scanAddress}
          bookingId={bookingId}
          busy={creating}
          error={error}
          onCancel={() => {
            setSetup(null);
            setError(null);
          }}
          onSubmit={onCreate}
        />
      </div>
    );
  return (
    <div
      id="iguide"
      ref={panel}
      tabIndex={-1}
      className="min-w-0 scroll-mt-24 space-y-4 [overflow-wrap:anywhere] rounded-2xl border border-realtor-primary/20 bg-realtor-primary/5 p-4"
    >
      {linkedScan && (
        <section className="min-w-0 space-y-3" aria-label="Linked PLANIX project">
          <p className="text-xs font-semibold uppercase tracking-wider text-realtor-primary">
            iGUIDE · Booking linked
          </p>
          <h2 className="break-words text-xl font-semibold text-realtor-text">{linkedAddress}</h2>
          <p className="break-all text-xs text-realtor-muted">
            Tour {portalId} · Work order {order}
          </p>
          {!fileActive && waiting && fileUpload && (
            <div className="space-y-2">
              <h3 className="font-semibold">Upload your scan</h3>
              <p className="text-sm text-realtor-muted">
                Use one method only. Already uploaded? Check the status below.
              </p>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-realtor-primary/5 p-1">
                {["PLANIX app", "From Files"].map((name, index) => (
                  <button
                    key={name}
                    type="button"
                    disabled={checking}
                    aria-pressed={fromFiles === (index === 1)}
                    className="min-h-11 rounded-lg px-2 text-sm font-semibold aria-pressed:bg-realtor-primary aria-pressed:text-white"
                    onClick={() => {
                      setFromFiles(index === 1);
                      if (!index) setPreparedFile(undefined);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!fileActive && waiting && !showFile && (
            <div className="space-y-2 rounded-xl border border-realtor-primary/15 bg-white p-4 text-sm text-realtor-text">
              <h3 className="font-semibold">Upload once in PLANIX</h3>
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  In Projects, tap the three dots beside your scan, then{" "}
                  <strong>Publish to Portal</strong>.
                </li>
                <li>
                  Sign in to the same account. Choose <strong>Existing</strong> and check the
                  address and unit before uploading.
                </li>
                <li>
                  Keep PLANIX open until the project shows <strong>Uploaded</strong>.
                </li>
              </ol>
              <p className="text-xs leading-relaxed text-realtor-muted">
                If this job is missing, check your iGUIDE account before creating another tour.
                Empty jobs expire after two weeks.
              </p>
            </div>
          )}
          {showFile && (
            <IGuideScan
              initialFile={
                created?.tour === portalId && created.order === order && phase === "created"
                  ? preparedFile
                  : undefined
              }
              checkingOrder={checking}
              key={portalId + ":" + order + ":" + phase}
              bookingId={bookingId}
              tour={portalId}
              order={order}
              status={phase}
              onActivity={(active, submitted) => {
                setFileActive(active);
                setPreparedFile(undefined);
                if (submitted) {
                  setSubmittedHere(true);
                  setChecked("received");
                }
              }}
            />
          )}
          <p className="text-sm text-realtor-muted">
            When iGUIDE releases the tour, we’ll import the available media into this booking. You
            can add your own photos separately.
          </p>
          <button
            type="button"
            disabled={checking || syncing || fileActive}
            onClick={onCheck}
            className="min-h-11 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {checking ? "Checking…" : "Check upload status"}
          </button>
          {checked && (
            <p role="status" className="text-sm text-realtor-text">
              {checkLabels[checked]}
            </p>
          )}
          {checked === "done" && (
            <button
              type="button"
              disabled={syncing}
              onClick={onSync}
              className="min-h-11 rounded-xl border border-realtor-primary px-4 py-2 text-sm font-semibold text-realtor-primary"
            >
              Sync from iGUIDE
            </button>
          )}
        </section>
      )}
      {portalId && /^ig[A-Za-z0-9]{4,32}$/.test(portalId) && !cancelled && (
        <a
          target="_blank"
          rel="noreferrer"
          href={"https://manage.youriguide.com/iguides/edit/" + portalId}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-realtor-primary underline"
        >
          Open linked job in iGUIDE
        </a>
      )}
      {linkedScan && (error || okMessage) && (
        <p role="status" className="text-sm">
          {error || okMessage}
        </p>
      )}
      <fieldset
        hidden={!!linkedScan}
        className="min-w-0 space-y-4"
        disabled={!!linkedScan || preparing || creating || cancelled}
      >
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-realtor-primary">
            iGUIDE
          </h2>
          {scanAddress && (
            <p className="mt-1 break-words text-lg font-semibold text-realtor-text">
              {scanAddress}
            </p>
          )}
          <p className="mt-1 text-sm text-realtor-muted">
            {photoOnly && hasLink && !cancelled
              ? "Photo gallery only. No PLANIX scan needed."
              : cancelled
                ? "This booking was cancelled."
                : job && !hasLink
                  ? "An iGUIDE work order already exists. Check your Portal before changing the link."
                  : scanAddress && canCreate
                    ? "Set up a job, then upload your scan. Already created one? Choose the existing iGUIDE below."
                    : portalApiConfigured
                      ? "Choose a tour or paste its link. Sync refreshes available media."
                      : "Connect iGUIDE in Settings → Integrations to create a tour."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canCreate}
            onClick={prepare}
            className="min-h-11 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold text-white hover:bg-realtor-primary/90 disabled:opacity-50"
          >
            {preparing ? "Loading setup…" : "Set up iGUIDE"}
          </button>
          <button
            type="button"
            disabled={!portalApiConfigured || tourLoading || saving}
            onClick={openTourPicker}
            className="min-h-11 rounded-xl border border-realtor-primary/25 bg-white px-4 py-2 text-sm font-semibold text-realtor-primary transition hover:border-realtor-primary/45 hover:bg-realtor-primary/5 disabled:opacity-50"
          >
            {tourLoading
              ? "Loading iGUIDEs..."
              : tourPickerOpen
                ? "Close iGUIDE list"
                : "Choose existing iGUIDE"}
          </button>
          {!portalApiConfigured ? (
            <p className="text-xs text-amber-700">
              Add iGuide API credentials before creating tours from here.
            </p>
          ) : portalId ? (
            <p className="text-xs text-realtor-muted">
              This booking is already linked to an iGuide Portal record.
            </p>
          ) : null}
        </div>

        {tourPickerOpen ? (
          <div className="rounded-2xl border border-realtor-primary/15 bg-white/80 p-3 shadow-sm">
            <p className="mb-2 text-sm">
              {scanAddress && <strong className="block">{scanAddress}</strong>}
              Check the unit, date and Portal ID before choosing a tour. For repeat shoots, check the job in iGUIDE.
            </p>
            <label className="block">
              <span className="text-xs font-semibold text-realtor-muted">Search your iGUIDEs</span>
              <input
                type="search"
                value={tourSearch}
                onChange={(event) => setTourSearch(event.target.value)}
                placeholder="Search by address, alias, or Portal ID"
                className="mt-1 w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2.5 text-sm text-realtor-text placeholder-realtor-muted/60 outline-none focus:border-realtor-primary/45"
              />
            </label>
            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
              {filteredPortalTours.length ? (
                filteredPortalTours.map((tour) => {
                  const isLinked = portalId === tour.id;
                  return (
                    <button
                      key={tour.id}
                      type="button"
                      disabled={saving || isLinked}
                      onClick={() => selectPortalTour(tour)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-realtor-primary/10 bg-realtor-surface px-3 py-2 text-left transition hover:border-realtor-primary/30 hover:bg-realtor-primary/5 disabled:opacity-60"
                    >
                      <span className="min-w-0">
                        <span className="block break-words text-sm font-semibold text-realtor-text">
                          {tour.address || tour.alias || tour.id}
                        </span>
                        <span className="mt-0.5 block break-all text-xs text-realtor-muted">
                          {[tour.id, tour.status, tour.updatedAt && "Updated " + tour.updatedAt.slice(0, 10), tour.alias].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full border border-realtor-primary/15 px-2.5 py-1 text-[10px] font-semibold text-realtor-primary">
                        {isLinked ? "Linked" : "Choose"}
                      </span>
                    </button>
                  );
                })
              ) : (
                <p className="rounded-xl border border-dashed border-realtor-primary/15 px-3 py-4 text-center text-xs text-realtor-muted">
                  {portalTours?.length === 0
                    ? "No iGUIDEs were returned by this portal account."
                    : "No iGUIDEs match that search."}
                </p>
              )}
            </div>
          </div>
        ) : null}

        <details
          open={hasLink}
          className="min-w-0 rounded-xl border border-realtor-primary/15 bg-white/70 p-3"
        >
          <summary className="cursor-pointer py-1 text-sm font-semibold text-realtor-text">
            {hasLink ? "Linked tour and manual sync" : "Paste an iGUIDE link"}
          </summary>
          <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto_auto]">
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Paste URL, alias, or Portal ID (igXXXXX)…"
              aria-label="iGUIDE link or Portal ID"
              className="min-w-0 rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text placeholder-realtor-muted/60 focus:outline-none focus:ring-2 focus:ring-realtor-primary/60"
            />
            <button
              type="button"
              disabled={cancelled || saving || syncing || !canSave}
              onClick={onSave}
              className="rounded-full border border-realtor-primary/20 px-3 py-2 text-sm text-realtor-text/90 hover:border-realtor-primary/40 hover:bg-realtor-primary/10 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              disabled={cancelled || saving || syncing || !hasLink || canSave}
              onClick={onSync}
              className="min-h-11 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold text-white hover:bg-realtor-primary/90 disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync from iGUIDE"}
            </button>
          </div>
          <p className="mt-2 text-xs text-realtor-muted">
            After pasting a link, choose Save, then Sync from iGUIDE.
          </p>

          {savedId || portalId ? (
            <div className="mt-2 space-y-1 break-all text-xs text-realtor-muted">
              {savedId ? (
                <p>
                  Alias:{" "}
                  <a
                    href={`https://youriguide.com/${savedId}/`}
                    target="_blank"
                    rel="noopener"
                    className="text-realtor-primary underline"
                  >
                    youriguide.com/{savedId}
                  </a>
                </p>
              ) : null}
              {portalId ? (
                <p>
                  Portal ID:{" "}
                  <code className="rounded bg-white/65 px-1 py-0.5 text-[11px] text-realtor-text/90">
                    {portalId}
                  </code>
                  <span className="ml-2 text-emerald-700">· Portal API ready</span>
                </p>
              ) : savedId ? (
                <p className="text-amber-700">
                  Linked by tour URL. Choose the existing iGUIDE or paste its Portal ID for all
                  available formats.
                </p>
              ) : null}
              {job ? (
                <p>
                  Job: <span className="text-realtor-text/90">{job.status}</span>
                  {job.work_order_id ? (
                    <>
                      {" · "}Work order:{" "}
                      <code className="rounded bg-white/65 px-1 py-0.5 text-[11px] text-realtor-text/90">
                        {job.work_order_id}
                      </code>
                    </>
                  ) : null}
                </p>
              ) : null}
              <button
                type="button"
                onClick={onClear}
                disabled={saving}
                className="mt-1 text-[11px] text-realtor-muted/80 underline hover:text-red-800 disabled:opacity-50"
              >
                Clear iGuide link
              </button>
            </div>
          ) : null}
        </details>
        <details className="rounded-xl border border-realtor-primary/15 bg-white/65 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-realtor-text">
            Photo ZIP download links
          </summary>
          <form
            className="mt-3 space-y-3"
            action={(formData) => {
              setPhotoError(null);
              setPhotoMessage(null);
              startPhotoSaving(async () => {
                const res = await saveIGuidePhotoDownloads(bookingId, formData);
                if (!res.ok) {
                  setPhotoError(res.error ?? "Could not save photo downloads.");
                  return;
                }
                setPhotoMessage("Photo download links saved.");
              });
            }}
          >
            <p className="text-xs leading-relaxed text-realtor-muted">
              Older iGUIDEs may only give us the tour and PDFs when you paste a public link. If the
              realtor portal is missing photo downloads, copy the Low-Res Image Gallery and Hi-Res
              Image Gallery links from the iGUIDE report and save them here.
            </p>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="space-y-1 text-xs text-realtor-muted">
                <span>MLS / low-res photo ZIP</span>
                <input
                  name="mls_photo_zip_url"
                  type="url"
                  defaultValue={initialPhotoDownloads.mls ?? ""}
                  placeholder="https://youriguide.com/.../doc/gallery-low-res.zip"
                  className="w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text placeholder-realtor-muted/60 focus:outline-none focus:ring-2 focus:ring-realtor-primary/60"
                />
              </label>
              <label className="space-y-1 text-xs text-realtor-muted">
                <span>High-res photo ZIP</span>
                <input
                  name="high_res_photo_zip_url"
                  type="url"
                  defaultValue={initialPhotoDownloads.highRes ?? ""}
                  placeholder="https://youriguide.com/.../doc/gallery.zip"
                  className="w-full rounded-xl border border-realtor-primary/15 bg-realtor-surface px-3 py-2 text-sm text-realtor-text placeholder-realtor-muted/60 focus:outline-none focus:ring-2 focus:ring-realtor-primary/60"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={photoSaving}
              className="min-h-11 rounded-xl bg-realtor-primary px-4 py-2 text-sm font-semibold text-white hover:bg-realtor-primary/90 disabled:opacity-50"
            >
              {photoSaving ? "Saving…" : "Save photo downloads"}
            </button>
            {photoError ? (
              <p className="text-sm text-red-700" role="alert">
                {photoError}
              </p>
            ) : null}
            {photoMessage ? <p className="text-xs text-emerald-700">{photoMessage}</p> : null}
          </form>
        </details>

        {error ? (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {okMessage ? <p className="text-xs text-emerald-700">{okMessage}</p> : null}
      </fieldset>
    </div>
  );
}
