import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { AdminContext } from "@/lib/auth/require-admin";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";
import { emptyStitchOrder, processStitch, requestStitchPermit } from "./portal-client";
import { signStitchPart } from "./stitch-ticket";
import { validScanSize, SCAN_PART } from "./stitch-file";
import { stitchStore, validStitchPermit, type Transfer } from "./stitch-storage";

type Admin = Pick<AdminContext, "organizationId" | "userId">;
type Job = Pick<
  Database["public"]["Tables"]["iguide_jobs"]["Row"],
  | "id"
  | "status"
  | "booking_id"
  | "property_id"
  | "iguide_id"
  | "work_order_id"
  | "updated_at"
  | "raw_create_response"
>;
type Scan = {
  organizationId: string;
  booking: string;
  property: string;
  tour: string;
  order: string;
  job: Job;
  original: Record<string, Json | undefined>;
};
const FIELD = "_pbmStitchV1";

export function scanEnabled() {
  return (
    process.env.IGUIDE_STITCH_UPLOAD === "true" &&
    /^[\da-f]{64}$/i.test(process.env.IGUIDE_STITCH_KEY_HEX ?? "")
  );
}

// Keep temporary S3 credentials and the processing token off the phone.
// Only an authenticated ciphertext accompanies the existing private job
// receipt, while a transfer is open. Erase it on submission or discard.
function aad(s: Scan) {
  return Buffer.from(
    JSON.stringify([FIELD, s.organizationId, s.job.id, s.booking, s.property, s.tour, s.order]),
  );
}
function seal(s: Scan, transfer: Transfer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.IGUIDE_STITCH_KEY_HEX!, "hex"),
    iv,
  );
  cipher.setAAD(aad(s));
  const data = Buffer.concat([cipher.update(JSON.stringify(transfer)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
function open(s: Scan): Transfer {
  const field = s.original[FIELD];
  if (typeof field !== "string" || field.length > 110000) throw Error("No transfer.");
  const data = Buffer.from(field, "base64url");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.IGUIDE_STITCH_KEY_HEX!, "hex"),
    data.subarray(0, 12),
  );
  cipher.setAAD(aad(s));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}

async function load(admin: Admin, booking: string): Promise<Scan | null> {
  const { organizationId } = admin;
  const db = getServiceSupabase();
  const { data: job, error } = await db
    .from("iguide_jobs")
    .select(
      "id,status,booking_id,property_id,iguide_id,work_order_id,updated_at,raw_create_response",
    )
    .eq("organization_id", organizationId)
    .eq("booking_id", booking)
    .eq("match_source", "booking_created")
    .maybeSingle<Job>();
  if (
    error ||
    !job ||
    !job.work_order_id ||
    !/^ig[A-Za-z0-9]{4,32}$/.test(job.iguide_id) ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(job.work_order_id)
  )
    return null;
  const original = job.raw_create_response;
  if (
    !original ||
    typeof original !== "object" ||
    Array.isArray(original) ||
    original.pbmPackage === "photos" ||
    original.id !== job.iguide_id ||
    original.workOrderId !== job.work_order_id
  )
    return null;
  const { data, error: bookingError } = await db
    .from("bookings")
    .select("id")
    .eq("id", booking)
    .eq("organization_id", organizationId)
    .eq("property_id", job.property_id)
    .eq("iguide_portal_id", job.iguide_id)
    .in("status", ["confirmed", "shot", "editing"])
    .maybeSingle();
  if (!data || bookingError) return null;
  return {
    organizationId,
    booking,
    property: job.property_id,
    tour: job.iguide_id,
    order: job.work_order_id,
    job,
    original,
  };
}

// Every transition compares the exact version read. Only the winner can
// complete an upload or ask iGUIDE to process it. A ready callback always wins.
async function transition(s: Scan, status: string, transfer?: Transfer) {
  const raw = { ...s.original };
  if (transfer) raw[FIELD] = seal(s, transfer);
  else delete raw[FIELD];
  const { data, error } = await getServiceSupabase()
    .from("iguide_jobs")
    .update({ status, raw_create_response: raw })
    .eq("id", s.job.id)
    .eq("organization_id", s.organizationId)
    .eq("booking_id", s.booking)
    .eq("property_id", s.property)
    .eq("iguide_id", s.tour)
    .eq("work_order_id", s.order)
    .eq("match_source", "booking_created")
    .eq("status", s.job.status)
    .eq("updated_at", s.job.updated_at)
    .select("updated_at")
    .maybeSingle();
  return !error && data?.updated_at
    ? { ...s, original: raw, job: { ...s.job, status, updated_at: data.updated_at } }
    : null;
}
async function current(admin: Admin, s: Scan) {
  const fresh = await load(admin, s.booking);
  return (
    !!fresh &&
    fresh.job.updated_at === s.job.updated_at &&
    fresh.job.status === s.job.status &&
    aad(s).equals(aad(fresh))
  );
}
const failure = (error: string) => ({ ok: false as const, error });
const changed = failure(
  "This booking or iGUIDE job changed. Reload the booking and check the linked tour.",
);
const check = failure(
  "Check the work order in iGUIDE before trying again. Processing could not be confirmed.",
);

async function begin(admin: Admin, s: Scan, size: number) {
  if (s.job.status !== "created" || s.original[FIELD] || !validScanSize(size)) return changed;
  if (!(await emptyStitchOrder(s)))
    return failure("Could not confirm an empty work order. Check the linked job in iGUIDE.");
  // Reserve the job before requesting temporary credentials, including when
  // two tabs or a network retry request a permit at the same time.
  const claim = await transition(s, "starting");
  if (!claim) return changed;
  try {
    if (!(await current(admin, claim))) {
      await transition(claim, "created");
      return changed;
    }
    const permit = await requestStitchPermit(s, size);
    if (!validStitchPermit(permit)) {
      await transition(claim, "created");
      return failure(
        "iGUIDE did not provide a usable upload permit. Open the linked job to check it.",
      );
    }
    const store = stitchStore(permit);
    try {
      const uploadId = await store.open();
      const t = {
        permit,
        uploadId,
        size,
        nonce: randomUUID(),
        actor: admin.userId,
        expires: Date.now() + 23 * 3600_000,
      };
      if (!(await current(admin, claim)) || !(await transition(claim, "uploading", t))) {
        await store.abort(uploadId);
        await transition(claim, "created");
        return changed;
      }
      return { ok: true as const, nonce: t.nonce, size };
    } finally {
      store.close();
    }
  } catch {
    await transition(claim, "created");
    return failure("The transfer could not start. Reload the booking and check the work order.");
  }
}

async function submit(admin: Admin, s: Scan, t: Transfer, store: ReturnType<typeof stitchStore>) {
  const parts = await store.parts(t);
  if (!parts) return failure("The scan is incomplete. Finish uploading before submitting.");
  if (!(await emptyStitchOrder(s, t.permit.id)) || !(await current(admin, s))) return changed;
  // Never reissue a potentially billable request after a lost response.
  const claim = await transition(s, "submitting");
  if (!claim) return changed;
  try {
    await store.complete(t, parts);
    if (!(await current(admin, claim)) || !(await processStitch(s, t.permit)))
      throw Error("Unconfirmed.");
  } catch {
    await transition(claim, "needs_review");
    return check;
  }
  await transition(claim, "processing");
  return { ok: true as const, submitted: true };
}

export async function scanOperation(admin: Admin, booking: string, body: unknown) {
  if (!scanEnabled() || !body || typeof body !== "object" || Array.isArray(body)) return changed;
  const { op, tour, order, nonce, part, size, confirm, digest } = body as Record<string, unknown>;
  const s = await load(admin, booking);
  if (!s || s.tour !== tour || s.order !== order) return changed;
  if (op === "start" && typeof size === "number") return begin(admin, s, size);
  if (s.job.status !== "uploading") return changed;
  const t = open(s);
  if (t.actor !== admin.userId)
    return failure("The person who started this upload must finish or discard it.");
  if (op === "recover") return { ok: true as const, nonce: t.nonce, size: t.size };
  if (t.nonce !== nonce) return changed;
  const store = stitchStore(t.permit);
  try {
    if (op === "discard") {
      const claimed = await transition(s, "discarding");
      if (!claimed) return changed;
      try {
        await store.abort(t.uploadId);
      } catch {
        await transition(claimed, "needs_review");
        return failure("Discard could not be confirmed. Check iGUIDE before uploading again.");
      }
      return (await transition(claimed, "created")) ? { ok: true as const } : changed;
    }
    if (Date.now() >= t.expires)
      return failure("Upload window expired. Discard the unfinished transfer and start again.");
    if (
      op === "sign" &&
      typeof part === "number" &&
      Number.isInteger(part) &&
      part > 0 &&
      part <= Math.ceil(t.size / SCAN_PART) &&
      typeof digest === "string" &&
      /^[a-f0-9]{64}$/.test(digest)
    ) {
      const url = await store.sign(t, part);
      const length = Math.min(SCAN_PART, t.size - (part - 1) * SCAN_PART);
      const ticket = signStitchPart(url, length, digest, process.env.IGUIDE_STITCH_KEY_HEX!);
      return { ok: true as const, url, ticket };
    }
    if (op === "submit" && confirm === true) return await submit(admin, s, t, store);
    return changed;
  } finally {
    // Await asynchronous completion before releasing the S3 client.
    store.close();
  }
}
