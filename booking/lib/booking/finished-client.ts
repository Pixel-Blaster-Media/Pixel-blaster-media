import { EditorError } from "../integrations/fotello/editor.ts";
import { prepareUpload } from "../integrations/fotello/browser.ts";
import { putFinished, type PhotoChoice } from "./finished-files.ts";

export type From = "fotello" | "device";
export type Revision = { key: string; gallery: string | null };
export type Ready = { receipt: string; index: number; added: boolean };
export type Library = Revision & {
  name: string;
  download: boolean;
  ready?: Ready[];
  linked?: boolean;
  total?: number;
};
export type Picked = { asset: string; added: boolean };
export type Added = { gallery: string; count: number; fotello: number };

export function listingClient(bookingId: string, signal: AbortSignal, current?: Revision) {
  async function call<T>(fields: object): Promise<T> {
    const response = await fetch("/api/admin/listing-photos/" + bookingId, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: current?.key, gallery: current?.gallery, ...fields }),
      signal,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
    const data = await response.json();
    if (!response.ok)
      throw new EditorError(
        data?.error || "Reopen the photo picker and check the listing.",
        response.status,
      );
    return data;
  }

  return {
    status: (source: From) => call<Library>({ op: "status", source }),
    preview: (receipt: string) => call<{ added: boolean; image?: string }>({ op: "preview", receipt }),
    undo: () => call<Added>({ op: "undo" }),
    async add(
      source: From,
      photos: PhotoChoice[],
      progress: (s: string) => void,
      verified: Map<string, Picked>,
    ) {
      const assets = new Set<string>();
      if (source === "device") {
        // Each selected JPEG is hashed once per attempt, never the entire ZIP.
        // Only request a signed upload after the user confirms the selection.
        const { items, byHash } = await prepareUpload(photos, signal, progress);
        for (const [i, { hash }] of items.entries()) {
          progress("Checking photo " + (i + 1) + " of " + items.length + "…");
          let result = verified.get(hash);
          if (!result) {
            const target = await call<{ id: string; url: string }>({ op: "upload" });
            await putFinished(byHash.get(hash)!, target, signal);
            result = await call<Picked>({ op: "verify", upload: target.id, hash });
            verified.set(hash, result);
          }
          if (!result.added) assets.add(result.asset);
        }
      } else {
        for (const [i, { receipt }] of photos.entries()) {
          if (!receipt) throw new EditorError("Reopen the Fotello picker.");
          progress("Bringing in full-size photo " + (i + 1) + " of " + photos.length + "…");
          let result = verified.get(receipt);
          if (!result) {
            result = await call<Picked>({ op: "import", receipt, confirm: true });
            verified.set(receipt, result);
          }
          if (!result.added) assets.add(result.asset);
        }
      }
      if (!assets.size) throw new EditorError("These photos are already in this listing.");
      signal.throwIfAborted();
      progress("Adding to listing…");
      return call<Added>({ op: "add", confirm: true, source, assets: [...assets] });
    },
  };
}
