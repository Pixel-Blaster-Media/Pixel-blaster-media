import assert from 'node:assert/strict';
import test from 'node:test';
import * as crypto from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {loadSource} from './helpers/source-module.mjs';
import * as companyWelcome from '../lib/platform/company-welcome.ts';
import {beforeDecemberBookingUi} from './helpers/booking-december-ui-boundary.mjs';

test('alternate phone help is the sole change to admin contact editing', () => {
  const file = 'app/admin/realtors/RealtorProfileCard.tsx';
  const cwd = new URL('../', import.meta.url);
  const source = readFileSync(new URL(file,cwd),'utf8');
  assert.match(source,/Contact only/);
  assert.equal(beforeDecemberBookingUi(file,source),execFileSync('git',['show','6625ff5:booking/'+file],{cwd,encoding:'utf8'}));
});

const owner = {userId:'person',organizationId:'studio',email:'owner@example.invalid',role:'realtor'};
function fixture({skip=false,phone=false,wrong=false}={}) {
  const requests=[],messages=[],signouts=[];
  const env = {REALTOR_CONTACT_METHODS:'1',REALTOR_VERIFICATION_SECRET:'x'.repeat(32)};
  if (phone) Object.assign(env,{TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_MESSAGING_SERVICE_SID:'MG'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'fake'});
  const methods=loadSource('lib/realtors/sign-in-methods.ts',{
    'node:crypto':crypto,
    '@/lib/supabase/server':{getServiceSupabase:()=>({
      auth:{admin:{signOut:async (_,mode)=>signouts.push(mode)}},
      rpc:async (name,args)=>{
        requests.push({name,...args});
        return {data:name==='begin_realtor_method'?true:requests[0].p_proof===args.p_proof?'verified':'invalid'};
      },
    })},
    '@/lib/organizations/default':{DEFAULT_ORGANIZATION_ID:'studio'},
    '@/lib/auth/set-session-cookie':{signInWithPasswordREST:async()=>({ok:true,tokens:{access_token:'synthetic'}})},
    '@/lib/auth/verified-access-token':{requireVerifiedAccessToken:async()=>({id:wrong?'other':owner.userId,email:owner.email})},
    '@/lib/email/resend':{sendEmail:async message=>{messages.push(message);return {ok:true,skipped:skip};}},
  },{process:{env},AbortSignal,fetch:async (url,request)=>{messages.push({url,request});return {ok:true};}});
  return {methods,requests,messages,signouts};
}

test('normalization, owner binding and scoped reauthentication never use delivery CCs',async()=>{
  const {methods,signouts}=fixture();
  assert.equal(methods.normalizeMethod('phone','+1 (905) 555-0123'),'9055550123');
  assert.equal(methods.normalizeMethod('phone','123'),null);
  assert.equal(methods.normalizeMethod('email',' Agent+2@Example.Invalid '),'agent+2@example.invalid');
  assert.equal(methods.normalizeMethod('email','agent@example.invalid\nCc:test@example.invalid'),null);
  assert.equal(await methods.confirmOwner(owner,'secret'),true);
  assert.deepEqual(signouts,['local']);
  assert.equal(await fixture({wrong:true}).methods.confirmOwner(owner,'secret'),false);
  assert.equal(await methods.confirmOwner({...owner,role:'admin'},'secret'),false);
});
test('email challenge stores only a bound proof, a skipped provider never reports success',async()=>{
  const {methods,messages,requests}=fixture();
  const id=await methods.startVerification(owner,'email','alt@example.invalid',false);
  const code=messages[0].text.match(/\b\d{6}\b/)[0];
  assert.equal(messages[0].to,'alt@example.invalid');
  assert.equal(requests[0].p_login,false);
  assert.match(requests[0].p_proof,/^[a-f0-9]{64}$/);
  assert.equal(await methods.finishVerification(owner,id,code),'verified');
  assert.equal(await methods.finishVerification({...owner,userId:'other'},id,code),'invalid');
  assert.equal(await methods.finishVerification(owner,crypto.randomUUID(),code),'invalid');
  assert.equal(await fixture({skip:true}).methods.startVerification(owner,'email','alt@example.invalid',true),null);
});
test('phone verification is disabled without a sender and uses the submitted number with one configured',async()=>{
  const {methods,messages}=fixture({phone:true});
  assert.equal(await fixture().methods.startVerification(owner,'phone','9055550100',true),null);
  assert.ok(await methods.startVerification(owner,'phone','9055550100',true));
  assert.equal(messages.length,1);
  assert.equal(messages[0].request.body.get('To'),'+19055550100');
  assert.match(messages[0].request.body.get('Body'),/\b\d{6}\b/);
});

test('a realtor email link goes only to the primary inbox without exposing it on the confirmation page',async()=>{
  const requests=[];
  const link=loadSource('app/auth/sign-in/actions.ts',{
    '@/lib/platform/company-welcome':companyWelcome,
    'next/headers':{headers:async()=>({get:()=>null})},
    'next/navigation':{redirect:url=>{throw new Error(url)}},
    '@/lib/auth/account-destination':{safePostAuthPath:v=>v},
    '@/lib/auth/email-return':{beginEmailReturn:async()=>()=>{}},
    '@/lib/supabase/server':{getServerSupabase:async()=>({auth:{signInWithOtp:async args=>{requests.push(args);return {}}}})},
    '@/lib/realtors/sign-in-methods':{portalEmailAlias:async()=>owner},
  },{process:{env:{NEXT_PUBLIC_APP_URL:'https://studio.example.invalid',REALTOR_CONTACT_METHODS:'1'}}});
  const form=new FormData();
  form.set('email','alt@example.invalid');
  for(const audience of ['realtor','company']){
    form.set('next','/auth/continue?audience='+audience+'&next=%2Fportal');
    await assert.rejects(link.sendMagicLink(null,form),{message:'/auth/check-email?email=alt%40example.invalid'});
  }
  assert.deepEqual(requests.map(r=>r.email),[owner.email,'alt@example.invalid']);
  assert.ok(requests.every(r=>r.options.shouldCreateUser===false));
});
