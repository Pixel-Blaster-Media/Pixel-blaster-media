'use client';
/* eslint-disable @next/next/no-img-element -- Private session-bound images must not enter a shared image optimizer/cache. */

import {useCallback,useEffect,useRef,useState} from 'react';
import {startFinalsPolling} from '@/lib/media/finals/operator-polling';
import LightroomSync from './LightroomSync';
import ResumableDownload from './ResumableDownload';
import FinalsGallery from './FinalsGallery';
import {useFinalsDirty} from './FinalsNavigationOwner';
import {rememberUpload} from '@/lib/media/finals/upload-journal';
import {batchReview,replaceAt,type CheckedFile} from '@/lib/media/finals/batch-review';
import {validateHostedFinalsPut,type FinalsUploadDestination} from '@/lib/media/finals/browser-upload';
import {selectDeliverySources,type DeliverySourceCandidate} from '@/lib/booking/delivery-source-policy';

type State={draft?:string[];lightroom?:boolean;delivery?:{propertyId:string;viewOnly:boolean;requests:boolean};roomEnabled?:boolean;studioPropertyId?:string;uploadDestination?:FinalsUploadDestination;resumable?:{identity:string;packageIds:string[]};packageJob?:{status:'pending'|'running'|'retryable'|'needs_attention'}|null;status:'enabled';recoveryKey:string|null;batchId:string|null;revision:number;release:{id:string;state:string;revision:number}|null;versions:{id:string;status:string;previewUrl:string|null;width:number|null;height:number|null}[];gallery:{releaseId:string;items:{id:string;url:string}[];downloads:DeliverySourceCandidate[]}|null};
type Receipt={id:string;revision:number;manifestSha256:string};
const button='min-h-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 disabled:opacity-50';
/** Keyed state prevents a booking switch from carrying another booking's draft. */
type WorkspaceProps={bookingId:string;operator?:boolean;incumbent?:DeliverySourceCandidate[]};
export default function PhotoFinalsWorkspace(props:WorkspaceProps){return <Workspace key={props.bookingId} {...props}/>;}
function Workspace({bookingId,operator=false,incumbent=[]}:WorkspaceProps){
 const endpoint='/api/photo-finals/'+bookingId;
 const [state,setState]=useState<State|null>(null),[selected,setSelected]=useState<string[]>([]),[receipt,setReceipt]=useState<Receipt|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('Checking private photo availability…'),[disabled,setDisabled]=useState(false);
 const [pollGeneration,setPollGeneration]=useState(0);
 const [checked,setChecked]=useState<CheckedFile[]>([]);
 const [names,setNames]=useState<Record<string,string>>({});
 const [replace,setReplace]=useState('');
 const running=useRef(false);
 const live=useRef(true),identityKey=useRef<string|null>(null),readSequence=useRef(0);
 const readPending=useRef<Promise<State|undefined>|null>(null);
 const refresh=useCallback(async(signal?:AbortSignal)=>{
  // Manual refresh and automatic observation share one serialized read lane.
  while(readPending.current){await readPending.current.catch(()=>{});if(!live.current||signal?.aborted)return;}
  if(!live.current||signal?.aborted)return;
  const read=async()=>{
  const sequence=++readSequence.current;
  const response=await fetch(endpoint,{cache:'no-store',signal});const value=await response.json();
  if(!live.current||signal?.aborted||sequence!==readSequence.current)return;
  if(!response.ok){setState(null);setReceipt(null);setDisabled(value.status==='disabled');throw new Error(value.message||'Photo availability could not be confirmed.');}
  if(value.status!=='enabled'||!Array.isArray(value.versions))throw new Error('Photo response could not be confirmed.');
  if(identityKey.current!==value.recoveryKey){
   setSelected([]);setReceipt(null);setChecked([]);setNames({});setReplace('');
  }else{
   const available=new Set(value.versions.filter((v:State['versions'][number])=>v.status==='accepted').map((v:State['versions'][number])=>v.id));
   setSelected(previous=>previous.filter(id=>available.has(id)));
   setReceipt(previous=>previous&&previous.id===value.release?.id&&previous.revision===value.revision&&value.release?.state==='review_pending'?previous:null);
  }
  identityKey.current=value.recoveryKey;
  setState(value);setDisabled(false);setMessage(value.gallery?'Approved photos are ready.':value.packageJob?.status==='needs_attention'?'Package preparation needs operator attention. No ready release has been confirmed.':value.packageJob?.status==='retryable'?'Package preparation is paused. Use Prepare private packages to retry the saved approved job.':value.release?.state==='packaging'?'The approved job is retained. Checking package status does not prove a worker is running. You may leave; this stops checking, not the saved job.':'Photos remain private until approval and all packages are verified.');
  return value as State;
  };
  const pending=read();readPending.current=pending;
  try{return await pending;}finally{if(readPending.current===pending)readPending.current=null;}
 },[endpoint]);
 useEffect(()=>{live.current=true;const controller=new AbortController();void refresh(controller.signal).catch(e=>{if(live.current&&!controller.signal.aborted)setMessage(e.message);});return()=>{live.current=false;controller.abort();};},[refresh]);
 const polling=state?.release?.state==='packaging'&&['pending','running'].includes(state.packageJob?.status??'');
 const pollIdentity=state?.recoveryKey,pollRelease=state?.release?.id;
 useEffect(()=>{
  if(!polling)return;
  return startFinalsPolling({visibility:document,read:async signal=>{
   const value=await refresh(signal);
   return !!value&&value.recoveryKey===pollIdentity&&value.release?.id===pollRelease&&value.release?.state==='packaging'&&['pending','running'].includes(value.packageJob?.status??'');
  },onStop:reason=>{if(live.current&&reason!=='terminal')setMessage('Automatic status checking paused. Refresh to check again. The approved job is retained; leaving this page does not cancel it.');}});
 },[polling,pollIdentity,pollRelease,pollGeneration,refresh]);
 useFinalsDirty(selected.length>0||busy);
 async function post(body:unknown){const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Finals-Identity':state?.recoveryKey??''},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(data.error||'Operation could not be confirmed.');return data;}
 async function run(fn:()=>Promise<unknown>){
  if(running.current)return;
  running.current=true;setBusy(true);setReceipt(null);
  try{await fn();}catch{
   if(live.current){setState(null);setMessage('Photo finals could not be confirmed. Refresh, then reselect the same JPEGs to resume. Check retained uploads if a file still fails.');}
  }finally{running.current=false;if(live.current)setBusy(false);}
 }
 async function upload(files:FileList|null){if(!files?.length)return;
  const inputs=Array.from(files);if(inputs.length>32||inputs.some(f=>f.type!=='image/jpeg'||f.size<1||f.size>33554432)){setMessage('Choose up to 32 finished JPEGs, no larger than 32 MiB each.');return;}
  if(state?.gallery&&!window.confirm('A changed JPEG can start a new batch and take the current gallery offline. Unchanged files from a prior release cannot be combined across batches. Continue with a new review?'))return;
  await run(async()=>{if(!state?.recoveryKey)throw new Error('Upload identity unavailable');
   const results:CheckedFile[]=[];
   const seen=new Map<string,string>();
   const confirmFile=(file:File,hash:string,id:string,reused:boolean)=>{
    if(!id)throw Error('No verified photo');
    seen.set(hash,id);
    results.push({name:file.name,id,reused});
   };
   setChecked([]);
   const locked=async()=>{
   for(const file of inputs){if(!live.current)return;setMessage('Keep this tab open · '+(results.length+1)+' of '+inputs.length+' · Verifying '+file.name+'…');const bytes=await file.arrayBuffer();const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(!live.current)return;
    const duplicate=seen.get(sha256);
    if(duplicate){confirmFile(file,sha256,duplicate,true);continue;}
    let saved;
    try{saved=rememberUpload(localStorage,state.recoveryKey!,{sha256,byteSize:file.size});}
    catch{saved={requestId:crypto.randomUUID(),intentId:crypto.randomUUID(),sha256,byteSize:file.size};} // Server inventory remains authoritative when storage is unavailable.
    const intent=await post({op:'intent',...saved});
    if(intent.status==='accepted'){confirmFile(file,sha256,intent.versionId,true);continue;}
    if(!live.current)return;
    if(intent.status==='uploaded'){const accepted=await post({op:'complete',jobId:intent.jobId});if(accepted.status!=='accepted')throw new Error('Acceptance pending');confirmFile(file,sha256,accepted.versionId,true);continue;}
    if(intent.status!=='awaiting_upload'||!intent.upload)throw new Error('Upload not available');
    const capability=new URL(intent.upload.url,location.origin);
    const expiry=Date.parse(intent.upload.expiresAt);
    const hosted=state.uploadDestination?validateHostedFinalsPut(state.uploadDestination,intent.upload,intent.jobId,sha256):null;
    // Synthetic loopback keeps the existing same-origin transport. Every hosted
    // upload must instead match the independently admitted private store.
    const sameOrigin=!state.uploadDestination&&capability.origin===location.origin&&!capability.username&&!capability.password&&!capability.hash&&Number.isFinite(expiry)&&expiry>Date.now();
    if(!sameOrigin&&!hosted)throw new Error('Unsupported upload capability');
    // A failed/lost PUT response may have committed. Only the canonical worker
    // can attest acceptance; it also rejects missing or mismatched bytes.
    await fetch(hosted?.url??capability,{method:'PUT',headers:hosted?.headers??intent.upload.headers,body:bytes,redirect:'error',...(hosted?{credentials:'omit',referrerPolicy:'no-referrer'}:{})}).catch(()=>null);
    if(!live.current)return;
    const accepted=await post({op:'complete',jobId:intent.jobId});if(accepted.status!=='accepted')throw new Error('Acceptance pending');
    confirmFile(file,sha256,accepted.versionId,false);
   }};
   if(!navigator.locks)throw new Error('Cross-tab upload locking unavailable');
   let stopped=false;
   try{await navigator.locks.request('pixel-finals:'+state.recoveryKey,locked);}catch{stopped=true;}
   const latest=await refresh();
   if(!latest||latest.recoveryKey!==state.recoveryKey)return;
   setNames(previous=>({...previous,...Object.fromEntries(results.map(file=>[file.id,file.name]))}));
   if(stopped){
    setMessage('Photo finals could not be confirmed. '+results.length+' of '+inputs.length+' verified. Refresh and reselect the same JPEGs to resume at '+(inputs[results.length]?.name??'the interrupted file')+'. Check retained uploads for expired files.');
   }else{
    setChecked(results);
    setMessage('Upload checked. You can close this tab. Save your review order before leaving to keep the selection.');
   }
  });
 }
 function change(next:string[]){setSelected(next);setReceipt(null);setReplace('');}
 const accepted=state?.versions.filter(v=>v.status==='accepted').map(v=>v.id)??[];
 const report=batchReview(checked,accepted);
 const draft=state?.draft;
 const hasDraft=!!draft?.length&&draft.every(id=>accepted.includes(id));
 const changingRelease=!!state?.gallery;
 const downloads=selectDeliverySources([...incumbent,...(state?.gallery?.downloads??[])],{pixelFallbackEnabled:!!state?.gallery,pixelPackageSetComplete:!!state?.gallery});
 return <section aria-label={operator?'Finished photo finals':'Private photo gallery'} aria-busy={busy} className="min-w-0 space-y-4 rounded-md border border-slate-200 bg-white p-4 text-slate-900">
  {!state?.gallery&&<div><h2 className="text-lg font-semibold">{operator?'Finished photos':'Your approved photos'}</h2><p className="mt-1 text-sm text-slate-600">{operator?'Add finished JPEGs and approve their order.':'Private gallery and downloads for this shoot.'} Available iGUIDE ZIPs take priority for each format.</p></div>}
  <p role="status" className="break-words text-sm text-slate-600">{message}</p>
  {operator&&state&&!state.release&&state.lightroom&&<LightroomSync key={state.recoveryKey} bookingId={bookingId} selected={selected} busy={busy} review={versions=>run(async()=>{
    const latest=await refresh();
    if(!latest||latest.recoveryKey!==state.recoveryKey||latest.release||versions.some(id=>!latest.versions.some(v=>v.id===id&&v.status==='accepted')))throw new Error('Review changed');
    change(versions);setMessage('Lightroom picks selected. Check their order before approval.');
  })}/>}
  {!disabled&&<button className={button} disabled={busy} onClick={()=>void run(()=>refresh())}>Refresh photo status</button>}
  {operator&&state&&<details data-photo-uploads open={!state.gallery} className="space-y-4 rounded-xl border border-slate-200 p-4">
   <summary className="cursor-pointer text-sm font-semibold text-realtor-primary">{state.gallery?"Add photos or revise the delivery":"Upload and approve photos"}</summary>
   <details className="text-slate-600"><summary className="cursor-pointer py-2 text-xs font-medium">Upload recovery</summary>
   <button className={button} disabled={busy} onClick={()=>void run(async()=>{const inventory=await post({op:'inventory'});if(!Array.isArray(inventory.items)||inventory.hasMore)throw new Error('Inventory requires operator support');const pending=inventory.items.filter((item:{completedAt:string|null})=>!item.completedAt);const expired=pending.filter((item:{expiresAt:string})=>Date.parse(item.expiresAt)<=Date.now());setMessage(`Authorized inventory: ${inventory.items.length} retained uploads, ${pending.length} incomplete, ${expired.length} expired. Reselect the same JPEGs to resume unexpired uploads. Expired intents remain retained; no replacement or deletion was performed.`);})}>Check retained uploads</button>
   <button className={button} disabled={busy} onClick={()=>{if(window.confirm('Reconcile expired uploads? Original objects and intent identities are retained; nothing is deleted or uploaded.'))void run(async()=>{const result=await post({op:'reconcile'});await refresh();if(live.current)setMessage(`${result.settled} expired intents settled and retained. No objects were deleted or uploaded.`);});}}>Reconcile expired uploads</button>
   </details>
   <label className="block text-sm font-medium">Upload finished JPEGs<input aria-label="Upload finished JPEGs" className="mt-2 block min-h-11 w-full min-w-0 max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-realtor-primary file:px-4 file:font-semibold file:text-white" type="file" accept="image/jpeg,.jpg,.jpeg" multiple disabled={busy} onChange={e=>{void upload(e.target.files);e.target.value='';}}/></label>
   <p className="text-sm text-slate-600">Finish locally first. Choose up to 32 final JPEGs at a time, 32 MiB each. Keep this tab open during upload. Reselect the same files after an interruption.</p>
   {changingRelease&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">A new batch or review replaces the active release. Downloads can go offline until approval and packaging. Check any scheduled delivery first.</p>}
   {!!checked.length&&<div className="space-y-2 rounded-xl bg-realtor-primary/5 p-3 text-sm">
    <p>{report.ids.length} unique in this batch · {report.reused} reused · {report.repeated} duplicates skipped</p>
    {report.unavailable>0&&<p role="alert">{report.unavailable} outside the current batch. Check retained uploads before continuing.</p>}
    {!!report.gaps.length&&<p>Check numbering before {report.gaps.join(', ')}. A file may be missing.</p>}
    {!!report.conflicts.length&&<p role="alert">Different files share a name · {report.conflicts.join(', ')}. Compare them and select manually.</p>}
    <button type="button" className={button} disabled={busy||!!report.unavailable||!!report.conflicts.length||!report.ids.length}
     onClick={()=>change([...new Set([...selected,...report.ids])])}>{selected.length?'Append new photos in file order':'Select batch in file order'}</button>
   </div>}
   {hasDraft&&<button type="button" className={button} disabled={busy} onClick={()=>change(draft)}>Restore saved order · {draft.length}</button>}
   <p className="text-sm font-medium">{selected.length} selected · {accepted.length} available · {state.versions.length-accepted.length} unverified</p>
   {replace&&<p role="status">Choose an unselected JPEG for position {selected.indexOf(replace)+1}. The old file stays private. <button type="button" className={button} onClick={()=>setReplace('')}>Cancel replacement</button></p>}
   {state.release&&<p className="text-sm">Release {state.release.revision}: <strong>{state.release.state}</strong></p>}
   <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Review uploaded photos">{state.versions.map((v,index)=><li key={v.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-md border border-slate-200 p-2">
    {v.previewUrl&&/* eslint-disable-next-line @next/next/no-img-element */<img src={v.previewUrl} alt={'Candidate photo '+(index+1)} loading="lazy" className="aspect-[3/2] w-full rounded-lg object-contain"/>}
    {names[v.id]&&<span className="w-full break-all text-sm">{names[v.id]}{Object.values(names).filter(n=>n===names[v.id]).length>1?' · Same name, different JPEG':''}</span>}
    {selected.includes(v.id)?<button type="button" className={button} disabled={busy} onClick={()=>{setReceipt(null);setReplace(v.id);}}>Replace #{selected.indexOf(v.id)+1}</button>:
     replace&&v.status==='accepted'&&<button type="button" className={button} disabled={busy} onClick={()=>change(replaceAt(selected,replace,v.id))}>Use photo {index+1} instead</button>}
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" aria-label={'Select photo '+(index+1)} checked={selected.includes(v.id)} disabled={busy||v.status!=='accepted'} onChange={()=>change(selected.includes(v.id)?selected.filter(x=>x!==v.id):[...selected,v.id])}/>Photo {index+1} · {v.status}</label>
    {selected.includes(v.id)&&<div className="flex items-center gap-2"><span className="text-xs">Position {selected.indexOf(v.id)+1}</span><button className={button} aria-label={'Move photo '+(index+1)+' earlier'} disabled={busy||selected.indexOf(v.id)===0} onClick={()=>{const next=[...selected],n=next.indexOf(v.id);[next[n-1],next[n]]=[next[n],next[n-1]];change(next);}}>Earlier</button></div>}
   </li>)}</ol>
   <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||!!replace||!selected.length} onClick={()=>{
    if(changingRelease&&!window.confirm('Saving a new review takes the current release offline until approved and packaged. Continue?'))return;
    void run(async()=>{const owner=state.recoveryKey;const draft=await post({op:'prepare',batchId:state.batchId,releaseId:crypto.randomUUID(),expectedRevision:state.revision,versionIds:selected});const latest=await refresh();if(!live.current||identityKey.current!==owner)return;if(latest?.release?.id!==draft.id||latest?.revision!==draft.revision)throw Error('Review changed');setReceipt(draft);setMessage('Review snapshot saved. Approve only if these selected photos and their order are final.');});}}>Save review order</button>
   {receipt&&<button className={button+' border-blue-600 text-blue-700'} disabled={busy} onClick={()=>{const approved=receipt;void run(async()=>{const result=await post({op:'approve',releaseId:approved.id,revision:approved.revision,manifestSha256:approved.manifestSha256});if(result.status!=='packaging')throw new Error('Approval unconfirmed');setSelected([]);await refresh();});}}>Approve selected finals</button>}
   {state.release?.state==='packaging'&&state.packageJob?.status!=='needs_attention'&&<button className={button} disabled={busy} onClick={()=>void run(async()=>{const owner=state.recoveryKey;const result=await post({op:'work'});if(result.status!=='packaging')throw new Error('Scheduling unconfirmed');if(!live.current||identityKey.current!==owner)return;setState(current=>current?{...current,packageJob:{status:'pending'}}:current);setPollGeneration(n=>n+1);setMessage('Preparation requested for the saved approved job. Checking status; this is not confirmation that packages are ready. You may leave without cancelling the job.');})}>Prepare private packages</button>}</div>
  </details>}
  {operator&&state?.gallery&&<p className="text-sm text-slate-700">{state.studioPropertyId?"Open a photo to stage or declutter it. Saving a reviewed copy adds it to the realtor’s gallery.":"Staging is unavailable for this gallery. Check the studio pilot settings."}</p>}
  {state?.gallery&&<FinalsGallery key={state.gallery.releaseId} items={state.gallery.items} delivery={state.delivery?{...state.delivery,bookingId,operator,releaseId:state.gallery.releaseId}:undefined} studio={operator && state.studioPropertyId ? {propertyId:state.studioPropertyId,bookingId,presetsOnly:true,roomEnabled:state.roomEnabled} : undefined}/> }
  {!!downloads.length&&<div className="flex flex-wrap gap-2">{downloads.map(d=>{
   const packageId=d.url.startsWith(endpoint+'?download=')?d.url.slice((endpoint+'?download=').length):null;
   return packageId&&d.source==='pixel_release'&&state?.resumable?.packageIds.includes(packageId)?<ResumableDownload key={state.resumable.identity+':'+packageId} endpoint={endpoint+'/resume'} identity={state.resumable.identity} packageId={packageId} packageType={d.slot==='photos_mls'?'web':'originals'} label={d.label}/>:<a key={d.slot??d.url} href={d.url} className={button}>{d.label}</a>;
  })}</div>}
 </section>;
}
