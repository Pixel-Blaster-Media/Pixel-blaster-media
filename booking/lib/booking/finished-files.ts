import { EditorError, MAX_FILES } from "../integrations/fotello/editor.ts";
import type { LocalPhoto } from "../integrations/fotello/preview.ts";

export type PhotoChoice = LocalPhoto & { receipt?: string };
const maxBytes = 32 * 1024 * 1024;
const countError = "Choose up to " + MAX_FILES + " finished JPEGs at a time.";
const zipError =
  "Couldn’t read this Fotello ZIP. Unzip it on your device and choose the full-size JPEGs.";
const jpegName = /\.jpe?g$/i;

function validZip(ok: unknown): asserts ok {
  if (!ok) throw new EditorError(zipError);
}

// Fotello's Original Size ZIP stores JPEGs without compression. Read just
// the directory and the file headers. Blob slices keep a whole shoot out of
// memory on iPad, with no filesystem paths or compressed data to expand.
async function originalSize(zip: File, signal: AbortSignal) {
  const tail = new DataView(await zip.slice(-65557).arrayBuffer());
  let end = tail.byteLength - 22;
  while (
    end >= 0 &&
    (tail.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)
  )
    end--;
  validZip(end >= 0 && tail.getUint32(end + 4, true) === 0);
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  validZip(
    count > 0 &&
      count <= MAX_FILES + 32 &&
      count === tail.getUint16(end + 8, true) &&
      size <= 2 * 1024 * 1024 &&
      start + size === zip.size - tail.byteLength + end,
  );
  const directory = new DataView(await zip.slice(start, start + size).arrayBuffer());
  const files: File[] = [];
  const decode = new TextDecoder();
  let pos = 0;
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted();
    validZip(pos + 46 <= size && directory.getUint32(pos, true) === 0x02014b50);
    const nameLength = directory.getUint16(pos + 28, true);
    const next =
      pos + 46 + nameLength + directory.getUint16(pos + 30, true) + directory.getUint16(pos + 32, true);
    validZip(next <= size && nameLength <= 1024);
    const path = decode.decode(new Uint8Array(directory.buffer, pos + 46, nameLength));
    const name = path.split(/[/\\]/).pop()!;
    if (jpegName.test(name) && !name.startsWith("._") && !path.startsWith("__MACOSX/")) {
      const length = directory.getUint32(pos + 24, true);
      const offset = directory.getUint32(pos + 42, true);
      validZip(
        length > 0 &&
          length <= maxBytes &&
          directory.getUint32(pos + 20, true) === length &&
          !(directory.getUint16(pos + 8, true) & 1) &&
          directory.getUint16(pos + 10, true) === 0 &&
          directory.getUint16(pos + 34, true) === 0 &&
          offset + 30 + nameLength <= start,
      );
      const header = new DataView(await zip.slice(offset, offset + 30 + nameLength).arrayBuffer());
      validZip(
        header.getUint32(0, true) === 0x04034b50 &&
          header.getUint16(8, true) === 0 &&
          !(header.getUint16(6, true) & 1) &&
          header.getUint16(26, true) === nameLength &&
          decode.decode(new Uint8Array(header.buffer, 30)) === path,
      );
      const data = offset + 30 + nameLength + header.getUint16(28, true);
      validZip(data + length <= start);
      files.push(new File([zip.slice(data, data + length)], name, { type: "image/jpeg" }));
    }
    pos = next;
  }
  validZip(pos === size && files.length);
  return files;
}

export async function finishedFiles(input: File[], signal: AbortSignal): Promise<PhotoChoice[]> {
  if (!input.length || input.length > MAX_FILES) throw new EditorError(countError);
  const choices: PhotoChoice[] = [];
  for (const item of input) {
    signal.throwIfAborted();
    const files = /\.zip$/i.test(item.name) ? await originalSize(item, signal) : [item];
    if (choices.length + files.length > MAX_FILES) throw new EditorError(countError);
    for (const file of files) {
      signal.throwIfAborted();
      if (!jpegName.test(file.name) || file.size > maxBytes)
        throw new EditorError(file.name + " needs to be a finished JPEG up to 32 MB.");
      const header = new Uint8Array(await file.slice(0, 3).arrayBuffer());
      if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff)
        throw new EditorError(file.name + " doesn’t look like a JPEG. Export it again.");
      choices.push({ file, preview: file.slice(0, file.size, "image/jpeg"), orientation: 1 });
    }
  }
  return choices;
}

export function fotelloPreview(index: number, image: string, receipt: string): PhotoChoice {
  const name = "Fotello " + String(index + 1).padStart(2, "0") + ".jpg";
  const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
  const file = new File([bytes], name, { type: "image/jpeg" });
  return { file, preview: file, orientation: 1, receipt };
}

export async function putFinished(file: File, target: { id: string; url: string }, signal: AbortSignal) {
  const url = new URL(target.url);
  if (
    url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin ||
    url.username ||
    url.password ||
    !url.searchParams.has("token") ||
    !url.pathname.startsWith("/storage/v1/object/upload/sign/pbm-lightroom-private-v1/studio/") ||
    !url.pathname.endsWith("/incoming/" + target.id + ".jpg")
  )
    throw new EditorError("Unexpected upload destination. Reopen the booking.");
  const response = await fetch(url, {
    method: "PUT",
    body: file,
    signal,
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "false", "Cache-Control": "max-age=0" },
  });
  if (!response.ok) throw new EditorError("Couldn’t upload " + file.name + ". Try again.");
}
