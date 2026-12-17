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
        assert.equal(init.headers["X-Plntr-App-Token"], "app_token_fixture");
        assert.equal(init.headers["X-Plntr-App-Id"], "app_id_fixture");
        return response(url);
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
