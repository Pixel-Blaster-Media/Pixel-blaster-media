import test from 'node:test';
import assert from 'node:assert/strict';
import {finalsRequestSameOrigin} from '../lib/security/finals-request-origin.ts';
import {signProductionProxyAttestation,PRODUCTION_PROXY_HEADERS} from '../lib/security/production-proxy-attestation.ts';
const canonical='https://pixel.example', upstream='booking-demo.vercel.app';
const secret='test-only-trusted-proxy-secret-longer-than-32';
const scope={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:canonical,BOOKING_PROXY_UPSTREAM_HOST:upstream,BOOKING_PROXY_SHARED_SECRET:secret};
const path='/api/photo-finals/00000001-0000-4000-8000-000000000000';
const req=(u,origin,other={})=>new Request(u,{method:'POST',headers:{...(origin?{Origin:origin}:{}),...other}});
test('same-origin posted action requires the exact canonical browser origin in production',async()=>{
 assert.equal(await finalsRequestSameOrigin(req(canonical+path,canonical),scope),true);
 assert.equal(await finalsRequestSameOrigin(req(canonical+path,null),scope),false);
 assert.equal(await finalsRequestSameOrigin(req(canonical+path,'https://unrelated.invalid'),scope),false);
 assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+path,'https://'+upstream),scope),false);
 for(const environment of [{},{VERCEL_ENV:'preview',NEXT_PUBLIC_APP_URL:canonical}]){
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+path,'https://'+upstream),environment),true);
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+path,canonical),environment),false);
 }
});
test('both Finals POST paths accept only existing authenticated production proxy authority',async()=>{
 for(const route of [path,path+'/resume']){
  const timestamp=String(Math.floor(Date.now()/1000));
  const signature=await signProductionProxyAttestation({timestamp,method:'POST',host:'pixel.example',pathAndQuery:route},secret);
  const forward={host:upstream,'x-forwarded-host':'pixel.example','x-forwarded-proto':'https'};
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+route,canonical,forward),scope),false);
  const signed={...forward,[PRODUCTION_PROXY_HEADERS.timestamp]:timestamp,[PRODUCTION_PROXY_HEADERS.host]:'pixel.example',[PRODUCTION_PROXY_HEADERS.signature]:signature};
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+route,canonical,signed),scope),true);
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+route+'?different=true',canonical,signed),scope),false);
  assert.equal(await finalsRequestSameOrigin(req('https://'+upstream+route,canonical,{...signed,'x-forwarded-host':'unrelated.invalid'}),scope),false);
 }
});
