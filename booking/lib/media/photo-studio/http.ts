import {
  PHOTO_STUDIO_SOURCE_BYTES, PHOTO_STUDIO_UPLOAD_BYTES, boundedPhotoBytes,
  decodeJpegField, disclosedPhoto, parsePhotoStudioRequest, photoDisclosure,
  photoEditPrompt, preparePhoto, requestsMisleadingRemoval, studioId,
} from "./core";
import { readBoundedJsonBody } from "../../security/bounded-json-body";

type Principal = {userId: string; organizationId: string};
type GallerySelection = {bookingId: string; imageId: string};
type PhotoStudioDependencies = {
  authorize(propertyId: string): Promise<Principal | null>;
  readGallery(principal: Principal, propertyId: string, selection: GallerySelection): Promise<Response | null>;
  getEditor(principal: Principal): Promise<((jpeg: Buffer, prompt: string, reference?: Buffer) => Promise<Buffer>) | null>;
  reserve(principal: Principal): Promise<"ok" | "limited" | "unavailable">;
  claimRequest?(principal: Principal, requestId: string): Promise<"ok" | "duplicate" | "unavailable">;
  sameOrigin(request: Request): Promise<boolean>;
  matchAnglesEnabled?(): boolean;
  galleryPresetsOnly?(): boolean;
  issueGalleryReceipt?(principal: Principal, propertyId:string, input:GallerySelection, original:Response, jpeg:Buffer, label:"virtually staged"|"AI edited"):Promise<string|null>;
};
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const fail = (message: string, status: number) => Response.json({error: message}, {status, headers: privateHeaders});
export function createPhotoStudioHandler(deps: PhotoStudioDependencies) {
  return async function run(request: Request, propertyId: string) {
    if (request.method !== "POST") return fail("Unavailable operation.", 405);
    if (!await deps.sameOrigin(request)) return fail("Same-origin request required.", 403);
    if (!studioId(propertyId)) return fail("Photo editing is not available for this property.", 404);
    let principal: Principal | null;
    try { principal = await deps.authorize(propertyId); }
    catch { return fail("Photo editing is temporarily unavailable.", 503); }
    if (!principal) return fail("Photo editing is not available for this property.", 404);
    const body = await readBoundedJsonBody(request, Math.ceil(PHOTO_STUDIO_UPLOAD_BYTES / 3) * 4 + 4096);
    if (!body.ok) return fail("Choose one JPEG up to 3 MB or select an approved photo.", body.kind === "too_large" ? 413 : 400);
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
    let galleryResponse:Response|null=null;
    try {
      if (input.referenceJpeg) reference = (await preparePhoto(decodeJpegField(input.referenceJpeg)!)).data;
      if ("jpeg" in input.source) {
        original = await preparePhoto(decodeJpegField(input.source.jpeg)!);
      } else {
        const response = await deps.readGallery(principal, propertyId, input.source);
        galleryResponse=response;
        if (!response?.ok) return fail("That approved photo is no longer available.", 404);
        original = await preparePhoto(await boundedPhotoBytes(response, PHOTO_STUDIO_SOURCE_BYTES));
      }
    } catch {
      return fail("Could not read this photo. Choose another approved photo or try an exported JPEG.", 422);
    }
    let render: Awaited<ReturnType<PhotoStudioDependencies["getEditor"]>>;
    try { render = await deps.getEditor(principal); }
    catch { return fail("The image editor is not configured for this pilot.", 503); }
    if (!render) return fail("The image editor is not configured for this pilot.", 503);
    try {
      if (clientMode) {
        const claim = await deps.claimRequest?.(principal, requestId!);
        if (claim === "duplicate") return fail("This edit was already submitted. This repeat did not use another credit.", 409);
        if (claim !== "ok") return fail("Could not confirm this edit request. No render was started.", 503);
      }
      const reservation = await deps.reserve(principal);
      if (reservation !== "ok") return reservation === "limited"
        ? fail("The private pilot has reached its image-edit limit.", 429)
        : fail("Image-edit limits could not be checked. No render was started.", 503);
    } catch {
      return fail("Image-edit limits could not be checked. No render was started.", 503);
    }
    try {
      const output = await render(original.data, photoEditPrompt(input), reference);
      const label = photoDisclosure(input.mode);
      const jpeg = await disclosedPhoto(output, label, original.info);
      let receipt:string|null=null;
      if(clientMode && galleryResponse && "imageId" in input.source && (label==="virtually staged"||label==="AI edited")){
        try{receipt=await deps.issueGalleryReceipt?.(principal,propertyId,input.source,galleryResponse,jpeg,label)??null;}catch{/* Download remains usable when optional save cannot be prepared. */}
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
      return fail("Could not produce a usable preview. This attempt used 1 pilot credit; your original was not changed.", 502);
    }
  };
}
