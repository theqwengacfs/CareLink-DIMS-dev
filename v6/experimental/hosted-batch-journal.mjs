/* Synthetic-only bridge to the opt-in hosted batch receipt contract. This is
   NOT bundled, authenticated, an approved outbox, or suitable for real data.
   The injected transport and local identity are untrusted. No legacy data is
   read, migrated, removed or submitted by this module. */
import {cloneExperimentalPayload,saveVault} from './encrypted-queue-store.mjs';
const FORMAT='carelink-experimental-hosted-batches-v1', encoder=new TextEncoder();
const fail=code=>{const e=new Error(code);e.code=code;throw e;};
const exact=(o,ks)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).sort().join(',')===ks.slice().sort().join(',');
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const idValid=id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
const hashValid=hash=>typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash);
const reasonValid=reason=>typeof reason==='string' && /^[a-z0-9_]{1,80}$/.test(reason);
const digest=async(crypto,baseRev,patches)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([baseRev,patches])))));
const validPayload=(baseRev,patches)=>Number.isSafeInteger(baseRev) && baseRev>=0 && Array.isArray(patches) && patches.length>=1 && patches.length<=100 &&
  encoder.encode(JSON.stringify([baseRev,patches])).length<=512*1024;
function validReceipt(receipt,batch){
  if(!receipt || receipt.id!==batch.id || !Number.isSafeInteger(receipt.commitRev) || receipt.commitRev<1)return false;
  if(exact(receipt,['id','commitRev','cancelled']))return receipt.cancelled===true;
  return receipt.commitRev>batch.baseRev && exact(receipt,['id','commitRev','merged','results']) && Number.isSafeInteger(receipt.merged) && receipt.merged>=0 &&
    Array.isArray(receipt.results) && receipt.results.length===batch.patches.length && receipt.results.every((r,i)=>{
      if(!r || r.index!==i)return false;
      if(r.status==='processed')return exact(r,['index','status']);
      return exact(r,['index','status','reason']) && reasonValid(r.reason) &&
        (r.status==='rejected' || (r.status==='transformed' && r.reason==='server_changed_value'));
    });
}
export const emptySyntheticHostedJournal=()=>({format:FORMAT,batches:[]});
function journal(handle){
  if(!handle || !handle.payload)fail('invalid_journal');
  const j=cloneExperimentalPayload(handle.payload),ids=new Set();
  if(!exact(j,['format','batches']) || j.format!==FORMAT || !Array.isArray(j.batches) || j.batches.length>20)fail('invalid_journal');
  for(const b of j.batches){
    if(!exact(b,['id','baseRev','patches','digest','state','receipt']) || !idValid(b.id) || ids.has(b.id) ||
       !hashValid(b.digest) || !validPayload(b.baseRev,b.patches) || !['pending','unknown','recorded','cancelled'].includes(b.state) ||
       (['pending','unknown'].includes(b.state) ? b.receipt!==null : !validReceipt(b.receipt,b)) ||
       (b.state==='cancelled' && b.receipt?.cancelled!==true) || (b.state==='recorded' && b.receipt?.cancelled===true))fail('invalid_journal');
    ids.add(b.id);
  }
  return j;
}
async function selected(crypto,j,id){
  if(!idValid(id))fail('invalid_batch');
  const b=j.batches.find(row=>row.id===id);
  if(!b)fail('batch_missing');
  if(await digest(crypto,b.baseRev,b.patches)!==b.digest)fail('payload_mismatch');
  return b;
}
// Encrypt and commit the stable ID plus exact input BEFORE a request can start.
export async function appendSyntheticHostedBatch(db,crypto,handle,baseRev,patches){
  const snapshot=cloneExperimentalPayload({baseRev,patches});
  if(!validPayload(snapshot.baseRev,snapshot.patches))fail('invalid_batch');
  const j=journal(handle);if(j.batches.length>=20)fail('journal_full');
  const id=hex(crypto.getRandomValues(new Uint8Array(16)));
  if(j.batches.some(b=>b.id===id))fail('id_collision');
  j.batches.push({id,baseRev:snapshot.baseRev,patches:snapshot.patches,digest:await digest(crypto,snapshot.baseRev,snapshot.patches),state:'pending',receipt:null});
  return {id,handle:await saveVault(db,crypto,handle,j)};
}
// All outcomes except a complete, locally validated injected response remain
// unknown. A fabricated response can fool this experiment; no authentication
// is provided. Every recorded batch retains its full original input and indexed
// results, including rejections and transformations; nothing is cleared.
export async function sendSyntheticHostedBatch({db,crypto,handle,id,mode,transport}){
  if(!['begin','retry','cancel','lookup'].includes(mode) || typeof transport!=='function')fail('invalid_transport');
  const j=journal(handle),b=await selected(crypto,j,id);
  if((mode==='begin' && b.state!=='pending') || (['retry','lookup'].includes(mode) && b.state!=='unknown') ||
     (mode==='cancel' && !['pending','unknown'].includes(b.state)))fail('invalid_transition');
  b.state='unknown';
  // The write is also a stale-handle CAS fence before a retry/cancellation.
  // It is not an exclusive lease across separate tabs after this commit.
  let held=await saveVault(db,crypto,handle,j);
  const wire=['cancel','lookup'].includes(mode) ? {route:mode==='cancel'?'state/receipt/cancel':'state/receipt',method:'POST',body:{id:b.id,baseRev:b.baseRev,patches:b.patches}}
    : {route:'state',method:'PUT',body:{receipt:{version:'v1',id:b.id},baseRev:b.baseRev,patches:b.patches}};
  let response;
  try{response=await transport(cloneExperimentalPayload(wire));}catch(_e){return {status:'unknown',reason:'transport_failure',handle:held};}
  try{response=cloneExperimentalPayload({status:response?.status,body:response?.body});}
  catch(_e){return {status:'unknown',reason:'unconfirmed_response',handle:held};}
  const body=response.body,receipt=body?.receipt;
  if(response.status!==200 || body?.ok!==true || (mode!=='lookup' && typeof body.duplicate!=='boolean') || !validReceipt(receipt,b) ||
     (mode==='cancel' && (typeof body.cancelled!=='boolean' || body.cancelled!==Boolean(receipt.cancelled))) ||
     (['begin','retry'].includes(mode) && receipt.cancelled===true))return {status:'unknown',reason:'unconfirmed_response',handle:held};
  const updated=journal(held),entry=await selected(crypto,updated,id);
  if(entry.state!=='unknown')fail('invalid_transition');
  entry.receipt=receipt;entry.state=receipt.cancelled===true?'cancelled':'recorded';
  try{held=await saveVault(db,crypto,held,updated);}
  catch(error){return {status:'unknown',reason:error?.code==='vault_conflict'?'vault_conflict':'storage_unavailable',handle:held};}
  return {status:'mock-recorded',handle:held};
}
