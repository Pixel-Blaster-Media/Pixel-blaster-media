import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { clientInvoiceLink, trustedIntuitLink } = require("../links.ts");
const { canadianCatalog, canadianCompany, mappingMatches, previewTotals } = require("../canada.ts");
const { getQuickBooksConnectConfiguration } = require("../connect-config.ts");
const { QBOError } = require("../transport.ts");
const { validateInvoiceReceipt } = require("../receipt.ts");
const config = {
  QUICKBOOKS_CLIENT_ID: "fixture",
  QUICKBOOKS_CLIENT_SECRET: "fixture",
  QUICKBOOKS_TOKEN_KEY: "ab".repeat(32),
  QUICKBOOKS_COMPANY_KEY: "cd".repeat(32),
  QUICKBOOKS_ENVIRONMENT: "production",
  NEXT_PUBLIC_APP_URL: "https://booking.example.test",
};
const fixture = {
  Id: "42",
  CustomerRef: { value: "5" },
  CurrencyRef: { value: "CAD" },
  SyncToken: "1",
  DocNumber: "TEST-42",
  Balance: 30,
  TotalAmt: 113,
  BillEmail: { Address: "buyer@example.test" },
};
const bookingId = "31000000-0000-4000-8000-000000000003";
const url = "https://connect.intuit.com/portal/app/CommerceNetwork/view/synthetic-only";
const staff = "https://app.qbo.intuit.com/app/invoice?txnId=42&realmId=123";

function load(name, mocks, env = config) {
  const file = readFileSync(new URL("../" + name + ".ts", import.meta.url), "utf8");
  const js = ts.transpileModule(file, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const dependencies = {
    "server-only": {},
    "./connect-config": { getQuickBooksConnectConfiguration },
    "./receipt": { validateInvoiceReceipt },
    "./links": { trustedIntuitLink },
    ...mocks,
  };
  vm.runInNewContext(js, {
    exports,
    process: { env },
    require: (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw Error("No test fixture for " + name);
    },
  });
  return exports;
}

test("only a production staff link can result in an authenticated portal route", () => {
  assert.equal(
    clientInvoiceLink(staff, config.NEXT_PUBLIC_APP_URL, bookingId),
    config.NEXT_PUBLIC_APP_URL + "/portal/invoices/" + bookingId,
  );
  for (const value of [
    null,
    "",
    url,
    staff.replace("app.qbo", "app.sandbox.qbo"),
    staff.replace("intuit", "example"),
    staff + "#fragment",
  ]) {
    assert.equal(clientInvoiceLink(value, config.NEXT_PUBLIC_APP_URL, bookingId), null);
  }
  assert.equal(clientInvoiceLink(staff, "http://example.test", bookingId), null);
  assert.equal(clientInvoiceLink(staff, config.NEXT_PUBLIC_APP_URL, "../other"), null);
  assert.equal(trustedIntuitLink(url), url);
  for (const candidate of [
    null,
    staff,
    url.replace("https", "http"),
    url.replace("connect", "auth@connect"),
    url.replace("intuit.com", "intuit.com.example.test"),
    "https://connect.intuit.com/other/42",
  ]) {
    assert.equal(trustedIntuitLink(candidate), null);
  }
  for (const expiry of ["2020-04-12", "invalid", false]) assert.equal(trustedIntuitLink(url, expiry), null);
});

test("Canada catalogue rejects non-Canadian books, foreign currencies and disabled sales tax", async () => {
  const client = (country, currency, tax) => ({
    realmId: "123",
    request: async (path) =>
      path === "/preferences"
        ? {
            Preferences: {
              CurrencyPrefs: { HomeCurrency: { value: currency } },
              TaxPrefs: { UsingSalesTax: tax },
            },
          }
        : { CompanyInfo: { CompanyName: "Studio", Country: country } },
  });
  for (const args of [
    ["US", "CAD", true],
    ["CA", "USD", true],
    ["CA", "CAD", false],
    ["", "CAD", true],
  ]) {
    await assert.rejects(canadianCompany(client(...args)));
  }
  const rate = (id) => ({ TaxRateRef: { value: id } });
  const tax = (Id, details) => ({ Id, Name: "Code " + Id, SalesTaxRateList: { TaxRateDetail: details } });
  const catalogue = await canadianCatalog({
    ...client("CA", "CAD", true),
    query: async (q) => {
      const table = q.match(/FROM (\w+)/)[1];
      const tables = {
        Item: [
          { Id: "1", Name: "Shoot", Type: "Service" },
          { Id: "2", Name: "Old", Active: false, Type: "Service" },
          { Id: "5", Name: "Other", Type: "Inventory" },
        ],
        TaxRate: [
          { Id: "8", RateValue: 13 },
          { Id: "9", RateValue: 0 },
          { Id: "10", RateValue: 8, Active: false },
        ],
        TaxCode: [
          tax("2", [rate("8")]),
          tax("3", [rate("9")]),
          tax("4", [rate("10")]),
          tax("5", [rate("9"), rate("8")]),
          tax("6", []),
        ],
      };
      return { QueryResponse: { [table]: tables[table] } };
    },
  });
  assert.deepEqual(
    catalogue.items.map((i) => i.Id),
    ["1"],
  );
  assert.deepEqual(
    catalogue.codes.map((c) => c.percent),
    [13, 0],
  );
  const mapping = { default_item_id: "1", taxable_code: "2", untaxed_code: "3", tax_percent: 13 };
  assert.ok(mappingMatches(catalogue, mapping));
  for (const patch of [
    { default_item_id: "2" },
    { tax_percent: 8 },
    { taxable_code: "4" },
    { untaxed_code: "2" },
  ]) {
    assert.ok(!mappingMatches(catalogue, { ...mapping, ...patch }));
  }
  const line = { description: "Service", amountCents: 4, taxable: true };
  assert.deepEqual(previewTotals([line, line, { ...line, taxable: false }], 13), {
    subtotal: 12,
    tax: 2,
    groupedTax: 1,
    total: 14,
  });
  for (const amountCents of [0, NaN, 0.5, 2147483647])
    assert.throws(() => previewTotals([{ ...line, amountCents }], 13));
});

const row = {
  org: "org",
  booking: bookingId,
  realm: "123",
  invoice: "42",
  customer: "5",
  version: "database-revision",
};
const scope = { organizationId: "org", bookingId };
function syncHarness({ rows = [row], inv = fixture, env = config, realm = "123", save = true } = {}) {
  const calls = [];
  const qb = {
    realmId: "87654321", companyRef: realm,
    environment: "production",
    request: async (path, init) => {
      calls.push(["read", path, init]);
      return { Invoice: inv };
    },
  };
  const db = {
    rpc: async (name, params) => {
      calls.push([name, params]);
      if (name === "claim_quickbooks_checks") return { data: rows, error: null };
      if (name === "save_quickbooks_check") return { data: save, error: null };
      throw Error(name);
    },
  };
  const sync = load(
    "sync",
    {
      "./client": {
        getQBClient: async (args) => {
          calls.push(["client", args]);
          return qb;
        },
      },
      "@/lib/supabase/server": { getServiceSupabase: () => db },
    },
    env,
  );
  return { ...sync, calls };
}
test("balance checks use only the requested tenant and GET, carry the check version and persist cents", async () => {
  const h = syncHarness();
  const result = await h.checkBalances(scope);
  assert.equal(result.receipt.status, "partial");
  assert.equal(result.failed, 0);
  assert.deepEqual(
    h.calls.map((x) => x[0]),
    ["claim_quickbooks_checks", "client", "read", "save_quickbooks_check"],
  );
  assert.equal(h.calls[0][1].p_org, "org");
  assert.equal(h.calls[0][1].p_booking, bookingId);
  assert.deepEqual(h.calls[2], ["read", "/invoice/42", undefined]);
  const last = h.calls.at(-1)[1];
  assert.equal(last.p_version, row.version);
  assert.equal(last.p_balance, 3000);
  assert.equal(last.p_total, 11300);
  assert.equal(last.p_provider_version, 1);
  const disabled = syncHarness({ env: {} });
  await disabled.checkBalances();
  assert.equal(disabled.calls.length, 0);
  const foreign = syncHarness({ rows: [{ ...row, org: "other" }] });
  assert.equal((await foreign.checkBalances(scope)).failed, 1);
  assert.equal(foreign.calls.length, 1);
  const batch = syncHarness({ rows: [row, row, row, row, row] });
  assert.equal((await batch.checkBalances()).checked, 5);
  assert.equal(batch.calls.filter((c) => c[0] === "client").length, 1);
});
test("a failed sync leaves the previous balance in place, including on stale writes", async () => {
  for (const patch of [
    { Id: "9" },
    { CustomerRef: { value: "6" } },
    { CurrencyRef: { value: "USD" } },
    { SyncToken: "invalid" },
    { Balance: -1 },
    { Balance: 999 },
    { Balance: 0, TotalAmt: 0 },
  ]) {
    const h = syncHarness({ inv: { ...fixture, ...patch } });
    const result = await h.checkBalances(scope);
    assert.equal(result.receipt, null);
    assert.equal(result.failed, 1);
    const [name, args] = h.calls.at(-1);
    assert.equal(name, "save_quickbooks_check");
    assert.ok(!("p_balance" in args));
  }
  assert.equal((await syncHarness({ save: false }).checkBalances(scope)).receipt, null);
  const other = syncHarness({ realm: "999" });
  assert.equal((await other.checkBalances(scope)).receipt, null);
  assert.ok(!other.calls.some((c) => c[0] === "read"));
  const cancel = syncHarness({ inv: { ...fixture, Balance: 0, TotalAmt: 0, PrivateNote: "Voided" } });
  assert.equal((await cancel.checkBalances(scope)).receipt.status, "void");
  assert.equal(cancel.calls.at(-1)[1].p_void, true);
});

test("realtor access checks booking ownership, saved and current inbox, invoice identity and company", async () => {
  const user = { organizationId: "org", userId: "owner", role: "realtor", email: "buyer@example.test" };
  const booking = {
    organization_id: "org",
    owner_id: "owner",
    id: bookingId,
    property_id: "listing",
    status: "confirmed",
    quickbooks_invoice_id: "42",
  };
  const intent = {
    organization_id: "org",
    booking_id: bookingId,
    owner: "owner",
    state: "confirmed",
    realm_id: "123",
    environment: "production",
    recipient: user.email,
    invoice_id: "42",
    customer: "5",
  };
  const run = async ({
    viewer = {},
    record = {},
    ledger = {},
    invoice = {},
    billing = user.email,
    realm = "123",
    offline = false,
    linkStatus,
  } = {}) => {
    let reads = 0;
    const db = {
      from: (table) => {
        const value = table === "bookings" ? { ...booking, ...record } : { ...intent, ...ledger };
        let ok = true;
        const q = {
          select: () => q,
          eq(k, v) {
            ok &&= value[k] === v;
            return q;
          },
          neq(k, v) {
            ok &&= value[k] !== v;
            return q;
          },
          maybeSingle: async () => ({ data: ok ? value : null, error: null }),
        };
        return q;
      },
    };
    const mod = load(
      "portal",
      {
        "@/lib/supabase/server": { getServiceSupabase: () => db },
        "@/lib/realtors/email-routes": { bookingRoutes: async () => ({ billing }) },
        "./client": {
          QBOError,
          getQBClient: async () => ({
            environment: "production",
            realmId: "87654321", companyRef: realm,
            request: async (path, init) => {
              reads++;
              assert.equal(path, "/invoice/42");
              if (linkStatus && reads === 2) {
                assert.equal(init, undefined);
                return { Invoice: fixture };
              }
              assert.equal(init.query.include, "invoiceLink");
              if (linkStatus) throw new QBOError("link unavailable", linkStatus);
              if (offline) throw Error("offline");
              return { Invoice: { ...fixture, InvoiceLink: url, ...invoice } };
            },
          }),
        },
        "./sync": { verifyBalance: syncHarness().verifyBalance },
      },
      { ...config, REALTOR_COMMUNICATION_PREFERENCES: "1" },
    );
    const identity = { ...user, ...viewer };
    const local = await mod.canShowInvoice(identity, bookingId);
    assert.equal(reads, 0);
    const result = await mod.readClientInvoice(identity, bookingId).catch(() => null);
    return { result, reads, local };
  };
  assert.equal((await run()).result.link, url);
  const fallback = await run({ linkStatus: 400 });
  assert.equal(fallback.reads, 2);
  assert.equal(fallback.result.link, null);
  assert.equal(fallback.result.receipt.balanceCents, 3000);
  assert.equal((await run({ linkStatus: 401 })).reads, 1);
  for (const patch of [
    { viewer: { role: "admin" } },
    { viewer: { userId: "other" } },
    { viewer: { organizationId: "foreign" } },
    { record: { status: "cancelled" } },
    { ledger: { environment: "sandbox" } },
    { ledger: { owner: "other" } },
    { ledger: { recipient: "other@example.test" } },
    { billing: "other@example.test" },
  ]) {
    const res = await run(patch);
    assert.equal(res.local, false);
    assert.equal(res.reads, 0);
    assert.equal(res.result, null);
  }
  for (const patch of [
    { invoice: { BillEmail: { Address: "other@example.test" } } },
    { invoice: { Id: "11" } },
    { realm: "456" },
    { offline: true },
  ]) {
    assert.equal((await run(patch)).result, null);
  }
  assert.equal((await run({ invoice: { InvoiceLink: staff } })).result.link, null);
});

test("receipts use an internal booking link and client links never expose an accounting identifier", () => {
  const path = "/api/admin/quickbooks/invoice/" + bookingId;
  const origin = config.NEXT_PUBLIC_APP_URL;
  assert.equal(clientInvoiceLink(path, origin, bookingId), origin + "/portal/invoices/" + bookingId);
  assert.equal(clientInvoiceLink(path + "?sandbox=1", origin, bookingId), null);
  assert.equal(clientInvoiceLink(path + "0", origin, bookingId), null);
  assert.equal(clientInvoiceLink("https://example.invalid" + path, origin, bookingId), null);
});
