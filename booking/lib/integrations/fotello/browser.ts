import { EditorError, MAX_FILES, validateFile, type Reply, type Source } from "./editor.ts";
import { suggestBrackets, type Capture } from "./brackets.ts";

export async function inspectFiles(
  chosen: File[],
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  if (!chosen.length || chosen.length > MAX_FILES)
    throw new EditorError("Choose up to " + MAX_FILES + " originals at once.");
  chosen.forEach((file) => validateFile(file.name, file.size));
  // The default API is shared by the browser ESM and Node CommonJS builds.
  const { parse } = (await import("exifr")).default;
  const items: Source[] = [];
  const tags: (Capture | null)[] = [];
  const byHash = new Map<string, File>();
  for (const file of chosen.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))) {
    signal.throwIfAborted();
    progress("Checking file " + (items.length + 1) + " of " + chosen.length + "…");
    const buffer = await file.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    if (byHash.has(hash))
      throw new EditorError(file.name + " duplicates another file. Choose it only once.");
    byHash.set(hash, file);
    items.push({ name: file.name, bytes: file.size, hash });
    const meta = await parse(buffer.slice(0, 1024 * 1024), {
      pick: ["Model", "DateTimeOriginal", "ExposureCompensation"],
      gps: false,
    }).catch(() => null);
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
  return { items, byHash, suggested: suggestBrackets(tags) };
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
