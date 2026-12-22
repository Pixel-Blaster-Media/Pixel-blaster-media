// Local application test host. Exercise the server actions, review projection,
// templates, request handlers and worker. No network or real mail credentials.
import { compileFunction } from "node:vm";
import { createRequire } from "node:module";
import { randomUUID as uid } from "node:crypto";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import ts from "typescript";

const actions = "app/admin/bookings/[id]/actions.ts";
const ast = ts.createSourceFile(actions, readFileSync(actions, "utf8"), ts.ScriptTarget.Latest, true);
const mocks = {
  "server-only": "",
  "@/lib/integrations/quickbooks/invoice": `
   export async function requestInvoiceForBooking(org,id) {
    fixture.billingCalls.push([org,id]);
    if (fixture.onRequestInvoice) return fixture.onRequestInvoice();
    return false;
   }
   export function createInvoiceForBooking(){
     if(fixture.offlineBilling) return {ok:false,error:"QuickBooks is not connected."};
     throw Error("Billing disabled")
   }
   export function adoptInvoiceForBooking(){throw Error("Billing disabled")}
   export function previewInvoiceForBooking(){throw Error("Billing disabled")}
  `,
  "@/lib/supabase/server":
    "export const getServerSupabase=async()=>fixture.db,getServiceSupabase=()=>fixture.db;",
  "@/lib/auth/current-user": "export const getCurrentUserResult=async()=>fixture.auth;",
  "@/lib/media/finals/production": "export const createProductionFinalsRuntime=async()=>fixture.runtime();",
  "@/lib/media/photo-studio/gallery-r2":
    "export const galleryCopyConfigured=()=>true,getGalleryCopyRuntime=()=>({list:async()=>fixture.copies});",
  "@/lib/email/resend":
    'import {prepareDeliveryEmail as prepare} from "./lib/email/resend.ts"; export const sendEmail=async m=>fixture.send(m); export async function prepareDeliveryEmail(org,settings){return await prepare(org,settings)?sendEmail:null;}',
  "@/lib/integrations/credentials":
    "export const getCredential=async(provider,key,env,org)=>org===fixture.admin.organizationId?fixture.mailKey:null; export const getCredentialStrict=(...args)=>fixture.credential(...args);",
  "@/lib/email/settings":
    "export const getOrganizationEmailSettings=async()=>({invoiceTiming:fixture.timing,fromName:'Test studio'}),formatFromAddress=v=>v;",
  "@/lib/notifications/push": "export const sendPushToProfile=async(o,p,m)=>fixture.alerts.push({o,p,m});",
  "@/lib/auth/require-admin": "export class AdminAccessError extends Error {} export const requireAdmin=async()=>fixture.admin;",
  "@/lib/booking/availability":
    "export const BUSINESS_TZ='America/Toronto',businessDateTimeLocalToUtc=()=>{};",
  "next/cache": "export function revalidatePath(){}",
};
for (const node of ast.statements) {
  if (!ts.isImportDeclaration(node) || !node.importClause || node.importClause.isTypeOnly) continue;
  const name = node.moduleSpecifier.text;
  if (
    name === "@/lib/integrations/iguide/setup" ||
    name === "@/lib/auth/admin-action-context" ||
    name in mocks ||
    name === "@/lib/email/templates" ||
    name === "node:crypto"
  )
    continue;
  const bindings = node.importClause.namedBindings;
  if (bindings && ts.isNamedImports(bindings))
    mocks[name] = bindings.elements
      .filter((n) => !n.isTypeOnly)
      .map(
        (n) =>
          "export function " + (n.propertyName ?? n.name).text + '(){throw Error("Unexpected side effect")}',
      )
      .join("\n");
}
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
 export {runWithVerifiedAdminActionContext} from "./lib/auth/admin-action-context";
 export {createDeliveryInvoice,sendDeliveryReadyEmail,manageScheduledDelivery,sendTestDeliveryEmail} from "./${actions}";
 export * from "./lib/listing-workflow/review";
 export * from "./lib/listing-workflow/queue";
 export * as additions from "./app/api/admin/listing-photos/[bookingId]/route";
 export * as listing from "./lib/booking/listing-edits";
 export * as proof from "./app/api/listing-proof/[bookingId]/route";
 export {downloadIGuidePhotos} from "./lib/booking/iguide-download";
 export {downloadReport} from "./lib/booking/iguide-report-download";
 export * as route from "./app/api/bookings/[bookingId]/workspace/route";`,
  },
  platform: "node",
  bundle: true,
  format: "cjs",
  write: false,
  external: ["sharp"],
  plugins: [
    {
      name: "test-transport",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(mocks, args.path) &&
          (args.importer.endsWith(actions) ||
            [
              "server-only",
              "@/lib/supabase/server",
              "@/lib/email/resend",
              "@/lib/integrations/credentials",
              "@/lib/email/settings",
              "@/lib/notifications/push",
              "@/lib/auth/current-user",
              "@/lib/auth/require-admin",
              "@/lib/media/finals/production",
              "@/lib/media/photo-studio/gallery-r2",
              "@/lib/booking/availability",
            ].includes(args.path))
            ? { path: args.path, namespace: "mock" }
            : null,
        );
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents: mocks[a.path],
          resolveDir: process.cwd(),
        }));
      },
    },
  ],
});
const load = compileFunction(bundle.outputFiles[0].text, [
  "module",
  "require",
  "process",
  "fetch",
  "fixture",
]);

export function workflowFixture(
  scope = { organizationId: uid(), bookingId: uid(), propertyId: uid() },
  actorId = uid(),
) {
  const { organizationId: org, bookingId: id, propertyId: property } = scope;
  const owner = uid(),
    release = uid();
  const ownerProfile = {
    id: owner,
    organization_id: org,
    full_name: "Alex",
    email: "alex@example.invalid",
    archived_at: null,
    delivery_cc_emails: [],
  };
  const admin = {
    verifiedIdentity: { id: actorId, email: "operator@example.invalid" },
    userId: actorId,
    organizationId: org,
    email: "studio@example.invalid",
  };
  const booking = {
    id,
    organization_id: org,
    property_id: property,
    owner_id: owner,
    status: "editing",
    unit_number: "3",
    iguide_id: null,
    iguide_portal_id: null,
    allow_staging_requests: true,
    realtor_media_access: "download",
    lifecycle_version: 8,
    quickbooks_invoice_id: null,
    quickbooks_invoice_status: null,
    quickbooks_invoice_url: "https://app.qbo.intuit.com/app/invoice?txnId=24&realmId=12",
    services: ["residential_photography"],
    add_ons: [],
    profiles: ownerProfile,
    properties: {
      id: property,
      organization_id: org,
      owner_id: owner,
      street_address: "44 Sample Road",
      city: "Burlington",
    },
  };
  const state = {
    versions: [],
    complete: true,
    release: { id: release, revision_number: 1 },
    items: [{ id: uid() }, { id: uid() }, { id: uid() }],
    packages: [
      { id: uid(), package_type: "full_res_zip" },
      { id: uid(), package_type: "mls_zip" },
    ],
  };
  const tables = {
    bookings: [booking],
    booking_listing_photos: [],
    booking_lightroom_jobs: [],
    booking_fotello_sessions: [],
    properties: [{ ...booking.properties, archived_at: null }],
    profiles: [ownerProfile, { id: actorId, organization_id: org, archived_at: null, email: admin.email }],
    organization_members: [{ profile_id: actorId, organization_id: org, role: "owner" }],
    catalog_items: [],
    integration_jobs: [],
    iguide_jobs: [],
    listing_websites: [],
    deliverables: [],
    listing_gallery_layouts: [],
    listing_preferences: [],
    listing_delivery_jobs: [],
    listing_photo_feedback: [],
    listing_activity: [],
    booking_notifications: [],
    listing_staging_requests: [],
  };
  const sent = [],
    alerts = [];
  const scopeKeys = { organization_id: org, owner_id: owner, booking_id: id, property_id: property };
  const db = {
    async rpc(name, args) {
      if (name === "release_listing_downloads") {
        const job = tables.listing_delivery_jobs[0];
        if (
          !job?.release_downloads ||
          job.id !== args.p_job ||
          org !== args.p_org ||
          job.fingerprint !== args.p_fingerprint ||
          booking.lifecycle_version !== args.p_version ||
          booking.realtor_media_access !== "view" ||
          job.state !== "sending" ||
          fixture.preventRelease
        )
          return { data: false, error: null };
        booking.realtor_media_access = "download";
        booking.lifecycle_version++;
        fixture.onRelease?.();
        return { data: true, error: null };
      }
      if (name === "booking_email_routes") {
        if (args.p_org !== org || args.p_booking !== id) throw Error("Invalid scope");
        return { data: fixture.routes, error: null };
      }
      if (name === "listing_watch_batch")
        return { data: [{ booking_id: id, organization_id: org, admin_id: actorId }] };
      throw Error(name);
    },
    from(t) {
      const rows = tables[t];
      if (!rows) throw Error(t);
      const filters = [];
      let adding,
        patch,
        upsert,
        one = false,
        limit = Infinity;
      const query = {
        select() {
          return query;
        },
        order() {
          return query;
        },
        abortSignal() {
          return query;
        },
        limit(n) {
          limit = n;
          return query;
        },
        eq(k, v) {
          filters.push((row) => row[k] === v);
          return query;
        },
        match(m) {
          Object.entries(m).forEach(([k, v]) => query.eq(k, v));
          return query;
        },
        neq(k, v) {
          filters.push((r) => r[k] !== v);
          return query;
        },
        not(k, op, v) {
          return query.neq(k, v);
        },
        is(k, v) {
          return query.eq(k, v);
        },
        or() {
          filters.push((r) => r.status !== "open");
          return query;
        },
        lt(k, v) {
          filters.push((r) => r[k] < v);
          return query;
        },
        lte(k, v) {
          filters.push((r) => r[k] <= v);
          return query;
        },
        in(k, values) {
          filters.push((r) => values.includes(r[k]));
          return query;
        },
        returns() {
          return query;
        },
        maybeSingle() {
          one = true;
          return query;
        },
        single() {
          return query.maybeSingle();
        },
        insert(row) {
          adding = row;
          return query;
        },
        update(row) {
          patch = row;
          return query;
        },
        upsert(row) {
          upsert = row;
          return query;
        },
        then(resolve) {
          let result = rows.filter((row) => filters.every((f) => f(row))).slice(0, limit);
          const approval = adding ?? (result.length ? patch : null);
          if (
            t === "listing_delivery_jobs" &&
            approval?.id &&
            approval.release_downloads &&
            booking.realtor_media_access === "download" &&
            (!adding || !rows.length)
          ) {
            booking.realtor_media_access = "view";
            approval.booking_version = ++booking.lifecycle_version;
          }
          if (adding) {
            if (
              (t === "listing_delivery_jobs" && rows.length) ||
              (t === "booking_listing_photos" && rows.some(r => r.organization_id === adding.organization_id && r.booking_id === adding.booking_id)) ||
              (t === "listing_activity" && adding.dedupe && rows.some((r) => r.dedupe === adding.dedupe))
            )
              return resolve({ data: null, error: { code: "23505" } });
            const created = { revision: uid(), updated_at: new Date().toISOString(), ...adding };
            rows.push(created);
            result = [created];
          }
          if (patch) for (const r of result) Object.assign(r, patch);
          if (t === "booking_notifications" && upsert) {
            fixture.receipts++;
            if (fixture.notificationError) return resolve({ data: null, error: fixture.notificationError });
          }
          if (upsert) {
            if (Array.isArray(upsert)) rows.push(...upsert);
            else if (rows[0]) Object.assign(rows[0], upsert);
            else rows.push(upsert);
          }
          const data = one ? (result[0] ?? null) : result;
          resolve({ data: structuredClone(data), error: null });
        },
      };
      return query;
    },
  };
  const origin = "https://example.invalid";
  const fixture = {
    booking,
    owner,
    admin,
    db,
    scopeKeys,
    tables,
    sent,
    alerts,
    release,
    state,
    timing: "on_delivery",
    mailKey: "fake-resend-key",
    receipts: 0,
    billingCalls: [],
    auth: { kind: "active", profile: { userId: owner, role: "realtor", organizationId: org } },
    runtime: () => ({ db: { rpc: async () => ({ data: state, error: null }) } }),
    copies: [],
    send(m) {
      sent.push(m);
      return { ok: true };
    },
  };
  const mod = { exports: {} };
  const env = {
    NEXT_PUBLIC_APP_URL: origin,
    EMAIL_FROM: "studio@example.invalid",
    CRON_SECRET: "z".repeat(48),
    LISTING_DELIVERY_AUTOMATION: "true",
  };
  load(
    mod,
    createRequire(import.meta.url),
    { env },
    (...args) => {
      if (fixture.fetch) return fixture.fetch(...args);
      throw Error("No network");
    },
    fixture,
  );
  const api = mod.exports;
  const read = () => api.reviewDelivery(org, id, actorId);
  const approve = async (when = "", cc = "", options = {}) => {
    const { review: r, job } = await read();
    return api.sendDeliveryReadyEmail(id, cc, {
      fingerprint: r.fingerprint,
      previousId: job?.id ?? null,
      when,
      confirmed: true,
      photosConfirmed: true,
      ...options,
    });
  };
  const route = (query = "", body, source = origin) => {
    const method = body ? "POST" : "GET";
    return api.route[method](
      new Request(origin + "/api/bookings/" + id + "/workspace" + query, {
        method,
        headers: { "content-type": "application/json", origin: source },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { params: Promise.resolve({ bookingId: id }) },
    );
  };
  return Object.assign(fixture, {
    read,
    approve,
    api,
    route,
    env,
    job: () => tables.listing_delivery_jobs[0],
    tick: (
      invoice = async () => {
        throw Error("Unexpected billing");
      },
    ) => api.tick(invoice, Date.now() + 10000),
  });
}

// An imported iGUIDE with no setup address, a separately uploaded reel and
// an offline accounting connection. All data and destinations are synthetic.
export function bundledShoot() {
  const f = workflowFixture();
  f.runtime = () => null;
  Object.assign(f.booking, {
    services: ["social_media_special"],
    iguide_id: "sample_road",
    iguide_portal_id: uid(),
    lifecycle_version: 7,
    quickbooks_invoice_url: null,
  });
  f.tables.catalog_items.push({
    organization_id: f.booking.organization_id,
    slug: "social_media_special",
    is_aerial: true,
    is_photo: true,
    is_iguide: true,
    is_video: true,
  });
  const url = "https://youriguide.com/sample_road/";
  const metadata = {
    alias: "sample_road",
    portal_id: f.booking.iguide_portal_id,
    photo_source: "gallery",
    image_urls: Array.from({ length: 75 }, (_, i) => url + "photo" + i + ".jpg"),
    pdf_imperial: url + "doc/floor_imperial.pdf",
    pdf_metric: url + "doc/floor_metric.pdf",
    jpg_imperial: [1, 2, 3].map((n) => ({ url: url + "doc/floor_" + n + ".jpg" })),
    unbranded_url: url + "unbranded",
  };
  for (const type of ["virtual_tour", "floor_plan", "photo_gallery"])
    f.tables.deliverables.push({
      ...f.scopeKeys,
      id: uid(),
      type,
      source: "iguide",
      url,
      ready_at: "2026",
      metadata,
    });
  f.tables.deliverables.push({
    ...f.scopeKeys,
    id: uid(),
    type: "video",
    source: "manual",
    url: "https://example.invalid/reel",
    ready_at: "2026",
    metadata: { delivery_label: "Social reel" },
  });
  f.offlineBilling = true;
  f.onRequestInvoice = () => {
    if (f.booking.quickbooks_invoice_status === null) {
      f.booking.quickbooks_invoice_status = "billing_pending";
      f.booking.lifecycle_version++;
    }
    return true;
  };
  return f;
}
