import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import { galleryCopyConfigured, getGalleryCopyRuntime } from "@/lib/media/photo-studio/gallery-r2";
import { currentFinals, finalObjectResponse, id, list, record } from "@/lib/media/finals/application";
import { exportFinals } from "@/lib/media/finals/gallery-export";
import type { FinalsIdentity, FinalsRuntime } from "@/lib/media/finals/http";
import { TRANSFORMS } from "@/lib/media/finals/transforms";
import { unavailablePhotos } from "@/lib/media/gallery-download";
import { readDownloadLayout, verifyDownload } from "./download-layout";

async function snapshot(identity: FinalsIdentity, state: Record<string, unknown>, signal: AbortSignal) {
  const { scope, actorId } = identity;
  const releaseId = id(record(state.release).id);
  const booking = {
    id: scope.bookingId,
    organization_id: scope.organizationId,
    property_id: scope.propertyId,
    owner_id: identity.operator ? id(identity.ownerId) : actorId,
  };
  const copyScope = { ...scope, actorId, releaseId };
  const store = galleryCopyConfigured() ? getGalleryCopyRuntime() : null;
  const ids = list(state.items).map((item) => id(item.id));
  const [layout, copies] = await Promise.all([
    readDownloadLayout(booking, releaseId, signal),
    store?.list(copyScope, ids) ?? [],
  ]);
  return { layout, copies, store, copyScope, booking };
}

export async function canResumeOriginal(
  runtime: FinalsRuntime,
  identity: FinalsIdentity,
  signal: AbortSignal,
) {
  if (identity.operator) return true;
  const state = await currentFinals(runtime, identity);
  if (state.complete !== true) return false;
  const { layout, copies } = await snapshot(identity, state, signal);
  return !layout.revision && !copies.length;
}

export async function finalsDownload(
  runtime: FinalsRuntime,
  identity: FinalsIdentity,
  state: Record<string, unknown>,
  query: URLSearchParams,
  signal: AbortSignal,
) {
  // A withdrawn release has no public file. Keep the same empty response
  // as the original download path, before looking up any saved gallery.
  if (state.complete !== true) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  if (identity.delivery?.viewOnly !== false) return unavailablePhotos();
  const { layout, copies, store, copyScope, booking } = await snapshot(identity, state, signal);
  // Untouched immutable packages are already in 001.jpg order. Retain their
  // verified streaming path, including support for older release profiles.
  if (!layout.revision && !copies.length && query.size === 1 && query.has("download")) {
    return (await finalObjectResponse(runtime, identity, state, query)) ?? unavailablePhotos();
  }
  return exportFinals(runtime, identity, state, query, signal, {
    layout,
    copies,
    async readCopy({ sourceId, mode }) {
      return (
        store?.read({ ...copyScope, sourceId }, mode === "stage" ? "virtually staged" : "AI edited") ?? null
      );
    },
    async mlsRows(batch, version) {
      const { data, error } = await getServiceSupabase()
        .from("media_derivatives")
        .select(
          "source_version_id,organization_id,property_id,batch_id,profile_id,profile_version,status,bucket_name,object_key,sha256,byte_size",
        )
        .match({
          organization_id: booking.organization_id,
          property_id: booking.property_id,
          batch_id: batch,
          profile_id: TRANSFORMS.mls.id,
          profile_version: version,
          status: "ready",
        })
        .in(
          "source_version_id",
          list(state.items).map((item) => id(record(item.derivative).source_version_id)),
        )
        .abortSignal(signal);
      if (error || !data) throw Error("MLS photos unavailable");
      return data;
    },
    verify: () => verifyDownload(booking, copyScope.releaseId, layout, signal),
  });
}
