/* Isolated authenticated hosted handler tests; no real inventory or accounts. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {equipmentLoanCommand} from '../../api/equipment-loans.mjs';
const f=await clinicalFixture();
const chief='chief', custodian='synthetic-assistant.localtest', caregiver='caregiver.nairobird', finance='synthetic-finance.localtest', homa='synthetic-homa-assistant.localtest';
f.change(s=>{s.db.inventoryItems=[{id:'synthetic-asset',item:'Synthetic charger',qty:99,loc:'Synthetic office'}];});
let n=0;
const command=async(user,command,payload={},id='synthetic-loan-operation-'+(++n))=>f.call('equipment-loans',{method:'POST',token:f.tokens[user],body:{command,payload,requestId:id}});
const read=async(user)=>f.call('equipment-loans',{token:f.tokens[user]});
const ok=async(...args)=>{const r=await command(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
assert.equal((await f.call('equipment-loans')).status,401);
assert.equal((await read(caregiver)).body.code,'equipment_loans_not_ready','pilot is disabled by default');
process.env.CARELINK_EQUIPMENT_LOANS_MODE='experimental-v1';
assert.equal((await read('synthetic-intl.localtest')).status,403);
assert.equal((await read(caregiver)).body.assets.length,0,'old inventory quantities do not establish availability');
assert.equal((await command(custodian,'register',{countyId:'kisumu',name:'Synthetic charger',count:1,confirmPhysicalCount:true})).status,403);
assert.equal((await command(caregiver,'appoint',{countyId:'kisumu',userId:'fx-assistant',confirmCustodian:true})).status,403);
assert.equal((await command(chief,'appoint',{countyId:'kisumu',userId:'fx-assistant'})).body.code,'confirmation_required');
const appoint={countyId:'kisumu',userId:'fx-assistant',confirmCustodian:true};
await ok(chief,'appoint',appoint,'synthetic-appointment-001');
assert.equal((await command(chief,'appoint',appoint,'synthetic-appointment-001')).body.duplicate,true);
assert.equal((await command(chief,'appoint',{...appoint,userId:'fx-finance'},'synthetic-appointment-001')).status,409);
assert.equal((await command(custodian,'register',{countyId:'kisumu',name:'Synthetic charger',count:1,legacyItemId:'synthetic-asset'})).body.code,'physical_count_required');
let asset=(await ok(custodian,'register',{countyId:'kisumu',name:'Synthetic charger',count:1,legacyItemId:'synthetic-asset',confirmPhysicalCount:true})).record;
assert.equal((await command(custodian,'register',{countyId:'kisumu',name:'Duplicate',count:1,legacyItemId:'synthetic-asset',confirmPhysicalCount:true})).status,409);
assert.equal((await read(caregiver)).body.assets[0].available,1);
/* The legacy asset register must not accept an unrelated authenticated role.
   A finance account holds no inventory.manage, so its edit is refused with a
   named reason and the stored row is untouched. */
const legacyEdit=await f.call('state',{method:'PUT',token:f.tokens[finance],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:500}}]}});
assert.equal(legacyEdit.body.rejected.length,1,'an unrelated role cannot rewrite legacy inventory');
assert.equal(legacyEdit.body.rejected[0].reason,'inventory_authority_required');
assert.equal(f.state().db.inventoryItems.find(i=>i.id==='synthetic-asset').qty,99,'the refused patch left the stored row intact');
/* A role that does hold inventory.manage may still adjust it. */
const permittedEdit=await f.call('state',{method:'PUT',token:f.tokens['kisumu.admin'],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:120}}]}});
assert.equal(permittedEdit.body.rejected.length,0,JSON.stringify(permittedEdit.body));
assert.equal(f.state().db.inventoryItems.find(i=>i.id==='synthetic-asset').qty,120,'the permitted adjustment is stored');
/* An explicit account denial wins over the role grant, and a malformed
   override is treated as no permission rather than as an accident of parsing. */
f.change(s=>{const u=s.db.users.find(x=>x.username==='kisumu.admin');u.permOverrides={deny:['inventory.manage'],grant:[]};});
const deniedEdit=await f.call('state',{method:'PUT',token:f.tokens['kisumu.admin'],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:999}}]}});
assert.equal(deniedEdit.body.rejected[0]?.reason,'inventory_authority_required','an explicit denial overrides the role');
assert.equal(f.state().db.inventoryItems.find(i=>i.id==='synthetic-asset').qty,120);
f.change(s=>{const u=s.db.users.find(x=>x.username==='kisumu.admin');u.permOverrides={deny:['inventory.*'],grant:['inventory.manage']};});
assert.equal((await f.call('state',{method:'PUT',token:f.tokens['kisumu.admin'],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:999}}]}})).body.rejected[0]?.reason,'inventory_authority_required','a wildcard denial also wins');
f.change(s=>{const u=s.db.users.find(x=>x.username==='kisumu.admin');u.permOverrides={deny:'inventory.manage',grant:[]};});
assert.equal((await f.call('state',{method:'PUT',token:f.tokens['kisumu.admin'],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:999}}]}})).body.rejected[0]?.reason,'inventory_authority_required','a malformed override grant is refused');
/* An administrator can delegate the capability to a named account. */
f.change(s=>{const u=s.db.users.find(x=>x.username==='synthetic-finance.localtest');u.permOverrides={deny:[],grant:['inventory.manage']};});
const grantedEdit=await f.call('state',{method:'PUT',token:f.tokens[finance],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:130}}]}});
assert.equal(grantedEdit.body.rejected.length,0,JSON.stringify(grantedEdit.body));
assert.equal(f.state().db.inventoryItems.find(i=>i.id==='synthetic-asset').qty,130,'a delegated grant is honoured');
f.change(s=>{const u=s.db.users.find(x=>x.username==='synthetic-finance.localtest');delete u.permOverrides;});
f.change(s=>{const u=s.db.users.find(x=>x.username==='kisumu.admin');delete u.permOverrides;});
assert.equal((await f.call('state',{method:'PUT',token:f.tokens[finance],body:{patches:[{c:'inventoryItems',id:'synthetic-asset',set:{qty:999}}]}})).body.rejected[0]?.reason,'inventory_authority_required','removing the grant restores the refusal');
assert.equal((await read(caregiver)).body.assets[0].available,1,'legacy edits do not alter counted loan capacity');
assert.equal((await read(homa)).body.assets.length,0);
assert.equal((await command(homa,'request',{assetId:asset.id,quantity:1,purpose:'Synthetic task',dueDate:'2099-01-01'})).status,403);
assert.equal((await command(caregiver,'request',{assetId:asset.id,quantity:1,purpose:'',dueDate:'2099-01-01'})).status,400);
const request={assetId:asset.id,quantity:1,purpose:'Synthetic task',dueDate:'2099-01-01'};
let loan=(await ok(caregiver,'request',request,'synthetic-request-0001')).record;
assert.equal((await command(caregiver,'request',request,'synthetic-request-0001')).body.duplicate,true);
assert.equal((await read(finance)).body.loans.length,0,'other staff cannot read requests');
const competingLoan=(await ok(finance,'request',request)).record;
assert.equal((await read('kisumu.admin')).body.loans.length,2,'county administration can review');
assert.equal((await command(finance,'approve',{loanId:loan.id,version:loan.version})).status,403);
loan=(await ok(custodian,'approve',{loanId:loan.id,version:loan.version})).record;
assert.equal((await read(caregiver)).body.assets[0].available,0,'approval reserves the unit');
assert.equal((await command(custodian,'approve',{loanId:competingLoan.id,version:competingLoan.version})).body.code,'unavailable','a previously pending request cannot overbook');
assert.equal((await command(finance,'request',request)).body.code,'unavailable');
assert.equal((await command(custodian,'recount',{assetId:asset.id,version:asset.version,count:0,confirmPhysicalCount:true})).body.code,'invalid_count');
assert.equal((await command(custodian,'issue',{loanId:loan.id,version:1})).body.code,'version_conflict');
loan=(await ok(custodian,'issue',{loanId:loan.id,version:loan.version})).record;
assert.equal((await command(caregiver,'cancel',{loanId:loan.id,version:loan.version})).body.code,'invalid_transition');
loan=(await ok(custodian,'return',{loanId:loan.id,version:loan.version})).record;
assert.equal(loan.status,'returned');assert.deepEqual(loan.events.map(e=>e.action),['requested','approved','issued','returned']);
assert.equal((await read(caregiver)).body.assets[0].available,1);
const own=(await ok(custodian,'request',request)).record;
assert.equal((await command(custodian,'approve',{loanId:own.id,version:own.version})).body.code,'separation_required');
await ok(custodian,'cancel',{loanId:own.id,version:own.version});
const before=JSON.stringify(f.state().equipmentLoanLedger);
f.setWriteFailure(true);
const failed=await command(caregiver,'request',request,'synthetic-outage-request');
f.setWriteFailure(false);assert.equal(failed.status,503);assert.equal(JSON.stringify(f.state().equipmentLoanLedger),before);
const retry=await ok(caregiver,'request',request,'synthetic-outage-request');assert.equal(retry.record.status,'requested');
const loansBeforeUnknown=f.state().equipmentLoanLedger.loans.length;
f.loseNextCommitResponse();
const unknown=await command(caregiver,'request',request,'synthetic-lost-response');
assert.equal(unknown.status,503,'a provider failure after commit is not reported as success');
const committed=f.state().equipmentLoanLedger;
assert.equal(committed.loans.length,loansBeforeUnknown+1);
const recovered=await command(caregiver,'request',request,'synthetic-lost-response');
assert.equal(recovered.status,200);assert.equal(recovered.body.duplicate,true);assert.equal(recovered.body.refreshRequired,true);
assert.equal(recovered.body.record,undefined,'duplicate response requires a scoped refresh; it does not return the original record');
assert.deepEqual(f.state().equipmentLoanLedger,committed,'the authorized retry must not create another request');
assert.equal((await command(caregiver,'request',{...request,quantity:2},'synthetic-lost-response')).body.code,'request_id_conflict');
assert.equal((await command(finance,'request',request,'synthetic-lost-response')).body.code,'request_id_conflict');
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrentChange='kept';}));
const competing=await command(finance,'request',request,'synthetic-conflict-request');
assert.equal(competing.status,409);assert.equal(f.state().db.meta.syntheticConcurrentChange,'kept');
assert.equal(f.state().equipmentLoanLedger.receipts.some(r=>r.id==='synthetic-conflict-request'),false);
await ok(finance,'request',request,'synthetic-conflict-request');
const rogue=await f.call('state',{method:'PUT',token:f.tokens[finance],body:{patches:[{c:'equipmentLoanLedger',id:'forged',set:{status:'approved',count:999}}]}});
assert.equal(rogue.status,200);assert.equal(rogue.body.rejected[0].reason,'server_owned_security');assert.equal(f.state().equipmentLoanLedger.assets[0].count,1,'generic patches cannot modify the server-owned ledger');
const snapshot=await f.call('state',{token:f.tokens[finance]});assert.equal(snapshot.body.db.equipmentLoanLedger,undefined,'generic collection cannot shadow the ledger');
assert.equal(JSON.stringify(snapshot.body.db).includes('synthetic-request-0001'),false,'receipts and true ledger are not exposed through state snapshots');
await ok(chief,'revoke',{countyId:'kisumu',userId:'fx-assistant'});
assert.equal((await command(custodian,'approve',{loanId:retry.record.id,version:retry.record.version})).status,403);
assert.equal((await command(custodian,'register',{countyId:'kisumu',name:'Another',count:1,confirmPhysicalCount:true})).status,403);
const preserved=f.state().equipmentLoanLedger;
const corruptions=[
 l=>{l.assets='malformed';},
 l=>{l.approvers.push(structuredClone(l.approvers[0]));},
 l=>{l.approvers[0].active=!l.approvers[0].active;},
 l=>{l.assets.push(structuredClone(l.assets[0]));},
 l=>{l.assets[0].count=-1;},
 l=>{l.assets[0].counts.at(-1).count=999;},
 l=>{l.loans[0].assetId='synthetic-orphan';},
 l=>{l.loans[0].countyId='homabay';},
 l=>{l.loans.push(structuredClone(l.loans[0]));},
 l=>{l.loans[0].events.at(-1).action='approved';},
 l=>{l.loans[0].events[1].by=l.loans[0].requestedBy;},
 l=>{l.receipts.push(structuredClone(l.receipts[0]));},
 l=>{l.receipts[0].digest='invalid';},
 l=>{l.loans[0].status='issued';l.loans[0].quantity=2;l.loans[0].events.pop();l.loans[0].version--;},
];
for(const corrupt of corruptions){
 const broken=structuredClone(preserved);corrupt(broken);
 f.change(s=>{s.equipmentLoanLedger=broken;});
 const before=JSON.stringify(f.state().equipmentLoanLedger);
 assert.equal((await read(chief)).body.code,'ledger_invalid');
 assert.equal((await command(chief,'appoint',appoint)).body.code,'ledger_invalid');
 assert.equal(JSON.stringify(f.state().equipmentLoanLedger),before,'invalid ledger must not be replaced');
}
f.change(s=>{s.equipmentLoanLedger=preserved;});

// A duplicate receipt remains queryable at audit capacity, but a new action
// must not cause appendServerAudit to drop an older entry.
const oldAudit=f.state().audit;
f.change(s=>{s.audit=Array.from({length:5000},(_,i)=>({id:'synthetic-audit-'+i}));});
const beforeCapacity=JSON.stringify(f.state().equipmentLoanLedger),auditAtCapacity=JSON.stringify(f.state().audit);
assert.equal((await command(chief,'appoint',appoint,'synthetic-appointment-001')).body.duplicate,true);
const blocked=await command(chief,'appoint',{countyId:'kisumu',userId:'fx-finance',confirmCustodian:true},'synthetic-capacity-request');
assert.equal(blocked.status,503);assert.equal(blocked.body.code,'equipment_audit_capacity');
assert.equal(JSON.stringify(f.state().equipmentLoanLedger),beforeCapacity);
assert.equal(JSON.stringify(f.state().audit),auditAtCapacity);
f.change(s=>{s.audit=oldAudit;});

// Receipt history cannot be silently truncated: a full ledger pauses a *new*
// operation, while an exact previously committed request remains retryable.
const receiptCapacityOriginal=structuredClone(f.state().equipmentLoanLedger);
const receiptCapacityPayload={countyId:'kisumu',userId:'fx-finance',confirmCustodian:true};
const receiptCapacityRetryId='synthetic-receipt-retention-duplicate';
const receiptCapacityDigest=crypto.createHash('sha256').update(JSON.stringify(receiptCapacityPayload)).digest('hex');
const chiefId=f.state().creds['chief.admin'].id;
f.change(s=>{s.equipmentLoanLedger={...s.equipmentLoanLedger,receipts:[
  ...Array.from({length:4999},(_,i)=>({id:`synthetic-retention-${String(i).padStart(5,'0')}`,actor:chiefId,command:'appoint',digest:'a'.repeat(64),at:'2029-01-01T00:00:00.000Z'})),
  {id:receiptCapacityRetryId,actor:chiefId,command:'appoint',digest:receiptCapacityDigest,at:'2029-01-01T00:00:00.000Z'}
]};});
const retainedAtCapacity=JSON.stringify(f.state().equipmentLoanLedger);
const retainedDuplicate=await command(chief,'appoint',receiptCapacityPayload,receiptCapacityRetryId);
assert.equal(retainedDuplicate.status,200);assert.equal(retainedDuplicate.body.duplicate,true,'an exact retry remains available at receipt capacity');
const receiptBlocked=await command(chief,'appoint',receiptCapacityPayload,'synthetic-receipt-retention-new');
assert.equal(receiptBlocked.status,503);assert.equal(receiptBlocked.body.code,'receipt_retention_capacity');
assert.equal(JSON.stringify(f.state().equipmentLoanLedger),retainedAtCapacity,'receipt capacity cannot save or discard ledger work');
f.change(s=>{s.equipmentLoanLedger=receiptCapacityOriginal;});

// Current manifest must not recover an older ledger without its receipt.
// Force a compressed envelope to verify the real head writer as well.
f.change(s=>{s.db.meta.syntheticPadding='x'.repeat(140000);});
const previous=f.state();
assert.equal((await command(chief,'appoint',{countyId:'kisumu',userId:'fx-finance',confirmCustodian:true},'synthetic-recovery-appoint')).status,200);
const newer=f.state(),liveRoot=f.kv.get('carelink_cloud_v66');
const digest=crypto.createHash('sha256').update(JSON.stringify(newer.equipmentLoanLedger)).digest('hex');
assert.equal(JSON.parse(liveRoot).head.equipmentLoanRecoveryDigest,digest,'the actual compressed head binds the current loan ledger');
// Inject a synthetic ID collision and check no invalid ledger is returned or
// input mutated, regardless of the random-ID provider's normal guarantees.
const collisionInput=structuredClone(newer.equipmentLoanLedger),collisionBefore=JSON.stringify(collisionInput);
const syntheticCtx={requestId:'synthetic-collision-001',digest:'a'.repeat(64),now:'2029-01-01T00:00:00.000Z',today:'2029-01-01',
 id:()=>collisionInput.assets[0].id,activeStaff:()=>true,existingInventoryItem:()=>true};
const collision=equipmentLoanCommand(collisionInput,{userId:'fx-finance',roleId:'finance',countyId:'kisumu'},'register',
 {countyId:'kisumu',name:'Synthetic extra',count:1,confirmPhysicalCount:true},syntheticCtx);
assert.equal(collision.code,'ledger_invalid');assert.equal(JSON.stringify(collisionInput),collisionBefore);
f.kv.set('synthetic-equipment-old-shard',zlib.gzipSync(Buffer.from(JSON.stringify(previous))).toString('base64'));
const brokenRoot=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:['synthetic-equipment-missing-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-equipment-old-shard'],head:{rev:newer.rev,equipmentLoanRecoveryDigest:digest}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');
f.kv.set('carelink_cloud_v66',brokenRoot);__resetCloudCachesForTests();
try{
 assert.equal((await f.call('state',{token:f.tokens[chief]})).status,503,'recovery must not accept an older ledger without the current receipt');
 assert.equal(f.kv.get('carelink_cloud_v66'),brokenRoot,'failed recovery must preserve the manifest');
}finally{f.kv.set('carelink_cloud_v66',liveRoot);__resetCloudCachesForTests();}
console.log('Equipment-loan API: authenticated roles, scoped lifecycle, idempotency, malformed ledger, audit capacity and stale-shard preservation passed.');
