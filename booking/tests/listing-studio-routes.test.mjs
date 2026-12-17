// Route-level rehearsal. All network and identity boundaries are local doubles.
// Use the actual parsing, access checks, quota, JPEG handling, HMAC and storage keys.
import assert from "node:assert/strict";
import {test} from "node:test";
import {compileFunction} from "node:vm";
import {createRequire} from "node:module";
import {createHash, randomUUID} from "node:crypto";
import {Readable} from "node:stream";
import {build} from "esbuild";
import sharp from "sharp";
import {buildDerivativeKey} from "../lib/media/storage/keys.ts";

const driver = {
  "server-only": "",
  "@/lib/auth/current-user": "export const getCurrentUserResult = async () => fixture.identity",
  "@/lib/supabase/server": "export const getServerSupabase = async () => fixture.db; export const getServiceSupabase = () => fixture.service",
  "@/lib/media/finals/production": "export const createProductionFinalsRuntime = async () => fixture.runtime",
  "@smithy/node-http-handler": "export class NodeHttpHandler {}",
  "@aws-sdk/client-s3": `
    class Command { constructor(input) { this.input=input; } }
    export class PutObjectCommand extends Command {}
    export class GetObjectCommand extends Command {}
    export class ListObjectsV2Command extends Command {}
    export class S3Client {
      send(command) { return fixture.send(command.constructor.name,command.input); }
      destroy() {}
    }`,
};
const entry = "./app/api/portal/photo-studio/[propertyId]";
const app = await build({
  stdin: {resolveDir:process.cwd(),contents:`
    export * as single from "${entry}/route.ts";
    export * as room from "${entry}/room/route.ts";
    export * as copies from "${entry}/copies/route.ts";
    export * as stagingRequests from "${entry}/requests/route.ts";
    export * as credits from "${entry}/credits/route.ts";`},
  platform:"node", bundle:true, format:"cjs", write:false, external:["sharp"],
  plugins:[{name:"fictional-services",setup(build){
    build.onResolve({filter:/.*/},args=>Object.hasOwn(driver,args.path)?{path:args.path,namespace:"fake"}:undefined);
    build.onLoad({filter:/.*/,namespace:"fake"},args=>({contents:driver[args.path]}));
  }}],
});
const load = compileFunction(app.outputFiles[0].text,["module","require","process","fetch","fixture"]);
const origin="https://gallery.example.invalid";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const image=await sharp({create:{width:640,height:440,channels:3,background:"#cbb698"}}).jpeg().toBuffer();
const uid=randomUUID;
const company="00000000-0000-0000-0000-000000000001";
const owner=uid(), user=uid(), property=uid(), booking=uid();
const ids=Array.from({length:5},()=>uid());
const creditPrefix="listing-studio/pilot-v1/"+sha(company)+"/photo/";
const bucket="pb-listing-studio-pilot-quota";
const base=origin+"/api/portal/photo-studio/"+property;
const request=(path,init)=>new Request(base+path,init);
const params={params:Promise.resolve({propertyId:property})};

function setup(used=0) {
  const env={
    VERCEL_ENV:"production",NEXT_PUBLIC_APP_URL:origin,PHOTO_FINALS_ENABLED:"true",
    PHOTO_FINALS_ENVIRONMENT:"production",PHOTO_FINALS_PRODUCTION_ACK:"private-resources-schema-runtime-certified-v1",
    PHOTO_FINALS_R2_BUCKET:"fictional-originals",PHOTO_FINALS_R2_ACCESS_KEY_ID:"1".repeat(32),
    PHOTO_FINALS_R2_SECRET_ACCESS_KEY:"2".repeat(64),
    LISTING_STUDIO_CLIENT_PHOTOS:"true",LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID:"proj_fictional12345",
    LISTING_STUDIO_CLIENT_OPENAI_API_KEY:"example-only",LISTING_STUDIO_PILOT_USERS:company+":"+user,
    LISTING_STUDIO_APPROVED_GALLERY:[company,booking,property].join(":"),
    LISTING_STUDIO_R2_ACCOUNT_ID:"3".repeat(32),LISTING_STUDIO_R2_QUOTA_BUCKET:bucket,
    LISTING_STUDIO_R2_ACCESS_KEY_ID:"4".repeat(32),LISTING_STUDIO_R2_SECRET_ACCESS_KEY:"5".repeat(64),
    LISTING_STUDIO_QUOTA_ACK:"private-nonexpiring-atomic-r2-v1",LISTING_STUDIO_STAGE_ROOM:"true",
    LISTING_STUDIO_SAVE_COPIES:"true",LISTING_STUDIO_COPY_R2_BUCKET:"fictional-copies",
    LISTING_STUDIO_COPY_STORAGE_ACK:"dedicated-private-bucket-retention-verified-v1",
    LISTING_STUDIO_COPY_R2_ACCOUNT_ID:"6".repeat(32),LISTING_STUDIO_COPY_R2_ACCESS_KEY_ID:"7".repeat(32),
    LISTING_STUDIO_COPY_R2_SECRET_ACCESS_KEY:"8".repeat(64),LISTING_STUDIO_COPY_RECEIPT_KEY_HEX:"9".repeat(64),
  };
  const profile={organizationId:company,userId:user,role:"admin",archivedAt:null};
  const claims={sub:user,session_id:uid()};
  const rows={properties:{id:property,organization_id:company,owner_id:owner},
    bookings:{id:booking,status:"confirmed",property_id:property,owner_id:owner,organization_id:company,realtor_media_access:"download",allow_staging_requests:true}};
  const state={versions:[],complete:true,release:{id:uid(),revision_number:1},
    items:ids.map(id=>({id,derivative:{object_key:buildDerivativeKey(company,uid(),1,sha(image),"jpg"),
      bucket_name:env.PHOTO_FINALS_R2_BUCKET,sha256:"\\x"+sha(image),byte_size:image.length}})),
    packages:[{id:uid(),package_type:"full_res_zip"},{id:uid(),package_type:"mls_zip"}]};
  const quota=new Map(Array.from({length:used},(_,i)=>[creditPrefix+(i+1),"1"])), saved=new Map();
  const fixture={
    env,profile,claims,rows,state,quota,saved,edits:[],reads:0,
    identity:{kind:"active",profile},
    db:{
      auth:{getClaims:async()=>({data:{claims}})},
      from(table){
        let row=rows[table];if(table==="bookings")row={...row,properties:rows.properties};
        return {select(){return this},eq(field,value){if(row?.[field]!==value)row=null;return this},
          async maybeSingle(){return {data:row,error:null}}};
      },
    },
    runtime:{
      db:{async rpc(name,args){
        assert.deepEqual(args,{p_actor:profile.userId,p_org:company,p_booking:booking,p_property:property,p_operator:profile.role==="admin"});
        assert.ok(["photo_finals_access","photo_finals_current"].includes(name));
        return {data:name==="photo_finals_current"?state:null,error:null};
      }},
      storage:{location:()=>({bucket:env.PHOTO_FINALS_R2_BUCKET}),async getVerified(key){
        assert.ok(state.items.some(i=>i.derivative.object_key===key));
        fixture.reads++;fixture.onRead?.();
        return {bytes:image.length,sha256:sha(image),body:Readable.from([image])};
      }},
    },
    async send(kind,{Bucket,Key,Body,IfNoneMatch,Prefix,MaxKeys}){
      assert.ok(Bucket===bucket||Bucket==="fictional-copies");
      const objects=Bucket===bucket?quota:saved;
      if(kind==="ListObjectsV2Command"){
        if(Bucket===bucket)assert.equal(Prefix,creditPrefix);
        const keys=[...objects.keys()].filter(k=>k.startsWith(Prefix));
        return {IsTruncated:fixture.truncated||keys.length>MaxKeys,KeyCount:keys.length,Contents:keys.map(Key=>({Key}))};
      }
      if(kind==="PutObjectCommand"){
        assert.equal(IfNoneMatch,"*");
        if(objects.has(Key))throw {$metadata:{httpStatusCode:412}};
        objects.set(Key,Body);
        if(fixture.ambiguous&&Key.startsWith(creditPrefix))throw Error("Storage timed out after write");
        return {};
      }
      assert.equal(kind,"GetObjectCommand");
      if(!objects.has(Key))throw {$metadata:{httpStatusCode:404}};
      const data=objects.get(Key);
      return {Body:Readable.from([data]),ContentType:"image/jpeg",ContentLength:data.length};
    },
  };
  const routes={exports:{}};
  load(routes,createRequire(import.meta.url),{env},async (url,{body,headers})=>{
    assert.equal(url,"https://api.openai.com/v1/images/edits");
    assert.equal(headers["OpenAI-Project"],env.LISTING_STUDIO_CLIENT_OPENAI_PROJECT_ID);
    fixture.edits.push(body);
    fixture.onRender?.();
    return Response.json({data:[{b64_json:image.toString("base64")}]});
  },fixture);
  const api=routes.exports;
  const payload={confirmed:true,mode:"stage",style:"Coastal",room:"Living room",instruction:"",
    source:{bookingId:booking,imageId:ids[0]}};
  const plan={confirmed:true,batchId:uid(),bookingId:booking,room:payload.room,style:payload.style,ids,imageId:ids[0]};
  function post(value=payload,key=uid()){
    const path=value.batchId?"/room":"";
    return (path?api.room:api.single).POST(request(path,{method:"POST",body:JSON.stringify(value),
      headers:{origin,"Content-Type":"application/json","X-Listing-Studio-Request":key}}),params);
  }
  const balance=(suffix="",site="same-origin")=>api.credits.GET(request("/credits?bookingId="+booking+suffix,
    {headers:{"sec-fetch-site":site}}),params);
  const copies="/copies?bookingId="+booking;
  const copy=copies+"&mode=stage&sourceId="+ids[0];
  const save=(receipt,bytes)=>api.copies.POST(request(copy,{method:"POST",body:bytes,
    headers:{origin,"Content-Type":"image/jpeg","X-Listing-Studio-Receipt":receipt,"X-Listing-Studio-Reviewed":"yes"}}),params);
  const getCopy=(list=false)=>api.copies.GET(request(list?copies:copy),params);
  const staging=(data,release=state.release.id,site=origin)=>{
    const init=data?{method:"POST",headers:{origin:site,"content-type":"application/json"},body:JSON.stringify(data)}:{};
    return api.stagingRequests[data?"POST":"GET"](request("/requests?bookingId="+booking+"&releaseId="+release,init),params);
  };
  const signIn=(role,actor)=>{
    profile.userId=actor;
    profile.role=role;
    claims.sub=actor;
    claims.session_id=uid();
  };
  return {fixture,post,plan,payload,balance,save,getCopy,staging,signIn};
}

test("operator changes, wrong galleries and disabled settings reject paid studio routes without charges",async()=>{
  for(const change of [
    f=>{f.identity.kind="missing"},f=>{f.profile.role="realtor"},f=>{f.profile.archivedAt="2026-01-01"},
    f=>{f.profile.userId=uid()},f=>{f.profile.organizationId=uid()},f=>{f.claims.sub=uid()},f=>{f.claims.session_id=""},
    f=>{f.rows.properties.owner_id=uid()},f=>{f.rows.bookings.owner_id=uid()},f=>{f.rows.bookings.property_id=uid()},
    f=>{f.rows.bookings.status="cancelled"},f=>{f.state.complete=false},f=>{f.runtime=null},
    f=>{f.env.LISTING_STUDIO_APPROVED_GALLERY=[company,uid(),property].join(":")},
    f=>{f.env.LISTING_STUDIO_PILOT_USERS+=",extra"},f=>{f.env.LISTING_STUDIO_CLIENT_PHOTOS="false"},
    f=>{f.env.OPENAI_API_KEY=f.env.LISTING_STUDIO_CLIENT_OPENAI_API_KEY},
    f=>{f.env.PHOTO_FINALS_R2_SECRET_ACCESS_KEY=f.env.LISTING_STUDIO_R2_SECRET_ACCESS_KEY},
  ]){
    const {fixture,post,plan,balance,save}=setup();change(fixture);
    for(const reply of [await post(),await post(plan),await balance(),await save("invalid",image)]){
      assert.equal(reply.status,404,String(change));
      assert.equal(reply.headers.get("Cache-Control"),"private, no-store");
    }
    assert.equal(fixture.reads+fixture.quota.size+fixture.edits.length+fixture.saved.size,0);
  }
});

test("single photo rechecks the gallery before debit and after rendering, even without copy storage",async()=>{
  for(const change of [
    f=>{f.state.release.id=uid()},f=>{f.state.complete=false},f=>{f.claims.session_id=uid()},
    f=>{f.rows.properties.owner_id=uid()},f=>{f.state.items.shift()},f=>{f.rows.bookings.status="cancelled"},
  ])for(const after of [false,true]){
    const {fixture,post}=setup();
    fixture.env.LISTING_STUDIO_SAVE_COPIES="false";
    fixture[after?"onRender":"onRead"]=()=>change(fixture);
    const result=await post();
    assert.equal(result.status,409,String(change));
    assert.equal(result.headers.get("X-Listing-Studio-Credits-Used"),after?"1":"0");
    assert.equal(result.headers.get("X-Listing-Studio-Receipt"),null);
    assert.equal(result.headers.get("Content-Type"),"application/json");
    assert.equal(fixture.edits.length,after?1:0);
    assert.equal(fixture.quota.size,after?2:0);
  }
});

test("balances are read only, reject foreign input and never pretend an uncertain reservation was free",async()=>{
  const {fixture,balance,post}=setup(8);
  const reply=await balance();
  assert.deepEqual(await reply.json(),{remaining:2});
  assert.equal(reply.headers.get("Cache-Control"),"private, no-store");
  assert.equal((await balance("&userId="+uid())).status,404);
  assert.equal((await balance("&bookingId="+booking)).status,404);
  assert.equal((await balance("","cross-site")).status,403);
  assert.equal(fixture.reads+fixture.edits.length,0);
  assert.equal(fixture.quota.size,8);
  fixture.truncated=true;
  assert.equal((await balance()).status,503);
  fixture.truncated=false;fixture.ambiguous=true;
  const stopped=await post();
  assert.equal(stopped.status,503);
  assert.equal(stopped.headers.has("X-Listing-Studio-Credits-Used"),false);
  assert.equal(fixture.edits.length,0);
  assert.deepEqual(await (await balance()).json(),{remaining:1});
});

test("insufficient room budget preserves single-photo credits and optional signing failures keep downloads available",async()=>{
  const {fixture,post,plan,balance}=setup(9);
  const stop=await post(plan);
  assert.equal(stop.status,429);
  assert.equal(stop.headers.get("X-Listing-Studio-Credits-Used"),"0");
  assert.equal(fixture.edits.length,0);
  assert.deepEqual(await (await balance()).json(),{remaining:1});
  fixture.env.LISTING_STUDIO_COPY_RECEIPT_KEY_HEX=fixture.env.LISTING_STUDIO_R2_SECRET_ACCESS_KEY;
  assert.equal((await post(plan)).status,404);
  const result=await post();
  assert.equal(result.status,200);
  assert.equal(result.headers.get("X-Photo-Disclosure"),"virtually staged");
  assert.equal(result.headers.get("X-Listing-Studio-Receipt"),null);
  assert.equal((await post()).status,429);
  assert.equal(fixture.edits.length,1);
  assert.deepEqual(await (await balance()).json(),{remaining:0});
});

test("five-angle run, repeated requests, approved saves and a new session share the existing allowance",async()=>{
  const {fixture,post,plan,balance,save,getCopy}=setup(5);
  const attempts=await Promise.all([post(plan),post(plan)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const first=attempts.find(r=>r.ok);
  const receipt=first.headers.get("X-Listing-Studio-Receipt");
  const jpeg=Buffer.from(await first.arrayBuffer());
  assert.notEqual(sha(jpeg),sha(image));
  assert.deepEqual(await (await balance()).json(),{remaining:4});
  const match={...plan,receipt,reviewed:true,referenceJpeg:jpeg.toString("base64")};
  for(const imageId of ids.slice(1)){
    const result=await post({...match,imageId});
    assert.equal(result.status,200);
    const pair=fixture.edits.at(-1).getAll("image[]");
    assert.equal(pair.length,2);
    assert.deepEqual(Buffer.from(await pair[1].arrayBuffer()),jpeg);
  }
  assert.equal(fixture.edits.length,5);
  assert.deepEqual(await (await balance()).json(),{remaining:0});
  assert.equal((await save(receipt,jpeg)).status,200);
  assert.equal((await save(receipt,jpeg)).status,200);
  assert.equal(fixture.saved.size,1);
  fixture.claims.session_id=uid();
  assert.equal((await save(receipt,jpeg)).status,409);
  assert.deepEqual(await (await getCopy(true)).json(),{copies:[{sourceId:ids[0],mode:"stage"}]});
  assert.deepEqual(Buffer.from(await (await getCopy()).arrayBuffer()),jpeg);
  fixture.state.release.id=uid();
  assert.equal((await getCopy()).status,404);
  assert.deepEqual(await (await getCopy(true)).json(),{copies:[]});
  assert.deepEqual(await (await balance()).json(),{remaining:0});
});

test("studio approvals reach the current realtor, with no edit rights or dependency on paid access",async()=>{
  const {post,fixture,save,getCopy,signIn,plan,balance}=setup();
  const result=await post();
  const receipt=result.headers.get("X-Listing-Studio-Receipt");
  const jpeg=Buffer.from(await result.arrayBuffer());
  assert.deepEqual((await (await getCopy(true)).json()).copies,[],"a render alone is private");
  assert.equal((await save(receipt,jpeg)).status,200);
  assert.match([...fixture.saved.keys()][0],/^delivery\/v1\//);
  signIn("realtor",owner);
  // Even a misconfigured pilot entry cannot give an owner render access.
  fixture.env.LISTING_STUDIO_PILOT_USERS=company+":"+owner;
  for(const r of [await post(),await post(plan),await balance(),await save(receipt,jpeg)])assert.equal(r.status,404);
  assert.equal(fixture.edits.length,1);
  fixture.env.LISTING_STUDIO_CLIENT_PHOTOS="false";
  assert.equal((await (await getCopy(true)).json()).copies[0].mode,"stage");
  const delivered=await getCopy();
  assert.equal(delivered.headers.get("content-length"),String(jpeg.length),"ZIP selection requires a known size");
  assert.deepEqual(Buffer.from(await delivered.arrayBuffer()),jpeg);
  fixture.rows.bookings.realtor_media_access="view";
  const proof=await getCopy();
  assert.equal(proof.status,200);
  assert.equal(proof.headers.get("cache-control"),"private, no-store");
  const marked=Buffer.from(await proof.arrayBuffer());
  assert.notDeepEqual(marked,jpeg);
  assert.equal((await sharp(marked).metadata()).format,"jpeg");
  signIn("realtor",uid());
  assert.equal((await getCopy()).status,404);
  assert.equal((await getCopy(true)).status,404);
  signIn("realtor",owner);
  fixture.rows.bookings.status="cancelled";
  assert.equal((await getCopy()).status,404);
});

test("requesting one or several angles records a bounded selection, never a render or credit",async()=>{
  const {fixture,staging,signIn}=setup();
  let active=null;
  const release=fixture.state.release.id;
  fixture.service={from(table){
    if(table==="listing_gallery_layouts")return {select(){return this;},match(where){assert.equal(where.gallery,release);return this;},abortSignal(){return this;},async maybeSingle(){return {data:null};}};
    if(table==="listing_activity")return {async insert(row){assert.equal(row.booking_id,booking);return {error:null};}};
    if(table==="organization_members")return {select(){return this;},eq(){return this;},in(){return {data:[]}}};
    assert.equal(table,"listing_staging_requests");
    let patch,match=true;
    return {select(){return this},eq(k,v){match&&=active?.[k]===v;return this},
      order(){return this},limit(){return this},async maybeSingle(){
        if(match&&patch)Object.assign(active,patch);
        return {data:match?active:null,error:null};
      },
      async insert(row){
        if(active?.status==="pending")return {error:{code:"23505"}};
        active={id:uid(),...row,status:"pending"};
        return {error:null};
      },
      update(data){patch=data;return this},
    };
  }};
  const selection={ids:[ids[3],ids[0],ids[1]],style:"Coastal",room:"Bedroom"};
  signIn("realtor",uid());
  assert.equal((await staging(selection)).status,404);
  signIn("realtor",owner);
  fixture.rows.bookings.allow_staging_requests=false;
  assert.equal((await staging(selection)).status,404);
  fixture.rows.bookings.allow_staging_requests=true;
  assert.equal((await staging(selection,uid())).status,404);
  assert.equal((await staging(selection,release,"https://foreign.invalid")).status,403);
  for(const patch of [{ids:[]},{ids:ids.slice(0,2)},{ids:[ids[0],ids[0],ids[0]]},{ids:[uid()]},
    {room:"unlisted"},{style:"unknown"},{charge:1},{owner_id:uid()}]){
    assert.equal((await staging({...selection,...patch})).status,400);
  }
  assert.equal(active,null);
  assert.equal((await staging(selection)).status,201);
  assert.equal(active.owner_id,owner);
  assert.equal(active.organization_id,company);
  assert.equal(active.release_id,release);
  assert.equal((await staging(selection)).status,409);
  const review={id:active.id,status:"completed"};
  assert.equal((await staging(review)).status,400);
  signIn("admin",user);
  const record=(await (await staging()).json()).request;
  assert.deepEqual(record,{...selection,id:active.id,status:"pending"});
  assert.equal((await staging({...review,id:uid()})).status,409);
  assert.equal((await staging(review)).status,200);
  assert.equal((await staging(review)).status,409);
  signIn("realtor",owner);
  assert.equal((await (await staging()).json()).request.status,"completed");
  assert.equal((await staging({...selection,ids:[ids[1]]})).status,201);
  assert.equal(fixture.edits.length+fixture.reads+fixture.quota.size+fixture.saved.size,0);
});
