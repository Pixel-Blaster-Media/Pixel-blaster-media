import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource, resultQuery } from "./helpers/source-module.mjs";

const noop = () => null;
const studio = "studio-a";
const auth = {
  "@/lib/auth/require-admin": { requireAdmin: async () => ({ organizationId: studio, userId: "owner" }) },
};
const react = { react: React, "react/jsx-runtime": jsx, "lucide-react": new Proxy({}, { get: () => noop }) };
const { findSettings } = loadSource("app/admin/settings/SettingsDirectory.tsx", {
  ...react,
  "./SettingsHub": { default: noop },
});

async function directory({ platform = false, enabled = false, slug = "north", lifecycle = "active", calendar = true, lr = null } = {}) {
  const tables = {
    organizations: { data: { name: "North", slug, lifecycle_status: lifecycle, primary_color: "#202020", email_from_name: "North" } },
    catalog_items: { count: 1 },
    business_hours: { data: [{ day_of_week: 1 }] },
    google_calendar_connection: { data: calendar ? { id: 1 } : null },
  };
  const queries = {};
  let groups;
  const { default: Page } = loadSource(
    "app/admin/settings/page.tsx",
    {
      ...react,
      ...auth,
      "@/lib/auth/require-platform-admin": { hasPlatformAdminAccess: async () => platform },
      "@/lib/integrations/fotello/access": {
        fotelloStudioMode: (org) => (org === studio && enabled ? "review" : null),
      },
      "@/lib/integrations/lightroom/oauth": {
        connectionConfig: () => lr,
        allowed: (config, admin) => config?.org === admin.organizationId && config.actor === admin.userId,
      },
      "@/lib/supabase/server": {
        getServiceSupabase: () => ({
          from(table) {
            return resultQuery(tables[table], (queries[table] = []));
          },
        }),
      },
      "../AdminPageHeading": {
        default: ({ meta, actions }) =>
          [meta, actions].map((node, i) => React.createElement("div", { key: i }, node)),
      },
      "./business/CopyBookingLinkButton": {
        default: ({ value }) => React.createElement("button", {}, value),
      },
      "./SettingsDirectory": {
        default: (props) => {
          groups = props.groups;
          return null;
        },
      },
    },
    { process: { env: { GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture" } } },
  );
  const html = renderToStaticMarkup(await Page());
  for (const table of Object.keys(tables))
    assert.ok(
      queries[table].some(
        ([method, key, id]) =>
          method === "eq" && key === (table === "organizations" ? "id" : "organization_id") && id === studio,
      ),
      table,
    );
  return {
    html,
    groups,
    links: (query) =>
      Array.from(findSettings(groups, query)).flatMap((g) => Array.from(g.sections, (s) => s.href)),
  };
}

test("studio search exposes the right shortcuts, with secondary tasks hidden until requested", async () => {
  const { links, html } = await directory({ enabled: true });
  assert.match(html, /Everything essential is ready/);
  assert.match(html, /\/book\?org=north/);
  assert.doesNotMatch(html, /setting-attention/);
  assert.equal(links("").length, 13);
  assert.ok(links("").includes("/beta/help"));
  for (const query of ["help", "troubleshooting", "quick start", "beta", "documents"]) {
    assert.deepEqual(links(query), ["/beta/help"]);
  }
  assert.ok(!links("").includes("/admin/settings/business#email"));
  assert.deepEqual(links("   TiMe-Off  "), ["/admin/settings/availability#time-off"]);
  assert.deepEqual(links("À la carte"), ["/admin/settings/pricing#services"]);
  assert.deepEqual(links("app notifications"), ["/admin/settings/preferences#device"]);
  assert.deepEqual(links("invoices"), [
    "/admin/settings/business#billing",
    "/admin/settings/integrations#quickbooks",
  ]);
  assert.deepEqual(links("FOTELLO"), ["/admin/settings/integrations#fotello"]);
  assert.deepEqual(links("unknown xyz"), []);
});

test("a private studio cannot copy or preview a public link before activation", async () => {
  for (const lifecycle of ["onboarding", "suspended", null]) {
    const { html } = await directory({ lifecycle });
    assert.match(html, /Booking page private/);
    assert.doesNotMatch(html, /\/book\?org=|Preview|Everything essential is ready/);
  }
});

test("the editable booking handle only advertises a public address for active studios", () => {
  const { default: Form } = loadSource("app/admin/settings/business/BusinessSettingsForm.tsx", {
    ...react,
    "../SettingsSections": { default: ({ panels }) => panels[0].content },
    "./actions": { saveBusinessSettings: assert.fail },
  });
  const html = (lifecycle_status) => renderToStaticMarkup(React.createElement(Form, {
    organization: { name: "North", slug: "north", lifecycle_status },
  }));
  for (const status of ["onboarding", "suspended", null]) {
    assert.match(html(status), /after activation/);
    assert.doesNotMatch(html(status), /Public booking link|\/book\?org=/);
  }
  assert.match(html("active"), /\/book\?org=north/);
});

test("restricted shortcuts are absent from the data sent to search", async () => {
  const { groups, links } = await directory();
  assert.deepEqual(links("companies"), []);
  assert.deepEqual(links("fotello"), []);
  assert.doesNotMatch(JSON.stringify(groups), /companies|fotello|lightroom/i);
  assert.deepEqual((await directory({ platform: true })).links("companies"), ["/admin/settings/companies"]);
});

test("only the Lightroom operator gets the searchable shortcut with a sign-in fallback", async () => {
  const lr = { org: studio, actor: "owner", testOnly: true, secret: "never-send-this" };
  const { groups, links } = await directory({ lr });
  const target = "/admin/settings/integrations?lightroom=open#lightroom";
  assert.ok(links("").includes(target));
  for (const query of ["Lightroom", "Adobe", "iPad", "picks", "check for edits", "recent imports"]) {
    assert.deepEqual(links(query), [target]);
  }
  assert.doesNotMatch(JSON.stringify(groups), /never-send-this/);
  for (const other of [{ ...lr, actor: "colleague" }, { ...lr, org: "south" }]) {
    assert.doesNotMatch(JSON.stringify((await directory({ lr: other })).groups), /lightroom|never-send-this/i);
  }
  const live = await directory({ lr: { ...lr, testOnly: false }, enabled: true });
  assert.deepEqual(live.links("Lightroom"), [target]);
  assert.deepEqual(live.links("iPad test"), []);
});

test("missing setup leads to the relevant panel without advertising an incomplete booking link", async () => {
  const { html } = await directory({ calendar: false, slug: "" });
  assert.match(html, /2 setup items need/);
  assert.match(html, /integrations#google-calendar/);
  assert.doesNotMatch(html, /Set working hours|Everything essential is ready|\/book\?org=/);
});

test("save hours validates input and upserts just the signed-in studio's selected day", async () => {
  const calls = [],
    revalidated = [];
  let error = null;
  const { saveBusinessHour } = loadSource("app/admin/settings/availability/actions.ts", {
    ...auth,
    "next/cache": { revalidatePath: (p) => revalidated.push(p) },
    "@/lib/booking/availability": {},
    "@/lib/supabase/server": {
      getServiceSupabase: () => ({
        from(table) {
          assert.equal(table, "business_hours");
          return resultQuery({ error }, calls);
        },
      }),
    },
  });
  const data = new FormData();
  data.set("organization_id", "studio-b");
  data.set("start_time", "09:00");
  data.set("end_time", "17:00");
  for (const day of [null, "-1", "7", " "]) {
    if (day !== null) data.set("day_of_week", day);
    assert.equal((await saveBusinessHour(data)).ok, false);
  }
  data.set("day_of_week", "0");
  for (const time of ["09:00:00", "08:59", "12:60", "25:00"]) {
    data.set("end_time", time);
    assert.equal((await saveBusinessHour(data)).ok, false);
  }
  assert.equal(calls.length, 0);
  data.set("end_time", "17:00");
  assert.equal((await saveBusinessHour(data)).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    [
      "upsert",
      {
        organization_id: studio,
        day_of_week: 0,
        start_time: "09:00",
        end_time: "17:00",
        enabled: false,
      },
      { onConflict: "organization_id,day_of_week" },
    ],
  ]);
  data.set("enabled", "on");
  error = { message: "database details" };
  const result = await saveBusinessHour(data);
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.error, /database details/);
  assert.equal(calls[1][1].enabled, true);
  assert.deepEqual(revalidated, ["/admin/settings/availability"]);
});

test("Today preferences report failed writes and refresh both screens only on success", async () => {
  const refreshed = [];
  let saved,
    ok = false;
  const { saveTodayCommandPreferences } = loadSource("app/admin/today/actions.ts", {
    ...auth,
    "next/cache": { revalidatePath: (p) => refreshed.push(p) },
    "@/lib/booking/availability": {},
    "@/lib/booking/internal-shoot-notes-server": {},
    "@/lib/booking/services": {},
    "@/lib/realtors/memory": {},
    "@/lib/supabase/server": {},
    "./preferences": loadSource("app/admin/today/preferences.ts"),
    "@/lib/integrations/credentials": {
      saveCredentials: async (...args) => {
        saved = args;
        return { ok };
      },
    },
  });
  const data = new FormData();
  data.set("show_route_warnings", "on");
  assert.equal((await saveTodayCommandPreferences(data)).ok, false);
  assert.equal(refreshed.length, 0);
  ok = true;
  assert.equal((await saveTodayCommandPreferences(data)).ok, true);
  assert.equal(saved[0], "admin_settings");
  assert.deepEqual(saved.slice(2), ["owner", studio]);
  assert.deepEqual(JSON.parse(saved[1].today_command_preferences), {
    showDeliverables: false,
    showAgentMemory: false,
    showRouteWarnings: true,
    showBookingNotes: false,
    showShootBrief: false,
  });
  assert.ok(refreshed.includes("/admin/today") && refreshed.includes("/admin/settings/preferences"));
});
