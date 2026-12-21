import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

import { getQuickBooksConnectConfiguration, quickBooksConnectErrorMessage } from "../lib/integrations/quickbooks/connect-config.ts";

const require = createRequire(import.meta.url);
const configured = {
  QUICKBOOKS_CLIENT_ID: "fixture-client",
  QUICKBOOKS_CLIENT_SECRET: "fixture-secret",
  QUICKBOOKS_TOKEN_KEY: "ab".repeat(32),
  QUICKBOOKS_COMPANY_KEY: "cd".repeat(32),
  NEXT_PUBLIC_APP_URL: "https://booking.example.invalid",
  QUICKBOOKS_ENVIRONMENT: "production",
  NODE_ENV: "production",
};

function load(path, dependencies, globals = {}) {
  const source = fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  const extra = {
    "node:crypto": require("node:crypto"),
    "@/lib/integrations/quickbooks/canada": { canadianCompany:async()=> "Studio" },
    "@/lib/integrations/quickbooks/transport": { createQBOTransport: () => ({}) },
  };
  vm.runInNewContext(code, {
    exports, URL, URLSearchParams, Buffer, Response, console: { error() {} }, Date,
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (Object.hasOwn(extra, name)) return extra[name];
      if (name === "@/lib/integrations/quickbooks/token-store") return tokenStore;
      throw new Error(`Unexpected dependency: ${name}`);
    }, ...globals,
  });
  return exports;
}

const tokenStore = load("lib/integrations/quickbooks/token-store.ts", { "server-only": {} });

function action(env, authError) {
  const writes = [];
  const dependencies = new Proxy({
    "next/headers": { cookies: async () => ({ set: (...args) => writes.push(args) }) },
    "next/navigation": { redirect: (url) => { throw Object.assign(new Error("redirect"), { url }); } },
    "@/lib/auth/require-admin": { requireAdmin: async () => {
      if (authError) throw authError;
      return { userId: "admin-a", organizationId: "org-a" };
    } },
    "@/lib/integrations/quickbooks/connect-config": { getQuickBooksConnectConfiguration },
    "@/lib/integrations/quickbooks/oauth-state": {
      buildQuickBooksOAuthState: (user, org) => {
        assert.equal(user, "admin-a"); assert.equal(org, "org-a"); return "fixture-state";
      },
    },
    "@/lib/integrations/quickbooks/oauth": load("lib/integrations/quickbooks/oauth.ts", { "server-only": {} }),
  }, {
    getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
    get: (target, key) => target[key] ?? {},
  });
  return { writes, start: load("app/admin/settings/integrations/actions.ts", dependencies, { process: { env } }).startQuickBooksConnect };
}

for (const name of ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET", "NEXT_PUBLIC_APP_URL"]) {
  test(`missing ${name} keeps the user in Connections without a consent cookie or crash`, async () => {
    const env = { ...configured, [name]: " " };
    const config = getQuickBooksConnectConfiguration(env);
    assert.equal(config.ok, false);
    assert.match(config.message, new RegExp(name));
    assert.doesNotMatch(config.message, /fixture-client|fixture-secret/);
    const { start, writes } = action(env);
    await assert.rejects(start(), (error) => error.url === "/admin/settings/integrations?qbo_error=not_configured#quickbooks");
    assert.equal(writes.length, 0);
  });
}

for (const value of ["not-a-url", "javascript:alert(1)", "http://public.example.invalid", "https://user:password@example.invalid", "https://example.invalid?secret=test", "https://example.invalid/#fragment", "https://exam ple.invalid", "https:\\example.invalid"]) {
  test(`invalid app URL (${value.split(":")[0]}) produces safe guidance before side effects`, async () => {
    const { start, writes } = action({ ...configured, NEXT_PUBLIC_APP_URL: value });
    await assert.rejects(start(), (error) => error.url?.includes("qbo_error=invalid_app_url"));
    assert.equal(writes.length, 0);
  });
}

test("production rejects local HTTP; sandbox permits local development only", () => {
  assert.equal(getQuickBooksConnectConfiguration({ ...configured, NEXT_PUBLIC_APP_URL: "http://localhost:3000" }).ok, false);
  const sandbox = getQuickBooksConnectConfiguration({ ...configured, QUICKBOOKS_ENVIRONMENT: "sandbox", NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
  assert.equal(sandbox.ok, true);
  assert.equal(sandbox.redirectUri, "http://localhost:3000/api/integrations/quickbooks/callback");
  assert.equal(getQuickBooksConnectConfiguration({ ...configured, QUICKBOOKS_ENVIRONMENT: "live" }).code, "invalid_environment");
});

test("configured kickoff preserves tenant binding, secure cookie and exact accounting-only consent URL", async () => {
  const { start, writes } = action(configured);
  await assert.rejects(start(), (error) => {
    const url = new URL(error.url);
    assert.equal(url.origin, "https://appcenter.intuit.com");
    assert.equal(url.searchParams.get("scope"), "com.intuit.quickbooks.accounting");
    assert.equal(url.searchParams.get("redirect_uri"), "https://booking.example.invalid/api/integrations/quickbooks/callback");
    assert.equal(url.searchParams.get("state"), "fixture-state");
    assert.equal(url.searchParams.has("client_secret"), false);
    return true;
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], "qbo_oauth_state");
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0][2])), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
});

test("admin authorization is required before configuration inspection or state creation", async () => {
  const denial = new Error("admin authorization denied");
  const { start, writes } = action({}, denial);
  await assert.rejects(start(), (error) => error === denial);
  assert.equal(writes.length, 0);
});

test("callback rejects malformed configuration before token exchange or database writes", async () => {
  let deleted = 0;
  const route = load("app/api/integrations/quickbooks/callback/route.ts", {
    "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture-state" }), delete: () => { deleted++; } }) },
    "next/server": { NextResponse: { redirect: (url) => url.toString() } },
    "@/lib/auth/require-admin": { requireAdmin: async () => ({ userId: "admin-a", organizationId: "org-a" }) },
    "@/lib/integrations/quickbooks/oauth": { apiBaseUrl: () => "https://example.test", exchangeCodeForTokens: () => { throw new Error("must not exchange"); } },
    "@/lib/integrations/quickbooks/oauth-state": { quickBooksOAuthStateMatchesAdmin: () => true },
    "@/lib/integrations/quickbooks/connect-config": { getQuickBooksConnectConfiguration },
    "@/lib/supabase/server": { getServiceSupabase: () => { throw new Error("must not write"); } },
  }, { process: { env: { ...configured, NEXT_PUBLIC_APP_URL: "not-a-url" } } });
  const result = await route.GET({ url: "https://booking.example.invalid/api/integrations/quickbooks/callback?state=fixture-state&code=fixture-code&realmId=123" });
  assert.equal(new URL(result).searchParams.get("qbo_error"), "invalid_app_url");
  assert.equal(deleted, 1);
});

test("setup guidance disables Connect and is accessible; arbitrary provider details stay hidden", () => {
  const Button = load("app/admin/settings/integrations/ConnectButton.tsx", {
    "react": require("react"), "react/jsx-runtime": require("react/jsx-runtime"),
    "./actions": { startQuickBooksConnect() { throw new Error("must not run during rendering"); } },
  }).default;
  const markup = renderToStaticMarkup(React.createElement(Button, { configurationError: "Configure QUICKBOOKS_CLIENT_ID." }));
  assert.match(markup, /role="alert"/);
  assert.match(markup, /disabled=""/);
  assert.match(markup, /aria-describedby="quickbooks-configuration-error"/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Button)), /disabled=""/);
  assert.doesNotMatch(quickBooksConnectErrorMessage("provider-secret-content"), /provider-secret-content/);
});

test("callback does not echo provider error text or database details containing credentials", async () => {
  const logs = [];
  const route = load("app/api/integrations/quickbooks/callback/route.ts", {
    "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture-state" }), delete() {} }) },
    "next/server": { NextResponse: { redirect: (url) => url.toString() } },
    "@/lib/auth/require-admin": { requireAdmin: async () => ({ userId: "admin-a", organizationId: "org-a" }) },
    "@/lib/integrations/quickbooks/oauth": { apiBaseUrl: () => "https://example.test", exchangeCodeForTokens: async () => ({ expires_in: 3600, access_token: "fixture-access", refresh_token: "fixture-refresh" }) },
    "@/lib/integrations/quickbooks/oauth-state": { quickBooksOAuthStateMatchesAdmin: () => true },
    "@/lib/integrations/quickbooks/connect-config": { getQuickBooksConnectConfiguration },
    "@/lib/supabase/server": { getServiceSupabase: () => ({ from: () => ({ upsert: async () => ({ error: { detail: "fixture-sensitive-value" } }) }) }) },
  }, { process: { env: configured }, console: { error: (...args) => logs.push(args) } });
  const base = "https://booking.example.invalid/api/integrations/quickbooks/callback?state=fixture-state&code=fixture-code&realmId=123";
  const denied = new URL(await route.GET({ url: base + "&error=access_denied" }));
  assert.equal(denied.searchParams.get("qbo_error"), "access_denied");
  const unknown = new URL(await route.GET({ url: base + "&error=fixture-sensitive-value" }));
  assert.equal(unknown.searchParams.get("qbo_error"), "authorization_failed");
  const failed = new URL(await route.GET({ url: base }));
  assert.equal(failed.searchParams.get("qbo_error"), "persist_failed");
  assert.doesNotMatch(JSON.stringify({ logs, url: unknown.href }), /fixture-sensitive-value|fixture-access|fixture-refresh/);
});

test("single-studio rollout cannot authorize a different studio or expose the studio setting", async () => {
  const org = "32000000-0000-4000-8000-000000000009";
  const env = {...configured, QUICKBOOKS_ORGANIZATION_ID:org};
  assert.equal(getQuickBooksConnectConfiguration(env,org).organizationId,org);
  assert.equal(getQuickBooksConnectConfiguration(env,"other").code,"studio_unavailable");
  assert.equal(getQuickBooksConnectConfiguration({...env,QUICKBOOKS_ORGANIZATION_ID:" "}).ok,false);
  const {start,writes}=action(env);
  await assert.rejects(start(),error=>error.url.includes("studio_unavailable") && !error.url.includes(org));
  assert.equal(writes.length,0);
});

test("accepted consent validates company and resets existing invoice permissions without leaking credentials", async () => {
  const written = [];
  let exchanges = 0;
  let verified = true;
  const dependencies = {
    "next/headers": {cookies:async()=>({get:()=>({value:"fixture-state"}),delete(){}})},
    "next/server": { NextResponse: { redirect: (url, init) => {
      assert.equal(init.status, 302);
      assert.match(init.headers["Cache-Control"], /no-store/);
      assert.equal(init.headers["Referrer-Policy"], "no-referrer");
      return url.toString();
    } } },
    "@/lib/auth/require-admin":{requireAdmin:async()=>({userId:"admin-a",organizationId:"org-a"})},
    "@/lib/integrations/quickbooks/oauth":{apiBaseUrl:()=>"https://example.test",exchangeCodeForTokens:async()=>{
      exchanges++;return {access_token:"fixture-access",refresh_token:"fixture-refresh",expires_in:3600};
    }},
    "@/lib/integrations/quickbooks/oauth-state":{quickBooksOAuthStateMatchesAdmin:()=>true},
    "@/lib/integrations/quickbooks/connect-config":{getQuickBooksConnectConfiguration},
    "@/lib/integrations/quickbooks/canada":{canadianCompany:async({realmId})=>{
      assert.equal(realmId,"123");if (!verified) throw Error("unverified");return "Sample Studio";
    }},
    "@/lib/supabase/server":{getServiceSupabase:()=>({from:table=>({upsert:async(row,options)=>{
      assert.equal(table,"quickbooks_connection");
      assert.equal(options.onConflict,"organization_id");
      written.push(row);return {error:null};
    }})})},
  };
  const callback = load("app/api/integrations/quickbooks/callback/route.ts",dependencies,{process:{env:configured}});
  const url = "https://booking.example.invalid/api/integrations/quickbooks/callback?state=fixture-state&code=fixture-code&realmId=123";
  for (const href of [url+"&realmId=7",url+"&state=repeat",url+"&code=repeat",url.replace("123","wrong"),url.replace("fixture-state","wrong")]) {
    assert.ok(new URL(await callback.GET({url:href})).searchParams.has("qbo_error"));
  }
  assert.equal(exchanges,0);
  verified=false;
  assert.equal(new URL(await callback.GET({url})).searchParams.get("qbo_error"),"company_verification");
  assert.equal(written.length,0);
  verified=true;
  const destination=new URL(await callback.GET({url}));
  assert.equal(destination.origin,configured.NEXT_PUBLIC_APP_URL);
  assert.equal(destination.hash,"#quickbooks");
  assert.equal(destination.searchParams.get("qbo_connected"),"1");
  assert.doesNotMatch(destination.href,/fixture-|realmId|access_token|refresh_token/);
  assert.equal(written.length,1);
  const row=written[0];
  assert.equal(row.company_name,"Sample Studio");
  assert.equal(row.organization_id,"org-a");
  assert.match(row.realm_id,/^[0-9]{58}$/);
  assert.equal(row.access_token,null);
  assert.match(row.refresh_token,/^qbo1\./);
  assert.doesNotMatch(JSON.stringify(row),/fixture-refresh|fixture-access/);
  const restored=tokenStore.openQuickBooks(getQuickBooksConnectConfiguration(configured),row);
  assert.equal(restored.realmId,"123");
  assert.equal(restored.refreshToken,"fixture-refresh");
  assert.equal(restored.accessToken,"fixture-access");
  assert.equal(row.invoice_mode,"paused");
  for (const key of ["default_item_id","taxable_code","untaxed_code","tax_percent","refresh_until"]) assert.equal(row[key],null);
});

test("the Intuit disconnect landing page is public guidance with no account actions", () => {
  const html = fs.readFileSync(new URL("../public/auth/quickbooks-disconnected.html", import.meta.url), "utf8");
  assert.match(html, /<h1>QuickBooks disconnected<\/h1>/);
  assert.match(html, /existing invoices stay in QuickBooks/);
  assert.match(html, /Connect QuickBooks/);
  assert.match(html, /Invoicing stays paused/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<(script|form|input|iframe|object|embed)\b|\son\w+=|http-equiv="refresh"/i);
  assert.deepEqual([...html.matchAll(/\b(?:href|src|action)="([^"]*)"/gi)].map(([, url]) => url),
    ["/admin/settings/integrations#quickbooks"]);
});

test("QuickBooks requires two independent server keys before starting consent", async () => {
  for (const overrides of [
    { QUICKBOOKS_TOKEN_KEY: undefined },
    { QUICKBOOKS_TOKEN_KEY: "not-a-key" },
    { QUICKBOOKS_COMPANY_KEY: "" },
    { QUICKBOOKS_COMPANY_KEY: "zz".repeat(32) },
    { QUICKBOOKS_COMPANY_KEY: configured.QUICKBOOKS_TOKEN_KEY.toUpperCase() },
  ]) {
    const env = { ...configured, ...overrides };
    assert.equal(getQuickBooksConnectConfiguration(env).ok, false);
    const { start, writes } = action(env);
    await assert.rejects(start(), e => e.url.endsWith("?qbo_error=not_configured#quickbooks"));
    assert.equal(writes.length, 0);
  }
});

const sessionFixture = {
  realmId: "9132400000123456",
  accessToken: "example-access-token",
  refreshToken: "example-refresh-token",
};
function sealedRow(org = "org-a", config = getQuickBooksConnectConfiguration(configured), session = sessionFixture) {
  return {
    organization_id: org, environment: config.environment,
    ...tokenStore.sealQuickBooks(config, org, session),
  };
}

test("encrypted credentials are bound to the studio and company with stable duplicate protection", () => {
  const config = getQuickBooksConnectConfiguration(configured);
  const row = sealedRow();
  const otherStudio = sealedRow("org-b");
  const again = sealedRow();
  const updated = sealedRow("org-a", config, { ...sessionFixture, accessToken: "rotated", refreshToken: "new" });
  const changedCompany = sealedRow("org-a", config, { ...sessionFixture, realmId: "777" });
  assert.match(row.realm_id, /^[0-9]{58}$/);
  for (const saved of [row, otherStudio, again, updated]) {
    assert.equal(saved.realm_id, row.realm_id);
    assert.equal(saved.access_token, null);
    for (const value of Object.values(sessionFixture)) assert.ok(!JSON.stringify(saved).includes(value));
  }
  assert.notEqual(row.refresh_token, again.refresh_token);
  assert.notEqual(changedCompany.realm_id, row.realm_id);
  assert.equal(tokenStore.openQuickBooks(config, updated).accessToken, "rotated");
  assert.equal(tokenStore.openQuickBooks(config, updated).refreshToken, "new");
  const altered = row.refresh_token.slice(0, 24) + (row.refresh_token[24] === "A" ? "B" : "A") + row.refresh_token.slice(25);
  for (const overrides of [
    { organization_id: "org-b" }, { realm_id: changedCompany.realm_id }, { environment: "sandbox" },
    { refresh_token: altered }, { refresh_token: sessionFixture.refreshToken },
    { refresh_token: row.refresh_token.slice(0, -4) }, { refresh_token: otherStudio.refresh_token },
  ]) {
    assert.throws(() => tokenStore.openQuickBooks(config, { ...row, ...overrides }),
      e => e.message === "QuickBooks session is unavailable. Reconnect in Settings.");
  }
  const rotatedKey = { ...config, tokenKey: "ef".repeat(32) };
  assert.equal(sealedRow("org-a", rotatedKey).realm_id, row.realm_id);
  assert.throws(() => tokenStore.openQuickBooks(rotatedKey, row), /unavailable/);
  assert.throws(() => tokenStore.openQuickBooks({ ...config, companyKey: "ef".repeat(32) }, row), /unavailable/);
  assert.throws(() => tokenStore.openQuickBooks({ ...config, organizationId: "org-b" }, row), /unavailable/);
  assert.notEqual(sealedRow("org-a", { ...config, environment: "sandbox" }).realm_id, row.realm_id);
});

test("staff invoice redirects require the same studio, confirmed invoice and current encrypted company", async () => {
  const bookingId = "31000000-0000-4000-8000-000000000003";
  const conn = sealedRow();
  class AdminAccessError extends Error {
    constructor(kind) { super(); this.kind = kind; }
  }
  let reads = 0;
  async function visit(change = {}) {
    const db = {
      bookings: { organization_id: "org-a", id: bookingId, quickbooks_invoice_id: "42", ...change.booking },
      quickbooks_invoice_intents: {
        organization_id: "org-a", booking_id: bookingId, invoice_id: "42", state: "confirmed",
        realm_id: conn.realm_id, environment: conn.environment, ...change.intent,
      },
      quickbooks_connection: { ...conn, ...change.connection },
    };
    const route = load("app/api/admin/quickbooks/invoice/[bookingId]/route.ts", {
      "@/lib/auth/require-admin": { AdminAccessError, requireAdmin: async mode => {
        assert.equal(mode, "json");
        if (change.denied) throw new AdminAccessError(change.denied);
        return { organizationId: change.org ?? "org-a" };
      } },
      "@/lib/supabase/server": { getServiceSupabase: () => ({
        from(name) {
          reads++;
          const row = db[name];
          let hit = true;
          return {
            select() { return this; },
            eq(k,v) { hit &&= row[k] === v; return this; },
            async maybeSingle() { return { data: hit ? row : null }; },
          };
        },
      }) },
      "@/lib/integrations/quickbooks/connect-config": { getQuickBooksConnectConfiguration },
    }, { process: { env: configured } });
    return route.GET({ url: "https://booking.example.invalid/?realmId=999&txnId=444&next=https://example.test" },
      { params: Promise.resolve({ bookingId: change.id ?? bookingId }) });
  }
  assert.equal((await visit({ denied: "unauthenticated" })).status, 401);
  assert.equal((await visit({ denied: "forbidden" })).status, 403);
  assert.equal((await visit({ id: "bad-id" })).status, 404);
  assert.equal(reads, 0);
  for (const changed of [
    { org: "org-b" }, { intent: { state: "pending" } }, { booking: { quickbooks_invoice_id: "43" } },
    { intent: { booking_id: "wrong" } }, { intent: { organization_id: "org-b" } },
    { intent: { realm_id: "1" } }, { connection: { organization_id: "org-b" } },
    { connection: { environment: "sandbox" } }, { connection: { refresh_token: "invalid" } },
  ]) {
    const result = await visit(changed);
    assert.ok(result.status >= 400);
    assert.equal(result.headers.get("location"), null);
    assert.doesNotMatch(await result.text(), /example-refresh-token|9132400000123456/);
  }
  const r = await visit();
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "https://app.qbo.intuit.com/app/invoice?txnId=42&realmId=9132400000123456");
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(await r.text(), "");
});
