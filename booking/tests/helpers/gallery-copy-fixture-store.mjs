// Synthetic local rehearsal only. Do not deploy this adapter to a serverless filesystem.
import {randomUUID} from 'node:crypto';
import {mkdir,open,link,unlink,readdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
const safe=/^v1\/(?:[0-9a-f-]{36}\/){6}(virtually-staged|ai-edited)\.jpg$/;
export function fixtureStore(root) {
  const path=k=>{if(!safe.test(k))throw new Error('invalid object key');return resolve(root,k);};
  return {
   async putIfAbsent(k,bytes){
    const dst=path(k),temp=dst+'.'+randomUUID()+'.tmp';
    await mkdir(dirname(dst),{recursive:true,mode:0o700});
    let h;
    try{h=await open(temp,'wx',0o600);await h.writeFile(bytes);await h.sync();await h.close();h=null;
     try{await link(temp,dst);return 'written'}catch(e){if(e?.code==='EEXIST')return 'exists';throw e}
    }finally{if(h)await h.close();await unlink(temp).catch(e=>{if(e?.code!=='ENOENT')throw e})}
   },
   async list(prefix,max){
    if(!/^v1\/(?:[0-9a-f-]{36}\/){5}$/.test(prefix))throw new Error('invalid prefix');
    try{return (await readdir(resolve(root,prefix),{recursive:true})).filter(x=>x.endsWith('.jpg')).slice(0,max).map(x=>prefix+x);}
    catch(e){if(e?.code==='ENOENT')return [];throw e;}
   },
   async read(k,max){
    const dst=path(k);
    let h;
    try{
     h=await open(dst,'r');
     const s=await h.stat();if(!s.isFile()||s.size>max)throw new Error('invalid private object');
     const bytes=Buffer.alloc(s.size);let offset=0,n;
     while(offset<bytes.length){n=(await h.read(bytes,offset,bytes.length-offset,offset)).bytesRead;if(!n)break;offset+=n}
     if(offset!==bytes.length)throw new Error('incomplete private object');
     return bytes;
    }catch(e){if(e?.code==='ENOENT')return null;throw e}finally{if(h)await h.close()}
   },
  };
}
