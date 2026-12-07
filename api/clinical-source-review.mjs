/* Read-only, content-free source inventory for an authorized patient. This is
   not clinical verification, a correction, an immutable archive or an audit. */
import {createHmac} from 'node:crypto';
const COLLECTIONS=Object.freeze(['mcmNotes','visits','formRecords','pdcas','patientConditions','careCycles','calendarEvents','workspaceDrafts']);
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const present=(row,names)=>names.some(k=>typeof row[k]==='string' && row[k].trim().length>0);
const failure=(code,status)=>({ok:false,code,status});

export function clinicalSourceReview(db,patientId,collection,offset,expectedRev,rev,expectedVersion,sessionToken){
 if(typeof sessionToken!=='string'||!sessionToken || !COLLECTIONS.includes(collection)||typeof patientId!=='string'||!patientId||patientId.length>160||
    !Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(rev)||rev<0 ||
    (expectedVersion!=null && (typeof expectedVersion!=='string'||!/^[a-f0-9]{64}$/.test(expectedVersion))) ||
    (offset>0 && (!Number.isSafeInteger(expectedRev)||expectedRev!==rev)))
   return failure(offset>0&&expectedRev!==rev?'review_changed':'review_invalid',offset>0&&expectedRev!==rev?409:400);
 const rows=db?.[collection];
 if(rows!==undefined && !Array.isArray(rows))return failure('review_storage_invalid',503);
 const matches=(rows||[]).filter(r=>r && typeof r==='object' && !Array.isArray(r) && typeof r.patientId==='string' && r.patientId===patientId);
 const counts=new Map();
 for(const r of matches)if(typeof r.id==='string' && ID.test(r.id))counts.set(r.id,(counts.get(r.id)||0)+1);
 const metadata=matches.map(r=>{
  const id=typeof r.id==='string'&&ID.test(r.id)?r.id:null;
  return {id,duplicateId:id!==null&&counts.get(id)>1,
   authorFieldPresent:present(r,['authorId','by','caregiverId','createdBy','uploadedBy','assessedBy']),
   dateFieldPresent:present(r,['recordedAt','date','visitDate','evaluatedAt','createdAt','startedAt','uploadedAt']),
   sourceFieldPresent:present(r,['source','sourceType','sourceId','sourceFormId'])};
 });
 // Keyed to the current session and scoped, visible rows only. This marker
 // binds page and record openings to source content, without emitting an
 // unkeyed digest of potentially guessable clinical text. It is not an
 // independent signature or an immutable record of prior versions.
 const patients=Array.isArray(db?.patients)?db.patients.filter(p=>p && p.id===patientId):[];
 const reviewVersion=createHmac('sha256',sessionToken).update(JSON.stringify(['source-inventory-v2',patientId,collection,patients,matches])).digest('hex');
 if(offset>0 && expectedVersion!=null && expectedVersion!==reviewVersion)return failure('review_changed',409);
 if(offset>metadata.length)return failure('review_invalid',400);
 const page=metadata.slice(offset,offset+50);
 return {ok:true,collection,offset,nextOffset:offset+page.length,total:metadata.length,done:offset+page.length===metadata.length,rev,reviewVersion,records:page};
}
