// Store JPEGs without recompression. Only generated, flat ASCII file names
// enter the archive. Limits keep a mobile selection from buffering a full shoot.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
export type SelectedPhoto = { url: string; name: string };

export async function selectionZip(photos: SelectedPhoto[], signal: AbortSignal) {
  if (!photos.length || photos.length > 50) throw Error("Select 1–50 photos.");
  const parts: BlobPart[] = [],
    directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const photo of photos) {
    if (
      !/^\/api\/(?:photo-finals|portal\/photo-studio)\//.test(photo.url) ||
      !/^[-a-z0-9]+\.jpg$/.test(photo.name)
    )
      throw Error("Invalid photo.");
    const reply = await fetch(photo.url, {
      redirect: "error",
      cache: "no-store",
      signal,
      mode: "same-origin",
    });
    const length = Number(reply.headers.get("content-length"));
    if (
      !reply.ok ||
      reply.headers.get("content-type") !== "image/jpeg" ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length + offset > 96 * 1024 * 1024
    ) {
      await reply.body?.cancel();
      throw Error("Check download access or select fewer photos.");
    }
    const bytes = new Uint8Array(await reply.arrayBuffer()),
      name = new TextEncoder().encode(photo.name);
    if (bytes.length !== length || bytes[0] !== 255 || bytes[1] !== 216)
      throw Error("Photo unavailable. Refresh and try again.");
    let crc = 0xffffffff;
    for (const b of bytes) crc = (crc >>> 8) ^ table[(crc ^ b) & 255];
    const record = (central: boolean) => {
      const a = new Uint8Array(central ? 46 : 30),
        v = new DataView(a.buffer);
      const short = (pos: number, n: number) => v.setUint16(pos, n, true),
        long = (pos: number, n: number) => v.setUint32(pos, n, true);
      long(0, central ? 0x02014b50 : 0x04034b50);
      const k = central ? 2 : 0;
      short(4, 20);
      short(4 + k, 20);
      short(12 + k, 33);
      long(14 + k, crc ^ 0xffffffff);
      long(18 + k, length);
      long(22 + k, length);
      short(26 + k, name.length);
      if (central) long(42, offset);
      return a;
    };
    parts.push(record(false), name, bytes);
    directory.push(record(true), name);
    offset += 30 + name.length + bytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, photos.length, true);
  end.setUint16(10, photos.length, true);
  end.setUint32(
    12,
    directory.reduce((n, b) => n + b.length, 0),
    true,
  );
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], { type: "application/zip" });
}
