// Origin-wide fence. The empty epoch marker contains no user data or payload.
export const DOWNLOAD_LOCK='pixel-resume-lifecycle';
const CHANNEL='pixel-resume-cleanup';
const EPOCH='pixel-resume-epoch-';
const DOWNLOAD_FILE = /^pixel-resume-[a-f0-9]{64}\.zip$/;
const OWNER_KEY = 'pixel-resume-owner';
type DownloadDirectory = FileSystemDirectoryHandle & {keys(): AsyncIterableIterator<string>};

async function downloadDirectory(): Promise<DownloadDirectory> {
  return await navigator.storage.getDirectory() as DownloadDirectory;
}
const stops=new Set<()=>void>();
let channel:BroadcastChannel|undefined;
function listen(){
 if(!channel&&typeof BroadcastChannel!=='undefined'){
  channel=new BroadcastChannel(CHANNEL);
  channel.onmessage=()=>{for(const stop of stops)stop();};
 }
}
export function onDownloadCleanup(stop:()=>void){listen();stops.add(stop);return()=>{stops.delete(stop);if(!stops.size){channel?.close();channel=undefined;}};}
export async function readDownloadEpoch(){
 const entries=await downloadDirectory();
 let epoch='';
 for await(const name of entries.keys())if(name.startsWith(EPOCH)){if(epoch)throw Error('ambiguous_epoch');epoch=name;}
 return epoch;
}
export async function captureDownloadEpoch(){
 const existing=await navigator.locks.request(DOWNLOAD_LOCK,{mode:'shared'},readDownloadEpoch);if(existing)return existing;
 return navigator.locks.request(DOWNLOAD_LOCK,async()=>{
  const epoch=await readDownloadEpoch();if(epoch)return epoch;
  const name=EPOCH+crypto.randomUUID();await(await navigator.storage.getDirectory()).getFileHandle(name,{create:true});return name;
 });
}
// A fresh browser can expose the storage API but reject opening it. Leave
// ownership unset until a subsequent check can inspect the actual files.
async function initializeOwner(owner: string): Promise<"ready" | "retry" | "cleanup"> {
  return navigator.locks.request(DOWNLOAD_LOCK, {signal: AbortSignal.timeout(15000)}, async () => {
    if (localStorage.getItem(OWNER_KEY) !== null) return "cleanup" as const;
    if (Object.keys(localStorage).some(key => key.startsWith("pixel-resume:"))) return "cleanup" as const;

    let directory: DownloadDirectory;
    try {
      directory = await downloadDirectory();
    } catch (error) {
      if (stops.size) throw error;
      return "retry" as const;
    }

    for await (const key of directory.keys()) {
      if (DOWNLOAD_FILE.test(key)) return "cleanup" as const;
    }
    localStorage.setItem(OWNER_KEY, owner);
    return "ready" as const;
  });
}

export function watchDownloadSession(identity:()=>Promise<string|null>,intervalMs=15000,onError:()=>void=()=>{}){
 let stopped=false,running=false;
 const check=async()=>{
  if(stopped||running)return;running=true;
  try{
   const owner=(await identity())??'signed-out';if(stopped)return;
   if (localStorage.getItem(OWNER_KEY) === null) {
     const result = await initializeOwner(owner);
     if (result !== 'cleanup' || stopped) return;
   }
   if (localStorage.getItem(OWNER_KEY) !== owner) {
     await clearRetainedDownloads();
     if (!stopped) localStorage.setItem(OWNER_KEY, owner);
   }
  }catch{for(const stop of stops)stop();onError();}finally{running=false;}
 };
 const timer=setInterval(()=>void check(),intervalMs);
 const focus=()=>void check();window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
 const submitted=new WeakSet<HTMLFormElement>();
 const logout=(event:Event)=>{
  const form=event.target;if(!(form instanceof HTMLFormElement)||!form.hasAttribute('data-pixel-logout')||submitted.has(form))return;
  event.preventDefault();event.stopImmediatePropagation();
  void clearRetainedDownloads().then(()=>{localStorage.setItem(OWNER_KEY,'signed-out');}).catch(onError).finally(()=>{submitted.add(form);form.requestSubmit();});
 };
 document.addEventListener('submit',logout,true);void check();
 return()=>{stopped=true;clearInterval(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);document.removeEventListener('submit',logout,true);};
}

export async function clearRetainedDownloads(){
 listen();for(const stop of stops)stop();channel?.postMessage('clear');
 // Queue behind all writers/exports. Cancellation is advisory; this lock is the
 // deletion barrier. A queued stale worker must also validate its epoch.
 await navigator.locks.request(DOWNLOAD_LOCK,{signal:AbortSignal.timeout(15000)},async()=>{
  const root = await downloadDirectory();
  for await (const name of root.keys()) {
    if (DOWNLOAD_FILE.test(name) || name.startsWith(EPOCH)) await root.removeEntry(name);
  }
  await root.getFileHandle(EPOCH+crypto.randomUUID(),{create:true});
  for(const key of Object.keys(localStorage))if(key.startsWith('pixel-resume:'))localStorage.removeItem(key);
 });
}
