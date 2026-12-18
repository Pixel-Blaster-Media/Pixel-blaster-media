import {
  PHOTO_STUDIO_SOURCE_BYTES, PHOTO_STUDIO_UPLOAD_BYTES, boundedPhotoBytes,
  decodeJpegField, disclosedPhoto, parsePhotoStudioRequest, photoDisclosure,
  photoEditPrompt, preparePhoto, requestsMisleadingRemoval, studioId,
} from "./core";
import { readBoundedJsonBody } from "../../security/bounded-json-body";
import type {GalleryPhoto} from "./gallery-access";

type Principal = {userId: string; organizationId: string};
type GallerySelection = {bookingId: string; imageId: string};
type PhotoStudioDependencies = {
  authorize(propertyId: string): Promise<Principal | null>;
  readGallery(principal: Principal, propertyId: string, selection: GallerySelection): Promise<GalleryPhoto | null>;
  getEditor(principal: Principal, dimensions: {width: number; height: number}): Promise<((jpeg: Buffer, prompt: string, reference?: Buffer) => Promise<Buffer>) | null>;
  reserve(principal: Principal): Promise<"ok" | "limited" | "unavailable">;
  claimRequest?(principal: Principal, requestId: string): Promise<"ok" | "duplicate" | "unavailable">;
  sameOrigin(request: Request): Promise<boolean>;
  matchAnglesEnabled?(): boolean;
  galleryPresetsOnly?(): boolean;
  presetRequestLimit?: number;
  editorUnavailable?: string;
};
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const fail = (message: string, status: number, spent: 0 | 1 | "unknown" = 0) => Response.json({error: message}, {
  status, headers: {...privateHeaders, ...(spent === "unknown" ? {} : {"X-Listing-Studio-Credits-Used": String(spent)})},
});
export function createPhotoStudioHandler(deps: PhotoStudioDependencies) {
  return async function run(request: Request, propertyId: string) {
    if (request.method !== "POST") return fail("Unavailable operation.", 405);
    if (!await deps.sameOrigin(request)) return fail("Same-origin request required.", 403);
    if (!studioId(propertyId)) return fail("Photo editing is not available for this property.", 404);
    let principal: Principal | null;
    try { principal = await deps.authorize(propertyId); }
    catch { return fail("Photo editing is temporarily unavailable.", 503); }
    if (!principal) return fail("Photo editing is not available for this property.", 404);
    const body = await readBoundedJsonBody(request, deps.presetRequestLimit ?? (Math.ceil(PHOTO_STUDIO_UPLOAD_BYTES / 3) * 4 + 4096));
    if (!body.ok) return fail(deps.presetRequestLimit ? "Choose one approved gallery photo." : "Choose one JPEG up to 3 MB or select an approved photo.", body.kind === "too_large" ? 413 : 400);
    const input = parsePhotoStudioRequest(body.value);
    if (!input) return fail("Choose one photo and confirm you can send it for editing.", 400);
    const clientMode = deps.galleryPresetsOnly?.() === true;
    if (clientMode && (!("imageId" in input.source) || input.instruction || (input.mode !== "declutter" && input.mode !== "stage"))) return fail("Choose an approved gallery photo and use Declutter or Virtual Stage. No credit was used.", 422);
    if (requestsMisleadingRemoval(input.instruction)) return fail("This edit would hide or change a real property feature or condition. No credit was used.", 422);
    if (input.referenceJpeg && (clientMode || deps.matchAnglesEnabled?.() !== true)) return fail("Matching angles is not available here. No credit was used.", 422);
    const requestId = request.headers.get("X-Listing-Studio-Request");
    if (clientMode && !studioId(requestId)) return fail("Start a new edit from the gallery. No credit was used.", 400);
    let reference: Buffer | undefined;
    let original: Awaited<ReturnType<typeof preparePhoto>>;
    let photo: GalleryPhoto | null = null;
    try {
      if (input.referenceJpeg) reference = (await preparePhoto(decodeJpegField(input.referenceJpeg)!)).data;
      if ("jpeg" in input.source) {
        original = await preparePhoto(decodeJpegField(input.source.jpeg)!);
      } else {
        photo = await deps.readGallery(principal, propertyId, input.source);
        if (!photo?.response.ok) return fail("That approved photo is no longer available.", 404);
        original = await preparePhoto(await boundedPhotoBytes(photo.response, PHOTO_STUDIO_SOURCE_BYTES));
      }
    } catch {
      return fail("Could not read this photo. Choose another approved photo or try an exported JPEG.", 422);
    }
    let render: Awaited<ReturnType<PhotoStudioDependencies["getEditor"]>>;
    try { render = await deps.getEditor(principal, original.info); }
    catch { return fail(deps.editorUnavailable ?? "The image editor is not configured for this pilot.", 503); }
    if (!render) return fail(deps.editorUnavailable ?? "The image editor is not configured for this pilot.", 503);
    if (request.signal.aborted) return fail("Request cancelled before rendering.", 409);
    try {
      if (clientMode) {
        if (!photo || !await photo.isCurrent()) return fail("Gallery access changed. Reopen the gallery. No credit was used.", 409);
        const claim = await deps.claimRequest?.(principal, requestId!);
        if (claim === "duplicate") return fail("This edit was already submitted. This repeat did not use another credit.", 409);
        if (claim !== "ok") return fail("Could not confirm this edit request. No render was started.", 503);
      }
    } catch {
      return fail("Could not verify this edit. No credit was used.", 503);
    }
    if (request.signal.aborted) return fail("Request cancelled before rendering.", 409);
    try {
      const reservation = await deps.reserve(principal);
      if (reservation !== "ok") return reservation === "limited"
        ? fail("The private pilot has reached its image-edit limit.", 429)
        : fail("No render started. Credit use could not be confirmed.", 503, "unknown");
    } catch {
      return fail("No render started. Credit use could not be confirmed.", 503, "unknown");
    }
    try {
      const output = await render(original.data, photoEditPrompt(input), reference);
      const label = photoDisclosure(input.mode);
      const jpeg = await disclosedPhoto(output, label, original.info);
      let receipt:string|null=null;
      if (clientMode) {
        if (!photo || !await photo.isCurrent()) return fail("Gallery access changed during editing. This attempt used 1 credit. Reopen the gallery.", 409, 1);
        if (label === "virtually staged" || label === "AI edited") {
          try { receipt = photo.issueReceipt?.(jpeg, label) ?? null; }
          catch { /* An optional signing failure need not block an authorized download. */ }
        }
      }
      return new Response(new Uint8Array(jpeg), {
        headers: {
          ...privateHeaders, "Content-Type": "image/jpeg",
          "Content-Length": String(jpeg.length),
          "Content-Disposition": `inline; filename="${label === "AI edited" ? "ai-edited" : label === "virtually staged" ? "virtually-staged" : "digitally-altered-twilight"}.jpg"`,
          "X-Photo-Disclosure": label,
          ...(receipt ? {"X-Listing-Studio-Receipt":receipt} : {}),
          "X-Listing-Studio-Credits-Used": "1",
        },
      });
    } catch {
      return fail("Could not produce a usable preview. This attempt used 1 pilot credit. Your original was not changed.", 502, 1);
    }
  };
}
