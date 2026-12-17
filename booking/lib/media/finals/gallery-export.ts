import { beginDownload, id, list, record } from "./application.ts";
import type { FinalsIdentity, FinalsRuntime } from "./http.ts";
import { readOriginal } from "./packages.ts";
import { TRANSFORMS, transformFinalJpeg } from "./transforms.ts";
import { buildDerivativeKey, buildMasterKey } from "../storage/keys.ts";
import { galleryFiles, galleryResponse, unavailablePhotos, type DownloadPhoto } from "../gallery-download.ts";
import type { SavedLayout } from "../gallery-layout.ts";
import type { CopyEntry } from "../photo-studio/gallery-copy.mjs";

type Row = Record<string, unknown>;
export type GallerySnapshot = {
  layout: SavedLayout;
  copies: CopyEntry[];
  readCopy(copy: CopyEntry): Promise<Buffer | null>;
  mlsRows(batch: string, version: number): Promise<Row[]>;
  verify(): Promise<void>;
};

// Only the server's current approved release can supply object identities.
// Use the actual approved MLS derivative, never the smaller display preview.
async function approvedFiles(
  runtime: FinalsRuntime,
  identity: FinalsIdentity,
  state: Row,
  snapshot: GallerySnapshot,
  mls: boolean,
) {
  const { scope } = identity;
  const release = record(state.release),
    manifest = record(release.manifest);
  const items = list(state.items),
    masters = list(manifest.items);
  if (
    manifest.kind !== "finished_jpeg_release.v2" ||
    manifest.release_id !== release.id ||
    manifest.organization_id !== scope.organizationId ||
    manifest.property_id !== scope.propertyId ||
    manifest.booking_id !== scope.bookingId ||
    manifest.batch_id !== release.batch_id ||
    manifest.revision_number !== release.revision_number ||
    !masters.length ||
    items.length !== masters.length
  )
    throw Error("Invalid release");
  const spec = record(record(manifest.transforms).mls);
  if (
    mls &&
    (spec.id !== TRANSFORMS.mls.id || (spec.version !== 1 && spec.version !== TRANSFORMS.mls.version))
  )
    throw Error("Unknown MLS profile");
  const derivatives = mls ? await snapshot.mlsRows(id(release.batch_id), Number(spec.version)) : [];
  const byVersion = new Map(derivatives.map((d) => [d.source_version_id, d]));
  const photos: DownloadPhoto[] = items.map((item, index) => {
    const master = masters[index],
      version = id(master.media_version_id);
    if (
      item.position !== index ||
      master.position !== index ||
      record(item.derivative).source_version_id !== version
    )
      throw Error("Release item mismatch");
    return {
      id: id(item.id),
      async load(signal) {
        const row = mls ? record(byVersion.get(version)) : master;
        const sha = mls ? String(row.sha256).slice(2) : String(master.sha256);
        const key = mls
          ? buildDerivativeKey(scope.organizationId, version, Number(spec.version), sha, "jpg")
          : buildMasterKey(scope.organizationId, id(master.asset_id), version, sha, "jpg");
        const size = Number(row.byte_size);
        if (
          row.object_key !== key ||
          runtime.storage.location(key).bucket !== row.bucket_name ||
          !Number.isSafeInteger(size) ||
          size < 1 ||
          size > 33_554_432 ||
          (mls &&
            (row.sha256 !== "\\x" + sha ||
              row.profile_id !== spec.id ||
              row.profile_version !== spec.version ||
              row.status !== "ready" ||
              row.batch_id !== release.batch_id ||
              row.property_id !== scope.propertyId ||
              row.organization_id !== scope.organizationId))
        )
          throw Error("Invalid image identity");
        return readOriginal(runtime.storage, key, sha, size, signal);
      },
    };
  });
  for (const copy of snapshot.copies) {
    if (!items.some((i) => i.id === copy.sourceId) || !["stage", "declutter"].includes(copy.mode))
      throw Error("Invalid edit");
    photos.push({
      id: copy.sourceId + ":" + copy.mode,
      async load(signal) {
        const bytes = await snapshot.readCopy(copy);
        if (!bytes) throw Error("Missing approved edit");
        return mls ? (await transformFinalJpeg(bytes, "mls", { signal })).bytes : bytes;
      },
    });
  }
  return photos;
}

export async function exportFinals(
  runtime: FinalsRuntime,
  identity: FinalsIdentity,
  state: Row,
  query: URLSearchParams,
  signal: AbortSignal,
  snapshot: GallerySnapshot,
) {
  const keys = [...query.keys()].sort().join(",");
  const single = keys === "gallery,single",
    selection = keys === "gallery,pick";
  if (
    identity.delivery?.viewOnly !== false ||
    state.complete !== true ||
    !(
      single ||
      selection ||
      keys === "download" ||
      (keys === "arranged,download" && query.get("arranged") === "1")
    )
  )
    return unavailablePhotos();
  const releaseId = id(record(state.release).id);
  const requested = single ? [query.get("single")!] : selection ? query.get("pick")!.split(",") : undefined;
  if (requested && (query.get("gallery") !== releaseId || requested.length > 50)) return unavailablePhotos();
  const target = list(state.packages, 2).find((p) =>
    requested ? p.package_type === "full_res_zip" : p.id === query.get("download"),
  );
  if (
    !target ||
    target.release_id !== releaseId ||
    !["mls_zip", "full_res_zip"].includes(String(target.package_type))
  )
    return unavailablePhotos();
  const mls = target.package_type === "mls_zip";
  const photos = await approvedFiles(runtime, identity, state, snapshot, mls);
  const files = galleryFiles(photos, snapshot.layout, requested);
  if (!files.length) return unavailablePhotos();
  signal.throwIfAborted();
  const grant = await beginDownload(runtime, identity, id(target.id));
  if (
    grant.row.id !== target.id ||
    grant.row.release_id !== releaseId ||
    grant.row.package_type !== target.package_type
  ) {
    await grant.settle(false);
    throw Error("Package changed");
  }
  return galleryResponse({
    files,
    single,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    archive: selection
      ? "listing-photos.zip"
      : mls
        ? "photos-mls-provisional.zip"
        : "photos-full-resolution.zip",
    verify: snapshot.verify,
    settle: grant.settle,
  });
}
