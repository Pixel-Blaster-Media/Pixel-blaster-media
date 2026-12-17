"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { CheckCircle2, RefreshCw, Search } from "lucide-react";
import { syncIGuide } from "../bookings/[id]/actions";

interface Shoot {
  id: string;
  address: string;
  date: string;
  realtor: string;
  linked: boolean;
}

function ShootRow({ shoot }: { shoot: Shoot }) {
  const [busy, startSync] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const href = "/admin/bookings/" + shoot.id + "?tab=tours";

  function sync() {
    setResult(null);
    startSync(async () => {
      try {
        const saved = await syncIGuide(shoot.id);
        setResult(
          saved.ok
            ? {
                ok: true,
                message: saved.guidance ?? "Media refreshed. Open the shoot to review it.",
              }
            : { ok: false, message: saved.error ?? "Open the shoot to check the iGUIDE link." },
        );
      } catch {
        setResult({
          ok: false,
          message: "Couldn’t confirm the sync. Refresh the shoot before trying again.",
        });
      }
    });
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 basis-56">
        <Link className="break-words font-semibold hover:underline" href={href} prefetch={false}>
          {shoot.address}
        </Link>
        <p className="mt-1 break-words text-sm text-realtor-muted">
          {[shoot.date, shoot.realtor].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {shoot.linked && (
          <button
            type="button"
            disabled={busy}
            onClick={sync}
            className="studio-secondary inline-flex min-h-11 items-center gap-2"
          >
            <RefreshCw aria-hidden size={16} className={busy ? "motion-safe:animate-spin" : ""} />
            {busy ? "Syncing…" : "Sync"}
            <span className="sr-only"> {shoot.address}</span>
          </button>
        )}
        <Link
          className="studio-primary inline-flex min-h-11 items-center"
          href={href}
          prefetch={false}
        >
          {shoot.linked ? "Open shoot" : "Link a tour"}
          <span className="sr-only"> for {shoot.address}</span>
        </Link>
      </div>
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={
            "flex w-full items-center gap-2 text-sm " +
            (result.ok ? "text-emerald-800" : "text-red-700")
          }
        >
          {result.ok && <CheckCircle2 aria-hidden size={16} />} {result.message}
        </p>
      )}
    </li>
  );
}

export default function TourDirectory({ shoots }: { shoots: Shoot[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "linked" | "unlinked">("all");
  const [limit, setLimit] = useState(10);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const results = shoots.filter((shoot) => {
    const text = [shoot.address, shoot.date, shoot.realtor].join(" ").toLowerCase();
    return (
      (filter === "all" || shoot.linked === (filter === "linked")) &&
      terms.every((term) => text.includes(term))
    );
  });
  const filters = [
    ["all", "All shoots"],
    ["linked", "Linked"],
    ["unlinked", "Not linked"],
  ] as const;

  return (
    <section aria-label="Find an iGUIDE booking" className="studio-panel min-w-0 p-4 md:p-6">
      <label className="flex min-h-12 items-center gap-2 rounded-xl border border-realtor-primary/25 px-3 focus-within:ring-2 focus-within:ring-realtor-primary">
        <Search size={18} aria-hidden />
        <span className="sr-only">Search shoots by address, date or realtor</span>
        <input
          type="search"
          placeholder="Search address, date or realtor"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(10);
          }}
          className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none"
        />
      </label>
      <div className="mt-4 flex flex-wrap gap-2">
        {filters.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            className={
              "min-h-11 rounded-full border px-3 text-sm font-semibold " +
              (filter === id
                ? "border-realtor-primary bg-realtor-primary text-white"
                : "border-realtor-primary/20")
            }
            onClick={() => {
              setFilter(id);
              setLimit(10);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <ul className="mt-3 divide-y divide-realtor-primary/15">
        {results.slice(0, limit).map((shoot) => (
          <ShootRow key={shoot.id} shoot={shoot} />
        ))}
      </ul>
      {!results.length && (
        <p role="status" className="py-5 text-sm text-realtor-muted">
          No shoots match this search and filter.
        </p>
      )}
      {results.length > limit && (
        <button type="button" className="studio-secondary" onClick={() => setLimit(limit + 10)}>
          Show more shoots
        </button>
      )}
      {shoots.length >= 200 && (
        <p className="mt-3 text-sm">
          Showing recent shoots.{" "}
          <Link className="underline" href="/admin/bookings?filter=all">
            Search all bookings
          </Link>
        </p>
      )}
    </section>
  );
}
