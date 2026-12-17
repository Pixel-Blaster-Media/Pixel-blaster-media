import 'server-only';
import {createPackageStatusReader} from './operator-status';
import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import type { FinalsIdentity, FinalsRuntime } from './http';
import { loadProductionFinalsConfig } from './production-config';
import { createProductionFinalsDatabase } from './transport';
import { createFinalsPresigner } from './presigner';
import { FinalsR2Storage } from './storage';
/** Construct only after complete production opt-in; never uses development config.
 * Configuration does not replace the external certification/activation gate. */
export async function createProductionFinalsRuntime(identity:FinalsIdentity):Promise<FinalsRuntime|null>{
 try{
  const env=Object.freeze({...process.env}),config=loadProductionFinalsConfig(env,identity.scope);
  return createConfiguredFinalsRuntime(env,identity,config);
 }catch{return null;}
}

type RuntimeConfig = ReturnType<typeof loadProductionFinalsConfig>;
function createConfiguredFinalsRuntime(env:Readonly<Record<string,string|undefined>>,identity:FinalsIdentity,config:RuntimeConfig):FinalsRuntime{
  const client=new S3Client({region:'auto',endpoint:config.endpoint,credentials:{...config.credentials},forcePathStyle:false,maxAttempts:1,
   requestHandler:new NodeHttpHandler({connectionTimeout:5000,requestTimeout:10000,throwOnRequestTimeout:true,socketTimeout:10000}),requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
  const db=createProductionFinalsDatabase(config);
  const destination=new URL(config.endpoint);
  destination.hostname=config.bucket+'.'+destination.hostname;
  return {env,db,uploadDestination:{origin:destination.origin,organizationId:identity.scope.organizationId,temporary:false},readPackageStatus:createPackageStatusReader(config,identity,db),budgets:{totalMs:240_000},storage:new FinalsR2Storage({client,organizationId:identity.scope.organizationId,buckets:{quarantine:config.bucket,masters:config.bucket,delivery:config.bucket}}),issueUpload:createFinalsPresigner(client,db,config.bucket)};
}
