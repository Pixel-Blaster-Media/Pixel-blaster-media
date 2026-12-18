import "server-only";

import { createHash } from "node:crypto";
import { ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { claimStudioSlot, LISTING_STUDIO_CAP, pilotIncludes, remainingPhotoCredits, type QuotaResult, type StudioIdentity, type StudioKind } from "./quota";

import { iguideTrial } from "./iguide-trial";
import { listingStudioClientPhotoRolloutEnabled } from "./client-rollout";

/** The production candidate never uses a preview or shared provider key. */
export async function getListingStudioKey(identity: StudioIdentity) {
  return isListingStudioPilot(identity) ? process.env.LISTING_STUDIO_CLIENT_OPENAI_API_KEY?.trim() || null : null;
}

function quotaConfig() {
  const account = process.env.LISTING_STUDIO_R2_ACCOUNT_ID ?? "";
  const bucket = process.env.LISTING_STUDIO_R2_QUOTA_BUCKET ?? "";
  const accessKeyId = process.env.LISTING_STUDIO_R2_ACCESS_KEY_ID ?? "";
  const secretAccessKey = process.env.LISTING_STUDIO_R2_SECRET_ACCESS_KEY ?? "";
  if (
    process.env.LISTING_STUDIO_QUOTA_ACK !== "private-nonexpiring-atomic-r2-v1" ||
    !/^[a-f0-9]{32}$/.test(account) ||
    bucket !== "pb-listing-studio-pilot-quota" ||
    bucket === process.env.PHOTO_FINALS_R2_BUCKET ||
    accessKeyId === process.env.PHOTO_FINALS_R2_ACCESS_KEY_ID ||
    secretAccessKey === process.env.PHOTO_FINALS_R2_SECRET_ACCESS_KEY ||
    !/^[a-f0-9]{32}$/.test(accessKeyId) ||
    !/^[a-f0-9]{64}$/.test(secretAccessKey)
  ) return null;
  return { account, bucket, accessKeyId, secretAccessKey };
}

export function isListingStudioPilot(identity: StudioIdentity) {
  const allowed = process.env.LISTING_STUDIO_PILOT_USERS;
  // First release is intentionally one opted-in photographer, never a whole org.
  return listingStudioClientPhotoRolloutEnabled(process.env) && !!allowed && !allowed.includes(",") &&
    pilotIncludes(allowed, identity) && quotaConfig() !== null;
}

// Both sources debit the same permanent organization-wide quota. Only the
// authenticated iGUIDE route can opt into the separate delivery approval.
type QuotaActor = StudioIdentity & { iguideBooking?: string };
export function canUseStudioQuota(identity: QuotaActor) {
  if (identity.iguideBooking === undefined) return isListingStudioPilot(identity);
  const trial = iguideTrial();
  return !!trial && trial.bookingId === identity.iguideBooking && trial.userId === identity.userId &&
    trial.organizationId === identity.organizationId && quotaConfig() !== null;
}

/** The same submission may arrive twice, including after a lost response.
 * Never retry a claimed submission; a fresh user action gets a fresh ID.
 * Retain these private small markers for the lifetime of the pilot.
 */
export async function claimListingStudioPhotoRequest(identity: QuotaActor, requestId: string): Promise<"ok" | "duplicate" | "unavailable"> {
  if (!canUseStudioQuota(identity) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId)) return "unavailable";
  const config = quotaConfig();
  if (!config) return "unavailable";
  const owner = createHash("sha256").update(identity.organizationId.toLowerCase() + ":" + identity.userId.toLowerCase()).digest("hex");
  const client = new S3Client({
    region: "auto", endpoint: `https://${config.account}.r2.cloudflarestorage.com`,
    credentials: {accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey},
    requestHandler: new NodeHttpHandler({connectionTimeout: 1000, requestTimeout: 3000}),
    maxAttempts: 1,
  });
  try {
    await client.send(new PutObjectCommand({
      Bucket: config.bucket, Key: `listing-studio/pilot-v1/requests/${owner}/${requestId}`,
      Body: "1", ContentLength: 1, ContentType: "text/plain", IfNoneMatch: "*",
    }), {abortSignal: AbortSignal.timeout(5000)});
    return "ok";
  } catch (error) {
    return (error as {$metadata?: {httpStatusCode?: number}} | null)?.$metadata?.httpStatusCode === 412
      ? "duplicate" : "unavailable";
  } finally {
    client.destroy();
  }
}

// Preserve the existing organization-wide pilot namespace, including all
// previous charges. Never construct a second allowance from a user or booking.
function photoSlots(input: QuotaActor) {
  if (!canUseStudioQuota(input)) return null;
  const config = quotaConfig();
  if (!config) return null;
  const company = createHash("sha256").update(input.organizationId.toLowerCase()).digest("hex");
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestHandler: new NodeHttpHandler({ connectionTimeout: 1000, requestTimeout: 3000 }),
    maxAttempts: 1,
  });
  return {client, bucket: config.bucket, prefix: `listing-studio/pilot-v1/${company}/photo/`};
}

export async function availableListingStudioPhotos(identity: QuotaActor) {
  const slots = photoSlots(identity);
  if (!slots) return null;
  const {client, bucket, prefix} = slots;
  try {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: bucket, Prefix: prefix, MaxKeys: LISTING_STUDIO_CAP.photo + 1,
    }), {abortSignal: AbortSignal.timeout(5000)});
    const keys = (result.Contents ?? []).map(row => row.Key);
    if (result.KeyCount !== keys.length) return null;
    return remainingPhotoCredits(prefix, keys, result.IsTruncated);
  } catch {
    return null;
  } finally {
    client.destroy();
  }
}

export async function reserveListingStudioUse(input: QuotaActor & {kind: StudioKind}, minimumAvailable = 1): Promise<QuotaResult> {
  if (input.kind !== "photo") return "unavailable";
  const slots = photoSlots(input);
  if (!slots) return "unavailable";
  const {client, bucket, prefix} = slots;
  const abortSignal = AbortSignal.timeout(7000);
  try {
    return await claimStudioSlot(input.kind, async (index) => {
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket,
          Key: prefix + index,
          Body: "1",
          ContentLength: 1,
          ContentType: "text/plain",
          IfNoneMatch: "*",
        }), { abortSignal });
        return "created";
      } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 412) {
          return "occupied";
        }
        throw error;
      }
    }, minimumAvailable);
  } finally {
    client.destroy();
  }
}
