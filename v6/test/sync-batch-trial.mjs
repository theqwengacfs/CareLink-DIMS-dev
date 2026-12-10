/* Synthetic batch protocol: never exercised against real records. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runTrialBatch} from '../../api/sync-batch-trial.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const op=(n,recordId,expectedVersion,value)=>({id:id(n),recordId,expectedVersion,value});
const actor='synthetic-a',row1=id(100),row2=id(101);
const batch={operations:[op(1,row1,0,true),op(2,row1,0,false),op(3,row2,0,false)]};
const initial=runTrialBatch(undefined,actor,batch,5);
assert.equal(initial.ok,true);assert.equal(initial.changed,true);
assert.deepEqual(initial.receipts.map(r=>r.outcome),['applied','conflict','applied']);
assert.deepEqual(initial.receipts.map(r=>r.resultVersion),[1,1,1]);
assert.ok(initial.receipts.every(r=>r.commitRev===5));
assert.equal(initial.ledger.records.length,2);assert.equal(initial.ledger.receipts.length,3);
const snapshot=JSON.stringify(initial.ledger);
const replay=runTrialBatch(initial.ledger,actor,batch,6);
assert.equal(replay.changed,false);assert.deepEqual(replay.receipts,initial.receipts);
assert.equal(JSON.stringify(initial.ledger),snapshot,'retry is non-mutating');
assert.equal(runTrialBatch(initial.ledger,'synthetic-b',batch,6).code,'request_id_conflict');
assert.equal(runTrialBatch(initial.ledger,actor,{operations:[{...batch.operations[0],value:false}]},6).code,'request_id_conflict');
assert.equal(runTrialBatch(initial.ledger,actor,{operations:[batch.operations[0],batch.operations[0]]},6).code,'duplicate_batch_id');
assert.equal(runTrialBatch(initial.ledger,actor,{operations:[]},6).code,'invalid_batch');
assert.equal(runTrialBatch(initial.ledger,actor,{operations:[{...batch.operations[0],text:'extra'}]},6).code,'invalid_batch');
assert.equal(runTrialBatch(initial.ledger,actor,{operations:Array.from({length:21},(_,i)=>op(200+i,id(300+i),0,true))},6).code,'invalid_batch');
assert.equal(runTrialBatch(initial.ledger,actor,batch,5).code,'invalid_revision');
const mixed={operations:[batch.operations[1],op(4,row1,1,false),batch.operations[0]]};
const later=runTrialBatch(initial.ledger,actor,mixed,6);
assert.equal(later.changed,true);assert.deepEqual(later.receipts.map(r=>r.outcome),['conflict','applied','applied']);
assert.deepEqual(later.receipts[0],initial.receipts[1]);assert.deepEqual(later.receipts[2],initial.receipts[0]);
assert.equal(later.receipts[1].resultVersion,2);assert.equal(later.ledger.records.find(r=>r.recordId===row1).value,false);
const foreign=runTrialBatch(later.ledger,'synthetic-b',{operations:[op(5,row1,0,true)]},7);
assert.equal(foreign.ok,true);assert.equal(foreign.ledger.records.filter(r=>r.recordId===row1).length,2,'equal record identifiers do not cross account scope');
for(const corrupt of [null,{}, {...later.ledger,records:'bad'},
 {...later.ledger,receipts:[...later.ledger.receipts,later.ledger.receipts[0]]},
 {...later.ledger,records:later.ledger.records.map((r,i)=>i===0?{...r,value:!r.value}:r)},
 {...later.ledger,receipts:later.ledger.receipts.map((r,i)=>i===0?{...r,digest:'0'.repeat(64)}:r)},
 {...later.ledger,receipts:later.ledger.receipts.map((r,i)=>i===3?{...r,commitRev:2}:r)}]){
 const before=JSON.stringify(corrupt);assert.equal(runTrialBatch(corrupt,actor,batch,7).code,'pilot_state_invalid');assert.equal(JSON.stringify(corrupt),before);
}
const full={format:'carelink-trial-batch-v1',records:[],receipts:[]};
for(let i=0;i<2000;i++){
 const x=op(1000+i,id(5000+i),0,true),who='synthetic-full';
 const digest=createHash('sha256').update(JSON.stringify({kind:'trial.record',body:{recordId:x.recordId,expectedVersion:0,value:true}})).digest('hex');
 full.records.push({actor:who,recordId:x.recordId,version:1,value:true});
 full.receipts.push({...x,actor:who,digest,outcome:'applied',resultVersion:1,commitRev:i+1});
}
assert.equal(runTrialBatch(full,'synthetic-full',{operations:[op(99999,id(99999),0,true)]},2001).code,'pilot_capacity');
assert.equal(full.receipts.length,2000);
console.log('Trial batch: exact per-operation receipts, partial conflict, actor isolation, corruption and capacity checks passed.');
