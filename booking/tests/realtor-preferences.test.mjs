import assert from 'node:assert/strict';
import test from 'node:test';
import {loadSource} from './helpers/source-module.mjs';

const first = 'a0000000-0000-4000-8000-000000000021';
const second = 'a0000000-0000-4000-8000-000000000022';
function fixture(reply) {
  const requests=[];
  const routes=loadSource('lib/realtors/email-routes.ts',{
    '@/lib/supabase/server':{getServiceSupabase:()=>({rpc:async (name,args)=>{
      requests.push([name,args.p_org,args.p_booking]);
      return reply;
    }})}
  });
  return {routes,requests};
}
test('the preferences form uses references and ignores repeated copies and the main delivery recipient',()=>{
  const {routes}=fixture();
  assert.equal(routes.routingEnabled(),false);
  const f=new FormData();
  for(const key of ['booking','delivery','billing'])f.set(key,'');
  assert.equal(routes.choicesFrom(f).length,0);
  f.set('delivery',first);
  for(const value of [first,second,second])f.append('delivery_cc',value);
  assert.deepEqual(JSON.parse(JSON.stringify(routes.choicesFrom(f))),[
    {channel:'delivery',method_id:first},{channel:'delivery_cc',method_id:second},
  ]);
  f.append('booking',first);
  assert.throws(()=>routes.choicesFrom(f));
  f.delete('booking');
  assert.throws(()=>routes.choicesFrom(f));
  f.set('booking','arbitrary@example.invalid');
  assert.throws(()=>routes.choicesFrom(f));
});
test('only validated organization and booking routes reach senders, with null for untouched accounts',async()=>{
  const data={booking:'agent@example.invalid',delivery:'media@example.invalid',
    billing:'office@example.invalid',copies:['team@example.invalid']};
  const {routes,requests}=fixture({data});
  const result=await routes.bookingRoutes('org','id');
  assert.deepEqual(requests,[['booking_email_routes','org','id']]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),data);
  assert.equal(await fixture({data:null}).routes.bookingRoutes('org','id'),null);
  for(const reply of [{error:{message:'offline'}},{data:{...data,billing:''}},
    {data:{...data,copies:['one@example.invalid, two@example.invalid']}},
    {data:{...data,booking:'first@example.invalid\nCc:two@example.invalid'}}]) {
    await assert.rejects(fixture(reply).routes.bookingRoutes('org','id'));
  }
});
