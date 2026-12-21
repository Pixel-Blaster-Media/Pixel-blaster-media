"use client";

import { useState, useTransition } from "react";

import type { InvoicePreview } from "@/lib/integrations/quickbooks/invoice";
import { adoptInvoice, createInvoice, refreshInvoice, reviewInvoice } from "./actions";
import { useRouter } from "next/navigation";

interface InvoiceState {
  id: string | null;
  number: string | null;
  url: string | null;
  status: string | null;
  totalCents: number | null;
  balanceCents: number | null;
  checkFailed: boolean;
  syncedAt: string | null;
}

const money = (cents: number) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);
const action =
  "min-h-11 rounded-full bg-realtor-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

export default function InvoiceSection({ bookingId, initial }: { bookingId: string; initial: InvoiceState }) {
  const [state, setState] = useState<InvoiceState>(initial);
  const [preview, setPreview] = useState<InvoicePreview | null>(null);
  const [pending, startPending] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adoptionId, setAdoptionId] = useState("");
  const [adoptionNote, setAdoptionNote] = useState("");
  const router = useRouter();
  const needsReconciliation = ["creating", "reconciliation_required"].includes(initial.status ?? "");

  function onCreate() {
    setError(null);
    startPending(async () => {
      try {
        if (!preview) {
          const review = await reviewInvoice(bookingId);
          if (review.ok) setPreview(review.preview);
          else setError(review.error);
          return;
        }
        const res = await createInvoice(bookingId, preview.reviewKey);
        setPreview(null);
        if (!res.ok || !("invoiceId" in res) || !res.invoiceId) {
          setError(res.error ?? "Check QuickBooks before trying again.");
        } else {
          setState({
            id: res.invoiceId,
            url: res.invoiceUrl ?? null,
            status: res.status ?? "open",
            number: res.invoiceNumber ?? null,
            totalCents: res.totalCents ?? null,
            balanceCents: res.balanceCents ?? null,
            syncedAt: new Date().toISOString(),
            checkFailed: false,
          });
        }
        router.refresh();
      } catch {
        setPreview(null);
        setError("Reload this booking and check QuickBooks before you try again.");
        router.refresh();
      }
    });
  }

  function onRefresh() {
    setError(null);
    startPending(async () => {
      try {
        const res = await refreshInvoice(bookingId);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setState((s) => ({
          ...s,
          number: res.receipt.invoiceNumber,
          totalCents: res.receipt.totalCents,
          balanceCents: res.receipt.balanceCents,
          status: res.receipt.status,
          syncedAt: new Date().toISOString(),
          checkFailed: false,
        }));
      } catch {
        setError("Could not refresh this invoice. The last verified balance is shown.");
      }
    });
  }

  const hasInvoice = !!state.id || !!initial.id;

  return (
    <div className="space-y-4 rounded-2xl border border-realtor-primary/20 bg-realtor-primary/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-realtor-primary">Invoice</h2>
          <p className="mt-1 text-xs text-realtor-muted">
            {hasInvoice
              ? "Match direct e-transfers in QuickBooks, then refresh here."
              : preview
                ? "Check the details below before you approve."
                : "Review the saved booking, client and tax before creating the invoice."}
          </p>
        </div>
        {hasInvoice ? (
          <StatusPill status={state.status ?? "open"} />
        ) : (
          !preview && (
            <span className="rounded-full border border-realtor-primary/20 px-2 py-0.5 text-[10px] uppercase tracking-wider text-realtor-muted">
              {needsReconciliation
                ? "Reconciliation required"
                : initial.status === "billing_pending"
                  ? "Billing pending — needs attention"
                  : "Not invoiced"}
            </span>
          )
        )}
      </div>

      {hasInvoice ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm md:grid-cols-[140px_minmax(0,1fr)] max-md:[&>dd]:text-right [&>dd]:break-words">
          {state.balanceCents !== null && state.status !== "void" && (
            <>
              <dt className="font-semibold">Balance due</dt>
              <dd className="font-semibold tabular-nums">{money(state.balanceCents)} CAD</dd>
            </>
          )}
          {state.number || initial.number ? (
            <>
              <dt className="text-realtor-muted">Invoice #</dt>
              <dd className="text-realtor-text">{state.number ?? initial.number}</dd>
            </>
          ) : null}
          {(state.totalCents ?? initial.totalCents) != null ? (
            <>
              <dt className="text-realtor-muted">Total</dt>
              <dd className="text-realtor-text">{money((state.totalCents ?? initial.totalCents) as number)}</dd>
            </>
          ) : null}
          {(state.syncedAt ?? initial.syncedAt) ? (
            <>
              <dt className="text-realtor-muted">Last synced</dt>
              <dd className="text-realtor-text">
                {new Date((state.syncedAt ?? initial.syncedAt) as string).toLocaleString("en-CA", {
                  timeZone: "America/Toronto",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZoneName: "short",
                })}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {state.checkFailed && (
        <p role="status" className="text-sm text-amber-900">
          The last check failed. Refresh or open QuickBooks to confirm the balance.
        </p>
      )}
      {preview && !hasInvoice && (
        <div className="space-y-3 rounded-xl border border-realtor-primary/15 bg-white p-3 text-sm text-realtor-text md:p-4">
          <p className="break-words font-semibold">
            {preview.environment === "sandbox" ? "Test invoice" : "Live invoice"} · {preview.company}
          </p>
          <div className="space-y-1 break-words">
            <p className="text-xs font-semibold text-realtor-muted">
              {preview.newCustomer ? "New QuickBooks customer" : "Existing QuickBooks customer"}
            </p>
            <p>
              {preview.customer}
              <br />
              {preview.billTo}
            </p>
            <p>{preview.address}</p>
          </div>
          {preview.legacy && (
            <p className="text-amber-900">
              Older booking. Check the original quote and today’s tax settings before confirming.
            </p>
          )}
          <ul className="space-y-2 border-y border-realtor-primary/15 py-3">
            {preview.lines.map((line, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0 break-words">
                  {line.description}
                  {!line.taxable && " (non-taxable)"}
                </span>
                <span className="tabular-nums">{money(line.amountCents)}</span>
              </li>
            ))}
          </ul>
          <p className="flex flex-wrap justify-between gap-x-2">
            Subtotal <span>{money(preview.subtotal)}</span>
          </p>
          <p className="flex flex-wrap justify-between gap-x-2">
            Sales tax ({preview.rate}%) <span>{money(preview.tax)}</span>
          </p>
          <p className="flex flex-wrap justify-between gap-x-2 font-semibold">
            Estimated total <span>{money(preview.total)} CAD</span>
          </p>
          <p>Check for an existing invoice first. Creating one here won’t email or charge the client.</p>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}{" "}
          <a className="underline" href="/admin/settings/integrations#quickbooks">
            QuickBooks settings
          </a>
        </p>
      ) : null}

      {!hasInvoice && needsReconciliation ? (
        <div className="space-y-2 text-sm">
          <p role="alert">
            An invoice attempt is unresolved. Do not create another invoice. Verify the existing invoice in
            QuickBooks, then adopt it below. Legacy attempts without matching request evidence remain blocked.
            Media access is unchanged.
          </p>
          <label className="block">
            QuickBooks invoice ID
            <input
              className="block w-full rounded border p-2"
              value={adoptionId}
              onChange={(e) => setAdoptionId(e.target.value)}
            />
          </label>
          <label className="block">
            Investigation note
            <textarea
              className="block w-full rounded border p-2"
              maxLength={500}
              value={adoptionNote}
              onChange={(e) => setAdoptionNote(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={pending || !/^[0-9]{1,64}$/.test(adoptionId) || adoptionNote.trim().length < 10}
            className="rounded border px-3 py-2 disabled:opacity-50"
            onClick={() =>
              startPending(async () => {
                setError(null);
                const result = await adoptInvoice(bookingId, adoptionId, adoptionNote);
                if (!result.ok) setError(result.error ?? "Adoption not confirmed.");
                router.refresh();
              })
            }
          >
            Verify and adopt existing invoice
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2 pt-1">
        {!hasInvoice ? (
          !needsReconciliation && (
            <>
              <button type="button" onClick={onCreate} disabled={pending} className={action}>
                {pending
                  ? "Checking…"
                  : !preview
                    ? "Review invoice"
                    : preview.environment === "sandbox"
                      ? "Create test invoice"
                      : "Create invoice in QuickBooks"}
              </button>
              {preview && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setPreview(null)}
                  className="min-h-11 rounded-full border px-4 text-sm"
                >
                  Cancel
                </button>
              )}
            </>
          )
        ) : (
          <>
            <button
              type="button"
              onClick={onRefresh}
              disabled={pending}
              className="inline-flex min-h-11 items-center rounded-full border border-realtor-primary/20 px-3 py-2 text-sm text-realtor-text hover:border-realtor-primary/40 hover:text-realtor-primary disabled:opacity-60"
            >
              {pending ? "Refreshing…" : "Refresh status"}
            </button>
            {(state.url ?? initial.url) ? (
              <a
                href={(state.url ?? initial.url) as string}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-full border border-realtor-primary/40 px-3 py-2 text-sm font-semibold text-realtor-primary hover:border-realtor-primary/40 hover:bg-realtor-primary/10"
              >
                Open in QuickBooks
              </a>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const className =
    normalized === "paid"
      ? "border-emerald-300 bg-emerald-50 text-emerald-700"
      : normalized === "void"
        ? "border-red-300 bg-red-50 text-red-700"
        : "border-amber-300 bg-amber-50 text-amber-800";
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${className}`}>
      {normalized === "paid"
        ? "Paid"
        : normalized === "void"
          ? "Void"
          : normalized === "partial"
            ? "Partially paid"
            : "Open"}
    </span>
  );
}
