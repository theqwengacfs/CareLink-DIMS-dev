/* Server-owned office-equipment loan ledger. This is separate from the
   legacy inventory and library. No legacy quantity is treated as available
   until an appointed custodian explicitly records a physical opening count. */
const STAFF = new Set(['chief','director','program.admin','program.assistant','countyadmin','assistant','caregiver','coordinator','chw','mcm','nurse','liaison','homestay','finance','procurement','hr','welfare','vehicle','depthead','me','mediahead','pr','it','auditor']);
const GLOBAL_VIEW = new Set(['chief','director','program.admin','program.assistant','mediahead']);
const COUNTIES = new Set(['kisumu','homabay']);
const text = (v,n) => typeof v === 'string' && v.trim().length <= n ? v.trim() : '';
const RECEIPT_BINDING='user-id-and-username-v1';
const username=u=>typeof u?.username==='string'?u.username.trim().toLowerCase():'';
const bad = (code,msg,status=400) => ({ok:false,code,msg,status});
const initial = () => ({version:1,approvers:[],assets:[],loans:[],receipts:[]});
// Reject damaged ledgers instead of treating malformed quantities, duplicate
// identifiers or orphaned loans as available equipment. This validates the
// stored structure, not physical custody or cryptographic authenticity.
function valid(l){
 if(!l || l.version!==1 || !['approvers','assets','loans','receipts'].every(k=>Array.isArray(l[k])))return false;
 const nonempty=(v,n=160)=>typeof v==='string' && v.length>0 && v.length<=n && v.trim()===v;
 const eventList=events=>Array.isArray(events) && events.length>0 && events.every(e=>e && typeof e==='object' && !Array.isArray(e) && nonempty(e.action,32) && nonempty(e.by) && nonempty(e.at,64));
 const approvers=new Set(),assets=new Map(),legacy=new Set(),loans=new Set(),receipts=new Set(),reservedCounts=new Map();
 for(const a of l.approvers){
  if(!a || !nonempty(a.userId) || !COUNTIES.has(a.countyId) || typeof a.active!=='boolean' || !eventList(a.events))return false;
  const key=JSON.stringify([a.userId,a.countyId]);if(approvers.has(key))return false;approvers.add(key);
  if(a.events.some((e,i)=>e.action!==(i%2===0?'appointed':'revoked')) || (a.events.at(-1).action==='appointed')!==a.active)return false;
 }
 for(const a of l.assets){
  if(!a || !nonempty(a.id) || assets.has(a.id) || !COUNTIES.has(a.countyId) || !nonempty(a.name) ||
     !Number.isSafeInteger(a.count) || a.count<0 || a.count>100000 || !Number.isSafeInteger(a.version) || a.version<1 ||
     !Array.isArray(a.counts) || a.counts.length!==a.version || !nonempty(a.createdBy) || !nonempty(a.createdAt,64))return false;
  if(a.legacyItemId!==null && a.legacyItemId!==undefined){
   if(!nonempty(a.legacyItemId) || legacy.has(a.legacyItemId))return false;legacy.add(a.legacyItemId);
  }
  if(a.counts.some(c=>!c || !Number.isSafeInteger(c.count) || c.count<0 || c.count>100000 || !nonempty(c.by) || !nonempty(c.at,64)) || a.counts.at(-1).count!==a.count)return false;
  assets.set(a.id,a);
 }
 for(const r of l.loans){
  const asset=r && assets.get(r.assetId);
  if(!r || !nonempty(r.id) || loans.has(r.id) || !asset || r.countyId!==asset.countyId || !nonempty(r.requestedBy) ||
     !Number.isSafeInteger(r.quantity) || r.quantity<1 || r.quantity>100000 || !nonempty(r.purpose,280) || !isoDay(r.dueDate) ||
     !['requested','approved','issued','returned','declined','cancelled'].includes(r.status) ||
     !Number.isSafeInteger(r.version) || r.version<1 || !eventList(r.events) || r.events.length!==r.version ||
     r.events[0].action!=='requested' || r.events.at(-1).action!==r.status)return false;
  const next={requested:['approved','declined','cancelled'],approved:['issued','cancelled'],issued:['returned'],returned:[],declined:[],cancelled:[]};
  for(let i=1;i<r.events.length;i++){
   const event=r.events[i],previous=r.events[i-1];
   if(!next[previous.action]?.includes(event.action) ||
      (['approved','issued','returned'].includes(event.action) && event.by===r.requestedBy) ||
      (event.action==='cancelled' && event.by!==r.requestedBy))return false;
  }
  if(r.events[0].by!==r.requestedBy)return false;
  loans.add(r.id);
  if(r.status==='approved'||r.status==='issued')reservedCounts.set(r.assetId,(reservedCounts.get(r.assetId)||0)+r.quantity);
 }
 for(const [id,count] of reservedCounts)if(!Number.isSafeInteger(count) || count>assets.get(id).count)return false;
 for(const r of l.receipts){
  if(!r || !/^[A-Za-z0-9_-]{12,100}$/.test(r.id||'') || receipts.has(r.id) || !nonempty(r.actor) ||
     !['appoint','revoke','register','recount','request','approve','decline','issue','return','cancel'].includes(r.command) ||
     typeof r.digest!=='string' || !/^[0-9a-f]{64}$/.test(r.digest) || !nonempty(r.at,64))return false;
  if((r.actorBinding!==undefined || r.actorUsername!==undefined) &&
     (r.actorBinding!==RECEIPT_BINDING || !nonempty(r.actorUsername) || r.actorUsername!==r.actorUsername.toLowerCase()))return false;
  receipts.add(r.id);
 }
 return true;
}
export const isEquipmentStaff = u => !!u && STAFF.has(u.roleId) && !!u.userId && COUNTIES.has(u.countyId);
const staff = isEquipmentStaff;
const appointed = (l,u,county) => staff(u) && u.countyId===county && l.approvers.some(a=>a.userId===u.userId && a.countyId===county && a.active===true);
const viewCounty = (u,county) => GLOBAL_VIEW.has(u.roleId) || (u.roleId==='countyadmin' && u.countyId===county);
const reserved = (l,id) => l.loans.filter(r=>r.assetId===id && ['approved','issued'].includes(r.status)).reduce((n,r)=>n+r.quantity,0);
const isoDay = v => typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
function safeLedger(value){return value===undefined ? initial() : valid(value) ? value : null;}
export function readEquipmentLoans(value,user){
 const l=safeLedger(value); if(!l)return bad('ledger_invalid','Loan ledger requires administrator recovery.',503);
 if(!staff(user))return bad('staff_required','This account is not authorized for equipment loans.',403);
 const visibleAssets=l.assets.filter(a=>a.countyId===user.countyId||viewCounty(user,a.countyId));
 const visibleLoans=l.loans.filter(r=>r.requestedBy===user.userId||viewCounty(user,r.countyId)||appointed(l,user,r.countyId));
 return {ok:true,assets:visibleAssets.map(a=>({...a,available:Math.max(0,a.count-reserved(l,a.id))})),loans:visibleLoans,
   approvers:l.approvers.filter(a=>a.userId===user.userId||viewCounty(user,a.countyId)||appointed(l,user,a.countyId)),
   approverCounties:l.approvers.filter(a=>a.active && a.userId===user.userId && a.countyId===user.countyId).map(a=>a.countyId)};
}
/* Run against a cloned ledger. Only the HTTP handler commits it and the
   receipt with a CAS, so a failed/competing commit cannot partially apply. */
export function equipmentLoanCommand(value,user,command,payload,ctx){
 const existing=safeLedger(value); if(!existing)return bad('ledger_invalid','Loan ledger requires administrator recovery.',503);
 if(!staff(user))return bad('staff_required','This account is not authorized for equipment loans.',403);
 if(!username(user))return bad('account_identity_required','The account identity must be confirmed before an action.',403);
 if(!ctx || !/^[A-Za-z0-9_-]{12,100}$/.test(ctx.requestId||''))return bad('request_id_required','A unique request identifier is required.');
 const commands=['appoint','revoke','register','recount','request','approve','decline','issue','return','cancel'];
 if(!commands.includes(command))return bad('unknown_command','Unknown equipment-loan action.');
 const county=text(payload.countyId,20), assetId=text(payload.assetId,120), loanId=text(payload.loanId,120);
 const adminCommand=['appoint','revoke'].includes(command);
 if(adminCommand && (user.roleId!=='chief' || !COUNTIES.has(county)))return bad('chief_required','Chief authorization and a valid county are required.',403);
 const foundAsset=existing.assets.find(a=>a.id===assetId);
 const foundLoan=existing.loans.find(r=>r.id===loanId);
 if(['register'].includes(command) && !appointed(existing,user,county))return bad('custodian_required','An appointed county custodian is required.',403);
 if(command==='recount' && (!foundAsset || !appointed(existing,user,foundAsset.countyId)))return bad('custodian_required','An appointed custodian for this item is required.',403);
 if(command==='request' && (!foundAsset || foundAsset.countyId!==user.countyId))return bad('asset_scope_denied','The item is unavailable in this account’s county.',403);
 if(['approve','decline','issue','return'].includes(command) && (!foundLoan || !appointed(existing,user,foundLoan.countyId)))return bad('custodian_required','An appointed custodian for this request is required.',403);
 if(command==='cancel' && (!foundLoan || foundLoan.requestedBy!==user.userId))return bad('request_owner_required','Only the requester can cancel this request.',403);
 const prior=existing.receipts.find(r=>r.id===ctx.requestId);
 if(prior){
  if(prior.actor!==user.userId || prior.actorBinding!==RECEIPT_BINDING || prior.actorUsername!==username(user) ||
     prior.command!==command || prior.digest!==ctx.digest)return bad('request_id_conflict','This request identifier has already been used or requires authorized review.',409);
  return {ok:true,duplicate:true};
 }
 // A restored or otherwise missing receipt does not prove an earlier request
 // was never applied. A confirmation-only retry must not create a new loan.
 if(ctx.confirmOnly===true)return bad('receipt_unavailable','The earlier action could not be confirmed. Keep the original work and arrange authorized review.',409);
 const l=structuredClone(existing), now=ctx.now;
 let result;
 if(adminCommand){
  const target=text(payload.userId,120);
  if(!target)return bad('invalid_approver','Choose a staff account.');
  const row=l.approvers.find(a=>a.userId===target && a.countyId===county);
  if(command==='appoint'){
   if(!ctx.activeStaff(target,county))return bad('invalid_approver','Choose an active staff account in the county.');
   if(payload.confirmCustodian!==true)return bad('confirmation_required','Confirm this is the authorized inventory custodian.');
   if(row && row.active)return bad('already_appointed','This account is already appointed.',409);
   if(row){row.active=true;row.events.push({action:'appointed',at:now,by:user.userId});}
   else l.approvers.push({userId:target,countyId:county,active:true,events:[{action:'appointed',at:now,by:user.userId}]});
  }else{
   if(!row || !row.active)return bad('not_appointed','This account is not appointed.',409);
   row.active=false;row.events.push({action:'revoked',at:now,by:user.userId});
  }
  result={countyId:county};
 }else if(command==='register'){
  const name=text(payload.name,120), legacyId=text(payload.legacyItemId,120), count=payload.count;
  if(!name || !Number.isSafeInteger(count) || count<0 || count>100000 || payload.confirmPhysicalCount!==true)return bad('physical_count_required','Enter a name and a confirmed physical opening count.');
  if(legacyId && l.assets.some(a=>a.legacyItemId===legacyId))return bad('already_registered','This inventory item is already in the loan ledger.',409);
  if(legacyId && !ctx.existingInventoryItem(legacyId))return bad('inventory_item_missing','The referenced inventory item does not exist.');
  result={id:ctx.id('asset'),countyId:county,name,legacyItemId:legacyId||null,count,version:1,createdAt:now,createdBy:user.userId,counts:[{count,at:now,by:user.userId}]};l.assets.push(result);
 }else if(command==='recount'){
  const asset=l.assets.find(a=>a.id===assetId), count=payload.count;
  if(payload.version!==asset.version)return bad('version_conflict','The item changed; refresh before recounting.',409);
  if(!Number.isSafeInteger(count)||count<reserved(l,assetId)||count>100000||payload.confirmPhysicalCount!==true)return bad('invalid_count','A confirmed count cannot be below outstanding reserved or issued units.');
  asset.count=count;asset.version++;asset.counts.push({count,at:now,by:user.userId});result=asset;
 }else if(command==='request'){
  const asset=l.assets.find(a=>a.id===assetId), qty=payload.quantity, purpose=text(payload.purpose,280), due=payload.dueDate;
  if(!Number.isSafeInteger(qty)||qty<1||qty>100000||!purpose||!isoDay(due)||due<ctx.today)return bad('invalid_request','Enter a positive quantity, purpose and valid return date.');
  if(qty>asset.count-reserved(l,asset.id))return bad('unavailable','The requested quantity is not currently available.',409);
  result={id:ctx.id('loan'),assetId:asset.id,countyId:asset.countyId,requestedBy:user.userId,quantity:qty,purpose,dueDate:due,status:'requested',version:1,events:[{action:'requested',at:now,by:user.userId}]};l.loans.push(result);
 }else{
  const loan=l.loans.find(r=>r.id===loanId),asset=l.assets.find(a=>a.id===loan.assetId);
  if(payload.version!==loan.version)return bad('version_conflict','The request changed; refresh before acting.',409);
  if(['approve','issue','return'].includes(command) && loan.requestedBy===user.userId)return bad('separation_required','Another appointed custodian must handle your own loan.',403);
  const transitions={approve:['requested','approved'],decline:['requested','declined'],issue:['approved','issued'],return:['issued','returned'],cancel:[['requested','approved'],'cancelled']};
  const [from,to]=transitions[command];if(!(Array.isArray(from)?from.includes(loan.status):loan.status===from))return bad('invalid_transition','This request is not in the required state.',409);
  if(command==='approve' && (!asset || loan.quantity>asset.count-reserved(l,asset.id)))return bad('unavailable','The requested quantity is no longer available.',409);
  loan.status=to;loan.version++;loan.events.push({action:to,at:now,by:user.userId});result=loan;
 }
 l.receipts.push({id:ctx.requestId,actor:user.userId,actorBinding:RECEIPT_BINDING,actorUsername:username(user),command,digest:ctx.digest,at:now});
 // The caller commits only a completely valid result; e.g. an ID collision
 // must not turn a valid ledger into an ambiguous one.
 if(!valid(l))return bad('ledger_invalid','Loan ledger requires administrator recovery.',503);
 return {ok:true,ledger:l,record:result};
}
