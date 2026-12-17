import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fixtureStore} from './helpers/gallery-copy-fixture-store.mjs';
import {createGalleryCopies,sha,MAX_BYTES} from '../lib/media/photo-studio/gallery-copy.mjs';
import {galleryCopiesRoute} from '../lib/media/photo-studio/gallery-http.mjs';
const {default:sharp}=await import('sharp');
const jpeg=(background)=>sharp({create:{width:128,height:96,channels:3,background}}).jpeg().toBuffer();
const original=await jpeg('#453721'),staged=await jpeg('#745921');
const secret=Buffer.alloc(48,34);
const ORIGIN='https://synthetic.example.invalid';
async function setup(t) {
 const root=await mkdtemp(join(tmpdir(),'gallery-copy-private-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const scope=Object.fromEntries(['organizationId','propertyId','bookingId','releaseId','sourceId','actorId'].map(k=>[k,randomUUID()]));
 const sessionId=randomUUID();
 const context={scope,sessionId};
 const cfg={context,time:100};
 const make=()=>createGalleryCopies({secret,store:fixtureStore(root),now:()=>cfg.time});
 const copies=make();
 const makeRoute=(saved=make())=>galleryCopiesRoute({copies:saved,
   sameOrigin:async r=>r.headers.get('Origin')===ORIGIN,
   resolveScope:async(_r,params)=>['bookingId','propertyId','sourceId'].every(k=>params[k]===cfg.context?.scope?.[k])?cfg.context:null,
 });
 const call=(route,{method='POST',mode='stage',token,body=staged,origin=ORIGIN,reviewed='yes',extra={},params={}}={})=>
   route(new Request(ORIGIN+'/copies',{method,headers:{...(method==='POST'&&{'Content-Type':'image/jpeg','X-Listing-Studio-Receipt':token??'','X-Listing-Studio-Reviewed':reviewed}),Origin:origin,...extra},...(method==='POST'&&{body})}),{...scope,mode,...params});
 const issue=(data={})=>copies.issue({scope,sessionId,bytes:staged,label:'virtually staged',...data});
 return {root,scope,sessionId,cfg,make,makeRoute,call,issue};
}
test('saves disclosed edited sample, serves same bytes in a fresh session and reconstructed runtime, and leaves originals and deliveries unchanged',async t=>{
 const a=await setup(t);
 const fixtures=[['original.jpg',original],['cover.jpg',original],['high.zip',Buffer.from('fake high zip')],['mls.zip',Buffer.from('fake mls zip')],['public-tour.json',Buffer.from('{}')]];
 await Promise.all(fixtures.map(([n,b])=>writeFile(join(a.root,n),b)));
 const result=await a.call(a.makeRoute(),{token:a.issue()});
 assert.equal(result.status,200);assert.match((await result.json()).message,/original and download packages are unchanged/);
 a.cfg.context={scope:a.scope,sessionId:randomUUID()};
 const out=await a.call(a.makeRoute(),{method:'GET'});
 assert.equal(out.status,200);assert.equal(out.headers.get('cache-control'),'private, no-store');assert.equal(out.headers.get('cross-origin-resource-policy'),'same-origin');
 assert.equal(out.headers.get('x-photo-disclosure'),'virtually staged');
 assert.equal(sha(Buffer.from(await out.arrayBuffer())),sha(staged));
 for(const [n,b] of fixtures)assert.deepEqual(await readFile(join(a.root,n)),b);
});
test('parallel repeat saves one durable file; different approved output cannot overwrite it',async t=>{
 const a=await setup(t), token=a.issue();
 const responses=await Promise.all(Array.from({length:8},()=>a.call(a.makeRoute(),{token})));
 assert.deepEqual(responses.map(r=>r.status),Array(8).fill(200));
 assert.equal((await a.call(a.makeRoute(),{token:a.issue({bytes:original}),body:original})).status,409);
 const files=(await readdir(a.root,{recursive:true})).filter(x=>x.endsWith('.jpg')||x.endsWith('.tmp'));
 assert.equal(files.length,1);
});
test('does not accept unchecked reviews, old sessions, mode switches, bytes changes, expired receipts or foreign origin',async t=>{
 const a=await setup(t),token=a.issue(),route=a.makeRoute();
 for (const [options,code] of [[{reviewed:'no'},400],[{mode:'declutter'},409],[{body:original},409],[{token:token.replace(/^./,'!')},409],[{origin:'https://other.example.invalid'},403],[{extra:{'content-length':String(MAX_BYTES+1)}},413]]){
  assert.equal((await a.call(route,{token,...options})).status,code);
 }
 a.cfg.context={scope:a.scope,sessionId:randomUUID()};
 assert.equal((await a.call(route,{token})).status,409);
 a.cfg.context={scope:a.scope,sessionId:a.sessionId};
 a.cfg.time+=600;
 assert.equal((await a.call(route,{token})).status,409);
 assert.equal((await a.call(route,{method:'GET'})).status,404);
});
test('cannot read via another owner or newer approved release and denies access after revocation',async t=>{
 const a=await setup(t), route=a.makeRoute(),token=a.issue();
 assert.equal((await a.call(route,{token})).status,200);
 for(const key of ['organizationId','actorId','releaseId']){
  a.cfg.context={scope:{...a.scope,[key]:randomUUID()},sessionId:a.sessionId};
  assert.equal((await a.call(route,{method:'GET'})).status,404);
  assert.equal((await a.call(route,{token})).status,409);
 }
 a.cfg.context=null;
 assert.equal((await a.call(route,{method:'GET'})).status,404);
});
test('shows only active gallery sources and keeps previous releases out of the gallery listing',async t=>{
 const a=await setup(t);
 assert.equal((await a.call(a.makeRoute(),{token:a.issue()})).status,200);
 const q=a.make(),{sourceId,...rest}=a.scope;
 assert.deepEqual(await q.list(rest,[sourceId]),[{sourceId,mode:'stage'}]);
 assert.deepEqual(await q.list(rest,[randomUUID()]),[]);
 assert.deepEqual(await q.list({...rest,releaseId:randomUUID()},[sourceId]),[]);
 assert.deepEqual(await q.list({...rest,actorId:randomUUID()},[sourceId]),[]);
});
