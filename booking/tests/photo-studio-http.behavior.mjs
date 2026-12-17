import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {createHash, randomBytes, randomUUID} from "node:crypto";
import {Readable} from "node:stream";
import finals from "../lib/media/finals/application.ts";
import keys from "../lib/media/storage/keys.ts";
const {currentFinalsDto, finalObjectResponse} = finals;
const {buildDerivativeKey, buildPackageKey} = keys;
import http from "../lib/media/photo-studio/http.ts";
import options from "../lib/media/photo-studio/options.ts";
const {createPhotoStudioHandler} = http;

const id = "b7bf2fce-1e48-4fe3-8a6d-0ff3e4443200", bookingId = "2ebda44d-cd63-4a4e-aac8-db8859070e40";
const url = "https://local.test/api/portal/photo-studio/" + id;
const owner = {userId: id, organizationId: id};
const raw = await sharp({create:{width:640,height:480,channels:3,background:"#b1b1b1"}}).jpeg().toBuffer();
const defaults = {source:{jpeg:raw.toString("base64")},style:null,instruction:"",mode:"declutter",confirmed:true};
const post = (body = defaults, origin = "https://local.test", requestId = randomUUID()) => new Request(url, {
  method:"POST", headers:{"content-type":"application/json",origin,"X-Listing-Studio-Request":requestId}, body:JSON.stringify(body),
});
function harness(overrides = {}) {
  const calls = [];
  const handler = createPhotoStudioHandler({
    sameOrigin: async request => request.headers.get("origin") === new URL(url).origin,
    authorize: async property => {calls.push("authorize"); return property === id ? owner : null;},
    readGallery: async (_actor, property, source) => {calls.push("gallery"); return property === id && source.bookingId === bookingId && source.imageId === id ? {response:new Response(raw),isCurrent:async()=>true} : null;},
    getEditor: async () => {
      calls.push("provider");
      return async (bytes, text) => {
        calls.push("render"); assert.match(text, /Preserve the exact framing/);
        assert.equal((await sharp(bytes).metadata()).format, "jpeg"); return raw;
      };
    },
    reserve: async () => {calls.push("reserve"); return "ok";},
    ...overrides,
  });
  return {handler,calls};
}

test("authorized selected gallery image traverses reserve and mock render, returning embedded disclosure", async () => {
  const {handler,calls} = harness();
  const response = await handler(post({...defaults,source:{bookingId,imageId:id},mode:"stage",style:"Scandinavian"}),id);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  assert.equal(response.headers.get("X-Photo-Disclosure"),"virtually staged");
  const jpeg = Buffer.from(await response.arrayBuffer());
  assert.equal((await sharp(jpeg).metadata()).format, "jpeg");
  const crop = {left:500,top:447,width:130,height:23};
  const region = await sharp(jpeg).extract(crop).raw().toBuffer();
  assert.ok(region.some(v => v < 120), "watermark has a dark backing");
  assert.ok(region.some(v => v > 210), "watermark includes white lettering");
  assert.deepEqual(calls,["authorize","gallery","provider","reserve","render"]);
});

test("authorized upload gives separate AI-edited JPEG; follow-up also works with a prior preview", async () => {
  const {handler,calls} = harness();
  const initial = await handler(post(),id);
  assert.equal(initial.status,200);
  assert.equal(initial.headers.get("X-Photo-Disclosure"),"AI edited");
  const prior = Buffer.from(await initial.arrayBuffer()).toString("base64");
  const refined = await handler(post({...defaults, mode:"custom", instruction:"Actually leave the plant.", source:{jpeg:prior}}),id);
  assert.equal(refined.status,200);
  assert.deepEqual(calls,["authorize","provider","reserve","render","authorize","provider","reserve","render"]);
});

test("cross-origin, non-owned property, wrong gallery and arbitrary URL never render", async () => {
  const {handler,calls} = harness();
  assert.equal((await handler(post(defaults,"https://another.test"),id)).status,403);
  assert.equal((await handler(post(),bookingId)).status,404);
  assert.equal((await handler(post({...defaults,source:{bookingId:id,imageId:id}}),id)).status,404);
  assert.equal((await handler(post({...defaults,source:{url:"https://another.test/photo.jpg"}}),id)).status,400);
  assert.deepEqual(calls,["authorize","authorize","gallery","authorize"]);
});

test("permission, valid JPEG bytes and an available quota are required", async () => {
  const {handler,calls} = harness({reserve:async () => "limited"});
  assert.equal((await handler(post({...defaults,confirmed:false}),id)).status,400);
  assert.equal((await handler(post({...defaults,source:{jpeg:Buffer.from("invalid").toString("base64")}}),id)).status,400);
  assert.equal((await handler(post({...defaults,source:{jpeg:Buffer.from([255,216,255,0]).toString("base64")}}),id)).status,422);
  assert.equal((await handler(post(),id)).status,429);
  assert.deepEqual(calls,["authorize","authorize","authorize","authorize","provider"]);
});

test("obvious framing mismatch returns a failure, not an edited export", async () => {
  const wrong = await sharp({create:{width:800,height:300,channels:3,background:"#b1b1b1"}}).jpeg().toBuffer();
  const {handler} = harness({getEditor:async () => async () => wrong});
  assert.equal((await handler(post(),id)).status,502);
});


test("all three presets each reserve one credit per render and return separate labeled JPEGs", async () => {
  const {handler, calls} = harness({getEditor: async () => async (_bytes, prompt) => {
    calls.push(prompt);
    return raw;
  }});
  for (const [mode, style, disclosure, prompt] of [
    ["declutter", null, "AI edited", /Remove only movable clutter/],
    ["stage", "Scandinavian", "virtually staged", /Virtually furnish an empty room/],
    ["twilight", null, "digitally altered twilight", /Change only the apparent time of day/],
    ["twilight", null, "digitally altered twilight", /do not use darkness to conceal/],
  ]) {
    const response = await handler(post({...defaults, mode, style}),id);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("X-Listing-Studio-Credits-Used"),"1");
    assert.equal(response.headers.get("X-Photo-Disclosure"),disclosure);
    assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format,"jpeg");
    assert.match(calls.at(-1),prompt);
  }
  assert.equal(calls.filter(item => item === "reserve").length,4);
});

test("specific removal directions do not change the Declutter disclosure", async () => {
  const {handler} = harness({getEditor: async () => async (_bytes, prompt) => {
    assert.match(prompt, /Do not add furnishings/);
    assert.match(prompt, /Remove only the two cardboard boxes/);
    return raw;
  }});
  const response = await handler(post({...defaults, mode: "declutter", instruction: "Remove only the two cardboard boxes."}), id);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Photo-Disclosure"), "AI edited");
  assert.match(response.headers.get("Content-Disposition"), /ai-edited\.jpg/);
  assert.equal(response.headers.get("X-Listing-Studio-Credits-Used"), "1");
});


test("request to remove a hydro tower is blocked before provider lookup or credit reservation", async () => {
  const {handler,calls} = harness();
  const result = await handler(post({...defaults, mode:"custom", instruction:"Remove the hydro tower outside the window."}),id);
  assert.equal(result.status,422);
  assert.match((await result.json()).error,/No credit was used/);
  assert.deepEqual(calls,["authorize"]);
  const allowed = await handler(post({...defaults,instruction:"Remove the two moving boxes. Keep the window view."}),id);
  assert.equal(allowed.status,200);
  assert.deepEqual(calls,["authorize","authorize","provider","reserve","render"]);
});

test("client rollout accepts only approved gallery photos and fixed photo presets", async () => {
  const {handler,calls}=harness({galleryPresetsOnly:()=>true,claimRequest:async()=>"ok"});
  const gallery={bookingId,imageId:id};
  for (const payload of [defaults,{...defaults,source:gallery,mode:"custom",instruction:"Remove a box."},{...defaults,source:gallery,mode:"twilight"},{...defaults,source:gallery,instruction:"Remove a box."}]) {
    assert.equal((await handler(post(payload),id)).status,422);
  }
  assert.deepEqual(calls,["authorize","authorize","authorize","authorize"]);
  const accepted=await handler(post({...defaults,source:gallery,mode:"stage",style:"Scandinavian"}),id);
  assert.equal(accepted.status,200);
  assert.deepEqual(calls.slice(4),["authorize","gallery","provider","reserve","render"]);
});

test("complete gallery passes exact large delivery photo by reference, leaves original and ZIPs alone, and only charges once for a repeated submission", async () => {
  const large = await sharp(randomBytes(2700*2100*3), {raw:{width:2700,height:2100,channels:3}})
    .jpeg({quality:100,chromaSubsampling:"4:4:4"}).toBuffer();
  assert.ok(large.length > 8_000_000, "fixture exceeds default hosting body limit");
  const hashOf=bytes=>createHash("sha256").update(bytes).digest("hex");
  const legacy = "00000000-0000-0000-0000-000000000001";
  const identity={actorId:id,operator:false,scope:{organizationId:legacy,bookingId,propertyId:id}};
  const imageId=randomUUID(), smallId=randomUUID(), releaseId=randomUUID();
  const store=new Map();
  function row(image){
    const sha=hashOf(image), key=buildDerivativeKey(legacy,randomUUID(),1,sha,"jpg");
    store.set(key,image);
    return {object_key:key,sha256:"\\x"+sha,byte_size:image.length,bucket_name:"private-fixtures"};
  }
  const bigRow=row(large);
  const mls={id:randomUUID(),package_type:"mls_zip",
    object_key:buildPackageKey(legacy,releaseId,"mls_zip",hashOf(raw))};
  const full={id:randomUUID(),package_type:"full_res_zip",
    object_key:buildPackageKey(legacy,releaseId,"full_res_zip",hashOf(raw))};
  const state={complete:true,release:{id:releaseId,revision_number:2,state:"approved"},items:[
    {id:smallId,derivative:row(raw)},{id:imageId,derivative:bigRow}],packages:[mls,full]};
  const oldState=JSON.stringify(state);
  const gallery=currentFinalsDto(state,identity).gallery;
  assert.equal(gallery.items.length,2);
  assert.equal(gallery.downloads.length,2);
  const readKeys=[], claims=new Set();
  const storage={
    location:()=>({bucket:"private-fixtures"}),
    async getVerified(key){
      readKeys.push(key);
      const bytes=store.get(key);
      assert.ok(bytes);
      const chunks=Array.from({length:Math.ceil(bytes.length/65_536)},(_,i)=>bytes.subarray(i*65_536,(i+1)*65_536));
      return {bytes:bytes.length,sha256:hashOf(bytes),body:Readable.from(chunks)};
    },
  };
  const {handler,calls}=harness({galleryPresetsOnly:()=>true,
    readGallery:async (_actor, _prop, selection) => {
      assert.equal(selection.bookingId,bookingId);
      const response=await finalObjectResponse({storage},identity,state,new URLSearchParams({image:selection.imageId}));
      return {response,isCurrent:async()=>state.complete&&state.release.id===releaseId};
    },
    claimRequest:async (_actor, key) => {
      if(claims.has(key))return "duplicate";
      claims.add(key);return "ok";
    },
    getEditor:async ()=>async (input)=>{
      calls.push("render");
      assert.equal(hashOf(input),hashOf(await sharp(large).rotate().resize({width:2048,height:2048,fit:"inside",withoutEnlargement:true}).jpeg({quality:89}).toBuffer()));
      return input;
    },
  });
  const useId=randomUUID(), payload={...defaults,source:{bookingId,imageId}};
  const first=post(payload,undefined,useId), second=post(payload,undefined,useId);
  assert.ok(JSON.stringify(payload).length<300,"request sends an ID, not image bytes");
  const responses=await Promise.all([handler(first,id),handler(second,id)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const result=responses.find(r=>r.ok);
  assert.equal(result.headers.get("X-Photo-Disclosure"),"AI edited");
  assert.equal(result.headers.get("X-Listing-Studio-Credits-Used"),"1");
  assert.equal((await sharp(Buffer.from(await result.arrayBuffer())).metadata()).format,"jpeg");
  assert.equal(calls.filter(c=>c==="reserve").length,1);
  assert.equal(calls.filter(c=>c==="render").length,1);
  assert.deepEqual(readKeys,[bigRow.object_key,bigRow.object_key]);
  assert.equal(JSON.stringify(state),oldState);
  assert.equal(hashOf(store.get(bigRow.object_key)),hashOf(large));
});

test("lost provider response does not permit a second charge when the same submission is replayed", async () => {
  const claims=new Set(), requestId=randomUUID();
  const {handler,calls}=harness({galleryPresetsOnly:()=>true,claimRequest:async (_owner,key)=>{
    if(claims.has(key))return "duplicate";
    claims.add(key);return "ok";
  },getEditor:async()=>async()=>{throw new Error("simulated timeout");}});
  const payload={...defaults,source:{bookingId,imageId:id}};
  assert.equal((await handler(post(payload,undefined,requestId),id)).status,502);
  assert.equal((await handler(post(payload,undefined,requestId),id)).status,409);
  assert.equal(calls.filter(c=>c==="reserve").length,1);
});

test("private angle matching edits the second angle using the approved first angle as a reference, one credit", async () => {
  const reference = await sharp({create:{width:480,height:360,channels:3,background:"#9d6e37"}}).jpeg().toBuffer();
  const {handler,calls}=harness({
    matchAnglesEnabled:()=>true,
    getEditor:async()=>async(target,prompt,referenceBytes)=>{
      assert.deepEqual([...(await sharp(target).resize(1,1).raw().toBuffer())],[177,177,177]);
      const [r,g,b]=await sharp(referenceBytes).resize(1,1).raw().toBuffer();
      assert.ok(r>g && g>b);
      assert.match(prompt,/Stage Image 1 only|stage Image 1 only/);
      assert.match(prompt,/floor plane and vanishing lines/);
      assert.match(prompt,/Never copy architecture/);
      return raw;
    }
  });
  const response=await handler(post({...defaults,mode:"stage",style:"Warm modern",referenceJpeg:reference.toString("base64"),source:{bookingId,imageId:id}}),id);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("X-Photo-Disclosure"),"virtually staged");
  assert.equal(response.headers.get("X-Listing-Studio-Credits-Used"),"1");
  assert.deepEqual(calls,["authorize","gallery","reserve"]);
});

test("angle references are rejected before reading or spending outside isolated preview and for non-staging requests", async () => {
  const reference = await sharp({create:{width:64,height:64,channels:3,background:"#9d6e37"}}).jpeg().toBuffer();
  const payload={...defaults,mode:"stage",style:"Warm modern",referenceJpeg:reference.toString("base64"),source:{bookingId,imageId:id}};
  for (const overrides of [{}, {matchAnglesEnabled:()=>true,galleryPresetsOnly:()=>true}]) {
    const {handler,calls}=harness(overrides);
    assert.equal((await handler(post(payload),id)).status,422);
    assert.deepEqual(calls,["authorize"]);
  }
  const {handler,calls}=harness({matchAnglesEnabled:()=>true});
  assert.equal((await handler(post({...payload,mode:"declutter",style:null}),id)).status,400);
  assert.equal((await handler(post({...payload,referenceJpeg:"bad"}),id)).status,400);
  assert.equal((await handler(post({...payload,instruction:"Move the window."}),id)).status,400);
  assert.deepEqual(calls,["authorize","authorize","authorize"]);
});

test("same-room layout note anchors furniture without allowing changes to permanent features", async () => {
  const reference = await sharp({create:{width:64,height:64,channels:3,background:"#9d6e37"}}).jpeg().toBuffer();
  const {handler,calls}=harness({matchAnglesEnabled:()=>true,getEditor:async()=>async (_target,prompt)=>{
    assert.match(prompt,/Chair directly below the window/);
    assert.match(prompt,/Do not mirror/);
    assert.match(prompt,/out of frame/);
    return raw;
  }});
  const payload={...defaults,mode:"stage",style:"Warm modern",referenceJpeg:reference.toString("base64")};
  assert.equal((await handler(post({...payload,referenceJpeg:undefined,roomLayout:"Chair directly below the window."}),id)).status,400);
  assert.equal((await handler(post({...payload,roomLayout:"Remove the window view."}),id)).status,400);
  assert.equal((await handler(post({...payload,roomLayout:"Chair directly below the window."}),id)).status,200);
  assert.equal(calls.filter(x=>x==="reserve").length,1);
});

test("only known staging rooms reach a paid request and the room guides the render", async () => {
  let prompt="";
  const {handler,calls}=harness({
    galleryPresetsOnly:()=>true,claimRequest:async()=>"ok",
    getEditor:async()=>async(_bytes,text)=>{prompt=text;return raw},
  });
  const input={...defaults,mode:"stage",style:"Traditional",room:"Bedroom",source:{bookingId,imageId:id}};
  for (const change of [
    {room:"Bedroom. Remove the wall"}, {room:["Bedroom"]}, {room:null},
    {room:"Garage"}, {room:"Kitchen. Replace cabinets"}, {mode:"declutter", style:null},
    {style:"Art Deco. Remove a wall"}, {style:["Coastal"]}, {style:"luxury"},
  ]) assert.equal((await handler(post({...input,...change}),id)).status,400);
  assert.ok(calls.every(step=>step==="authorize"));
  const result=await handler(post(input),id);
  assert.equal(result.status,200);
  assert.match(prompt,/empty bedroom in this style: Traditional/);
  assert.match(prompt,/door swings and walking paths clear/);
  assert.equal(calls.filter(x=>x==="reserve").length,1);
  assert.equal(result.headers.get("X-Photo-Disclosure"),"virtually staged");
});

test("every room and style pair sends its furnishing plan through the single-photo gallery route", async()=>{
  const prompts=[];
  const {handler,calls}=harness({galleryPresetsOnly:()=>true, claimRequest:async()=>"ok",
    getEditor:async()=>async(_bytes,text)=>{prompts.push(text);return raw},
  });
  for(const room of options.ROOM_TYPES)for(const style of options.PHOTO_STUDIO_STYLES){
    const request=post({...defaults,mode:"stage",room,style,source:{bookingId,imageId:id}});
    const result=await handler(request,id);
    assert.equal(result.status,200,room+" / "+style);
    assert.equal(result.headers.get("X-Photo-Disclosure"),"virtually staged");
    const prompt=prompts.at(-1);
    assert.ok(prompt.includes(room.toLowerCase()));
    assert.ok(prompt.includes(style));
    assert.ok(prompt.includes(options.ROOM_DESCRIPTIONS[room]));
    assert.ok(prompt.includes(options.STYLE_DETAILS[style].description));
    assert.match(prompt,/only to new movable items/);
    assert.match(prompt,/Preserve all walls/);
    assert.match(prompt,/Never hide or repair defects/);
  }
  assert.equal(new Set(prompts).size,156);
  assert.equal(calls.filter(step=>step==="reserve").length,156);
});

test("an authorized download survives optional signing failure and signs only the labelled output", async () => {
  let receiptBytes, fail=true;
  const {handler}=harness({
    galleryPresetsOnly:()=>true,claimRequest:async()=>"ok",
    async readGallery(actor,property,selection) {
      assert.equal(actor.userId,owner.userId);
      assert.equal(property,id);
      assert.deepEqual(selection,{bookingId,imageId:id});
      return {response:new Response(raw),isCurrent:async()=>true,issueReceipt(bytes,label){
        if(fail)throw new Error("store offline");
        assert.equal(label,"virtually staged");
        receiptBytes=bytes;
        return "test-receipt";
      }};
    },
  });
  const input={...defaults,mode:"stage",room:"Dining room",style:"Contemporary",source:{bookingId,imageId:id}};
  const offline=await handler(post(input),id);
  assert.equal(offline.status,200);
  assert.equal(offline.headers.get("X-Listing-Studio-Receipt"),null);
  fail=false;
  const online=await handler(post(input),id);
  assert.equal(online.headers.get("X-Listing-Studio-Receipt"),"test-receipt");
  assert.deepEqual(Buffer.from(await online.arrayBuffer()),receiptBytes);
  assert.notDeepEqual(receiptBytes,raw);
});
