'use client';
/* eslint-disable @next/next/no-img-element -- Session-bound private images bypass shared optimization. */
import {useEffect,useRef,useState} from 'react';
import PhotoStudio, {type StudioBalance} from './PhotoStudio';
import StageRoom from './StageRoom';

type Item={id:string;url:string};
type Saved={sourceId:string;mode:"stage"|"declutter"};
type StudioContext={propertyId:string;bookingId:string;fixturePreview?:boolean;presetsOnly?:boolean;roomEnabled?:boolean;balance?:StudioBalance};
const control='min-h-11 min-w-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600';
function usePhotoBalance(url:string|null):StudioBalance|undefined{
 const [revision,refresh]=useState(0);
 const [snapshot,setSnapshot]=useState<{url:string;revision:number;remaining:number|null}>();
 useEffect(()=>{
  if(!url)return;
  const controller=new AbortController();
  void (async()=>{
   let remaining:number|null=null;
   try{
    const response=await fetch(url,{signal:controller.signal,cache:'no-store',redirect:'error'});
    const value=response.ok?(await response.json())?.remaining:null;
    if(Number.isSafeInteger(value)&&value>=0)remaining=value;
   }catch{/* The server still enforces the quota on every attempt. */}
   if(!controller.signal.aborted)setSnapshot({url,revision,remaining});
  })();
  return()=>controller.abort();
 },[url,revision]);
 if(!url)return undefined;
 return {
  remaining:snapshot?.url===url&&snapshot.revision===revision?snapshot.remaining:undefined,
  refresh:()=>refresh(n=>n+1),
 };
}
export default function FinalsGallery({items,studio:context}:{items:Item[];studio?:StudioContext}){
 const [active,setActive]=useState<number|null>(null);
 const [generation,setGeneration]=useState(0);
 const [saved,setSaved]=useState<Saved[]>([]);
 const base=context?.presetsOnly&&!context.fixturePreview?'/api/portal/photo-studio/'+context.propertyId:null;
 const root=base?base+'/copies':null;
 const bookingId=context?.bookingId;
 const balance=usePhotoBalance(base&&bookingId?base+'/credits?'+new URLSearchParams({bookingId}):null);
 const studio=context?{...context,balance}:undefined;
 useEffect(()=>{
  if(!root||!bookingId)return;
  const c=new AbortController();
  const query=new URLSearchParams({bookingId});
  void (async()=>{
   try{
    const reply=await fetch(root+'?'+query,{cache:'no-store',signal:c.signal});
    const value=reply.ok?await reply.json():null;
    if(c.signal.aborted)return;
    const copyRows:unknown[]=Array.isArray(value?.copies)?value.copies.slice(0,200):[];
    const seen=new Set<string>();
    setSaved(copyRows.flatMap((x:unknown)=>{
     if(!x||typeof x!=='object')return [];
     const {sourceId,mode}=x as {sourceId?:unknown;mode?:unknown};
     if(typeof sourceId!=='string'||!/^[a-f0-9-]{36}$/.test(sourceId)||(mode!=='stage'&&mode!=='declutter'))return [];
     const key=sourceId+':'+mode;
     if(seen.has(key))return [];seen.add(key);
     return [{sourceId,mode}];
    }));
   }catch{if(!c.signal.aborted)setSaved([])}
  })();
  return()=>c.abort();
 },[root,bookingId,generation]);
 return <>
 {studio?.presetsOnly&&studio.roomEnabled&&items.length>=3&&<details className="realtor-theme mb-4 rounded-xl border border-stone-200 bg-white p-4">
  <summary className="cursor-pointer py-2 text-sm font-semibold">Stage a Room · Select 3–5 angles</summary>
  <div className="mt-4"><StageRoom {...studio} items={items} onCopySaved={()=>setGeneration(n=>n+1)}/></div>
 </details>}
 <div aria-label="Approved gallery" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
  {items.map((item,index)=><button key={item.id} type="button" aria-label={'Enlarge photo '+(index+1)} onClick={()=>setActive(index)} className="min-h-11 min-w-11 overflow-hidden rounded-md border border-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"><img src={item.url} alt={'Approved photo '+(index+1)} className="aspect-[4/3] w-full object-cover" loading="lazy"/></button>)}
  {root&&bookingId&&saved.map(({sourceId,mode})=>{
   const sourceIndex=items.findIndex(item=>item.id===sourceId);
   if(sourceIndex<0)return null;
   const url=root+'?'+new URLSearchParams({bookingId,sourceId,mode});
   const label=mode==='stage'?'Virtually staged':'AI edited';
   return <a key={sourceId+':'+mode} href={url} target="_blank" rel="noopener noreferrer" className="min-h-11 min-w-11 overflow-hidden rounded-md border border-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
    <img src={url} alt={label+' copy of photo '+(sourceIndex+1)} className="aspect-[4/3] w-full object-cover" loading="lazy"/>
    <span className="block px-2 py-1 text-xs font-medium">{label} · Photo {sourceIndex+1}</span>
   </a>;
  })}
  {active!==null&&<Preview items={items} initial={active} studio={studio} close={()=>setActive(null)} onCopySaved={()=>setGeneration(n=>n+1)}/>}
 </div></>;
}
function Preview({items,initial,close,studio,onCopySaved}:{items:Item[];initial:number;close:()=>void;studio?:StudioContext;onCopySaved:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [index,setIndex]=useState(initial);
 const [editing,setEditing]=useState(false);
 const editControl=useRef<HTMLButtonElement>(null),backControl=useRef<HTMLButtonElement>(null);
 const changedMode=useRef(false);
 useEffect(()=>{
  if(changedMode.current)(editing?backControl:editControl).current?.focus();
 },[editing]);
 const selectMode=(next:boolean)=>{changedMode.current=true;setEditing(next);};
 useEffect(()=>{
  const node=dialog.current!,opener=document.activeElement as HTMLElement|null;
  const overflow=document.body.style.overflow;document.body.style.overflow='hidden';node.showModal();
  return()=>{node.close();document.body.style.overflow=overflow;if(opener?.isConnected)opener.focus();};
 },[]);
 const move=(n:number)=>setIndex((n+items.length)%items.length);
 return <dialog ref={dialog} aria-label="Photo preview" onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}} onKeyDown={e=>{
  if(editing)return;
  if(e.key==='Tab'){
   const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])')).filter(b=>b.getClientRects().length);
   const first=buttons[0],last=buttons[buttons.length-1];
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
  if(e.key==='ArrowRight'){e.preventDefault();move(index+1);}else if(e.key==='ArrowLeft'){e.preventDefault();move(index-1);}else if(e.key==='Home'){e.preventDefault();setIndex(0);}else if(e.key==='End'){e.preventDefault();setIndex(items.length-1);}
 }} className={"m-auto w-[min(100%,1100px)] max-w-full rounded-md border border-slate-300 bg-slate-50 text-slate-900 backdrop:bg-slate-950/70 "+(editing?"overflow-y-auto realtor-theme":"overflow-hidden")} style={{maxHeight:'100dvh',padding:'max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))'}}>
  {editing && studio ? <div className="space-y-3">
   <header className="flex flex-wrap items-center justify-between gap-2"><button type="button" ref={backControl} className={control} onClick={()=>selectMode(false)}>Back to photo {index+1}</button><button type="button" className={control} onClick={close}>Close preview</button></header>
   <PhotoStudio {...studio} initialGalleryImageId={items[index].id} onCopySaved={onCopySaved}/>
  </div> : <div className="flex min-h-0 flex-col gap-3" style={{maxHeight:'calc(100dvh - 48px - env(safe-area-inset-top) - env(safe-area-inset-bottom))'}}>
   <header className="flex shrink-0 items-center justify-between gap-2"><p aria-live="polite" className="text-sm">Photo {index+1} of {items.length}</p><button autoFocus className={control} onClick={close}>Close preview</button></header>
   <img src={items[index].url} alt={'Approved photo '+(index+1)} className="min-h-0 w-full flex-1 object-contain" style={{maxHeight:'calc(100dvh - 230px - env(safe-area-inset-top) - env(safe-area-inset-bottom))'}}/>
   <nav aria-label="Photo controls" className="flex shrink-0 justify-between gap-2"><button className={control} onClick={()=>move(index-1)}>Previous photo</button>{studio && <button type="button" ref={editControl} className={control} onClick={()=>selectMode(true)}>Edit with AI</button>}<button className={control} onClick={()=>move(index+1)}>Next photo</button></nav>
   <div aria-label="Photo thumbnails" className="flex shrink-0 gap-2 overflow-x-auto">{items.map((item,n)=><button key={item.id} aria-label={'Preview photo '+(n+1)} aria-pressed={n===index} onClick={()=>setIndex(n)} className={'min-h-11 min-w-11 shrink-0 overflow-hidden rounded border-2 '+(n===index?'border-blue-600':'border-transparent')}><img src={item.url} alt="" className="h-11 w-16 object-cover"/></button>)}</div>
  </div>}
 </dialog>;
}
