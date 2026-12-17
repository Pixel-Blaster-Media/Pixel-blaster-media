import {finalsRequestSameOrigin} from "@/lib/security/finals-request-origin";
import {claimListingStudioPhotoRequest, getListingStudioKey, reserveListingStudioUse} from "@/lib/listing-studio/pilot";
import {getGalleryCopyRuntime, roomStagingConfigured} from "@/lib/media/photo-studio/gallery-r2";
import {resolveCopyGallery} from "@/lib/media/photo-studio/gallery-scope";
import {editListingStudioPhoto} from "@/lib/media/photo-studio/provider";
import {createStageRoomHandler} from "@/lib/media/photo-studio/room";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

const stage = createStageRoomHandler({
  enabled: roomStagingConfigured,
  sameOrigin: finalsRequestSameOrigin,
  resolveGallery: resolveCopyGallery,
  copies: getGalleryCopyRuntime,
  async editor(principal) {
    const key = await getListingStudioKey(principal);
    const project = process.env.LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID;
    return key && project ? (jpeg, prompt, reference) => editListingStudioPhoto(key, jpeg, prompt, reference, project) : null;
  },
  claim: claimListingStudioPhotoRequest,
  reserve: (principal, minimumAvailable) => reserveListingStudioUse({...principal, kind: "photo"}, minimumAvailable),
});

export async function POST(request: Request, context: {params: Promise<{propertyId: string}>}) {
  return stage(request, (await context.params).propertyId);
}
