import {finalsRequestSameOrigin} from "@/lib/security/finals-request-origin";
import {createPhotoStudioHandler} from "@/lib/media/photo-studio/http";
import {editListingStudioPhoto} from "@/lib/media/photo-studio/provider";
import {claimListingStudioPhotoRequest, getListingStudioKey, reserveListingStudioUse} from "@/lib/listing-studio/pilot";
import {galleryCopyConfigured, getGalleryCopyRuntime} from "@/lib/media/photo-studio/gallery-r2";
import {authorizeStudioProperty, resolveStudioGallery} from "@/lib/media/photo-studio/gallery-scope";
import {readRealtorPhoto} from "@/lib/media/photo-studio/gallery-access";

export const runtime = "nodejs";
export const maxDuration = 240;
export const dynamic = "force-dynamic";

const handler = createPhotoStudioHandler({
  galleryPresetsOnly: () => true,
  sameOrigin: finalsRequestSameOrigin,
  authorize: authorizeStudioProperty,
  readGallery(principal, propertyId, selection) {
    return readRealtorPhoto(resolveStudioGallery, principal, propertyId, selection, (scope, sessionId, bytes, label) =>
      galleryCopyConfigured() ? getGalleryCopyRuntime().issue({scope, sessionId, bytes, label}) : null);
  },
  async getEditor(principal) {
    const apiKey = await getListingStudioKey(principal);
    const projectId = process.env.LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID;
    return apiKey && projectId ? (jpeg, prompt, reference) => editListingStudioPhoto(apiKey, jpeg, prompt, reference, projectId) : null;
  },
  claimRequest: claimListingStudioPhotoRequest,
  reserve: principal => reserveListingStudioUse({...principal, kind: "photo"}),
});

export async function POST(request: Request, context: {params: Promise<{propertyId: string}>}) {
  return handler(request, (await context.params).propertyId);
}
