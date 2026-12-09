/* Server-owned development workflows. They do not mutate existing accounts,
   legacy referrals or archived reports. Access comes from the session scope. */
import {createHash} from 'node:crypto';
const legacyDigest=row=>createHash('sha256').update(JSON.stringify(row)).digest('hex');
const RECOVERY_BINDING='user-id-and-username-v1';
const RECOVERY_PROTOCOL='referral-recovery-v2';
const canonicalUsername=scope=>String(scope?.username||'').trim().toLowerCase();
const recoveryFingerprint=(id,command,payload)=>legacyDigest([id,command,payload]);
const receiptActorMatches=(row,scope)=>Boolean(row && row.actor===scope.userId &&
 row.actorBinding===RECOVERY_BINDING && row.actorUsername===canonicalUsername(scope) && row.actorUsername);
const clean=(v,n)=>String(v??'').trim().slice(0,n);
const deny=(status,code,msg)=>({ok:false,status,code,msg});
const active=u=>u&&u.status==='active'&&u.active!==false&&u.unconfirmed!==true;
// Match the existing server's explicit two-county clinical exception for the
// Kisumu lead MCM. No other role gains cross-county access.
const local=(u,c)=>Boolean(u?.countyId && (u.countyId===c ||
 (u.roleId==='mcm'&&u.username==='mcm.kisumu'&&['kisumu','homabay'].includes(c))));
// Session claims can outlive account changes. Require one matching, current
// account before using its role or county for any workflow authorization.
function actorFor(scope,db){
 if(!scope||typeof scope.userId!=='string'||!scope.userId||typeof scope.username!=='string'||!scope.username||typeof scope.countyId!=='string'||!scope.countyId)return null;
 const users=Array.isArray(db?.users)?db.users:[];
 const matches=users.filter(u=>u && (u.id===scope?.userId || u.username===scope?.username));
 if(matches.length!==1)return null;
 const u=matches[0];
 return active(u)&&u.id===scope.userId&&u.username===scope.username&&u.roleId===scope.roleId&&u.countyId===scope.countyId?u:null;
}
function permits(user,...caps){
 const overrides=user?.permOverrides;
 if(overrides!=null&&(typeof overrides!=='object'||Array.isArray(overrides)))return false;
 if(overrides?.deny!=null&&!Array.isArray(overrides.deny))return false;
 if(overrides?.grant!=null&&!Array.isArray(overrides.grant))return false;
 return !(overrides?.deny||[]).some(d=>d==='*'||caps.some(c=>d===c||d===c.split('.')[0]+'.*'));
}
function activeGrantor(db,id,role,county){
 if(typeof id!=='string'||!id||typeof county!=='string'||!county)return false;
 const users=Array.isArray(db?.users)?db.users:[];
 const matches=users.filter(u=>u&&u.id===id);
 if(matches.length!==1)return false;
 const grantor=matches[0];
 return typeof grantor.username==='string'&&grantor.username!==''&&users.filter(u=>u&&u.username===grantor.username).length===1&&
  active(grantor)&&grantor.roleId===role&&local(grantor,county)&&
  permits(grantor,'ccc.desk',...(role==='mcm'?['clinical.mcm']:[]));
}
// A legacy "verified" flag is only a directory status, not proof of an MOU.
// MCM and administrator must explicitly grant a particular active entry. A
// changed or ambiguous directory entry invalidates the grant until reviewed.
function facilityFor(db,id,county){
 if(typeof id!=='string'||!id||!Array.isArray(db?.referralEntities))return null;
 const matches=db.referralEntities.filter(f=>f&&f.id===id);
 if(matches.length!==1)return null;
 const f=matches[0],namedCounty=typeof f.county==='string'?({'kisumu':'kisumu','homa bay':'homabay'}[f.county.trim().toLowerCase()]||''):'';
 const canonical=f.countyId||namedCounty;
 if((f.county!=null&&!namedCounty)||(f.countyId&&namedCounty&&f.countyId!==namedCounty)||canonical!==county||f.active!==true||f.status!=='verified'||
    typeof f.name!=='string'||!f.name.trim()||f.name.length>200||f.name!==f.name.trim())return null;
 return f;
}
function validDeskFacility(desk,db){
 const facility=facilityFor(db,desk?.facilityId,desk?.countyId);
 return facility&&desk.facilityName===facility.name?facility:null;
}
function currentDesk(l,scope,db){
 const desk=l.desks.find(d=>d.id===scope.userId&&d.countyId===scope.countyId);
 const actor=actorFor(scope,db);
 return scope.roleId==='ccc.clinician'&&actor&&permits(actor,'ccc.desk','patient.view.basic')&&desk&&validDeskFacility(desk,db)&&
  activeGrantor(db,desk.permittedBy,'mcm',desk.countyId)&&
  activeGrantor(db,desk.authorizedBy,'countyadmin',desk.countyId)?desk:null;
}
function fresh(ledger){
 if(ledger==null)return {desks:[],referrals:[],reports:[],receipts:[],legacyLinks:[]};
 if(!ledger || typeof ledger!=='object'||['desks','referrals','reports','receipts'].some(k=>!Array.isArray(ledger[k]))||(ledger.legacyLinks!==undefined&&!Array.isArray(ledger.legacyLinks)))return null;
 const normalized={...ledger,legacyLinks:ledger.legacyLinks||[]};
 for(const key of ['desks','referrals','reports','receipts','legacyLinks']){
  const ids=new Set();
  for(const row of normalized[key]){
   if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.id!=='string'||!row.id||ids.has(row.id))return null;
   ids.add(row.id);
   if(key==='reports' && (!Array.isArray(row.publications)||row.publications.some(p=>!p||typeof p!=='object'||typeof p.id!=='string')))return null;
   if(key==='referrals' && row.feedback!==undefined && (!Array.isArray(row.feedback)||row.feedback.length>200||row.feedback.some(f=>!f||typeof f!=='object'||typeof f.id!=='string'||!f.id||typeof f.by!=='string'||typeof f.at!=='string'||typeof f.text!=='string')))return null;
   if(key==='legacyLinks'&&(!Array.isArray(row.history)||!['active','revoked'].includes(row.status)))return null;
  }
 }
 return structuredClone(normalized);
}
export function readWorkspaceFlows(ledger,scope,db){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 const u=actorFor(scope,db);if(!u)return deny(403,'account_inactive','Active current account required.');
 const allUsers=Array.isArray(db.users)?db.users:[],staff=allUsers.filter(active);
 // Administrative visibility of a seat is not permission or credential issuance.
 // Withhold duplicate identities rather than implying which record is current.
 const awaitingClinicians=['mcm','countyadmin'].includes(scope.roleId)&&permits(u,'ccc.desk',...(scope.roleId==='mcm'?['clinical.mcm']:[]))
  ? allUsers.filter(x=>x&&x.roleId==='ccc.clinician'&&!active(x)&&local(scope,x.countyId)&&typeof x.id==='string'&&x.id&&typeof x.username==='string'&&x.username&&allUsers.filter(y=>y&&(y.id===x.id||y.username===x.username)).length===1)
    .map(x=>({id:x.id,name:typeof x.name==='string'?x.name:'',countyId:x.countyId,status:x.unconfirmed?'unconfirmed':'inactive'})) : [];
 const desks=staff.filter(x=>x.roleId==='ccc.clinician'&&local(scope,x.countyId)&&(['mcm','countyadmin'].includes(scope.roleId)||x.id===scope.userId)).map(x=>{
  const d=l.desks.find(row=>row.id===x.id)||{},p={userId:x.id,username:x.username,roleId:x.roleId,countyId:x.countyId};
  return {id:x.id,name:x.name,countyId:x.countyId,...d,facilityCurrent:Boolean(validDeskFacility(d,db)),currentlyAuthorized:Boolean(currentDesk(l,p,db))};
 });
 const facilities=scope.roleId==='mcm'&&permits(u,'ccc.desk','clinical.mcm')&&Array.isArray(db.referralEntities)
  ? db.referralEntities.flatMap(f=>['kisumu','homabay'].flatMap(county=>local(scope,county)&&facilityFor(db,f?.id,county)===f?[{id:f.id,name:f.name,countyId:county}]:[])) : [];
 // Re-check the linked patient against the current scope, not a historical
 // copied area, and withhold ambiguous identities. Field users receive only a
 // minimal referral summary; approval is not a blanket grant to clinical notes.
 const patients=Array.isArray(db.patients)?db.patients:[], patientsById=new Map();
 for(const patient of patients)if(patient&&typeof patient.id==='string'&&patient.id){
  const previous=patientsById.get(patient.id);
  patientsById.set(patient.id,previous===undefined?patient:null); // duplicates remain ambiguous
 }
 const referrals=l.referrals.flatMap(r=>{
  if(!local(scope,r.countyId))return [];
  const patient=patientsById.get(r.patientId);
  if(!patient||patient.countyId!==r.countyId||patient.areaId!==r.areaId)return [];
  if((scope.roleId==='mcm'&&permits(u,'ccc.desk','clinical.mcm','patient.view.basic'))||(scope.roleId==='ccc.clinician'&&r.createdBy===scope.userId&&currentDesk(l,scope,db)))return [r];
  if(['caregiver','coordinator','chw'].includes(scope.roleId)&&permits(u,'ccc.desk','patient.view.basic')&&r.status==='approved'&&Array.isArray(u.areaIds)&&u.areaIds.includes(patient.areaId))
   return [{id:r.id,patientId:r.patientId,countyId:r.countyId,areaId:r.areaId,facility:r.facility,status:r.status,createdAt:r.createdAt,approvedAt:r.approvedAt}];
  return [];
 });
 // Retained legacy entries are never migrated or interpreted as new workflow
 // approvals. Only a scoped MCM may read the explicitly linked subset; a code,
 // name or initials alone cannot establish a patient identity or field access.
 const legacyRows=Array.isArray(db.cccReferrals)?db.cccReferrals:[];
 const legacyCounts=new Map(),linksById=new Map(l.legacyLinks.map(link=>[link.id,link]));
 for(const row of legacyRows)if(typeof row?.id==='string'&&row.id)legacyCounts.set(row.id,(legacyCounts.get(row.id)||0)+1);
 let legacyNeedsReview=0;
 const legacyReferrals=[],legacyCandidates=[];
 const text=value=>typeof value==='string'?value:'';
 const legacyDetails=row=>({facilityName:text(row.facilityName),referralDate:text(row.referralDate),status:text(row.status),clinicalNotes:text(row.clinicalNotes),masterReportSummary:text(row.masterReportSummary),
  patientInitials:text(row.patientInitials),cccNumber:text(row.cccNumber),nationalId:text(row.nationalId),phone:text(row.phone),bmiAtReferral:typeof row.bmiAtReferral==='number'&&Number.isFinite(row.bmiAtReferral)?row.bmiAtReferral:null,
  needs:Array.isArray(row.needs)?row.needs.filter(v=>typeof v==='string'):[],referredByClinician:text(row.referredByClinician),referredByUsername:text(row.referredByUsername),lomamoCode:text(row.lomamoCode),
  feedbackThread:Array.isArray(row.feedbackThread)?row.feedbackThread.filter(f=>f&&typeof f==='object'&&!Array.isArray(f)).map(f=>({by:text(f.by),role:text(f.role),at:text(f.at),msg:text(f.msg)})):[]});
 if(scope.roleId==='mcm'&&permits(u,'ccc.desk','clinical.mcm','patient.view.basic'))for(const row of legacyRows){
  if(!row||!local(scope,row.countyId))continue;
  const validId=typeof row.id==='string'&&row.id&&legacyCounts.get(row.id)===1;
  const foundLink=validId?linksById.get(row.id):null,link=foundLink?.status==='active'?foundLink:null;
  const explicit=typeof row.patientId==='string'&&row.patientId?row.patientId:'';
  const reviewed=!explicit&&link&&link.sourceDigest===legacyDigest(row)&&link.countyId===row.countyId&&link.areaId===row.areaId?link.patientId:'';
  const patient=patientsById.get(explicit||reviewed);
  if(!validId||!patient||patient.countyId!==row.countyId||!row.areaId||patient.areaId!==row.areaId){
   legacyNeedsReview++;
   // County-scoped MCMs can inspect known recorded details before linking an
   // unambiguous source. This neither changes its patient nor approves it.
   if(validId&&(row.patientId===undefined||row.patientId===null||row.patientId==='')&&!link&&typeof row.areaId==='string'&&row.areaId)legacyCandidates.push({id:row.id,countyId:row.countyId,areaId:row.areaId,sourceDigest:legacyDigest(row),...legacyDetails(row)});
   continue;
  }
  legacyReferrals.push({id:row.id,patientId:patient.id,...legacyDetails(row),reviewedLink:Boolean(reviewed)});
 }
 const visibleReviewed=new Set(legacyReferrals.filter(r=>r.reviewedLink).map(r=>r.id));
 const legacyStaleLinks=scope.roleId==='mcm'&&permits(u,'ccc.desk','clinical.mcm','patient.view.basic')
  ? l.legacyLinks.filter(x=>x.status==='active'&&local(scope,x.countyId)&&!visibleReviewed.has(x.id)).map(x=>({id:x.id})) : [];
 const reports=l.reports.flatMap(r=>{
  const publications=(r.publications||[]).filter(p=>p.ownerId===scope.userId||p.recipientId===scope.userId);
  if(r.ownerId===scope.userId||r.recipientId===scope.userId)return [{...r,publications}];
  return publications.length?[{id:r.id,publications}]:[];
 });
 // Do not expose a global staff directory to every workflow caller.
 return {ok:true,desks,awaitingClinicians,referrals,reports,facilities,legacyReferrals,legacyCandidates,legacyStaleLinks,legacyNeedsReview};
}
// Legacy lookup exposes only a typed principal's own command. It is not an
// exact-content confirmation; newer clients use the separate confirmation
// endpoint below. Untyped historical receipts and cancellation tombstones are
// deliberately not interpreted as proof of this account's action.
export function workspaceFlowReceipt(ledger,scope,db,requestId){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 if(!actorFor(scope,db))return deny(403,'account_inactive','Active current account required.');
 if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return deny(400,'request_id_required','A request identifier is required.');
 const receipt=l.receipts.find(r=>r.id===requestId&&receiptActorMatches(r,scope)&&r.command!=='referral.cancelled');
 return {ok:true,found:Boolean(receipt),...(receipt?{requestId,command:receipt.command}:{})};
}
// Read-only confirmation of the ID, principal, command and exact salted
// payload fingerprint. A missing receipt, restored snapshot or legacy receipt
// is unknown, not evidence that a write never occurred. Return no patient data.
export function confirmWorkspaceFlow(ledger,scope,db,requestId,command,fingerprint){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 if(!actorFor(scope,db))return deny(403,'account_inactive','Active current account required.');
 if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{12,100}$/.test(requestId)||
    typeof command!=='string'||!command||command.length>80||!/^([a-f0-9]{64})$/.test(fingerprint||''))
  return deny(400,'confirmation_invalid','A complete recovery fingerprint is required.');
 const row=l.receipts.find(r=>r.id===requestId);
 const found=Boolean(receiptActorMatches(row,scope)&&row.command===command&&row.command!=='referral.cancelled'&&row.recoveryFingerprint===fingerprint);
 return {ok:true,protocol:RECOVERY_PROTOCOL,requestId,command,found,...(found?{matches:true}:{})};
}
// Reserving a missing ID cannot prove that an earlier commit did not happen:
// a complete restore can have removed both that commit and its receipt. Pause
// cancellation rather than returning a misleading completed/cancelled result.
export function cancelWorkspaceFlow(ledger,scope,db,requestId){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 if(!actorFor(scope,db))return deny(403,'account_inactive','Active current account required.');
 if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return deny(400,'request_id_required','A request identifier is required.');
 return deny(409,'workflow_cancellation_requires_review','The earlier outcome cannot be determined by cancellation. Preserve the browser marker and arrange authorized review.');
}
/* Server-side, bounded search instead of returning the first 200 patients.
   The trial desk must be currently authorized; ambiguous patient IDs are
   omitted. Searches require a term and results are returned in bounded pages. */
export function searchWorkspacePatients(ledger,scope,db,query,offset=0){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 const actor=actorFor(scope,db);
 const canReview=actor&&scope.roleId==='mcm'&&permits(actor,'ccc.desk','clinical.mcm','patient.view.basic');
 const desk=currentDesk(l,scope,db);
 if(!actor||(!desk&&!canReview))
  return deny(403,'desk_not_authorized','A currently authorized desk or scoped case manager is required.');
 const term=clean(query,100).toLocaleLowerCase();
 if(term.length<3)return deny(400,'query_short','Enter at least three characters.');
 if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return deny(400,'offset_invalid','Invalid search position.');
 const patients=Array.isArray(db.patients)?db.patients:[], counts=new Map();
 for(const p of patients)if(p&&typeof p.id==='string'&&p.id)counts.set(p.id,(counts.get(p.id)||0)+1);
 const results=patients.filter(p=>p&&counts.get(p.id)===1&&local(scope,p.countyId)&&
  [p.id,p.code,p.name].some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(term)))
  .sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||a.id.localeCompare(b.id));
 const page=results.slice(offset,offset+50).map(p=>({id:p.id,name:p.name,code:p.code,countyId:p.countyId,areaId:p.areaId}));
 return {ok:true,patients:page,nextOffset:offset+page.length<results.length?offset+page.length:null};
}
export function workspaceFlowCommand(ledger,scope,db,command,payload,{requestId,digest,now,id}){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 const actor=actorFor(scope,db);if(!actor)return deny(403,'account_inactive','Active current account required.');
 if(typeof command!=='string')return deny(400,'command_unknown','Unknown workflow command.');
 if((command.startsWith('desk.')||command.startsWith('referral.'))&&
    !permits(actor,'ccc.desk',...(scope.roleId==='mcm'?['clinical.mcm']:[]),...(command.startsWith('referral.')?['patient.view.basic']:[])))
  return deny(403,'permission_denied','Account permission does not allow this workflow.');
 if(!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return deny(400,'request_id_required','A request identifier is required.');
 const fingerprint=recoveryFingerprint(requestId,command,payload),old=l.receipts.find(r=>r.id===requestId);
 if(old)return receiptActorMatches(old,scope)&&old.command===command&&old.digest===digest&&old.recoveryFingerprint===fingerprint
  ?{ok:true,duplicate:true}:{...deny(409,'request_id_reused','Request identifier already used or requires authorized review.')};
 if(l.receipts.length>=10000)return deny(503,'workflow_capacity','Workflow receipt storage is full.');
 let entity;
 switch(command){
 case 'desk.permit': {
  const targets=(db.users||[]).filter(x=>x&&x.id===payload.id);
  const target=typeof payload.id==='string'&&payload.id&&targets.length===1&&active(targets[0])&&targets[0].roleId==='ccc.clinician'?targets[0]:null;
  if(scope.roleId!=='mcm'||!target||!local(scope,target.countyId))return deny(403,'desk_scope','Scoped MCM required.');
  const facility=facilityFor(db,payload.facilityId,target.countyId);
  if(!facility)return deny(400,'facility_invalid','Choose an active, unambiguous facility in the desk county.');
  entity=l.desks.find(d=>d.id===target.id);
  if(entity && (entity.countyId!==target.countyId || entity.permittedBy || entity.authorizedBy))return deny(409,'desk_exists','Permission already recorded or desk scope changed.');
  if(!entity){entity={id:target.id,countyId:target.countyId};l.desks.push(entity);}
  entity.facilityId=facility.id;entity.facilityName=facility.name;entity.permittedBy=scope.userId;entity.permittedAt=now;break;
 }
 case 'desk.authorize': {
  const targets=(db.users||[]).filter(x=>x&&x.id===payload.id);
  const target=typeof payload.id==='string'&&payload.id&&targets.length===1&&active(targets[0])&&targets[0].roleId==='ccc.clinician'?targets[0]:null;entity=l.desks.find(d=>d.id===payload.id);
  if(scope.roleId!=='countyadmin'||!target||!local(scope,target.countyId))return deny(403,'desk_scope','Scoped county administrator required.');
  if(!entity || entity.countyId!==target.countyId || !activeGrantor(db,entity.permittedBy,'mcm',entity.countyId) || entity.authorizedBy)return deny(409,'desk_order','Current MCM permission must precede authorisation.');
  if(payload.facilityId!==entity.facilityId||!validDeskFacility(entity,db))return deny(409,'facility_changed','The permitted facility changed or is no longer available.');
  entity.authorizedBy=scope.userId;entity.authorizedAt=now;break;
 }
 case 'desk.revoke': {
  entity=l.desks.find(d=>d.id===payload.id);
  if(!entity || !['mcm','countyadmin'].includes(scope.roleId) || !local(scope,entity.countyId))return deny(403,'desk_scope','Scoped MCM or county administrator required.');
  if(scope.roleId==='mcm'&&!entity.permittedBy || scope.roleId==='countyadmin'&&!entity.authorizedBy)return deny(409,'desk_order','No current grant to revoke.');
  if(entity.history!==undefined&&!Array.isArray(entity.history))return deny(503,'workflow_invalid','Desk grant history requires recovery.');
  entity.history=entity.history||[];
  entity.history.push({action:'revoked',by:scope.userId,roleId:scope.roleId,at:now,facilityId:entity.facilityId||null,facilityName:entity.facilityName||null,permittedBy:entity.permittedBy||null,permittedAt:entity.permittedAt||null,authorizedBy:entity.authorizedBy||null,authorizedAt:entity.authorizedAt||null});
  delete entity.authorizedBy;delete entity.authorizedAt;
  if(scope.roleId==='mcm'){delete entity.permittedBy;delete entity.permittedAt;delete entity.facilityId;delete entity.facilityName;}
  break;
 }
 case 'referral.submit': {
  const desk=currentDesk(l,scope,db);
  const patient=(db.patients||[]).filter(p=>p.id===payload.patientId);
  if(scope.roleId!=='ccc.clinician'||!desk)return deny(403,'desk_not_authorized','Desk authorisation required.');
  if(patient.length!==1||!local(scope,patient[0].countyId)||!patient[0].areaId)return deny(400,'patient_scope','Select a patient in your county.');
  if(payload.facilityId!==desk.facilityId)return deny(403,'facility_scope','The referral must use the facility authorised for this desk.');
  const notes=clean(payload.notes,5000);if(!notes)return deny(400,'fields_required','Referral details are required.');
  entity={id:id('ref'),patientId:patient[0].id,countyId:patient[0].countyId,areaId:patient[0].areaId,facilityId:desk.facilityId,facility:desk.facilityName,notes,status:'submitted',createdBy:scope.userId,createdAt:now};l.referrals.unshift(entity);break;
 }
 case 'referral.approve': {
  entity=l.referrals.find(r=>r.id===payload.id);if(scope.roleId!=='mcm'||!entity||!local(scope,entity.countyId))return deny(403,'referral_scope','Scoped MCM required.');
  const patients=(db.patients||[]).filter(p=>p&&p.id===entity.patientId);
  if(patients.length!==1||patients[0].countyId!==entity.countyId||patients[0].areaId!==entity.areaId)return deny(409,'patient_scope_changed','The patient link or scope requires review.');
  if(entity.status!=='submitted')return deny(409,'referral_status','Only a submitted referral can be approved.');entity.status='approved';entity.approvedBy=scope.userId;entity.approvedAt=now;break;
 }
 case 'referral.legacy_link': {
  if(scope.roleId!=='mcm'||payload.confirm!==true)return deny(403,'referral_scope','A scoped case manager must confirm the patient link.');
  const rows=Array.isArray(db.cccReferrals)?db.cccReferrals:[],matches=rows.filter(r=>r&&typeof payload.id==='string'&&r.id===payload.id);
  const row=matches.length===1?matches[0]:null;
  if(!row||!local(scope,row.countyId)||typeof row.areaId!=='string'||!row.areaId||!(row.patientId===undefined||row.patientId===null||row.patientId===''))return deny(409,'legacy_scope','The retained referral is unavailable for linking.');
  const text=value=>typeof value==='string'?value:'';
  if(payload.sourceDigest!==legacyDigest(row)||payload.countyId!==row.countyId||payload.areaId!==row.areaId||payload.patientInitials!==text(row.patientInitials)||payload.facilityName!==text(row.facilityName)||payload.referralDate!==text(row.referralDate))return deny(409,'legacy_changed','The displayed referral details changed; refresh and review again.');
  const patients=(db.patients||[]).filter(p=>p&&typeof payload.patientId==='string'&&p.id===payload.patientId);
  if(patients.length!==1||patients[0].countyId!==row.countyId||patients[0].areaId!==row.areaId)return deny(409,'patient_scope_changed','Choose a unique patient in the recorded county and area.');
  entity=l.legacyLinks.find(x=>x.id===row.id);
  if(entity&&entity.status==='active')return deny(409,'legacy_link_exists','A reviewed link already exists.');
  if(entity&&entity.history.length>=200)return deny(503,'legacy_link_capacity','The reviewed-link history is full.');
  if(!entity){entity={id:row.id,history:[]};l.legacyLinks.push(entity);}
  else entity.history.push({status:entity.status,patientId:entity.patientId,countyId:entity.countyId,areaId:entity.areaId,sourceDigest:entity.sourceDigest,by:entity.by,at:entity.at,revokedBy:entity.revokedBy,revokedAt:entity.revokedAt});
  Object.assign(entity,{status:'active',patientId:patients[0].id,countyId:row.countyId,areaId:row.areaId,sourceDigest:legacyDigest(row),by:scope.userId,at:now});
  delete entity.revokedBy;delete entity.revokedAt;break;
 }
 case 'referral.legacy_unlink': {
  entity=l.legacyLinks.find(x=>x.id===payload.id);
  if(scope.roleId!=='mcm'||!entity||!local(scope,entity.countyId))return deny(403,'referral_scope','A scoped case manager is required.');
  if(payload.confirm!==true||entity.status!=='active')return deny(409,'legacy_link_missing','Confirm removal of an active reviewed link.');
  entity.status='revoked';entity.revokedBy=scope.userId;entity.revokedAt=now;break;
 }
 case 'referral.feedback': {
  entity=l.referrals.find(r=>r.id===payload.id);
  if(!entity||!local(scope,entity.countyId))return deny(403,'referral_scope','Referral unavailable.');
  const allowed=scope.roleId==='mcm'||(scope.roleId==='ccc.clinician'&&entity.createdBy===scope.userId&&currentDesk(l,scope,db));
  if(!allowed)return deny(403,'referral_scope','Only the scoped MCM or the currently authorised referring clinician can add feedback.');
  const patients=(db.patients||[]).filter(p=>p&&p.id===entity.patientId);
  if(patients.length!==1||patients[0].countyId!==entity.countyId||patients[0].areaId!==entity.areaId)return deny(409,'patient_scope_changed','The patient link or scope requires review.');
  if(!['submitted','approved'].includes(entity.status))return deny(409,'referral_status','Feedback is unavailable for this referral.');
  if(typeof payload.text!=='string'||!payload.text.trim()||payload.text.length>2000)return deny(400,'fields_required','Enter feedback of at most 2,000 characters.');
  entity.feedback=entity.feedback||[];
  if(entity.feedback.length>=200)return deny(503,'feedback_capacity','This referral has reached the feedback limit.');
  entity.feedback.push({id:id('feedback'),by:scope.userId,roleId:scope.roleId,at:now,text:payload.text.trim()});break;
 }
 case 'report.save': {
  const title=clean(payload.title,200),body=clean(payload.body,10000),recipientId=clean(payload.recipientId,150);
  if(!title||!body)return deny(400,'fields_required','Title and report content are required.');
  if(recipientId && !(db.users||[]).some(x=>active(x)&&x.id===recipientId&&x.id!==scope.userId))return deny(400,'recipient_invalid','Select an active recipient.');
  entity=payload.id?l.reports.find(r=>r.id===payload.id&&r.ownerId===scope.userId):null;
  if(payload.id&&!entity)return deny(404,'report_missing','Report unavailable.');
  if(entity && entity.version!==payload.version)return deny(409,'report_version','The draft changed; refresh before editing.');
  if(!entity){entity={id:id('report'),ownerId:scope.userId,version:0,publications:[]};l.reports.unshift(entity);}
  Object.assign(entity,{title,body,recipientId,version:entity.version+1,updatedAt:now});break;
 }
 case 'report.publish': {
  entity=l.reports.find(r=>r.id===payload.id&&r.ownerId===scope.userId);if(!entity)return deny(404,'report_missing','Report unavailable.');
  if(entity.version!==payload.version)return deny(409,'report_version','The draft changed; refresh before publishing.');
  if(!entity.recipientId || !(db.users||[]).some(x=>active(x)&&x.id===entity.recipientId))return deny(400,'recipient_invalid','Select an active recipient.');
  entity.publications.unshift({id:id('publication'),ownerId:scope.userId,recipientId:entity.recipientId,title:entity.title,body:entity.body,version:entity.version,publishedAt:now});break;
 }
 default:return deny(400,'command_unknown','Unknown workflow command.');
 }
 l.receipts.push({id:requestId,actor:scope.userId,actorBinding:RECOVERY_BINDING,actorUsername:canonicalUsername(scope),
  command,digest,recoveryFingerprint:fingerprint,at:now});return {ok:true,ledger:l,id:entity.id};
}
