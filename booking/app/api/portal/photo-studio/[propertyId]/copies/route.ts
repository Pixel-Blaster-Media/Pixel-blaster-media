import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { galleryCopiesRoute } from "@/lib/media/photo-studio/gallery-http.mjs";
import { galleryCopyConfigured, getGalleryCopyRuntime } from "@/lib/media/photo-studio/gallery-r2";
import { proofResponse } from "@/lib/media/proof";
import { sameGallery } from "@/lib/media/photo-studio/gallery-access";
import { resolveCopyGallery, resolveDeliveryGallery } from "@/lib/media/photo-studio/gallery-scope";
import { UUID } from "@/lib/media/finals/manifest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'",
};
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const missing = () => json({ error: "Copy not available." }, 404);
async function handle(req: Request, context: { params: Promise<{ propertyId: string }> }) {
  if (!galleryCopyConfigured()) return missing();
  const { propertyId } = await context.params;
  const params = new URL(req.url).searchParams;
  const bookingId = params.get("bookingId");
  if (!UUID.test(propertyId) || !bookingId || !UUID.test(bookingId)) return missing();
  try {
    if (req.method === "GET" && [...params].length === 1) {
      const gallery = await resolveDeliveryGallery(propertyId, bookingId);
      if (!gallery) return missing();
      const copies = await getGalleryCopyRuntime().list(gallery.scope, gallery.sourceIds);
      return json({ copies });
    }
    const simulate = req.method === "GET" && params.get("preview") === "1";
    if (simulate) params.delete("preview");
    const sourceId = params.get("sourceId"),
      mode = params.get("mode");
    if ([...params].length !== 3 || !sourceId || !UUID.test(sourceId) || !mode) return missing();
    if (req.method === "GET") {
      if (mode !== "stage" && mode !== "declutter") return missing();
      const gallery = await resolveDeliveryGallery(propertyId, bookingId);
      if (!gallery || !gallery.sourceIds.includes(sourceId)) return missing();
      const label = mode === "stage" ? "virtually staged" : "AI edited";
      const bytes = await getGalleryCopyRuntime().read({ ...gallery.scope, sourceId }, label);
      if (!bytes) return missing();
      const current = await resolveDeliveryGallery(propertyId, bookingId);
      if (!current || !sameGallery(gallery, current, [sourceId]) || current.operator !== gallery.operator)
        return missing();
      const image = new Response(new Uint8Array(bytes), {
        headers: {
          ...headers,
          "Content-Type": "image/jpeg",
          "Content-Length": String(bytes.byteLength),
          "X-Photo-Disclosure": label,
          "Content-Disposition":
            'inline; filename="' + (mode === "stage" ? "virtually-staged" : "ai-edited") + '.jpg"',
        },
      });
      return simulate || (current.viewOnly && !current.operator) ? await proofResponse(image) : image;
    }
    return await galleryCopiesRoute({
      copies: getGalleryCopyRuntime(),
      sameOrigin: finalsRequestSameOrigin,
      async resolveScope(_req, target) {
        const g = await resolveCopyGallery(target.propertyId, target.bookingId);
        return g && g.sourceIds.includes(target.sourceId)
          ? { scope: { ...g.scope, sourceId: target.sourceId }, sessionId: g.sessionId }
          : null;
      },
    })(req, { propertyId, bookingId, sourceId, mode });
  } catch {
    return json({ error: "Private gallery copies are temporarily unavailable." }, 503);
  }
}
export const GET = handle;
export const POST = handle;
