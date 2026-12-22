import {
  catalogFileFingerprint,
  CATALOG_UPLOAD_CHUNK_BYTES,
  validStreamUploadCapability,
} from "./catalog-upload-policy";
import { configureCatalogUploadRequest } from "./catalog-upload-transport";
import { VIDEO_LIMIT, videoId } from "./videos";

export type PendingFilm = {
  id: string;
  title: string;
  state: "reserved" | "uploading" | "removing";
  expires_at: string;
};
export type VideoUpdate = {
  id?: string;
  uploadUrl?: string;
  status?: string;
  pending?: PendingFilm[];
};
export class VideoMessage extends Error {}
export function videoError(err: unknown) {
  return err instanceof VideoMessage
    ? err.message
    : "Connection interrupted. Check the booking before retrying.";
}
export async function requestVideo(
  bookingId: string,
  body?: object,
  signal?: AbortSignal,
): Promise<VideoUpdate> {
  const response = await fetch("/api/admin/bookings/" + bookingId + "/videos", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    ...(body
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
      : AbortSignal.timeout(45000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new VideoMessage(data.error ?? "Could not update this video.");
  return data;
}

export function movieName(file: File) {
  return (
    file.name
      .replace(/\.mp4$/i, "")
      .trim()
      .slice(0, 100) || "Property film"
  );
}
export function validMovie(file: File) {
  return (
    /\.mp4$/i.test(file.name) &&
    (!file.type || file.type === "video/mp4") &&
    file.size > 0 &&
    file.size <= VIDEO_LIMIT
  );
}

// TUS sends the bytes straight to Stream. The original file, filename and
// bearer URL never go into web storage or a Vercel function request body.
export async function uploadMovie(
  bookingId: string,
  file: File,
  title: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) {
  if (!validMovie(file)) throw new VideoMessage("Choose an MP4 up to 5 GB.");
  const [{ Upload }, fingerprint] = await Promise.all([
    import("tus-js-client"),
    catalogFileFingerprint(file),
  ]);
  const { id, uploadUrl } = await requestVideo(
    bookingId,
    {
      action: "reserve",
      title,
      size: file.size,
      type: "video/mp4",
      fingerprint,
    },
    signal,
  );
  if (!videoId(id) || !validStreamUploadCapability(uploadUrl))
    throw new VideoMessage("Could not start a secure upload.");
  signal.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const transfer = new Upload(file, {
      uploadUrl,
      uploadSize: file.size,
      chunkSize: CATALOG_UPLOAD_CHUNK_BYTES,
      parallelUploads: 1,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      storeFingerprintForResuming: false,
      removeFingerprintOnSuccess: true,
      onBeforeRequest(request) {
        signal.throwIfAborted();
        const xhr = request.getUnderlyingObject();
        if (xhr instanceof XMLHttpRequest) configureCatalogUploadRequest(xhr);
      },
      onShouldRetry(error) {
        const status = error.originalResponse?.getStatus() ?? 0;
        return (
          !signal.aborted &&
          (!status || [408, 409, 429].includes(status) || status >= 500)
        );
      },
      onProgress(sent, total) {
        if (total > 0 && !signal.aborted)
          onProgress(Math.min(100, Math.floor((sent * 100) / total)));
      },
      onSuccess() {
        signal.removeEventListener("abort", pause);
        resolve(id);
      },
      onError() {
        signal.removeEventListener("abort", pause);
        reject(
          new VideoMessage(
            "Upload interrupted. Select the same file to resume, or check its status if it finished.",
          ),
        );
      },
    });
    function pause() {
      void transfer.abort(false).catch(() => {});
      reject(new VideoMessage("Upload paused. Choose the same MP4 to resume."));
    }
    signal.addEventListener("abort", pause, { once: true });
    transfer.start();
  });
}
