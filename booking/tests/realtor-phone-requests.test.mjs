import test from "node:test";
import assert from "node:assert/strict";
import { loadSource, resultQuery } from "./helpers/source-module.mjs";

const id = "34000000-0000-4000-8000-000000000001";
function fixture({role = "realtor", enabled = true, sms = false, admin = true, result = "requested"} = {}) {
  const calls = [], paths = [];
  const methods = {
    methodsEnabled:()=>enabled, smsReady:()=>sms,
    normalizeMethod:(_kind, value)=>value === "invalid" ? null : value.replace(/\D/g,""),
    confirmOwner:async (_owner, password)=>password === "test only",
    startVerification:async (...args)=>{calls.push(["challenge",...args.slice(1)]);return id;},
  };
  const dependencies = {
    "next/cache":{revalidatePath:path=>paths.push(path)},
    "@/lib/auth/require-user":{requireUser:async()=>({userId:"agent",organizationId:"a",role,email:"agent@example.invalid",phone:"9055550100"})},
    "@/lib/auth/require-admin":{requireAdmin:async()=>{
      if (!admin) throw Error("Admin required");
      return {userId:"reviewer",organizationId:"a"};
    }},
    "@/lib/realtors/email-routes":{routingEnabled:()=>true},
    "@/lib/realtors/sign-in-methods":methods,
    "@/lib/supabase/server":{getServiceSupabase:()=>({
      rpc:async(name,args)=>{calls.push([name,{...args}]);return {data:result};},
      from:name=>{calls.push(["from",name]);return resultQuery({data:[{id}]},calls);},
    })},
  };
  const {changeMethod}=loadSource("app/portal/account/actions.ts",dependencies);
  const {reviewPhoneRequest}=loadSource("app/admin/realtors/phone-actions.ts",dependencies);
  const form=new FormData();
  for (const [name,value] of Object.entries({
    action:"start", password:"test only", kind:"phone", identifier:"905-555-0199",
    organization_id:"other", profile_id:"other", reviewer:"other", request:id, decision:"approve",
  })) form.set(name,value);
  return {calls,paths,form,change:()=>changeMethod({},form),review:()=>reviewPhoneRequest({},form)};
}

test("without SMS a confirmed owner can request a phone only for their own account",async()=>{
  const t=fixture();
  assert.match((await t.change()).success,/Request sent/);
  assert.deepEqual(t.calls,[["request_realtor_phone",{p_org:"a",p_owner:"agent",p_phone:"9055550199"}]]);
  assert.deepEqual(t.paths.sort(),["/admin/realtors","/portal/account"]);
  for(const options of [{role:"admin"},{enabled:false},{password:"wrong"},{identifier:"invalid"},{identifier:"9055550100"}]){
    const blocked=fixture(options);
    for(const key of ["identifier","password"]) if(key in options) blocked.form.set(key,options[key]);
    assert.ok((await blocked.change()).error);
    assert.deepEqual(blocked.calls,[]);
  }
});

test("a cancellation is scoped to the owner and can never remove an approved alias",async()=>{
  const t=fixture();
  t.form.set("action","cancel-phone");t.form.set("id",id);
  assert.ok((await t.change()).success);
  assert.deepEqual(JSON.parse(JSON.stringify(t.calls)),[
    ["from","realtor_phone_requests"],["update",{status:"cancelled",phone:null}],
    ["eq","organization_id","a"],["eq","profile_id","agent"],["eq","id",id],
    ["in","status",["pending","declined"]],["select","id"],
  ]);
});

test("approval requires admin access and explicit confirmation, and trusts only the stored request",async()=>{
  const denied=fixture({admin:false});
  await assert.rejects(denied.review(),/Admin required/);
  const t=fixture({result:"approved"});
  assert.ok((await t.review()).error);
  assert.equal(t.calls.length,0);
  t.form.set("confirmed","on");
  assert.ok((await t.review()).success);
  assert.deepEqual(t.calls,[["review_realtor_phone",{p_org:"a",p_reviewer:"reviewer",p_request:id,p_approve:true}]]);
  assert.deepEqual(t.paths.sort(),["/admin/realtors","/portal/account"]);
  for (const result of ["invalid","unavailable",null]) {
    const stale=fixture({result});
    stale.form.set("confirmed","on");
    assert.ok((await stale.review()).error);
  }
  const declined=fixture({result:"declined"});
  declined.form.set("decision","decline");
  assert.ok((await declined.review()).success);
  assert.equal(declined.calls[0][1].p_approve,false);
});

test("the manual path leaves email codes and configured SMS challenges intact",async()=>{
  for(const [kind,sms] of [["email",false],["notifications",false],["phone",true]]){
    const t=fixture({sms});
    t.form.set("kind",kind);
    assert.equal((await t.change()).challenge,id);
    assert.equal(t.calls[0][0],"challenge");
  }
});
