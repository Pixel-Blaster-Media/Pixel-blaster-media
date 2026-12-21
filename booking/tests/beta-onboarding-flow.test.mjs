import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextResponse } from "next/server.js";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

import { loadSource, resultQuery } from "./helpers/source-module.mjs";
import { publicRedirectOrigin } from "../lib/security/canonical-app-origin.ts";
import * as destinations from "../lib/auth/account-destination.ts";
import * as welcome from "../lib/platform/company-welcome.ts";
import * as slug from "../lib/platform/company-slug.ts";
import * as tokens from "../lib/platform/beta-invite-core.ts";

const site = "https://booking.example.test";
const upstream = "https://internal.vercel.app";
const proxy = {
  "next/server": { NextResponse },
  "@/lib/platform/company-welcome": welcome,
  "@/lib/security/canonical-app-origin": {
    publicRedirectOrigin: (url) =>
      publicRedirectOrigin(url, {
        VERCEL_ENV: "production",
        NEXT_PUBLIC_APP_URL: site,
      }),
  },
};
const cookie = "pb_beta_company_invite";
const invite = {
  id: "36ad8472-c135-4454-b039-2a5af88d3170",
  email: "alex@studio.test",
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
};
const { rawToken, tokenHash } = tokens.createBetaInviteToken();
const invites = {
  BETA_INVITE_COOKIE: cookie,
  getActiveBetaCompanyInvite: async (token) =>
    token === rawToken ? { ...invite, tokenHash } : null,
};
const headers = (token) => ({
  cookies: async () => ({ get: () => token && { value: token } }),
});

test("webmail click strips the token on the public origin and keeps the scoped Strict cookie", async () => {
  const { GET } = loadSource("app/beta/join/route.ts", {
    ...proxy,
    "@/lib/platform/beta-invites": invites,
  });
  const result = await GET(new Request(upstream + "/beta/join?t=" + rawToken));
  assert.equal(result.status, 303);
  assert.equal(
    result.headers.get("location"),
    site + "/beta/onboarding?open=1",
  );
  assert.equal(result.headers.get("referrer-policy"), "no-referrer");
  assert.equal(result.headers.get("cache-control"), "no-store");
  const saved = result.cookies.get(cookie);
  assert.equal(saved.path, "/beta");
  assert.ok(saved.secure && saved.httpOnly && saved.sameSite === "strict");
  assert.ok(saved.value === rawToken);
  const invalid = await GET(new Request(upstream + "/beta/join?t=invalid"));
  assert.equal(
    invalid.headers.get("location"),
    site + "/beta/onboarding?invalid=1",
  );
  assert.equal(invalid.cookies.get(cookie).maxAge, 0);
});

async function onboarding(params, token) {
  const { default: Page } = loadSource("app/beta/onboarding/page.tsx", {
    "next/headers": headers(token),
    "react/jsx-runtime": jsx,
    "@/lib/platform/beta-invites": invites,
    "@/lib/platform/company-welcome": welcome,
    "./BetaCompanyForm": { default: (props) => JSON.stringify(props) },
  });
  return renderToStaticMarkup(
    await Page({ searchParams: Promise.resolve(params) }),
  );
}

test("a cross-site redirect gets one same-site retry, without disclosing the invite or looping", async () => {
  const landing = await onboarding({ open: "1" });
  assert.match(landing, /content="0;url=\/beta\/onboarding"/);
  assert.match(landing, /href="\/beta\/onboarding"/);
  assert.ok(!landing.includes(rawToken) && !landing.includes(invite.email));
  const setup = await onboarding({}, rawToken);
  assert.match(setup, /href="\/beta\/help" target="_blank" rel="noreferrer"/);
  assert.ok(setup.includes(invite.email) && setup.includes(invite.id));
  assert.ok(!setup.includes(rawToken) && !setup.includes(tokenHash));
  for (const denied of [
    await onboarding({}),
    await onboarding({ invalid: "1" }, rawToken),
  ]) {
    assert.doesNotMatch(
      denied,
      /http-equiv="refresh"|company_name|alex@studio/i,
    );
    assert.match(denied, /Already set up/);
    assert.match(denied, /href="\/beta\/help"/);
  }
});

test("company details wait for the controlled form before accepting input", () => {
  function render(hydrated, pending, state = null) {
    const { default: Form } = loadSource(
      "app/beta/onboarding/BetaCompanyForm.tsx",
      {
        react: {
          ...React,
          useActionState: () => [state, "/beta/onboarding", pending],
          ...(hydrated && {
            useSyncExternalStore: (_, snapshot) => snapshot(),
          }),
        },
        "react/jsx-runtime": jsx,
        "@/lib/platform/company-slug": slug,
        "@/lib/platform/company-welcome": welcome,
        "./actions": { acceptBetaCompanyInvite: assert.fail },
      },
    );
    return renderToStaticMarkup(
      React.createElement(Form, {
        email: invite.email,
        invitationId: invite.id,
        expiresAt: "2027-01-01T12:00:00Z",
      }),
    );
  }
  const loading = render(false, false);
  assert.match(loading, /Preparing your setup form/);
  assert.match(
    loading,
    /<fieldset[^>]* disabled=""[^>]*>.*name="company_name".*name="slug".*name="admin_name".*<\/fieldset>/,
  );
  const ready = render(true, false);
  assert.doesNotMatch(
    ready,
    /<fieldset[^>]*disabled|Preparing your setup form/,
  );
  assert.match(ready, /Create my company/);
  assert.match(render(true, true), /<fieldset[^>]* disabled=""/);
  const retry = render(true, false, {
    ok: false,
    error: "Check the other tab",
  });
  assert.match(retry, /Already finished setup/);
  assert.ok(
    retry.includes(
      'href="' + welcome.companySignInPath().replaceAll("&", "&amp;") + '"',
    ),
  );
  assert.doesNotMatch(ready, /Already finished setup/);
});

test("tester help works without an account, a setup token or an invite lookup", () => {
  const { default: Page, metadata } = loadSource("app/beta/help/page.tsx", {
    "react/jsx-runtime": jsx,
    "lucide-react": new Proxy({}, { get: () => () => null }),
    "@/lib/platform/company-welcome": welcome,
  });
  const html = renderToStaticMarkup(Page());
  assert.equal(metadata.referrer, "no-referrer");
  assert.equal(metadata.robots.index, false);
  assert.match(html, /<h1 [^>]*>Booking help<\/h1>/);
  assert.match(
    html,
    /<article class="pixel-app-skin realtor-theme realtor-backdrop /,
  );
  assert.match(html, /href="#troubleshooting"/);
  assert.match(html, /id="troubleshooting"/);
  assert.match(html, /<summary [^>]*>I can’t find my invitation/);
  assert.match(html, /same browser on the same device/);
  assert.match(html, /href="\/beta\/booking-quick-start\.pdf"/);
  assert.ok(
    html.includes(welcome.companySignInPath().replaceAll("&", "&amp;")),
  );
  assert.doesNotMatch(
    html,
    /\/beta\/join|\/settings\/companies|[?&]t=|<form|Reconcile provisioning/,
  );
  const pdf = readFileSync(
    new URL("../public/beta/booking-quick-start.pdf", import.meta.url),
  );
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});

test("a welcome email failure and a different browser each offer company sign-in directly", async () => {
  const { default: Page } = loadSource("app/auth/magic/page.tsx", {
    "react/jsx-runtime": jsx,
    "next/link": { default: "a" },
    "@/lib/platform/company-welcome": welcome,
    "@/lib/auth/account-destination": destinations,
    "../sign-in/SignInForm": { default: ({ next }) => "Sign in with " + next },
  });
  const render = async (setup) => {
    const url = new URL(welcome.companySignInPath(setup), site);
    return renderToStaticMarkup(
      await Page({
        searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
      }),
    );
  };
  const retry = await render("retry");
  assert.match(retry, /different browser/);
  assert.match(retry, /one minute/);
  assert.doesNotMatch(retry, /password|realtor or agent/i);
  const requested = await render("requested");
  assert.match(requested, /Check your inbox/);
  assert.match(requested, /Wait at least one minute/);
  assert.match(requested, /Request a new sign-in link/);
  assert.doesNotMatch(requested, /we sent|alex@studio|Sign in with/i);
  const success = await render("unconfirmed");
  assert.match(success, /Sign in with \/admin\/settings\/business\?welcome=1/);
  assert.match(success, /still sign in here/);
  assert.doesNotMatch(success, /no longer available|alex@studio/);
  for (const page of [success, retry, requested]) {
    assert.match(page, /href="\/beta\/help" target="_blank" rel="noreferrer"/);
  }
});

test("company sign-in offers the same private retry page for accepted, throttled and unknown addresses", async () => {
  for (const code of [null, "over_email_send_rate_limit", "otp_disabled"]) {
    const requests = [];
    const { sendMagicLink } = loadSource(
      "app/auth/sign-in/actions.ts",
      {
        "next/headers": { headers: async () => ({ get: () => null }) },
        "next/navigation": {
          redirect: (url) => {
            throw new Error(url);
          },
        },
        "@/lib/platform/company-welcome": welcome,
        "@/lib/auth/account-destination": destinations,
        "@/lib/auth/email-return": { beginEmailReturn: async () => () => {} },
        "@/lib/supabase/server": {
          getServerSupabase: async () => ({
            auth: {
              signInWithOtp: async (request) => {
                requests.push(request);
                return { error: code ? { code } : null };
              },
            },
          }),
        },
      },
      { process: { env: { NEXT_PUBLIC_APP_URL: site } } },
    );
    const form = new FormData();
    form.set("email", invite.email);
    form.set("next", welcome.COMPANY_WELCOME_PATH);
    await assert.rejects(sendMagicLink(null, form), {
      message: welcome.companySignInPath("requested"),
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].options.shouldCreateUser, false);
    const callback = new URL(requests[0].options.emailRedirectTo);
    assert.equal(callback.origin, site);
    assert.equal(
      callback.searchParams.get("next"),
      welcome.COMPANY_WELCOME_PATH,
    );
    assert.ok(!callback.href.includes(encodeURIComponent(invite.email)));
  }
});

test("typing multi-word handles preserves separators and normalizes the final character after truncation", () => {
  let value = "";
  for (const key of "Café-Blue Coast")
    value = slug.companySlugDraft(value + key);
  assert.equal(value, "cafe-blue-coast");
  assert.equal(slug.companySlugDraft("pine-"), "pine-");
  assert.equal(slug.normalizeCompanySlug("pine-"), "pine");
  assert.equal(
    slug.normalizeCompanySlug("a".repeat(59) + "-bc"),
    "a".repeat(59),
  );
  assert.equal(slug.normalizeCompanySlug("a".repeat(88)), "a".repeat(60));
});

test("issue preserves the first link, includes plain text and never returns a bearer link to the operator", async () => {
  const sent = [];
  const service = {
    rpc: async (name, args) => {
      if (name === "find_beta_auth_user_by_email") return { data: null };
      if (name === "issue_beta_company_invite") {
        assert.equal(args.p_email, invite.email);
        assert.match(args.p_token_hash, /^[a-f0-9]{64}$/);
        return {
          data: {
            id: invite.id,
            created: !sent.length,
            expires_at: invite.expiresAt,
            delivery_status: sent.length ? "confirmed" : "pending",
          },
        };
      }
      assert.equal(name, "mark_beta_company_invite_delivery");
      return { data: true };
    },
  };
  const { issueBetaCompanyInvite } = loadSource(
    "lib/platform/beta-invites.ts",
    {
      "./beta-invite-core": tokens,
      "@/lib/email/resend": {
        sendEmail: async (email) => {
          sent.push(email);
          return { ok: true };
        },
      },
      "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: "platform" },
      "@/lib/supabase/server": { getServiceSupabase: () => service },
    },
    { process: { env: { NEXT_PUBLIC_APP_URL: site } } },
  );
  const input = { email: " Alex@Studio.Test ", actorId: "operator" };
  const first = await issueBetaCompanyInvite(input);
  const second = await issueBetaCompanyInvite(input);
  assert.equal(sent.length, 1);
  const link = sent[0].text.split(/\s+/).find((word) => word.startsWith(site));
  assert.ok(link && sent[0].html.includes(link));
  assert.equal(new URL(link).pathname, "/beta/join");
  assert.ok(sent[0].html.includes('href="' + site + '/beta/help"'));
  assert.ok(sent[0].text.endsWith(site + "/beta/help"));
  assert.ok(first.invitationSent);
  assert.ok(second.alreadyIssued && !second.invitationSent);
  assert.doesNotMatch(
    JSON.stringify([first, second]),
    /join\?t=|tokenHash|rawToken/,
  );
});

test("the original form cannot create a workspace for a second invite opened in another tab", async () => {
  let serviceCalls = 0;
  const { acceptBetaCompanyInvite } = loadSource(
    "app/beta/onboarding/actions.ts",
    {
      "next/headers": headers(rawToken),
      "next/navigation": { redirect: assert.fail },
      "@/lib/platform/company-welcome": welcome,
      "@/lib/platform/company-setup": {},
      "@/lib/platform/beta-invites": invites,
      "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: "platform" },
      "@/lib/supabase/server": {
        getServiceSupabase: () => {
          serviceCalls++;
        },
      },
    },
  );
  const form = new FormData();
  form.set("invitation_id", "another-invitation");
  const result = await acceptBetaCompanyInvite(null, form);
  assert.equal(result.ok, false);
  assert.match(result.error, /Reopen the correct invitation/);
  assert.equal(serviceCalls, 0);
});

test("a collision can be retried and successful setup clears the cookie before sign-in", async () => {
  const effects = [];
  let collision = true;
  const service = {
    rpc: async (name, args) => {
      effects.push(name);
      if (name === "begin_beta_company_onboarding") {
        assert.equal(args.p_copy_catalog, false);
        if (collision) return { error: { code: "23505" } };
        return {
          data: {
            invitation_id: invite.id,
            organization_id: "new-studio",
            email: invite.email,
            auth_provisioning_key: "b".repeat(64),
            state: "started",
          },
        };
      }
      if (name === "find_company_invitation_auth_user")
        return { data: "owner" };
      assert.equal(name, "complete_beta_company_onboarding");
      assert.equal(args.p_auth_user_id, "owner");
      return { data: true };
    },
  };
  const { acceptBetaCompanyInvite } = loadSource(
    "app/beta/onboarding/actions.ts",
    {
      "next/headers": {
        cookies: async () => ({
          get: () => ({ value: rawToken }),
          set: (key, value, opts) => {
            assert.equal(key, cookie);
            assert.equal(value, "");
            assert.equal(opts.path, "/beta");
            assert.equal(opts.maxAge, 0);
            effects.push("clear");
          },
        }),
      },
      "next/navigation": {
        redirect: (path) => {
          effects.push(path);
          throw new Error("redirected");
        },
      },
      "@/lib/platform/company-welcome": welcome,
      "@/lib/platform/company-setup": {
        cleanText: (value) => value?.trim() ?? "",
        normalizeCompanySlug: slug.normalizeCompanySlug,
        createCompanyWorkspaceWithInvitation: async (input) => {
          assert.equal(input.adminEmail, invite.email);
          assert.equal(input.invitationId, invite.id);
          assert.equal(input.copyCatalog, false);
          return { ok: true, slug: input.slug, invitationSent: false };
        },
      },
      "@/lib/platform/beta-invites": invites,
      "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: "platform" },
      "@/lib/supabase/server": { getServiceSupabase: () => service },
    },
  );
  const form = new FormData();
  form.set("invitation_id", invite.id);
  form.set("admin_name", "Alex Example");
  form.set("company_name", "Forest");
  form.set("slug", "forest");
  const result = await acceptBetaCompanyInvite(null, form);
  assert.match(result.error, /already taken/);
  assert.deepEqual(effects, ["begin_beta_company_onboarding"]);
  form.set("slug", "forest-photo");
  collision = false;
  await assert.rejects(acceptBetaCompanyInvite(null, form), /redirected/);
  assert.deepEqual(effects.slice(-3), [
    "complete_beta_company_onboarding",
    "clear",
    welcome.companySignInPath("unconfirmed"),
  ]);
});

test("only a redeemed beta address can be confirmed for first sign-in with public signup disabled", async () => {
  const profile = {
    adminEmail: invite.email,
    companyName: "Forest Studio",
    slug: "forest-studio",
    adminName: "Alex Example",
    primaryColor: "#204060",
    accentColor: "#456789",
    copyCatalog: false,
  };
  const reserved = {
    ...profile,
    invitationId: invite.id,
    organizationId: "new-studio",
    authProvisioningKey: "a".repeat(64),
  };
  const users = [];
  const checks = [];
  const messages = [];
  let reservation = {
    data: {
      email: invite.email,
      auth_provisioning_key: reserved.authProvisioningKey,
    },
  };
  const service = {
    auth: {
      admin: {
        createUser: async (params) => {
          users.push(params);
          return { data: { user: { id: "owner" } } };
        },
      },
    },
    from(table) {
      if (table === "beta_company_invites")
        return resultQuery(reservation, checks);
      if (table === "business_hours") return resultQuery({});
      assert.equal(table, "organizations");
      return resultQuery({
        data: {
          id: reserved.organizationId,
          name: profile.companyName,
          slug: profile.slug,
        },
      });
    },
    rpc: async () => ({ data: null }),
  };
  const { createCompanyWorkspaceWithInvitation: setup } = loadSource(
    "lib/platform/company-setup.ts",
    {
      crypto,
      "./company-slug": slug,
      "@/lib/auth/email-lookup": { emailHasAccount: assert.fail },
      "@/lib/email/resend": {
        sendEmail: async (message) => {
          messages.push(message);
          return { ok: true };
        },
      },
      "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: "platform" },
      "@/lib/platform/company-welcome": welcome,
      "@/lib/supabase/server": { getServiceSupabase: () => service },
    },
    { process: { env: { NEXT_PUBLIC_APP_URL: site } } },
  );
  for (const change of [
    { adminEmail: "someone-else@studio.test" },
    { invitationId: undefined },
    { organizationId: undefined },
    { authProvisioningKey: undefined },
    { authProvisioningKey: "b".repeat(64) },
  ]) {
    assert.equal((await setup({ ...reserved, ...change })).ok, false);
  }
  const original = reservation;
  for (const unavailable of [
    { data: null },
    { ...original, error: { message: "offline" } },
  ]) {
    reservation = unavailable;
    assert.equal((await setup(reserved)).ok, false);
  }
  assert.equal(users.length, 0);
  assert.equal(messages.length, 0);
  reservation = original;
  checks.length = 0;
  assert.equal((await setup(reserved)).ok, true);
  assert.deepEqual(checks.slice(1, 6), [
    ["eq", "id", invite.id],
    ["eq", "organization_id", reserved.organizationId],
    ["eq", "status", "provisioning"],
    ["is", "revoked_at", null],
    ["is", "consumed_at", null],
  ]);
  assert.equal(checks[6][0], "gt");
  assert.equal(checks[6][1], "provisioning_deadline");
  assert.ok(!JSON.stringify(checks).includes(reserved.authProvisioningKey));
  assert.equal(users.length, 1);
  assert.equal(users[0].email, invite.email);
  assert.equal(users[0].email_confirm, true);
  assert.equal(users[0].password, undefined);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].html.includes('href="' + site + '/beta/help"'));
  assert.ok(messages[0].text.endsWith(site + "/beta/help"));
  assert.ok(
    !JSON.stringify(messages[0]).includes(reserved.authProvisioningKey),
  );
  assert.equal(
    users[0].user_metadata.beta_provisioning_key,
    reserved.authProvisioningKey,
  );

  // An administrator typing an address alone is not email verification.
  service.from = (table) => {
    if (table === "business_hours") return resultQuery({});
    assert.equal(table, "organizations");
    return {
      select: () => resultQuery({ data: null }),
      insert: (values) => resultQuery({ data: values }),
    };
  };
  assert.equal((await setup(profile)).ok, true);
  assert.equal(users[1].email_confirm, false);
  assert.equal(users[1].user_metadata.beta_provisioning_key, undefined);
  assert.equal(messages.length, 2);
  assert.doesNotMatch(JSON.stringify(messages[1]), /\/beta\/help/);
});

test("company magic links and account routing stay on the public site behind the marketing proxy", async () => {
  const next = "/admin/settings/business?welcome=1";
  const service = {
    auth: {
      exchangeCodeForSession: async () => ({ error: null }),
      getUser: async () => ({ data: { user: { id: "owner" } } }),
    },
    from: (table) =>
      resultQuery({
        data:
          table === "profiles"
            ? { role: "admin", organization_id: "studio", archived_at: null }
            : [{ role: "owner", organization_id: "studio" }],
      }),
  };
  const dependencies = {
    ...proxy,
    "@/lib/auth/account-destination": destinations,
    "@/lib/auth/email-return": { clearEmailReturn: async () => {} },
    "@/lib/auth/session-error": { isMissingSessionError: () => true },
    "@/lib/supabase/server": {
      getServerSupabase: async () => service,
      getServiceSupabase: () => service,
    },
  };
  const callback = loadSource("app/auth/callback/route.ts", dependencies);
  const continuation = loadSource("app/auth/continue/route.ts", dependencies);
  const request = (path) =>
    new Request(upstream + path + "?next=" + encodeURIComponent(next));
  const confirm = request("/auth/callback");
  const success = await callback.GET(
    new Request(confirm.url + "&code=fixture"),
  );
  assert.equal(success.headers.get("location"), site + next);
  const expired = await callback.GET(confirm);
  assert.equal(
    expired.headers.get("location"),
    site + welcome.companySignInPath("retry"),
  );
  const other = await callback.GET(
    new Request(upstream + "/auth/callback?next=/portal"),
  );
  assert.ok(
    other.headers
      .get("location")
      .startsWith(site + "/auth/sign-in?error=expired"),
  );
  const destination = await continuation.GET(request("/auth/continue"));
  assert.equal(destination.headers.get("location"), site + next);
  service.auth.getUser = async () => ({ data: { user: null } });
  const signedOut = await continuation.GET(request("/auth/continue"));
  assert.ok(
    signedOut.headers.get("location").startsWith(site + "/auth/sign-in"),
  );
});
