/** Local-only evidence for the photographer. Never part of a draft or PUT. */
export type LocalPhoto = {
  file: File;
  preview?: Blob;
  orientation: number;
  ev?: number;
};

// Camera RAWs often have a tiny EXIF thumbnail followed by a useful preview,
// then a full-resolution JPEG or lossless sensor data. Scan a bounded prefix
// and prefer the largest complete, browser-decodable preview in that prefix.
export function embeddedJpeg(bytes: Uint8Array) {
  let best: { start: number; end: number; pixels: number } | undefined;
  let attempts = 0;
  const word = (at: number) => bytes[at] * 256 + bytes[at + 1];
  for (let start = 0; start < bytes.length && attempts < 32; start++) {
    if (bytes[start] !== 0xff || bytes[start + 1] !== 0xd8 || bytes[start + 2] !== 0xff) continue;
    attempts++;
    let pixels = 0;
    let pos = start + 2;
    // Skip APP segments by length, including any JPEG nested in EXIF.
    while (pos + 4 <= bytes.length && bytes[pos] === 0xff) {
      const marker = bytes[pos + 1];
      const length = word(pos + 2);
      if (length < 2 || pos + length + 2 > bytes.length) break;
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && length >= 8)
        pixels = word(pos + 5) * word(pos + 7);
      pos += length + 2;
      if (marker !== 0xda) continue;
      if (pixels <= (best?.pixels ?? 0) || pixels > 12_000_000) break;
      for (; pos + 1 < bytes.length; pos++) {
        if (bytes[pos] !== 0xff) continue;
        if (bytes[pos + 1] === 0xd8) break;
        if (bytes[pos + 1] === 0xd9) {
          best = { start, end: pos + 2, pixels };
          start = pos + 1;
          break;
        }
      }
      break;
    }
  }
  return best;
}

export function previewSource(file: File, head: ArrayBuffer, orientation: number) {
  const bytes = new Uint8Array(head);
  // Browsers already apply a standalone JPEG's own EXIF orientation.
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { preview: file.slice(0, file.size, "image/jpeg"), orientation: 1 };
  const range = embeddedJpeg(bytes);
  return {
    preview: range && file.slice(range.start, range.end, "image/jpeg"),
    orientation,
  };
}

// Only decode one original at a time. A grid of full-size JPEGs can otherwise
// exhaust a phone's memory before the photographer gets to make a selection.
let next = Promise.resolve();
export function drawPreview(
  photo: LocalPhoto,
  canvas: HTMLCanvasElement,
  maxEdge: number,
  signal: AbortSignal,
) {
  const work = next.then(async () => {
    if (signal.aborted || !photo.preview) return;
    const url = URL.createObjectURL(photo.preview);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (signal.aborted) return;
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const w = Math.max(1, Math.round(image.naturalWidth * scale));
      const h = Math.max(1, Math.round(image.naturalHeight * scale));
      const rotate = photo.orientation >= 5 && photo.orientation <= 8;
      canvas.width = rotate ? h : w;
      canvas.height = rotate ? w : h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      switch (photo.orientation) {
        case 2:
          ctx.setTransform(-1, 0, 0, 1, w, 0);
          break;
        case 3:
          ctx.setTransform(-1, 0, 0, -1, w, h);
          break;
        case 4:
          ctx.setTransform(1, 0, 0, -1, 0, h);
          break;
        case 5:
          ctx.setTransform(0, 1, 1, 0, 0, 0);
          break;
        case 6:
          ctx.setTransform(0, 1, -1, 0, h, 0);
          break;
        case 7:
          ctx.setTransform(0, -1, -1, 0, h, w);
          break;
        case 8:
          ctx.setTransform(0, -1, 1, 0, 0, w);
          break;
      }
      ctx.drawImage(image, 0, 0, w, h);
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  next = work.catch(() => {});
  return work;
}
