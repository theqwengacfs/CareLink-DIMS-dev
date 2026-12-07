/* Structured reviewer-raised follow-up flags, not clinical findings or source
   verification. The caller must authorize and CAS-save flags with their access
   event and audit; this module never mutates retained objects. */
export const SOURCE_FLAG_TYPES=Object.freeze(['provenance_unclear','content_unclear','identity_link_unclear','other_followup']);
const ID=/^[A-Za-z0-9_-]{24,100}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const safe=s=>typeof s==='string' && s.length>0 && s.length<=160;
const exact=(x,keys)=>x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k));
const FIELDS=['id','accessId','actorId','patientId','collection','recordId','recordDigest','issue','at'];
export function validSourceFlags(flags,accessEvents){
 if(flags===undefined)return true;
 if(!Array.isArray(flags)||flags.length>5000 || (accessEvents!==undefined && !Array.isArray(accessEvents)))return false;
 const ids=new Set(),accessById=new Map();
 if(accessEvents)for(const event of accessEvents){
  if(!event || typeof event.id!=='string')continue;
  const rows=accessById.get(event.id)||[];rows.push(event);accessById.set(event.id,rows);
 }
 for(const row of flags){
  if(!exact(row,FIELDS) || typeof row.id!=='string' || !ID.test(row.id) || ids.has(row.id) || !safe(row.accessId) || !safe(row.actorId) ||
     !safe(row.patientId) || !safe(row.collection) || !safe(row.recordId) || typeof row.recordDigest!=='string' || !DIGEST.test(row.recordDigest) ||
     !SOURCE_FLAG_TYPES.includes(row.issue) || typeof row.at!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at) ||
     !Number.isFinite(Date.parse(row.at)) || new Date(row.at).toISOString()!==row.at)return false;
  if(accessEvents){
   const matches=accessById.get(row.accessId)||[],a=matches[0];
   if(matches.length!==1 || a.kind!=='content' || a.actorId!==row.actorId || a.patientId!==row.patientId ||
      a.collection!==row.collection || a.recordId!==row.recordId || a.recordDigest!==row.recordDigest || !DIGEST.test(a.sessionDigest||''))return false;
  }
  ids.add(row.id);
 }
 return true;
}
export function projectSourceFlags(flags,{patientId,collection,recordId,recordDigest}){
 return (flags||[]).filter(f=>f.patientId===patientId && f.collection===collection && f.recordId===recordId)
  .slice(-50).reverse().map(f=>({actorId:f.actorId,issue:f.issue,at:f.at,matchesCurrent:f.recordDigest===recordDigest}));
}
export function prepareSourceFlag(flags,access,{requestId,actorId,issue,recordDigest,at}){
 if(!validSourceFlags(flags))return {ok:false,status:503,code:'review_flags_invalid'};
 if(typeof requestId!=='string' || !ID.test(requestId) || !SOURCE_FLAG_TYPES.includes(issue) || !safe(actorId) || typeof recordDigest!=='string' || !DIGEST.test(recordDigest))
  return {ok:false,status:400,code:'review_flag_invalid'};
 const old=(flags||[]).find(f=>f.id===requestId);
 if(old){
  if(old.actorId!==actorId || old.accessId!==access.id || old.issue!==issue)return {ok:false,status:409,code:'review_flag_id_conflict'};
  return {ok:true,duplicate:true,flag:old};
 }
 if((flags||[]).length>=5000)return {ok:false,status:503,code:'review_flags_capacity'};
 if(access.recordDigest!==recordDigest)return {ok:false,status:409,code:'review_changed'};
 const flag={id:requestId,accessId:access.id,actorId,patientId:access.patientId,collection:access.collection,recordId:access.recordId,recordDigest,issue,at};
 if(!validSourceFlags([flag]))return {ok:false,status:503,code:'review_flags_invalid'};
 return {ok:true,duplicate:false,flag};
}
