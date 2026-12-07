/* Opt-in generic batch receipts. This does not encrypt or retain client work,
   authorize clinical content, prove history after a full rollback, or implement
   an outbox. The caller must atomically save the returned ledger with writes. */
import {createHash} from 'node:crypto';
const FORMAT='carelink-sync-write-receipts-v1',MAX_RECEIPTS=2000,MAX_PER_ACTOR=200,MAX_BATCH=100,MAX_BYTES=512*1024;
const idPattern=/^[a-f0-9]{32}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const reasonPattern=/^[a-z0-9_]{1,80}$/;
const obj=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const exact=(x,keys)=>obj(x) && Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const actorValid=x=>typeof x==='string' && x.length>0 && x.length<=160 && !['__proto__','prototype','constructor'].includes(x);
const err=(status,code)=>({ok:false,status,code});
function validResults(rows){
 return Array.isArray(rows) && rows.length>0 && rows.length<=MAX_BATCH && rows.every((r,i)=>{
  if(!obj(r) || r.index!==i)return false;
  if(r.status==='processed')return exact(r,['index','status']);
  return exact(r,['index','status','reason']) &&
   (r.status==='rejected' || (r.status==='transformed' && r.reason==='server_changed_value')) &&
   typeof r.reason==='string' && reasonPattern.test(r.reason);
 });
}
function validLedger(ledger){
 if(!exact(ledger,['format','receipts']) || ledger.format!==FORMAT || !Array.isArray(ledger.receipts) || ledger.receipts.length>MAX_RECEIPTS)return false;
 const seen=new Set();let previous=0;
 for(const r of ledger.receipts){
  const cancelled=exact(r,['id','actor','deviceId','commitRev','cancelled']) && r.cancelled===true;
  const processed=exact(r,['id','actor','deviceId','digest','commitRev','merged','results']) &&
   typeof r.digest==='string' && hashPattern.test(r.digest) &&
   Number.isSafeInteger(r.merged) && r.merged>=0 && validResults(r.results);
  if((!cancelled && !processed) || typeof r.id!=='string' || !idPattern.test(r.id) || seen.has(r.id) || !actorValid(r.actor) ||
   typeof r.deviceId!=='string' || !hashPattern.test(r.deviceId) ||
   !Number.isSafeInteger(r.commitRev) || r.commitRev<1 || r.commitRev<=previous)return false;
  previous=r.commitRev;seen.add(r.id);
 }
 return true;
}
const receiptView=r=>r.cancelled===true ? {id:r.id,commitRev:r.commitRev,cancelled:true}
 : {id:r.id,commitRev:r.commitRev,merged:r.merged,results:r.results};
// Optional exact-payload matching avoids treating a same-ID receipt for a
// different request as confirmation. Never return the retained digest.
function receiptInput(input){
 if(!obj(input) || typeof input.id!=='string' || !idPattern.test(input.id))return err(400,'sync_receipt_invalid');
 if(exact(input,['id']))return {ok:true,id:input.id,digest:null};
 if(!exact(input,['id','baseRev','patches']) || !Number.isSafeInteger(input.baseRev) || input.baseRev<0 ||
    !Array.isArray(input.patches) || input.patches.length<1 || input.patches.length>MAX_BATCH)return err(400,'sync_receipt_invalid');
 let payload;try{payload=JSON.stringify([input.baseRev,input.patches]);}catch{return err(400,'sync_receipt_invalid');}
 if(Buffer.byteLength(payload)>MAX_BYTES)return err(413,'sync_receipt_too_large');
 return {ok:true,id:input.id,digest:createHash('sha256').update(payload).digest('hex')};
}
export function lookupSyncWriteReceipt(ledger,actor,deviceId,input,currentRev){
 if(!actorValid(actor) || typeof deviceId!=='string' || !hashPattern.test(deviceId))return err(403,'sync_receipt_scope_denied');
 const parsed=receiptInput(input);if(!parsed.ok)return parsed;
 if(!Number.isSafeInteger(currentRev) || currentRev<0)return err(503,'sync_receipt_storage_invalid');
 const base=ledger===undefined?{format:FORMAT,receipts:[]}:ledger;
 if(!validLedger(base) || base.receipts.some(r=>r.commitRev>currentRev))return err(503,'sync_receipt_storage_invalid');
 const receipt=base.receipts.find(r=>r.id===parsed.id && r.actor===actor && r.deviceId===deviceId);
 // Missing, wrong actor/device and a mismatched payload are indistinguishable.
 return receipt && (receipt.cancelled===true || parsed.digest===null || receipt.digest===parsed.digest)
  ? {ok:true,receipt:receiptView(receipt)} : err(404,'sync_receipt_unavailable');
}
/* The caller must save the returned cancellation in the same CAS-protected
   snapshot as the rev increment. It fences only opt-in writes bearing this ID;
   it cannot undo an already committed batch or affect a legacy opId. */
export function cancelSyncWriteReceipt(ledger,actor,deviceId,input,currentRev){
 if(!actorValid(actor) || typeof deviceId!=='string' || !hashPattern.test(deviceId))return err(403,'sync_receipt_scope_denied');
 const parsed=receiptInput(input);if(!parsed.ok)return parsed;
 if(!Number.isSafeInteger(currentRev) || currentRev<0 || currentRev>=Number.MAX_SAFE_INTEGER)return err(503,'sync_receipt_storage_invalid');
 const base=ledger===undefined?{format:FORMAT,receipts:[]}:ledger;
 if(!validLedger(base) || base.receipts.some(r=>r.commitRev>currentRev))return err(503,'sync_receipt_storage_invalid');
 const existing=base.receipts.find(r=>r.id===parsed.id);
 if(existing){
  if(existing.actor!==actor || existing.deviceId!==deviceId ||
     (existing.cancelled!==true && parsed.digest!==null && existing.digest!==parsed.digest))return err(409,'sync_receipt_conflict');
  return {ok:true,changed:false,cancelled:existing.cancelled===true,receipt:receiptView(existing)};
 }
 if(base.receipts.length>=MAX_RECEIPTS || base.receipts.filter(r=>r.actor===actor).length>=MAX_PER_ACTOR)
  return err(503,'sync_receipt_capacity');
 const entry={id:input.id,actor,deviceId,commitRev:currentRev+1,cancelled:true};
 return {ok:true,changed:true,cancelled:true,ledger:{format:FORMAT,receipts:[...base.receipts,entry]},receipt:receiptView(entry)};
}
export function prepareSyncWriteReceipt(ledger,actor,deviceId,request,currentRev){
 if(!actorValid(actor) || typeof deviceId!=='string' || !hashPattern.test(deviceId))return err(403,'sync_receipt_scope_denied');
 if(!exact(request?.receipt,['version','id']) || request.receipt.version!=='v1' || typeof request.receipt.id!=='string' || !idPattern.test(request.receipt.id) ||
  !Number.isSafeInteger(request.baseRev) || request.baseRev<0 || !Array.isArray(request.patches) || request.patches.length<1 || request.patches.length>MAX_BATCH)
  return err(400,'sync_receipt_invalid');
 let payload;
 try { payload=JSON.stringify([request.baseRev,request.patches]); } catch {return err(400,'sync_receipt_invalid');}
 if(Buffer.byteLength(payload)>MAX_BYTES)return err(413,'sync_receipt_too_large');
 if(!Number.isSafeInteger(currentRev) || currentRev<0 || currentRev>=Number.MAX_SAFE_INTEGER)return err(503,'sync_receipt_storage_invalid');
 const base=ledger===undefined?{format:FORMAT,receipts:[]}:ledger;
 if(!validLedger(base) || base.receipts.some(r=>r.commitRev>currentRev))return err(503,'sync_receipt_storage_invalid');
 const digest=createHash('sha256').update(payload).digest('hex'),id=request.receipt.id;
 const existing=base.receipts.find(r=>r.id===id);
 if(existing){
  if(existing.actor!==actor || existing.deviceId!==deviceId)return err(409,'sync_receipt_conflict');
  if(existing.cancelled===true)return err(409,'sync_receipt_cancelled');
  if(existing.digest!==digest)return err(409,'sync_receipt_conflict');
  return {ok:true,duplicate:true,receipt:receiptView(existing)};
 }
 // A single account cannot consume the entire finite shared journal. Never
 // evict old receipts to make room, since that could make a retry duplicate.
 if(base.receipts.length>=MAX_RECEIPTS || base.receipts.filter(r=>r.actor===actor).length>=MAX_PER_ACTOR)
  return err(503,'sync_receipt_capacity');
 return {ok:true,duplicate:false,finish(results,merged,commitRev){
  if(!validResults(results) || results.length!==request.patches.length || !Number.isSafeInteger(merged) || merged<0 || commitRev!==currentRev+1)
   throw new Error('invalid sync receipt outcome');
  const entry={id,actor,deviceId,digest,commitRev,merged,results};
  return {ledger:{format:FORMAT,receipts:[...base.receipts,entry]},receipt:receiptView(entry)};
 }};
}
