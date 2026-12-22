import "server-only";
import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { check, digest, MAX_JPEG } from "./client";
import { validate } from "./media";
import { localId, type Item } from "./sync";

function storedVersion(asset: string, bytes: Buffer) {
  const h = digest(asset + "/" + digest(bytes));
  return [h.slice(0,8), h.slice(8,12), "4" + h.slice(13,16), "8" + h.slice(17,20), h.slice(20,32)].join("-");
}

export type Identity = {
  actorId: string;
  ownerId: string;
  scope: { organizationId: string; bookingId: string; propertyId: string };
};

export const bucketName = "pbm-lightroom-private-v1";

// This is an operator's working copy, separate from deliverables, MLS packages,
// public profile photos and the gated photo-finals release pipeline.
export async function privateStore({ scope, actorId, ownerId }: Identity) {
  const parts = [scope.organizationId, actorId, scope.propertyId, scope.bookingId, ownerId];
  check(parts.every((s) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)), "changed");
  const prefix = "studio/" + parts.join("/") + "/";
  const storage = getServiceSupabase().storage;
  const { data: bucket, error } = await storage.getBucket(bucketName);
  check(
    !error && bucket?.id === bucketName && bucket.public === false &&
      Number(bucket.file_size_limit) === MAX_JPEG &&
      bucket.allowed_mime_types?.length === 1 && bucket.allowed_mime_types[0] === "image/jpeg",
    "storage",
  );
  const store = storage.from(bucketName);
  type Folder = "sources" | "picks" | "incoming";
  const path = (folder: Folder, id: string) => {
    check(localId(id), "changed");
    return prefix + folder + "/" + id + ".jpg";
  };
  async function read(folder: Folder, id: string) {
    const result = await store.download(path(folder, id));
    check(!result.error && result.data && result.data.size > 0 && result.data.size <= MAX_JPEG, "storage");
    return Buffer.from(await result.data.arrayBuffer());
  }
  return {
    async upload(folder: "sources" | "incoming" = "sources") {
      const id = randomUUID();
      const key = path(folder, id);
      const signed = await store.createSignedUploadUrl(key, { upsert: false });
      check(!signed.error && signed.data?.path === key, "storage");
      const url = new URL(signed.data.signedUrl);
      check(url.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin &&
        url.pathname === "/storage/v1/object/upload/sign/" + bucketName + "/" + key && url.searchParams.has("token"), "storage");
      return { id, url: url.href };
    },
    async original(id: string) {
      return validate(await read("sources", id));
    },
    // A temporary object is untrusted until accept() fully decodes it.
    // Never consume a Lightroom original or a URL supplied by a browser.
    async incoming(id: string) {
      return read("incoming", id);
    },
    async clearIncoming(id: string) {
      await store.remove([path("incoming", id)]);
    },
    async accept(bytes: Buffer, item: Pick<Item, "id">) {
      await validate(bytes);
      // A failed checkpoint must be able to recover the same immutable edit.
      const id = storedVersion(item.id, bytes);
      await store.upload(path("picks", id), bytes, {
        contentType: "image/jpeg", upsert: false, cacheControl: "0",
      });
      // A duplicate or lost response is safe only if the actual stored bytes agree.
      check((await read("picks", id)).equals(bytes), "storage");
      return id;
    },
    async pick(id: string, asset?: string) {
      const bytes = await validate(await read("picks", id));
      if (asset) check(storedVersion(asset, bytes) === id, "changed");
      return bytes;
    },
  };
}
