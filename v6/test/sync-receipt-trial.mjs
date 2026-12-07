/* Pure synthetic tests for the trial-only receipt state machine. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runTrialReceipt} from '../../api/sync-receipt-trial.mjs';
const a={requestId:'a'.repeat(32),expectedVersion:0,value:true};
const first=runTrialReceipt(undefined,'synthetic-owner',a,1);
assert.equal(first.ok,true);assert.equal(first.duplicate,false);
assert.equal(first.receipt.resultVersion,1);assert.equal(first.receipt.commitRev,1);
const original=JSON.stringify(first.ledger);
const retry=runTrialReceipt(first.ledger,'synthetic-owner',a,2);
assert.equal(retry.duplicate,true);assert.deepEqual(retry.receipt,first.receipt);
assert.equal(JSON.stringify(first.ledger),original);
assert.equal(runTrialReceipt(first.ledger,'synthetic-other',a,2).code,'request_id_conflict');
assert.equal(runTrialReceipt(first.ledger,'synthetic-owner',{...a,value:false},2).code,'request_id_conflict');
assert.equal(runTrialReceipt(first.ledger,'synthetic-owner',{requestId:'b'.repeat(32),expectedVersion:0,value:false},2).code,'version_conflict');
assert.equal(runTrialReceipt(first.ledger,'synthetic-owner',{...a,extra:'x'},2).code,'invalid_operation');
for(const input of [{...a,requestId:'short'},{...a,value:0},{...a,expectedVersion:-1},{...a,expectedVersion:1.2}])
 assert.equal(runTrialReceipt(first.ledger,'synthetic-owner',input,2).code,'invalid_operation');
assert.equal(runTrialReceipt(first.ledger,'__proto__',a,2).code,'scope_denied');
const second=runTrialReceipt(first.ledger,'synthetic-owner',{requestId:'b'.repeat(32),expectedVersion:1,value:false},4);
assert.equal(second.ok,true);assert.equal(second.receipt.resultVersion,2);assert.equal(second.receipt.commitRev,4);
assert.equal(runTrialReceipt(second.ledger,'synthetic-owner',a,5).duplicate,true);
assert.equal(runTrialReceipt(second.ledger,'synthetic-owner',a,4).code,'invalid_revision','rollback cannot return an apparent duplicate receipt');
for(const corrupt of [null,{}, {...second.ledger,receipts:'broken'},
 {...second.ledger,receipts:[...second.ledger.receipts,second.ledger.receipts[0]]},
 {...second.ledger,records:[{...second.ledger.records[0],value:true}]},
 {...second.ledger,records:[{...second.ledger.records[0],version:3}]},
 {...second.ledger,receipts:second.ledger.receipts.map((r,i)=>i===1?{...r,digest:'0'.repeat(64)}:r)},
 {...second.ledger,receipts:second.ledger.receipts.map((r,i)=>i===1?{...r,commitRev:1}:r)}]){
 const before=JSON.stringify(corrupt);
 assert.equal(runTrialReceipt(corrupt,'synthetic-owner',a,5).code,'pilot_state_invalid');
 assert.equal(JSON.stringify(corrupt),before,'invalid ledger must not be changed');
}
const full={version:1,records:[],receipts:[]};
for(let i=0;i<2000;i++){
 const actor='synthetic-'+i,id=i.toString(16).padStart(32,'0');
 const digest=createHash('sha256').update(JSON.stringify({version:1,expectedVersion:0,value:true})).digest('hex');
 full.records.push({actor,version:1,value:true});full.receipts.push({id,actor,digest,resultVersion:1,commitRev:i+1});
}
assert.equal(runTrialReceipt(full,'another-synthetic',{requestId:'f'.repeat(32),expectedVersion:0,value:true},2001).code,'pilot_capacity');
assert.equal(full.receipts.length,2000,'capacity failure never discards old receipts');
console.log('Trial receipt policy: identity binding, exact input, monotonic revisions, corruption and capacity tests passed.');
