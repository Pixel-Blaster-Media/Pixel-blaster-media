import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import Renderer, {act} from "react-test-renderer";
import StudioModule from "../components/media/PhotoStudio.tsx";

import GalleryModule from "../components/media/FinalsGallery.tsx";
const PhotoStudio = StudioModule.default ?? StudioModule;
const Gallery = GalleryModule.default ?? GalleryModule;
const propertyId = "b7bf2fce-1e48-4fe3-8a6d-0ff3e4443200";
const bookingId = "2ebda44d-cd63-4a4e-aac8-db8859070e40";
const imageId = "67c32a06-8037-4936-ab6f-e5a6f6ef930b";
const url = "/api/photo-finals/" + bookingId + "?image=" + imageId;
globalThis.React = React;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("actual photo panel selects approved photo, gates rendering, compares, downloads, discards", async () => {
  const originalFetch = globalThis.fetch, calls = [];
  let view;
  globalThis.fetch = async (path, options) => {
    if (!options.method) {
      assert.equal(path,"/api/photo-finals/" + bookingId);
      return Response.json({gallery:{items:[{id:imageId,url},{id:propertyId,url:"https://other.test/photo.jpg"}]}});
    }
    calls.push({path, body:JSON.parse(options.body)});
    return new Response(new Uint8Array([255,216,255,217]), {
      headers:{"Content-Type":"image/jpeg","X-Photo-Disclosure":"virtually staged"},
    });
  };
  try {
    await act(async () => {view=Renderer.create(React.createElement(PhotoStudio,{propertyId,bookingId}));});
    const byText = (tag, text) => view.root.findAllByType(tag).find(n => n.children.includes(text));
    assert.equal(view.root.findAllByType("option").length,2,"unexpected source URL cannot enter the chooser");
    await act(async () => view.root.findByType("select").props.onChange({target:{value:imageId}}));
    assert.equal(byText("button","Generate preview · 1 credit").props.disabled,true);
    await act(async () => byText("button","Type your own request").props.onClick());
    await act(async () => view.root.findByType("textarea").props.onChange({target:{value:"Remove boxes; leave the plant."}}));
    await act(async () => view.root.findByProps({type:"checkbox"}).props.onChange({target:{checked:true}}));
    assert.equal(byText("button","Generate preview · 1 credit").props.disabled,false);
    await act(async () => byText("button","Generate preview · 1 credit").props.onClick());
    assert.deepEqual(calls,[{path:"/api/portal/photo-studio/" + propertyId,body:{source:{bookingId,imageId},mode:"custom",style:null,instruction:"Remove boxes; leave the plant.",confirmed:true}}]);
    assert.equal(view.root.findAllByType("img")[0].props.src,url);
    assert.equal(view.root.findAllByType("img").length,2);
    assert.equal(byText("a","Download edited JPEG"),undefined);
    assert.equal(byText("button","Download edited JPEG").props.disabled,true);
    const review = () => view.root.findByProps({"aria-label":"I compared this edit with the original"});
    await act(async () => review().props.onChange({target:{checked:true}}));
    assert.equal(byText("a","Download edited JPEG").props.download,"virtually-staged.jpg");
    await act(async () => view.root.findByType("textarea").props.onChange({target:{value:"Remove the boxes only."}}));
    await act(async () => byText("button","Start again from original · 1 credit").props.onClick());
    assert.equal(review().props.checked,false,"review must be repeated for every new preview");
    assert.equal(byText("a","Download edited JPEG"),undefined);
    await act(async () => byText("button","Discard preview").props.onClick());
    assert.equal(view.root.findAllByType("img").length,1);
    assert.equal(calls.length,2,"discard is local and does not change the source");
  } finally {
    if (view) await act(async () => view.unmount());
    globalThis.fetch = originalFetch;
  }
});

test("opened gallery photo goes into the editor without upload or another gallery lookup", async () => {
  const originalFetch = globalThis.fetch, requests = [];
  const prevDocument = globalThis.document;
  const modal = {showModal(){},close(){}};
  globalThis.document = {activeElement:null,body:{style:{overflow:""}}};
  const second = "e6861b97-39b3-4096-aadb-cf41a6901fcc";
  const secondURL = "/api/photo-finals/" + bookingId + "?image=" + second;
  globalThis.fetch = async (path, options) => {
    requests.push({path, body:JSON.parse(options.body)});
    return new Response(new Uint8Array([255,216,255,217]), {
      headers:{"Content-Type":"image/jpeg","X-Photo-Disclosure":"AI edited"},
    });
  };
  let view;
  try {
    const items = [{id:imageId,url}, {id:second,url:secondURL}];
    const buttonText = text => view.root.findAllByType("button").find(n => n.children.join("") === text);
    await act(async () => {view = Renderer.create(React.createElement(Gallery,{items}),{createNodeMock:n => n.type === "dialog" ? modal : {focus(){}}});});
    await act(async () => view.root.findByProps({"aria-label":"Enlarge photo 2"}).props.onClick());
    assert.equal(buttonText("Edit with AI"),undefined,"gallery without pilot eligibility still only opens preview");
    await act(async () => view.update(React.createElement(Gallery,{items,studio:{propertyId,bookingId}})));
    await act(async () => buttonText("Edit with AI").props.onClick());
    assert.equal(view.root.findByProps({alt:"Original property photo"}).props.src,secondURL);
    assert.equal(view.root.findAllByProps({type:"file"}).length,0);
    assert.equal(requests.length,0,"opening the editor does not send or charge for a photo");
    await act(async () => view.root.findByProps({type:"checkbox"}).props.onChange({target:{checked:true}}));
    await act(async () => buttonText("Generate preview · 1 credit").props.onClick());
    assert.deepEqual(requests,[{path:"/api/portal/photo-studio/"+propertyId, body:{mode:"declutter",style:null,instruction:"",confirmed:true,source:{bookingId,imageId:second}}}]);
    assert.equal(buttonText("Download edited JPEG").props.disabled,true);
    await act(async () => buttonText("Back to photo 2").props.onClick());
    assert.ok(buttonText("Edit with AI"));
    assert.equal(view.root.findAllByProps({alt:"AI-edited property photo preview"}).length,0);
    assert.equal(requests.length,1);
    await act(async () => buttonText("Edit with AI").props.onClick());
    assert.equal(buttonText("Generate preview · 1 credit").props.disabled,true,"a reopened editor starts without consent or previous result");
  } finally {
    if (view) await act(async () => view.unmount());
    globalThis.document=prevDocument;
    globalThis.fetch=originalFetch;
  }
});

test("client gallery editor exposes only Declutter and Virtual Stage", async () => {
  let view;
  try {
    await act(async () => {view = Renderer.create(React.createElement(PhotoStudio,{propertyId,bookingId,initialGalleryImageId:imageId,presetsOnly:true}));});
    const names=view.root.findAllByType("button").flatMap(n=>n.children).filter(t=>typeof t==="string");
    assert.ok(names.includes("Declutter") && names.includes("Virtual Stage"));
    assert.ok(!names.includes("Make Twilight") && !names.includes("Type your own request"));
    assert.equal(view.root.findAllByType("textarea").length,0);
    assert.equal(view.root.findAllByProps({type:"file"}).length,0);
  } finally {if(view) await act(async()=>view.unmount());}
});

test("matching requires an approved staging, a second same-room photo and separate review for export", async () => {
  const originalFetch=globalThis.fetch, reader=globalThis.FileReader, calls=[];
  const second="e6861b97-39b3-4096-aadb-cf41a6901fcc";
  const secondUrl="/api/photo-finals/" + bookingId + "?image=" + second;
  globalThis.FileReader=class {
    readAsDataURL(){this.result="data:image/jpeg;base64,/9j/2Q==";this.onload();}
  };
  globalThis.fetch=async (path,options)=>{
    if (!options.method) return Response.json({gallery:{items:[{id:imageId,url},{id:second,url:secondUrl}]}});
    calls.push(JSON.parse(options.body));
    return new Response(new Uint8Array([255,216,255,217]),{headers:{"Content-Type":"image/jpeg","X-Photo-Disclosure":"virtually staged"}});
  };
  let view;
  try {
    await act(async()=>{view=Renderer.create(React.createElement(PhotoStudio,{propertyId,bookingId,matchAngles:true}));});
    const byText=(tag,text)=>view.root.findAllByType(tag).find(n=>n.children.includes(text));
    const click=async text=>act(async()=>byText("button",text).props.onClick());
    const check=async label=>act(async()=>view.root.findByProps({"aria-label":label}).props.onChange({target:{checked:true}}));
    await act(async()=>view.root.findByType("select").props.onChange({target:{value:imageId}}));
    await click("Virtual Stage");
    await act(async()=>view.root.findByProps({type:"checkbox"}).props.onChange({target:{checked:true}}));
    await click("Generate preview · 1 credit");
    assert.equal(byText("button","Match another angle"),undefined);
    await check("I compared this edit with the original");
    await click("Match another angle");
    const chooser=view.root.findAllByType("select").at(-1);
    assert.deepEqual(chooser.findAllByType("option").map(node=>node.props.value),["",second]);
    await act(async()=>chooser.props.onChange({target:{value:second}}));
    assert.equal(byText("button","Generate matching preview · 1 credit").props.disabled,true);
    await check("Approve same-room inputs");
    assert.equal(byText("button","Generate matching preview · 1 credit").props.disabled,true,"reviewed layout note required");
    const layout="Chair directly below the window.";
    await act(async()=>view.root.findByProps({"aria-label":"Room layout notes"}).props.onChange({target:{value:layout}}));
    assert.equal(byText("button","Generate matching preview · 1 credit").props.disabled,true,"edited note requires fresh consent");
    await check("Approve same-room inputs");
    await click("Generate matching preview · 1 credit");
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1].source,{bookingId,imageId:second});
    assert.equal(calls[1].referenceJpeg,"/9j/2Q==");
    assert.equal(calls[1].roomLayout,layout);
    assert.equal(view.root.findByProps({alt:"Original other angle"}).props.src,secondUrl);
    assert.ok(view.root.findByProps({alt:"Approved reference"}));
    assert.ok(view.root.findByProps({alt:"Matched preview"}));
    assert.equal(byText("a","Download matched JPEG"),undefined);
    const geometry=()=>view.root.findByProps({"aria-label":"Confirm fixed room features"});
    const mountImage=async (alt,naturalWidth,naturalHeight)=>act(async()=>
      view.root.findByProps({alt}).props.onLoad({currentTarget:{naturalWidth,naturalHeight}}));
    assert.equal(geometry().props.disabled,true,"the two images must load before review");
    await mountImage("Original angle for alignment",1000,750);
    await mountImage("Matched angle overlay",1400,900);
    assert.equal(geometry().props.disabled,true,"changed proportions block confirmation");
    assert.equal(byText("a","Download matched JPEG"),undefined);
    await mountImage("Matched angle overlay",1448,1086);
    assert.equal(geometry().props.disabled,false);
    const overlay=()=>view.root.findByProps({alt:"Matched angle overlay"});
    assert.equal(overlay().props.style.opacity,0.5);
    await act(async()=>view.root.findByProps({"aria-label":"Original to matched edit"}).props.onChange({target:{value:"0"}}));
    assert.equal(overlay().props.style.opacity,0);
    await act(async()=>view.root.findByProps({"aria-label":"Original to matched edit"}).props.onChange({target:{value:"100"}}));
    assert.equal(overlay().props.style.opacity,1);
    await check("Review both staged angles");
    assert.equal(byText("a","Download matched JPEG"),undefined,"furniture confirmation alone is not sufficient");
    await check("Confirm fixed room features");
    assert.equal(byText("a","Download matched JPEG").props.download,"matched-angle-virtually-staged.jpg");
    await act(async()=>geometry().props.onChange({target:{checked:false}}));
    assert.equal(byText("a","Download matched JPEG"),undefined,"withdrawn check relocks export");
    await check("Confirm fixed room features");
    await act(async()=>overlay().props.onError());
    assert.equal(byText("a","Download matched JPEG"),undefined,"an unavailable overlay relocks export");
    await act(async()=>view.root.findByProps({"aria-label":"Room layout notes"}).props.onChange({target:{value:"Chair next to the cabinet."}}));
    assert.equal(view.root.findAllByProps({"aria-label":"Confirm fixed room features"}).length,0);
    await check("Approve same-room inputs");
    await click("Generate matching preview · 1 credit");
    await mountImage("Original angle for alignment",1000,750);
    await mountImage("Matched angle overlay",1448,1086);
    assert.equal(geometry().props.checked,false,"new preview requires fresh geometry review");
    assert.equal(byText("a","Download matched JPEG"),undefined);
    assert.equal(view.root.findByProps({alt:"Original property photo"}).props.src,url);
  } finally {
    if(view) await act(async()=>view.unmount());
    globalThis.fetch=originalFetch;globalThis.FileReader=reader;
  }
});

test("staging uses one selected room, blocks unreviewed or misaligned copies and saves exact JPEG once",async()=>{
  const originalFetch=globalThis.fetch,calls=[];
  const jpeg=new Uint8Array([255,216,255,217]);
  let view,updates=0;
  globalThis.fetch=async(path,options)=>{
    calls.push({path,options});
    if(path.includes("/copies?"))return Response.json({label:"virtually staged"});
    return new Response(jpeg,{headers:{"Content-Type":"image/jpeg","X-Photo-Disclosure":"virtually staged","X-Listing-Studio-Receipt":"signed"}});
  };
  try{
    await act(async()=>{view=Renderer.create(React.createElement(PhotoStudio,{propertyId,bookingId,initialGalleryImageId:imageId,presetsOnly:true,onCopySaved:()=>updates++}));});
    const button=text=>view.root.findAllByType("button").find(n=>n.children.includes(text));
    const check=()=>view.root.findByProps({type:"checkbox"});
    const confirm=()=>act(async()=>check().props.onChange({target:{checked:true}}));
    const load=(alt,w,h)=>act(async()=>view.root.findByProps({alt}).props.onLoad({currentTarget:{naturalWidth:w,naturalHeight:h}}));
    assert.equal(check().props.disabled,true);
    await load("Original property photo",1600,1200);
    await confirm();
    await act(async()=>view.root.findAllByType("select")[0].props.onChange({target:{value:"Home office"}}));
    assert.equal(check().props.checked,false);
    await confirm();
    const styles=view.root.findAllByType("select")[1];
    assert.equal(styles.findAllByType("option").length,12);
    await act(async()=>styles.props.onChange({target:{value:"Art Deco"}}));
    assert.equal(check().props.checked,false);
    assert.equal(button("Generate preview · 1 credit").props.disabled,true);
    assert.equal(calls.length,0);
    await confirm();
    await act(async()=>{const generate=button("Generate preview · 1 credit");generate.props.onClick();generate.props.onClick();});
    assert.equal(calls.length,1);
    const submitted=JSON.parse(calls[0].options.body);
    assert.deepEqual(submitted,{mode:"stage",room:"Home office",style:"Art Deco",source:{bookingId,imageId},confirmed:true,instruction:""});
    assert.ok(calls[0].options.headers["X-Listing-Studio-Request"]);
    assert.equal(check().props.disabled,true);
    await load("AI-edited property photo preview",1600,900);
    assert.equal(check().props.disabled,true);
    assert.equal(button("Add to gallery").props.disabled,true);
    await load("AI-edited property photo preview",1200,900);
    assert.equal(check().props.disabled,false);
    assert.equal(view.root.findAllByType("a").length,0);
    await confirm();
    assert.equal(view.root.findByType("a").props.download,"virtually-staged.jpg");
    await act(async()=>{const add=button("Add to gallery");add.props.onClick();add.props.onClick();});
    assert.equal(calls.length,2);
    assert.equal(updates,1);
    assert.equal(calls[1].options.headers["X-Listing-Studio-Receipt"],"signed");
    assert.equal(calls[1].options.headers["X-Listing-Studio-Reviewed"],"yes");
    assert.deepEqual(new Uint8Array(await calls[1].options.body.arrayBuffer()),jpeg);
    assert.ok(calls[1].path.endsWith("?bookingId="+bookingId+"&sourceId="+imageId+"&mode=stage"));
    assert.ok(button("Added to gallery").props.disabled);
    await act(async()=>button("Back to original").props.onClick());
    assert.equal(check().props.checked,false);
    assert.equal(button("Generate preview · 1 credit").props.disabled,true);
  }finally{if(view)await act(async()=>view.unmount());globalThis.fetch=originalFetch;}
});

test("room controls require explicit gallery eligibility and at least three approved sources",async()=>{
  const originalFetch=globalThis.fetch;
  const items=[1,2,3].map(n=>({id:imageId.slice(0,-1)+n,url:url+n}));
  let view;
  globalThis.fetch=async()=>Response.json({copies:[]});
  try{
    for(const [roomEnabled,presetsOnly,count,visible] of [[false,true,3,false],[true,false,3,false],[true,true,2,false],[true,true,3,true]]){
      await act(async()=>{view=Renderer.create(React.createElement(Gallery,{items:items.slice(0,count),studio:{propertyId,bookingId,presetsOnly,roomEnabled}}))});
      assert.equal(view.root.findAllByProps({"aria-label":"Stage a Room"}).length,visible?1:0);
      await act(async()=>view.unmount());
    }
  }finally{if(view)await act(async()=>view.unmount());globalThis.fetch=originalFetch}
});

test("a refreshed balance blocks an unaffordable batch, preserves the selection and never starts a paid edit",async()=>{
  const originalFetch=globalThis.fetch;
  const items=[1,2,3,4].map(n=>({id:imageId.slice(0,-1)+n,url:url+n}));
  let remaining=3,view;
  const requests=[];
  globalThis.fetch=async(path,options)=>{
    requests.push([path,options.method]);
    return Response.json(path.includes("/credits?")?{remaining}:{copies:[]});
  };
  try{
    await act(async()=>{view=Renderer.create(React.createElement(Gallery,{items,studio:{propertyId,bookingId,presetsOnly:true,roomEnabled:true}}))});
    const button=part=>view.root.findAllByType("button").find(n=>n.children.some(c=>typeof c==="string"&&c.includes(part)));
    const start=()=>button("Stage first");
    const pick=n=>act(async()=>view.root.findByProps({"aria-label":"Select photo "+n}).props.onClick());
    const consent=()=>act(async()=>view.root.findByProps({type:"checkbox"}).props.onChange({target:{checked:true}}));
    for(let n=1;n<=4;n++)await pick(n);
    await consent();
    assert.equal(start().props.disabled,true);
    await pick(4);await consent();
    assert.equal(start().props.disabled,false);
    remaining=2;
    await act(async()=>button("Refresh balance").props.onClick());
    assert.equal(start().props.disabled,true);
    assert.equal(view.root.findByProps({role:"status"}).children.join(""),"2 photo credits available");
    remaining=3;
    await act(async()=>button("Refresh balance").props.onClick());
    assert.equal(start().props.disabled,false);
    assert.equal(requests.filter(([path])=>path==="/api/portal/photo-studio/"+propertyId+"/credits?bookingId="+bookingId).length,3);
    assert.ok(requests.every(([,method])=>!method||method==="GET"));
  }finally{if(view)await act(async()=>view.unmount());globalThis.fetch=originalFetch}
});

test("a zero balance blocks a confirmed single edit without touching the original",async()=>{
  let view;
  const originalFetch=globalThis.fetch,requests=[];
  globalThis.fetch=async path=>{requests.push(path);throw Error("unexpected request")};
  try{
    const studio=remaining=>React.createElement(PhotoStudio,{propertyId,bookingId,initialGalleryImageId:imageId,presetsOnly:true,balance:{remaining,refresh(){}}});
    await act(async()=>{view=Renderer.create(studio(0))});
    await act(async()=>view.root.findByProps({alt:"Original property photo"}).props.onLoad({currentTarget:{naturalWidth:900,naturalHeight:600}}));
    await act(async()=>view.root.findByProps({type:"checkbox"}).props.onChange({target:{checked:true}}));
    const button=()=>view.root.findAllByType("button").find(n=>n.children.includes("Generate preview · 1 credit"));
    assert.equal(button().props.disabled,true);
    await act(async()=>button().props.onClick());
    assert.deepEqual(requests,[]);
    await act(async()=>view.update(studio(1)));
    assert.equal(button().props.disabled,false);
    assert.equal(view.root.findByProps({alt:"Original property photo"}).props.src,url);
  }finally{if(view)await act(async()=>view.unmount());globalThis.fetch=originalFetch}
});

test("actual gallery limits selection, blocks bad framing, and keeps approved work on an interrupted batch",async()=>{
  const originalFetch=globalThis.fetch,Reader=globalThis.FileReader;
  const items=[1,2,3,4,5,6].map(n=>({id:imageId.slice(0,-1)+n,url:url+n}));
  const calls=[],saved=[];
  let view;
  globalThis.FileReader=class {
    async readAsDataURL(file){this.result="data:image/jpeg;base64,"+Buffer.from(await file.arrayBuffer()).toString("base64");this.onload()}
  };
  globalThis.fetch=async(path,options)=>{
    if(path.includes("/credits?"))return Response.json({remaining:5-calls.length});
    if(!options.method)return Response.json({copies:[]});
    if(path.includes("/copies?")){
      saved.push(new URL(path,"https://local.test").searchParams.get("sourceId"));
      return Response.json({label:"virtually staged"});
    }
    calls.push({path,...JSON.parse(options.body)});
    if(calls.length===3)return Response.json({error:"Simulated interruption"},{status:502,headers:{"X-Listing-Studio-Credits-Used":"1"}});
    return new Response(new Uint8Array([255,216,255,calls.length,255,217]),{headers:{
      "Content-Type":"image/jpeg","X-Photo-Disclosure":"virtually staged","X-Listing-Studio-Receipt":"signed"+calls.length,
    }});
  };
  try{
    await act(async()=>{view=Renderer.create(React.createElement(Gallery,{items,studio:{propertyId,bookingId,presetsOnly:true,roomEnabled:true}}))});
    const button=part=>view.root.findAllByType("button").find(n=>n.children.some(c=>typeof c==="string"&&c.includes(part)));
    const pick=n=>view.root.findByProps({"aria-label":"Select photo "+n});
    const change=(element,value)=>act(async()=>element.props.onChange({target:{value,checked:value}}));
    const click=part=>act(async()=>button(part).props.onClick());
    const load=(alt,w=1200,h=800)=>act(async()=>view.root.findByProps({alt}).props.onLoad({currentTarget:{naturalWidth:w,naturalHeight:h}}));
    for(let i=1;i<=5;i++)await act(async()=>pick(i).props.onClick());
    assert.ok(pick(6).props.disabled);
    assert.ok(button("Stage first").props.disabled);
    const [room,style,reference]=view.root.findAllByType("select");
    await change(room,"Bedroom");await change(style,"Scandinavian");
    await change(reference,items[3].id);
    await change(view.root.findByProps({type:"checkbox"}),true);
    assert.equal(button("Stage first").props.disabled,false);
    await change(style,"Japandi");
    assert.equal(button("Stage first").props.disabled,true);
    assert.equal(calls.length,0);
    await change(view.root.findByProps({type:"checkbox"}),true);
    await act(async()=>{const first=button("Stage first");await Promise.all([first.props.onClick(),first.props.onClick()])});
    assert.equal(calls.length,1);assert.equal(calls[0].room,"Bedroom");assert.equal(calls[0].style,"Japandi");
    assert.equal(calls[0].imageId,items[3].id);
    assert.equal(calls[0].path,"/api/portal/photo-studio/"+propertyId+"/room");
    await load("Original photo 4");await load("Virtually staged photo 4",1200,700);
    assert.ok(button("Approve reference").props.disabled);
    assert.equal(button("Stage remaining"),undefined);
    await load("Virtually staged photo 4");
    await click("Approve reference");
    assert.equal(calls.length,1);
    await click("Stage remaining");
    assert.equal(calls.length,3);
    assert.match(view.root.findByProps({role:"alert"}).children.join(""),/Simulated interruption.*used 1 credit/);
    await load("Original photo 1");await load("Virtually staged photo 1");
    await click("Approve photo");
    await click("Continue with");
    assert.equal(calls.length,5);
    assert.equal(new Set(calls.map(c=>c.imageId)).size,5);
    for(const c of calls.slice(1)){
      assert.equal(c.style,"Japandi");
      assert.equal(c.referenceJpeg,Buffer.from([255,216,255,1,255,217]).toString("base64"));
      assert.equal(c.receipt,"signed1");assert.equal(c.reviewed,true);
    }
    await click("Save ");
    assert.deepEqual(saved,[items[3].id,items[0].id]);
    assert.equal(calls.length,5);
  }finally{
    if(view)await act(async()=>view.unmount());
    globalThis.fetch=originalFetch;globalThis.FileReader=Reader;
  }
});
