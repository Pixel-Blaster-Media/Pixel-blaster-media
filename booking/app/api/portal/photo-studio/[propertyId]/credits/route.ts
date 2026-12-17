import {availableListingStudioPhotos} from "@/lib/listing-studio/pilot";
import {createPhotoBalanceHandler} from "@/lib/media/photo-studio/credits";
import {resolveStudioGallery} from "@/lib/media/photo-studio/gallery-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

const balance = createPhotoBalanceHandler(resolveStudioGallery, availableListingStudioPhotos);

export async function GET(request: Request, context: {params: Promise<{propertyId: string}>}) {
  return balance(request, (await context.params).propertyId);
}
