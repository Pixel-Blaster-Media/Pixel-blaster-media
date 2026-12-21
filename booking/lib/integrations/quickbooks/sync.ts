import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getQBClient, type QBOClient } from "./client";
import { getQuickBooksConnectConfiguration } from "./connect-config";
import { validateInvoiceReceipt, type InvoiceReceipt } from "./receipt";

type Check = {
  org: string;
  booking: string;
  realm: string;
  invoice: string;
  customer: string;
  version: string;
};
type Scope = { organizationId: string; bookingId: string };
type Rpc = (name: string, params: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

export function verifyBalance(raw: unknown, id: string, customer: string) {
  const receipt = validateInvoiceReceipt(raw);
  const invoice = raw as {
    CustomerRef?: { value?: string };
    CurrencyRef?: { value?: string };
    SyncToken?: string;
  };
  if (
    receipt.invoiceId !== id ||
    invoice.CustomerRef?.value !== customer ||
    !/^[0-9]{1,64}$/.test(customer) ||
    invoice.CurrencyRef?.value !== "CAD" ||
    !/^[0-9]{1,15}$/.test(invoice.SyncToken ?? "")
  ) {
    throw new Error("Invoice identity, currency or version changed.");
  }
  return { receipt, version: Number(invoice.SyncToken) };
}

export async function checkBalances(scope?: Scope) {
  const config = getQuickBooksConnectConfiguration(process.env, scope?.organizationId);
  if (!config.ok) return { checked: 0, failed: 0, receipt: null };
  const db = getServiceSupabase();
  const rpc = db.rpc.bind(db) as unknown as Rpc;
  const { data, error } = await rpc("claim_quickbooks_checks", {
    p_environment: config.environment,
    p_org: scope?.organizationId ?? config.organizationId,
    p_booking: scope?.bookingId ?? null,
  });
  if (error || !Array.isArray(data)) throw new Error("Could not claim invoice checks.");
  const clients = new Map<string, Promise<QBOClient>>();
  const check = async (row: Check): Promise<InvoiceReceipt | null> => {
    const base = {
      p_org: row.org,
      p_booking: row.booking,
      p_version: row.version,
      p_environment: config.environment,
      p_realm: row.realm,
      p_invoice: row.invoice,
    };
    if (scope && (row.org !== scope.organizationId || row.booking !== scope.bookingId)) return null;
    try {
      if (!/^[0-9]{1,64}$/.test(row.invoice)) throw new Error();
      if (!clients.has(row.org)) clients.set(row.org, getQBClient({ organizationId: row.org }));
      const qb = await clients.get(row.org)!;
      if (qb.companyRef !== row.realm || qb.environment !== config.environment) throw new Error();
      const { Invoice } = await qb.request<{ Invoice: unknown }>("/invoice/" + row.invoice);
      const { receipt, version } = verifyBalance(Invoice, row.invoice, row.customer);
      const saved = await rpc("save_quickbooks_check", {
        ...base,
        p_number: receipt.invoiceNumber,
        p_total: receipt.totalCents,
        p_balance: receipt.balanceCents,
        p_provider_version: version,
        p_void: receipt.status === "void",
      });
      return saved.data === true && !saved.error ? receipt : null;
    } catch {
      // Record the missed check without zeroing or changing a prior balance.
      await rpc("save_quickbooks_check", base);
      return null;
    }
  };
  const completed: (InvoiceReceipt | null)[] = [];
  // Max four concurrent reads per batch, with one client/refresh per company.
  for (let i = 0; i < data.length; i += 4) {
    const results = await Promise.allSettled((data.slice(i, i + 4) as Check[]).map(check));
    for (const job of results) completed.push(job.status === "fulfilled" ? job.value : null);
  }
  return {
    checked: completed.length,
    failed: completed.filter((r) => !r).length,
    receipt: completed[0] ?? null,
  };
}

export async function invoiceCheckInfo(organizationId: string, bookingId: string) {
  const { data, error } = await (getServiceSupabase() as SupabaseClient)
    .from("quickbooks_invoice_intents")
    .select("balance_cents, checked_at, check_failed")
    .eq("organization_id", organizationId)
    .eq("booking_id", bookingId)
    .eq("state", "confirmed")
    .maybeSingle<{ balance_cents: number | null; checked_at: string | null; check_failed: boolean }>();
  return error ? null : data;
}
