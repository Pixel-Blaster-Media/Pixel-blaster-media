import {createHash} from "node:crypto";
import {readBoundedJsonBody} from "../../security/bounded-json-body";
import {
  boundedPhotoBytes, decodeJpegField, disclosedPhoto, photoEditPrompt, preparePhoto,
  PHOTO_STUDIO_SOURCE_BYTES, PHOTO_STUDIO_UPLOAD_BYTES, studioId,
} from "./core";
import {PHOTO_STUDIO_STYLES, ROOM_TYPES} from "./options";
import type {CopyScope, createGalleryCopies} from "./gallery-copy.mjs";

type Principal = {organizationId: string; userId: string};
type Gallery = {
  scope: Omit<CopyScope, "sourceId">;
  sessionId: string;
  sourceIds: string[];
  readSource(id: string): Promise<Response | null>;
};
type Dependencies = {
  enabled(): boolean;
  sameOrigin(request: Request): Promise<boolean>;
  resolveGallery(property: string, booking: string): Promise<Gallery | null>;
  copies(): Pick<ReturnType<typeof createGalleryCopies>, "issue" | "isRoomReference">;
  editor(principal: Principal): Promise<((jpeg: Buffer, prompt: string, reference?: Buffer) => Promise<Buffer>) | null>;
  claim(principal: Principal, id: string): Promise<"ok" | "duplicate" | "unavailable">;
  reserve(principal: Principal): Promise<"ok" | "limited" | "unavailable">;
};

const headers = {
  "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'",
  "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
};
const fail = (status: number, error: string, spent?: boolean) => Response.json({error}, {
  status, headers: {...headers, ...(spent === undefined ? {} : {"X-Listing-Studio-Credits-Used": spent ? "1" : "0"})},
});
const hash = (data: string[]) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const label = "virtually staged";

// Re-delivery, double clicks and a lost response all map to the same atomic claim.
// The quota store accepts a UUIDv4-shaped identifier and namespaces it by account.
function claimId(batch: string, image: string) {
  const hex = hash(["stage-room-claim/1", batch, image]);
  return [hex.slice(0,8), hex.slice(8,12), "4"+hex.slice(13,16), "8"+hex.slice(17,20), hex.slice(20,32)].join("-");
}

function parse(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const {batchId, bookingId, imageId, ids, referenceJpeg, receipt} = v;
  const room = ROOM_TYPES.find(name => name === v.room);
  const style = PHOTO_STUDIO_STYLES.find(name => name === v.style);
  if (v.confirmed !== true || !room || !style || !studioId(batchId) || !studioId(bookingId) || !studioId(imageId) ||
      !Array.isArray(ids) || ids.length < 3 || ids.length > 5 || !ids.every(studioId) ||
      new Set(ids).size !== ids.length || !ids.includes(imageId)) return null;
  const fields = ["batchId", "bookingId", "confirmed", "ids", "imageId", "room", "style"];
  const first = ids[0] === imageId;
  if (!first) fields.push("reviewed", "referenceJpeg", "receipt");
  if (Object.keys(v).sort().join(",") !== fields.sort().join(",")) return null;
  const digest = hash(["stage-room/1", batchId, bookingId, room, style, ...ids]);
  const common = {batchId, bookingId, room, style, imageId, ids, digest};
  if (first) return {...common, reference: null};
  if (v.reviewed !== true || typeof referenceJpeg !== "string" || typeof receipt !== "string" || receipt.length > 1400) return null;
  const bytes = decodeJpegField(referenceJpeg);
  return bytes ? {...common, reference: {bytes, receipt, referenceJpeg}} : null;
}

/** Each call can spend at most one slot. The server binds the first result to the
 * ordered selection, in addition to the usual actor, release, session and bytes. */
export function createStageRoomHandler(deps: Dependencies) {
  return async (request: Request, property: string) => {
    const unavailable = () => fail(404, "Reopen your approved gallery to stage this room.", false);
    if (request.method !== "POST") return fail(405, "Unavailable operation.", false);
    if (!deps.enabled() || !studioId(property)) return unavailable();
    if (!await deps.sameOrigin(request)) return fail(403, "Same-origin request required.", false);
    const body = await readBoundedJsonBody(request, 4 * Math.ceil(PHOTO_STUDIO_UPLOAD_BYTES / 3) + 4096);
    if (!body.ok) return fail(body.kind === "too_large" ? 413 : 400, "Invalid room request.", false);
    const input = parse(body.value);
    if (!input) return fail(400, "Choose 3–5 different photos of one room and approve the reference before matching.", false);
    const {ids, bookingId, batchId, imageId, style, room, digest, reference} = input;
    let spent: boolean | undefined = false;
    try {
      const gallery = await deps.resolveGallery(property, bookingId);
      const available = (g: Gallery | null): g is Gallery => !!g && g.scope.propertyId === property &&
        g.scope.bookingId === bookingId && ids.every(id => g.sourceIds.includes(id));
      if (!available(gallery)) return unavailable();
      const {scope, sessionId} = gallery;
      const principal = {userId: scope.actorId, organizationId: scope.organizationId};
      const copies = deps.copies();
      if (reference && !copies.isRoomReference({
        scope: {...scope, sourceId: ids[0]}, sessionId, room: digest,
        receipt: reference.receipt, bytes: reference.bytes,
      })) return fail(409, "The reference expired or no longer matches this room. Keep any approved downloads.", false);
      const source = await gallery.readSource(imageId);
      if (!source?.ok) return unavailable();
      const original = await preparePhoto(await boundedPhotoBytes(source, PHOTO_STUDIO_SOURCE_BYTES));
      const edit = await deps.editor(principal);
      if (!edit) return fail(503, "The image editor is unavailable.", false);
      const prompt = photoEditPrompt({mode: "stage", style, room, instruction: "", referenceJpeg: reference?.referenceJpeg}) +
        (reference ? " This is the same " + room.toLowerCase() + " in the " + style + " style. Never mirror the layout, move occluded items into view, repair damage or hide defects. Preserve all doors, window glass, views and permanent features exactly." : "");
      if (request.signal.aborted) return fail(409, "Request cancelled before rendering.", false);
      const claim = await deps.claim(principal, claimId(batchId, imageId));
      if (claim === "duplicate") return fail(409, "This angle was already submitted. It will not run twice.", false);
      if (claim !== "ok") return fail(503, "Could not verify this attempt.", false);
      spent = undefined;
      const reservation = await deps.reserve(principal);
      if (reservation === "limited") return fail(429, "The photo credit limit has been reached.", false);
      if (reservation !== "ok") return fail(503, "Could not confirm the credit balance. No render started.");
      spent = true;
      const output = await edit(original.data, prompt, reference?.bytes);
      const jpeg = await disclosedPhoto(output, label, original.info);
      const latest = await deps.resolveGallery(property, bookingId);
      if (!available(latest) || latest.sessionId !== sessionId || latest.scope.actorId !== scope.actorId ||
          latest.scope.organizationId !== scope.organizationId || latest.scope.releaseId !== scope.releaseId) {
        return fail(409, "Gallery access changed during staging. Reopen the gallery.", true);
      }
      const receipt = copies.issue({scope: {...scope, sourceId: imageId}, sessionId, bytes: jpeg, label, room: digest});
      return new Response(new Uint8Array(jpeg), {headers: {
        ...headers, "Content-Type": "image/jpeg", "Content-Length": String(jpeg.length),
        "X-Listing-Studio-Receipt": receipt, "X-Photo-Disclosure": label, "X-Listing-Studio-Credits-Used": "1",
      }});
    } catch {
      return fail(spent ? 502 : 503, spent ? "Could not finish this angle. Your original is unchanged." :
        "Could not prepare this angle. No render started.", spent);
    }
  };
}
