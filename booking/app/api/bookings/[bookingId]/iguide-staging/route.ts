import { createHash } from "node:crypto";
import { downloadIGuidePhotos } from "@/lib/booking/iguide-download";
import { iguideTrial } from "@/lib/listing-studio/iguide-trial";
import { resolveIGuideSource } from "@/lib/listing-studio/iguide-source";
import {
  availableListingStudioPhotos,
  claimListingStudioPhotoRequest,
  reserveListingStudioUse,
} from "@/lib/listing-studio/pilot";
import { createPhotoStudioHandler } from "@/lib/media/photo-studio/http";
import { IGUIDE_IMAGE_MODEL, iguideEditSize } from "@/lib/media/photo-studio/iguide-model";
import { canAccessIGuideModel, editIGuidePhoto } from "@/lib/media/photo-studio/provider";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

type Context = { params: Promise<{ bookingId: string }> };
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const unavailable = (status = 404) =>
  Response.json({ error: "AI editing is unavailable for this gallery." }, { status, headers });

async function handle(req: Request, context: Context) {
  const trial = iguideTrial();
  const { bookingId } = await context.params;
  if (!trial || trial.bookingId !== bookingId || new URL(req.url).search) return unavailable();
  const post = req.method === "POST";
  if (post) {
    if (!(await finalsRequestSameOrigin(req))) return unavailable(403);
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
      return unavailable(415);
    if (req.headers.get("X-Listing-Studio-Consent") !== IGUIDE_IMAGE_MODEL)
      return Response.json(
        {
          error:
            "The image provider changed. Reload the page and review permissions. No credit was used.",
        },
        { status: 409, headers },
      );
  } else if (
    req.headers.get("sec-fetch-site") &&
    req.headers.get("sec-fetch-site") !== "same-origin"
  )
    return unavailable(403);

  try {
    const source = await resolveIGuideSource(trial);
    if (!source) return unavailable();
    const { actor, viewer, ids, session } = source;
    if (!post) {
      const remaining = await availableListingStudioPhotos(actor);
      return remaining === null
        ? unavailable(503)
        : Response.json({ remaining, propertyId: trial.propertyId, ids }, { headers });
    }
    // The browser never supplies image bytes, a provider URL or the gallery
    // scope. The approved iGUIDE's opaque 128-bit key travels in UUID format.
    const run = createPhotoStudioHandler({
      galleryPresetsOnly: () => true,
      presetRequestLimit: 2048,
      editorUnavailable:
        "Couldn’t verify GPT Image access or match this photo’s shape. No trial attempt was used.",
      sameOrigin: finalsRequestSameOrigin,
      authorize: async () => actor,
      async readGallery(_principal, _property, selection) {
        const id = selection.imageId.replaceAll("-", "");
        if (selection.bookingId !== bookingId || !ids.includes(id)) return null;
        const response = await downloadIGuidePhotos(
          viewer,
          bookingId,
          new URLSearchParams({ single: id }),
          req.signal,
        );
        if (!response?.ok) return null;
        return {
          response,
          async isCurrent() {
            const current = await resolveIGuideSource(trial);
            return !!current && current.session === session && current.ids.includes(id);
          },
        };
      },
      async getEditor(_principal, dimensions) {
        const size = iguideEditSize(dimensions);
        const key = process.env.OPENAI_API_KEY?.trim();
        if (!size || !key || !iguideTrial() || !(await canAccessIGuideModel(key))) return null;
        const safetyId = createHash("sha256")
          .update("iguide-edit:" + actor.organizationId + ":" + actor.userId)
          .digest("hex");
        return (jpeg, prompt) => editIGuidePhoto(key, jpeg, prompt, size, safetyId);
      },
      claimRequest: (_actor, requestId) => claimListingStudioPhotoRequest(actor, requestId),
      reserve: () => reserveListingStudioUse({ ...actor, kind: "photo" }),
    });
    return await run(req, trial.propertyId);
  } catch {
    return unavailable(503);
  }
}
export const GET = handle;
export const POST = handle;
