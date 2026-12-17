import {canResumeOriginal} from '@/lib/booking/finals-download';
import {finalsRequestSameOrigin} from '@/lib/security/finals-request-origin';
import {getServerSupabase} from '@/lib/supabase/server';
import {createResumeHandler} from '@/lib/media/finals/resume-http';
import {verifiedResumeSession} from '@/lib/media/finals/resume-session';
import {createProductionFinalsRuntime} from '@/lib/media/finals/production';
export const runtime='nodejs';
export const maxDuration=90;
export const dynamic='force-dynamic';
const handler=createResumeHandler({
 sameOrigin:finalsRequestSameOrigin,
 env:process.env,
 async authorize(_request,bookingId,signal){
  // Fresh authoritative verification on both admission and final handoff.
  const db=await getServerSupabase(),session=await verifiedResumeSession(db.auth);
  if(!session)return null;signal.throwIfAborted();
  const {data:p,error}=await db.from('profiles').select('id,organization_id,role,archived_at').eq('id',session.actorId).abortSignal(signal).maybeSingle<{id:string;organization_id:string;role:string;archived_at:string|null}>();
  if(error||!p||p.archived_at)return null;
  const {data:b,error:bookingError}=await db.from('bookings').select('id,property_id,status,realtor_media_access,owner_id').eq('id',bookingId).eq('organization_id',p.organization_id).abortSignal(signal).maybeSingle<{id:string;property_id:string;status:string;realtor_media_access:string;owner_id:string}>();
  if(bookingError||!b||b.status==='cancelled'||(p.role!=='admin'&&(b.owner_id!==session.actorId||b.realtor_media_access!=='download')))return null;
  const identity={...session,operator:p.role==='admin',scope:{organizationId:p.organization_id,bookingId:b.id,propertyId:b.property_id}};
  // A saved layout cannot be served from chunks of the unmodified archive.
  if(!identity.operator){
   const runtime=await createProductionFinalsRuntime(identity);
   if(!runtime || !await canResumeOriginal(runtime,identity,signal))return null;
  }
  return identity;
 },
 runtime:createProductionFinalsRuntime,
});
export async function GET(request:Request,context:{params:Promise<{bookingId:string}>}){const enteredAt=Date.now();return handler(request,(await context.params).bookingId,enteredAt);}
export async function POST(request:Request,context:{params:Promise<{bookingId:string}>}){const enteredAt=Date.now();return handler(request,(await context.params).bookingId,enteredAt);}
