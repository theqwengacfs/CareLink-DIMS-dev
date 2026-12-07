/* Synthetic API regression checks; never load real records or accounts. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
const send=patches=>f.call('state',{method:'PUT',token:f.tokens.chief,body:{patches}});
process.env.CARELINK_SYNC_RECEIPT_TRIAL='experimental-v1';
const productionDisabled=await f.call('sync-trial/operation',{method:'POST',token:f.tokens.chief,body:{requestId:'a'.repeat(32),expectedVersion:0,value:true}});
assert.equal(productionDisabled.status,404,'trial-only receipt endpoint cannot be enabled in the production namespace');
assert.equal(f.state().syncReceiptTrial,undefined);
assert.equal((await f.call('sync-trial/batch',{method:'POST',token:f.tokens.chief,body:{operations:[]}})).status,404,'batch experiment is unavailable in the production namespace');
assert.equal(f.state().syncBatchTrial,undefined);
delete process.env.CARELINK_SYNC_RECEIPT_TRIAL;
const before=f.state().rev;
const mixed=await send([
  null,
  {c:'bad.collection',id:'synthetic-secret',set:{note:'synthetic-content-must-not-appear'}},
  {c:'constructor',id:'synthetic-invalid'},
  {c:'personalPrefs',id:'__proto__',set:{theme:'light'}},
  {c:'syntheticRows',id:'synthetic-valid',set:{note:'synthetic-value'}}
]);
assert.equal(mixed.status,200);
assert.equal(mixed.body.rejected.length,4);
assert.deepEqual(mixed.body.rejected.map(x=>x.index),[0,1,2,3]);
assert.deepEqual(mixed.body.results.map(x=>[x.index,x.status]),[[0,'rejected'],[1,'rejected'],[2,'rejected'],[3,'rejected'],[4,'processed']]);
assert.equal(JSON.stringify(mixed.body.results).includes('synthetic-content-must-not-appear'),false);
assert.equal(mixed.body.rejected[3].reason,'invalid_preference_key');
assert.equal(JSON.stringify(mixed.body).includes('synthetic-content-must-not-appear'),false);
assert.equal(f.state().db.syntheticRows[0].note,'synthetic-value');
assert.equal(f.state().rev,before+1);
const tooMany=Array.from({length:5001},(_,id)=>({c:'syntheticRows',id:'synthetic-'+id,set:{value:id}}));
const snapshot=JSON.stringify(f.state().db.syntheticRows), rev=f.state().rev;
const over=await send(tooMany);
assert.equal(over.status,413);
assert.equal(over.body.code,'patch_batch_too_large');
assert.equal(JSON.stringify(f.state().db.syntheticRows),snapshot,'no prefix of an oversized batch is applied');
assert.equal(f.state().rev,rev);
const invalid=await send({not:'an array'});
assert.equal(invalid.status,400);assert.equal(invalid.body.code,'invalid_patch_batch');
assert.equal(f.state().rev,rev);
/* A hierarchy rebuild must refuse a stale generic write before the patch loop,
   so the client can distinguish this received response from response loss. */
const rebuildSnapshot=JSON.stringify(f.state().db), rebuildRev=f.state().rev;
f.change(state=>{state.rebuildRevision=rebuildRev+1;});
const rebuild=await send([{c:'syntheticRows',id:'synthetic-stale-hierarchy',set:{value:'must-not-apply'}}]);
assert.equal(rebuild.status,409);assert.equal(rebuild.body.code,'rebuild_refresh_required');
assert.equal(JSON.stringify(f.state().db),rebuildSnapshot,'a rebuild-required refusal does not apply a stale patch');
assert.equal(f.state().rev,rebuildRev,'a rebuild-required refusal does not advance the revision');
f.change(state=>{state.rebuildRevision=0;});
const userId='fx-caregiver', user=()=>f.state().db.users.find(u=>u.id===userId);
const oldOverrides=JSON.stringify(user().permOverrides ?? null), oldName=user().name;
const self=await f.call('state',{method:'PUT',token:f.tokens['caregiver.nairobird'],body:{patches:[{c:'users',id:userId,set:{permOverrides:{grant:['inventory.manage'],deny:[]},name:'Synthetic forged name'}}]}});
assert.equal(self.status,200);assert.equal(self.body.rejected[0].reason,'account_admin_required');
assert.equal(JSON.stringify(user().permOverrides ?? null),oldOverrides);assert.equal(user().name,oldName,'a mixed rejected profile patch is not partially applied');
for(const [field,value] of [['roleId','chief'],['active',false],['password','SyntheticNeverPersist'],['hash','SyntheticNeverPersist']]){
 const r=await f.call('state',{method:'PUT',token:f.tokens['caregiver.nairobird'],body:{patches:[{c:'users',id:userId,set:{[field]:value,name:'Synthetic should not save'}}]}});
 assert.equal(r.body.rejected[0].reason,'account_admin_required',field);
 assert.equal(user().name,oldName,'mixed profile update rejected for '+field);
 assert.doesNotMatch(JSON.stringify(r.body),/SyntheticNeverPersist/);
}
const own=await f.call('state',{method:'PUT',token:f.tokens['caregiver.nairobird'],body:{patches:[
 {c:'users',id:userId,set:{name:'Synthetic legitimate profile'}},
 {c:'users',id:userId,set:{permOverrides:{grant:['inventory.manage']}}}]}});
assert.deepEqual(own.body.results,[{index:0,status:'processed'},{index:1,status:'rejected',reason:'account_admin_required'}]);
assert.equal(own.body.rejected[0].index,1);assert.equal(user().name,'Synthetic legitimate profile');
const admin=await send([{c:'users',id:userId,set:{permOverrides:{grant:[],deny:['inventory.manage']}}}]);
assert.equal(admin.body.rejected.length,0);assert.deepEqual(user().permOverrides,{grant:[],deny:['inventory.manage']});
console.log('State patch accounting: malformed rows reported, oversized batches rejected atomically, and self-granted permission overrides refused in synthetic fixtures.');
