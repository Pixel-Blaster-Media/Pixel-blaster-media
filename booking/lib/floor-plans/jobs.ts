import "server-only";
import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { actorScope, Conflict, isId, sourceFor } from "./access";
import { device } from "./device";
import { validLevels, type Issue, type Job, type Panel } from "./model";

const scope = (booking: string) => ({
  ...actorScope(),
  booking_id: booking,
});
const jobs = () => getServiceSupabase().from("floor_plan_renders");
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
const renew = () => iso(30 * 60_000);

// Require the currently linked, managed plan on every claim, write and read.
async function current(booking: string) {
  if (!isId(booking)) return null;
  const org = actorScope().organization_id;
  const db = getServiceSupabase();
  const { data: b, error } = await db
    .from("bookings")
    .select(
      "id,property_id,owner_id,iguide_id,iguide_portal_id,properties!inner(archived_at)",
    )
    .match({ organization_id: org, id: booking })
    .in("status", ["confirmed", "shot", "editing", "delivered"])
    .is("properties.archived_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!b?.iguide_id) return null;
  // Older managed PDFs use <portal>/floorplan. Require the current alias,
  // portal and property as well as a known managed key for either format.
  const canonical = booking + ":iguide-floorplan";
  const ids = [canonical];
  if (b.iguide_portal_id) ids.push(b.iguide_portal_id + "/floorplan");
  const result = await db
    .from("deliverables")
    .select("id,url,metadata,external_id")
    .match({
      organization_id: org,
      booking_id: booking,
      property_id: b.property_id,
      source: "iguide",
      type: "floor_plan",
    })
    .in("external_id", ids)
    .not("ready_at", "is", null)
    .limit(3);
  if (result.error) throw result.error;
  const rows = result.data ?? [];
  const chosen = rows.find((r) => r.external_id === canonical) ?? rows[0];
  if (!chosen || rows.length > ids.length) return null;
  const doc = sourceFor(b, chosen);
  if (!doc || rows.some((r) => sourceFor(b, r)?.url !== doc.url)) return null;
  return doc;
}

async function read(booking: string) {
  const { data, error } = await jobs()
    .select("*")
    .match(scope(booking))
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function update(job: Job, changes: Partial<Job>, live = false) {
  // The attempt ID also fences expired workers and superseded admin screens.
  let query = jobs()
    .update(changes)
    .match({
      ...scope(job.booking_id),
      revision: job.revision,
      state: job.state,
      completed: job.completed,
      source_key: job.source_key,
    });
  if (live) query = query.gt("lease_until", iso());
  if (job.state === "rendering" && job.lease_until)
    query = query.eq("lease_until", job.lease_until);
  const { data, error } = await query.select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new Conflict();
  return data;
}

export async function review(booking: string): Promise<Panel | null> {
  const doc = await current(booking);
  if (!doc) return null;
  const [row, mac] = await Promise.all([read(booking), device()]);
  if (!row || row.source_key !== doc.key) return { job: null, device: mac };
  const { revision, levels, completed, state, issue } = row;
  return { job: { revision, levels, completed, state, issue }, device: mac };
}

// Only the explicit admin action calls this. A sync has no render side effects.
export async function enqueue(booking: string, revision: string | null) {
  const doc = await current(booking);
  if (!doc || (await device()).state === "disconnected") throw new Conflict();
  const job = await read(booking);
  const same = job?.source_key === doc.key;
  if (same && (job.state === "queued" || job.state === "rendering")) return;
  if (revision !== (same ? job.revision : null)) throw new Conflict();
  await store();
  const next = {
    ...scope(booking),
    source_key: doc.key,
    revision: randomUUID(),
    state: "queued" as const,
    queued_at: iso(),
    levels: [],
    issue: null,
    attempts: 0,
    completed: 0,
    lease_until: null,
  };
  if (!job) {
    const { error } = await jobs().insert(next);
    if (error && error.code !== "23505") throw error;
  } else {
    // Never replace an intervening sync with a source read before that sync.
    if ((await current(booking))?.key !== doc.key) throw new Conflict();
    await update(job, next);
    await retire(job);
  }
}

export async function cancel(booking: string, revision: string) {
  const job = await read(booking);
  if (
    !job ||
    job.revision !== revision ||
    !["queued", "rendering"].includes(job.state) ||
    (await current(booking))?.key !== job.source_key
  )
    throw new Conflict();
  await update(job, { state: "cancelled", lease_until: null });
  await retire(job);
}

const failed = (issue: Issue) => ({
  state: "failed" as const,
  issue,
  lease_until: null,
});
export async function claim() {
  const { data, error } = await jobs()
    .select("*")
    .match(actorScope())
    .or("state.eq.queued,and(state.eq.rendering,lease_until.lte." + iso() + ")")
    .order("queued_at")
    .limit(4);
  if (error) throw error;
  for (const job of data) {
    try {
      const doc = await current(job.booking_id);
      if (!doc || doc.key !== job.source_key || job.attempts >= 3) {
        await update(job, failed(job.attempts >= 3 ? "timeout" : "changed"));
        await retire(job);
        continue;
      }
      const saved = await update(job, {
        revision: randomUUID(),
        state: "rendering",
        lease_until: renew(),
        attempts: job.attempts + 1,
        completed: 0,
        levels: [],
      });
      await retire(job);
      return {
        booking: saved.booking_id,
        revision: saved.revision,
        pdf: doc.url,
      };
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
    }
  }
  return null;
}

export async function active(booking: string, revision: string) {
  const job = await read(booking);
  if (
    !job ||
    job.revision !== revision ||
    job.state !== "rendering" ||
    !job.lease_until ||
    Date.parse(job.lease_until) <= Date.now() ||
    (await current(booking))?.key !== job.source_key
  )
    throw new Conflict();
  return job;
}

export async function begin(job: Job, levels: unknown) {
  if (!validLevels(levels) || job.levels.length) throw new Conflict();
  await update(job, { levels, lease_until: renew() }, true);
}

export async function fail(job: Job, reason: Issue) {
  await update(job, failed(reason), true);
  await retire(job);
}

const bucket = "pbm-floor-plans-private-v1";
const maxBytes = 3 * 1024 * 1024;
const path = (job: Job, index: number) =>
  [
    job.organization_id,
    job.actor_id,
    job.booking_id,
    job.revision,
    index + ".jpg",
  ].join("/");

export async function store(provision = false) {
  const storage = getServiceSupabase().storage;
  let { data, error } = await storage.getBucket(bucket);
  if (
    provision &&
    error &&
    ["404", "NoSuchBucket"].includes(String(error.statusCode))
  ) {
    const result = await storage.createBucket(bucket, {
      public: false,
      fileSizeLimit: maxBytes,
      allowedMimeTypes: ["image/jpeg"],
    });
    if (result.error) throw new Error("Could not prepare private storage");
    ({ data, error } = await storage.getBucket(bucket));
  }
  if (
    error ||
    data?.id !== bucket ||
    data.public !== false ||
    Number(data.file_size_limit) !== maxBytes ||
    data.allowed_mime_types?.length !== 1 ||
    data.allowed_mime_types[0] !== "image/jpeg"
  )
    throw new Error("Storage unavailable");
  return storage.from(bucket);
}

// Call only after the database has made this exact attempt inaccessible.
// The old random revision cannot overlap a new claim or a replacement.
// A storage outage must not undo cancellation or expose a partial preview.
async function retire(job: Job) {
  if (!job.levels.length) return;
  try {
    const keys = Array.from({ length: job.levels.length * 2 }, (_, i) =>
      path(job, i),
    );
    const { error } = await (await store()).remove(keys);
    if (error) throw error;
  } catch {
    console.warn("[floor-plans] Inactive preview cleanup deferred");
  }
}

export async function save(
  job: Job,
  index: number,
  jpeg: Uint8Array<ArrayBuffer>,
) {
  if (
    index !== job.completed ||
    index >= job.levels.length * 2 ||
    jpeg.length > maxBytes
  )
    throw new Conflict();
  const { error } = await (
    await store()
  ).upload(path(job, index), jpeg, {
    upsert: false,
    contentType: "image/jpeg",
  });
  if (error) throw error;
  const done = index + 1 === job.levels.length * 2;
  if ((await current(job.booking_id))?.key !== job.source_key)
    throw new Conflict();
  await update(
    job,
    {
      completed: index + 1,
      state: done ? "ready" : "rendering",
      lease_until: done ? null : renew(),
    },
    true,
  );
}

export async function image(booking: string, revision: string, index: number) {
  const job = await read(booking);
  if (
    !job ||
    job.state !== "ready" ||
    revision !== job.revision ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= job.completed ||
    (await current(booking))?.key !== job.source_key
  )
    throw new Conflict();
  const { data, error } = await (await store()).download(path(job, index));
  if (error || !data || data.size > maxBytes || data.type !== "image/jpeg")
    throw new Error("Storage unavailable");
  return data;
}
