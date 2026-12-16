"use client";

import { publicWizardQuery } from "@/lib/booking/wizard-state";

import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import type { SlotsByDay } from "@/lib/booking/slot-display";
import { BUSINESS_TZ } from "@/lib/booking/timezone";

/** The grid also displays dates outside the studio's online booking window. */
interface Props {
  daysOfSlots: SlotsByDay[];
  selectedSlot: string | null;
  contactEmail?: string | null;
}

const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

function availabilityLabel(slots: SlotsByDay["slots"] | undefined) {
  if (!slots) return "Outside the online booking window";
  if (!slots.length) return "No available times";
  return `${slots.length} available ${slots.length === 1 ? "time" : "times"}`;
}

export default function CalendarPicker({ daysOfSlots, selectedSlot, contactEmail }: Props) {
  const router = useRouter();
  const params = useSearchParams();

  // Preserve the distinction between a loaded day with no times and a date
  // the server did not check. The server returns consecutive Eastern dates.
  const { slotsByKey, firstOpenDay, lastOpenDay, selectedDay } = useMemo(() => {
    const slotsByKey = new Map<string, SlotsByDay["slots"]>();
    let firstOpenDay: string | null = null;
    let lastOpenDay: string | null = null;
    let selectedDay: string | null = null;
    for (const { dateKey, slots } of daysOfSlots) {
      slotsByKey.set(dateKey, slots);
      if (!slots.length) continue;
      firstOpenDay ??= dateKey;
      lastOpenDay = dateKey;
      if (selectedSlot && slots.some((slot) => slot.start === selectedSlot)) {
        selectedDay = dateKey;
      }
    }
    return { slotsByKey, firstOpenDay, lastOpenDay, selectedDay };
  }, [daysOfSlots, selectedSlot]);

  const [cursor, setCursor] = useState(() => {
    const initial = selectedDay ?? firstOpenDay;
    return firstOfMonth(initial ? dateFromKey(initial) : new Date());
  });
  const [openDayKey, setOpenDayKey] = useState<string | null>(selectedDay);

  function changeMonth(offset: number) {
    setOpenDayKey(null);
    setCursor((previous) => addMonths(previous, offset));
  }

  const grid = useMemo(() => buildMonthGrid(cursor), [cursor]);

  const canGoPrev = firstOpenDay && cursor > firstOfMonth(dateFromKey(firstOpenDay));
  const canGoNext = lastOpenDay && cursor < firstOfMonth(dateFromKey(lastOpenDay));

  function pickSlot(iso: string) {
    const next = publicWizardQuery(new URLSearchParams(params.toString()));
    next.set("slot", iso);
    router.push(`/book/confirm?${next.toString()}`);
  }

  const visibleSlots = openDayKey ? slotsByKey.get(openDayKey) : undefined;
  const openDayLabel = openDayKey ? formatDayLabel(openDayKey) : null;
  const lastDate = daysOfSlots.at(-1);

  if (!firstOpenDay || !lastDate) {
    return (
      <div className="rounded-3xl border border-dashed border-realtor-primary/20 bg-realtor-surface-muted/70 p-6 text-sm text-realtor-muted">
        No online openings in this booking window. Try a different service combination or{" "}
        {contactEmail ? <a className="font-semibold underline" href={`mailto:${contactEmail}`}>contact the studio</a> : "contact the studio"} for a custom time.
      </div>
    );
  }

  return (
    <div className="realtor-elevated-panel space-y-4 rounded-3xl p-4 md:p-5">
      <p className="text-xs text-realtor-muted">
        Online booking is open through {formatDayLabel(lastDate.dateKey)}.
        All times in {BUSINESS_TZ} (Eastern Time).
      </p>
      {/* Month header */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => changeMonth(-1)}
          disabled={!canGoPrev}
          className="rounded-full border border-realtor-primary/15 px-3 py-1.5 text-sm text-realtor-muted transition hover:border-realtor-primary/35 hover:bg-realtor-surface disabled:cursor-not-allowed disabled:opacity-30"
          aria-label="Previous month"
        >
          ←
        </button>
        <p className="text-sm font-semibold uppercase tracking-wider text-realtor-text">
          {cursor.toLocaleDateString("en-US", {
            month: "long",
            year: "numeric",
          })}
        </p>
        <button
          type="button"
          onClick={() => changeMonth(1)}
          disabled={!canGoNext}
          className="rounded-full border border-realtor-primary/15 px-3 py-1.5 text-sm text-realtor-muted transition hover:border-realtor-primary/35 hover:bg-realtor-surface disabled:cursor-not-allowed disabled:opacity-30"
          aria-label="Next month"
        >
          →
        </button>
      </div>

      {/* Day-of-week header */}
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wider text-realtor-muted">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      {/* Month grid */}
      <div className="grid grid-cols-7 gap-1">
        {grid.map((cell) => {
          const dayKey = ymd(cell.date);
          const slots = slotsByKey.get(dayKey);
          const hasSlots = Boolean(slots?.length);
          const isSelected = hasSlots && openDayKey === dayKey;
          const inMonth = cell.inMonth;

          return (
            <button
              key={cell.key}
              type="button"
              disabled={!hasSlots}
              aria-label={`${dayLabel.format(cell.date)} — ${availabilityLabel(slots)}`}
              aria-pressed={isSelected}
              onClick={() => {
                if (!hasSlots) return;
                if (!inMonth) setCursor(firstOfMonth(cell.date));
                setOpenDayKey(dayKey);
              }}
              className={
                "relative aspect-square rounded-2xl border text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-realtor-primary/35 " +
                (!inMonth
                  ? "border-transparent text-realtor-muted/40"
                  : isSelected
                    ? "border-realtor-primary bg-realtor-primary text-white shadow-sm shadow-realtor-primary/20"
                    : hasSlots
                      ? "border-realtor-primary/15 bg-realtor-surface text-realtor-text hover:border-realtor-primary/45 hover:bg-realtor-primary/10"
                      : "border-realtor-primary/10 bg-realtor-soft/45 text-realtor-muted/60")
              }
            >
              {cell.date.getDate()}
              {hasSlots ? (
                <span
                  aria-hidden="true"
                  className={
                    "absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full " +
                    (isSelected ? "bg-white" : "bg-realtor-primary/70")
                  }
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Slots for picked day */}
      {visibleSlots?.length ? (
        <div className="realtor-warm-panel rounded-3xl p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-realtor-primary">
            {openDayLabel}
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {visibleSlots.map((s) => (
              <li key={s.start}>
                <button
                  type="button"
                  onClick={() => pickSlot(s.start)}
                  aria-label={`${openDayLabel} at ${s.timeLabel} (${BUSINESS_TZ})`}
                  aria-pressed={selectedSlot === s.start}
                  className={
                    "w-full rounded-full border px-3 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-realtor-primary/35 " +
                    (selectedSlot === s.start
                      ? "border-realtor-primary bg-realtor-primary text-white"
                      : "border-realtor-primary/20 bg-realtor-surface/75 text-realtor-text/90 hover:border-realtor-primary/55 hover:bg-realtor-primary/10")
                  }
                >
                  {s.timeLabel}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-realtor-muted">
          Click a day to see open times.
        </p>
      )}
    </div>
  );
}

// ---- date helpers ----

function firstOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dateFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1, 12);
}

interface Cell {
  key: string;
  date: Date;
  inMonth: boolean;
}

function buildMonthGrid(cursor: Date): Cell[] {
  const monthStart = firstOfMonth(cursor);
  const startWeekday = monthStart.getDay(); // 0 = Sun
  const daysInMonth = new Date(
    monthStart.getFullYear(),
    monthStart.getMonth() + 1,
    0,
  ).getDate();

  const cells: Cell[] = [];
  // Prior-month spillover to line up first row under correct weekday.
  for (let i = 0; i < startWeekday; i++) {
    const d = new Date(monthStart);
    d.setDate(d.getDate() - (startWeekday - i));
    cells.push({ key: `pre-${i}`, date: d, inMonth: false });
  }
  for (let i = 1; i <= daysInMonth; i++) {
    const d = new Date(monthStart.getFullYear(), monthStart.getMonth(), i);
    cells.push({ key: `m-${i}`, date: d, inMonth: true });
  }
  // Pad to full weeks (5 or 6 rows depending).
  while (cells.length % 7 !== 0) {
    const last = cells[cells.length - 1].date;
    const d = new Date(last);
    d.setDate(d.getDate() + 1);
    cells.push({ key: `post-${cells.length}`, date: d, inMonth: false });
  }
  return cells;
}

function formatDayLabel(dayKey: string): string {
  return dayLabel.format(dateFromKey(dayKey));
}
