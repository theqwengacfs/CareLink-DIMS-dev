/* Synthetic-only transport experiment. Never bundled into CareLink; never use
   with clinical data. The injected transport is NOT authenticated by this
   module: a fabricated response can produce a mock journal outcome. */
import {markExperimentalBatchAttempt,buildExperimentalTrialBatch,recordExperimentalBatchMockReceipts} from './operation-journal.mjs';
import {cloneExperimentalPayload,saveVault} from './encrypted-queue-store.mjs';

// `mode` must be 'begin' for pending work or 'retry' for work already marked
// unknown. Nothing is sent before the mark has committed to encrypted storage.
// Every response except a completely validated mock receipt set remains unknown;
// even an HTTP refusal cannot prove that an earlier attempt did not commit.
export async function sendSyntheticDeviceTrialBatch({db,crypto,handle,ids,transport,mode}){
  if(!['begin','retry'].includes(mode) || typeof transport!=='function'){
    const e=new Error('invalid_trial_transport');e.code='invalid_trial_transport';throw e;
  }
  const selected=cloneExperimentalPayload({ids}).ids;
  let held=handle,wire;
  if(mode==='begin'){
    held=await markExperimentalBatchAttempt(db,crypto,held,selected);
    wire=await buildExperimentalTrialBatch(crypto,held,selected);
  }else{
    // A retry must not send from a stale unlocked tab. Verify the selected
    // unknown operations first, then CAS the unchanged encrypted journal to
    // fence a handle whose stored version was already replaced. This is not a
    // lease: another tab can open the new version after this CAS.
    wire=await buildExperimentalTrialBatch(crypto,held,selected);
    held=await saveVault(db,crypto,held,held.payload);
  }
  let response;
  try{response=await transport(wire);}catch(_e){return {status:'unknown',reason:'transport_failure',handle:held};}
  try{response=cloneExperimentalPayload({status:response?.status,body:response?.body});}
  catch(_e){return {status:'unknown',reason:'unconfirmed_response',handle:held};}
  if(response.status!==200 || !response.body || response.body.ok!==true ||
     typeof response.body.duplicate!=='boolean' || !Array.isArray(response.body.receipts))
    return {status:'unknown',reason:'unconfirmed_response',handle:held};
  try{
    held=await recordExperimentalBatchMockReceipts(db,crypto,held,selected,response.body.receipts);
    return {status:'mock-recorded',handle:held};
  }catch(error){
    return {status:'unknown',reason:['invalid_receipt','receipt_mismatch','invalid_transition','storage_unavailable','vault_conflict'].includes(error?.code)?error.code:'receipt_not_recorded',handle:held};
  }
}
