import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { dropboxLink, type VideoItem } from "./videos";

// Keep the existing Dropbox capability out of the URL and logs. Only the
// server can issue a download for a file already cleared for delivery.
function downloadKey() {
  const secret = process.env.BOOKING_MANAGE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret
    ? createHmac("sha256", secret).update("booking:dropbox-download:v1").digest()
    : null;
}

export function videoDownloadLink(video: VideoItem, origin = "") {
  if (!video.download || !video.downloadUrl) return;
  const file = dropboxLink(video.url);
  if (!file?.file || file.downloadUrl !== video.downloadUrl) return video.downloadUrl;
  const key = downloadKey();
  if (!key) return file.downloadUrl;

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(video.url, "utf8"), cipher.final()]);
  const token = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
  return origin + "/api/video-download/" + token;
}

function openFile(token: string) {
  if (!/^[A-Za-z0-9_-]{40,3000}$/.test(token)) return;
  const key = downloadKey();
  if (!key) return;
  try {
    const data = Buffer.from(token, "base64url");
    if (data.toString("base64url") !== token) return;
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    const url = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
    const file = dropboxLink(url);
    if (file?.file) return new URL(file.downloadUrl);
  } catch {
    return;
  }
}

// Dropbox's website can return an HTML preview to iPhones. Its file host
// can instead start a player. Resolve the binary attachment at click time
// so temporary CDN URLs never get saved or mailed. Never proxy the bytes.
export async function resolveVideoDownload(token: string) {
  const direct = openFile(token);
  if (!direct) return;
  const share = new URL(direct);
  share.hostname = "www.dropbox.com";
  try {
    const result = await fetch(share, {
      method: "HEAD",
      headers: { "User-Agent": "Pixel-Blaster-Booking/1.0" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const location = result.headers.get("location");
    if (location && [301, 302, 303, 307, 308].includes(result.status)) {
      const cdn = new URL(location);
      if (
        cdn.protocol === "https:" && !cdn.username && !cdn.password && !cdn.port &&
        /^[a-z0-9-]+\.dl\.dropboxusercontent\.com$/.test(cdn.hostname)
      ) return cdn.href;
    }
  } catch {
    // On timeout or an unexpected response keep the original file download.
  }
  return direct.href;
}
