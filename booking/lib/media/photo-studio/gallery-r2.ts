import 'server-only';
import {GetObjectCommand,ListObjectsV2Command,PutObjectCommand,S3Client} from '@aws-sdk/client-s3';
import {NodeHttpHandler} from '@smithy/node-http-handler';
import {createGalleryCopies,type CopyStore} from './gallery-copy.mjs';

const required=(k:string,re:RegExp)=>{
 const value=process.env[k];
 if(!value||!re.test(value))throw new Error('private copy storage config');
 return value;
};
function status(err:unknown){
 return typeof err==='object'&&err&&'$metadata' in err?(err as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode:undefined;
}
function config(){
 if(process.env.VERCEL_ENV!=='production'||process.env.LISTING_STUDIO_SAVE_COPIES!=='true'||
    process.env.LISTING_STUDIO_COPY_STORAGE_ACK!=='dedicated-private-bucket-retention-verified-v1')throw new Error('private gallery disabled');
 const account=required('LISTING_STUDIO_COPY_R2_ACCOUNT_ID',/^[a-f0-9]{32}$/);
 const bucket=required('LISTING_STUDIO_COPY_R2_BUCKET',/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
 const accessKeyId=required('LISTING_STUDIO_COPY_R2_ACCESS_KEY_ID',/^[a-f0-9]{32}$/);
 const secretAccessKey=required('LISTING_STUDIO_COPY_R2_SECRET_ACCESS_KEY',/^[a-f0-9]{64}$/);
 const receiptKey=required('LISTING_STUDIO_COPY_RECEIPT_KEY_HEX',/^[a-f0-9]{64}$/);
 if([process.env.PHOTO_FINALS_R2_BUCKET,process.env.LISTING_STUDIO_R2_QUOTA_BUCKET].includes(bucket)||
    [process.env.PHOTO_FINALS_R2_ACCESS_KEY_ID,process.env.LISTING_STUDIO_R2_ACCESS_KEY_ID].includes(accessKeyId)||
    [process.env.PHOTO_FINALS_R2_SECRET_ACCESS_KEY,process.env.LISTING_STUDIO_R2_SECRET_ACCESS_KEY,receiptKey].includes(secretAccessKey)||
    [process.env.PHOTO_FINALS_R2_SECRET_ACCESS_KEY,process.env.LISTING_STUDIO_R2_SECRET_ACCESS_KEY].includes(receiptKey))throw new Error('copy storage must be separate');
 return {account,bucket,accessKeyId,secretAccessKey,receiptKey};
}
export function galleryCopyConfigured(){try{config();return true}catch{return false}}
export function roomStagingConfigured(){
 return process.env.LISTING_STUDIO_STAGE_ROOM==='true'&&galleryCopyConfigured();
}
export function getGalleryCopyRuntime(){
 const {account,bucket,accessKeyId,secretAccessKey,receiptKey}=config();
 const newClient=()=>new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,
  credentials:{accessKeyId,secretAccessKey},maxAttempts:1,
  requestHandler:new NodeHttpHandler({connectionTimeout:3000,requestTimeout:10000,throwOnRequestTimeout:true,socketTimeout:10000}),
  requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
 const store:CopyStore={
  async putIfAbsent(key,bytes){
   const client=newClient();
   try{
    await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:'image/jpeg',CacheControl:'private, no-store',IfNoneMatch:'*'}),{abortSignal:AbortSignal.timeout(12000)});
    return 'written';
   }catch(err){if(status(err)===412)return 'exists';throw err;}finally{client.destroy()}
  },
  async read(key,max){
   const client=newClient();
   try{
    const obj=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(12000)});
    const body=obj.Body;
    if(!body||!('destroy' in body))throw new Error('unexpected copy stream');
    if(!Number.isSafeInteger(obj.ContentLength)||!obj.ContentLength||obj.ContentLength>max||obj.ContentType!=='image/jpeg'){
     body.destroy();throw new Error('invalid copy object');
    }
    const chunks:Buffer[]=[];let length=0;
    try{
     for await(const part of body){const bytes=Buffer.isBuffer(part)?part:Buffer.from(part);length+=bytes.length;
      if(length>max)throw new Error('private copy too large');chunks.push(bytes)}
     if(length!==obj.ContentLength)throw new Error('incomplete copy object');
     return Buffer.concat(chunks,length);
    }finally{if(!body.destroyed)body.destroy()}
   }catch(err){if(status(err)===404)return null;throw err}finally{client.destroy()}
  },
  async list(prefix,max){
   const client=newClient();
   try{const result=await client.send(new ListObjectsV2Command({Bucket:bucket,Prefix:prefix,MaxKeys:max}),{abortSignal:AbortSignal.timeout(12000)});
   if(result.IsTruncated)throw new Error('private copy listing exceeds limit');
   return (result.Contents??[]).flatMap(x=>typeof x.Key==='string'?[x.Key]:[]);
   }finally{client.destroy()}
  },
 };
 return createGalleryCopies({delivery:true,secret:Buffer.from(receiptKey,'hex'),store});
}
