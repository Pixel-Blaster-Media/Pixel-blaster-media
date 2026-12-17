import type {CopyLabel, CopyScope} from "./gallery-copy.mjs";

export type StudioGallery = {
  scope: Omit<CopyScope, "sourceId">;
  sessionId: string;
  sourceIds: string[];
  readSource(id: string): Promise<Response | null>;
};

export type GalleryPhoto = {
  response: Response;
  isCurrent(): Promise<boolean>;
  issueReceipt?(jpeg: Buffer, label: CopyLabel): string | null;
};

// Compare every binding again after a slow source read or paid provider call.
// A new release can reuse a property and booking while changing the approved set.
export function sameGallery(previous: StudioGallery, current: StudioGallery | null, ids: readonly string[]) {
  return !!current && previous.sessionId === current.sessionId &&
    previous.scope.actorId === current.scope.actorId &&
    previous.scope.organizationId === current.scope.organizationId &&
    previous.scope.bookingId === current.scope.bookingId &&
    previous.scope.propertyId === current.scope.propertyId &&
    previous.scope.releaseId === current.scope.releaseId &&
    ids.every(id => previous.sourceIds.includes(id) && current.sourceIds.includes(id));
}

export async function readRealtorPhoto(
  resolve: (property: string, booking: string) => Promise<StudioGallery | null>,
  principal: {userId: string; organizationId: string},
  propertyId: string,
  {bookingId, imageId}: {bookingId: string; imageId: string},
  issue: (scope: CopyScope, sessionId: string, jpeg: Buffer, label: CopyLabel) => string | null,
): Promise<GalleryPhoto | null> {
  const gallery = await resolve(propertyId, bookingId);
  if (!gallery || gallery.scope.actorId !== principal.userId || gallery.scope.organizationId !== principal.organizationId ||
      gallery.scope.propertyId !== propertyId || gallery.scope.bookingId !== bookingId || !gallery.sourceIds.includes(imageId)) return null;
  const response = await gallery.readSource(imageId);
  if (!response?.ok) return null;
  return {
    response,
    isCurrent: async () => sameGallery(gallery, await resolve(propertyId, bookingId), [imageId]),
    issueReceipt: (jpeg, label) => issue({...gallery.scope, sourceId: imageId}, gallery.sessionId, jpeg, label),
  };
}
