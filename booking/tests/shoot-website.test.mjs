import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./helpers/source-module.mjs";

const require = createRequire(import.meta.url);
require("tsx/cjs");

test("a linked listing website selects this shoot, ignores replaced tours and never uses Fotello proofs", async () => {
  const parent = { organization_id: "studio", owner_id: "agent" };
  const scope = { ...parent, property_id: "one-house" };
  const current = "https://example.invalid/current.jpg";
  const photo = { ...scope, source: "manual", type: "photo_gallery", booking_id: "second", url: current };
  const tables = {
    listing_websites: [
      { ...scope, slug: "test-house", booking_id: "second", is_published: true, gallery_image_urls: null },
    ],
    properties: [{ ...parent, id: "one-house" }],
    bookings: [{ ...scope, id: "second", iguide_id: "today", iguide_portal_id: "igToday" }],
    deliverables: [
      { ...photo, booking_id: "first", url: "https://example.invalid/old.jpg" },
      {
        ...photo,
        source: "iguide",
        url: "https://youriguide.com/replaced/then.jpg",
        metadata: { portal_id: "igOld" },
      },
      { ...photo, source: "fotello", url: "https://example.invalid/proof.jpg" },
      photo,
    ],
  };
  const db = {
    from(name) {
      let rows = tables[name];
      return {
        select() {
          return this;
        },
        eq(k, v) {
          rows = rows.filter((row) => row[k] === v);
          return this;
        },
        not() {
          return this;
        },
        order() {
          return this;
        },
        returns() {
          return { data: rows };
        },
        maybeSingle() {
          return { data: rows[0] };
        },
        single() {
          return this.maybeSingle();
        },
      };
    },
  };
  const includes = [
    "booking/delivery-links",
    "booking/media-images",
    "booking/videos",
    "booking/listing-media",
    "integrations/iguide/parse-id",
    "booking/listing-tenant-boundary",
  ];
  const page = loadSource("app/listings/[slug]/page.tsx", {
    ...Object.fromEntries(includes.map((name) => ["@/lib/" + name, require("../lib/" + name + ".ts")])),
    "next/navigation": {},
    "react/jsx-runtime": require("react/jsx-runtime"),
    "@/lib/supabase/server": { getServiceSupabase: () => db },
  });
  const result = await page.generateMetadata({ params: Promise.resolve({ slug: "test-house" }) });
  assert.equal(result.openGraph.images[0].url, current);
});
