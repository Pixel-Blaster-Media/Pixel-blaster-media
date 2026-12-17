import test from 'node:test';
import assert from 'node:assert/strict';
const path='../lib/media/finals/http.ts';
test('application RPC adapter refuses arbitrary RPC names',async()=>{
 const m=await import('../lib/media/finals/rpc-adapter.ts').catch(()=>null);assert.ok(m,'bounded application adapter required');
 let calls=0;const db=m.createFinalsApplicationDatabase({rpc(){calls++;return Promise.resolve({data:null,error:null});}});
 const rejected=await db.rpc('arbitrary_service_function',{});assert.ok(rejected.error);assert.equal(calls,0);
 const valid=await db.rpc('photo_finals_access',{});assert.equal(valid.error,null);assert.equal(calls,1);
});
test('JSON ingress rejects streamed overflow without waiting for cancellation',async()=>{
 const {boundedFinalsJson}=await import(path);
 const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(16385));},cancel(){return new Promise(()=>{});}});
 const request=new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'},body:stream,duplex:'half'});
 await Promise.race([assert.rejects(boundedFinalsJson(request)),new Promise((_,reject)=>setTimeout(()=>reject(new Error('cancellation stalled')),200))]);
});
test('HTTP boundary authenticates before bodies and fails closed without runtime',async()=>{
 const mod=await import(path).catch(()=>null);assert.ok(mod,'actual finals HTTP handler is required');
 let reads=0;
 const handler=mod.createFinalsHandler({authorize:async()=>null,runtime:async()=>{reads++;return null;}});
 const denied=await handler(new Request('http://localhost/api/photo-finals/x',{method:'POST',body:'not-json'}),'x');
 assert.equal(denied.status,401);assert.equal(reads,0);
 const disabled=mod.createFinalsHandler({authorize:async()=>({actorId:'x',scope:{},operator:true}),runtime:async()=>null});
 const response=await disabled(new Request('http://localhost/api/photo-finals/x'),'x');
 assert.equal(response.status,503);assert.equal((await response.json()).status,'disabled');
 assert.equal(response.headers.get('cache-control'),'private, no-store');
});
test('only the authenticated operator receives the configured upload destination',async()=>{
 const {createFinalsHandler}=await import(path);
 const id=n=>`0000000${n}-0000-4000-8000-000000000000`;
 const scope={organizationId:id(1),bookingId:id(2),propertyId:id(3)};
 const uploadDestination={origin:`https://private-finals-test.${'a'.repeat(32)}.r2.cloudflarestorage.com`,organizationId:scope.organizationId,temporary:false};
 const env={PHOTO_FINALS_ENABLED:'true',PHOTO_FINALS_ENVIRONMENT:'synthetic-local',NODE_ENV:'test',PHOTO_FINALS_SYNTHETIC_ACK:'isolated-no-network',PHOTO_FINALS_ALLOWED_SCOPES:JSON.stringify([scope])};
 const url='https://private.example/api/photo-finals/'+scope.bookingId;
 for(const operator of [true,false]){
  const rpc=async name=>({data:name==='photo_finals_current'?{complete:false,versions:[]}:true,error:null});
  const handler=createFinalsHandler({authorize:async()=>({actorId:id(4),scope,operator}),runtime:async()=>({env,db:{rpc},uploadDestination})});
  const r=await handler(new Request(url),scope.bookingId);
  assert.equal(r.status,200);
  assert.deepEqual((await r.json()).uploadDestination,operator?uploadDestination:undefined);
 }
});

test('studio advisory is emitted only for an eligible operator with a complete gallery',async()=>{
 const {createFinalsHandler}=await import(path);
 const id=n=>`0000000${n}-0000-4000-8000-000000000000`;
 const scope={organizationId:id(1),bookingId:id(2),propertyId:id(3)};
 const env={PHOTO_FINALS_ENABLED:'true',PHOTO_FINALS_ENVIRONMENT:'synthetic-local',NODE_ENV:'test',PHOTO_FINALS_SYNTHETIC_ACK:'isolated-no-network',PHOTO_FINALS_ALLOWED_SCOPES:JSON.stringify([scope])};
 const active={status:'ready',id:id(5),state:'ready',revision_number:1};
 for(const [operator,complete,allow,expected,room] of [[true,true,true,true,true],[true,true,true,true,false],[false,true,true,false,true],[true,false,true,false,true],[true,true,false,false,true],[false,false,true,false,true],[false,true,false,false,true]]){
  const state={release:active,complete,versions:[],items:[{id:id(6)}],packages:[{id:id(7),package_type:'mls_zip'},{id:id(8),package_type:'full_res_zip'}]};
  let considered=0;
  const handler=createFinalsHandler({
    authorize:async()=>({actorId:id(4),scope,operator}),
    runtime:async()=>({env,db:{rpc:async name=>({data:name==='photo_finals_current'?state:true,error:null})}}),
    allowOperatorStudio:(identity)=>{considered++;assert.equal(identity.scope,scope);return allow;},
    allowRoom:()=>room,
  });
  const response=await handler(new Request('https://private.example/api/photo-finals/'+scope.bookingId),scope.bookingId);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.studioPropertyId,expected?scope.propertyId:undefined);
  assert.equal(result.roomEnabled,expected&&room?true:undefined);
  assert.equal(considered,!operator||!complete?0:1);
 }
});
