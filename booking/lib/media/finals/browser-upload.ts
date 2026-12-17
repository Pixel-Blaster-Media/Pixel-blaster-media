import {isMediaOrganizationId} from '../organization-id.ts';

export type FinalsUploadDestination={origin:string;organizationId:string;temporary:boolean};
const hostedOrigin=/^https:\/\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const authorHeaders=['content-type','if-none-match','x-amz-checksum-sha256','x-amz-meta-sha256'];
const signedHeaders=['content-length','content-type','host','if-none-match','x-amz-checksum-sha256','x-amz-meta-sha256'].join(';');
const queryKeys=['X-Amz-Algorithm','X-Amz-Content-Sha256','X-Amz-Credential','X-Amz-Date','X-Amz-Expires','X-Amz-Signature','X-Amz-SignedHeaders','X-Amz-Security-Token','x-id'];

function dateFromSigningTime(text:string|null){
 if(!text||!/^\d{8}T\d{6}Z$/.test(text))return NaN;
 const iso=text.slice(0,4)+'-'+text.slice(4,6)+'-'+text.slice(6,8)+'T'+text.slice(9,11)+':'+text.slice(11,13)+':'+text.slice(13,15)+'.000Z';
 const t=Date.parse(iso);return Number.isFinite(t)&&new Date(t).toISOString()===iso?t:NaN;
}

/** The destination comes independently from authenticated operator status, not the URL receipt.
 * This is a browser egress check, not signature verification or proof of acceptance. */
export function validateHostedFinalsPut(destination:FinalsUploadDestination|undefined,input:unknown,jobId:unknown,sha256:string,now=Date.now()){
 if(!destination||!hostedOrigin.test(destination.origin)||!isMediaOrganizationId(destination.organizationId)||typeof destination.temporary!=='boolean'||
    typeof jobId!=='string'||!uuid.test(jobId)||!/^[a-f0-9]{64}$/.test(sha256)||!Number.isFinite(now))return null;
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 const {url,headers,expiresAt}=input as {url?:unknown;headers?:unknown;expiresAt?:unknown};
 if(typeof url!=='string'||url.length>16384||url.includes('#')||typeof expiresAt!=='string'||!headers||typeof headers!=='object'||Array.isArray(headers))return null;
 try{
  const u=new URL(url);
  if(u.origin!==destination.origin||u.username||u.password||!url.startsWith(destination.origin+'/')||u.href!==url)return null;
  const prefix=`/quarantine/${destination.organizationId}/${jobId}/`;
  if(!u.pathname.startsWith(prefix)||!uuid.test(u.pathname.slice(prefix.length)))return null;
  const q=u.searchParams,keys=[...q.keys()];
  if(new Set(keys).size!==keys.length||keys.some(key=>!queryKeys.includes(key)))return null;
  const token=q.get('X-Amz-Security-Token');
  if(destination.temporary!==Boolean(token)||(!destination.temporary&&q.has('X-Amz-Security-Token'))||
     (token!==null&&!/^[\x21-\x7e]{16,8192}$/.test(token)))return null;
  const created=dateFromSigningTime(q.get('X-Amz-Date')),duration=q.get('X-Amz-Expires')??'',expires=Date.parse(expiresAt);
  if(!Number.isFinite(created)||!Number.isFinite(expires)||expiresAt!==new Date(expires).toISOString()||
     !/^(?:[1-9]|[1-5][0-9]|60)$/.test(duration)||created+Number(duration)*1000!==expires||expires<=now||created>now+15000)return null;
  if(q.get('X-Amz-Algorithm')!=='AWS4-HMAC-SHA256'||q.get('X-Amz-Content-Sha256')!=='UNSIGNED-PAYLOAD'||
     !/^[a-f0-9]{64}$/.test(q.get('X-Amz-Signature')??'')||q.get('X-Amz-SignedHeaders')!==signedHeaders||
     !new RegExp('^[a-f0-9]{32}/'+q.get('X-Amz-Date')!.slice(0,8)+'/auto/s3/aws4_request$').test(q.get('X-Amz-Credential')??'')||
     (q.has('x-id')&&q.get('x-id')!=='PutObject'))return null;
  const h=headers as Record<string,unknown>;
  if(Object.keys(h).sort().join(';')!==authorHeaders.join(';'))return null;
  const checksum=btoa(String.fromCharCode(...sha256.match(/../g)!.map(byte=>parseInt(byte,16))));
  if(h['content-type']!=='image/jpeg'||h['if-none-match']!=='*'||h['x-amz-checksum-sha256']!==checksum||h['x-amz-meta-sha256']!==sha256)return null;
  return {url:u,headers:{'content-type':'image/jpeg','if-none-match':'*','x-amz-checksum-sha256':checksum,'x-amz-meta-sha256':sha256}};
 }catch{return null;}
}
