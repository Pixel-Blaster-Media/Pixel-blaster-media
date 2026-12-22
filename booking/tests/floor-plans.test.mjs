import { randomBytes, createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import {
  service,
  actor,
  env,
  organization as org,
  bookingId as id,
} from "./helpers/floor-plan-service.mjs";

const url =
  "https://youriguide.com/Case_Sensitive/doc/floorplan_imperial_en.pdf";
const b = {
  id,
  organization_id: org,
  property_id: "property",
  owner_id: "owner",
  iguide_id: "Case_Sensitive",
  iguide_portal_id: "portal",
  status: "editing",
  "properties.archived_at": null,
};
const d = {
  id: "file",
  organization_id: org,
  booking_id: id,
  property_id: "property",
  ready_at: "now",
  type: "floor_plan",
  source: "iguide",
  external_id: id + ":iguide-floorplan",
  url,
  metadata: { alias: b.iguide_id, portal_id: "portal" },
};

// Evaluate the actual compare-and-set conditions at await time.
function fixture(paired = true) {
  const key = randomBytes(32).toString("hex");
  const rows = {
    bookings: [{ ...b }],
    deliverables: [{ ...d }],
    profiles: [{ id: actor, organization_id: org, archived_at: null }],
    organization_members: [
      { profile_id: actor, organization_id: org, role: "admin" },
    ],
    floor_plan_devices: paired
      ? [
          {
            organization_id: org,
            actor_id: actor,
            revision: randomUUID(),
            last_seen_at: new Date().toISOString(),
            device_hash: createHash("sha256").update(key).digest("hex"),
            pairing_hash: null,
            pairing_expires_at: null,
          },
        ]
      : [],
    floor_plan_renders: [],
  };
  const saved = new Map();
  const bucket = {
    id: "pbm-floor-plans-private-v1",
    public: false,
    file_size_limit: 3145728,
    allowed_mime_types: ["image/jpeg"],
  };
  const db = {
    storage: {
      getBucket: async (key) => ({ data: key === bucket.id ? bucket : null }),
      from: () => ({
        upload: async (path, data, options) => {
          assert.equal(options.upsert, false);
          assert.ok(path.startsWith(org + "/" + actor + "/" + id + "/"));
          assert.ok(!saved.has(path));
          saved.set(path, new Blob([data], { type: options.contentType }));
          return {};
        },
        download: async (path) => ({ data: saved.get(path) }),
        remove: async (paths) => {
          for (const path of paths) saved.delete(path);
          return {};
        },
      }),
    },
    from(table) {
      const filters = [];
      let one = false,
        patch;
      return {
        select() {
          return this;
        },
        eq(k, v) {
          filters.push((row) => row[k] === v);
          return this;
        },
        match(obj) {
          for (const [k, v] of Object.entries(obj)) this.eq(k, v);
          return this;
        },
        in(k, list) {
          filters.push((row) => list.includes(row[k]));
          return this;
        },
        is(k, v) {
          return this.eq(k, v);
        },
        not(k, _op, v) {
          filters.push((row) => row[k] !== v);
          return this;
        },
        gt(k, v) {
          filters.push((row) => row[k] > v);
          return this;
        },
        or() {
          filters.push(
            (row) =>
              row.state === "queued" ||
              (row.state === "rendering" &&
                Date.parse(row.lease_until) <= Date.now()),
          );
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        update(value) {
          patch = value;
          return this;
        },
        async insert(value) {
          if (rows[table].length) return { error: { code: "23505" } };
          rows[table].push(structuredClone(value));
          return {};
        },
        maybeSingle() {
          one = true;
          return this;
        },
        then(resolve) {
          const data = rows[table].filter((row) =>
            filters.every((fn) => fn(row)),
          );
          if (patch) for (const row of data) Object.assign(row, patch);
          resolve({ data: structuredClone(one ? (data[0] ?? null) : data) });
        },
      };
    },
  };
  const { access, model, worker, panel, jobs, device } = service(db);
  const ctx = { params: Promise.resolve({ bookingId: id }) };
  function admin(payload, origin = "https://test.invalid") {
    return panel.POST(
      new Request("https://test.invalid/api", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
      ctx,
    );
  }
  const post = (payload, token = key) =>
    worker.POST(
      new Request("https://test.invalid/api", {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      }),
    );
  const upload = (revision, index, data) =>
    worker.POST(
      new Request("https://test.invalid/api", {
        method: "POST",
        headers: {
          authorization: "Bearer " + key,
          "content-type": "image/jpeg",
          "x-booking": id,
          "x-revision": revision,
          "x-index": String(index),
        },
        body: data,
      }),
    );
  return {
    access,
    worker,
    device,
    key,
    model,
    admin,
    post,
    upload,
    jobs,
    rows,
    saved,
    bucket,
    db,
    ctx,
    panel,
  };
}

test("only the exact linked iGUIDE PDF is eligible and tokens never become sources", () => {
  const { access, model } = fixture();
  const { key } = access.sourceFor(b, d);
  assert.notEqual(
    access.sourceFor({ ...b, owner_id: "different" }, d).key,
    key,
  );
  assert.equal(
    access.sourceFor(b, {
      ...d,
      metadata: { ...d.metadata, portal_id: "foreign" },
    }),
    null,
  );
  for (const bad of [
    url + "?accessToken=secret",
    url + "/../other.pdf",
    url.replace("Case", "case"),
    url.replace("youriguide.com", "youriguide.com.example.invalid"),
    url.replace("pdf", "jpg"),
  ])
    assert.equal(access.sourceFor(b, { ...d, url: bad }), null);
  for (const levels of [
    [],
    ["../private"],
    ["<unsafe>"],
    Array(9).fill("Floor"),
  ])
    assert.equal(model.validLevels(levels), false);
  assert.ok(
    model.validLevels(["Main Floor", "2nd Floor", "Basement (Below Grade)"]),
  );
});

test("disabled, unlinked, cancelled and other-company bookings cannot initiate work", async () => {
  const { jobs, rows, post, db, ctx, admin } = fixture();
  assert.equal((await post({ op: "claim" }, "wrong")).status, 404);
  assert.equal(
    (
      await admin(
        { action: "queue", revision: null },
        "https://elsewhere.invalid",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await service(db, "other").panel.GET(
        new Request("https://test.invalid"),
        ctx,
      )
    ).status,
    404,
  );
  const mode = env.FLOOR_PLAN_3D_MODE;
  const request = { action: "queue", revision: null };
  try {
    for (const setting of ["", "automatic", "true"]) {
      env.FLOOR_PLAN_3D_MODE = setting;
      assert.equal((await admin(request)).status, 404);
      assert.equal((await post({ op: "claim" })).status, 404);
    }
  } finally {
    env.FLOOR_PLAN_3D_MODE = mode;
  }
  rows.bookings[0].status = "cancelled";
  assert.equal((await admin(request)).status, 409);
  rows.bookings[0].status = "editing";
  rows.deliverables[0].source = "manual";
  assert.equal((await admin(request)).status, 409);
  assert.equal(rows.floor_plan_renders.length, 0);
  assert.equal(await jobs.review(id), null);
});

test("iGUIDE has no render hook and viewing a booking does not create a job", async () => {
  const sync = readFileSync(
    new URL("../lib/integrations/iguide/sync.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    sync,
    /floor-plans\/jobs|floor_plan_renders|FLOOR_PLAN_3D/,
  );
  const { jobs, rows } = fixture();
  assert.equal((await jobs.review(id)).job, null);
  assert.equal(await jobs.claim(), null);
  assert.equal(rows.floor_plan_renders.length, 0);
});

test("the old Portal ID form is accepted only on the same booking, property and alias", async () => {
  const { jobs, rows } = fixture();
  const plan = rows.deliverables[0];
  plan.external_id = "portal/floorplan";
  assert.ok(await jobs.review(id));
  plan.external_id = "other/floorplan";
  assert.equal(await jobs.review(id), null);
  plan.external_id = "portal/floorplan";
  rows.deliverables.push({ ...d, url: url.replace("imperial", "metric") });
  assert.equal(await jobs.review(id), null);
  rows.deliverables.pop();
  plan.property_id = "retired-property";
  assert.equal(await jobs.review(id), null);
});

test("repeat clicks, concurrent claims, expired and cancelled attempts are fenced", async () => {
  const { jobs, rows, admin, access } = fixture();
  await Promise.all([jobs.enqueue(id, null), jobs.enqueue(id, null)]);
  const claims = (await Promise.all([jobs.claim(), jobs.claim()])).filter(
    Boolean,
  );
  assert.equal(claims.length, 1);
  const first = claims[0];
  assert.equal(first.pdf, url);
  await jobs.enqueue(id, null);
  assert.equal(await jobs.claim(), null);
  rows.floor_plan_renders[0].lease_until = "2000-01-01T00:00:00Z";
  const second = await jobs.claim();
  assert.notEqual(first.revision, second.revision);
  await assert.rejects(jobs.active(id, first.revision), access.Conflict);
  assert.equal(
    (await admin({ action: "cancel", revision: first.revision })).status,
    409,
  );
  assert.equal(
    (await admin({ action: "cancel", revision: second.revision })).status,
    200,
  );
  await assert.rejects(jobs.active(id, second.revision), access.Conflict);
  assert.equal(
    (await admin({ action: "queue", revision: second.revision })).status,
    200,
  );
  assert.ok(await jobs.claim());
});

test("only the retired private revision is removed on cancel, failure, lease recovery or replacement", async () => {
  for (const action of ["cancel", "fail", "recover", "replace"]) {
    const { jobs, rows, saved, access } = fixture();
    await jobs.enqueue(id, null);
    const { revision } = await jobs.claim();
    const active = () => jobs.active(id, revision);
    await jobs.begin(await active(), ["First"]);
    await jobs.save(await active(), 0, new Uint8Array([1]));
    const other = [org, actor, id, randomUUID(), "0.jpg"].join("/");
    saved.set(other, new Blob(["other"]));
    assert.equal(saved.size, 2);
    if (action === "cancel") await jobs.cancel(id, revision);
    if (action === "fail") await jobs.fail(await active(), "storage");
    if (action === "recover") {
      rows.floor_plan_renders[0].lease_until = "2000-01-01T00:00:00Z";
      assert.notEqual((await jobs.claim()).revision, revision);
    }
    if (action === "replace") {
      await jobs.save(await active(), 1, new Uint8Array([2]));
      await assert.rejects(jobs.enqueue(id, randomUUID()), access.Conflict);
      assert.equal(saved.size, 3);
      await jobs.enqueue(id, revision);
    }
    assert.deepEqual([...saved.keys()], [other]);
    await assert.rejects(active(), access.Conflict);
  }
});

test("only a complete validated pair reaches private review and relinking revokes access", async () => {
  const { jobs, rows, post, upload, admin, panel, ctx, saved, bucket, db } =
    fixture();
  assert.equal((await admin({ action: "queue", revision: null })).status, 200);
  const ticket = await (await post({ op: "claim" })).json();
  const { revision } = ticket;
  assert.equal(
    (await post({ ...ticket, op: "begin", levels: ["Main Floor"] })).status,
    204,
  );
  const jpeg = await sharp({
    create: { width: 640, height: 400, channels: 3, background: "white" },
  })
    .jpeg()
    .toBuffer();
  assert.equal((await upload(revision, 0, Buffer.from("invalid"))).status, 422);
  assert.equal((await upload(revision, 1, jpeg)).status, 409);
  assert.equal((await upload(revision, 0, jpeg)).status, 204);
  const download = () =>
    panel.GET(
      new Request("https://test.invalid/api?revision=" + revision + "&image=0"),
      ctx,
    );
  assert.equal((await download()).status, 409);
  assert.equal((await upload(revision, 0, jpeg)).status, 409);
  bucket.public = true;
  assert.equal((await upload(revision, 1, jpeg)).status, 503);
  bucket.public = false;
  assert.equal((await upload(revision, 1, jpeg)).status, 204);
  assert.equal(saved.size, 2);
  assert.equal((await jobs.review(id)).job.state, "ready");
  const response = await download();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /private, no-store/);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  const secondAdmin = service(db, org, randomUUID()).panel;
  for (const query of ["", "?revision=" + revision + "&image=0&download=1"]) {
    const denied = await secondAdmin.GET(
      new Request("https://test.invalid/api" + query),
      ctx,
    );
    assert.equal(denied.status, 404);
  }
  const denied = await secondAdmin.POST(
    new Request("https://test.invalid/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://test.invalid",
      },
      body: JSON.stringify({ action: "pair", revision: null }),
    }),
    ctx,
  );
  assert.equal(denied.status, 404);
  rows.bookings[0].iguide_id = "changed";
  assert.equal((await download()).status, 409);
  assert.equal(await jobs.review(id), null);
});

function pairWorker(worker, code) {
  return worker.POST(
    new Request("https://test.invalid/api", {
      method: "POST",
      headers: {
        authorization: "Pair " + code,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op: "pair" }),
    }),
  );
}

test("a single short-lived pairing code binds one Mac; neither admin reads nor the database expose a reusable key", async () => {
  const { admin, worker, post, rows, panel, ctx } = fixture(false);
  assert.equal((await admin({ action: "queue", revision: null })).status, 409);
  const p = await admin({ action: "pair", revision: null });
  assert.equal(p.status, 200);
  assert.match(p.headers.get("cache-control"), /no-store/);
  const { pairing } = await p.json();
  assert.match(pairing.code, /^[A-Za-z0-9_-]{24}$/);
  assert.ok(!JSON.stringify(rows).includes(pairing.code));
  assert.equal((await pairWorker(worker, "A".repeat(24))).status, 404);
  const attempts = await Promise.all([
    pairWorker(worker, pairing.code),
    pairWorker(worker, pairing.code),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 404]);
  const { token } = await attempts.find((r) => r.status === 200).json();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(rows).includes(token));
  const peek = await (
    await panel.GET(new Request("https://test.invalid/api"), ctx)
  ).json();
  assert.equal(peek.device.state, "online");
  assert.deepEqual(Object.keys(peek.device).sort(), ["revision", "state"]);
  assert.equal((await post({ op: "claim" }, token)).status, 204);
  assert.equal(
    (await admin({ action: "disconnect", revision: pairing.revision })).status,
    409,
  );
  assert.equal(
    (await admin({ action: "disconnect", revision: peek.device.revision }))
      .status,
    200,
  );
  assert.equal((await post({ op: "claim" }, token)).status, 404);
  assert.equal(rows.floor_plan_renders.length, 0);
});

test("expired code and loss of operator permissions close access", async () => {
  const { admin, worker, rows } = fixture(false);
  const { pairing } = await (
    await admin({ action: "pair", revision: null })
  ).json();
  rows.floor_plan_devices[0].pairing_expires_at = "2000-01-01T00:00:00.000Z";
  assert.equal((await pairWorker(worker, pairing.code)).status, 404);
  const live = fixture();
  live.rows.profiles[0].archived_at = "today";
  assert.equal((await live.post({ op: "claim" })).status, 404);
  live.rows.profiles[0].archived_at = null;
  live.rows.organization_members[0].role = "realtor";
  assert.equal((await live.post({ op: "claim" })).status, 404);
});

test("only explicit pairing provisions a missing private JPEG bucket; never change existing buckets", async () => {
  const { db, bucket, admin, panel, ctx } = fixture(false);
  let created = 0,
    data = null,
    error = { statusCode: "403" };
  db.storage.getBucket = async () => ({ data, error });
  db.storage.createBucket = async (id, opts) => {
    created++;
    data = {
      id,
      public: opts.public,
      file_size_limit: opts.fileSizeLimit,
      allowed_mime_types: opts.allowedMimeTypes,
    };
    error = null;
    return {};
  };
  const pair = () => admin({ action: "pair", revision: null });
  assert.equal((await pair()).status, 503);
  assert.equal(created, 0);
  error.statusCode = "404";
  await panel.GET(new Request("https://test.invalid/api"), ctx);
  assert.equal(created, 0);
  const { pairing } = await (await pair()).json();
  assert.deepEqual(structuredClone(data), bucket);
  data.public = true;
  assert.equal(
    (await admin({ action: "pair", revision: pairing.revision })).status,
    503,
  );
  assert.equal(created, 1);
});
