/* Synthetic isolated-trial batch journal. NOT the legacy state patch API. */
import {createHash} from 'node:crypto';
const MAX_RECEIPTS=2000,MAX_BATCH=20;
const reId=/^[0-9a-f]{32}$/;
const reHash=/^[0-9a-f]{64}$/;
const obj=o=>o && typeof o==='object' && !Array.isArray(o);
const exact=(o,ks)=>obj(o) && Object.keys(o).sort().join(',')===ks.slice().sort().join(',');
const actorValid=s=>typeof s==='string' && s.length>0 && s.length<=160 && !['__proto__','constructor','prototype'].includes(s);
const inputValid=o=>exact(o,['id','recordId','expectedVersion','value']) && typeof o.id==='string' && reId.test(o.id) &&
 typeof o.recordId==='string' && reId.test(o.recordId) && Number.isSafeInteger(o.expectedVersion) && o.expectedVersion>=0 && typeof o.value==='boolean';
const hash=o=>createHash('sha256').update(JSON.stringify({kind:'trial.record',body:{recordId:o.recordId,expectedVersion:o.expectedVersion,value:o.value}})).digest('hex');
const key=(actor,id)=>JSON.stringify([actor,id]);
const empty=deviceBound=>({format:deviceBound?'carelink-trial-device-batch-v1':'carelink-trial-batch-v1',records:[],receipts:[]});
const bad=(status,code)=>({ok:false,status,code});
/* Validate and replay all retained receipt history before trusting the snapshot.
   A complete older snapshot rollback is still undetectable. */
function validLedger(l,deviceBound){
 if(!exact(l,['format','records','receipts']) || l.format!==(deviceBound?'carelink-trial-device-batch-v1':'carelink-trial-batch-v1') || !Array.isArray(l.records) || !Array.isArray(l.receipts) || l.receipts.length>MAX_RECEIPTS || l.records.length>MAX_RECEIPTS)return false;
 const seen=new Set(),replayed=new Map();let lastRev=0;
 for(const r of l.receipts){
  const receiptKeys=['id','actor','recordId','expectedVersion','value','digest','outcome','resultVersion','commitRev'];
  if(deviceBound)receiptKeys.push('deviceId');
  if(!exact(r,receiptKeys) || (deviceBound && (typeof r.deviceId!=='string' || !reHash.test(r.deviceId))) ||
    !actorValid(r.actor) || !inputValid({id:r.id,recordId:r.recordId,expectedVersion:r.expectedVersion,value:r.value}) ||
    seen.has(r.id) || typeof r.digest!=='string' || !reHash.test(r.digest) || r.digest!==hash(r) ||
    !['applied','conflict'].includes(r.outcome) || !Number.isSafeInteger(r.commitRev) || r.commitRev<1 || r.commitRev<lastRev)return false;
  const k=key(r.actor,r.recordId),prev=replayed.get(k),version=prev?prev.version:0;
  if(r.outcome==='applied'){
   if(r.expectedVersion!==version || version>=Number.MAX_SAFE_INTEGER || r.resultVersion!==version+1)return false;
   replayed.set(k,{actor:r.actor,recordId:r.recordId,version:version+1,value:r.value});
  }else if(r.expectedVersion===version || r.resultVersion!==version)return false;
  seen.add(r.id);lastRev=r.commitRev;
 }
 const records=new Map();
 for(const r of l.records){
  if(!exact(r,['actor','recordId','version','value']) || !actorValid(r.actor) || typeof r.recordId!=='string' || !reId.test(r.recordId) ||
    !Number.isSafeInteger(r.version) || r.version<1 || typeof r.value!=='boolean' || records.has(key(r.actor,r.recordId)))return false;
  records.set(key(r.actor,r.recordId),r);
 }
 return records.size===replayed.size && [...replayed].every(([k,r])=>{
  const actual=records.get(k);return actual && actual.version===r.version && actual.value===r.value;
 });
}
function publicReceipt(r){return {id:r.id,digest:r.digest,outcome:r.outcome,resultVersion:r.resultVersion,commitRev:r.commitRev};}
export function runTrialBatch(ledger,actor,input,nextRev){
 return runBatch(ledger,actor,null,input,nextRev,false);
}
// `deviceId` must be derived from the authenticated server session, never the
// request body. The route using this function is isolated and synthetic only.
export function runDeviceTrialBatch(ledger,actor,deviceId,input,nextRev){
 return runBatch(ledger,actor,deviceId,input,nextRev,true);
}
function runBatch(ledger,actor,deviceId,input,nextRev,deviceBound){
 if(!actorValid(actor) || (deviceBound && (typeof deviceId!=='string' || !reHash.test(deviceId))))return bad(403,'scope_denied');
 if(!exact(input,['operations']) || !Array.isArray(input.operations) || input.operations.length<1 || input.operations.length>MAX_BATCH || !input.operations.every(inputValid))return bad(400,'invalid_batch');
 if(new Set(input.operations.map(o=>o.id)).size!==input.operations.length)return bad(400,'duplicate_batch_id');
 if(!Number.isSafeInteger(nextRev) || nextRev<1)return bad(503,'invalid_revision');
 const base=ledger===undefined?empty(deviceBound):ledger;
 if(!validLedger(base,deviceBound))return bad(503,'pilot_state_invalid');
 if(base.receipts.length && nextRev<=base.receipts[base.receipts.length-1].commitRev)return bad(503,'invalid_revision');
 const receiptMap=new Map(base.receipts.map(r=>[r.id,r]));
 // Detect all ID collisions and capacity before constructing any new state.
 let fresh=0;
 for(const op of input.operations){
  const old=receiptMap.get(op.id);
  if(old && (old.actor!==actor || (deviceBound && old.deviceId!==deviceId) || old.digest!==hash(op)))return bad(409,'request_id_conflict');
  if(!old)fresh++;
 }
 if(base.receipts.length+fresh>MAX_RECEIPTS)return bad(503,'pilot_capacity');
 const records=new Map(base.records.map(r=>[key(r.actor,r.recordId),{...r}]));
 const receipts=base.receipts.slice(),responses=[];
 for(const op of input.operations){
  const old=receiptMap.get(op.id);
  if(old){responses.push(publicReceipt(old));continue;}
  const k=key(actor,op.recordId),current=records.get(k),version=current?current.version:0;
  if(version>=Number.MAX_SAFE_INTEGER && op.expectedVersion===version)return bad(503,'pilot_capacity');
  const applied=op.expectedVersion===version;
  const resultVersion=applied?version+1:version;
  if(applied)records.set(k,{actor,recordId:op.recordId,version:resultVersion,value:op.value});
  const receipt={id:op.id,actor,...(deviceBound?{deviceId}:{}),recordId:op.recordId,expectedVersion:op.expectedVersion,value:op.value,digest:hash(op),outcome:applied?'applied':'conflict',resultVersion,commitRev:nextRev};
  receipts.push(receipt);responses.push(publicReceipt(receipt));
 }
 return {ok:true,changed:fresh>0,ledger:{format:base.format,records:[...records.values()],receipts},receipts:responses};
}
