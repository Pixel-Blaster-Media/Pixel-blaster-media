import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const scopes=['organizationId','bookingId','propertyId','releaseId','actorId','sourceId'];
const labels=new Set(['virtually staged','AI edited']);
export const MAX_BYTES=3_000_000;
export const RECEIPT_SECONDS=600;
// A room can take four sequential 150s edits, plus time to compare the photos.
// Only server-issued room receipts get the longer review window.
export const ROOM_RECEIPT_SECONDS=1800;
const validRoom=digest=>typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest);
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const validScope=sc=>sc&&scopes.every(k=>typeof sc[k]==='string'&&uuid.test(sc[k]));
const validSession=id=>typeof id==='string'&&uuid.test(id);
const pack=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const ieee=/^[A-Za-z0-9_-]+$/;
function secureEqual(a,b){return a.length===b.length&&timingSafeEqual(a,b)}
function jpeg(input) {
 return Buffer.isBuffer(input)&&input.length>=5&&input.length<=MAX_BYTES&&input[0]===255&&input[1]===216&&input[2]===255&&input.at(-2)===255&&input.at(-1)===217;
}

export function createGalleryCopies({secret,store,delivery=false,now=()=>Math.floor(Date.now()/1000)}) {
 if (!Buffer.isBuffer(secret)||secret.length<32) throw new Error('dedicated receipt key required');
 // A studio approval is shared only within this release. Private pilot edits
 // retain their actor namespace. Receipts always include the reviewing actor.
 const fields=scopes.slice(0,-1).filter(k=>!delivery||k!=='actorId');
 const directory=sc=>(delivery?'delivery/v1/':'v1/')+fields.map(k=>sc[k]).join('/')+'/';
 const keyFor=(sc,label)=>directory(sc)+sc.sourceId+'/'+(label==='virtually staged'?'virtually-staged':'ai-edited')+'.jpg';
 const sign=payload=>createHmac('sha256',secret).update(delivery?'pixel-blaster/delivery/v1.':'pixel-blaster/gallery-copy/v1.').update(payload).digest();
 function inspect({receipt,scope,sessionId,bytes}) {
  if(!validScope(scope)||!validSession(sessionId)||typeof receipt!=='string'||receipt.length>1400||!jpeg(bytes))return null;
  try{
   const parts=receipt.split('.');
   if(parts.length!==2||parts.some(p=>!ieee.test(p)))return null;
   const mac=Buffer.from(parts[1],'base64url');
   if(mac.toString('base64url')!==parts[1]||!secureEqual(sign(parts[0]),mac))return null;
   const c=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
   const t=now();
   const lifetime=c.room===undefined?RECEIPT_SECONDS:validRoom(c.room)&&c.label==='virtually staged'?ROOM_RECEIPT_SECONDS:0;
   if(c.v!==1||!Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp)||c.iat>t||c.exp<=t||c.exp-c.iat!==lifetime||
      c.sessionId!==sessionId||!labels.has(c.label)||c.size!==bytes.length||c.hash!==sha(bytes)||!validScope(c.scope)||
      scopes.some(k=>c.scope[k]!==scope[k]))return null;
   return c;
  }catch{return null}
 }
 function issue({scope,sessionId,bytes,label,room}) {
  if(!validScope(scope)||!validSession(sessionId)||!jpeg(bytes)||!labels.has(label))throw new Error('invalid edited photo');
  if(room!==undefined&&(!validRoom(room)||label!=='virtually staged'))throw new Error('invalid room');
  const issued=now();
  const payload=pack({v:1,scope:Object.fromEntries(scopes.map(k=>[k,scope[k]])),sessionId,label,size:bytes.length,hash:sha(bytes),room,iat:issued,exp:issued+(room?ROOM_RECEIPT_SECONDS:RECEIPT_SECONDS)});
  return payload+'.'+sign(payload).toString('base64url');
 }
 function isRoomReference(input) {
  return validRoom(input.room)&&inspect(input)?.room===input.room;
 }
 async function save({receipt,scope,sessionId,bytes,reviewed,expectedLabel}) {
  if(reviewed!==true)return {kind:'not_reviewed'};
  const c=inspect({receipt,scope,sessionId,bytes});
  if(!c||c.label!==expectedLabel)return {kind:'invalid'};
  const key=keyFor(scope,c.label);
  const result=await store.putIfAbsent(key,bytes);
  if(result==='written')return {kind:'saved',label:c.label};
  if(result!=='exists')throw new Error('private storage unavailable');
  const stored=await store.read(key,MAX_BYTES);
  if(!stored)throw new Error('private storage could not confirm prior copy');
  return sha(stored)===c.hash?{kind:'saved',label:c.label}:{kind:'slot_used'};
 }
 async function read(scope,label) {
  if(!validScope(scope)||!labels.has(label))return null;
  const bytes=await store.read(keyFor(scope,label),MAX_BYTES);
  return jpeg(bytes)?bytes:null;
 }
 async function list(scope,allowedSourceIds) {
  if(!scope||!scopes.slice(0,-1).every(k=>uuid.test(scope[k]??'')))throw new Error('invalid gallery');
  if(!Array.isArray(allowedSourceIds)||allowedSourceIds.length>100||!allowedSourceIds.every(v=>uuid.test(v)))throw new Error('invalid gallery membership');
  const prefix=directory(scope);
  const allowed=new Set(allowedSourceIds);
  const found=await store.list(prefix,201);
  if(!Array.isArray(found)||found.length>200)throw new Error('private gallery needs support');
  return found.flatMap(k=>{
   if(typeof k!=='string'||!k.startsWith(prefix))return [];
   const m=k.slice(prefix.length).match(/^([a-f0-9-]{36})\/(virtually-staged|ai-edited)\.jpg$/);
   return m&&allowed.has(m[1])?[{sourceId:m[1],mode:m[2]==='virtually-staged'?'stage':'declutter'}]:[];
  });
 }
 return {issue,isRoomReference,save,read,list};
}
