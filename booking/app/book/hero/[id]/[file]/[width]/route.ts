import sharp from "sharp";
import { HERO_WIDTHS, heroSource } from "@/lib/booking/hero";

export const runtime = "nodejs";

// Derive immutable crops on first use so existing uploads benefit immediately.
export async function GET(_request: Request, { params }: {
  params: Promise<{ id: string; file: string; width: string }>;
}) {
  const { id, file, width } = await params;
  const source = heroSource(id, file);
  const target = Number(width);
  if (!source || !HERO_WIDTHS.includes(target) || String(target) !== width) {
    return new Response(null, { status: 404 });
  }

  try {
    const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(5000) });
    const limit = 5 * 1024 * 1024;
    if (!response.ok || Number(response.headers.get("content-length")) > limit) throw Error();
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > limit) throw Error();
    const image = sharp(buffer, { limitInputPixels: 40_000_000 }).autoOrient();
    const { width: w, height: h } = (await image.metadata()).autoOrient;
    // Keep a little vertical room for the CSS cover crop at tablet widths.
    const height = Math.min(h, Math.ceil(w * 0.62));
    const top = Math.round((h - height) * 0.66);
    const bytes = await image.extract({ left: 0, top, width: w, height })
      .resize({ width: target, withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer();
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Vercel-CDN-Cache-Control": "public, s-maxage=31536000",
      },
    });
  } catch {
    // A transient storage or conversion failure must not break the banner.
    return new Response(null, { status: 307, headers: { Location: source, "Cache-Control": "no-store" } });
  }
}
