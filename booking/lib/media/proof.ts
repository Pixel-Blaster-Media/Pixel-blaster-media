import sharp from "sharp";
import { photoDisclosureMark } from "./photo-studio/disclosure.ts";

/** Proofs are small, marked JPEGs. Never redirect to the source or return its
 * metadata, even if resizing fails. Screenshots remain possible. */
export async function proofResponse(source: Response) {
  if (!source.ok)
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const input = await source.arrayBuffer();
  const image = sharp(input, { limitInputPixels: 48_000_000, failOn: "error" });
  const { format } = await image.metadata();
  if (!format || !["jpeg", "webp", "png"].includes(format)) throw new Error("Unsupported proof");
  const { data, info } = await image
    .rotate()
    .resize({ width: 960, height: 960, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  const stamp = photoDisclosureMark("Preview", info.width * 3);
  const mark = await sharp(stamp.svg)
    .resize({
      width: Math.min(info.width, stamp.width),
      height: Math.min(info.height, stamp.height),
      fit: "inside",
    })
    .png()
    .toBuffer();
  const proof = await sharp(data)
    .composite([{ input: mark, gravity: "centre" }])
    .jpeg({ quality: 76 })
    .toBuffer();
  return new Response(new Uint8Array(proof), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, no-store",
      "Content-Disposition": "inline",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
