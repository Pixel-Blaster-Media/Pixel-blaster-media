// Only versioned, public brand uploads qualify. Never proxy a caller's URL.
export const HERO_WIDTHS = [400, 640, 800, 1120, 1440];
const publicFolder = "/storage/v1/object/public/profile-media/organizations/";
const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const upload = new RegExp(`^${uuid}/brand/booking-hero-(?:secondary-)?[0-9]{13}-${uuid}[.](?:jpe?g|png|webp|avif)$`, "i");

export function heroSource(id: string, file: string): string | null {
  const path = `${id}/brand/${file}`;
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!origin || !upload.test(path)) return null;
  return new URL(publicFolder + path, origin).href;
}

export function heroSrcSet(id: string, url: string): string | undefined {
  const file = url.split("/").at(-1);
  if (!file || heroSource(id, file) !== url) return;
  return HERO_WIDTHS.map(width => `/book/hero/${id}/${file}/${width} ${width}w`).join(", ");
}
