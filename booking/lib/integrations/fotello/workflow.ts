import {
  canSend,
  EditorError,
  fresh,
  isProcessing,
  listingId,
  newBatch,
  object,
  type Session,
  type Reply,
} from "./editor.ts";
import type { FotelloV1 } from "./v1.ts";

type Context = {
  current: Session;
  legacy: boolean;
  canEdit: boolean;
  name: string;
  save: (expected: string | null, next: Session) => Promise<string>;
  fotello: FotelloV1;
};
export const conflict = () =>
  new EditorError("This shoot changed in another window. Refresh to see the latest progress.", 409);

export async function runEditor(ctx: Context, body: unknown): Promise<Reply> {
  const { legacy, canEdit, name, fotello } = ctx;
  const input = object(body);
  const state = structuredClone(ctx.current);
  async function save() {
    state.revision = await ctx.save(state.revision, state);
  }
  const reply = (): Reply => ({ session: { ...state, legacy, canEdit, name } });
  const op = input.op;
  if (op === "status") return reply();
  if (input.revision !== state.revision) throw conflict();
  const { batch, listingId: listing } = state;

  if (op === "link" && !listing && !batch && !state.claim) {
    const id = listingId(input.listing);
    const { counts } = await fotello.download(id);
    state.listingId = id;
    await save();
    return { ...reply(), counts };
  }
  if (op === "unlink" && listing && !batch && !legacy && !state.claim) {
    state.listingId = null;
    await save();
    return reply();
  }
  if (op === "download" && listing) {
    return { ...reply(), ...(await fotello.download(listing)) };
  }
  if (op === "photo" && listing && batch && Number.isInteger(input.index)) {
    const shot = batch.shots[input.index as number];
    if (shot?.status !== "completed" || !shot.variantId)
      throw new EditorError("This edit is not ready yet.");
    const { url } = await fotello.download(listing, shot.variantId);
    return { ...reply(), url };
  }
  if (state.claim)
    throw new EditorError(
      "A submission is awaiting confirmation. Check Fotello before continuing.",
      409,
    );
  if (op === "poll" && batch) {
    // Rotate across outstanding edits so a slow bracket never blocks later photos.
    const shots = batch.shots;
    const todo = Array.from({ length: shots.length }, (_, i) => (batch.cursor + i) % shots.length)
      .filter((i) => isProcessing(shots[i]))
      .slice(0, 5);
    if (todo.length) {
      const statuses = await Promise.all(todo.map((i) => fotello.poll(shots[i].editId!)));
      for (const [index, i] of todo.entries()) {
        const next = statuses[index];
        if (next.variantId !== shots[i].variantId)
          throw new EditorError("Fotello returned a different edit.", 502);
        shots[i].status = next.status;
      }
      batch.cursor = (todo[todo.length - 1] + 1) % shots.length;
      await save();
    }
    return reply();
  }
  if (!canEdit) throw new EditorError("Sending photos is turned off for this booking.", 403);
  if (op === "draft" && !batch && !listing) {
    state.batch = newBatch(input);
    await save();
    return reply();
  }
  if (!batch) throw new EditorError("Start with a new batch or connect an existing listing.");
  if (!listing && op === "discard") {
    Object.assign(state, { ...fresh, revision: state.revision });
    await save();
    return reply();
  }
  if (!listing && (op === "ticket" || op === "uploaded")) {
    const file = batch.files.find((f) => f.hash === input.hash);
    if (!file || file.ready) throw conflict();
    if (op === "ticket") {
      const { uploadId, url } = await fotello.ticket(file.name);
      file.uploadId = uploadId;
      await save();
      return { ...reply(), url };
    }
    if (!file.uploadId || input.uploadId !== file.uploadId) throw conflict();
    file.ready = true;
    await save();
    return reply();
  }
  if (op !== "send" || input.confirmCharges !== true || !canSend(state) || input.name !== name)
    throw new EditorError("Check the uploads, booking address and fees before sending.");

  // Reserve ONE paid operation before calling Fotello. An unknown result leaves
  // the reservation intact. Never replay or reclaim it on a timeout or refresh.
  state.claim = listing ? "edit" : "listing";
  await save();
  try {
    if (!listing) {
      state.listingId = await fotello.create(name);
    } else {
      const index = batch.shots.findIndex((shot) => shot.status === "waiting");
      const shot = batch.shots[index];
      const start = batch.shots.slice(0, index).reduce((sum, s) => sum + s.count, 0);
      const uploads = batch.files.slice(start, start + shot.count).map((f) => f.uploadId!);
      Object.assign(shot, await fotello.enhance(listing, uploads, batch.settings));
    }
    state.claim = null;
    await save();
  } catch (error) {
    const note = error instanceof EditorError ? error.message : "Couldn’t save the receipt.";
    throw new EditorError(
      note +
        " Sending has stopped. Check Fotello and refresh this page before taking further action.",
      502,
    );
  }
  return reply();
}
