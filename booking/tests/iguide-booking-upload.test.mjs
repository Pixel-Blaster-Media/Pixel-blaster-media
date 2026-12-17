import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import * as s3 from "@aws-sdk/client-s3";
import * as presigner from "@aws-sdk/s3-request-presigner";
import ts from "typescript";
import { loadSource } from "./helpers/source-module.mjs";

const lib = "lib/integrations/iguide/";
const file = loadSource(lib + "stitch-file.ts", {}, { TextDecoder });
const storage = loadSource(
  lib + "stitch-storage.ts",
  {
    "./stitch-file": file,
    "@aws-sdk/client-s3": s3,
    "@aws-sdk/s3-request-presigner": presigner,
  },
  { AbortSignal },
);
const parse = loadSource(lib + "parse-id.ts");
const bounded = loadSource("lib/security/bounded-json-body.ts", {}, { TextDecoder });
const actionsPath = "app/admin/bookings/[id]/actions.ts";
// Unrelated actions have no usable exports. Unexpected I/O fails the test.
const actionImports = ts.preProcessFile(
  readFileSync(new URL("../" + actionsPath, import.meta.url), "utf8"),
).importedFiles;
const permit = {
  id: "4MN",
  uploadToken: "private-processing-token",
  uploadPermit: {
    region: "us-east-1",
    bucket: "iguides.plntr.ca",
    key: "stitch-data/4MN/original.tar",
    accessKeyId: "test-access",
    secretAccessKey: "private-secret-key",
    sessionToken: "test-session",
  },
};
const tour = "ig12345",
  order = "Z1T9",
  org = "company",
  origin = "https://app.example.invalid";
const actor = { userId: "operator", organizationId: org };
const size = file.SCAN_PART + 1536;

function database(tables) {
  return {
    from(name) {
      const rows = tables[name],
        filters = [];
      assert.ok(rows, name);
      let patch,
        remove = false;
      function query() {
        const matches = rows.filter((row) => filters.every((p) => p(row)));
        if (patch)
          for (const row of matches)
            Object.assign(row, structuredClone(patch), { updated_at: crypto.randomUUID() });
        if (remove) for (const row of matches) rows.splice(rows.indexOf(row), 1);
        return structuredClone(
          matches.map((r) =>
            name === "iguide_jobs"
              ? { ...r, bookings: tables.bookings.find((b) => b.id === r.booking_id) }
              : r,
          ),
        );
      }
      const q = {
        select() {
          return q;
        },
        update(value) {
          patch = value;
          return q;
        },
        insert(value) {
          if (rows.some((r) => r.booking_id === value.booking_id))
            return { error: { code: "23505" } };
          rows.push({ ...structuredClone(value), updated_at: crypto.randomUUID() });
          return { error: null };
        },
        delete() {
          remove = true;
          return q;
        },
        eq(k, v) {
          filters.push((row) => row[k] === v);
          return q;
        },
        neq(k, v) {
          filters.push((row) => row[k] !== v);
          return q;
        },
        is(k, v) {
          return q.eq(k, v);
        },
        in(k, v) {
          filters.push((row) => v.includes(row[k]));
          return q;
        },
        maybeSingle() {
          const rows = query();
          assert.ok(rows.length <= 1);
          return { data: rows[0] ?? null, error: null };
        },
        single() {
          return q.maybeSingle();
        },
        returns() {
          return { data: query(), error: null };
        },
        then(resolve) {
          resolve(q.returns());
        },
      };
      return q;
    },
  };
}

function setup(linked = true) {
  const env = {
    IGUIDE_STITCH_UPLOAD: "true",
    IGUIDE_STITCH_KEY_HEX: "ab".repeat(32),
    NEXT_PUBLIC_APP_URL: origin,
  };
  const book = {
    id: crypto.randomUUID(),
    status: "editing",
    property_id: "house",
    organization_id: org,
    iguide_portal_id: linked ? tour : null,
    iguide_id: null,
    unit_number: "3",
    properties: { street_address: "44 Sample Road", postal_code: "X1X 1X1", city: "Example" },
  };
  const job = {
    id: "job",
    status: "created",
    updated_at: "first",
    booking_id: book.id,
    organization_id: org,
    iguide_id: tour,
    property_id: "house",
    work_order_id: order,
    match_source: "booking_created",
    raw_create_response: { id: tour, workOrderId: order },
  };
  const tables = { bookings: [book], iguide_jobs: linked ? [job] : [] };
  const db = database(tables);
  const calls = [];
  const f = {
    book,
    job,
    tables,
    env,
    calls,
    admin: actor,
    ready: true,
    receipt: true,
    status: "empty",
    create: {
      ok: true,
      status: 201,
      data: { id: tour, workOrderId: order, alias: "sample_road", privateData: "sensitive" },
    },
  };
  const portal = {
    createIGuide: async (input) => {
      calls.push(["create", input]);
      return f.create;
    },
    readStitchOrder: async (ref) => {
      calls.push(["read", ref]);
      return { status: f.status };
    },
    emptyStitchOrder: async () => f.status === "empty",
    requestStitchPermit: async () => {
      calls.push(["permit"]);
      return permit;
    },
    processStitch: async () => {
      calls.push(["process"]);
      return f.receipt;
    },
  };
  const store = {
    open: async () => crypto.randomUUID(),
    close() {},
    abort: async () => calls.push(["abort"]),
    sign: async (_, part) => "https://signed.example.invalid/" + part,
    parts: async () => (f.ready ? [{ ETag: "tag", PartNumber: 1 }] : null),
    complete: async () => {
      calls.push(["complete"]);
      f.onComplete?.();
    },
  };
  class AdminAccessError extends Error {}
  const deps = {
    "@/lib/auth/require-admin": {
      AdminAccessError,
      requireAdmin: async () => {
        if (!f.admin) throw new AdminAccessError();
        return f.admin;
      },
    },
    "@/lib/supabase/server": { getServiceSupabase: () => db },
    "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: org },
    "@/lib/integrations/credentials": { getCredential: async () => "example" },
    "@/lib/integrations/iguide/parse-id": parse,
    "@/lib/integrations/iguide/portal-client": portal,
    "next/cache": { revalidatePath() {} },
    "./client": {},
    "./parse-id": parse,
    "./photo-downloads": {},
    "./portal-client": portal,
    "./stitch-storage": { ...storage, stitchStore: () => store },
    "./stitch-file": file,
    "node:crypto": crypto,
  };
  const globals = { crypto, process: { env }, Response, Request };
  f.sync = loadSource(lib + "sync.ts", deps, globals);
  f.actions = loadSource(
    actionsPath,
    {
      ...Object.fromEntries(actionImports.map((i) => [i.fileName, {}])),
      ...deps,
      "@/lib/integrations/iguide/sync": f.sync,
    },
    globals,
  );
  const stitch = loadSource(lib + "stitch.ts", deps, globals);
  const route = loadSource(
    "app/api/admin/iguide/scan/[bookingId]/route.ts",
    {
      ...deps,
      "@/lib/security/bounded-json-body": bounded,
      "@/lib/security/canonical-app-origin": { publicRedirectOrigin: () => new URL(origin) },
      "@/lib/integrations/iguide/stitch": stitch,
    },
    globals,
  );
  f.post = async (op, extra = {}, headers = {}) => {
    const req = new Request(origin + "/api/admin/iguide/scan/" + book.id, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify({ op, tour, order, ...extra }),
    });
    const response = await route.POST(req, { params: Promise.resolve({ bookingId: book.id }) });
    assert.match(response.headers.get("cache-control"), /no-store/);
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /private-secret-key|private-processing-token/);
    return { status: response.status, ...body };
  };
  f.count = (op) => calls.filter(([name]) => name === op).length;
  return f;
}

test("create once, register release, keep the unit, check the saved order without processing", async () => {
  const f = setup(false),
    id = f.book.id;
  const results = await Promise.all([
    f.actions.createIGuideForBooking(id),
    f.actions.createIGuideForBooking(id),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(f.count("create"), 1);
  const input = f.calls[0][1];
  assert.equal(input.address.unitNumber, "3");
  assert.equal(input.type, "standard");
  assert.equal(new URL(input.webhooks[0].url).pathname, "/api/integrations/iguide/webhook");
  assert.equal(f.book.iguide_portal_id, tour);
  const saved = f.tables.iguide_jobs[0];
  assert.equal(saved.work_order_id, order);
  assert.equal(saved.status, "created");
  assert.ok(!saved.raw_create_response.privateData);
  const check = () => f.actions.checkIGuideUpload(id, tour, order);
  assert.equal(await f.actions.checkIGuideUpload(id, tour, "wrong"), "unavailable");
  assert.equal(f.count("read"), 0);
  for (const [state, result] of Object.entries({
    empty: "waiting",
    pending_qa: "received",
    done: "done",
    rejected: "review",
    unknown: "unavailable",
  })) {
    f.status = state;
    assert.equal(await check(), result);
  }
  saved.status = "ready";
  assert.equal(await check(), "synced");
  f.book.status = "cancelled";
  assert.equal(await check(), "unavailable");
  assert.equal(f.count("permit") + f.count("process"), 0);
});

test("lost create receipt blocks a second order, a definite rejection allows correction", async () => {
  for (const status of [0, 400]) {
    const f = setup(false);
    f.create = { ok: false, status };
    for (let n = 0; n < 2; n++)
      assert.equal((await f.actions.createIGuideForBooking(f.book.id)).ok, false);
    assert.equal(f.count("create"), status === 400 ? 2 : 1);
    assert.equal(f.tables.iguide_jobs[0]?.status, status === 400 ? undefined : "needs_review");
  }
});

test("ignore stale releases, cancelled shoots and partial addresses", async () => {
  const event = {
    type: "ready",
    iguideId: tour,
    workOrderId: order,
    property: {
      streetNumber: "44",
      streetName: "Sample Road",
      unit: "3",
      city: "Example",
      postalCode: "X1X 1X1",
    },
  };
  const f = setup();
  const ignored = async (e = event) =>
    assert.equal(
      (await f.sync.syncIGuideFromWebhook(e, { organizationId: org })).skipped,
      "unmatched",
    );
  await ignored({ ...event, workOrderId: "wrong" });
  f.book.status = "cancelled";
  await ignored();
  f.book.status = "editing";
  f.book.property_id = "other";
  await ignored();
  f.book.property_id = "house";
  f.book.iguide_portal_id = null;
  await ignored();
  f.tables.iguide_jobs.length = 0;
  f.book.properties.street_address = "144 Sample Road";
  await ignored();
});

test("only the active matching booking and an authenticated same-origin admin can start", async () => {
  const f = setup(),
    start = (extra = {}, headers) => f.post("start", { size, ...extra }, headers);
  assert.equal((await start({}, { origin: "https://foreign.invalid" })).status, 403);
  assert.equal((await start({ junk: "x".repeat(2049) })).status, 400);
  f.admin = null;
  assert.equal((await start()).status, 403);
  f.admin = { ...actor, organizationId: "other" };
  assert.equal((await start()).status, 409);
  f.admin = actor;
  for (const data of [{ size: 3 }, { tour: "ig99999" }, { order: "other" }])
    assert.equal((await start(data)).status, 409);
  f.status = "pending_draft";
  assert.equal((await start()).status, 409);
  f.status = "empty";
  f.book.status = "cancelled";
  assert.equal((await start()).status, 409);
  f.env.IGUIDE_STITCH_UPLOAD = "false";
  assert.equal((await start()).status, 404);
  assert.equal(f.count("permit"), 0);
});

test("staged upload is private, only original operator can sign, submit requires complete parts and one confirmation", async () => {
  const f = setup();
  const { nonce } = await f.post("start", { size });
  assert.ok(nonce);
  assert.equal(f.job.status, "uploading");
  assert.doesNotMatch(JSON.stringify(f.job), /private-secret-key|private-processing-token/);
  f.admin = { ...actor, userId: "different" };
  assert.equal((await f.post("recover")).status, 409);
  f.admin = actor;
  assert.equal((await f.post("recover")).nonce, nonce);
  assert.equal((await f.post("sign", { nonce, part: 3 })).status, 409);
  assert.equal((await f.post("sign", { nonce, part: 2 })).status, 200);
  const submit = () => f.post("submit", { nonce, confirm: true });
  assert.equal((await f.post("submit", { nonce })).status, 409);
  f.ready = false;
  assert.equal((await submit()).status, 409);
  f.ready = true;
  f.status = "pending_qa";
  assert.equal((await submit()).status, 409);
  f.status = "empty";
  assert.equal(f.count("process"), 0);
  const results = await Promise.all([submit(), submit()]);
  assert.equal(results.filter((x) => x.submitted).length, 1);
  assert.equal(f.job.status, "processing");
  assert.equal(f.job.raw_create_response._pbmStitchV1, undefined);
  assert.equal(f.count("process"), 1);
  assert.equal(f.count("complete"), 1);
});

test("a changed booking or missing receipt never results in a second processing call", async () => {
  for (const cancel of [true, false]) {
    const f = setup();
    const { nonce } = await f.post("start", { size });
    if (cancel)
      f.onComplete = () => {
        f.book.status = "cancelled";
      };
    else f.receipt = false;
    for (let n = 0; n < 2; n++)
      assert.equal((await f.post("submit", { nonce, confirm: true })).status, 409);
    assert.equal(f.count("process"), cancel ? 0 : 1);
    assert.equal(f.job.status, "needs_review");
  }
});

test("discard requires the current transfer, clears secrets and never starts processing", async () => {
  const f = setup();
  const { nonce } = await f.post("start", { size });
  assert.equal((await f.post("discard", { nonce: "stale" })).status, 409);
  assert.equal((await f.post("discard", { nonce })).status, 200);
  assert.equal(f.job.status, "created");
  assert.equal(f.job.raw_create_response._pbmStitchV1, undefined);
  assert.equal(f.count("abort"), 1);
  assert.equal(f.count("process"), 0);
});

test("file check rejects mislabeled, corrupt or oversized input", async () => {
  const data = Buffer.alloc(2048);
  data.write("scan");
  data.fill(32, 148, 156);
  const sum = data.subarray(0, 512).reduce((a, b) => a + b, 0);
  data.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  assert.equal(await file.checkStitchFile(new File([data], "export.tar")), null);
  assert.ok(await file.checkStitchFile(new File([data], "export.jpg")));
  data[3]++;
  assert.ok(await file.checkStitchFile(new File([data], "broken.tar")));
  assert.equal(file.validScanSize(file.SCAN_LIMIT + 512), false);
});

test("real SDK signs only one bounded part for the issued iGUIDE object, offline", async () => {
  assert.equal(storage.validStitchPermit({ ...permit, id: "wrong" }), false);
  const store = storage.stitchStore(permit);
  try {
    const url = new URL(await store.sign({ size, uploadId: "unique" }, 2));
    assert.equal(url.hostname, "s3.us-east-1.amazonaws.com");
    assert.equal(url.pathname, "/iguides.plntr.ca/stitch-data/4MN/original.tar");
    assert.equal(url.searchParams.get("X-Amz-Expires"), "600");
    assert.match(url.searchParams.get("X-Amz-SignedHeaders"), /content-length/);
    assert.equal(url.searchParams.get("partNumber"), "2");
    await assert.rejects(store.sign({ size }, 3));
  } finally {
    store.close();
  }
});

test("parallel starts reserve one permit, and a release overtaking the transfer wins", async () => {
  const f = setup();
  const results = await Promise.all([f.post("start", { size }), f.post("start", { size })]);
  const active = results.filter((r) => r.status === 200);
  assert.equal(active.length, 1);
  assert.equal(f.count("permit"), 1);
  f.job.status = "ready";
  assert.equal((await f.post("submit", { nonce: active[0].nonce, confirm: true })).status, 409);
  assert.equal(f.count("process"), 0);
});

test("work order reads and upload permits are addressed to the booking's exact tour", async () => {
  const requests = [];
  let data = { id: order, iguideId: tour, status: "empty" };
  const portal = loadSource(
    lib + "portal-client.ts",
    {
      "./bounded-media": { readProviderBytes: async (r) => new Uint8Array(await r.arrayBuffer()) },
      "@/lib/integrations/credentials": { getCredential: async () => "test-value" },
      "@aws-sdk/client-s3": s3,
    },
    {
      AbortSignal,
      TextDecoder,
      fetch: async (url, opts) => {
        requests.push({ url: new URL(url), opts });
        return Response.json(data);
      },
    },
  );
  const job = { organizationId: org, tour, order };
  assert.equal(await portal.emptyStitchOrder(job), true);
  data = { ...data, iguideId: "igOTHER" };
  assert.equal(await portal.readStitchOrder(job), null);
  data = permit;
  assert.equal((await portal.requestStitchPermit(job, size)).id, permit.id);
  data = { jid: "queued" };
  assert.equal(await portal.processStitch(job, permit), true);
  const path = "/api/v1/iguides/ig12345/workOrders/Z1T9";
  assert.equal(requests[0].url.pathname, path);
  assert.equal(requests[2].url.pathname, path + "/stitchData");
  assert.equal(JSON.parse(requests[2].opts.body).filesize, size);
  assert.equal(requests[3].url.pathname, path + "/stitchData/4MN/process");
  assert.equal(requests[3].url.searchParams.get("onlyIfIdle"), "true");
  assert.equal(requests[3].url.searchParams.get("uploadToken"), permit.uploadToken);
  assert.equal(requests[3].opts.method, "POST");
});

test("multipart verification rejects missing, truncated, reordered and undersized storage parts", async () => {
  let answer = { Parts: [] };
  class Client {
    async send() {
      return answer;
    }
    destroy() {}
  }
  const { stitchStore } = loadSource(
    lib + "stitch-storage.ts",
    {
      "./stitch-file": file,
      "@aws-sdk/client-s3": { ...s3, S3Client: Client },
      "@aws-sdk/s3-request-presigner": presigner,
    },
    { AbortSignal },
  );
  const store = stitchStore(permit);
  const read = () => store.parts({ size, uploadId: "test" });
  const first = { PartNumber: 1, ETag: "one", Size: file.SCAN_PART },
    last = { PartNumber: 2, ETag: "two", Size: 1536 };
  assert.equal(await read(), null);
  answer = { Parts: [first, last], IsTruncated: true };
  assert.equal(await read(), null);
  answer = { Parts: [last, first] };
  await assert.rejects(read);
  answer = { Parts: [first, { ...last, Size: 512 }] };
  await assert.rejects(read);
  answer = { Parts: [first, last] };
  assert.equal((await read())[1].ETag, "two");
  store.close();
});
