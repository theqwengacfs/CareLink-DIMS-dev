/* Bounded, synthetic-only pure state-machine checks. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createSoapNote} from '../../api/clinical-soap.mjs';
import {correctSoapNote,soapCorrectionDigest} from '../../api/clinical-soap-correction.mjs';
const actor='synthetic-author',now='2028-01-01T00:00:00.000Z';
const original={patientId:'synthetic-patient',subjective:'Synthetic one',objective:'Synthetic two',assessment:'Synthetic three',plan:'Synthetic four'};
const digest=createHash('sha256').update(JSON.stringify(original)).digest('hex');
const base={now,canAccess:()=>true,newId:()=>`synthetic-note-root`,requestId:'synthetic-root-0001',digest};
const made=createSoapNote(undefined,undefined,actor,original,base);assert.equal(made.ok,true);
const notes=[made.note],receipts=[made.receipt];let lastInput,lastCtx;
for(let i=1;i<=128;i++){
 const input={...original,noteId:made.note.id,expectedVersion:i,reason:`Synthetic correction ${i}`};
 const ctx={now,canAccess:()=>true,newId:()=>`synthetic-note-${i}`,requestId:`synthetic-request-${String(i).padStart(4,'0')}`,digest:soapCorrectionDigest(input)};
 const before=JSON.stringify([notes,receipts,input]);const result=correctSoapNote(notes,receipts,actor,input,ctx);
 assert.equal(result.ok,true,`correction ${i}`);assert.equal(JSON.stringify([notes,receipts,input]),before,'the primitive must not mutate its inputs');
 notes.push(result.note);receipts.push(result.receipt);lastInput=input;lastCtx=ctx;
}
assert.deepEqual(correctSoapNote(notes,receipts,actor,lastInput,lastCtx),{ok:true,duplicate:true},'existing retries still work at capacity');
const input={...lastInput,expectedVersion:129,reason:'Synthetic over capacity'};
const ctx={...lastCtx,requestId:'synthetic-capacity-request',digest:soapCorrectionDigest(input)};
const before=JSON.stringify([notes,receipts]);
assert.equal(correctSoapNote(notes,receipts,actor,input,ctx).code,'soap_correction_capacity');
assert.equal(JSON.stringify([notes,receipts]),before,'capacity refusal preserves all history');
console.log('SOAP correction primitive: bounded history, retry at capacity and immutable inputs passed (synthetic only).');
