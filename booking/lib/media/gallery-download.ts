import { numberedPhotos, reconcile, visiblePhotos, type SavedLayout } from "./gallery-layout.ts";
import { galleryZipRecords } from "./finals/transforms.ts";

export type DownloadPhoto = { id: string; load(signal: AbortSignal): Promise<Buffer> };

export function galleryFiles(photos: DownloadPhoto[], layout: SavedLayout, requested?: string[]) {
  const ids = photos.map((p) => p.id);
  if (photos.length > 1000 || new Set(ids).size !== ids.length) throw Error("Invalid gallery");
  const visible = numberedPhotos(visiblePhotos(photos, reconcile(layout, ids)));
  if (!requested) return visible;
  const wanted = new Set(requested);
  const files = visible.filter((file) => wanted.has(file.id));
  // A stale selection must never reintroduce hidden files or fall back to all.
  return requested.length <= 50 && files.length === requested.length ? files : [];
}

export function unavailablePhotos() {
  return new Response(
    "No matching visible photos. Refresh the gallery or restore hidden photos and try again.",
    {
      status: 409,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}

// Backpressure limits memory to one image and the ZIP directory. Keep the
// central directory terminator (or the single JPEG) until authorization and
// the saved revision are confirmed. Never retry with the unfiltered archive.
export async function galleryResponse(options: {
  files: ReturnType<typeof galleryFiles>;
  archive:
    | "photos-full-resolution.zip"
    | "photos-mls-provisional.zip"
    | "listing-photos.zip"
    | "iguide-photos.zip"
    | "iguide-mls.zip";
  single: boolean;
  signal: AbortSignal;
  verify(): Promise<void>;
  settle?(completed: boolean): Promise<void>;
}) {
  const { files, archive, single, verify, settle } = options;
  const abort = new AbortController();
  const signal = AbortSignal.any([options.signal, abort.signal]);
  let finished = false;
  async function finish(success: boolean) {
    if (success) {
      signal.throwIfAborted();
      await verify();
      signal.throwIfAborted();
    }
    if (finished) return;
    finished = true;
    await settle?.(success);
  }
  try {
    if (!files.length || (single && files.length !== 1)) throw Error("Invalid download");
    const entries = files.map(({ name, load }) => ({
      name,
      async load() {
        signal.throwIfAborted();
        const bytes = await load(signal);
        signal.throwIfAborted();
        if (bytes.length > 33_554_432 || bytes[0] !== 255 || bytes[1] !== 216) throw Error("Invalid JPEG");
        return bytes;
      },
    }));
    const headers = {
      "Content-Type": single ? "image/jpeg" : "application/zip",
      "Content-Disposition": 'attachment; filename="' + (single ? entries[0].name : archive) + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    };
    if (single) {
      const bytes = await entries[0].load();
      await finish(true);
      return new Response(new Uint8Array(bytes), {
        headers: { ...headers, "Content-Length": String(bytes.length) },
      });
    }
    const records = galleryZipRecords(entries, signal, () => finish(true));
    const stream = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const part = await records.next();
            if (part.done) controller.close();
            else controller.enqueue(part.value);
          } catch (error) {
            await finish(false);
            controller.error(error);
          }
        },
        async cancel() {
          abort.abort();
          try {
            await records.return(undefined);
          } finally {
            await finish(false);
          }
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(stream, { headers });
  } catch (error) {
    await finish(false);
    throw error;
  }
}
