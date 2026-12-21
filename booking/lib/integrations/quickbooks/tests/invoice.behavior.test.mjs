import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../invoice.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { QBOError } = require("../transport.ts");
function harness({
  billTo,
  receiptError = false,
  invoice,
  postError = false,
  stageError = false,
  mode = "manual",
  rows,
  staleTax = false,
  customerCount = 1,
  customerId = "5",
  customerLookup,
  company = "Sample Studio",
  wrongTenant = false,
} = {}) {
  const events = [],
    calls = [],
    staged = [];
  let claimed = false;
  const profile = {
    id: "user",
    organization_id: "org",
    email: "a@example.test",
    full_name: "Sam",
    archived_at: null,
  };
  const property = {
    street_address: "Test",
    city: "Hamilton",
    province: "ON",
    postal_code: null,
    owner_id: "user",
    organization_id: "org",
  };
  const booking = {
    organization_id: "org",
    status: "confirmed",
    owner_id: "user",
    created_at: "2026-11-12",
    unit_number: "12B",
    profiles: profile,
    properties: property,
  };
  if (wrongTenant) property.organization_id = "other";
  const conn = {
    realm_id: "123",
    environment: "sandbox",
    default_item_id: "1",
    company_name: "Sample Studio",
    invoice_mode: mode,
    settings_version: "rev1",
    taxable_code: "6",
    untaxed_code: "2",
    tax_percent: 13,
    auto_enabled_at: "2026-11-10",
  };
  const items = rows ?? [
    {
      catalog_item_id: "photo",
      item_name: "Photo",
      quantity: 1,
      unit_price_cents: 10000,
      invoice_taxable: true,
    },
  ];
  const tables = { bookings: booking, quickbooks_connection: conn, booking_line_items: items };
  const chain = (data) =>
    new Proxy(
      {},
      { get: (_, k) => (k === "then" ? (resolve) => resolve({ data, error: null }) : () => chain(data)) },
    );
  const service = {
    from: (t) => chain(tables[t] ?? []),
    rpc: async (name, args) => {
      events.push(name);
      if (name === "request_quickbooks_invoice") return { data: true, error: null };
      if (name === "begin_quickbooks_invoice") {
        assert.equal(args.p_snapshot.realtor.email, "a@example.test");
        assert.equal(args.p_snapshot.settingsVersion, conn.settings_version);
        const data = claimed
          ? { state: "unknown" }
          : { id: "intent", state: "processing", lease_token: "lease" };
        claimed = true;
        return { data, error: null };
      }
      if (name === "stage_quickbooks_invoice") {
        staged.push(args.p_body);
        return { data: !stageError, error: null };
      }
      if (name === "finish_quickbooks_invoice") return { data: !receiptError, error: receiptError ? {} : null };
      throw Error("Unexpected RPC " + name);
    },
  };
  const qb = {
    realmId: "87654321",
    companyRef: "123",
    environment: "sandbox",
    query: async (q) => {
      if (q.includes("FROM Customer") && customerLookup) return customerLookup(q);
      if (q.includes("FROM Customer"))
        return {
          QueryResponse: {
            Customer: Array.from({ length: customerCount }, () => ({
              Id: customerId,
              PrimaryEmailAddr: { Address: profile.email },
            })),
          },
        };
      if (q.includes("FROM Item"))
        return { QueryResponse: { Item: [{ Id: "1", Type: "Service", Name: "Photography" }] } };
      if (q.includes("FROM TaxRate"))
        return {
          QueryResponse: {
            TaxRate: [
              { Id: "7", RateValue: staleTax ? 5 : 13 },
              { Id: "8", RateValue: 0 },
            ],
          },
        };
      if (q.includes("FROM TaxCode"))
        return {
          QueryResponse: {
            TaxCode: [
              ["6", "HST ON", "7"],
              ["2", "Zero", "8"],
            ].map(([Id, Name, id]) => ({
              Id,
              Name,
              SalesTaxRateList: { TaxRateDetail: [{ TaxRateRef: { value: id } }] },
            })),
          },
        };
      throw Error(q);
    },
    request: async (path, init) => {
      if (path === "/companyinfo/87654321") return { CompanyInfo: { CompanyName: company, Country: "CA" } };
      if (path === "/preferences")
        return { Preferences: { CurrencyPrefs: { HomeCurrency: { value: "CAD" } } } };
      if (path === "/customer") {
        events.push("customerPOST");
        assert.equal(init.query.requestid, "customer-intent");
        return { Customer: { Id: "25", PrimaryEmailAddr: { Address: profile.email } } };
      }
      events.push("POST");
      calls.push(init.body);
      assert.equal(path, "/invoice");
      assert.equal(init.query.requestid, "intent");
      assert.equal(init.body.PrivateNote, "pixel-invoice-intent:intent");
      assert.equal(init.body.BillEmail.Address, billTo ?? profile.email);
      if (postError) throw new QBOError("lost", 0);
      return {
        Invoice: {
          ...init.body,
          Id: "42",
          TotalAmt: 113,
          Balance: 113,
          TxnTaxDetail: { TotalTax: 13 },
          ...invoice,
        },
      };
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    process: { env: { REALTOR_COMMUNICATION_PREFERENCES: billTo ? "1" : "0" } },
    console: { error() {}, warn() {} },
    Date,
    require: (p) =>
      p === "@/lib/realtors/email-routes"
        ? { bookingRoutes: async () => ({ billing: billTo }) }
        : p === "server-only"
          ? {}
          : p === "@/lib/booking/services"
            ? {}
            : p === "@/lib/supabase/server"
              ? { getServiceSupabase: () => service }
              : p === "./client"
                ? { getQBClient: async () => qb, QBOError }
                : require(p.replace("./", "../")),
  });
  const input = { bookingId: "booking", organizationId: "org" };
  const review = () => exports.previewInvoiceForBooking(input);
  return {
    events,
    calls,
    staged,
    conn,
    items,
    booking,
    review,
    run: async () => {
      const result = await review();
      if (!result.ok) return result;
      return exports.createInvoiceForBooking({
        ...input,
        trigger: "manual",
        reviewKey: result.preview.reviewKey,
      });
    },
    submit: (approval) => exports.createInvoiceForBooking({ ...input, ...approval }),
  };
}
test("real invoice path gates POST on durable staging and fails closed on local receipt failure", async () => {
  for (const options of [
    { receiptError: true },
    { postError: true },
    { invoice: { Balance: undefined } },
    { stageError: true },
  ]) {
    const h = harness(options);
    assert.equal((await h.run()).ok, false);
    assert.equal((await h.run()).ok, false);
    assert.equal(h.events.filter((e) => e === "POST").length, options.stageError ? 0 : 1);
    if (!options.stageError) assert.ok(h.events.indexOf("stage_quickbooks_invoice") < h.events.indexOf("POST"));
  }
  const h = harness();
  assert.equal((await h.run()).ok, true);
  assert.ok(h.events.includes("finish_quickbooks_invoice"));
});

test("a verified billing address changes the invoice recipient while preserving customer matching", async () => {
  const h = harness({ billTo: "accounts@example.invalid" });
  assert.equal((await h.run()).ok, true);
  assert.equal(h.events.filter((e) => e === "POST").length, 1);
});

test("review has no mutation and covers recipient, unit and HST, then verifies the posted receipt", async () => {
  const h = harness({ customerCount: 0 });
  const review = await h.review();
  assert.ok(review.ok);
  assert.equal(review.preview.total, 11300);
  assert.match(review.preview.address, /Unit 12B/);
  assert.deepEqual(h.events, []);
  const saved = await h.run();
  assert.ok(saved.ok, saved.error);
  assert.equal(saved.balanceCents, 11300);
  assert.equal(saved.status, "open");
  assert.equal(h.calls[0].CurrencyRef.value, "CAD");
  assert.equal(h.calls[0].Line[0].SalesItemLineDetail.TaxCodeRef.value, "6");
  assert.equal(h.calls[0].GlobalTaxCalculation, "TaxExcluded");
  assert.equal(h.calls[0].CustomerRef.value, "25");
  assert.equal(h.calls[0], h.staged[0]);
  assert.equal(h.events.filter((e) => e === "customerPOST").length, 1);
});
test("stale approval and unmapped prices cannot authorize a POST", async () => {
  for (const change of [
    (h) => h.items[0].unit_price_cents++,
    (h) => (h.booking.unit_number = "4"),
    (h) => (h.conn.settings_version = "rev2"),
    (h) => (h.items[0].invoice_taxable = false),
    (h) => (h.booking.status = "cancelled"),
    (h) => (h.booking.profiles.email = "new@example.test"),
  ]) {
    const h = harness(),
      draft = await h.review();
    change(h);
    assert.equal((await h.submit({ trigger: "manual", reviewKey: draft.preview.reviewKey })).ok, false);
    assert.equal(h.calls.length, 0);
  }
  for (const args of [
    { wrongTenant: true },
    { mode: "paused" },
    { staleTax: true },
    { company: "Wrong" },
    { customerCount: 2 },
    { customerId: "not-an-id" },
  ]) {
    const h = harness(args);
    assert.equal((await h.run()).ok, false);
    assert.equal(h.calls.length, 0);
  }
});
test("changed billing or tax receipt, wrong currency, missing code and customer all require reconciliation", async () => {
  for (const invoice of [
    { CustomerRef: { value: "6" } },
    { CurrencyRef: { value: "USD" } },
    { BillEmail: { Address: "else@example.test" } },
    { TxnTaxDetail: { TotalTax: 0 }, TotalAmt: 100, Balance: 100 },
    { TotalAmt: 120 },
    { GlobalTaxCalculation: "TaxInclusive" },
    { Line: [] },
  ]) {
    const h = harness({ invoice });
    assert.equal((await h.run()).ok, false);
    assert.equal((await h.run()).ok, false);
    assert.equal(h.calls.length, 1);
  }
});
test("automatic invoices require opt-in, a matching snapshot and a new booking", async () => {
  for (const mode of ["paused", "manual", "automatic"]) {
    const h = harness({ mode });
    assert.equal((await h.submit({ trigger: "delivery" })).ok, mode === "automatic");
  }
  const h = harness({ mode: "automatic" });
  h.booking.created_at = "2026-11-09";
  assert.equal((await h.submit({ trigger: "delivery" })).held, true);
  h.booking.created_at = "2026-11-12";
  const data = {
    trigger: "booking",
    property: { ...h.booking.properties, unit_number: "12B" },
    realtor: h.booking.profiles,
    lineItems: [{ itemId: "photo", description: "Photo", amountCents: 999 }],
  };
  assert.equal((await h.submit(data)).held, true);
  assert.equal(h.calls.length, 0);
  data.lineItems[0].amountCents = 10000;
  assert.equal((await h.submit(data)).ok, true);
});
test("a configured zero-rate service keeps its own code and amount", async () => {
  const h = harness({ invoice: { TotalAmt: 138, Balance: 60 } });
  h.items.push({
    catalog_item_id: "two",
    unit_price_cents: 1250,
    quantity: 2,
    item_name: "Other",
    invoice_taxable: false,
  });
  h.conn.untaxed_code = null;
  assert.equal((await h.review()).ok, false);
  h.conn.untaxed_code = "2";
  const result = await h.run();
  assert.ok(result.ok, result.error);
  assert.equal(result.status, "partial");
  assert.equal(h.calls[0].Line[1].SalesItemLineDetail.TaxCodeRef.value, "2");
  assert.equal(h.calls[0].Line[1].Amount, 25);
});

test("an unsupported email filter has a bounded read-only fallback and no mutation on uncertain results", async () => {
  const match = { Id: "5", PrimaryEmailAddr: { Address: "A@example.test" }, DisplayName: "Canadian Client" };
  const customerLookup = (q) => {
    if (q.includes("PrimaryEmailAddr")) throw new QBOError("validation", 400, "", "unknown", true);
    if (q.includes("STARTPOSITION 1 ")) return { QueryResponse: { Customer: Array(1000).fill({ Id: "88" }) } };
    assert.match(q, /STARTPOSITION 1001 /);
    return { QueryResponse: { Customer: [match] } };
  };
  const h = harness({ customerLookup });
  const review = await h.review();
  assert.equal(review.preview.customer, "Canadian Client");
  assert.equal(review.preview.newCustomer, false);
  assert.equal((await h.run()).ok, true);
  assert.equal(h.calls[0].CustomerRef.value, "5");
  for (const lookup of [
    () => {
      throw new QBOError("offline", 503);
    },
    () => ({}),
    () => ({ QueryResponse: { maxResults: 2 } }),
    () => ({ QueryResponse: { Customer: [{ ...match, CurrencyRef: { value: "USD" } }] } }),
    () => ({ QueryResponse: { Customer: [{ ...match, Active: false }] } }),
    () => ({ QueryResponse: { Customer: [match, match] } }),
    (q) => {
      if (q.includes("PrimaryEmailAddr")) throw new QBOError("validation", 400, "", "unknown", true);
      return { QueryResponse: { Customer: Array(1000).fill({ Id: "88" }) } };
    },
  ]) {
    const blocked = harness({ customerLookup: lookup });
    assert.equal((await blocked.run()).held, true);
    assert.deepEqual(blocked.events, []);
  }
});
test("inactive customers cannot be hidden by QuickBooks' default active-only filter", async () => {
  const archived = { Id: "5", Active: false, PrimaryEmailAddr: { Address: "a@example.test" } };
  for (const fallback of [false, true]) {
    const queries = [];
    const h = harness({
      customerLookup: (q) => {
        queries.push(q);
        if (fallback && q.includes("PrimaryEmailAddr")) throw new QBOError("validation", 400, "", "unknown", true);
        return { QueryResponse: q.includes("Active IN (true, false)") ? { Customer: [archived] } : {} };
      },
    });
    assert.equal((await h.run()).held, true);
    assert.ok(queries.length > 0);
    for (const query of queries) assert.match(query, /WHERE Active IN \(true, false\)/);
    assert.deepEqual(h.events, []);
  }
});

test("a different QuickBooks customer between approval and creation requires a fresh review", async () => {
  let Id = "5";
  const h = harness({
    customerLookup: () => ({
      QueryResponse: { Customer: [{ Id, PrimaryEmailAddr: { Address: "a@example.test" } }] },
    }),
  });
  const draft = await h.review();
  Id = "6";
  const result = await h.submit({ trigger: "manual", reviewKey: draft.preview.reviewKey });
  assert.equal(result.held, true);
  assert.deepEqual(h.events, []);
});
