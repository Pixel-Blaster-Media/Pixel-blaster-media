import type { QBOClient } from "./client";

export type BillingMode = "paused" | "manual" | "automatic";
export type InvoiceTrigger = "manual" | "delivery" | "booking";
export type InvoiceLine = { description: string; amountCents: number; taxable: boolean };
export type InvoiceMapping = {
  default_item_id: string | null;
  taxable_code: string | null;
  untaxed_code: string | null;
  tax_percent: number | null;
};
export type TaxOption = { id: string; name: string; percent: number };
export type Catalog = {
  company: string;
  items: { Id: string; Name: string }[];
  codes: TaxOption[];
};
type Ref = { value?: string };
type TaxCode = {
  Id: string;
  Name: string;
  Active?: boolean;
  SalesTaxRateList?: { TaxRateDetail?: { TaxRateRef?: Ref }[] };
};
type Rate = { Id: string; RateValue?: number; Active?: boolean };
type Service = { Id: string; Name: string; Type: string; Active?: boolean };
const numericId = (id: string) => /^[0-9]{1,64}$/.test(id);

export async function canadianCompany(qb: Pick<QBOClient, "request" | "realmId">) {
  const [{ CompanyInfo: company }, { Preferences: prefs }] = await Promise.all([
    qb.request<{ CompanyInfo?: { CompanyName?: string; Country?: string } }>("/companyinfo/" + qb.realmId),
    qb.request<{
      Preferences?: { CurrencyPrefs?: { HomeCurrency?: Ref }; TaxPrefs?: { UsingSalesTax?: boolean } };
    }>("/preferences"),
  ]);
  const country = company?.Country?.trim().toUpperCase();
  const currency = prefs?.CurrencyPrefs?.HomeCurrency?.value;
  if (
    !company?.CompanyName?.trim() ||
    !["CA", "CAN", "CANADA"].includes(country ?? "") ||
    !prefs ||
    (currency && currency !== "CAD") ||
    prefs.TaxPrefs?.UsingSalesTax === false
  ) {
    throw new Error("Check the Canadian company, home currency and sales tax settings in QuickBooks.");
  }
  return company.CompanyName.trim();
}

async function entries<T>(qb: QBOClient, table: "Item" | "TaxCode" | "TaxRate"): Promise<T[]> {
  const where = table === "Item" ? " WHERE Type = 'Service'" : "";
  const rows: T[] = [];
  for (let start = 1; start <= 5000; start += 1000) {
    const response = await qb.query<{ QueryResponse: Partial<Record<typeof table, T[]>> }>(
      "SELECT * FROM " + table + where + " STARTPOSITION " + start + " MAXRESULTS 1000",
    );
    const batch = response.QueryResponse[table] ?? [];
    if (!Array.isArray(batch)) throw new Error("Could not verify the QuickBooks catalogue.");
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
  throw new Error("QuickBooks catalogue is too large to verify.");
}

// Never infer sales tax from an item name, a purchase-only code or a cached
// province. This workflow supports Canadian, non-compounding single-rate codes.
export async function canadianCatalog(qb: QBOClient): Promise<Catalog> {
  const [company, services, codes, rates] = await Promise.all([
    canadianCompany(qb),
    entries<Service>(qb, "Item"),
    entries<TaxCode>(qb, "TaxCode"),
    entries<Rate>(qb, "TaxRate"),
  ]);
  const items = services
    .filter((i) => i.Type === "Service" && i.Active !== false && numericId(i.Id) && i.Name)
    .map(({ Id, Name }) => ({ Id, Name }))
    .sort((a, b) => a.Name.localeCompare(b.Name));
  const salesRates = new Map(rates.filter((r) => r.Active !== false).map((r) => [r.Id, r.RateValue]));
  const salesCodes: TaxOption[] = [];
  for (const code of codes) {
    const details = code.SalesTaxRateList?.TaxRateDetail;
    if (!numericId(code.Id) || !code.Name || code.Active === false || details?.length !== 1) continue;
    const percent = salesRates.get(details[0].TaxRateRef?.value ?? "");
    if (
      typeof percent !== "number" ||
      !Number.isFinite(percent) ||
      percent < 0 ||
      percent > 100 ||
      Math.abs(percent * 1e4 - Math.round(percent * 1e4)) > 1e-6
    )
      continue;
    salesCodes.push({ id: code.Id, name: code.Name, percent });
  }
  return { company, items, codes: salesCodes };
}

export function mappingMatches(catalog: Catalog, m: InvoiceMapping) {
  return (
    catalog.items.some((i) => i.Id === m.default_item_id) &&
    catalog.codes.some((c) => c.id === m.taxable_code && c.percent > 0 && c.percent === m.tax_percent) &&
    (m.untaxed_code === null || catalog.codes.some((c) => c.id === m.untaxed_code && c.percent === 0))
  );
}

export function previewTotals(lines: InvoiceLine[], rate: number) {
  if (!lines.length || lines.length > 100 || !Number.isFinite(rate) || rate <= 0 || rate > 100) {
    throw new Error("Verify invoice lines and tax settings.");
  }
  let subtotal = 0,
    tax = 0,
    taxed = 0;
  const apply = (cents: number) => Math.round((cents * Math.round(rate * 10000)) / 1000000);
  for (const line of lines) {
    if (
      !Number.isSafeInteger(line.amountCents) ||
      line.amountCents <= 0 ||
      typeof line.taxable !== "boolean" ||
      !line.description?.trim() ||
      line.description.length > 1000
    )
      throw new Error("Check the price and tax setting on each service.");
    subtotal += line.amountCents;
    if (subtotal > 2147483647) throw new Error("Invoice exceeds the supported total.");
    if (line.taxable) {
      taxed += line.amountCents;
      tax += apply(line.amountCents);
    }
  }
  const groupedTax = apply(taxed);
  if (subtotal + Math.max(tax, groupedTax) > 2147483647)
    throw new Error("Invoice exceeds the supported total.");
  return { subtotal, tax, groupedTax, total: subtotal + tax };
}

export function canCreate(
  connection: { invoice_mode: BillingMode; auto_enabled_at: string | null },
  trigger: InvoiceTrigger,
  bookedAt: string,
) {
  if (trigger === "manual") return ["manual", "automatic"].includes(connection.invoice_mode);
  return (
    connection.invoice_mode === "automatic" &&
    !!connection.auto_enabled_at &&
    Date.parse(bookedAt) >= Date.parse(connection.auto_enabled_at)
  );
}
