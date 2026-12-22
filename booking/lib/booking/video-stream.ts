import "server-only";
import { loadStreamConfig, toStreamEmbedUrl } from "./catalog-examples-core";
import { validStreamUploadCapability } from "./catalog-upload-policy";
import { VIDEO_SECONDS, videoId } from "./videos";

export const HOSTING_ORG = "00000000-0000-0000-0000-000000000001";
const uidPattern = /^[a-f0-9]{32}$/;
export function hostingAvailable(organizationId: string) {
  if (organizationId !== HOSTING_ORG) return false;
  try {
    loadStreamConfig();
    return !!toStreamEmbedUrl("a".repeat(32));
  } catch {
    return false;
  }
}

interface StreamFile {
  uid: string;
  creator: string;
  meta?: { bookingUploadId?: string };
  requireSignedURLs?: boolean;
  uploadExpiry?: string;
  maxDurationSeconds?: number;
  readyToStream?: boolean;
  status?: { state?: string };
  input?: { width?: number; height?: number };
  duration?: number;
}

async function request(
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
) {
  const config = loadStreamConfig();
  return fetch(
    "https://api.cloudflare.com/client/v4/accounts/" +
      config.accountId +
      "/stream" +
      path,
    {
      method,
      headers: { Authorization: "Bearer " + config.apiToken, ...headers },
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
      redirect: "error",
    },
  );
}

async function result<T>(response: Response): Promise<T> {
  if (!response.ok || !response.body)
    throw new Error("Video service unavailable.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 65536) {
      await reader.cancel();
      throw new Error("Unexpected video response.");
    }
    chunks.push(value);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (data?.success !== true || !data.result)
    throw new Error("Unexpected video response.");
  return data.result as T;
}

// Use an opaque server-assigned identifier instead of customer or property data.
// The upload is private from creation, even before the first byte is accepted.
export async function reserveStream(
  id: string,
  size: number,
  expiresAt: string,
) {
  if (!videoId(id) || Date.parse(expiresAt) <= Date.now())
    throw new Error("Invalid reservation.");
  const metadata = Object.entries({
    name: "booking-" + id,
    bookingUploadId: id,
    maxDurationSeconds: String(VIDEO_SECONDS),
    expiry: new Date(expiresAt).toISOString().replace(".000Z", "Z"),
  }).map(([key, value]) => key + " " + Buffer.from(value).toString("base64"));
  metadata.push("requiresignedurls");
  const response = await request("?direct_user=true", "POST", {
    "Tus-Resumable": "1.0.0",
    "Upload-Length": String(size),
    "Upload-Creator": id,
    "Upload-Metadata": metadata.join(","),
  });
  const uid = response.headers.get("stream-media-id");
  const url = response.headers.get("location");
  if (
    response.status !== 201 ||
    !uid ||
    !uidPattern.test(uid) ||
    !validStreamUploadCapability(url)
  )
    throw new Error("Could not prepare the upload.");
  return { uid, url };
}

async function ownedStream(id: string, uid: string) {
  if (!videoId(id) || !uidPattern.test(uid)) throw new Error("Invalid video.");
  const response = await request("/" + uid);
  if (response.status === 404) return null;
  const video = await result<StreamFile>(response);
  if (
    video.uid !== uid ||
    video.creator !== id ||
    video.meta?.bookingUploadId !== id
  )
    throw new Error("Video ownership could not be confirmed.");
  return video;
}

export async function verifyReservation(
  id: string,
  uid: string,
  expiresAt: string,
) {
  const video = await ownedStream(id, uid);
  if (
    video?.requireSignedURLs !== true ||
    video.maxDurationSeconds !== VIDEO_SECONDS ||
    Date.parse(video.uploadExpiry ?? "") !== Date.parse(expiresAt) ||
    Date.parse(expiresAt) <= Date.now()
  )
    throw new Error("Upload restrictions could not be verified.");
}

export async function streamStatus(id: string, uid: string) {
  const video = await ownedStream(id, uid);
  if (
    !video ||
    video.requireSignedURLs !== true ||
    video.status?.state === "error"
  )
    return { status: "failed" as const };
  if (!video.readyToStream || video.status?.state !== "ready")
    return {
      status:
        video.status?.state === "pendingupload"
          ? ("waiting" as const)
          : ("processing" as const),
    };
  const { width = 0, height = 0 } = video.input ?? {};
  const seconds = Math.ceil(video.duration ?? 0);
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 32768) ||
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > VIDEO_SECONDS
  )
    return { status: "failed" as const };
  return { status: "ready" as const, width, height, seconds };
}

export async function removeStream(id: string, uid: string) {
  if (!(await ownedStream(id, uid))) return;
  const response = await request("/" + uid, "DELETE");
  if (!response.ok && response.status !== 404)
    throw new Error("Could not remove video.");
}

// Called only after verifying a live booking grant. No provider credentials,
// signed URLs or private file IDs are stored on the public delivery record.
export async function playerLocation(uid: string, poster = false) {
  const frame = toStreamEmbedUrl(uid);
  if (!frame || !uidPattern.test(uid)) throw new Error("No video player.");
  const { token } = await result<{ token: string }>(
    await request("/" + uid + "/token", "POST"),
  );
  if (
    typeof token !== "string" ||
    token.length > 4096 ||
    !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)
  )
    throw new Error("No video player.");
  return (
    new URL(frame).origin +
    "/" +
    token +
    (poster
      ? "/thumbnails/thumbnail.jpg?time=1s&width=960"
      : "/iframe?preload=none")
  );
}
