import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import WorkspaceModule from '../components/media/PhotoFinalsWorkspace.tsx';
const Workspace=WorkspaceModule.default??WorkspaceModule;
globalThis.React=React;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const snapshot=(key='owner:a')=>({status:'enabled',recoveryKey:key,batchId:null,revision:1,release:{id:'release',state:'packaging',revision:1},versions:[],gallery:null,packageJob:{status:'running'}});
test('real workspace polls and booking switch/unmount fences delayed reads',async t=>{
 const original={fetch:globalThis.fetch,document:globalThis.document,window:globalThis.window};
 globalThis.document=new EventTarget();document.hidden=false;globalThis.window=new EventTarget();
 t.mock.timers.enable({apis:['setTimeout']});let view,calls=[],release;
 globalThis.fetch=async(url,options)=>{calls.push({url,options});if(calls.length===2)await new Promise(r=>release=r);return Response.json(snapshot(url.includes('/B')?'owner:b':'owner:a'));};
 try{
  await act(async()=>{view=Renderer.create(React.createElement(Workspace,{bookingId:'A',operator:true}));});assert.equal(calls.length,1);
  await act(async()=>{t.mock.timers.tick(2000);});assert.equal(calls.length,2,'automatic packaging poll');
  await act(async()=>{view.update(React.createElement(Workspace,{bookingId:'B',operator:true}));});assert.equal(calls[1].options.signal.aborted,true);assert.equal(calls.length,3);
  await act(async()=>{release();});assert.ok(calls[2].url.endsWith('/B'));assert.ok(calls.every(c=>!c.options.method));
  await act(async()=>{view.unmount();});await act(async()=>{t.mock.timers.tick(30000);});assert.equal(calls.length,3);
 }finally{if(view)await act(async()=>view.unmount());t.mock.timers.reset();Object.assign(globalThis,original);}
});

test('real workspace stops terminal polling and drops selection on changed identity',async t=>{
 const original={fetch:globalThis.fetch,document:globalThis.document,window:globalThis.window};
 globalThis.document=new EventTarget();document.hidden=false;globalThis.window=new EventTarget();
 t.mock.timers.enable({apis:['setTimeout']});let view,reads=0;
 globalThis.fetch=async()=>{reads++;const value=snapshot(reads===1?'owner:a':'owner:b');value.versions=[{id:'version',status:'accepted',previewUrl:null}];if(reads>1)value.packageJob={status:'needs_attention'};return Response.json(value);};
 try{
  await act(async()=>{view=Renderer.create(React.createElement(Workspace,{bookingId:'A',operator:true}));});
  const checkbox=()=>view.root.findByProps({'aria-label':'Select photo 1'});
  await act(async()=>checkbox().props.onChange());assert.equal(checkbox().props.checked,true);
  await act(async()=>{t.mock.timers.tick(2000);});assert.equal(reads,2);assert.equal(checkbox().props.checked,false);
  assert.ok(JSON.stringify(view.toJSON()).includes('needs operator attention'));
  assert.ok(!JSON.stringify(view.toJSON()).includes('Prepare private packages'));
  await act(async()=>{t.mock.timers.tick(30000);});assert.equal(reads,2);
 }finally{if(view)await act(async()=>view.unmount());t.mock.timers.reset();Object.assign(globalThis,original);}
});

test('manual refresh joins a poll instead of overlapping or stopping observation',async t=>{
 const original={fetch:globalThis.fetch,document:globalThis.document,window:globalThis.window};
 globalThis.document=new EventTarget();document.hidden=false;globalThis.window=new EventTarget();
 t.mock.timers.enable({apis:['setTimeout']});let view,reads=0,release;
 globalThis.fetch=async()=>{reads++;if(reads===2)await new Promise(r=>release=r);return Response.json(snapshot());};
 try{
  await act(async()=>{view=Renderer.create(React.createElement(Workspace,{bookingId:'A',operator:true}));});
  await act(async()=>{t.mock.timers.tick(2000);});assert.equal(reads,2);
  const button=view.root.findAllByType('button').find(b=>b.children.includes('Refresh photo status'));
  await act(async()=>button.props.onClick());assert.equal(reads,2,'manual read must wait for active poll');
  await act(async()=>release());assert.equal(reads,3);
  await act(async()=>{t.mock.timers.tick(3000);});assert.equal(reads,4,'polling continues after joined manual read');
 }finally{if(view)await act(async()=>view.unmount());t.mock.timers.reset();Object.assign(globalThis,original);}
});

test('explicit accepted retry starts a new finite observation session',async t=>{
 const original={fetch:globalThis.fetch,document:globalThis.document,window:globalThis.window};
 globalThis.document=new EventTarget();document.hidden=false;globalThis.window=new EventTarget();
 t.mock.timers.enable({apis:['setTimeout']});let view,reads=0;
 globalThis.fetch=async(url,options)=>{if(options.method==='POST')return Response.json({status:'packaging'},{status:202});reads++;return Response.json(snapshot());};
 try{
  await act(async()=>{view=Renderer.create(React.createElement(Workspace,{bookingId:'A',operator:true}));});
  await act(async()=>{t.mock.timers.tick(300000);});const before=reads;
  const button=view.root.findAllByType('button').find(b=>b.children.includes('Prepare private packages'));
  await act(async()=>button.props.onClick());await act(async()=>{t.mock.timers.tick(2000);});assert.equal(reads,before+1);
 }finally{if(view)await act(async()=>view.unmount());t.mock.timers.reset();Object.assign(globalThis,original);}
});

test('operator sends signed bytes only to the configured store, then asks the server to verify',async()=>{
 const id=n=>`0000000${n}-0000-4000-8000-000000000000`;
 const base='https://portal.example',origin=`https://private-finals-test.${'a'.repeat(32)}.r2.cloudflarestorage.com`;
 const descriptors=Object.fromEntries(['fetch','document','window','location','localStorage','navigator'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 const setup=(key,value)=>Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 setup('document',new EventTarget());setup('window',new EventTarget());setup('location',{origin:base});
 setup('localStorage',{getItem:()=>null,setItem(){}});
 setup('navigator',{locks:{request:async(_,execute)=>execute()}});
 const file=new File([new Uint8Array([255,216,255,217])],'only-fictional.jpg',{type:'image/jpeg'});
 try{
  for(const wrongHost of [true,false]){
   let view,finished=false;
   const calls=[];
   setup('fetch',async (url,options)=>{
    if(!options.method)return Response.json({...snapshot(),release:null,packageJob:null,uploadDestination:{origin,organizationId:id(1),temporary:false},versions:finished?[{id:id(5),status:'accepted',previewUrl:null}]:[]});
    calls.push({url:String(url),options});
    if(options.method==='PUT')return new Response('',{status:200});
    const command=JSON.parse(options.body);
    if(command.op==='complete'){finished=true;return Response.json({status:'accepted'});}
    assert.equal(command.op,'intent');assert.equal(command.byteSize,file.size);
    const date=new Date(Math.floor(Date.now()/1000)*1000);
    const flags=new URLSearchParams({'x-id':'PutObject','X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Content-Sha256':'UNSIGNED-PAYLOAD','X-Amz-Credential':`${'b'.repeat(32)}/${date.toISOString().slice(0,10).replaceAll('-','')}/auto/s3/aws4_request`,'X-Amz-Date':date.toISOString().replaceAll('-','').replaceAll(':','').replace('.000',''),'X-Amz-Expires':'60','X-Amz-Signature':'c'.repeat(64),'X-Amz-SignedHeaders':'content-length;content-type;host;if-none-match;x-amz-checksum-sha256;x-amz-meta-sha256'});
    return Response.json({status:'awaiting_upload',jobId:id(3),upload:{url:`${wrongHost?'https://elsewhere.invalid':origin}/quarantine/${id(1)}/${id(3)}/${id(4)}?${flags}`,expiresAt:new Date(date.getTime()+60000).toISOString(),headers:{'content-type':'image/jpeg','if-none-match':'*','x-amz-checksum-sha256':Buffer.from(command.sha256,'hex').toString('base64'),'x-amz-meta-sha256':command.sha256}}});
   });
   try {
    await act(async()=>{view=Renderer.create(React.createElement(Workspace,{bookingId:id(2),operator:true}));});
    await act(async()=>view.root.findByProps({'aria-label':'Upload finished JPEGs'}).props.onChange({target:{files:[file],value:''}}));
    for(let i=0;i<20&&calls.length<(wrongHost?1:3);i++)await act(async()=>new Promise(resolve=>setTimeout(resolve,5)));
    assert.equal(calls.length,wrongHost?1:3);
    if(!wrongHost){
     assert.equal(calls[1].options.method,'PUT');
     assert.equal(calls[1].options.credentials,'omit');
     assert.equal(calls[1].options.redirect,'error');
     assert.equal(calls[1].options.referrerPolicy,'no-referrer');
     assert.equal(calls[1].options.body.byteLength,file.size);
     assert.deepEqual(JSON.parse(calls[2].options.body),{op:'complete',jobId:id(3)});
    }else assert.match(JSON.stringify(view.toJSON()),/could not be confirmed/i);
   }finally{if(view)await act(async()=>view.unmount());}
  }
 }finally{for(const [k,v] of Object.entries(descriptors)){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}}
});
