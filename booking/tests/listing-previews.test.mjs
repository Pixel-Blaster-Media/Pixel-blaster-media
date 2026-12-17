import { test } from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import {
  stagingArchive,
  stagingRequest,
  stagingInstructions,
} from "../lib/media/photo-studio/iguide-staging.ts";
import { planDocuments } from "../lib/booking/plan-preview.ts";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const { listingMedia } = require("../lib/booking/listing-media.ts");
const { realtorMedia } = require("../lib/booking/realtor-media.ts");
const alias = "sample_home";
const booking = {
  id: "sample",
  iguide_id: alias,
  iguide_portal_id: "igEXAMPLE",
  status: "delivered",
};
const url = "https://youriguide.com/sample_home/";
const pdf = url + "doc/floorplan_imperial_en.pdf";
const metric = url + "doc/floorplan_metric_en.pdf";
const row = {
  source: "iguide",
  type: "virtual_tour",
  booking_id: booking.id,
  ready_at: "2026-01-01",
  metadata: { alias },
  url,
};
const proxy = "/api/iguide/download?url=";
const embed = "https://youriguide.com/embed/sample_home/";

test("the embedded player belongs to the current released iGUIDE only", () => {
  assert.equal(listingMedia([row], booking).tourEmbed, embed);
  for (const change of [
    { ready_at: null },
    { url: "https://other.test/sample_home/" },
    { url: "https://youriguide.com/another_home/" },
    { metadata: { alias, portal_id: "igOTHER" } },
    { metadata: { alias, manual_entry: true } },
    { source: "manual" },
    { source: "fotello" },
    { type: "photo_gallery" },
  ])
    assert.equal(listingMedia([{ ...row, ...change }], booking).tourEmbed, null);
  assert.equal(listingMedia([row], { ...booking, iguide_id: "another_home" }).tourEmbed, null);
});

test("the floor viewer only fetches an approved document path through the booking site", () => {
  const input = [
    pdf,
    proxy + encodeURIComponent(pdf),
    metric,
    "https://someone.test/" + pdf,
    pdf.replace("youriguide.com", "youriguide.com.evil.test"),
    pdf.replace("https://", "https://user@"),
    pdf + "?accessToken=secret",
    pdf + "#other",
    url + "doc/other.pdf",
    proxy + "%invalid",
    proxy + encodeURIComponent("https://unknown.test/abc/doc/floorplan_metric_en.pdf"),
    "/api/other",
    "javascript:alert(1)",
  ];
  assert.deepEqual(planDocuments(input.map((url) => ({ url, label: "Plan" }))), [
    { label: "Feet", url: proxy + encodeURIComponent(pdf) },
    { label: "Metres", url: proxy + encodeURIComponent(metric) },
  ]);
});

test("view-only realtor gets the player without any original documents", () => {
  const rows = [
    row,
    { ...row, type: "floor_plan", metadata: { alias, pdf_imperial: pdf, pdf_metric: metric } },
  ];
  const view = realtorMedia(rows, { ...booking, realtor_media_access: "view" }, [], null);
  assert.equal(view.embed, embed);
  assert.doesNotMatch(JSON.stringify(view), /\.pdf|floorplan_|\/api\/iguide\/download/);
  const full = realtorMedia(rows, { ...booking, realtor_media_access: "download" }, [], null);
  assert.equal(planDocuments(full.pdfs).length, 2);
  assert.equal(realtorMedia(rows, { ...booking, status: "cancelled" }, [], null).embed, null);
});

const first = { id: "a".repeat(32), name: "007.jpg", url: "https://never-fetch.test/" };
const second = { id: "b".repeat(32), name: "002.jpg", url: first.url };
const plan = { room: "Living room", style: "Japandi", declutter: false };
const signal = new AbortController().signal;
function image(name, status = 200) {
  return new Response(new Uint8Array([255, 216, 255, 217]), {
    headers: {
      "content-type": "image/jpeg",
      "content-disposition": 'attachment; filename="' + name + '"',
    },
    status,
  });
}
test("a room ZIP uses the visible numbers, click order and same-origin authorization", async (t) => {
  const angles = [first, second];
  let i = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "/api/bookings/booking/iguide-photos?single=" + angles[i].id);
    assert.equal(opts.mode, "same-origin");
    assert.equal(opts.redirect, "error");
    return image(angles[i++].name);
  });
  const archive = unzipSync(await stagingArchive("booking", angles, plan, signal));
  assert.deepEqual(Object.keys(archive), ["instructions.txt", "007.jpg", "002.jpg"]);
  const instructions = strFromU8(archive["instructions.txt"]);
  assert.match(instructions, /Reference photo · 007.jpg/);
  assert.match(instructions, /Japandi/);
  assert.doesNotMatch(instructions, /https|never-fetch/);
  assert.doesNotMatch(
    stagingInstructions(["002.jpg"], { ...plan, declutter: true }),
    /Japandi|Virtual staging/,
  );
});

test("duplicate, missing, renumbered and oversized selections cannot export an incorrect ZIP", async (t) => {
  const result = t.mock.method(globalThis, "fetch", async () => image("001.jpg"));
  for (const angles of [
    [],
    [first, first],
    [{ ...first, name: "../007.jpg" }],
    [{ ...first, id: "not-a-key" }],
    Array.from({ length: 6 }, (_, i) => ({
      ...first,
      id: String(i).repeat(32),
      name: "00" + i + ".jpg",
    })),
  ])
    await assert.rejects(stagingArchive("booking", angles, plan, signal));
  assert.equal(result.mock.callCount(), 0);
  await assert.rejects(stagingArchive("booking", [first], plan, signal));
  result.mock.mockImplementation(async () => image("007.jpg", 409));
  await assert.rejects(stagingArchive("booking", [first], plan, signal));
});

test("staging requests allow only a recognized room and style", () => {
  assert.equal(stagingRequest("Bedroom · Coastal").note, "Virtual staging · Bedroom · Coastal");
  for (const item of [
    null,
    "Bedroom · Other",
    "Other · Coastal",
    "Bedroom · Coastal · extra",
    ["Bedroom", "Coastal"],
  ])
    assert.equal(stagingRequest(item), null);
});
