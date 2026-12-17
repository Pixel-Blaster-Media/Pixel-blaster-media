import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const {currentListingRow}=createRequire(import.meta.url)('../../../booking/listing-media.ts');
const {resolveFinalsDelivery}=createRequire(import.meta.url)('../../../media/finals/delivery.ts');
const source=readFileSync(new URL('../../../../app/admin/bookings/[id]/actions.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('actions.ts',source,ts.ScriptTarget.Latest,true);
const action=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='sendDeliveryReadyEmail').getText(ast);
async function run(sent,billing=false,notificationError=null,routing=null,access='download'){
 let writes=0,finalsReads=0;
 const chain=(data)=>new Proxy({}, {get:(_,key)=>key==='then'?(resolve)=>resolve({data,error:null}):key==='upsert'?()=>{writes++;return Promise.resolve({error:notificationError})}:()=>chain(data)});
 const exports={};
 // Exercise the real finals selector with a disabled runtime and an incumbent
 // legacy link; the invoice/receipt assertions must reach the email boundary.
 const context={exports,currentListingRow,process:{env:{}},console,Date,resolveFinalsDelivery,createProductionFinalsRuntime:async()=>{finalsReads++;return null;},requireAdminForBooking:async()=>({organizationId:'org',email:'admin@example.test'}),getServiceSupabase:()=>({from:t=>chain(t==='bookings'?{id:'booking',property_id:'property',status:'delivered',realtor_media_access:access,properties:{street_address:'Test'},profiles:{email:'a@example.test'}}:t==='deliverables'?[{url:'https://example.test',metadata:{manual_entry:true},source:'iguide'}]:null)}),parseRecipientEmails:()=>[],uniqueEmails:x=>x,getOrganizationEmailSettings:async()=>({invoiceTiming:billing?'on_delivery':'on_booking'}),createInvoiceForBookingId:async()=>{assert.equal(access,'download');return {ok:false}},deliveryReadyEmail:()=>({subject:'Delivery',html:'Links'}),buildDeliveryLinks:()=>[{url:'https://example.test',source:'iguide',category:'tour',label:'iGUIDE tour'}],sendEmail:async()=>{assert.equal(access,'download');return sent},sendPushBestEffort:async()=>{},revalidatePath:()=>{}};
 if(routing){
   context.process.env.REALTOR_COMMUNICATION_PREFERENCES='1';
   context.require=name=>{
     assert.equal(name,'@/lib/realtors/email-routes');
     return {bookingRoutes:async(org,booking)=>{
       assert.equal(org,'org');assert.equal(booking,'booking');
       return routing;
     }};
   };
   context.createInvoiceForBookingId=async()=>({ok:true,invoiceUrl:'https://staff.example.test/only'});
   context.deliveryReadyEmail=mail=>{
     assert.equal(mail.invoiceUrl,null);
     return {subject:'Delivery',html:'Links'};
   };
   context.sendEmail=async message=>{
     assert.equal(message.to,'media@example.test');
     assert.deepEqual(Array.from(message.cc),['admin@example.test','copy@example.test']);
     return sent;
   };
 }
 vm.runInNewContext(ts.transpileModule(action,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 const result=await exports.sendDeliveryReadyEmail('booking');
 assert.equal(finalsReads,access==='download'?2:0,'disabled finals is rechecked before the legacy email');
 return {result,writes};
}
test('delivery receipt uniqueness failure is not reported as recorded success',async()=>{
 const {result,writes}=await run({ok:true,id:'message'},false,{code:'23505'});
 assert.equal(writes,1);
 assert.equal(result.ok,false);
 assert.match(result.error,/sent.*record could not be saved/i);
});
test('real delivery action does not stamp skipped email',async()=>{const {result,writes}=await run({ok:true,skipped:true});assert.equal(result.ok,false);assert.equal(writes,0);assert.match(result.error,/not configured|skipped/i)});
test('real delivery action preserves delivery with visible billing warning',async()=>{const {result,writes}=await run({ok:true,id:'message'},true);assert.equal(result.ok,true);assert.equal(writes,1);assert.match(result.billingWarning,/invoice|billing/i)});
test('delivery uses the saved media inbox, excludes the billing link and never CCs the main recipient twice',async()=>{
 const {result,writes}=await run({ok:true,id:'message'},true,null,{
   delivery:'media@example.test',copies:['copy@example.test','MEDIA@example.test'],billing:'office@example.test',
 });
 assert.equal(result.ok,true);
 assert.equal(result.recipientCount,3);
 assert.equal(writes,1);
});

test('view-only access prevents sending files or starting delivery billing',async()=>{
 const {result,writes}=await run({ok:true,id:'message'},true,null,null,'view');
 assert.equal(result.ok,false);
 assert.match(result.error,/Enable View & download/);
 assert.equal(writes,0);
});
