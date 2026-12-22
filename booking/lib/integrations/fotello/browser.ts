import { EditorError, MAX_FILES, validateFile, type Reply, type Source } from "./editor.ts";
import { suggestBrackets, type Capture } from "./brackets.ts";
import { previewSource, type LocalPhoto } from "./preview.ts";

type Progress = (message: string) => void;
export async function reviewFiles(chosen: File[], signal: AbortSignal, progress: Progress) {
  if (!chosen.length || chosen.length > MAX_FILES)
    throw new EditorError("Choose up to " + MAX_FILES + " originals at once.");
  chosen.forEach((file) => validateFile(file.name, file.size));
  // The default API is shared by the browser ESM and Node CommonJS builds.
  const { parse } = (await import("exifr")).default;
  const photos: LocalPhoto[] = [];
  const tags: (Capture | null)[] = [];
  const order = new Intl.Collator("en", { numeric: true });
  for (const file of [...chosen].sort((a, b) => order.compare(a.name, b.name))) {
    signal.throwIfAborted();
    progress("Reading photo " + (photos.length + 1) + " of " + chosen.length + "…");
    const head = await file
      .slice(0, /\.jpe?g$/i.test(file.name) ? 256 * 1024 : 2 * 1024 * 1024)
      .arrayBuffer();
    const meta = await parse(head, {
      pick: ["Model", "DateTimeOriginal", "ExposureCompensation", "Orientation"],
      translateValues: false,
      gps: false,
    }).catch(() => null);
    photos.push({
      file,
      ...previewSource(file, head, meta?.Orientation ?? 1),
      ev: Number.isFinite(meta?.ExposureCompensation) ? meta.ExposureCompensation : undefined,
    });
    tags.push(
      meta?.DateTimeOriginal instanceof Date &&
        typeof meta.Model === "string" &&
        typeof meta.ExposureCompensation === "number"
        ? {
            camera: meta.Model,
            time: meta.DateTimeOriginal.getTime(),
            ev: meta.ExposureCompensation,
          }
        : null,
    );
  }
  signal.throwIfAborted();
  return { photos, suggested: suggestBrackets(tags) };
}

// Keep the checked originals in their reviewed order. No full RAW reads for
// skipped exposures, and no preview bytes in the serializable source list.
export async function prepareUpload(photos: LocalPhoto[], signal: AbortSignal, progress: Progress) {
  const items: Source[] = [];
  const byHash = new Map<string, File>();
  const previews = new Map<string, LocalPhoto>();
  for (const photo of photos) {
    signal.throwIfAborted();
    progress("Checking file " + (items.length + 1) + " of " + photos.length + "…");
    const file = photo.file;
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
      (x) => x.toString(16).padStart(2, "0"),
    ).join("");
    signal.throwIfAborted();
    if (byHash.has(hash))
      throw new EditorError(file.name + " duplicates another file. Choose it only once.");
    byHash.set(hash, file);
    previews.set(hash, photo);
    items.push({ name: file.name, bytes: file.size, hash });
  }
  return { items, byHash, previews };
}

// A saved draft has fixed groups. Resume matches by content, never by filename.
export async function inspectFiles(chosen: File[], signal: AbortSignal, progress: Progress) {
  const { photos, suggested } = await reviewFiles(chosen, signal, progress);
  return { ...(await prepareUpload(photos, signal, progress)), suggested };
}

export async function action(
  endpoint: string,
  signal: AbortSignal,
  op: string,
  revision: string | null = null,
  input: Record<string, unknown> = {},
): Promise<Reply> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, op, revision }),
    signal,
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
  });
  const result = await res.json();
  if (!res.ok || !result?.session)
    throw new EditorError(result?.error || "Refresh this booking to check the status.");
  return result;
}
export async function putFile(url: string, file: File, signal: AbortSignal) {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]),
  });
  if (!res.ok) throw new EditorError("Upload interrupted. Resume to try the remaining files.");
}
