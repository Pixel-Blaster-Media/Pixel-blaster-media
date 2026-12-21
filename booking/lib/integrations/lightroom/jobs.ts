import "server-only";
import { randomUUID } from "node:crypto";
import { listingEditPreview } from "@/lib/booking/iguide-photo-keys";
import { activeAdmin } from "@/lib/listing-workflow/review";
import { getCredentialStrict } from "@/lib/integrations/credentials";
import { fotelloMode } from "@/lib/integrations/fotello/access";
import type { Session } from "@/lib/integrations/fotello/editor";
import { fotelloV1 } from "@/lib/integrations/fotello/v1";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";
import { createProductionFinalsRuntime } from "@/lib/media/finals/production";
import { account, accountScope, client } from "./account";
import { checkGalleryCapacity, galleryFor, galleryPhoto, privateStore, sourceGallery } from "./studio";
import { check, digest, reasons, SyncError, type Issue } from "./client";
import { authorizedVersions, originalFromBooking, originalFromFotello, returnForReview } from "./media";
import { allowed, config, type Config } from "./oauth";
import { localId, plan, summary, sync, verifySource, type Plan, type Source } from "./sync";

type Job = Database["public"]["Tables"]["booking_lightroom_jobs"]["Row"];
const table = () => getServiceSupabase().from("booking_lightroom_jobs");
const match = (c: Config, bookingId: string) => ({ ...accountScope(c), booking_id: bookingId });
const iso = (delay = 0) => new Date(Date.now() + delay).toISOString();
const eligible = ["confirmed", "shot", "editing"];
const idle = new Date(0).toISOString();
async function context(c: Config, bookingId: string) {
  check(localId(bookingId), "changed");
  await activeAdmin(c.org, c.actor);
  const db = getServiceSupabase();
  const { data: b, error } = await db
    .from("bookings")
    .select("id,property_id,status,unit_number,owner_id,fotello_listing_id")
    .eq("organization_id", c.org)
    .eq("id", bookingId)
    .maybeSingle();
  check(!error);
  check(b && eligible.includes(b.status), "changed");
  const scope = { organizationId: c.org, bookingId, propertyId: b.property_id };
  const identity = { operator: true, actorId: c.actor, ownerId: b.owner_id, scope };
  const scopeRow = { organization_id: c.org, booking_id: bookingId, property_id: b.property_id };
  const [addr, runtime] = await Promise.all([
    db
      .from("properties")
      .select("street_address,city")
      .eq("organization_id", c.org)
      .eq("id", b.property_id)
      .is("archived_at", null)
      .maybeSingle(),
    c.studio ? null : createProductionFinalsRuntime(identity),
  ]);
  check(!addr.error && addr.data, "changed");
  check(c.studio || runtime, "storage");
  if (c.studio) {
    const owner = await db.from("properties").select("id").match({
      id: b.property_id, owner_id: b.owner_id, organization_id: c.org,
    }).is("archived_at", null).maybeSingle();
    check(!owner.error && owner.data, "changed");
  }
  const versions = runtime ? await authorizedVersions(runtime, identity) : [];
  const address = [addr.data.street_address, b.unit_number ? "Unit " + b.unit_number : "", addr.data.city]
    .filter(Boolean)
    .join(", ");
  return {
    identity,
    runtime,
    versions,
    address,
    scopeRow,
    async fotello(): Promise<Source | null> {
      if (!fotelloMode(c.org, b.status)) return null;
      const r = await db
        .from("booking_fotello_sessions")
        .select("listing_id,state")
        .match(scopeRow)
        .maybeSingle();
      check(!r.error, "fotello");
      const journal = r.data?.state as Pick<Session, "batch" | "claim"> | undefined;
      if (
        !r.data?.listing_id ||
        !journal?.batch ||
        journal.claim ||
        (b.fotello_listing_id && b.fotello_listing_id !== r.data.listing_id)
      )
        return null;
      return { kind: "fotello", listing: r.data.listing_id, shots: journal.batch.shots };
    },
  };
}

async function jobFor(c: Config, bookingId: string) {
  const r = await table().select("*").match(match(c, bookingId)).maybeSingle();
  check(!r.error);
  return r.data;
}
function fingerprint(source: Source) {
  return source.kind === "fotello"
    ? digest(JSON.stringify([source.listing, ...source.shots.map((s) => [s.editId, s.variantId])]))
    : null;
}
export async function status(c: Config, bookingId: string) {
  const [ctx, acct, job] = await Promise.all([context(c, bookingId), account(c), jobFor(c, bookingId)]);
  if (!acct) return { connected: false };
  if (!job) {
    const source = await ctx.fotello();
    const count =
      source?.kind === "fotello" &&
      source.shots.length <= 100 &&
      source.shots.every(
        (s) => s.variantId && s.editId && ["pending", "in_progress", "completed"].includes(s.status),
      )
        ? source.shots.length
        : 0;
    return {
      connected: true,
      automatic: acct.auto_fotello,
      ...(c.studio && { gallery: (await galleryFor(ctx.identity)).map((p) => p.id) }),
      name: ctx.address,
      fotello: count,
      batch: source && count ? fingerprint(source) : null,
    };
  }
  check(
    job.account_id === acct.account_id &&
      job.catalog_id === acct.catalog_id &&
      job.property_id === ctx.scopeRow.property_id &&
      job.owner_id === ctx.identity.ownerId,
    "changed",
  );
  const state = job.state as unknown as Plan;
  check(!!state.studio === !!c.studio, "changed");
  const view = summary(state);
  if (!c.studio && !view.versions.every((id) => ctx.versions.includes(id))) view.versions = [];
  return {
    connected: true,
    job: {
      ...view,
      ...(c.studio && {
        matched: state.studio === "iguide",
        listing: (state.listingPicks ?? []).map(p => {
          const item = state.items.find(i => i.id === p.asset);
          check(item, "changed");
          return {
            version: p.version,
            replace: p.replace,
            current: item.result?.version,
            preview: listingEditPreview(bookingId, p.replace ? item.source : item.id, p.version),
          };
        }),
      }),
      paused: job.paused,
      revision: job.revision,
      checked: job.checked_at,
      working: Date.parse(job.lease_until) > Date.now(),
      issue: job.issue ? (reasons[job.issue as Issue] ?? reasons.provider) : null,
    },
  };
}

// Issued only after the same operator, tenant, booking and property checks as a sync.
export async function signUpload(c: Config, bookingId: string) {
  check(c.studio && await account(c) && !(await jobFor(c, bookingId)), "changed");
  const ctx = await context(c, bookingId);
  return (await privateStore(ctx.identity)).upload();
}

export async function reviewPick(c: Config, bookingId: string, version: string) {
  check(c.studio && localId(version), "changed");
  const ctx = await context(c, bookingId);
  const canRead = async () => {
    const [acct, row] = await Promise.all([account(c), jobFor(c, bookingId)]);
    check(row && acct && row.account_id === acct.account_id && row.catalog_id === acct.catalog_id &&
      row.property_id === ctx.scopeRow.property_id && row.owner_id === ctx.identity.ownerId, "changed");
    const state = row.state as unknown as Plan;
    check(state.studio && summary(state).versions.includes(version), "changed");
    if (state.studio === "iguide") {
      const visible = new Set((await galleryFor(ctx.identity)).map((p) => p.id));
      check(state.items.some(i => i.result?.version === version && visible.has(i.source)), "changed");
    }
  };
  await canRead();
  const bytes = await (await privateStore(ctx.identity)).pick(version);
  const fresh = await context(c, bookingId);
  check(fresh.identity.ownerId === ctx.identity.ownerId && fresh.scopeRow.property_id === ctx.scopeRow.property_id, "changed");
  await canRead();
  return bytes;
}

// A flag in Adobe is never publication consent. Only the operator can choose a
// specific complete return. Commit with the same revision/lease as the worker.
export async function changeListing(c: Config, bookingId: string, body: Record<string, unknown>) {
  const { version, revision, action } = body;
  check(c.studio && localId(version) && localId(revision) &&
    (action === "replace" || action === "add" || action === "undo"), "changed");
  const [ctx, row, acct] = await Promise.all([context(c, bookingId), jobFor(c, bookingId), account(c)]);
  check(row && acct && row.revision === revision && row.account_id === acct.account_id &&
    row.catalog_id === acct.catalog_id && row.property_id === ctx.scopeRow.property_id &&
    row.owner_id === ctx.identity.ownerId, "changed");
  const state = row.state as unknown as Plan;
  check(state.studio, "changed");
  const listing = state.listingPicks ?? [];
  if (action === "undo") {
    // Undo must still work after a Pick is cleared, hidden or rendered again.
    check(listing.some(p => p.version === version), "changed");
    state.listingPicks = listing.filter(p => p.version !== version);
  } else {
    const item = state.items.find(i => i.result?.version === version);
    check(item && !row.issue && (action !== "replace" || state.studio === "iguide"), "changed");
    await reviewPick(c, bookingId, version);
    const prior = listing.findIndex(p => p.asset === item.id);
    const next = { asset: item.id, version, replace: action === "replace" };
    if (prior === -1) listing.push(next);
    else {
      check(listing[prior].replace === next.replace, "changed");
      listing[prior] = next;
    }
    state.listingPicks = listing;
    if (!next.replace) await checkGalleryCapacity(ctx.identity, listing.filter(p => !p.replace).length);
  }
  const update = await table().update({ state: state as unknown as Json, revision: randomUUID() })
    .match({ ...match(c, bookingId), property_id: row.property_id, owner_id: row.owner_id, revision })
    .lte("lease_until", iso()).select("revision").maybeSingle();
  check(!update.error && update.data, "changed");
}

// No retrospective scan. Consume only the post-commit receipt of the current batch.
export async function onSubmission(
  admin: { organizationId: string; userId: string },
  bookingId: string,
  source: Extract<Source, { kind: "fotello" }>,
) {
  const c = config();
  if (!allowed(c, admin)) return;
  await start(
    c,
    bookingId,
    { source: "fotello", count: source.shots.length, batch: fingerprint(source) },
    true,
  );
}
export async function start(c: Config, bookingId: string, body: Record<string, unknown>, automatic = false) {
  const acct = await account(c);
  if (automatic && (!acct?.auto_fotello || (await jobFor(c, bookingId)))) return;
  const ctx = await context(c, bookingId);
  check(acct, "access");
  let source: Source;
  if (body.source === "fotello") {
    const from = await ctx.fotello();
    check(
      from && from.kind === "fotello" && from.shots.length === body.count && fingerprint(from) === body.batch,
      "fotello",
    );
    source = from;
  } else if (c.studio) {
    check(Array.isArray(body.versions) && body.versions.length > 0 && body.versions.length <= 100, "changed");
    if (body.source === "iguide") {
      const visible = new Set((await galleryFor(ctx.identity)).map((p) => p.id));
      check(body.versions.every((id) => visible.has(id)), "changed");
      source = { kind: "iguide", versions: body.versions };
    } else {
      check(body.source === "uploads" && body.versions.every(localId), "changed");
      source = { kind: "booking", versions: body.versions };
    }
  } else {
    check(
      body.source === "booking" &&
        Array.isArray(body.versions) &&
        body.versions.every((id) => localId(id) && ctx.versions.includes(id)),
      "changed",
    );
    source = { kind: "booking", versions: body.versions };
  }
  const state = plan(ctx.address, source);
  if (c.studio) {
    await privateStore(ctx.identity);
    state.studio = source.kind === "booking" ? "uploads" : source.kind;
  }
  check(ctx.versions.length + state.items.length <= 100, "storage");
  const saved = await table().insert({
    ...ctx.scopeRow,
    actor_id: c.actor,
    owner_id: ctx.identity.ownerId,
    account_id: acct.account_id,
    catalog_id: acct.catalog_id,
    state: state as unknown as Json,
    revision: randomUUID(),
  });
  check(!saved.error, "changed");
}
export async function toggle(c: Config, bookingId: string, revision: unknown, pause: boolean) {
  check(localId(revision), "changed");
  if (!pause) await status(c, bookingId);
  const r = await table()
    .update({
      paused: pause,
      revision: randomUUID(),
      issue: null,
      next_at: iso(),
      lease_until: idle,
      attempts: 0,
    })
    .match(match(c, bookingId))
    .eq("revision", revision)
    .select("revision")
    .single();
  check(!r.error && r.data, "changed");
}

async function run(c: Config, row: Job, deadline: number) {
  const scope = match(c, row.booking_id);
  const revision = randomUUID();
  const claimed = await table()
    .update({ revision, lease_until: iso(150000) })
    .match(scope)
    .eq("revision", row.revision)
    .eq("paused", false)
    .lte("lease_until", iso())
    .select("revision")
    .maybeSingle();
  check(!claimed.error);
  if (!claimed.data) return;
  const job = row.state as unknown as Plan;
  let issue: Issue | null = null;
  try {
    const ctx = await context(c, row.booking_id);
    check(ctx.scopeRow.property_id === row.property_id && ctx.identity.ownerId === row.owner_id, "changed");
    check(!!job.studio === !!c.studio, "changed");
    const gallery = job.studio === "iguide" ? await sourceGallery(ctx.identity) : null;
    const active = new Set(gallery?.visible.map(p => p.id));
    // An already linked, now hidden original is skipped, not re-imported. An
    // unlinked hidden photo or a missing source still stops the transfer.
    if (gallery) check(job.items.every(i => i.phase === "linked" || active.has(i.source)), "changed");
    const source: Source | null = job.listing
      ? await ctx.fotello()
      : gallery
        ? { kind: "iguide", versions: gallery.ids }
        : { kind: "booking", versions: job.studio === "uploads" ? job.items.map((i) => i.source) : ctx.versions };
    check(source, "changed");
    verifySource(job, source);
    const linked = await client(c, row);
    let store: Awaited<ReturnType<typeof privateStore>> | undefined;
    const workingCopies = async () => (store ??= await privateStore(ctx.identity));
    const key =
      job.listing && job.items.some((i) => i.phase === "new" || i.phase === "asset")
        ? await getCredentialStrict("fotello", "api_key", "FOTELLO_API_KEY", c.org)
        : null;
    const checkActive = async () => {
      const [a, b] = await Promise.all([
        account(c),
        getServiceSupabase()
          .from("bookings")
          .select("status")
          .eq("organization_id", c.org)
          .eq("id", row.booking_id)
          .eq("property_id", row.property_id)
          .eq("owner_id", row.owner_id)
          .maybeSingle(),
      ]);
      check(a?.revision === linked.revision, "access");
      check(b.data && eligible.includes(b.data.status), "changed");
    };
    await sync(job, {
      adobe: linked.adobe,
      ...(gallery && { includePick: (item: typeof job.items[number]) => active.has(item.source) }),
      canRun: () => Date.now() < deadline,
      async checkpoint() {
        const updated = await table()
          .update({ state: job as unknown as Json })
          .match(scope)
          .eq("revision", revision)
          .eq("paused", false)
          .gt("lease_until", iso())
          .select("revision")
          .single();
        check(!updated.error && updated.data, "changed");
      },
      async original(item) {
        await checkActive();
        if (job.studio === "uploads") return (await workingCopies()).original(item.source);
        if (job.studio === "iguide") return galleryPhoto(ctx.identity, item.source);
        if (!job.listing) {
          check(ctx.runtime, "storage");
          return originalFromBooking(ctx.runtime, ctx.identity, item.source);
        }
        check(key, "fotello");
        return originalFromFotello(fotelloV1(key), job.listing, item);
      },
      async accept(bytes, item) {
        await checkActive();
        try {
          if (job.studio) return await (await workingCopies()).accept(bytes, item);
          check(ctx.runtime, "storage");
          return await returnForReview(ctx.runtime, ctx.identity, bytes);
        } catch (error) {
          throw error instanceof SyncError ? error : new SyncError("storage");
        }
      },
    });
  } catch (error) {
    issue = error instanceof SyncError ? error.kind : "provider";
  }
  const attempts = issue ? row.attempts + 1 : 0;
  const paused =
    issue === "changed" ||
    issue === "access" ||
    issue === "album" ||
    issue === "size" ||
    issue === "quota" ||
    attempts >= 5;
  const update = await table()
    .update({
      lease_until: idle,
      issue,
      attempts,
      paused,
      next_at: iso(issue ? Math.min(30, 2 ** attempts) * 60000 : 60000),
      checked_at: issue ? row.checked_at : iso(),
      revision: randomUUID(),
    })
    .match(scope)
    .eq("revision", revision);
  check(!update.error);
}

// One fair, leased queue. The same runner handles the initial request and later cron ticks.
export async function tick(bookingId?: string) {
  const c = config();
  if (!c) return;
  const deadline = Date.now() + 27000;
  const query = table().select("*").match(accountScope(c)).eq("paused", false).lte("lease_until", iso());
  const due = await (bookingId ? query.eq("booking_id", bookingId) : query.lte("next_at", iso()))
    .order("next_at")
    .limit(4);
  check(!due.error);
  for (const row of due.data ?? []) {
    if (Date.now() >= deadline) break;
    await run(c, row, deadline);
  }
}
