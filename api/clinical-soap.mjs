/* Default-off SOAP command primitive. Inputs and receipts contain no inferred
   diagnosis, measurement, signature or encounter date. The HTTP handler owns
   authorization and atomic persistence; this module never modifies its input. */
const FIELDS=['patientId','subjective','objective','assessment','plan'];
/* Receipts are the only safe acknowledgement after a lost response. Do not
   trim them to make room: an evicted command could create another note when
   retried. New work pauses at this bounded capacity; exact retries still run. */
export const SOAP_RECEIPT_MAX=5000;
const failure=(code,status=400)=>({ok:false,code,status});

export function createSoapNote(notes,receipts,actor,input,ctx){
  if(notes!==undefined && !Array.isArray(notes) || receipts!==undefined && !Array.isArray(receipts))
    return failure('soap_storage_invalid',503);
  const rows=notes||[], journal=receipts||[];
  if(!actor || typeof actor!=='string' || !ctx || typeof ctx.canAccess!=='function' || typeof ctx.newId!=='function' ||
     typeof ctx.now!=='string' || !/^[a-f0-9]{64}$/.test(ctx.digest||'') || typeof ctx.requestId!=='string' ||
     !/^[A-Za-z0-9_-]{12,100}$/.test(ctx.requestId))return failure('soap_request_invalid');
  if(!input || typeof input!=='object' || Array.isArray(input) ||
     Object.keys(input).length!==FIELDS.length || FIELDS.some(k=>!Object.hasOwn(input,k)) ||
     Object.keys(input).some(k=>!FIELDS.includes(k)))return failure('soap_fields_invalid');
  if(typeof input.patientId!=='string' || !input.patientId.trim() || input.patientId!==input.patientId.trim() || input.patientId.length>160 ||
     FIELDS.slice(1).some(k=>typeof input[k]!=='string'||!input[k].trim()||input[k].length>4000))return failure('soap_fields_invalid');
  // Always check current authorization before inspecting or confirming a receipt.
  if(!ctx.canAccess(input.patientId))return failure('soap_scope_denied',403);
  const matches=journal.filter(r=>r && r.id===ctx.requestId);
  if(matches.length>1)return failure('soap_storage_invalid',503);
  if(matches.length){
    const r=matches[0];
    if(r.actor!==actor || r.digest!==ctx.digest || r.patientId!==input.patientId)return failure('soap_request_id_conflict',409);
    const existing=rows.filter(n=>n && n.id===r.noteId);
    if(existing.length!==1 || existing[0].patientId!==r.patientId || existing[0].authorId!==r.actor ||
       existing[0].source!=='authenticated-soap-command-v1' || FIELDS.slice(1).some(k=>existing[0][k]!==input[k]))
      return failure('soap_storage_invalid',503);
    return {ok:true,duplicate:true};
  }
  // This deliberately follows duplicate validation so a committed command
  // remains safely retryable while authorized retention work is pending.
  if(journal.length>=SOAP_RECEIPT_MAX)return failure('soap_receipt_retention_capacity',503);
  const id=ctx.newId();
  if(typeof id!=='string' || !id || rows.some(n=>n && n.id===id))return failure('soap_storage_invalid',503);
  const note={id,patientId:input.patientId,subjective:input.subjective,objective:input.objective,
    assessment:input.assessment,plan:input.plan,authorId:actor,recordedAt:ctx.now,source:'authenticated-soap-command-v1'};
  const receipt={id:ctx.requestId,actor,patientId:input.patientId,noteId:id,digest:ctx.digest,recordedAt:ctx.now};
  return {ok:true,note,receipt};
}
