import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { loadSource, resultQuery } from "./helpers/source-module.mjs";

const require = createRequire(import.meta.url);
const lib = "lib/integrations/iguide/";
const bounded = loadSource(
  lib + "bounded-media.ts",
  { "node:async_hooks": { AsyncLocalStorage } },
  { AbortSignal },
);
const scope = { organizationId: "studio" };
const portalId = "igFIXTURE";
function portalClient(response) {
  return loadSource(
    lib + "portal-client.ts",
    {
      "./bounded-media": bounded,
      "@aws-sdk/client-s3": {},
      "@/lib/integrations/credentials": {
        getCredential: async (_, field, _env, org) => {
          assert.equal(org, scope.organizationId);
          return field + "_fixture";
        },
      },
    },
    {
      AbortSignal,
      TextDecoder,
      async fetch(url, init) {
        assert.equal(init.redirect, "error");
        assert.equal(init.headers["Accept-Encoding"], "identity");
        if (new URL(url).origin === "https://manage.youriguide.com") {
          assert.equal(init.headers["X-Plntr-App-Token"], "app_token_fixture");
          assert.equal(init.headers["X-Plntr-App-Id"], "app_id_fixture");
        } else {
          assert.equal(new URL(url).origin, "https://youriguide.com");
          assert.equal(init.credentials, "omit");
          assert.ok(!Object.keys(init.headers).some((k) => /plntr|token|cookie|auth/i.test(k)));
        }
        return response(url, init);
      },
    },
  );
}

test("fetch-decoded Portal JSON may have a different wire length, binary delivery remains strict", async () => {
  const data = {
    languages: {
      en: { pdfImperial: "https://youriguide.com/house/doc/floorplan_imperial_en.pdf" },
    },
  };
  const decoded = JSON.stringify(data);
  const encoded = gzipSync(decoded);
  assert.notEqual(encoded.length, Buffer.byteLength(decoded));
  // Node fetch decompresses the stream but keeps the original response headers.
  const body = () =>
    new Response(decoded, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        "Content-Length": String(encoded.length),
      },
    });
  const client = portalClient((url) => {
    assert.equal(url, "https://manage.youriguide.com/api/v1/iguides/igFIXTURE/asset-urls");
    return body();
  });
  const saved = await client.getAssetUrls(portalId, scope);
  assert.equal(saved.ok, true);
  assert.equal(saved.data.languages.en.pdfImperial, data.languages.en.pdfImperial);
  const limits = { maxBytes: 512, signal: AbortSignal.timeout(2000) };
  await assert.rejects(bounded.readProviderBytes(body(), limits), /encoding/);
  for (const [encoding, type] of [
    ["gzip", "image/jpeg"],
    ["unknown", "application/json"],
  ]) {
    await assert.rejects(
      bounded.readProviderBytes(
        new Response("hello", {
          headers: { "content-type": type, "content-encoding": encoding },
        }),
        { ...limits, decodedJson: true },
      ),
      /encoding/,
    );
  }
  const oversized = new Response("a".repeat(513), {
    headers: {
      "content-type": "application/json",
      "content-encoding": "br",
      "content-length": "10",
    },
  });
  await assert.rejects(
    bounded.readProviderBytes(oversized, { ...limits, decodedJson: true }),
    /size limit/,
  );
  const mismatch = new Response("{}", { headers: { "content-length": "25" } });
  await assert.rejects(
    bounded.readProviderBytes(mismatch, { ...limits, decodedJson: true }),
    /mismatch/,
  );
  const denied = portalClient(() => new Response(null, { status: 403 }));
  assert.equal((await denied.getAssetUrls(portalId, scope)).status, 403);
});

test("only the matching Portal record may provide the missing published alias", async () => {
  for (const [data, expected] of [
    [{ id: portalId, alias: "sample_home" }, "sample_home"],
    [{ id: "igOTHER", alias: "sample_home" }, null],
    [{ id: portalId, alias: "unpublished", views: [{ isDefault: true, isLocked: true }] }, null],
    [{ id: portalId, alias: "../invalid" }, null],
  ]) {
    const client = portalClient((url) => {
      assert.equal(url, "https://manage.youriguide.com/api/v1/iguides/igFIXTURE");
      return Response.json(data);
    });
    assert.equal(await client.getPublishedAlias(portalId, scope), expected);
  }
});

test("only the live, public default view's ordered photos can be used for Portal recovery", async () => {
  const alias = "sample_home";
  const api = "https://manage.youriguide.com/api/v1/";
  const root = "https://youriguide.com/" + alias + "/";
  const selected = { id: "vFIXTURE", isDefault: true, expiresAt: "2099-01-02T00:00:00Z" };
  const a = { name: "2MPC9G66HF1G.jpg" }, b = { name: "2MPCAI3U37ZH.jpg" };
  const upload = { name: "UNLISTED1234.jpg" };
  const job = { id: portalId, alias, views: [selected], images: [a, b, upload] };
  const published = { ...selected, iguide: { id: portalId, alias }, images: [b, a, b] };
  const requests = [];
  let tour = job, view = published, state = "ready", mime = "image/jpeg";
  const client = portalClient((url, init) => {
    requests.push([init.method ?? "GET", url]);
    if (url === api + "iguides/" + portalId) return Response.json(tour);
    if (url === api + "views/" + selected.id) return Response.json(view);
    if (url === root + "data/status") return Response.json({ status: state });
    if (init.method === "HEAD") return new Response(null, { headers: { "Content-Type": mime } });
    throw new Error("unexpected fetch");
  });
  const read = () => client.getPublishedGallery(portalId, alias, scope);
  assert.deepEqual([...(await read())], [root + "f/" + b.name, root + "f/" + a.name]);
  assert.deepEqual(requests, [
    ["GET", api + "iguides/" + portalId],
    ["GET", api + "views/" + selected.id],
    ["GET", root + "data/status"],
    ["HEAD", root + "f/" + b.name],
    ["HEAD", root + "f/" + a.name],
  ]);
  requests.length = 0;
  for (const change of [
    { id: "igUNRELATED" }, { alias: "another_home" }, { views: [] },
    { views: [selected, selected] }, { views: [{ ...selected, isLocked: true }] },
    { views: [{ ...selected, id: "v1234/../other" }] }, { images: [a] },
  ]) {
    tour = { ...job, ...change };
    assert.equal((await read()).length, 0);
  }
  tour = job;
  for (const change of [
    { isDefault: false }, { id: "vOTHER" }, { isLocked: true }, { isProtected: true },
    { viewers: ["restricted"] }, { expiresAt: "2001-01-01" }, { expiresAt: "invalid" },
    { iguide: { id: "igOTHER", alias } }, { iguide: { id: portalId, alias: "other" } },
    { images: null }, { images: [] }, { images: [a, { name: "UNKNOWN12345.jpg" }] },
  ]) {
    view = { ...published, ...change };
    assert.equal((await read()).length, 0);
  }
  for (const name of ["../photo.jpg", "a.jpg?token=secret", "https://example.org/1.jpg", "embed_preview.jpg"]) {
    const images = [a, { name }];
    tour = { ...job, images };
    view = { ...published, images };
    assert.equal((await read()).length, 0);
  }
  assert.ok(requests.every(([, url]) => url.startsWith(api)));
  tour = job;
  view = published;
  state = "locked";
  assert.equal((await read()).length, 0);
  assert.ok(requests.every(([method]) => method === "GET"));
  state = "ready";
  mime = "text/html";
  assert.equal((await read()).length, 0);
});

test("the admin sidebar opens a studio-scoped shoot directory with event review disabled", async () => {
  const calls = [];
  const row = {
    id: "shoot",
    status: "confirmed",
    properties: { street_address: "1 Sample Road" },
    iguide_portal_id: portalId,
  };
  const directory = () => null;
  const page = loadSource("app/admin/iguide/page.tsx", {
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next/link": { default: "a" },
    "@/lib/auth/require-admin": { requireAdmin: async () => scope },
    "@/lib/supabase/server": {
      getServerSupabase: async () => ({
        from(table) {
          assert.equal(table, "bookings");
          return resultQuery({ data: [row], error: null }, calls);
        },
      }),
    },
    "./TourDirectory": { default: directory },
    "./LinkEventForm": {},
    "./actions": {},
  });
  const element = await page.default({ searchParams: Promise.resolve({}) });
  const section = element.props.children.find((child) => child?.type === directory);
  assert.ok(
    calls.some(
      ([method, key, value]) =>
        method === "eq" && key === "organization_id" && value === scope.organizationId,
    ),
  );
  assert.equal(section.props.shoots[0].linked, true);
  assert.equal(section.props.shoots[0].address, "1 Sample Road");
  assert.equal(section.props.shoots[0].id, "shoot");
});
