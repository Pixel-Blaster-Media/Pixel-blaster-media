import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { NextRequest } from "next/server.js";
import { load, root } from "./public-inbox-proof.test.mjs";

function emailFixture() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://localtest.example.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-fixture-key";
  const jar = new Map();
  const values = {
    get: name => jar.get(name),
    set: (name, value, options) => jar.set(name, { value, options }),
  };
  const mocks = {
    "next/headers": { cookies: async () => values },
    "./supabase-auth-cookie-family": load(resolve(root, "lib/auth/supabase-auth-cookie-family.ts"), {}),
    "next/server": { NextResponse: class extends Response {
      static redirect(url) { return { url, cookies: { set() {} } }; }
    } },
  };
  const state = { grants: 0, exchanges: 0, redirectType: "PASSWORD_RECOVERY", email: "client@example.invalid" };
  mocks["@/lib/supabase/server"] = {
    getServerSupabase: async () => ({ auth: {
      exchangeCodeForSession: async () => {
        state.exchanges++;
        return { data: { user: { id: "client", email: state.email }, redirectType: state.redirectType } };
      },
      signOut: async () => ({}),
    } }),
    getServiceSupabase: () => ({ from: () => ({ insert: async () => { state.grants++; return {}; } }) }),
  };
  const { beginEmailReturn } = load(resolve(root, "lib/auth/email-return.ts"), mocks);
  const { createRecoveryFlowToken } = load(resolve(root, "lib/auth/recovery-flow.ts"), mocks);
  const { GET } = load(resolve(root, "app/auth/recovery/callback/route.ts"), mocks);
  const verifier = key => values.set("sb-localtest-auth-token-code-verifier", key);
  const start = async (kind = "reset") => {
    const remember = await beginEmailReturn();
    verifier("first-verifier");
    if (kind === "login") remember({ kind, next: "/portal" });
    else remember({ kind, flow: createRecoveryFlowToken(state.email) });
  };
  const visit = async (query = "from=site&code=synthetic") => {
    const response = await GET(new NextRequest("https://app.invalid/auth/recovery/callback?" + query));
    return response.url.pathname;
  };
  return { state, jar, verifier, start, visit };
}

test("a site URL return preserves a reset only with its own browser proof", async () => {
  const f = emailFixture();
  await f.start();
  assert.equal(f.jar.get("pb_email_return").options.httpOnly, true);
  assert.equal(await f.visit(), "/auth/reset/confirm");
  assert.equal(await f.visit(), "/auth/reset");
  assert.equal(f.state.grants, 1);
});
test("lost, modified, expired or superseded proof cannot grant recovery", async () => {
  for (const mode of ["missing", "changed", "expired", "superseded", "error", "wrong-email", "wrong-purpose"]) {
    const f = emailFixture();
    await f.start();
    if (mode === "missing") f.jar.clear();
    if (mode === "changed") f.jar.get("pb_email_return").value += "a";
    if (mode === "superseded") f.verifier("another-verifier");
    if (mode === "wrong-email") f.state.email = "another@example.invalid";
    if (mode === "wrong-purpose") f.state.redirectType = null;
    const now = Date.now;
    try {
      if (mode === "expired") Date.now = () => now() + 3700000;
      assert.equal(await f.visit(mode === "error" ? "from=site&error=expired" : undefined), "/auth/reset", mode);
    } finally { Date.now = now; }
    assert.equal(f.state.grants, 0, mode);
  }
});
test("an email sign-in taken to the site URL stays on the ordinary sign-in path", async () => {
  const f = emailFixture();
  await f.start("login");
  assert.equal(await f.visit(), "/auth/callback");
  assert.equal(f.state.grants, 0);
  assert.equal(f.state.exchanges, 0);
});

test("booking sign-in requires a matching active draft, a single realtor and verified identity", async () => {
  const client = { id: "realtor", email: "client@example.invalid" };
  const success = { ok: true, tokens: { access_token: "fixture" } };
  const installed = [];
  let draft = true, matches = 1, id = client.id, passwordOk = true;
  const profiles = {
    select(cols) { assert.equal(cols, "id, email"); return this; },
    eq(key, value) { assert.equal(value, {role:"realtor", organization_id:"company", email:client.email}[key]); return this; },
    is(key, value) { assert.equal(key, "archived_at"); assert.equal(value, null); return this; },
    filter(key, operator, pattern) {
      assert.equal(key, "phone"); assert.equal(operator, "match");
      const regex = new RegExp(pattern);
      for (const number of ["+1 (905) 555-0123","9055550123","905.555.0123"]) assert.ok(regex.test(number));
      assert.ok(!regex.test("9055550124"));
      return this;
    },
    limit(count) { assert.equal(count, 2); return { data: Array(matches).fill(client) }; },
  };
  const { signInForBooking, signInForPortalPhone } = load(resolve(root, "app/book/confirm/sign-in.ts"), {
    "@/lib/auth/set-session-cookie": {
      signInWithPasswordREST: async () => passwordOk ? success : { ok: false, status: 400 },
      setSupabaseSessionCookie: async (...args) => installed.push(args),
    },
    "@/lib/organizations/public-booking": { resolvePublicBookingOrganization: async () => ({ id: "company" }) },
    "@/lib/booking/wizard-draft": { hasActivePrivateWizardDraft: async () => draft },
    "@/lib/supabase/server": {
      getServiceSupabase: () => ({ from: () => profiles }),
      getServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { ...client, id } } }) } }),
    },
  });
  const login = async (key = "+1 905-555-0123") => {
    const form = new FormData();
    form.set("login", key); form.set("login_password", "only-local");
    return signInForBooking(null, form);
  };
  const portal = () => signInForPortalPhone("9055550123", "only-local");
  matches = 0;
  const missing = await login();
  assert.deepEqual(await portal(), missing);
  assert.deepEqual(await signInForPortalPhone(client.email, "only-local"), missing);
  assert.deepEqual(await signInForPortalPhone("9055550123", ""), missing);
  assert.equal(missing.ok, false);
  matches = 2; assert.deepEqual(await login(), missing); assert.deepEqual(await portal(), missing);
  matches = 1; id = "other"; assert.deepEqual(await login(), missing); assert.deepEqual(await portal(), missing);
  id = client.id; passwordOk = false; assert.deepEqual(await login(), missing); assert.deepEqual(await portal(), missing);
  passwordOk = true; draft = false; assert.equal((await login()).ok, false);
  assert.equal(installed.length, 0);
  draft = true;
  assert.deepEqual(await login(), { ok: true });
  assert.deepEqual(await login(client.email), { ok: true });
  assert.equal(installed.length, 2);
  assert.deepEqual(await portal(), { ok: true });
  assert.equal(installed.length, 3);
});
