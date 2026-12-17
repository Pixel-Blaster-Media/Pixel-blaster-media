import {finalsDownload} from '@/lib/booking/finals-download';
import {isListingStudioPilot} from '@/lib/listing-studio/pilot';
import {roomStagingConfigured} from '@/lib/media/photo-studio/gallery-r2';
import {listingStudioApprovedGallery} from '@/lib/listing-studio/client-rollout';
import {finalsRequestSameOrigin} from '@/lib/security/finals-request-origin';
import {after} from 'next/server';
import {getCurrentUserResult} from '@/lib/auth/current-user';
import {getServerSupabase} from '@/lib/supabase/server';
import {createFinalsHandler} from '@/lib/media/finals/http';
import {createProductionFinalsRuntime} from '@/lib/media/finals/production';
import {UUID} from '@/lib/media/finals/manifest';
export const runtime='nodejs';
export const maxDuration=300;
export const dynamic='force-dynamic';
const handler=createFinalsHandler({
 sameOrigin:finalsRequestSameOrigin,
 async galleryDownload(runtime,identity,state,query,signal){
  const response=await finalsDownload(runtime,identity,state,query,signal);
  // Include direct links opened from delivery email. Only count authorized
  // requests, never assume the browser finished saving a large ZIP.
  if(response.ok && !identity.operator){
   const {scope,actorId}=identity;
   const pkg=Array.isArray(state.packages)?state.packages.find(p=>p.id===query.get("download")):null;
   const event=pkg?(pkg.package_type==="mls_zip"?"mls":"full"):"gallery";
   after(async()=>{
    const {realtorEvent}=await import("@/lib/listing-workflow/activity");
    await realtorEvent({id:scope.bookingId,owner_id:actorId,property_id:scope.propertyId,organization_id:scope.organizationId},event);
   });
  }
  return response;
 },
 allowRoom:roomStagingConfigured,
 allowOperatorStudio:ident=>listingStudioApprovedGallery(ident.scope)&&isListingStudioPilot({organizationId:ident.scope.organizationId,userId:ident.actorId}),
 async authorize(_request,bookingId,signal){
  if(!UUID.test(bookingId))return null;
  const user=await getCurrentUserResult();if(user.kind!=='active'||user.profile.archivedAt)return null;
  const p=user.profile,db=await getServerSupabase();
  // Session/RLS first, then every canonical RPC independently checks live ownership.
  const query=db.from('bookings').select('id,organization_id,property_id,owner_id,status,realtor_media_access,allow_staging_requests').eq('id',bookingId).eq('organization_id',p.organizationId);
  const {data,error}=await (signal?query.abortSignal(signal):query).maybeSingle<{id:string;organization_id:string;property_id:string;owner_id:string;status:string;realtor_media_access:string;allow_staging_requests:boolean}>();
  if(error||!data||data.status==='cancelled'||(p.role!=='admin'&&data.owner_id!==p.userId))return null;
  return {actorId:p.userId,ownerId:data.owner_id,operator:p.role==='admin',delivery:{viewOnly:data.realtor_media_access!=='download',requests:data.allow_staging_requests===true},scope:{organizationId:p.organizationId,bookingId:data.id,propertyId:data.property_id}};
 },
 schedule:callback=>after(callback),
 runtime:createProductionFinalsRuntime,
});
export async function GET(request:Request,context:{params:Promise<{bookingId:string}>}){return handler(request,(await context.params).bookingId);}
export async function POST(request:Request,context:{params:Promise<{bookingId:string}>}){const enteredAt=Date.now();return handler(request,(await context.params).bookingId,enteredAt);}
