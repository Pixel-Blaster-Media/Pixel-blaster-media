"use client";

import { useRef, useState, useTransition } from "react";
import { Eye, SlidersHorizontal, X } from "lucide-react";
import { saveRealtorAccess } from "./realtor-access";

export default function RealtorAccess({
  bookingId,
  version,
  access,
  requests,
}: {
  bookingId: string;
  version: number;
  access: "view" | "download";
  requests: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, run] = useTransition();
  const [mode, select] = useState(access);
  const [allow, toggle] = useState(requests);
  const [error, setError] = useState("");
  const dirty = mode !== access || allow !== requests;
  const save = () =>
    run(async () => {
      try {
        const result = await saveRealtorAccess(bookingId, version, mode, allow);
        if (result.ok) dialog.current?.close();
        else setError(result.error || "Refresh the booking and try again.");
      } catch {
        setError("Couldn’t confirm the change. Refresh the booking to check access.");
      }
    });
  return (
    <>
      <button
        type="button"
        className="studio-secondary gap-2 text-sm"
        onClick={() => {
          select(access);
          toggle(requests);
          setError("");
          dialog.current?.showModal();
        }}
      >
        <SlidersHorizontal size={16} aria-hidden />
        Realtor access
      </button>
      <dialog
        ref={dialog}
        aria-label="Realtor access"
        className="realtor-theme m-auto w-[min(94vw,480px)] rounded-2xl bg-white p-5 text-realtor-text backdrop:bg-slate-950/55"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Realtor access</h2>
          <button
            type="button"
            className="p-3"
            disabled={busy}
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <fieldset className="mt-4 space-y-3" disabled={busy}>
          <legend className="sr-only">Access to this booking</legend>
          {(["view", "download"] as const).map((key) => (
            <label
              key={key}
              className={
                "flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm " +
                (mode === key ? "border-realtor-primary bg-realtor-primary/5" : "border-slate-200")
              }
            >
              <input
                name="realtor-access"
                className="mt-1"
                type="radio"
                checked={mode === key}
                onChange={() => select(key)}
              />
              <span>
                <strong>{key === "view" ? "View only" : "View & download"}</strong>
                <span className="mt-1 block text-realtor-muted">
                  {key === "view"
                    ? "Show marked photo previews and available floor images. Pause file delivery."
                    : "Let your realtor save approved photos and open delivery links."}
                </span>
              </span>
            </label>
          ))}
          <label className="flex items-start gap-3 p-2 text-sm">
            <input
              className="mt-1"
              type="checkbox"
              checked={allow}
              onChange={(e) => toggle(e.target.checked)}
            />
            <span>
              <strong>Allow staging requests</strong>
              <span className="mt-1 block text-realtor-muted">
                On approved uploads, the realtor can select photos for you to review. No automatic edits or
                charges.
              </span>
            </span>
          </label>
        </fieldset>
        <p className="my-4 text-xs leading-5 text-realtor-muted">
          Changes apply to this booking. Public tours, published websites and files or links already shared
          stay accessible.
        </p>
        {error && (
          <p className="mb-3 text-sm text-red-800" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!dirty && (
            <a
              className="studio-secondary gap-2 text-sm"
              href={"/admin/bookings/" + bookingId + "/preview"}
              target="_blank"
              rel="noopener"
            >
              <Eye size={16} />
              Realtor view
            </a>
          )}
          <button
            type="button"
            className="studio-primary ml-auto text-sm"
            disabled={busy || !dirty}
            onClick={save}
          >
            {busy ? "Saving…" : "Save access"}
          </button>
        </div>
      </dialog>
    </>
  );
}
