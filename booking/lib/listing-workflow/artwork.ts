import type { Kit } from "./gallery";

export const formats = {
  square: ["Instagram post", 1080, 1080],
  facebook: ["Facebook post", 1200, 630],
  story: ["Story", 1080, 1920],
  sheet: ["Feature sheet", 1700, 2200],
  reel: ["Slideshow reel", 1080, 1920],
} as const;
export type Format = keyof typeof formats;
export type Art = {
  kit: Kit;
  address: string;
  location: string;
  title: string;
  detail: string;
  colour: string;
  format: Format;
};
export type Photo = Kit["photos"][number];
export type Picture = { source: ImageBitmap; label: string };
export type Assets = { photos: Picture[]; portrait?: ImageBitmap; logo?: ImageBitmap };

export function disclosure(id: string) {
  return id.endsWith(":stage") ? "Virtually staged" : id.endsWith(":declutter") ? "AI edited" : "";
}
export function favourites(kit: Kit) {
  const photos = kit.photos.filter((p) => p.favourite);
  return (photos.length ? photos : kit.photos).slice(0, 5);
}
export function selectedFor(photos: Photo[], format: Format) {
  return photos.slice(0, format === "reel" ? 5 : format === "sheet" ? 3 : 1);
}
export async function loadImage(url: string, signal: AbortSignal, max = 2048) {
  const r = await fetch(url, {
    cache: "no-store",
    signal,
    redirect: "error",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
  });
  if (!r.ok || !r.headers.get("Content-Type")?.startsWith("image/")) throw Error("Image unavailable");
  const blob = await r.blob();
  const img = await createImageBitmap(blob);
  if (Math.max(img.width, img.height) <= max) return img;
  const ratio = max / Math.max(img.width, img.height);
  try {
    return await createImageBitmap(img, {
      resizeWidth: Math.max(1, Math.round(img.width * ratio)),
      resizeHeight: Math.max(1, Math.round(img.height * ratio)),
      resizeQuality: "high",
    });
  } finally {
    img.close();
  }
}
export function dispose(a: Assets) {
  for (const pic of a.photos) pic.source.close();
  a.portrait?.close();
  a.logo?.close();
}
export async function loadArtwork(kit: Kit, photos: Photo[], signal: AbortSignal) {
  const a: Assets = { photos: [] };
  try {
    for (const p of photos)
      a.photos.push({ source: await loadImage(p.url, signal), label: disclosure(p.id) });
    if (kit.portrait) a.portrait = await loadImage(kit.portrait, signal, 400).catch(() => undefined);
    if (kit.logo) a.logo = await loadImage(kit.logo, signal, 480).catch(() => undefined);
    signal.throwIfAborted();
    return a;
  } catch (e) {
    dispose(a);
    throw e;
  }
}

function fit(
  c: CanvasRenderingContext2D,
  image: ImageBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  contain = false,
) {
  const ratio = (contain ? Math.min : Math.max)(w / image.width, h / image.height);
  const dw = image.width * ratio,
    dh = image.height * ratio;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  c.restore();
}
export function paint(canvas: HTMLCanvasElement, d: Art, a: Assets, index = 0) {
  const [, w, h] = formats[d.format];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const c = canvas.getContext("2d", { alpha: false })!;
  const wide = d.format === "facebook",
    sheet = d.format === "sheet",
    vertical = d.format === "story" || d.format === "reel";
  const scale = w / 1080;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  const H = h / scale,
    top = wide ? 0 : vertical ? 1190 : sheet ? 750 : 650;
  const colour = d.colour;
  const fill = (colour: string, x: number, y: number, width: number, height: number) => {
    c.fillStyle = colour;
    c.fillRect(x, y, width, height);
  };
  function text(
    content: string,
    x: number,
    y: number,
    size: number,
    width: number,
    colour: string,
    serif = false,
  ) {
    const font = (size: number) =>
      (serif ? "normal " : "600 ") + size + "px " + (serif ? "Georgia, serif" : "Arial, sans-serif");
    c.fillStyle = colour;
    c.font = font(size);
    c.textBaseline = "alphabetic";
    const need = c.measureText(content).width;
    if (need > width) c.font = font(Math.max(17, (size * width) / need));
    c.fillText(content, x, y, width);
  }
  function photo(n: number, x: number, y: number, width: number, height: number) {
    const p = a.photos[n];
    fit(c, p.source, x, y, width, height);
    if (p.label) {
      const s = width > 550 ? 24 : 19;
      fill("rgba(12,22,25,0.88)", x + 17, y + height - 20 - s * 2, s * 9.8, s * 2);
      text(p.label.toUpperCase(), x + 30, y + height - 20 - s * 0.68, s, s * 8.8, "#ffffff");
    }
  }
  fill("#fcfbf7", 0, 0, 1080, H);
  if (wide) photo(0, 0, 0, 606, H);
  else if (sheet && a.photos.length > 1) {
    photo(0, 0, 0, 1080, 482);
    photo(1, 0, 490, a.photos.length === 3 ? 536 : 1080, 260);
    if (a.photos.length === 3) photo(2, 544, 490, 536, 260);
  } else photo(index, 0, 0, 1080, top);
  const x = wide ? 644 : 54,
    width = 1080 - x - (wide ? 36 : 54);
  const base = wide ? 88 : top + (vertical ? 82 : 68);
  fill(colour, x, base - 22, wide ? 44 : 65, 7);
  text(d.title.toUpperCase(), x + (wide ? 60 : 88), base, wide ? 24 : 31, width - 100, "#334240");
  text(d.address, x, base + (wide ? 75 : 92), wide ? 49 : 76, width, "#142c2c", true);
  text(d.location, x, base + (wide ? 119 : 142), wide ? 24 : 32, width, "#445d59");
  if (d.detail) text(d.detail, x, base + (wide ? 181 : 195), wide ? 27 : 38, width, "#192e2c", true);
  if (sheet) {
    const lines = d.kit.listing?.feature_bullets?.filter(Boolean).slice(0, 3) ?? [];
    lines.forEach((feature, i) => text("•  " + feature, x, base + 252 + i * 43, 29, width, "#314644"));
  }
  const y = H - (vertical ? 264 : wide ? 133 : sheet ? 178 : 127);
  fill("#cdd5cf", x, y - 24, width, 2);
  const left = x + (a.portrait ? (wide ? 84 : 118) : 0);
  const space = 1080 - left - (a.logo ? (wide ? 132 : 246) : wide ? 36 : 54);
  if (a.portrait) {
    const r = wide ? 34 : 48;
    c.save();
    c.beginPath();
    c.arc(x + r, y + r, r, 0, 2 * Math.PI);
    c.clip();
    fit(c, a.portrait, x, y, r * 2, r * 2);
    c.restore();
  }
  if (a.logo) fit(c, a.logo, wide ? 951 : 846, y, wide ? 96 : 180, wide ? 70 : 92, true);
  text(d.kit.name, left, y + (wide ? 19 : 25), wide ? 24 : 32, space, "#132524");
  text(d.kit.brokerage, left, y + (wide ? 44 : 58), wide ? 18 : 24, space, "#485957");
  text(d.kit.contact, left, y + (wide ? 72 : 93), wide ? 20 : 25, space, "#132524");
  fill(colour, wide ? 606 : 0, H - 13, 1080, 13);
}
export function jpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("No JPEG"))), "image/jpeg", 0.94),
  );
}
// One letter-size PDF page with the JPEG embedded losslessly as a DCT stream.
export async function pdf(canvas: HTMLCanvasElement) {
  const image = await jpeg(canvas);
  const parts: BlobPart[] = [],
    offsets: number[] = [0];
  let length = 0;
  function put(value: Blob | string) {
    parts.push(value);
    length += typeof value === "string" ? value.length : value.size;
  }
  function start(n: number) {
    offsets.push(length);
    put(n + " 0 obj\n");
  }
  put("%PDF-1.4\n");
  start(1);
  put("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  start(2);
  put("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  start(3);
  put(
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /P 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
  );
  start(4);
  put(
    "<< /Type /XObject /Subtype /Image /Width " +
      canvas.width +
      " /Height " +
      canvas.height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
      image.size +
      " >>\nstream\n",
  );
  put(image);
  put("\nendstream\nendobj\n");
  const draw = "q 612 0 0 792 0 0 cm /P Do Q\n";
  start(5);
  put("<< /Length " + draw.length + " >>\nstream\n" + draw + "endstream\nendobj\n");
  const xref = length;
  put(
    "xref\n0 6\n0000000000 65535 f \n" +
      offsets
        .slice(1)
        .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
        .join("") +
      "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
      xref +
      "\n%%EOF\n",
  );
  return new Blob(parts, { type: "application/pdf" });
}

export function movieType() {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) return "";
  return (
    ["video/mp4;codecs=avc1.42E028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    ) ?? ""
  );
}
export async function movie(canvas: HTMLCanvasElement, d: Art, a: Assets, signal: AbortSignal) {
  const type = movieType();
  if (!type || a.photos.length < 2) throw Error("Video not supported");
  const stream = canvas.captureStream(12);
  try {
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5_000_000 });
    const blobs: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) blobs.push(e.data);
    };
    const done = new Promise<boolean>((resolve) => {
      recorder.onstop = () => resolve(true);
      recorder.onerror = () => resolve(false);
    });
    recorder.start();
    try {
      for (let i = 0; i < a.photos.length; i++) {
        for (let frame = 0; frame < 26; frame++) {
          signal.throwIfAborted();
          if (document.hidden || recorder.state === "inactive") throw Error("Interrupted");
          paint(canvas, d, a, i);
          await new Promise((r) => setTimeout(r, 85));
        }
      }
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
    }
    if (!(await done) || !blobs.length) throw Error("Recording failed");
    return new Blob(blobs, { type: type.split(";")[0] });
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}
