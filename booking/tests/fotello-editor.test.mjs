import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DEFAULT_ORGANIZATION_ID } from "../lib/organizations/default.ts";
import { fotelloMode } from "../lib/integrations/fotello/access.ts";
import { suggestBrackets, changeBoundary, describeGroups, reviewGroups } from "../lib/integrations/fotello/brackets.ts";
import {
  canSend,
  defaults,
  fresh,
  groupSizes,
  listingId,
  newBatch,
  validateFile,
} from "../lib/integrations/fotello/editor.ts";
import { runEditor, conflict } from "../lib/integrations/fotello/workflow.ts";
import { fotelloV1 } from "../lib/integrations/fotello/v1.ts";
import { inspectFiles, prepareUpload, putFile, reviewFiles } from "../lib/integrations/fotello/browser.ts";
import { embeddedJpeg } from "../lib/integrations/fotello/preview.ts";
import sharp from "sharp";

const source = (i) => ({
  name: "image" + i + ".ARW",
  hash: i.toString(16).padStart(64, "0"),
  bytes: 1024,
});
const files = [1, 2, 3, 4].map(source);
const draft = { op: "draft", files, groups: [3, 1], settings: defaults };
const name = "Sample Lane";
const send = { op: "send", name, confirmCharges: true };
const listing = "exampleListing001";
const signed =
  "https://storage.googleapis.com/fotello-temp-downloads/photo.jpg?X-Goog-Signature=mock";
function fixture(overrides = {}, options = {}) {
  let data = structuredClone(fresh);
  const calls = [];
  const fotello = {
    async ticket(filename) {
      calls.push(["ticket", filename]);
      return { uploadId: "exposure" + calls.length, url: signed };
    },
    async create(address) {
      calls.push(["create", address]);
      return listing;
    },
    async enhance(id, uploads, settings) {
      calls.push(["enhance", id, uploads, settings]);
      return {
        editId: "edit" + calls.length,
        variantId: "variant" + calls.length,
        status: "pending",
      };
    },
    async poll(id) {
      calls.push(["poll", id]);
      return { status: "completed", variantId: id.replace("edit", "variant") };
    },
    async download(id, variant) {
      calls.push(["download", id, variant]);
      return { counts: { processed: 77, total: 77 }, url: signed };
    },
    ...overrides,
  };
  const call = (body, revision = data.revision) =>
    runEditor(
      {
        current: structuredClone(data),
        legacy: false,
        canEdit: true,
        name,
        fotello,
        ...options,
        async save(expected, s) {
          if (data.revision !== expected) throw conflict();
          const revision = crypto.randomUUID();
          data = { ...structuredClone(s), revision };
          return revision;
        },
      },
      { revision, ...body },
    );
  async function uploaded() {
    await call(draft);
    for (const f of files) {
      const result = await call({ op: "ticket", hash: f.hash });
      assert.equal(result.url, signed);
      const uploadId = data.batch.files.find((x) => x.hash === f.hash).uploadId;
      await call({ op: "uploaded", hash: f.hash, uploadId });
    }
  }
  return { call, uploaded, calls, read: () => data };
}
test("Fotello is opt-in, PBM-only and restricted to active shoots", () => {
  for (const flag of ["", "true", "EDIT", "live"])
    assert.equal(fotelloMode(DEFAULT_ORGANIZATION_ID, "shot", flag), null);
  for (const status of ["cancelled", "requested", "delivered"])
    assert.equal(fotelloMode(DEFAULT_ORGANIZATION_ID, status, "edit"), null);
  assert.equal(fotelloMode("other", "confirmed", "edit"), null);
  for (const mode of ["review", "edit"])
    assert.equal(fotelloMode(DEFAULT_ORGANIZATION_ID, "editing", mode), mode);
});
test("review-only credentials can link, check and unlink without any edits or stored capability", async () => {
  const f = fixture({}, { canEdit: false });
  const res = await f.call({
    op: "link",
    listing: "https://app.fotello.co/dashboard/listings/" + listing + "?tab=photos",
  });
  assert.equal(res.counts.processed, 77);
  assert.equal(res.url, undefined);
  assert.equal((await f.call({ op: "download", listing: "attacker" })).url, signed);
  assert.ok(!JSON.stringify(f.read()).includes("https:"));
  await assert.rejects(f.call(send), /turned off/);
  await f.call({ op: "unlink" });
  await assert.rejects(f.call(draft), /turned off/);
  assert.deepEqual(f.calls, [
    ["download", listing, undefined],
    ["download", listing, undefined],
  ]);
  assert.equal(listingId("https://app.fotello.co/listings/" + listing + "/shared"), listing);
  for (const bad of ["https://evil.test/listings/" + listing, "file:///path", "/../a", ""])
    assert.throws(() => listingId(bad));
});
test("validate and reconstruct the draft without trusting upload receipts, file paths or preference overrides", () => {
  const b = newBatch({
    ...draft,
    files: files.map((f) => ({ ...f, ready: true, uploadId: "forged" })),
    settings: { ...defaults, url: "x" },
  });
  assert.deepEqual(b.files, files);
  assert.deepEqual(b.settings, defaults);
  for (const bad of [
    { groups: [1] },
    { groups: [0, 4] },
    { groups: [4.1] },
    { files: [...files, files[0]] },
    { settings: { ...defaults, style: "x" } },
  ])
    assert.throws(() => newBatch({ ...draft, ...bad }));
  for (const n of ["../x.jpg", "bad.exe", "bad\\x.ARW", "x.png", "a.jpg\n"])
    assert.throws(() => validateFile(n, 1));
  assert.throws(() => validateFile("x.jpg", 200 * 1024 * 1024));
});
test("HDR suggestions require a consistent burst, and can be split or joined without losing files", () => {
  const burst = [0, -2, 2].map((ev, i) => ({ ev, time: i * 500, camera: "A" }));
  assert.deepEqual(suggestBrackets([...burst, null, ...burst]), [3, 1, 3]);
  assert.deepEqual(suggestBrackets([burst[0], burst[1], { ...burst[2], time: 20000 }]), [1, 1, 1]);
  assert.deepEqual(suggestBrackets([burst[0], burst[1], { ...burst[2], camera: "B" }]), [1, 1, 1]);
  assert.deepEqual(groupSizes(8, 3), [3, 3, 2]);
  assert.deepEqual(changeBoundary([3, 2], 1), [1, 2, 2]);
  assert.deepEqual(changeBoundary([1, 2, 2], 1), [3, 2]);
});
// Tiny TIFF containers with the three EXIF fields used by the browser.
function rawFixture(name, camera, second, ev) {
  const bytes = Buffer.alloc(160);
  bytes.write("II");
  bytes.writeUInt16LE(42, 2);
  bytes.writeUInt32LE(8, 4);
  function field(offset, tag, type, length, value) {
    bytes.writeUInt16LE(tag, offset);
    bytes.writeUInt16LE(type, offset + 2);
    bytes.writeUInt32LE(length, offset + 4);
    bytes.writeUInt32LE(value, offset + 8);
  }
  bytes.writeUInt16LE(2, 8);
  field(10, 0x0110, 2, camera.length + 1, 40);
  bytes.write(camera, 40);
  field(22, 0x8769, 4, 1, 60);
  bytes.writeUInt16LE(2, 60);
  field(62, 0x9003, 2, 20, 100);
  bytes.write("2026:01:01 11:00:" + String(second).padStart(2, "0"), 100);
  field(74, 0x9204, 10, 1, 124);
  bytes.writeInt32LE(ev, 124);
  bytes.writeInt32LE(1, 128);
  return new File([bytes], name);
}
test("the file picker sorts, reads exposure metadata and rejects duplicates before upload", async () => {
  const signal = new AbortController().signal;
  const drone = rawFixture("DJI_2.DNG", "FC8282", 15, 0);
  const files = [
    rawFixture("PBM11.ARW", "ILCE-7M4", 12, 2),
    rawFixture("PBM9.ARW", "ILCE-7M4", 11, 0),
    drone,
    rawFixture("PBM10.ARW", "ILCE-7M4", 11, -2),
    rawFixture("DJI_1.DNG", "FC8282", 1, 0),
  ];
  const result = await inspectFiles(files, signal, () => {});
  assert.deepEqual(result.items.map((x) => x.name), [
    "DJI_1.DNG", "DJI_2.DNG", "PBM9.ARW", "PBM10.ARW", "PBM11.ARW",
  ]);
  assert.deepEqual(result.suggested, [1, 1, 3]);
  assert.equal(result.byHash.get(result.items[1].hash), drone);
  const copy = new File([drone], "copy.DNG");
  await assert.rejects(inspectFiles([drone, copy], signal, () => {}), /duplicates/);
});
test("a RAW preview uses the larger complete JPEG and ignores a truncated frame", async () => {
  const encode = (width) => sharp({
    create: { width, height: width / 2, channels: 3, background: "#708387" },
  }).jpeg().toBuffer();
  const small = await encode(160);
  const large = await encode(960);
  const incomplete = (await encode(1600)).subarray(0, -2);
  const raw = new File([Buffer.alloc(512), small, large, incomplete], "Example.DNG");
  const signal = new AbortController().signal;
  const result = await reviewFiles([raw], signal, () => {});
  assert.equal(result.photos[0].preview.type, "image/jpeg");
  assert.deepEqual(Buffer.from(await result.photos[0].preview.arrayBuffer()), large);
  assert.equal(embeddedJpeg(incomplete), undefined);
  assert.equal(embeddedJpeg(Uint8Array.from([255, 216, 255, 224, 0, 0, 255, 217])), undefined);
  assert.equal(embeddedJpeg(Buffer.alloc(0)), undefined);
});
test("review only reads headers and excluded RAW files never enter the upload or draft", async () => {
  const signal = new AbortController().signal;
  const chosen = [0, -2, 2].map((ev, i) => rawFixture("Camera" + i + ".ARW", "ILCE-7M4", 10, ev));
  chosen[1].arrayBuffer = async () => assert.fail("Read the entire unchecked file");
  const { photos, suggested } = await reviewFiles(chosen, signal, () => {});
  assert.deepEqual(suggested, [3]);
  assert.equal(photos[1].preview, undefined);
  const plan = reviewGroups(photos, suggested, new Set([photos[1]]));
  const picked = await prepareUpload(plan.photos, signal, () => {});
  assert.deepEqual(plan.groups, [2]);
  assert.deepEqual(picked.items.map((f) => f.name), ["Camera0.ARW", "Camera2.ARW"]);
  assert.deepEqual([...picked.byHash.values()], [chosen[0], chosen[2]]);
  assert.ok(picked.items.every((f) => Object.keys(f).sort().join() === "bytes,hash,name"));
  const f = fixture();
  await f.call({ ...draft, files: picked.items, groups: plan.groups });
  assert.equal(f.read().batch.files.length, 2);
  assert.equal(f.calls.length, 0);
  await assert.rejects(prepareUpload(photos, AbortSignal.abort(), () => {}), { name: "AbortError" });
});
test("all combinations of checked shots preserve order, individual boundaries and exact source bytes", () => {
  const groups = [1, 3, 3, 1];
  const photos = [0, -2, 0, 2, 0, -2, 2, 0].map((ev, i) => ({ ...source(i), ev }));
  for (let mask = 0; mask < 256; mask++) {
    const skipped = new Set(photos.filter((_, i) => mask & (1 << i)));
    const plan = reviewGroups(photos, groups, skipped);
    const keep = (item) => !skipped.has(item);
    const sets = [[0], [1, 2, 3], [4, 5, 6], [7]].map((ix) => ix.map((i) => photos[i]).filter(keep));
    assert.deepEqual(plan.photos, photos.filter(keep));
    assert.deepEqual(plan.groups, sets.map((s) => s.length).filter(Boolean));
    assert.equal(plan.partial, sets.some((set, i) => set.length > 0 && set.length < groups[i]));
    for (const [i, row] of plan.rows.entries()) {
      if (sets[i].length) assert.ok(sets[i].includes(row.cover));
      if (sets[i].some((item) => item.ev === 0)) assert.equal(row.cover.ev, 0);
    }
    if (!plan.photos.length) continue;
    const batch = newBatch({ ...draft, files: plan.photos, groups: plan.groups });
    assert.deepEqual(batch.files.map((f) => f.hash), sets.flat().map((f) => f.hash));
    assert.deepEqual(batch.shots.map((s) => s.count), plan.groups);
  }
});
test("mixed drone singles and Sony brackets remain separate through all 13 submissions", async () => {
  const tags = [
    { camera: "FC8282", time: 1000, ev: 0 },
    { camera: "FC8282", time: 240000, ev: 0 },
    ...Array.from({ length: 11 }, (_, i) =>
      [0, -2, 2].map((ev, j) => ({ camera: "ILCE-7M4", time: i * 18000 + j * 500, ev })),
    ).flat(),
  ];
  const groups = suggestBrackets(tags);
  assert.deepEqual(groups, [1, 1, ...Array(11).fill(3)]);
  assert.equal(describeGroups(groups), "2 single photos · 11 HDR sets");
  assert.equal(describeGroups([1]), "1 single photo");
  assert.equal(describeGroups([3]), "1 HDR set");
  const mixed = tags.map((_, i) => ({
    ...source(i + 1),
    name: i < 2 ? "DJI_" + i + ".DNG" : "PBM" + i + ".ARW",
  }));
  const f = fixture();
  await f.call({ ...draft, files: mixed, groups });
  const receipts = [];
  for (const { hash } of mixed) {
    await f.call({ op: "ticket", hash });
    const { uploadId } = f.read().batch.files.find((file) => file.hash === hash);
    receipts.push(uploadId);
    await f.call({ op: "uploaded", hash, uploadId });
  }
  assert.equal(f.calls.length, 35);
  await assert.rejects(f.call({ ...send, confirmCharges: false }), /fees/);
  for (let i = 0; i <= groups.length; i++) await f.call(send);
  await assert.rejects(f.call(send), /fees/);
  assert.deepEqual(f.calls.filter(([op]) => op === "create"), [["create", name]]);
  const edits = f.calls.filter(([op]) => op === "enhance");
  assert.deepEqual(edits.map(([, , ids]) => ids.length), groups);
  assert.deepEqual(edits.flatMap(([, , ids]) => ids), receipts);
  assert.ok(edits.every(([, id, , settings]) => id === listing && settings.shotType === "auto"));
});
test("no edit without all correct uploads and explicit fee approval for the current address", async () => {
  const f = fixture();
  await f.call(draft);
  await assert.rejects(f.call(send), /fees/);
  await assert.rejects(f.call({ op: "ticket", hash: "unknown" }));
  await f.call({ op: "ticket", hash: files[0].hash });
  await assert.rejects(f.call({ op: "uploaded", hash: files[0].hash, uploadId: "wrong" }));
  assert.equal(f.calls.length, 1);
  await f.call({ op: "discard" });
  await f.uploaded();
  await assert.rejects(f.call({ ...send, confirmCharges: false }));
  await assert.rejects(f.call({ ...send, name: "wrong" }));
  assert.ok(f.calls.every(([k]) => k === "ticket"));
  assert.ok(!JSON.stringify(f.read()).includes("Signature"));
});
test("simultaneous submissions and old tabs cannot replay a listing or edit", async () => {
  const f = fixture();
  await f.uploaded();
  const rev = f.read().revision;
  const race = await Promise.allSettled([f.call(send), f.call(send)]);
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(f.calls.filter(([k]) => k === "create").length, 1);
  await assert.rejects(f.call(send, rev));
  await assert.rejects(f.call({ op: "discard" }));
  await Promise.allSettled([f.call(send), f.call(send)]);
  assert.equal(f.calls.filter(([k]) => k === "enhance").length, 1);
  await f.call(send);
  await assert.rejects(f.call(send));
  assert.deepEqual(
    f.calls.filter(([k]) => k === "enhance").map((x) => x[2]),
    [["exposure1", "exposure2", "exposure3"], ["exposure4"]],
  );
  await assert.rejects(f.call({ op: "photo", index: 0 }));
  await f.call({ op: "poll" });
  assert.equal((await f.call({ op: "photo", index: 0, variant: "wrong" })).url, signed);
  assert.deepEqual(f.calls.at(-1), ["download", listing, "variant6"]);
  assert.equal(f.read().batch.shots[1].status, "completed");
});
test("an ambiguous billing response retains the durable claim and stops all paid retries", async () => {
  for (const op of ["create", "enhance"]) {
    let calls = 0;
    const f = fixture({
      [op]: async () => {
        calls++;
        throw new Error("sensitive");
      },
    });
    await f.uploaded();
    if (op === "enhance") await f.call(send);
    await assert.rejects(f.call(send), (e) => e.status === 502 && !e.message.includes("sensitive"));
    assert.ok(f.read().claim);
    for (const action of [send, { op: "discard" }, { op: "unlink" }, draft])
      await assert.rejects(f.call(action));
    assert.equal(calls, 1);
  }
});
test("locked responses stop further submissions and polling", async () => {
  const f = fixture({ enhance: async () => ({ status: "locked", editId: "blockedId" }) });
  await f.uploaded();
  await f.call(send);
  await f.call(send);
  assert.equal(canSend(f.read()), false);
  await f.call({ op: "poll" });
  await assert.rejects(f.call(send));
  assert.equal(
    f.calls.some(([k]) => k === "poll"),
    false,
  );
});
test("v1 sends only documented requests and gets final variants with automations instead of preview URLs", async (t) => {
  const requests = [];
  const responses = [
    [201, { id: listing }],
    [
      201,
      {
        id: "uploadId1",
        url: "https://storage.googleapis.com/fotello-uploads/uploadId1/file.arw?X-Goog-Signature=example",
      },
    ],
    [201, { id: "editId123", variant_id: "variantId123" }],
    [
      200,
      {
        id: "editId123",
        variant_id: "variantId123",
        status: "completed",
        enhanced_image_url: "https://example.invalid/preview",
      },
    ],
    [200, { download_url: signed, processed_items: 1, total_items: 1 }],
    [200, { id: "editId124", status: "locked" }],
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer api-test");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    requests.push([url, init.method, init.body && JSON.parse(init.body)]);
    const [status, body] = responses.shift();
    return Response.json(body, { status });
  });
  const api = fotelloV1("Bearer api-test");
  const id = await api.create(name);
  const file = await api.ticket("file.arw");
  const edit = await api.enhance(id, [file.uploadId], { ...defaults, automations: true });
  const result = await api.poll(edit.editId);
  assert.equal(result.enhanced_image_url, undefined);
  assert.equal((await api.download(id, result.variantId)).url, signed);
  assert.equal((await api.enhance(id, [file.uploadId], defaults)).status, "locked");
  assert.deepEqual(
    requests.map(([url]) => url),
    [
      "create-listing",
      "create-upload",
      "create-enhance",
      "get-enhance?id=editId123",
      "prepare-download",
      "create-enhance",
    ].map((s) => "https://api.fotello.co/v1/" + s),
  );
  assert.deepEqual(requests[1][2], { filename: "file.arw" });
  assert.equal(requests[2][2].preferences.use_automations, true);
  assert.equal(requests[2][2].shot_type, undefined);
  assert.deepEqual(requests[4][2], {
    listing_id: listing,
    sections: ["photos"],
    photo_formats: ["original"],
    filters: { variant_ids: ["variantId123"] },
  });
});
test("wrong storage hosts, mismatched upload slots, incomplete single photos and provider secrets fail closed", async (t) => {
  const api = fotelloV1("api-test");
  let body;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(body, { status: body.code ? 400 : 200 }),
  );
  for (const url of [
    "https://storage.googleapis.com.evil.test/file",
    "https://storage.googleapis.com/other/key?Signature=bad",
    signed.split("?")[0],
  ]) {
    body = { download_url: url, total_items: 1, processed_items: 1 };
    await assert.rejects(api.download(listing));
  }
  body = {
    id: "uploadId1",
    url: "https://storage.googleapis.com/fotello-uploads/anotherId/file.arw?X-Goog-Signature=test",
  };
  await assert.rejects(api.ticket("file.arw"));
  body = { download_url: signed, total_items: 2, processed_items: 1 };
  await assert.rejects(api.download(listing, "variantId123"));
  body = { code: "download_listing_still_enhancing", message: "sensitive" };
  await assert.rejects(
    api.download(listing),
    (e) => !e.message.includes("sensitive") && /editing/.test(e.message),
  );
});
test("browser uploads only the chosen file with no credentials or redirects", async (t) => {
  const file = new File(["original"], "test.ARW");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.method, "PUT");
    assert.deepEqual(init.headers, { "Content-Type": "application/octet-stream" });
    assert.equal(init.body, file);
    return new Response(null, { status: 200 });
  });
  await putFile(signed, file, new AbortController().signal);
});
test("booking route gates every call, scopes CAS and never touches delivery", () => {
  const route = readFileSync(
    new URL("../app/api/admin/fotello/[bookingId]/route.ts", import.meta.url),
    "utf8",
  );
  for (const s of [
    'requireAdmin("json")',
    "finalsRequestSameOrigin(request)",
    'getCredentialStrict("fotello", "api_key", "FOTELLO_API_KEY", organizationId)',
    "readBoundedJsonBody",
    '"private, no-store"',
    '.eq("organization_id", organizationId)',
    ".match(scope)",
    '.eq("revision", expected)',
  ])
    assert.ok(route.includes(s), s);
  assert.doesNotMatch(route, /deliverables|sendEmail|\.delete\(/);
});
