import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes, randomUUID} from "node:crypto";
import sharp from "sharp";
import room from "../lib/media/photo-studio/room.ts";
import core from "../lib/media/photo-studio/core.ts";
import options from "../lib/media/photo-studio/options.ts";
import {createGalleryCopies, sha} from "../lib/media/photo-studio/gallery-copy.mjs";

const uid = () => randomUUID();
const origin = "https://studio.test";
const ids = Array.from({length: 6}, uid);
const scope = {propertyId: uid(), bookingId: uid(), releaseId: uid(), actorId: uid(), organizationId: uid()};
const images = await Promise.all(ids.map((_, i) => sharp({
  create:{width:480, height:320, channels:3, background:{r:150,g:100,b:i * 40}},
}).jpeg().toBuffer()));
function setup(preset={}) {
  const state = {enabled:true, gallery:true, now:2000, scope, sessionId:uid(), ids, spent:0, reads:0, calls:[],
    claims:new Set(), storage:new Map(), quota:"ok", source:true,minimums:[]};
  const copies = createGalleryCopies({secret:randomBytes(32), now:()=>state.now, store:{
    async putIfAbsent(key,data){if(state.storage.has(key))return "exists";state.storage.set(key,data);return "written"},
    async read(key){return state.storage.get(key)}, async list(){return [...state.storage.keys()]},
  }});
  const stage = room.createStageRoomHandler({
    enabled:()=>state.enabled, sameOrigin:async r=>r.headers.get("origin")===origin, copies:()=>copies,
    resolveGallery:async()=>state.gallery?{scope:state.scope,sessionId:state.sessionId,sourceIds:state.ids,
      async readSource(id){state.reads++;if(state.withdrawOnRead)state.gallery=false;return state.source?new Response(images[ids.indexOf(id)]):null}}:null,
    claim:async(_,id)=>{
      assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      if(state.claims.has(id))return "duplicate";
      state.claims.add(id);return "ok";
    },
    reserve:async(_,minimum)=>{state.minimums.push(minimum);if(state.quota==="ok")state.spent++;return state.quota;},
    editor:async()=>state.offline?null:async(jpeg,prompt,reference)=>{
      state.calls.push({jpeg,prompt,reference});
      if(state.fail)throw new Error("provider error");
      if(state.changed)state.scope={...scope,releaseId:uid()};
      return jpeg;
    },
  });
  const start = {confirmed:true,room:"Living room",style:"Warm modern",ids:ids.slice(0,5),imageId:ids[0],batchId:uid(),bookingId:scope.bookingId,...preset};
  const run = (input=start,from=origin,property=scope.propertyId) => stage(new Request(origin+"/room", {
    method:"POST",headers:{origin:from,"Content-Type":"application/json","X-Listing-Studio-Request":uid()},body:JSON.stringify(input),
  }),property);
  async function reference(){
    const r = await run();
    assert.equal(r.status,200);
    assert.equal(r.headers.get("X-Photo-Disclosure"),"virtually staged");
    assert.equal(r.headers.get("Cache-Control"),"private, no-store");
    return {...start,reviewed:true,imageId:ids[1],referenceJpeg:Buffer.from(await r.arrayBuffer()).toString("base64"),
      receipt:r.headers.get("X-Listing-Studio-Receipt")};
  }
  return {state, start, run, reference, copies};
}

test("all 156 room and style pairs retain their safeguards, approval and reference across angles",async()=>{
  const checks={
    "Living room": /fireplace clearances/,
    "Bedroom": /access to closets and exits/,
    "Dining room": /circulation space around the table/,
    "Home office": /built-in cabinetry or wiring/,
    "Family room": /media wiring/,
    "Nursery": /firm, flat mattress and fitted sheet.*No loose bedding/,
    "Kids’ bedroom": /Avoid raised beds/,
    "Basement / rec room": /egress windows, stairs, panels and utility access/,
    "Kitchen": /Preserve all cabinets, countertops, appliances.*Never add an island/,
    "Patio / backyard": /Preserve the landscaping.*Do not add paving/,
    "Condo / open concept": /living and dining zones.*Never add partitions/,
    "Home gym": /actual ceiling height.*permanent flooring/,
    "Luxury primary bedroom": /access to closets and the ensuite/,
  };
  assert.deepEqual([...options.ROOM_TYPES],Object.keys(checks));
  assert.deepEqual([...options.PHOTO_STUDIO_STYLES],[
    "Warm modern","Scandinavian","Contemporary","Traditional","Modern luxury","Mid-century modern",
    "Coastal","Japandi","Modern farmhouse","Industrial","Bohemian","Art Deco",
  ]);
  assert.equal(new Set(options.PHOTO_STUDIO_STYLES.map(s=>options.STYLE_DETAILS[s].description)).size,12);
  for(const room of options.ROOM_TYPES)for(const style of options.PHOTO_STUDIO_STYLES){
    const {reference,run,state}=setup({room,style,ids:ids.slice(0,3)});
    const match=await reference();
    const other=room==="Kitchen"?"Home gym":"Kitchen";
    assert.equal((await run({...match,room:other})).status,409);
    assert.equal((await run({...match,style:style==="Industrial"?"Coastal":"Industrial"})).status,409);
    assert.equal(state.spent,1);
    for(const imageId of match.ids.slice(1)){
      const result=await run({...match,imageId});
      assert.equal(result.status,200,room+" / "+style);
      assert.equal(result.headers.get("X-Photo-Disclosure"),"virtually staged");
    }
    assert.equal(state.spent,3);
    for(const [i,call] of state.calls.entries()){
      assert.match(call.prompt,checks[room]);
      assert.ok(call.prompt.includes(room.toLowerCase()));
      assert.ok(call.prompt.includes(style));
      assert.equal(call.prompt.includes(options.ROOM_DESCRIPTIONS[room]),i===0);
      assert.equal(call.prompt.includes(options.STYLE_DETAILS[style].description),i===0);
      if(i){
        assert.match(call.prompt,/Do not introduce new items/);
        assert.match(call.prompt,/exact silhouettes, fabrics and colours/);
        assert.deepEqual(call.reference,Buffer.from(match.referenceJpeg,"base64"));
      }
    }
  }
});

test("five gallery views use one identical reviewed first frame and separate signed, labelled saves",async()=>{
  const {state, run, reference, copies} = setup();
  const match = await reference();
  const first = Buffer.from(match.referenceJpeg,"base64");
  assert.equal(state.calls[0].reference,undefined);
  assert.match(state.calls[0].prompt,/empty living room.*Warm modern/);
  assert.notEqual(sha(first),sha(state.calls[0].jpeg));
  const saves=[[first,match.receipt]];
  for(const imageId of match.ids.slice(1)){
    const r=await run({...match,imageId});
    assert.equal(r.status,200);
    assert.equal(r.headers.get("X-Listing-Studio-Credits-Used"),"1");
    assert.equal(r.headers.get("X-Photo-Disclosure"),"virtually staged");
    const call=state.calls.at(-1);
    assert.deepEqual(call.jpeg,(await core.preparePhoto(images[ids.indexOf(imageId)])).data);
    assert.deepEqual(call.reference,first);
    assert.match(call.prompt,/same physical spot/);
    assert.match(call.prompt,/Never mirror/);
    saves.push([Buffer.from(await r.arrayBuffer()),r.headers.get("X-Listing-Studio-Receipt")]);
  }
  assert.equal(state.spent,5);
  assert.deepEqual(state.minimums,[5,1,1,1,1]);
  assert.equal(state.storage.size,0);
  for(const [i,[bytes,receipt]] of saves.entries()){
    const args={scope:{...scope,sourceId:ids[i]},bytes,sessionId:state.sessionId,receipt,expectedLabel:"virtually staged"};
    assert.equal((await copies.save({...args,reviewed:false})).kind,"not_reviewed");
    assert.equal((await copies.save({...args,reviewed:true,scope:{...scope,sourceId:ids[5]}})).kind,"invalid");
    assert.equal((await copies.save({...args,reviewed:true})).kind,"saved");
    assert.equal((await copies.save({...args,reviewed:true})).kind,"saved");
  }
  assert.equal(state.storage.size,5);
  assert.equal((await copies.list(scope,ids)).length,5);
});

test("gallery withdrawal while opening a photo cancels before any claim, render or reservation",async()=>{
  const {state,run}=setup();
  state.withdrawOnRead=true;
  const response=await run();
  assert.equal(response.status,409);
  assert.equal(response.headers.get("X-Listing-Studio-Credits-Used"),"0");
  assert.equal(state.claims.size+state.calls.length+state.minimums.length,0);
});

test("no claims on bad selections, missing permission, extra fields, forged uploads, cross-origin or disabled requests",async()=>{
  const {start,state,run}=setup();
  for(const bad of [{ids:ids.slice(0,2)},{ids},{ids:[ids[0],ids[1],ids[1]]},{ids:[ids[0],ids[1],uid()]},
    {imageId:ids[5]},{confirmed:false},{room:"garage"},{style:"luxury"},{imageId:ids[1]},
    {instruction:"move window"},{referenceJpeg:images[0].toString("base64")},{bookingId:uid()},{batchId:"bad"}]){
    assert.ok((await run({...start,...bad})).status>=400);
  }
  assert.equal((await run(start,"https://other.test")).status,403);
  assert.equal((await run(start,origin,uid())).status,404);
  state.gallery=false;assert.equal((await run()).status,404);
  state.enabled=false;state.gallery=true;assert.equal((await run()).status,404);
  assert.equal(state.reads+state.claims.size+state.spent,0);
});

test("matching fails closed on edited bytes, altered group, room, style, batch, ordinary single-photo receipt or missing review",async()=>{
  const {state,run,reference,copies}=setup();
  const match=await reference();
  const single=copies.issue({scope:{...scope,sourceId:ids[0]},sessionId:state.sessionId,bytes:Buffer.from(match.referenceJpeg,"base64"),label:"virtually staged"});
  for(const bad of [{reviewed:false},{confirmed:false},{imageId:ids[0]},{receipt:single},{receipt:match.receipt+"x"},
    {referenceJpeg:images[1].toString("base64")},{batchId:uid()},{room:"Bedroom"},{style:"Contemporary"},
    {ids:ids.slice(0,3)},{ids:[ids[4],ids[1],ids[0],ids[2],ids[3]]},{ids:[...ids.slice(0,4),ids[5]]}]){
    assert.ok((await run({...match,...bad})).status>=400);
  }
  assert.equal(state.spent,1);assert.equal(state.reads,1);assert.equal(state.claims.size,1);
});

test("credentials must still match this actor, tenant, session and current release, including after rendering",async()=>{
  const {state,run,reference}=setup();
  const match=await reference();
  for(const key of ["releaseId","organizationId","actorId","bookingId","propertyId"]){
    state.scope={...scope,[key]:uid()};
    assert.ok((await run(match)).status>=400);
  }
  state.scope=scope;state.ids=ids.slice(0,4);assert.equal((await run(match)).status,404);
  state.ids=ids;
  const session=state.sessionId;
  state.sessionId=uid();assert.equal((await run(match)).status,409);
  state.sessionId=session;state.now+=1800;
  assert.equal((await run(match)).status,409);assert.equal(state.spent,1);
  state.now-=1;state.changed=true;
  const changed=await run(match);
  assert.equal(changed.status,409);
  assert.equal(changed.headers.get("X-Listing-Studio-Receipt"),null);
  assert.equal(changed.headers.get("X-Listing-Studio-Credits-Used"),"1");
});

test("concurrent or repeated submissions cannot charge twice, even when the browser changes its request header",async()=>{
  const {run,reference,state}=setup();
  const match=await reference();
  assert.equal((await run()).status,409);
  const answers=await Promise.all([run(match),run(match)]);
  assert.deepEqual(answers.map(r=>r.status).sort(),[200,409]);
  assert.equal(state.calls.length,2);
  assert.equal(state.spent,2);
});

test("a failed render consumes exactly one slot and never becomes the next reference",async()=>{
  const {state,run,reference}=setup();
  const match=await reference();
  state.fail=true;
  const failure=await run(match);
  assert.equal(failure.status,502);assert.equal(failure.headers.get("X-Listing-Studio-Credits-Used"),"1");
  state.fail=false;assert.equal((await run(match)).status,409);
  assert.equal((await run({...match,imageId:ids[2]})).status,200);
  assert.deepEqual(state.calls[2].reference,Buffer.from(match.referenceJpeg,"base64"));
  assert.equal(state.spent,3);
});

test("missing sources, missing editor, quota errors and exhausted balances never call the provider",async()=>{
  for(const options of [{source:false},{offline:true},{quota:"unavailable"},{quota:"limited"}]){
    const {state,run,start}=setup();Object.assign(state,options);
    const r=await run({...start,ids:ids.slice(0,3)});
    assert.equal(r.status,options.quota==="limited"?429:options.source===false?404:503);
    assert.equal(state.spent,0);assert.equal(state.calls.length,0);
  }
});
