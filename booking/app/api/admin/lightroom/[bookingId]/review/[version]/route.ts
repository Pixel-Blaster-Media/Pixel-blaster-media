import sharp from "sharp";
import { requireAdmin } from "@/lib/auth/require-admin";
import { allowed, config } from "@/lib/integrations/lightroom/oauth";
import { reviewPick } from "@/lib/integrations/lightroom/jobs";
import { localId } from "@/lib/integrations/lightroom/sync";

export const maxDuration = 60;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const missing = () => new Response(null, { status: 404, headers });

export async function GET(request: Request, { params }: { params: Promise<{ bookingId: string; version: string }> }) {
  try {
    const c = config();
    const { bookingId, version } = await params;
    if (!c?.studio || !localId(bookingId) || !localId(version) || !allowed(c, await requireAdmin("json"))) return missing();
    const query = new URL(request.url).searchParams;
    const download = query.get("download") === "1";
    if (query.size && (!download || query.size !== 1)) return missing();
    const bytes = await reviewPick(c, bookingId, version);
    const data = download ? bytes : await sharp(bytes).rotate().resize(800, 640, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
    return new Response(new Blob([new Uint8Array(data)]).stream(), {
      headers: {
        ...headers,
        "Content-Type": "image/jpeg",
        "Content-Disposition": download ? 'attachment; filename="Lightroom-' + version.slice(0, 8) + '.jpg"' : "inline",
      },
    });
  } catch {
    return missing();
  }
}
