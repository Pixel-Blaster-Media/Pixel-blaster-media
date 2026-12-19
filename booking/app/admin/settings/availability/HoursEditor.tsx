"use client";

import { useState, useTransition } from "react";
import { saveBusinessHour } from "./actions";

export default function HoursEditor({
  dayOfWeek,
  dayName,
  startTime,
  endTime,
  enabled,
}: {
  dayOfWeek: number;
  dayName: string;
  startTime: string;
  endTime: string;
  enabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [original, setOriginal] = useState({ enabled, start: startTime, end: endTime });
  const [open, setOpen] = useState(enabled);
  const [start, setStart] = useState(startTime);
  const [end, setEnd] = useState(endTime);
  const changed = open !== original.enabled || start !== original.start || end !== original.end;
  return (
    <form
      aria-label={dayName + " hours"}
      className="setting-day"
      onChange={() => {
        setSaved(false);
        setError("");
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || !changed) return;
        const data = new FormData(event.currentTarget);
        setError("");
        startTransition(async () => {
          try {
            const result = await saveBusinessHour(data);
            if (!result.ok) {
              setError(result.error || "Could not save this day.");
              return;
            }
            setOriginal({ enabled: open, start, end });
            setSaved(true);
          } catch {
            setError("Could not save this day. Please try again.");
          }
        });
      }}
    >
      <input type="hidden" name="day_of_week" value={dayOfWeek} />
      <label className="setting-day-toggle">
        <input
          type="checkbox"
          className="sr-only"
          name="enabled"
          aria-label={"Open on " + dayName}
          checked={open}
          disabled={pending}
          onChange={(e) => {
            setOpen(e.target.checked);
            if (!e.target.checked && (!start || !end || start >= end)) {
              setStart(original.start);
              setEnd(original.end);
            }
          }}
        />
        <span aria-hidden className="setting-switch-track" />
        <strong>{dayName}</strong>
      </label>
      {open ? (
        <div className="setting-times">
          <input
            aria-label={dayName + " start"}
            type="time"
            name="start_time"
            value={start}
            disabled={pending}
            onChange={(e) => setStart(e.target.value)}
            required
          />
          <span>to</span>
          <input
            aria-label={dayName + " end"}
            type="time"
            name="end_time"
            value={end}
            disabled={pending}
            onChange={(e) => setEnd(e.target.value)}
            required
          />
        </div>
      ) : (
        <>
          <input type="hidden" name="start_time" value={start} />
          <input type="hidden" name="end_time" value={end} />
          <span className="setting-closed">Closed</span>
        </>
      )}
      <div className="setting-day-save">
        {changed && (
          <button className="studio-primary" type="submit" disabled={pending} aria-label={"Save " + dayName}>
            {pending ? "Saving…" : "Save"}
          </button>
        )}
        {saved && <span role="status">Saved</span>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
    </form>
  );
}
