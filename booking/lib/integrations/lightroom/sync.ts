import { randomUUID } from "node:crypto";
import { adobeId, check, digest, type AlbumEntry, type Lightroom } from "./client.ts";
import { validId, type Shot } from "../fotello/editor.ts";

export type Source =
  { kind: "fotello"; listing: string; shots: Shot[] } |
  { kind: "booking"; versions: string[] } |
  { kind: "iguide"; versions: string[] };
export type Item = {
  id: string;
  source: string; // Authorized booking version or Fotello variant, never a URL.
  edit?: string;
  phase: "new" | "asset" | "uploaded" | "linked";
  hash?: string;
  render?: { stamp: string; started: number };
  result?: { stamp: string; version: string };
};
export type ListingPick = { asset: string; version: string; replace: boolean };
export type Plan = {
  // Pins a reviewed JPEG, independent of subsequent flags or Adobe renders.
  listingPicks?: ListingPick[];
  studio?: "iguide" | "uploads" | "fotello";
  album: string;
  created: string;
  name: string;
  listing?: string;
  prepared: boolean;
  items: Item[];
  // Only IDs from our exact import may be returned. An album can contain other photos.
  picked: string[];
  cursor: number;
};
export const localId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const newId = () => randomUUID().replaceAll("-", "");
export function plan(name: string, source: Source): Plan {
  const fromFotello = source.kind === "fotello";
  if (fromFotello) check(validId(source.listing), "fotello");
  const originals = fromFotello
    ? source.shots.map((shot) => {
        check(
          shot.variantId &&
            validId(shot.variantId) &&
            shot.editId &&
            validId(shot.editId) &&
            ["completed", "pending", "in_progress"].includes(shot.status),
          "fotello",
        );
        return { source: shot.variantId, edit: shot.editId };
      })
    : source.versions.map((version) => {
        check(source.kind === "iguide" ? typeof version === "string" && /^[a-f0-9]{32}$/.test(version) : localId(version), "changed");
        return { source: version };
      });
  check(
    originals.length > 0 &&
      originals.length <= 100 &&
      new Set(originals.map((i) => i.source)).size === originals.length,
    "changed",
  );
  return {
    album: newId(),
    created: new Date().toISOString(),
    name: name.slice(0, 140),
    ...(fromFotello ? { listing: source.listing } : {}),
    prepared: false,
    items: originals.map((o) => ({ ...o, id: newId(), phase: "new" })),
    picked: [],
    cursor: 0,
  };
}

export function verifySource(job: Plan, source: Source) {
  if (source.kind === "fotello") {
    check(
      job.listing === source.listing &&
        source.shots.length === job.items.length &&
        job.items.every(
          (i, n) => source.shots[n]?.variantId === i.source && source.shots[n]?.editId === i.edit,
        ),
      "changed",
    );
  } else {
    check(!job.listing && job.items.every((i) => source.versions.includes(i.source)), "changed");
  }
}
export function summary(job: Plan) {
  const linked = job.items.filter((x) => x.phase === "linked").length;
  const versions = job.picked.flatMap((id) => {
    const row = job.items.find((i) => i.id === id);
    return row?.result && !row.render ? [row.result.version] : [];
  });
  const complete =
    versions.length > 0 &&
    versions.length === job.picked.length &&
    new Set(versions).size === versions.length;
  return {
    name: job.name,
    source: job.listing ? "Fotello" : job.studio === "iguide" ? "iGUIDE" : job.studio === "uploads" ? "Uploaded JPEGs" : "Booking",
    linked,
    total: job.items.length,
    picked: job.picked.length,
    returned: versions.length,
    versions: complete ? versions : [],
  };
}

export type Transport = {
  adobe: Lightroom;
  original(item: Item): Promise<Buffer | null>;
  accept(data: Buffer, item: Item): Promise<string>;
  checkpoint(): Promise<void>;
  canRun(): boolean;
  includePick?(item: Item): boolean;
};
// Each upload is resumable. Never use the filename, address or a position to match an edit.
export async function sync(job: Plan, io: Transport) {
  const { adobe, checkpoint, canRun } = io;
  adobeId(job.album);
  if (!job.prepared) {
    await adobe.createAlbum(job.album, job.name, job.created);
    job.prepared = true;
    await checkpoint();
  }
  const items = job.items;
  if (items.some((i) => i.phase !== "linked")) {
    // An interrupted batch should appear in the album on the next tick,
    // even if there are many more photos to transfer.
    async function linkUploaded() {
      if (items.some((i) => i.phase === "uploaded") && canRun()) {
        const reconcile = async () => {
          const ids = new Set((await adobe.members(job.album)).map((i) => i.id));
          for (const item of items) if (item.phase === "uploaded" && ids.has(item.id)) item.phase = "linked";
          await checkpoint();
        };
        await reconcile();
        const additions = items.flatMap((i, n) =>
          i.phase === "uploaded" ? [{ id: i.id, order: String(n + 1).padStart(4, "0") }] : [],
        );
        for (let i = 0; i < additions.length && canRun(); i += 50) {
          await adobe.add(job.album, additions.slice(i, i + 50));
          await reconcile();
        }
      }
    }
    await linkUploaded();
    for (let n = 0; n < items.length && canRun(); n++) {
      const item = items[job.cursor];
      job.cursor = (job.cursor + 1) % items.length;
      if (item.phase === "linked" || item.phase === "uploaded") continue;
      const bytes = await io.original(item);
      if (!bytes) continue;
      const hash = digest(bytes);
      if (item.phase === "new") {
        await adobe.createAsset(item.id, job.created);
        item.hash = hash;
        item.phase = "asset";
        await checkpoint();
      }
      check(item.hash === hash, "changed");
      if (!canRun()) break;
      await adobe.putMaster(item.id, bytes);
      item.phase = "uploaded";
      await checkpoint();
    }
    await linkUploaded();
    if (!canRun() || !items.some((i) => i.phase === "linked")) {
      await checkpoint();
      return;
    }
  }
  const byId = new Map(items.filter(i => i.phase === "linked" && (!io.includePick || io.includePick(i)))
    .map(i => [i.id, i]));
  async function selections() {
    const rows = (await adobe.members(job.album, true)).filter((row) => byId.has(row.id));
    // Lex64's alphabet is in ASCII sort order. Fall back to the original booking order.
    const ordered = rows.length > 0 && rows.every((r) => r.order);
    return rows.sort((a, b) =>
      ordered && a.order !== b.order
        ? a.order < b.order
          ? -1
          : 1
        : items.indexOf(byId.get(a.id)!) - items.indexOf(byId.get(b.id)!),
    );
  }
  function reconcilePicks(picks: AlbumEntry[]) {
    job.picked = picks.map((p) => p.id);
    for (const item of items) {
      const match = picks.find((p) => p.id === item.id);
      if (!match || match.stamp !== item.render?.stamp) delete item.render;
      if (match && match.stamp !== item.result?.stamp) delete item.result;
    }
  }
  const picks = await selections();
  reconcilePicks(picks);
  await checkpoint();
  for (const pick of picks) {
    if (!canRun()) return;
    const item = byId.get(pick.id)!;
    if (item.result) continue;
    // A completed JPEG can already exist, including after a previous interrupted check.
    // Ask for a new render only when one is missing and no current render is pending.
    const bytes = await adobe.fullsize(item.id);
    if (!bytes) {
      if (item.render && Date.now() - item.render.started < 10 * 60_000) continue;
      if (!canRun()) return;
      await adobe.render(item.id);
      item.render = { stamp: pick.stamp, started: Date.now() };
      await checkpoint();
      continue;
    }
    if (!canRun()) return;
    // Keep the latest flags visible, but never accept stale bytes after an edit or unflag.
    const current = await selections();
    if (
      current.length !== picks.length ||
      current.some((p, i) => p.id !== picks[i].id || p.stamp !== picks[i].stamp)
    ) {
      reconcilePicks(current);
      await checkpoint();
      return;
    }
    await checkpoint();
    if (!canRun()) return;
    const version = await io.accept(bytes, item);
    check(
      localId(version) && !items.some((other) => other !== item && other.result?.version === version),
      "storage",
    );
    item.result = { version, stamp: pick.stamp };
    delete item.render;
    await checkpoint();
  }
}
