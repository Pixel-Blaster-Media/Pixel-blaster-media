import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { getCredentialStrict } from "@/lib/integrations/credentials";
import { fotelloMode } from "@/lib/integrations/fotello/access";
import { EditorError, MAX_FILES, validId, type Session } from "@/lib/integrations/fotello/editor";
import { fotelloV1 } from "@/lib/integrations/fotello/v1";
import { digest } from "@/lib/integrations/lightroom/client";
import { downloadFotelloVariant } from "@/lib/integrations/lightroom/media";
import { localId } from "@/lib/integrations/lightroom/sync";
import { checkGalleryCapacity, privateStore } from "@/lib/integrations/lightroom/studio";
import { activeAdmin } from "@/lib/listing-workflow/review";
import { additions, canAddPhotos, photoOperator } from "./listing-edits";

type Admin = { organizationId: string; userId: string };
const changed = "The shoot or gallery changed. Close the picker and reopen it to check the photos.";
function requireMatch(condition: unknown, message = changed): asserts condition {
  if (!condition) throw new EditorError(message, 409);
}

async function context(admin: Admin, bookingId: string) {
  if (!photoOperator(admin) || !localId(bookingId)) throw new EditorError("Booking unavailable.", 404);
  const db = getServiceSupabase();
  const { organizationId, userId: actorId } = admin;
  const { data: b, error } = await db
    .from("bookings")
    .select("id,property_id,owner_id,status,unit_number,fotello_listing_id,realtor_media_access")
    .match({ organization_id: organizationId, id: bookingId })
    .maybeSingle();
  requireMatch(!error && b && canAddPhotos(admin, b.status));
  const propertyId = b.property_id,
    ownerId = b.owner_id;
  const [property, owner] = await Promise.all([
    db
      .from("properties")
      .select("street_address,city")
      .match({ organization_id: organizationId, id: propertyId, owner_id: ownerId })
      .is("archived_at", null)
      .maybeSingle(),
    db
      .from("profiles")
      .select("id")
      .match({ organization_id: organizationId, id: ownerId })
      .is("archived_at", null)
      .maybeSingle(),
    activeAdmin(organizationId, actorId),
  ]);
  requireMatch(!property.error && property.data && !owner.error && owner.data);
  const name = [
    property.data.street_address,
    b.unit_number && "Unit " + b.unit_number,
    property.data.city,
  ]
    .filter(Boolean)
    .join(", ");
  const scope = { organization_id: organizationId, booking_id: bookingId, property_id: propertyId };
  const match = { ...scope, owner_id: ownerId, actor_id: actorId };
  const identity = { actorId, ownerId, scope: { organizationId, bookingId, propertyId } };
  const key = digest(JSON.stringify([match, name, b.realtor_media_access]));
  return { identity, key, name, match, scope, booking: b };
}
type Context = Awaited<ReturnType<typeof context>>;

async function read(ctx: Context) {
  const { data, error } = await getServiceSupabase()
    .from("booking_listing_photos")
    .select("pending,published,revision,gallery_revision,last_count")
    .match(ctx.match)
    .maybeSingle();
  requireMatch(!error, "The listing photo library is unavailable. Please retry.");
  return {
    published: additions(data?.published ?? []),
    pending: additions(data?.pending ?? []),
    revision: data?.revision ?? null,
    gallery: data?.gallery_revision ?? null,
    lastCount: data?.last_count ?? 0,
  };
}
type Library = Awaited<ReturnType<typeof read>>;

// Each write compares the last row revision. Preparing a private upload
// must never invalidate a gallery review or roll back another tab's changes.
async function save(ctx: Context, state: Library) {
  const table = getServiceSupabase().from("booking_listing_photos");
  const values = {
    pending: state.pending as Json,
    published: state.published as Json,
    gallery_revision: state.gallery,
    revision: randomUUID(),
    last_count: state.lastCount,
  };
  const query = state.revision
    ? table.update(values).match(ctx.match).eq("revision", state.revision)
    : table.insert({ ...ctx.match, ...values });
  const result = await query.select("revision").maybeSingle();
  requireMatch(!result.error && result.data?.revision === values.revision);
}

// Only individual completed receipts from this booking. Never accept a provider
// URL, listing, edit ID, storage path or image version supplied by the client.
async function receipts(ctx: Context) {
  const { scope, booking } = ctx;
  requireMatch(fotelloMode(scope.organization_id, booking.status), "Fotello is unavailable here.");
  const { data, error } = await getServiceSupabase()
    .from("booking_fotello_sessions")
    .select("listing_id,state")
    .match(scope)
    .maybeSingle();
  requireMatch(!error);
  const listing = data?.listing_id;
  if (data && booking.fotello_listing_id) requireMatch(listing === booking.fotello_listing_id);
  const journal = data?.state as Pick<Session, "batch" | "claim"> | undefined;
  const shots = journal?.batch?.shots ?? [];
  const linked = !!(listing || booking.fotello_listing_id);
  requireMatch(!journal?.claim, "A Fotello order is awaiting confirmation. Check its status first.");
  requireMatch(shots.length <= MAX_FILES && (!listing || validId(listing)));
  const ready = shots.flatMap(({ status, editId: edit, variantId: source }, index) => {
    if (!listing || status !== "completed") return [];
    requireMatch(edit && source && validId(edit) && validId(source));
    const receipt = digest(JSON.stringify([listing, edit, source]));
    return [{ listing, edit, source, receipt, index }];
  });
  requireMatch(new Set(ready.map((item) => item.receipt)).size === ready.length);
  return { linked, ready, total: shots.length };
}

async function latest(ctx: Context, receipt: string | null) {
  const fresh = await context(
    { userId: ctx.match.actor_id, organizationId: ctx.scope.organization_id },
    ctx.scope.booking_id,
  );
  requireMatch(fresh.key === ctx.key);
  if (receipt) requireMatch((await receipts(fresh)).ready.some((p) => p.receipt === receipt));
  return fresh;
}

async function fetchShot(ctx: Context, receipt: unknown, size: "mls" | "original") {
  const shot = (await receipts(ctx)).ready.find((item) => item.receipt === receipt);
  requireMatch(shot);
  const key = await getCredentialStrict(
    "fotello",
    "api_key",
    "FOTELLO_API_KEY",
    ctx.scope.organization_id,
  );
  requireMatch(key, "Check the Fotello connection in Settings.");
  const bytes = await downloadFotelloVariant(fotelloV1(key), shot.listing, shot, size);
  requireMatch(bytes, "This photo is still being edited. Check again shortly.");
  return { bytes, receipt: shot.receipt };
}

async function preview(ctx: Context, state: Library, receipt: unknown) {
  requireMatch(typeof receipt === "string");
  if (state.published.some((item) => item.receipt === receipt)) return { added: true };
  // Browsing doesn't write anything, request the original or reveal a provider URL.
  const { bytes } = await fetchShot(ctx, receipt, "mls");
  const jpeg = await sharp(bytes, { failOn: "warning", limitInputPixels: 80000000 })
    .timeout({ seconds: 15 })
    .rotate()
    .resize(1080, 1080, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 81 })
    .toBuffer();
  await latest(ctx, receipt);
  return { added: false, image: jpeg.toString("base64") };
}

async function prepare(ctx: Context, state: Library, body: Record<string, unknown>) {
  const store = await privateStore(ctx.identity);
  const fromFotello = body.op === "import";
  let receipt: string | null = null;
  let bytes: Buffer;
  let uploadId: string | undefined;
  if (fromFotello) {
    requireMatch(body.confirm === true && typeof body.receipt === "string");
    const existing = state.published.find((p) => p.receipt === body.receipt);
    if (existing) return { added: true, asset: existing.asset };
    const shot = await fetchShot(ctx, body.receipt, "original");
    receipt = shot.receipt;
    bytes = shot.bytes;
  } else {
    requireMatch(body.op === "verify" && localId(body.upload) && typeof body.hash === "string");
    uploadId = body.upload;
    bytes = await store.incoming(uploadId);
    requireMatch(
      digest(bytes) === body.hash,
      "The upload did not match the selected JPEG. Try it again.",
    );
  }

  // The same JPEG from either source gets the same opaque slot in this shoot.
  const asset = digest("listing/" + ctx.scope.booking_id + "/" + digest(bytes)).slice(0, 32);
  const prior = state.pending.find((p) => p.asset === asset);
  const added = state.published.some((p) => p.asset === asset);
  const version = added || prior ? prior?.version : await store.accept(bytes, { id: asset });
  const fresh = await latest(ctx, receipt);
  if (!added && (!prior || prior.receipt !== receipt)) {
    requireMatch(version);
    state.pending = state.pending.filter((item) => item.asset !== asset);
    state.pending.push({ asset, version, receipt, source: fromFotello ? "fotello" : "device" });
    // Bound the private cache independently of the gallery. An evicted
    // reference always needs a fresh review before it may be published.
    state.pending = state.pending.slice(-1000);
    await save(fresh, state);
  }
  if (uploadId) await store.clearIncoming(uploadId).catch(() => {});
  return { asset, added };
}

export async function finishedPhotos(admin: Admin, bookingId: string, body: Record<string, unknown>) {
  const ctx = await context(admin, bookingId);
  const state = await read(ctx);
  const { op, source } = body;
  if (op === "status") {
    const base = {
      name: ctx.name,
      key: ctx.key,
      gallery: state.gallery,
      download: ctx.booking.realtor_media_access === "download",
    };
    if (source === "device") return base;
    requireMatch(source === "fotello");
    const { linked, ready, total } = await receipts(ctx);
    return {
      ...base,
      linked,
      total,
      ready: ready.map(({ receipt, index }) => ({
        receipt,
        index,
        added: state.published.some((p) => p.receipt === receipt),
      })),
    };
  }

  requireMatch(body.key === ctx.key && body.gallery === state.gallery);
  if (op === "upload") return (await privateStore(ctx.identity)).upload("incoming");
  if (op === "preview") return preview(ctx, state, body.receipt);
  if (op === "verify" || op === "import") return prepare(ctx, state, body);
  if (op === "undo") {
    requireMatch(state.gallery && state.lastCount > 0 && state.lastCount <= state.published.length);
    state.pending.push(...state.published.splice(-state.lastCount));
    state.pending = state.pending.slice(-1000);
    state.lastCount = 0;
  } else {
    requireMatch(op === "add" && body.confirm === true && (source === "device" || source === "fotello"));
    const ids = body.assets;
    requireMatch(
      Array.isArray(ids) && ids.length && ids.length <= MAX_FILES && new Set(ids).size === ids.length,
    );
    const eligible =
      source === "fotello" ? new Set((await receipts(ctx)).ready.map((s) => s.receipt)) : null;
    const selected = ids.map((id) => {
      const photo = state.pending.find((item) => item.asset === id);
      requireMatch(
        photo &&
          photo.source === source &&
          (!eligible || (photo.receipt && eligible.has(photo.receipt))),
      );
      return photo;
    });
    const used = new Set(ids);
    requireMatch(!state.published.some((p) => used.has(p.asset)));
    await checkGalleryCapacity(ctx.identity, state.published.length + ids.length, true);
    state.pending = state.pending.filter((p) => !used.has(p.asset));
    state.published.push(...selected);
    state.lastCount = selected.length;
  }
  state.gallery = randomUUID();
  await save(ctx, state);
  return {
    gallery: state.gallery,
    count: state.lastCount,
    fotello: state.published.filter((p) => p.source === "fotello").length,
  };
}
