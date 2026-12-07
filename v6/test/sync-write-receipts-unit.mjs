import assert from 'node:assert/strict';
import {prepareSyncWriteReceipt as prepare,cancelSyncWriteReceipt as cancel,lookupSyncWriteReceipt as lookup} from '../../api/sync-write-receipts.mjs';
const actor='synthetic-user',device='a'.repeat(64),id=n=>n.toString(16).padStart(32,'0');
const request=(n)=>({receipt:{version:'v1',id:id(n)},baseRev:n-1,patches:[{c:'synthetic',id:'x',set:{value:'synthetic'}}]});
let ledger;
for(let n=1;n<=2000;n++){
 const owner=n<=200?actor:`synthetic-user-${Math.floor((n-1)/200)}`;
 const p=prepare(ledger,owner,device,request(n),n-1);assert.equal(p.ok,true);
 ledger=p.finish([{index:0,status:'processed'}],0,n).ledger;
 if(n===200)assert.equal(prepare(ledger,actor,device,request(201),200).code,'sync_receipt_capacity','one actor cannot consume the entire ledger');
}
assert.equal(prepare(ledger,'synthetic-new-user',device,request(2001),2000).code,'sync_receipt_capacity');
assert.equal(cancel(ledger,'synthetic-new-user',device,{id:id(2001)},2000).code,'sync_receipt_capacity');
const existing=cancel(ledger,actor,device,{id:id(1)},2000);assert.equal(existing.ok,true);
assert.equal(existing.changed,false);assert.equal(existing.cancelled,false);assert.equal(existing.receipt.commitRev,1);
assert.equal(prepare(ledger,actor,device,request(1),2000).duplicate,true,'capacity must not block exact replay');
assert.equal(ledger.receipts.length,2000);
assert.equal(prepare(ledger,'synthetic-other',device,request(1),2000).code,'sync_receipt_conflict');
assert.equal(prepare(ledger,actor,'b'.repeat(64),request(1),2000).code,'sync_receipt_conflict');
assert.equal(prepare(ledger,actor,device,{...request(1),baseRev:1},2000).code,'sync_receipt_conflict');
for(const broken of [null,{format:'bad',receipts:[]},{...ledger,receipts:[ledger.receipts[0],ledger.receipts[0]]},
 {...ledger,receipts:[{...ledger.receipts[0],results:[{index:1,status:'processed'}]}]},
 {...ledger,receipts:[{...ledger.receipts[0],digest:'malformed'}]},
 {...ledger,receipts:[{...ledger.receipts[0],commitRev:2001}]},
 {...ledger,receipts:[{...ledger.receipts[0],results:[{index:0,status:'rejected',reason:'unexpected detail'}]}]}]){
 assert.equal(prepare(broken,actor,device,request(2001),2000).code,'sync_receipt_storage_invalid');
}
const fence=cancel(undefined,actor,device,{id:id(1)},0);assert.equal(fence.ok,true);assert.equal(fence.changed,true);
assert.deepEqual(lookup(fence.ledger,actor,device,{id:id(1)},1).receipt,{id:id(1),commitRev:1,cancelled:true});
assert.equal(prepare(fence.ledger,actor,device,request(1),1).code,'sync_receipt_cancelled');
assert.equal(prepare(fence.ledger,'synthetic-other',device,request(1),1).code,'sync_receipt_conflict');
assert.equal(cancel(fence.ledger,actor,device,{id:id(1)},1).changed,false);
assert.equal(cancel(fence.ledger,actor,'b'.repeat(64),{id:id(1)},1).code,'sync_receipt_conflict');
for(const bad of [false,null,'true']){
 const broken={...fence.ledger,receipts:[{...fence.ledger.receipts[0],cancelled:bad}]};
 assert.equal(cancel(broken,actor,device,{id:id(2)},1).code,'sync_receipt_storage_invalid');
}
const extra={...fence.ledger,receipts:[{...fence.ledger.receipts[0],results:[]}]};
assert.equal(lookup(extra,actor,device,{id:id(1)},1).code,'sync_receipt_storage_invalid');
const fresh=prepare(undefined,actor,device,request(1),0);
assert.throws(()=>fresh.finish([{index:0,status:'processed'}],0,2));
assert.throws(()=>fresh.finish([{index:0,status:'processed',reason:'extra'}],0,1));
assert.equal(prepare(undefined,actor,device,{...request(1),receipt:{version:'v1',id:id(1),extra:1}},0).code,'sync_receipt_invalid');
assert.equal(prepare(undefined,actor,'untrusted-device',request(1),0).code,'sync_receipt_scope_denied');
assert.equal(prepare(undefined,actor,device,{...request(1),patches:[{data:'x'.repeat(600000)}]},0).code,'sync_receipt_too_large');
console.log('Opt-in sync receipt unit checks: capacity, retained exact retries, malformed ledger, bounded request and account/device binding passed.');
