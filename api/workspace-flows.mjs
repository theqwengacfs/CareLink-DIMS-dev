/* Server-owned development workflows. They do not mutate existing accounts,
   legacy referrals or archived reports. Access comes from the session scope. */
const clean=(v,n)=>String(v??'').trim().slice(0,n);
const deny=(status,code,msg)=>({ok:false,status,code,msg});
const active=u=>u&&u.status==='active'&&u.active!==false;
const local=(u,c)=>u.countyId && u.countyId===c;
function fresh(ledger){
 if(ledger==null)return {desks:[],referrals:[],reports:[],receipts:[]};
 if(!ledger || typeof ledger!=='object'||['desks','referrals','reports','receipts'].some(k=>!Array.isArray(ledger[k])))return null;
 return structuredClone(ledger);
}
export function readWorkspaceFlows(ledger,scope,db){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 const u=(db.users||[]).find(x=>active(x)&&x.id===scope.userId&&x.username===scope.username);if(!u)return deny(403,'account_inactive','Active account required.');
 const staff=(db.users||[]).filter(active);
 const desks=staff.filter(x=>x.roleId==='ccc.clinician'&&local(scope,x.countyId)&&(['mcm','countyadmin'].includes(scope.roleId)||x.id===scope.userId)).map(x=>({id:x.id,name:x.name,countyId:x.countyId,...(l.desks.find(d=>d.id===x.id)||{})}));
 const referrals=l.referrals.filter(r=>local(scope,r.countyId) && (['mcm','countyadmin'].includes(scope.roleId)||(scope.roleId==='ccc.clinician'&&r.createdBy===scope.userId)||(['caregiver','coordinator','chw'].includes(scope.roleId)&&r.status==='approved'&&scope.areaIds.includes(r.areaId))));
 const reports=l.reports.flatMap(r=>{
  const publications=(r.publications||[]).filter(p=>p.ownerId===scope.userId||p.recipientId===scope.userId);
  if(r.ownerId===scope.userId||r.recipientId===scope.userId)return [{...r,publications}];
  return publications.length?[{id:r.id,publications}]:[];
 });
 const people=staff.map(x=>({id:x.id,name:x.name,username:x.username,roleId:x.roleId,countyId:x.countyId}));
 const patients=scope.roleId==='ccc.clinician'&&l.desks.some(d=>d.id===scope.userId&&d.authorizedBy)?(db.patients||[]).filter(p=>local(scope,p.countyId)).slice(0,200).map(p=>({id:p.id,name:p.name,code:p.code,areaId:p.areaId})):[];
 return {ok:true,desks,referrals,reports,people,patients};
}
export function workspaceFlowCommand(ledger,scope,db,command,payload,{requestId,digest,now,id}){
 const l=fresh(ledger);if(!l)return deny(503,'workflow_invalid','Workflow records require recovery.');
 const actor=(db.users||[]).find(x=>active(x)&&x.id===scope.userId&&x.username===scope.username);if(!actor)return deny(403,'account_inactive','Active account required.');
 if(!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return deny(400,'request_id_required','A request identifier is required.');
 const old=l.receipts.find(r=>r.id===requestId);
 if(old)return old.actor===scope.userId&&old.command===command&&old.digest===digest?{ok:true,duplicate:true}:{...deny(409,'request_id_reused','Request identifier already used.')};
 if(l.receipts.length>=10000)return deny(503,'workflow_capacity','Workflow receipt storage is full.');
 let entity;
 switch(command){
 case 'desk.permit': {
  const target=(db.users||[]).find(x=>active(x)&&x.id===payload.id&&x.roleId==='ccc.clinician');
  if(scope.roleId!=='mcm'||!target||!local(scope,target.countyId))return deny(403,'desk_scope','Scoped MCM required.');
  if(l.desks.some(d=>d.id===target.id))return deny(409,'desk_exists','Permission already recorded.');
  entity={id:target.id,countyId:target.countyId,permittedBy:scope.userId,permittedAt:now};l.desks.push(entity);break;
 }
 case 'desk.authorize': {
  const target=(db.users||[]).find(x=>active(x)&&x.id===payload.id&&x.roleId==='ccc.clinician');entity=l.desks.find(d=>d.id===payload.id);
  if(scope.roleId!=='countyadmin'||!target||!local(scope,target.countyId))return deny(403,'desk_scope','Scoped county administrator required.');
  if(!entity?.permittedBy||entity.authorizedBy)return deny(409,'desk_order','MCM permission must precede authorisation.');entity.authorizedBy=scope.userId;entity.authorizedAt=now;break;
 }
 case 'referral.submit': {
  const desk=l.desks.find(d=>d.id===scope.userId&&d.countyId===scope.countyId&&d.authorizedBy);
  const patient=(db.patients||[]).filter(p=>p.id===payload.patientId);
  if(scope.roleId!=='ccc.clinician'||!desk)return deny(403,'desk_not_authorized','Desk authorisation required.');
  if(patient.length!==1||!local(scope,patient[0].countyId)||!patient[0].areaId)return deny(400,'patient_scope','Select a patient in your county.');
  const facility=clean(payload.facility,200),notes=clean(payload.notes,5000);if(!facility||!notes)return deny(400,'fields_required','Facility and referral details are required.');
  entity={id:id('ref'),patientId:patient[0].id,countyId:patient[0].countyId,areaId:patient[0].areaId,facility,notes,status:'submitted',createdBy:scope.userId,createdAt:now};l.referrals.unshift(entity);break;
 }
 case 'referral.approve': {
  entity=l.referrals.find(r=>r.id===payload.id);if(scope.roleId!=='mcm'||!entity||!local(scope,entity.countyId))return deny(403,'referral_scope','Scoped MCM required.');
  if(entity.status!=='submitted')return deny(409,'referral_status','Only a submitted referral can be approved.');entity.status='approved';entity.approvedBy=scope.userId;entity.approvedAt=now;break;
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
 l.receipts.push({id:requestId,actor:scope.userId,command,digest,at:now});return {ok:true,ledger:l,id:entity.id};
}
