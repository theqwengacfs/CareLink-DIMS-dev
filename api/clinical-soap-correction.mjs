/* Default-off SOAP correction primitive. This is not a clinical approval or a
   UI workflow. Preserve the original and append each correction as a new row.
   The caller must authorize the session and save note, receipt and audit in a
   single CAS snapshot. No input object or retained record is mutated here. */
import {createHash} from 'node:crypto';
import {SOAP_RECEIPT_MAX} from './clinical-soap.mjs';
const TEXT=['subjective','objective','assessment','plan'];
const INPUT=['patientId','noteId','expectedVersion',...TEXT,'reason'];
const fail=(code,status=400)=>({ok:false,code,status});
const nonempty=(s,max)=>typeof s==='string' && s.length<=max && !!s.trim();
const safeId=s=>nonempty(s,160) && s===s.trim();
const textFieldsValid=o=>TEXT.every(k=>nonempty(o[k],4000));
const exact=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
export function soapCorrectionDigest(input){
  return createHash('sha256').update(JSON.stringify({command:'correct',payload:{patientId:input.patientId,noteId:input.noteId,
    expectedVersion:input.expectedVersion,subjective:input.subjective,objective:input.objective,assessment:input.assessment,plan:input.plan,reason:input.reason}})).digest('hex');
}
// Create-v1 hashes JSON in the caller's property order, which was not retained.
// Check all 120 possible orders of its five exact string fields, rather than
// silently assuming the original order or weakening integrity checks.
function matchesCreateDigest(root,digest){
  function visit(remaining,obj){
    if(!remaining.length)return createHash('sha256').update(JSON.stringify(obj)).digest('hex')===digest;
    return remaining.some((key,i)=>visit(remaining.filter((_,j)=>i!==j),{...obj,[key]:root[key]}));
  }
  return visit(['patientId',...TEXT],{});
}

export function correctSoapNote(notes,receipts,actor,input,ctx){
  if(!Array.isArray(notes) || !Array.isArray(receipts))return fail('soap_storage_invalid',503);
  if(!safeId(actor) || !ctx || typeof ctx.canAccess!=='function' || typeof ctx.newId!=='function' ||
     typeof ctx.now!=='string' || !/^[a-f0-9]{64}$/.test(ctx.digest||'') ||
     typeof ctx.requestId!=='string' || !/^[A-Za-z0-9_-]{12,100}$/.test(ctx.requestId))return fail('soap_request_invalid');
  if(!exact(input,INPUT) || !safeId(input.patientId) || !safeId(input.noteId) ||
     !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion<1 || input.expectedVersion>=Number.MAX_SAFE_INTEGER ||
     !textFieldsValid(input) || !nonempty(input.reason,1000))return fail('soap_fields_invalid');
  if(ctx.digest!==soapCorrectionDigest(input))return fail('soap_request_invalid');
  // Check current patient scope before revealing whether a note or receipt exists.
  if(!ctx.canAccess(input.patientId))return fail('soap_scope_denied',403);
  const noteById=new Map(),receiptById=new Map(),receiptByNote=new Map();
  const add=(map,key,value)=>{const entries=map.get(key)||[];entries.push(value);map.set(key,entries);};
  for(const n of notes)if(n && typeof n==='object')add(noteById,n.id,n);
  for(const r of receipts)if(r && typeof r==='object'){add(receiptById,r.id,r);add(receiptByNote,r.noteId,r);}
  const roots=noteById.get(input.noteId)||[];
  if(roots.length!==1)return fail(roots.length?'soap_storage_invalid':'soap_note_unavailable',roots.length?503:404);
  const root=roots[0];
  if(root.patientId!==input.patientId || root.source!=='authenticated-soap-command-v1' || root.authorId!==actor)
    return fail('soap_note_unavailable',404);
  if(!safeId(root.id) || !textFieldsValid(root) || !nonempty(root.recordedAt,100))return fail('soap_storage_invalid',503);
  const initialReceipts=receiptByNote.get(root.id)||[];
  if(initialReceipts.length!==1 || initialReceipts[0].actor!==actor || initialReceipts[0].patientId!==input.patientId ||
     initialReceipts[0].recordedAt!==root.recordedAt || typeof initialReceipts[0].id!=='string' ||
     !/^[A-Za-z0-9_-]{12,100}$/.test(initialReceipts[0].id) || (receiptById.get(initialReceipts[0].id)||[]).length!==1 ||
     !/^[a-f0-9]{64}$/.test(initialReceipts[0].digest||'') || !matchesCreateDigest(root,initialReceipts[0].digest))
    return fail('soap_storage_invalid',503);
  // Do not trust a partial, duplicated or malformed chain. Legacy notes are
  // deliberately not upgraded or repaired implicitly.
  const revisions=notes.filter(n=>n && n.rootNoteId===root.id);
  const revisionReceipts=receipts.filter(r=>r && r.rootNoteId===root.id);
  if(revisions.length>128 || revisionReceipts.length!==revisions.length ||
     revisionReceipts.some(r=>r.command!=='correct' || !revisions.some(n=>n.id===r.noteId)))
    return fail('soap_storage_invalid',503);
  const versions=new Map();let previous=root.id;
  for(const n of revisions){
    if(n.source!=='authenticated-soap-correction-v1' || !safeId(n.id) || n.id===root.id ||
       n.patientId!==input.patientId || n.authorId!==actor || !Number.isSafeInteger(n.version) || n.version<2 ||
       !safeId(n.previousNoteId) || !textFieldsValid(n) || !nonempty(n.reason,1000) || !nonempty(n.recordedAt,100) ||
       versions.has(n.version) || (noteById.get(n.id)||[]).length!==1)return fail('soap_storage_invalid',503);
    const matching=receiptByNote.get(n.id)||[];
    if(matching.length!==1 || matching[0].command!=='correct' || matching[0].actor!==actor || matching[0].patientId!==input.patientId ||
       matching[0].rootNoteId!==root.id || matching[0].version!==n.version || matching[0].recordedAt!==n.recordedAt ||
       typeof matching[0].id!=='string' || !/^[A-Za-z0-9_-]{12,100}$/.test(matching[0].id) ||
       (receiptById.get(matching[0].id)||[]).length!==1 ||
       matching[0].digest!==soapCorrectionDigest({...n,noteId:root.id,expectedVersion:n.version-1}))
      return fail('soap_storage_invalid',503);
    versions.set(n.version,n);
  }
  for(let v=2;v<=revisions.length+1;v++){
    const n=versions.get(v);if(!n || n.previousNoteId!==previous)return fail('soap_storage_invalid',503);
    previous=n.id;
  }
  const hits=receiptById.get(ctx.requestId)||[];
  if(hits.length>1)return fail('soap_storage_invalid',503);
  if(hits.length){
    const r=hits[0];
    if(r.command!=='correct' || r.actor!==actor || r.digest!==ctx.digest || r.patientId!==input.patientId || r.rootNoteId!==root.id)
      return fail('soap_request_id_conflict',409);
    const n=versions.get(input.expectedVersion+1);
    if(!n || r.noteId!==n.id || r.version!==n.version || n.reason!==input.reason || TEXT.some(k=>n[k]!==input[k]))
      return fail('soap_storage_invalid',503);
    return {ok:true,duplicate:true};
  }
  if(input.expectedVersion!==revisions.length+1)return fail('soap_version_conflict',409);
  if(revisions.length>=128)return fail('soap_correction_capacity',503);
  // Never evict a receipt to create another correction. Existing exact retries
  // returned above remain safe acknowledgements at the retention boundary.
  if(receipts.length>=SOAP_RECEIPT_MAX)return fail('soap_receipt_retention_capacity',503);
  const id=ctx.newId();
  if(!safeId(id) || notes.some(n=>n && n.id===id))return fail('soap_storage_invalid',503);
  const version=input.expectedVersion+1;
  const note={id,patientId:input.patientId,subjective:input.subjective,objective:input.objective,assessment:input.assessment,plan:input.plan,
    authorId:actor,recordedAt:ctx.now,source:'authenticated-soap-correction-v1',rootNoteId:root.id,previousNoteId:previous,version,reason:input.reason};
  const receipt={id:ctx.requestId,command:'correct',actor,patientId:input.patientId,noteId:id,rootNoteId:root.id,version,digest:ctx.digest,recordedAt:ctx.now};
  return {ok:true,note,receipt};
}
