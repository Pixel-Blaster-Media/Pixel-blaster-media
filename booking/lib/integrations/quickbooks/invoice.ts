import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { labelForAddOn, labelForService } from "@/lib/booking/services";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";
import { getQBClient, QBOError, type QBOClient } from "./client";
import { persistInvoiceReceipt } from "./receipt";
import { verifyAdoption } from "./adoption";
import {
  canCreate,
  canadianCatalog,
  mappingMatches,
  previewTotals,
  type InvoiceLine,
  type InvoiceTrigger,
} from "./canada";

function invoiceRPC(name: string, args: Record<string, unknown>) {
  const db = getServiceSupabase();
  const rpc = db.rpc.bind(db) as unknown as (
    name: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: Json; error: unknown }>;
  return rpc(name, args);
}

type ConnectionRow = Database["public"]["Tables"]["quickbooks_connection"]["Row"];
type ServicePriceRow = Database["public"]["Tables"]["service_prices"]["Row"];
type Realtor = { email: string; full_name: string | null; phone: string | null; brokerage: string | null };
type Property = { street_address: string; city: string | null; postal_code: string | null };
type BookingSource = {
  organization_id: string;
  created_at: string;
  owner_id: string;
  status: string;
  services: string[];
  add_ons: string[];
  unit_number: string | null;
  quickbooks_invoice_id: string | null;
  quickbooks_invoice_number: string | null;
  quickbooks_invoice_url: string | null;
  quickbooks_invoice_status: string | null;
  profiles: (Realtor & { id: string; organization_id: string; archived_at: string | null }) | null;
  properties: (Property & { owner_id: string; organization_id: string; province: string | null }) | null;
};
type SnapshotLine = {
  quantity: number;
  unit_price_cents: number;
  item_name: string;
  catalog_item_id: string;
  invoice_taxable: boolean | null;
};
type Scope = { bookingId: string; organizationId: string };
export type CreateInvoiceInput = Scope &
  (
    | { trigger: "manual"; reviewKey: string }
    | { trigger: "delivery" }
    | {
        trigger: "booking";
        realtor: Realtor;
        property: Property & { unit_number: string | null };
        lineItems: { description: string; amountCents: number; itemId: string }[];
      }
  );
export type InvoicePreview = {
  reviewKey: string;
  company: string;
  environment: "sandbox" | "production";
  customer: string;
  newCustomer: boolean;
  billTo: string;
  address: string;
  lines: InvoiceLine[];
  subtotal: number;
  tax: number;
  total: number;
  rate: number;
  legacy: boolean;
};
export interface CreateInvoiceResult {
  ok: boolean;
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceUrl?: string;
  totalCents?: number;
  balanceCents?: number;
  status?: string;
  error?: string;
  // A preflight stop cannot be an ambiguous provider mutation.
  held?: boolean;
  // Only a confirmed, unsuccessful settlement can advance delivery without
  // a receipt, and only if the exact resulting booking is re-verified.
  reconciliationRecorded?: boolean;
}

interface QBOCustomer {
  Id: string;
  Active?: boolean;
  DisplayName?: string;
  PrimaryEmailAddr?: { Address?: string };
  CurrencyRef?: { value?: string };
}
type QueryResponse = { QueryResponse: { Customer?: QBOCustomer[]; maxResults?: number } };
type Stop = { ok: false; error: string; held: true };
function hold(error: string): Stop {
  return { ok: false, error, held: true };
}

export async function requestInvoiceForBooking(organizationId: string, bookingId: string): Promise<boolean> {
  try {
    const result = await invoiceRPC("request_quickbooks_invoice", {
      p_organization_id: organizationId,
      p_booking_id: bookingId,
    });
    return !result.error && result.data === true;
  } catch {
    return false;
  }
}

async function invoiceSource({ organizationId, bookingId }: Scope) {
  const { data, error } = await getServiceSupabase()
    .from("bookings")
    .select(
      "organization_id, created_at, owner_id, status, services, add_ons, unit_number, quickbooks_invoice_id, quickbooks_invoice_number, quickbooks_invoice_url, quickbooks_invoice_status, profiles(id, organization_id, archived_at, email, full_name, phone, brokerage), properties(organization_id, owner_id, street_address, city, province, postal_code)",
    )
    .eq("organization_id", organizationId)
    .eq("id", bookingId)
    .maybeSingle<BookingSource>();
  return error ? null : data;
}

type Draft = {
  ok: true;
  conn: ConnectionRow;
  qb: QBOClient;
  customerId: string | null;
  hasBookedPrices: boolean;
  preview: InvoicePreview;
  realtor: Realtor;
  property: Property & { province: string | null; unit_number: string | null };
};
async function draft(
  input: Scope & { trigger: InvoiceTrigger },
  booking: BookingSource,
): Promise<Draft | Stop> {
  const { bookingId, organizationId, trigger } = input;
  const db = getServiceSupabase();
  const { data: conn, error: connectionError } = await db
    .from("quickbooks_connection")
    .select(
      "environment,realm_id,company_name,default_item_id,taxable_code,untaxed_code,tax_percent,invoice_mode,auto_enabled_at,settings_version",
    )
    .eq("organization_id", organizationId)
    .maybeSingle<ConnectionRow>();
  if (connectionError || !conn) return hold("Connect QuickBooks in Settings before invoicing.");
  if (
    !canCreate(conn, trigger, booking.created_at) ||
    !conn.default_item_id ||
    !conn.taxable_code ||
    !conn.company_name ||
    !conn.tax_percent ||
    !conn.settings_version
  ) {
    return hold("This booking needs manual review or invoicing is paused. Check QuickBooks in Settings.");
  }
  if (!["confirmed", "shot", "editing", "delivered"].includes(booking.status))
    return hold("Confirm the shoot before invoicing.");
  const profile = booking.profiles,
    location = booking.properties;
  if (
    !profile ||
    !location ||
    profile.archived_at ||
    profile.id !== booking.owner_id ||
    location.owner_id !== booking.owner_id ||
    profile.organization_id !== organizationId ||
    location.organization_id !== organizationId ||
    !location.street_address?.trim() ||
    !profile.email ||
    !isValidEmailForQBQL(profile.email)
  )
    return hold("Verify the property and realtor on this booking.");
  const { email, full_name, phone, brokerage } = profile;
  const realtor = { email, full_name, phone, brokerage };
  const { street_address, city, postal_code } = location;
  const property = {
    street_address,
    city,
    postal_code,
    province: location.province,
    unit_number: booking.unit_number,
  };
  if (trigger === "booking") {
    const original = input as Extract<CreateInvoiceInput, { trigger: "booking" }>;
    if (
      original.realtor.email !== email ||
      original.property.street_address !== street_address ||
      original.property.city !== city ||
      original.property.postal_code !== postal_code ||
      original.property.unit_number !== booking.unit_number
    )
      return hold("Booking details changed. Review this invoice manually.");
  }
  if (
    trigger !== "manual" &&
    (!["ON", "ONTARIO"].includes(location.province?.trim().toUpperCase() ?? "") || conn.tax_percent !== 13)
  ) {
    return hold("Review the place of supply and sales tax on this booking.");
  }
  let billTo = email;
  if (process.env.REALTOR_COMMUNICATION_PREFERENCES === "1") {
    try {
      const { bookingRoutes } = await import("@/lib/realtors/email-routes");
      billTo = (await bookingRoutes(organizationId, bookingId))?.billing ?? email;
    } catch {
      return hold("Invoice email preferences could not be verified.");
    }
  }
  if (!isValidEmailForQBQL(billTo)) return hold("Verify the billing address.");
  const { data: rows, error } = await db
    .from("booking_line_items")
    .select("quantity, unit_price_cents, item_name, catalog_item_id, invoice_taxable")
    .eq("booking_id", bookingId)
    .order("id")
    .returns<SnapshotLine[]>();
  if (error || !rows) return hold("Could not verify booked prices. Reload the booking.");
  const lines: InvoiceLine[] = [];
  const legacy = !rows.length || rows.some((row) => row.invoice_taxable === null);
  if (legacy && trigger !== "manual") return hold("Review tax manually for this older booking.");
  if (rows.length) {
    const missing = rows.filter((row) => row.invoice_taxable === null).map((row) => row.catalog_item_id);
    const tax = new Map<string, boolean>();
    if (missing.length) {
      const catalog = await db
        .from("catalog_items")
        .select("id,taxable")
        .eq("organization_id", organizationId)
        .in("id", missing)
        .returns<{ id: string; taxable: boolean }[]>();
      if (catalog.error) return hold("Check the tax settings in Pricing.");
      for (const row of catalog.data ?? []) tax.set(row.id, row.taxable);
    }
    for (const line of rows) {
      const taxable = line.invoice_taxable ?? tax.get(line.catalog_item_id);
      if (
        typeof taxable !== "boolean" ||
        !Number.isSafeInteger(line.quantity) ||
        line.quantity <= 0 ||
        !Number.isSafeInteger(line.unit_price_cents) ||
        line.unit_price_cents <= 0
      ) {
        return hold("Check each booked price, quantity and tax setting before invoicing.");
      }
      lines.push({ description: line.item_name, amountCents: line.unit_price_cents * line.quantity, taxable });
    }
    if (trigger === "booking") {
      const original = input as Extract<CreateInvoiceInput, { trigger: "booking" }>;
      const expected = original.lineItems
        .map((l) => JSON.stringify([l.itemId, l.description, l.amountCents]))
        .sort();
      const actual = lines
        .map((l, i) => JSON.stringify([rows[i].catalog_item_id, l.description, l.amountCents]))
        .sort();
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        return hold("The booked services changed. Review this invoice manually.");
    }
  } else {
    const prices = await db
      .from("service_prices")
      .select("service_id, price_cents, taxable")
      .eq("organization_id", organizationId)
      .returns<ServicePriceRow[]>();
    if (prices.error) return hold("Verify prices for this older booking.");
    const catalog = new Map((prices.data ?? []).map((p) => [p.service_id, p]));
    for (const id of [...booking.services, ...booking.add_ons]) {
      const p = catalog.get(id);
      if (!p) return hold("A service is missing its price. Check the original quote.");
      lines.push({
        description: booking.services.includes(id) ? labelForService(id) : labelForAddOn(id),
        amountCents: p.price_cents,
        taxable: p.taxable,
      });
    }
  }
  if (lines.some((line) => !line.taxable) && !conn.untaxed_code)
    return hold("Choose the correct non-taxable sales code in QuickBooks settings.");
  let totals;
  try {
    totals = previewTotals(lines, conn.tax_percent);
  } catch {
    return hold("Check each service price and tax setting before invoicing.");
  }
  const address = [
    booking.unit_number ? "Unit " + booking.unit_number : null,
    street_address,
    city,
    location.province,
    postal_code,
  ]
    .filter(Boolean)
    .join(", ");
  let qb: QBOClient;
  try {
    qb = await getQBClient({ organizationId, settingsVersion: conn.settings_version });
    if (qb.realmId !== conn.realm_id || qb.environment !== conn.environment) {
      return hold("QuickBooks company changed. Check the connection in Settings.");
    }
    const catalog = await canadianCatalog(qb);
    if (catalog.company !== conn.company_name || !mappingMatches(catalog, conn)) {
      return hold("QuickBooks settings changed. Verify the company, service and tax codes.");
    }
  } catch {
    return hold("Could not verify QuickBooks. Check the connection in Settings.");
  }

  // Resolve the customer before a durable mutation claim. An unavailable
  // lookup or duplicate email should be fixable without reconciling a POST.
  let customer;
  try {
    customer = await lookupCustomer(qb, email);
  } catch {
    return hold("Could not check the QuickBooks customer. Try again when the connection is available.");
  }
  if (customer === false)
    return hold(
      "Check for multiple, inactive or non-CAD QuickBooks customers with this email. Resolve the match before invoicing.",
    );
  const customerId = customer?.Id ?? null;
  const preview = {
    company: conn.company_name,
    environment: conn.environment,
    customer: customer?.DisplayName || (customer ? full_name || email : displayName(realtor)),
    newCustomer: !customer,
    billTo,
    address,
    lines,
    subtotal: totals.subtotal,
    tax: totals.tax,
    total: totals.total,
    rate: conn.tax_percent,
    legacy,
  };
  const reviewKey = createHash("sha256")
    .update(
      JSON.stringify([
        organizationId,
        bookingId,
        booking.owner_id,
        conn.settings_version,
        realtor,
        customerId,
        preview,
        rows.length > 0,
      ]),
    )
    .digest("hex");
  return {
    ok: true,
    conn,
    qb,
    customerId,
    hasBookedPrices: rows.length > 0,
    preview: { ...preview, reviewKey },
    realtor,
    property,
  };
}

export async function previewInvoiceForBooking(scope: Scope) {
  const booking = await invoiceSource(scope);
  if (
    !booking ||
    booking.quickbooks_invoice_id ||
    ["creating", "reconciliation_required"].includes(booking.quickbooks_invoice_status ?? "")
  ) {
    return hold("Reload the booking and check its current invoice status.");
  }
  const result = await draft({ ...scope, trigger: "manual" }, booking);
  return result.ok ? { ok: true as const, preview: result.preview } : result;
}

export async function createInvoiceForBooking(input: CreateInvoiceInput): Promise<CreateInvoiceResult> {
  const { organizationId, bookingId, trigger } = input;
  const existing = await invoiceSource(input);
  if (!existing) return hold("Booking unavailable.");
  if (existing.quickbooks_invoice_id) {
    return {
      ok: true,
      invoiceId: existing.quickbooks_invoice_id,
      invoiceNumber: existing.quickbooks_invoice_number ?? undefined,
      invoiceUrl: existing.quickbooks_invoice_url ?? undefined,
      status: existing.quickbooks_invoice_status ?? undefined,
    };
  }
  if (["creating", "reconciliation_required"].includes(existing.quickbooks_invoice_status ?? "")) {
    return { ok: false, error: "Invoice requires reconciliation. Do not create another invoice." };
  }
  if (trigger !== "manual" && !(await requestInvoiceForBooking(organizationId, bookingId)))
    return hold("Could not save the invoice request.");
  const prepared = await draft(input, existing);
  if (!prepared.ok) return prepared;
  const { conn, preview, realtor, property, qb } = prepared;
  if (trigger === "manual" && preview.reviewKey !== input.reviewKey) {
    return hold("Booking or billing details changed. Review the invoice again.");
  }
  if (trigger === "manual" && !(await requestInvoiceForBooking(organizationId, bookingId)))
    return hold("Could not save the invoice request.");
  const { data: claimData, error: lockErr } = await invoiceRPC("begin_quickbooks_invoice", {
    p_organization_id: organizationId,
    p_booking_id: bookingId,
    p_realm_id: qb.realmId,
    p_environment: qb.environment,
    p_snapshot: {
      realtor,
      property,
      lineItems: preview.lines,
      defaultItemId: conn.default_item_id,
      trigger,
      hasBookedPrices: prepared.hasBookedPrices,
      usesPreferences: process.env.REALTOR_COMMUNICATION_PREFERENCES === "1",
      settingsVersion: conn.settings_version,
      customerId: prepared.customerId,
      taxPercent: preview.rate,
      billTo: preview.billTo,
      ownerId: existing.owner_id,
    },
  });
  const claim = claimData as { id?: string; state?: string; lease_token?: string } | null;
  if (lockErr || !claim?.id || claim.state !== "processing" || !claim.lease_token) {
    return {
      ok: false,
      error: "Check the invoice status before continuing. A second invoice was not authorized.",
    };
  }
  const lease = { p_organization_id: organizationId, p_intent_id: claim.id, p_lease_token: claim.lease_token };
  const fail = async (state: "rejected" | "unknown") => {
    const saved = await invoiceRPC("finish_quickbooks_invoice", { ...lease, p_state: state });
    return {
      ok: false,
      reconciliationRecorded: !saved.error && saved.data === true,
      error: "Check QuickBooks before continuing. The invoice needs reconciliation.",
    };
  };

  let customerId = prepared.customerId;
  try {
    customerId ??= await createCustomer(qb, realtor, claim.id);
  } catch {
    return fail("unknown");
  }
  if (!customerId) return fail("unknown");
  const invoiceBody = {
    PrivateNote: "pixel-invoice-intent:" + claim.id,
    CustomerRef: { value: customerId },
    BillEmail: { Address: preview.billTo },
    CustomerMemo: { value: "Shoot at " + preview.address },
    GlobalTaxCalculation: "TaxExcluded",
    CurrencyRef: { value: "CAD" },
    Line: preview.lines.map((l) => ({
      DetailType: "SalesItemLineDetail",
      Amount: l.amountCents / 100,
      Description: l.description + " — " + preview.address,
      SalesItemLineDetail: {
        ItemRef: { value: conn.default_item_id! },
        TaxCodeRef: { value: l.taxable ? conn.taxable_code! : conn.untaxed_code! },
        Qty: 1,
        UnitPrice: l.amountCents / 100,
      },
    })),
  };
  const staged = await invoiceRPC("stage_quickbooks_invoice", { ...lease, p_body: invoiceBody });
  if (staged.error || staged.data !== true) return fail("unknown");
  let created;
  try {
    created = await qb.request<{ Invoice: { Id: string } }>("/invoice", {
      method: "POST",
      body: invoiceBody,
      query: { requestid: claim.id },
    });
    // Check the actual customer, tax, currency and invoice lines before
    // exposing a receipt. A mismatched success is not a safe second POST.
    verifyAdoption(
      created.Invoice,
      invoiceBody,
      created.Invoice.Id,
      preview.rate,
      preview.lines.map((l) => l.taxable),
    );
  } catch (err) {
    return fail(err instanceof QBOError ? err.outcome : "unknown");
  }

  const result = await persistInvoiceReceipt(created.Invoice, async (receipt) => {
    const saved = await invoiceRPC("finish_quickbooks_invoice", {
      ...lease,
      p_state: "confirmed",
      p_invoice_id: receipt.invoiceId,
      p_number: receipt.invoiceNumber,
      p_total: receipt.totalCents,
      p_balance: receipt.balanceCents,
    });
    return !saved.error && saved.data === true;
  });
  if (!result.ok) return result;
  return {
    ok: true,
    invoiceId: result.invoiceId,
    invoiceNumber: result.invoiceNumber ?? undefined,
    totalCents: result.totalCents,
    balanceCents: result.balanceCents,
    status: result.status,
    invoiceUrl: buildInvoiceUrl(qb.environment, qb.realmId, result.invoiceId),
  };
}

/** GET-only provider verification followed by atomic tenant/admin-fenced adoption. */
export async function adoptInvoiceForBooking(
  organizationId: string,
  bookingId: string,
  actorId: string,
  invoiceId: string,
  note: string,
): Promise<CreateInvoiceResult> {
  if (!/^[0-9]{1,64}$/.test(invoiceId) || note.trim().length < 10 || note.length > 500)
    return { ok: false, error: "Invoice ID and a 10–500 character investigation note are required." };
  try {
    const service = getServiceSupabase() as SupabaseClient;
    const { data: intent, error } = await service
      .from("quickbooks_invoice_intents")
      .select("realm_id,environment,invoice_body,snapshot")
      .eq("organization_id", organizationId)
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (error || !intent?.invoice_body)
      return {
        ok: false,
        error:
          "No verifiable invoice request. Legacy attempts require manual investigation; adoption is blocked.",
      };
    const qb = await getQBClient({ organizationId });
    if (qb.realmId !== intent.realm_id || qb.environment !== intent.environment)
      return { ok: false, error: "QuickBooks connection does not match the invoice intent." };
    const fetched = await qb.request<{ Invoice: unknown }>(`/invoice/${invoiceId}`);
    const receipt = verifyAdoption(
      fetched?.Invoice,
      intent.invoice_body,
      invoiceId,
      intent.snapshot?.taxPercent,
      intent.snapshot?.lineItems?.map((l: InvoiceLine) => l.taxable),
    );
    const saved = await invoiceRPC("adopt_quickbooks_invoice", {
      p_organization_id: organizationId,
      p_booking_id: bookingId,
      p_actor: actorId,
      p_note: note,
      p_realm_id: qb.realmId,
      p_environment: qb.environment,
      p_body: intent.invoice_body,
      p_invoice_id: invoiceId,
      p_number: receipt.invoiceNumber,
      p_total: receipt.totalCents,
      p_balance: receipt.balanceCents,
    });
    if (saved.error || saved.data !== true)
      return { ok: false, error: "Adoption was not confirmed. Refresh and investigate; do not recreate." };
    return { ok: true, invoiceId, invoiceUrl: buildInvoiceUrl(qb.environment, qb.realmId, invoiceId) };
  } catch {
    return { ok: false, error: "Invoice verification or adoption failed. No new invoice was created." };
  }
}

// ---- Internal helpers ----

// null is a verified miss. false is an unsafe match. Never turn a failed or
// incomplete query into permission to create a new accounting customer.
async function lookupCustomer(qb: QBOClient, email: string): Promise<QBOCustomer | null | false> {
  const exact = (row: QBOCustomer) =>
    row.PrimaryEmailAddr?.Address?.trim().toLowerCase() === email.toLowerCase();
  const read = async (query: string) => {
    const response = (await qb.query<QueryResponse>(query)).QueryResponse;
    if (!response || typeof response !== "object" || Array.isArray(response)) throw Error();
    const rows = response.Customer === undefined ? [] : response.Customer;
    if (!Array.isArray(rows) || (response.maxResults != null && response.maxResults !== rows.length))
      throw Error();
    return rows;
  };

  // QuickBooks excludes inactive list entries by default. A hidden match
  // must prompt review instead of creating another customer for the email.
  const customers = "SELECT * FROM Customer WHERE Active IN (true, false)";
  let matches: QBOCustomer[] = [];
  try {
    matches = await read(
      customers + " AND PrimaryEmailAddr = '" + escapeQBQLString(email) + "' MAXRESULTS 2",
    );
  } catch (error) {
    // Some companies reject the email filter. Only a query validation
    // fault permits this bounded, read-only fallback. Never log the rows.
    if (!(error instanceof QBOError && error.unsupportedFilter)) throw error;
    for (let start = 1; ; start += 1000) {
      if (start > 5000) throw Error();
      const batch = await read(customers + " STARTPOSITION " + start + " MAXRESULTS 1000");
      matches.push(...batch.filter(exact));
      if (matches.length > 1) return false;
      if (batch.length < 1000) break;
    }
  }
  if (matches.length === 0) return null;
  const row = matches[0];
  if (
    matches.length !== 1 ||
    !exact(row) ||
    !/^[0-9]{1,64}$/.test(row.Id) ||
    row.Active === false ||
    (row.CurrencyRef?.value && row.CurrencyRef.value !== "CAD")
  )
    return false;
  return row;
}

function displayName(realtor: Realtor) {
  return [realtor.full_name, realtor.brokerage].filter(Boolean).join(" · ") || realtor.email;
}

async function createCustomer(qb: QBOClient, realtor: Realtor, intent: string): Promise<string | null> {
  const body: Record<string, unknown> = {
    DisplayName: displayName(realtor),
    PrimaryEmailAddr: { Address: realtor.email },
  };
  if (realtor.full_name) {
    const [given, ...rest] = realtor.full_name.split(" ");
    body.GivenName = given;
    if (rest.length > 0) body.FamilyName = rest.join(" ");
  }
  if (realtor.brokerage) body.CompanyName = realtor.brokerage;
  if (realtor.phone) body.PrimaryPhone = { FreeFormNumber: realtor.phone };

  const created = await qb.request<{ Customer: QBOCustomer }>("/customer", {
    method: "POST",
    body,
    query: { requestid: "customer-" + intent },
  });
  return created.Customer &&
    /^[0-9]{1,64}$/.test(created.Customer.Id) &&
    created.Customer.PrimaryEmailAddr?.Address?.toLowerCase() === realtor.email.toLowerCase()
    ? created.Customer.Id
    : null;
}

function isValidEmailForQBQL(value: string): boolean {
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
}

function escapeQBQLString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** Deep-link to the invoice inside QB's UI so the admin can open it. */
function buildInvoiceUrl(env: "sandbox" | "production", realmId: string, invoiceId: string): string {
  const host = env === "production" ? "app.qbo.intuit.com" : "app.sandbox.qbo.intuit.com";
  return `https://${host}/app/invoice?txnId=${invoiceId}&realmId=${realmId}`;
}
