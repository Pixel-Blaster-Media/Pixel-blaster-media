import 'server-only';
import {getCurrentUserResult} from '@/lib/auth/current-user';
import {listingStudioApprovedGallery} from '@/lib/listing-studio/client-rollout';
import {isListingStudioPilot} from '@/lib/listing-studio/pilot';
import {getServerSupabase} from '@/lib/supabase/server';
import {common,currentFinals,currentFinalsDto,finalObjectResponse} from '@/lib/media/finals/application';
import {createProductionFinalsRuntime} from '@/lib/media/finals/production';
import {createFinalsApplicationDatabase} from '@/lib/media/finals/rpc-adapter';
import {packageRpc} from '@/lib/media/finals/package-runtime';
import {UUID} from '@/lib/media/finals/manifest';
import {galleryCopyConfigured} from './gallery-r2';

export async function resolveCopyGallery(propertyId:string,bookingId:string){
 if(!UUID.test(propertyId)||!UUID.test(bookingId)||!galleryCopyConfigured())return null;
 const identity=await getCurrentUserResult();
 if(identity.kind!=='active'||identity.profile.archivedAt||identity.profile.role!=='realtor')return null;
 const {userId,organizationId}=identity.profile;
 const scope={organizationId,bookingId,propertyId};
 if(!isListingStudioPilot({userId,organizationId})||!listingStudioApprovedGallery(scope))return null;
 const supabase=await getServerSupabase();
 const jwt=await supabase.auth.getClaims();
 const sessionId=jwt.data?.claims?.session_id;
 if(jwt.error||jwt.data?.claims?.sub!==userId||typeof sessionId!=='string'||!UUID.test(sessionId))return null;
 const {data,error}=await supabase.from('bookings').select('id,status').eq('id',bookingId)
  .eq('organization_id',organizationId).eq('property_id',propertyId).eq('owner_id',userId).maybeSingle<{id:string;status:string}>();
 if(error||!data||data.status==='cancelled')return null;
 const finalsIdentity={actorId:userId,operator:false,scope};
 const config=await createProductionFinalsRuntime(finalsIdentity);
 if(!config)return null;
 const finals={...config,db:createFinalsApplicationDatabase(config.db)};
 await packageRpc(finals.db,'photo_finals_access',{...common(finalsIdentity),p_operator:false});
 const current=await currentFinals(finals,finalsIdentity);
 const state=currentFinalsDto(current,finalsIdentity).gallery;
 if(!state)return null;
 const sourceIds=state.items.map(i=>i.id);
 return {scope:{...scope,actorId:userId,releaseId:state.releaseId},sessionId,sourceIds,
  async readSource(id:string) {
   if(!sourceIds.includes(id))return null;
   const property=await supabase.from('properties').select('id').eq('id',propertyId)
    .eq('organization_id',organizationId).eq('owner_id',userId).maybeSingle();
   if(property.error||!property.data)return null;
   return finalObjectResponse(finals,finalsIdentity,current,new URLSearchParams({image:id}));
  },
 };
}
