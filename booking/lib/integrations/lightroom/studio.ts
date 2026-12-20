import "server-only";
import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { readDeliveryRows } from "@/lib/booking/delivery-reader";
import { readDownloadLayout } from "@/lib/booking/download-layout";
import { readyMedia } from "@/lib/booking/realtor-media";
import { keyedPhotos } from "@/lib/booking/iguide-photo-keys";
import { listingMedia } from "@/lib/booking/listing-media";
import { loadPhoto } from "@/lib/booking/iguide-download";
import { reconcile, visiblePhotos } from "@/lib/media/gallery-layout";
import { check, digest, MAX_JPEG } from "./client";
import { validate } from "./media";
import { localId, type Item } from "./sync";

type Identity = {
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
  const path = (folder: "sources" | "picks", id: string) => {
    check(localId(id), "changed");
    return prefix + folder + "/" + id + ".jpg";
  };
  async function read(folder: "sources" | "picks", id: string) {
    const result = await store.download(path(folder, id));
    check(!result.error && result.data && result.data.size > 0 && result.data.size <= MAX_JPEG, "storage");
    return Buffer.from(await result.data.arrayBuffer());
  }
  return {
    async upload() {
      const id = randomUUID();
      const key = path("sources", id);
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
    async accept(bytes: Buffer, item: Item) {
      await validate(bytes);
      // A failed checkpoint must be able to recover the same immutable edit.
      const h = digest(item.id + "/" + digest(bytes));
      const id = [h.slice(0,8), h.slice(8,12), "4" + h.slice(13,16), "8" + h.slice(17,20), h.slice(20,32)].join("-");
      await store.upload(path("picks", id), bytes, {
        contentType: "image/jpeg", upsert: false, cacheControl: "0",
      });
      // A duplicate or lost response is safe only if the actual stored bytes agree.
      check((await read("picks", id)).equals(bytes), "storage");
      return id;
    },
    async pick(id: string) {
      return validate(await read("picks", id));
    },
  };
}

// Look up the current download-eligible gallery afresh. A request contains
// opaque image IDs only. Never accept a remote URL or send a cover preview.
export async function galleryFor({ scope, ownerId }: Identity) {
  const { data: b, error } = await getServiceSupabase().from("bookings")
    .select("id,organization_id,property_id,owner_id,status,realtor_media_access,allow_staging_requests,iguide_id,iguide_portal_id")
    .match({ organization_id: scope.organizationId, property_id: scope.propertyId, id: scope.bookingId, owner_id: ownerId })
    .in("status", ["confirmed", "shot", "editing"]).maybeSingle();
  check(!error && b, "changed");
  if (b.realtor_media_access !== "download" || (!b.iguide_id && !b.iguide_portal_id)) return [];
  const rows = await readDeliveryRows(b);
  check(!rows.error && rows.data);
  const media = listingMedia(readyMedia(rows.data, b), b);
  if (media.previewOnly || !media.photos.length) return [];
  const photos = keyedPhotos(media.photos);
  const layout = await readDownloadLayout(b, "iguide", AbortSignal.timeout(8000));
  return visiblePhotos(photos, reconcile(layout, photos.map((p) => p.id)));
}

export async function galleryPhoto(identity: Identity, id: string) {
  const find = async () => (await galleryFor(identity)).find((p) => p.id === id);
  const photo = await find();
  check(photo, "changed");
  const bytes = await validate(await loadPhoto(photo.url, false, AbortSignal.timeout(17000)));
  check(await find(), "changed");
  return bytes;
}
