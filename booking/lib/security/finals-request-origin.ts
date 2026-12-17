import {configuredCanonicalOrigin} from './canonical-app-origin.ts';
import {verifyProductionProxyRequest} from './production-proxy-attestation.ts';

type Env=Readonly<Record<string,string|undefined>>;

/** Preview/local comparisons remain exact. Production browser requests use the
 * configured public origin; an internal upstream URL requires our existing
 * authenticated marketing proxy proof, not unauthenticated forwarded headers. */
export async function finalsRequestSameOrigin(request:Request,env:Env=process.env){
 const origin=request.headers.get('origin');
 if(!origin)return false;
 const incoming=new URL(request.url);
 if(env.VERCEL_ENV!=='production')return origin===incoming.origin;
 const canonical=configuredCanonicalOrigin(env);
 if(origin!==canonical.origin)return false;
 if(incoming.origin===canonical.origin)return true;
 return verifyProductionProxyRequest(request,env.BOOKING_PROXY_SHARED_SECRET,{
  canonicalHost:canonical.hostname,
  productionProxyHost:env.BOOKING_PROXY_UPSTREAM_HOST??env.VERCEL_PROJECT_PRODUCTION_URL,
 });
}
