// Unit boundary: the DB behavior is covered separately against disposable Postgres.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const text=readFileSync(new URL('../app/admin/bookings/[id]/actions.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('actions.ts',text,ts.ScriptTarget.Latest,true);
const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='updateBookingAddressFromCalendar');
const compiled=ts.transpileModule(fn.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function run({admin=true,result={data:{changed:true,replayed:false,lifecycle_version:8}},sync=true}={}){
 const calls=[],paths=[];let synced=0;
 const ctx={exports:{},requireAdminForBooking:async()=>admin?{organizationId:'org',userId:'admin'}:null,
 str:(f,k)=>String(f.get(k)??'').trim(),getServiceSupabase:()=>({rpc:async(name,args)=>{calls.push({name,args});return result;}}),
 syncGoogleCalendarEventBestEffort:async()=>{synced++;return sync;},revalidatePath:p=>paths.push(p)};
 vm.runInNewContext(compiled,ctx);
 const form=new FormData();Object.entries({admin_request_id:'bf000000-0000-4000-8000-000000000003',lifecycle_version:'7',street_address:' 2 Fiction St ',unit_number:'7',city:'Hamilton',province:'ON',postal_code:''}).forEach(([k,v])=>form.set(k,v));
 return {save:()=>ctx.exports.updateBookingAddressFromCalendar('booking',form),form,calls,paths,synced:()=>synced};
}
test('unrelated client fields cannot modify the quote, realtor or mail; normal calendar sync and invalidation occur',async()=>{
 const h=run();h.form.set('send_confirmation','on');h.form.set('scheduled_at','2030-01-01');
 assert.equal((await h.save()).ok,true);assert.equal(h.calls[0].name,'save_admin_booking_address');
 assert.deepEqual({...h.calls[0].args},{p_organization_id:'org',p_actor_id:'admin',p_booking_id:'booking',p_request_id:h.form.get('admin_request_id'),p_expected_version:7,p_street:'2 Fiction St',p_unit:'7',p_city:'Hamilton',p_province:'ON',p_postal:''});
 assert.equal(h.synced(),1);assert.deepEqual(h.paths,['/admin/calendar','/admin/bookings','/admin/bookings/booking']);
});
test('missing/duplicate fields, blank street, stale edits and denied access produce no sync',async()=>{
 for(const m of [f=>f.delete('unit_number'),f=>f.append('city','Other'),f=>f.set('lifecycle_version','1.5'),f=>f.set('street_address','  '),f=>f.set('admin_request_id','invalid')]){const h=run();m(h.form);assert.equal((await h.save()).ok,false);assert.equal(h.calls.length,0);}
 for(const h of [run({admin:false}),run({result:{error:{code:'PB004'}}})]){assert.equal((await h.save()).ok,false);assert.equal(h.synced(),0);}
});
test('replays and no-ops do not repeat calendar sync; a failed provider sync warns after committing',async()=>{
 for(const result of [{changed:false,replayed:false},{changed:true,replayed:true}]){const h=run({result:{data:result}});assert.equal((await h.save()).ok,true);assert.equal(h.synced(),0);}
 const h=run({sync:false});assert.match((await h.save()).warning,/Verify the updated location/);
});
