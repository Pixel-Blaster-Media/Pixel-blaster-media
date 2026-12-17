import {listingStudioApprovedGallery} from '@/lib/listing-studio/client-rollout';
import {finalsRequestSameOrigin} from '@/lib/security/finals-request-origin';
import { getCurrentUserResult } from "@/lib/auth/current-user";
import { getServerSupabase } from "@/lib/supabase/server";
import { createPhotoStudioHandler } from "@/lib/media/photo-studio/http";
import { editListingStudioPhoto } from "@/lib/media/photo-studio/provider";
import { common, currentFinals, currentFinalsDto, finalObjectResponse } from "@/lib/media/finals/application";
import { createProductionFinalsRuntime } from "@/lib/media/finals/production";
import { createFinalsApplicationDatabase } from "@/lib/media/finals/rpc-adapter";
import { packageRpc } from "@/lib/media/finals/package-runtime";
import { claimListingStudioPhotoRequest, getListingStudioKey, isListingStudioPilot, reserveListingStudioUse } from "@/lib/listing-studio/pilot";


import {galleryCopyConfigured,getGalleryCopyRuntime} from "@/lib/media/photo-studio/gallery-r2";
import {resolveCopyGallery} from "@/lib/media/photo-studio/gallery-scope";

const sourceReleases=new WeakMap<Response,string>();

export const runtime = "nodejs";
export const maxDuration = 240;
export const dynamic = "force-dynamic";

const handler = createPhotoStudioHandler({
  galleryPresetsOnly: () => true,
  sameOrigin: finalsRequestSameOrigin,
  async authorize(propertyId) {
    const identity = await getCurrentUserResult();
    if (identity.kind !== "active" || identity.profile.archivedAt || identity.profile.role !== "realtor") return null;
    const {userId, organizationId} = identity.profile;
    if (!isListingStudioPilot({userId, organizationId})) return null;
    const supabase = await getServerSupabase();
    const {data, error} = await supabase.from("properties").select("id")
      .eq("id", propertyId).eq("organization_id", organizationId).eq("owner_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return {userId, organizationId};
  },
  async readGallery(principal, propertyId, selection) {
    if (!listingStudioApprovedGallery({organizationId:principal.organizationId,bookingId:selection.bookingId,propertyId})) return null;
    const supabase = await getServerSupabase();
    const {data, error} = await supabase.from("bookings")
      .select("id, status")
      .eq("id", selection.bookingId).eq("organization_id", principal.organizationId)
      .eq("property_id", propertyId).eq("owner_id", principal.userId).maybeSingle<{id:string;status:string}>();
    if (error || !data || data.status === "cancelled") return null;
    const identity = {actorId: principal.userId, operator: false, scope: {
      organizationId: principal.organizationId, propertyId, bookingId: data.id,
    }};
    const configured = await createProductionFinalsRuntime(identity);
    if (!configured) return null;
    const finals = {...configured, db: createFinalsApplicationDatabase(configured.db)};
    await packageRpc(finals.db, "photo_finals_access", {...common(identity), p_operator: false});
    const state=await currentFinals(finals,identity);
    const response=await finalObjectResponse(finals,identity,state,new URLSearchParams({image:selection.imageId}));
    if(response?.ok&&galleryCopyConfigured()){
      try{const releaseId=currentFinalsDto(state,identity).gallery?.releaseId;if(releaseId)sourceReleases.set(response,releaseId);}catch{/* No receipt for invalid scope. */}
    }
    return response;
  },
  async issueGalleryReceipt(principal, propertyId, selection, original, jpeg, label){
    const releaseId=sourceReleases.get(original);
    if(!releaseId||!galleryCopyConfigured())return null;
    const gallery=await resolveCopyGallery(propertyId,selection.bookingId);
    if(!gallery||gallery.scope.releaseId!==releaseId||gallery.scope.actorId!==principal.userId||
      gallery.scope.organizationId!==principal.organizationId||!gallery.sourceIds.includes(selection.imageId))return null;
    return getGalleryCopyRuntime().issue({scope:{...gallery.scope,sourceId:selection.imageId},sessionId:gallery.sessionId,bytes:jpeg,label});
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
