/* Synthetic trial only: actor- and server-device-bound receipt behavior. */
import assert from 'node:assert/strict';
import {runDeviceTrialBatch,runTrialBatch} from '../../api/sync-batch-trial.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const deviceA='a'.repeat(64),deviceB='b'.repeat(64),actor='synthetic-account',row=id(300);
const batch={operations:[{id:id(1),recordId:row,expectedVersion:0,value:true}]};
const first=runDeviceTrialBatch(undefined,actor,deviceA,batch,10);
assert.equal(first.ok,true);assert.equal(first.changed,true);
assert.equal(first.ledger.format,'carelink-trial-device-batch-v1');
assert.equal(first.ledger.receipts[0].deviceId,deviceA);
assert.equal(Object.hasOwn(first.receipts[0],'deviceId'),false,'the public result does not expose the stored device identifier');
const before=JSON.stringify(first.ledger);
const replay=runDeviceTrialBatch(first.ledger,actor,deviceA,batch,11);
assert.equal(replay.ok,true);assert.equal(replay.changed,false);assert.deepEqual(replay.receipts,first.receipts);
assert.equal(JSON.stringify(first.ledger),before);
assert.equal(runDeviceTrialBatch(first.ledger,actor,deviceB,batch,11).code,'request_id_conflict','a second device cannot retrieve the first device receipt');
assert.equal(runDeviceTrialBatch(first.ledger,'other-account',deviceA,batch,11).code,'request_id_conflict');
assert.equal(runDeviceTrialBatch(first.ledger,actor,deviceA,{operations:[{...batch.operations[0],value:false}]},11).code,'request_id_conflict');
assert.equal(runDeviceTrialBatch(first.ledger,actor,deviceA,{operations:[{...batch.operations[0],deviceId:deviceB}]},11).code,'invalid_batch','a request body cannot choose its device');
for(const invalid of [null,'',deviceA.toUpperCase(),'not-a-hash',deviceA.slice(1)])
 assert.equal(runDeviceTrialBatch(first.ledger,actor,invalid,batch,11).code,'scope_denied');
const fromB={operations:[{id:id(2),recordId:row,expectedVersion:0,value:false},{id:id(3),recordId:row,expectedVersion:1,value:false}]};
const second=runDeviceTrialBatch(first.ledger,actor,deviceB,fromB,11);
assert.deepEqual(second.receipts.map(r=>r.outcome),['conflict','applied']);
assert.equal(second.ledger.records[0].version,2);assert.equal(second.ledger.records[0].value,false);
assert.deepEqual(runDeviceTrialBatch(second.ledger,actor,deviceA,batch,12).receipts,first.receipts,'later changes do not change the first receipt');
const attempt={operations:[{id:id(4),recordId:row,expectedVersion:2,value:true},batch.operations[0]]};
const untouched=JSON.stringify(second.ledger);
assert.equal(runDeviceTrialBatch(second.ledger,actor,deviceB,attempt,12).code,'request_id_conflict');
assert.equal(JSON.stringify(second.ledger),untouched,'a collision rejects the entire mixed batch before writing');
const accountB=runDeviceTrialBatch(second.ledger,'other-account',deviceB,{operations:[{id:id(5),recordId:row,expectedVersion:0,value:true}]},12);
assert.equal(accountB.ok,true);assert.equal(accountB.ledger.records.length,2,'record identifiers are account scoped');
const v1=runTrialBatch(undefined,actor,batch,1);
assert.equal(runDeviceTrialBatch(v1.ledger,actor,deviceA,batch,2).code,'pilot_state_invalid','v1 is never silently relabelled as device-bound');
assert.equal(runTrialBatch(first.ledger,actor,batch,11).code,'pilot_state_invalid');
for(const corrupt of [
 {...first.ledger,receipts:first.ledger.receipts.map(({deviceId,...rest})=>rest)},
 {...first.ledger,receipts:first.ledger.receipts.map(r=>({...r,deviceId:'bad'}))},
 {...first.ledger,receipts:first.ledger.receipts.map(r=>({...r,unexpected:true}))}
]){
 const raw=JSON.stringify(corrupt);
 assert.equal(runDeviceTrialBatch(corrupt,actor,deviceA,batch,11).code,'pilot_state_invalid');
 assert.equal(JSON.stringify(corrupt),raw);
}
console.log('Device-bound synthetic batch: actor/device isolation, retry, conflict, migration refusal and non-mutating invalid state passed.');
