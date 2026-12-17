import {MAX_BYTES} from './gallery-copy.mjs';
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'cross-origin-resource-policy':'same-origin'};
const paths=new Map([['stage','virtually staged'],['declutter','AI edited']]);
const json=(x,s=200)=>Response.json(x,{status:s,headers});
async function bounded(req) {
 const len=req.headers.get("Content-Length");
 if(len!==null&&(!/^\d{1,10}$/.test(len)||Number(len)>MAX_BYTES))return null;
 const r=req.body?.getReader();
 if(!r)return null;
 const chunks=[];let size=0;
 try{
  for(;;){
   const {done,value}=await r.read();if(done)break;
   size+=value.byteLength;
   if(size>MAX_BYTES){void r.cancel().catch(()=>{});return null}
   chunks.push(value);
  }
  if(len!==null&&size!==Number(len))return null;
  return Buffer.concat(chunks,size);
 }finally{r.releaseLock()}
}
export function galleryCopiesRoute({copies,resolveScope,sameOrigin}) {
 // Callers must resolve live auth, real gallery ownership, active release and source membership.
 return async function handle(req,{propertyId,bookingId,sourceId,mode}) {
  const label=paths.get(mode);
  if(!label||!['GET','HEAD','POST'].includes(req.method))return json({error:'Copy not available.'},404);
  if(req.method==='POST'&&!await sameOrigin(req))return json({error:'Same-origin request required.'},403);
  try{
   const current=await resolveScope(req,{propertyId,bookingId,sourceId});
   if(!current)return json({error:'Copy not available.'},404);
   const {scope,sessionId}=current;
   if(req.method==='POST'){
    if(req.headers.get('content-type')!=='image/jpeg'||req.headers.get('X-Listing-Studio-Reviewed')!=='yes')return json({error:'Review the edit before adding it.'},400);
    const bytes=await bounded(req);
    if(!bytes)return json({error:'Edited JPEG is too large or incomplete.'},413);
    // Recheck after streaming the request so a revoked/replaced gallery cannot be saved from an older review.
    const latest=await resolveScope(req,{propertyId,bookingId,sourceId});
    if(!latest||latest.sessionId!==sessionId||latest.scope.releaseId!==scope.releaseId||
       latest.scope.organizationId!==scope.organizationId||latest.scope.actorId!==scope.actorId)return json({error:'This gallery changed. Reopen the photo to try again.'},409);
    const result=await copies.save({receipt:req.headers.get('X-Listing-Studio-Receipt'),scope,sessionId,bytes,reviewed:true,expectedLabel:label});
    if(result.kind==='saved')return json({label,message:'Added to this private gallery. The original and download packages are unchanged.'});
    if(result.kind==='slot_used')return json({error:'There’s already an approved copy of this edit type. The saved copy wasn’t changed.'},409);
    return json({error:'This edit couldn’t be verified. Reopen the photo to try again.'},409);
   }
   const bytes=await copies.read(scope,label);
   if(!bytes)return json({error:'Copy not available.'},404);
   return new Response(req.method==='HEAD'?null:new Uint8Array(bytes),{headers:{...headers,'content-type':'image/jpeg','content-length':String(bytes.length),'content-disposition':'inline; filename="'+(mode==='stage'?'virtually-staged':'ai-edited')+'.jpg"','x-photo-disclosure':label}});
  }catch{return json({error:'Private gallery saving is temporarily unavailable.'},503)}
 };
}
