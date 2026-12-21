"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { BillingMode, Catalog } from "@/lib/integrations/quickbooks/canada";
import { saveQuickBooksMapping } from "./actions";

interface Props {
  catalog: Catalog | null;
  version: string;
  environment: "sandbox" | "production";
  current: { item: string; taxable: string; untaxed: string; mode: BillingMode };
}

export default function ItemPicker({ catalog, current, version, environment }: Props) {
  const [fields, setFields] = useState(current);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const router = useRouter();
  const taxable = catalog?.codes.filter((c) => c.percent > 0) ?? [];
  const untaxed = catalog?.codes.filter((c) => c.percent === 0) ?? [];
  const rate = taxable.find((c) => c.id === fields.taxable)?.percent;
  const live = environment === "production";
  const valid =
    (fields.mode !== "automatic" || rate === 13) &&
    catalog?.items.some((i) => i.Id === fields.item) &&
    rate &&
    (!fields.untaxed || untaxed.some((c) => c.id === fields.untaxed));
  function change(patch: Partial<Props["current"]>) {
    setFields((old) => ({ ...old, ...patch }));
    setConfirmed(false);
    setError("");
  }
  function save(mode: BillingMode) {
    if (mode !== "paused" && (!confirmed || !valid)) return;
    setError("");
    start(async () => {
      try {
        const result = await saveQuickBooksMapping({
          ...fields,
          mode,
          company: catalog?.company ?? "",
          version,
          percent: rate ?? 0,
        });
        if (!result.ok) setError(result.error ?? "Could not save the invoice settings.");
        else {
          setConfirmed(false);
          router.refresh();
        }
      } catch {
        setError("The save could not be confirmed. Reload this page before you try again.");
      }
    });
  }

  return (
    <div className="space-y-4">
      {catalog && (
        <fieldset className="min-w-0 space-y-4" disabled={pending}>
          <legend className="text-sm font-semibold text-realtor-text">Invoice settings</legend>
          <label className="block text-sm font-medium">
            QuickBooks service for all line items
            <select
              className="admin-input mt-1 min-h-11 w-full min-w-0 max-w-full"
              value={fields.item}
              onChange={(e) => change({ item: e.target.value })}
            >
              <option value="">Choose an active service</option>
              {catalog.items.map((i) => (
                <option key={i.Id} value={i.Id}>
                  {i.Name}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm text-realtor-muted">
            Booking keeps each service name and price from the shoot. Enter prices before tax.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="min-w-0 text-sm font-medium">
              Sales tax on taxable items
              <select
                className="admin-input mt-1 min-h-11 w-full min-w-0 max-w-full"
                value={fields.taxable}
                onChange={(e) => change({ taxable: e.target.value })}
              >
                <option value="">Choose a sales tax code</option>
                {taxable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.percent}%)
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-sm font-medium">
              Items marked non-taxable
              <select
                className="admin-input mt-1 min-h-11 w-full min-w-0 max-w-full"
                value={fields.untaxed}
                onChange={(e) => change({ untaxed: e.target.value })}
              >
                <option value="">Hold for review</option>
                {untaxed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (0%)
                  </option>
                ))}
              </select>
            </label>
          </div>
          {(!catalog.items.length || !taxable.length) && (
            <p role="alert" className="text-sm text-amber-900">
              Check that your QuickBooks company has an active service and a sales tax code with a single rate.
              Then reload this page.
            </p>
          )}
          <label className="block text-sm font-medium">
            Invoice creation
            <select
              value={fields.mode}
              className="admin-input mt-1 min-h-11 w-full min-w-0 max-w-full"
              onChange={(e) => change({ mode: e.target.value as BillingMode })}
            >
              <option value="paused">Paused</option>
              <option value="manual">Only when I approve each invoice</option>
              <option value="automatic">Automatically for new bookings</option>
            </select>
          </label>
          <p className="text-sm text-realtor-muted">
            {fields.mode === "automatic"
              ? "Only new Ontario bookings with a 13% tax setting qualify. Timing follows Business settings. Review older bookings and other provinces manually."
              : "Start with manual approval. You can review the client, services, tax and total on each booking."}{" "}
            QuickBooks records invoices. Booking checks balances and never charges a card.
          </p>
          {fields.mode === "automatic" && rate !== 13 && (
            <p role="alert" className="text-sm text-amber-900">
              Use manual approval for this sales tax rate.
            </p>
          )}
          {fields.mode !== "paused" && (
            <label className="flex min-h-11 items-start gap-3 rounded-xl bg-realtor-soft p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-5 shrink-0"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>
                I confirm the service and tax settings for <strong>{catalog.company}</strong>.{" "}
                {live ? "This allows real invoices" : "This uses the QuickBooks sandbox"}
                {fields.mode === "automatic" ? " automatically for new bookings." : " with my approval."}
              </span>
            </label>
          )}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-3">
        {catalog && fields.mode !== "paused" && (
          <button
            type="button"
            className="min-h-11 rounded-full bg-realtor-primary px-4 text-sm font-semibold text-white disabled:opacity-50"
            disabled={pending || !confirmed || !valid}
            onClick={() => save(fields.mode)}
          >
            {pending
              ? "Saving…"
              : fields.mode === "manual"
                ? "Save manual approval"
                : "Enable automatic invoicing"}
          </button>
        )}
        {current.mode !== "paused" && (
          <button
            type="button"
            className="min-h-11 rounded-full border border-realtor-primary/30 px-4 text-sm font-semibold"
            disabled={pending}
            onClick={() => save("paused")}
          >
            Pause new invoices
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}
