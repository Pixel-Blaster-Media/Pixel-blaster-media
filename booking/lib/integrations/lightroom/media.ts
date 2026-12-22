import { randomUUID } from "node:crypto";
import type { FinalsIdentity, FinalsRuntime } from "../../media/finals/http.ts";
import {
  common,
  currentFinals,
  finalObjectResponse,
  id,
  list,
  record,
} from "../../media/finals/application.ts";
import { createFinalIntent, processFinalIntent, verifyFinalJpeg } from "../../media/finals/ingest.ts";
import { packageRpc } from "../../media/finals/package-runtime.ts";
import { inspectMediaObjectKey } from "../../media/storage/keys.ts";
import type { FotelloV1 } from "../fotello/v1.ts";
import type { Item } from "./sync.ts";
import { check, digest, jpeg, SyncError } from "./client.ts";

export async function validate(data: Buffer) {
  try {
    await verifyFinalJpeg(data, digest(data), data.length);
  } catch {
    throw new SyncError("size");
  }
  return data;
}

// Only individual variants from the pre-existing Fotello journal. No ZIP guessing,
// no edit submissions, no API key on the separate signed download request.
export async function originalFromFotello(
  provider: Pick<FotelloV1, "poll" | "download">,
  listing: string,
  item: Pick<Item, "edit" | "source">,
  send = fetch,
) {
  const bytes = await downloadFotelloVariant(provider, listing, item, "original", send);
  return bytes && validate(bytes);
}

// A picker decodes a bounded MLS-size rendition. Full-size originals are
// fetched only for checked items and validated by the immutable store.
export async function downloadFotelloVariant(
  provider: Pick<FotelloV1, "poll" | "download">,
  listing: string,
  item: Pick<Item, "edit" | "source">,
  size: "original" | "mls",
  send = fetch,
) {
  check(item.edit, "fotello");
  const status = await provider.poll(item.edit);
  check(
    status.variantId === item.source && status.status !== "failed" && status.status !== "locked",
    "fotello",
  );
  if (status.status !== "completed") return null;
  const { url, counts } = await provider.download(listing, item.source, size);
  check(counts.total === 1 && counts.processed === 1, "fotello");
  const location = new URL(url);
  check(
    location.origin === "https://storage.googleapis.com" &&
      !location.username &&
      !location.password &&
      /^\/fotello-(?:data|temp-downloads)\//.test(location.pathname),
    "fotello",
  );
  return jpeg(await send(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) }));
}

export async function authorizedVersions(runtime: FinalsRuntime, identity: FinalsIdentity) {
  const state = await currentFinals(runtime, identity);
  check(identity.operator && !state.complete && !state.release, "changed");
  return list(state.versions)
    .filter(
      (v) =>
        v.ingest_state === "accepted" &&
        (!v.rights_expires_at || Date.parse(String(v.rights_expires_at)) > Date.now()) &&
        (!v.rights_effective_at || Date.parse(String(v.rights_effective_at)) <= Date.now()),
    )
    .map((v) => id(v.id));
}

export async function originalFromBooking(runtime: FinalsRuntime, identity: FinalsIdentity, version: string) {
  const state = await currentFinals(runtime, identity);
  const r = await finalObjectResponse(runtime, identity, state, new URLSearchParams({ review: id(version) }));
  check(r?.ok, "changed");
  return validate(await jpeg(r));
}

// Reuse the private ingest job, checksum, quarantine and acceptance path.
// No release creation, gallery mutation, provider re-upload or delivery.
export async function returnForReview(runtime: FinalsRuntime, identity: FinalsIdentity, bytes: Buffer) {
  check(identity.operator, "access");
  await validate(bytes);
  const sha256 = digest(bytes);
  const intent = record(
    await createFinalIntent({
      ...runtime,
      ...identity,
      db: {
        rpc: (name, args) =>
          runtime.db.rpc(name === "photo_finals_create_intent" ? "photo_finals_recover_intent" : name, args),
      },
      requestId: randomUUID(),
      intentId: randomUUID(),
      sha256,
      byteSize: bytes.length,
    }),
  );
  const jobId = id(intent.id);
  if (intent.completed_at && intent.state === "accepted") return id(intent.finals_version_id);
  check(!intent.completed_at && Date.parse(String(intent.finals_deadline)) > Date.now(), "storage");
  const target = record(
    await packageRpc(runtime.db, "photo_finals_upload_target", { ...common(identity), p_job: jobId }),
  );
  const object = inspectMediaObjectKey(String(target.finals_quarantine_key), identity.scope.organizationId);
  check(
    object.objectClass === "quarantine" &&
      object.key.startsWith("quarantine/" + identity.scope.organizationId + "/" + jobId + "/") &&
      target.finals_sha256 === "\\x" + sha256 &&
      Number(target.finals_byte_size) === bytes.length,
    "storage",
  );
  try {
    await runtime.storage.putBufferCreateOnly({
      key: object.key,
      bytes,
      sha256,
      contentType: "image/jpeg",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // A retry can find a completed PUT. Only processFinalIntent's verified read can accept it.
    const head = await runtime.storage.head(object.key, AbortSignal.timeout(10000));
    check(head.sha256 === sha256 && head.bytes === bytes.length, "storage");
  }
  const accepted = await processFinalIntent({ ...runtime, ...identity, jobId, workerId: "lightroom-cloud" });
  check(accepted.status === "accepted" && accepted.versionId === intent.finals_version_id, "storage");
  return id(accepted.versionId);
}
