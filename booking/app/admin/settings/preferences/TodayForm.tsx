"use client";

import { useState, useTransition, type ReactNode } from "react";
import { saveTodayCommandPreferences } from "../../today/actions";

export default function TodayForm({ children }: { children: ReactNode }) {
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<"saved" | "error" | null>(null);
  return (
    <form
      className="border-t border-realtor-primary/10"
      onChange={() => setStatus(null)}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const form = new FormData(event.currentTarget);
        setStatus(null);
        startTransition(async () => {
          try {
            const result = await saveTodayCommandPreferences(form);
            setStatus(result.ok ? "saved" : "error");
          } catch {
            setStatus("error");
          }
        });
      }}
    >
      <fieldset disabled={pending}>{children}</fieldset>
      <div className="setting-save flex flex-wrap items-center justify-end gap-3 border-t border-realtor-primary/10 px-4 py-3">
        {status === "saved" && (
          <span role="status" className="text-sm">
            Preferences saved
          </span>
        )}
        {status === "error" && (
          <span role="alert" className="text-sm text-red-800">
            Couldn’t save. Try again.
          </span>
        )}
        <button type="submit" className="studio-primary" disabled={pending}>
          {pending ? "Saving…" : "Save preferences"}
        </button>
      </div>
    </form>
  );
}
