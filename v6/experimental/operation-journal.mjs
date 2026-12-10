/* Synthetic-only queue protocol experiment. NOT imported by the application.
   No network, authentication, managed-device proof or legacy migration. The
   mock receipt method below is not evidence of a real server receipt. */
import {cloneExperimentalPayload,saveVault} from './encrypted-queue-store.mjs';

const FORMAT='carelink-experimental-journal-v1';
const STATES=new Set(['pending','unknown','accepted','refused','conflict']);
const enc=new TextEncoder();
const fail=(code)=>{const e=new Error(code);e.code=code;throw e;};
const keys=(o,expected)=>o && typeof o==='object' && !Array.isArray(o) &&
  Object.keys(o).sort().join(',')===expected.slice().sort().join(',');
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async(crypto,kind,body)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify({kind,body})))));
const opId=crypto=>hex(crypto.getRandomValues(new Uint8Array(16)));

export const emptyExperimentalJournal=()=>({format:FORMAT,operations:[]});
function journal(handle){
  if(!handle || !handle.payload)fail('invalid_journal');
  const data=cloneExperimentalPayload(handle.payload);
  if(!keys(data,['format','operations']) || data.format!==FORMAT || !Array.isArray(data.operations) || data.operations.length>1024)fail('invalid_journal');
  const ids=new Set();
  for(const op of data.operations){
    if(!keys(op,['id','kind','body','digest','state']) || typeof op.id!=='string' || !/^[0-9a-f]{32}$/.test(op.id) || ids.has(op.id) ||
       typeof op.kind!=='string' || !/^[a-z][a-z0-9._-]{0,63}$/.test(op.kind) || !op.body || typeof op.body!=='object' || Array.isArray(op.body) ||
       typeof op.digest!=='string' || !/^[0-9a-f]{64}$/.test(op.digest) || !STATES.has(op.state))fail('invalid_journal');
    ids.add(op.id);
  }
  return data;
}
async function findVerified(crypto,data,id){
  const op=data.operations.find(o=>o.id===id);
  if(!op)fail('operation_missing');
  if(await digest(crypto,op.kind,op.body)!==op.digest)fail('payload_mismatch');
  return op;
}

/* The operation, stable random ID and digest are committed as one encrypted
   snapshot before this resolves. A stale handle fails the storage CAS. */
export async function appendExperimentalOperation(db,crypto,handle,kind,body){
  if(typeof kind!=='string'||!/^[a-z][a-z0-9._-]{0,63}$/.test(kind))fail('invalid_operation');
  const snapshot=cloneExperimentalPayload({body});
  if(!snapshot.body || typeof snapshot.body!=='object' || Array.isArray(snapshot.body))fail('invalid_operation');
  const data=journal(handle);
  if(data.operations.length>=1024)fail('journal_full');
  const id=opId(crypto);
  if(data.operations.some(op=>op.id===id))fail('id_collision');
  const hash=await digest(crypto,kind,snapshot.body);
  data.operations.push({id,kind,body:snapshot.body,digest:hash,state:'pending'});
  const next=await saveVault(db,crypto,handle,data);
  return {handle:next,id};
}

/* Caller must NOT send before this resolves. Persisting unknown first makes a
   crash before or after a send indistinguishable: neither is called accepted. */
export async function markExperimentalAttempt(db,crypto,handle,id){
  const data=journal(handle),op=await findVerified(crypto,data,id);
  if(op.state!=='pending')fail('invalid_transition');
  op.state='unknown';
  return saveVault(db,crypto,handle,data);
}

/* For testing the state machine ONLY. A production integration would have to
   authenticate and authorize a server-issued, durable receipt and recheck
   current scope; matching these untrusted fields alone proves nothing. The
   operation and original payload remain in the encrypted journal. */
export async function recordExperimentalMockReceipt(db,crypto,handle,receipt){
  const snapshot=cloneExperimentalPayload({receipt}).receipt;
  if(!keys(snapshot,['id','digest','outcome']) || !['accepted','refused','conflict'].includes(snapshot.outcome))fail('invalid_receipt');
  const data=journal(handle),op=await findVerified(crypto,data,snapshot.id);
  if(op.state!=='unknown')fail('invalid_transition');
  if(snapshot.digest!==op.digest)fail('receipt_mismatch');
  op.state=snapshot.outcome;
  return saveVault(db,crypto,handle,data);
}

// Canonical wire input ONLY for the isolated synthetic boolean-record trial.
// Never pass clinical data or assume this proves the server principal.
const validTrialBody=b=>keys(b,['recordId','expectedVersion','value']) && typeof b.recordId==='string' && /^[0-9a-f]{32}$/.test(b.recordId) &&
  Number.isSafeInteger(b.expectedVersion) && b.expectedVersion>=0 && typeof b.value==='boolean';
const validIds=ids=>Array.isArray(ids) && ids.length>0 && ids.length<=20 && ids.every(id=>typeof id==='string' && /^[0-9a-f]{32}$/.test(id)) && new Set(ids).size===ids.length;
export async function appendExperimentalTrialRecord(db,crypto,handle,body){
  const snapshot=cloneExperimentalPayload({body}).body;
  if(!validTrialBody(snapshot))fail('invalid_operation');
  // Construct property order explicitly; the trial server hashes this wire form.
  return appendExperimentalOperation(db,crypto,handle,'trial.record',{recordId:snapshot.recordId,expectedVersion:snapshot.expectedVersion,value:snapshot.value});
}
export async function markExperimentalBatchAttempt(db,crypto,handle,ids){
  const selected=cloneExperimentalPayload({ids}).ids;
  if(!validIds(selected))fail('invalid_batch');
  const data=journal(handle);
  for(const id of selected){
    const op=await findVerified(crypto,data,id);
    if(op.state!=='pending' || op.kind!=='trial.record' || !validTrialBody(op.body))fail('invalid_transition');
    op.state='unknown';
  }
  return saveVault(db,crypto,handle,data);
}
export async function buildExperimentalTrialBatch(crypto,handle,ids){
  const selected=cloneExperimentalPayload({ids}).ids;
  if(!validIds(selected))fail('invalid_batch');
  const data=journal(handle),operations=[];
  for(const id of selected){
    const op=await findVerified(crypto,data,id);
    if(op.state!=='unknown' || op.kind!=='trial.record' || !validTrialBody(op.body))fail('invalid_transition');
    operations.push({id:op.id,recordId:op.body.recordId,expectedVersion:op.body.expectedVersion,value:op.body.value});
  }
  return {operations};
}
/* Mock result ingestion for synthetic tests only. Validate the entire response
   before one CAS write; missing, malformed or mismatched receipts leave all
   selected operations unknown. A matched response is NOT authenticated here. */
export async function recordExperimentalBatchMockReceipts(db,crypto,handle,ids,receipts){
  const snapshot=cloneExperimentalPayload({ids,receipts}),selected=snapshot.ids,items=snapshot.receipts;
  if(!validIds(selected) || !Array.isArray(items) || items.length!==selected.length)fail('invalid_receipt');
  const byId=new Map();
  for(const r of items){
    if(!keys(r,['id','digest','outcome','resultVersion','commitRev']) || !selected.includes(r.id) || byId.has(r.id) ||
      !['applied','conflict'].includes(r.outcome) || !Number.isSafeInteger(r.resultVersion) || r.resultVersion<0 ||
      !Number.isSafeInteger(r.commitRev) || r.commitRev<1)fail('invalid_receipt');
    byId.set(r.id,r);
  }
  const data=journal(handle);
  for(const id of selected){
    const op=await findVerified(crypto,data,id),r=byId.get(id);
    if(op.state!=='unknown' || op.kind!=='trial.record' || !validTrialBody(op.body))fail('invalid_transition');
    if(r.digest!==op.digest || (r.outcome==='applied' && r.resultVersion!==op.body.expectedVersion+1) ||
      (r.outcome==='conflict' && r.resultVersion===op.body.expectedVersion))fail('receipt_mismatch');
    op.state=r.outcome==='applied'?'accepted':'conflict';
  }
  return saveVault(db,crypto,handle,data);
}
