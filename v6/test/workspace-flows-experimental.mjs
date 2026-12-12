/* Isolated synthetic unit tests. This is not hosted workflow acceptance. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readWorkspaceFlows,searchWorkspacePatients,workspaceFlowCommand,workspaceFlowReceipt,confirmWorkspaceFlow,cancelWorkspaceFlow} from '../../api/workspace-flows.mjs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const accounts=[
 {id:'mcm',username:'mcm',roleId:'mcm',countyId:'kisumu'},
 {id:'admin',username:'admin',roleId:'countyadmin',countyId:'kisumu'},
 {id:'ccc',username:'ccc',roleId:'ccc.clinician',countyId:'kisumu'},
 {id:'field',username:'field',roleId:'caregiver',countyId:'kisumu',areaIds:['a']},
 {id:'other',username:'other',roleId:'caregiver',countyId:'homabay',areaIds:['a']},
 {id:'recipient',username:'recipient',roleId:'assistant',countyId:'kisumu'},
].map(u=>({...u,status:'active',active:true}));
const db={users:accounts,patients:[{id:'patient',countyId:'kisumu',areaId:'a',name:'Synthetic patient'}],referralEntities:[{id:'facility-a',name:'Synthetic hospital',county:'Kisumu',active:true,status:'verified'}]};
const scope=id=>{const u=accounts.find(x=>x.id===id);return {...u,userId:u.id,areaIds:u.areaIds||[]};};
let ledger,sequence=0;
function send(actor,command,payload,requestId){
 const id=++sequence;const opts={requestId:requestId||`request-test-${id}`,digest:JSON.stringify(payload),now:'2030-01-01T00:00:00Z',id:prefix=>`${prefix}-${id}`};
 const result=workspaceFlowCommand(ledger,scope(actor),db,command,payload,opts);if(result.ok&&!result.duplicate)ledger=result.ledger;return result;
}
assert.equal(send('ccc','referral.submit',{patientId:'patient',facility:'Facility',notes:'Synthetic'}).code,'desk_not_authorized');
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'facility-a'}).code,'desk_order');
assert.equal(send('other','desk.permit',{id:'ccc',facilityId:'facility-a'}).status,403);
assert.equal(send('mcm','desk.permit',{id:'ccc',facilityId:'unlisted'}).code,'facility_invalid');
assert.equal(send('mcm','desk.permit',{id:'ccc',facilityId:'facility-a'}).ok,true);
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'unlisted'}).code,'facility_changed');
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'facility-a'}).ok,true);
assert.equal(send('ccc','referral.submit',{patientId:'patient',facilityId:'unlisted',notes:'Synthetic'}).code,'facility_scope');
assert.equal(readWorkspaceFlows(ledger,scope('ccc'),db).facilities.length,0,'only an MCM may enumerate facilities for permission');
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),db).facilities.length,1);
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),db).desks[0].currentlyAuthorized,true);
const awaiting={id:'seat',username:'synthetic-seat',name:'Synthetic unconfirmed seat',roleId:'ccc.clinician',countyId:'kisumu',unconfirmed:true,status:'unconfirmed',active:false};
const awaitingDb={...db,users:[...accounts,awaiting]};
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),awaitingDb).awaitingClinicians[0].id,'seat');
assert.equal(readWorkspaceFlows(ledger,scope('admin'),awaitingDb).awaitingClinicians[0].id,'seat');
assert.equal(readWorkspaceFlows(ledger,scope('ccc'),awaitingDb).awaitingClinicians.length,0,'clinicians do not enumerate inactive seats');
assert.equal(readWorkspaceFlows(ledger,scope('field'),awaitingDb).awaitingClinicians.length,0);
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),{...awaitingDb,users:[...awaitingDb.users,{...awaiting,id:'duplicate'}]}).awaitingClinicians.length,0,'ambiguous seat identifiers are withheld');
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),{...db,referralEntities:[{...db.referralEntities[0],active:false}]}).desks[0].currentlyAuthorized,false);
for(const facility of [{...db.referralEntities[0],active:false},{...db.referralEntities[0],status:'pending'},{...db.referralEntities[0],name:'Renamed synthetic hospital'},{...db.referralEntities[0],county:'Homa Bay'}]){
 const altered={...db,referralEntities:[facility]};
 assert.equal(searchWorkspacePatients(ledger,scope('ccc'),altered,'patient').status,403,'changed facility must suspend the grant');
}
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,referralEntities:[db.referralEntities[0],db.referralEntities[0]]},'patient').status,403,'duplicate facility IDs fail closed');
assert.equal(searchWorkspacePatients({...ledger,desks:ledger.desks.map(({facilityId,facilityName,...desk})=>desk)},scope('ccc'),db,'patient').status,403,'old grants without an explicit facility cannot acquire one implicitly');
// Search all 4,444 synthetic rows in bounded pages, never an arbitrary first
// 200; callers in another county, without a desk or with an ambiguous patient
// ID cannot use it to retrieve those rows.
const largeDb={...db,patients:Array.from({length:4444},(_,i)=>({id:`synthetic-${String(i).padStart(4,'0')}`,name:`Synthetic case ${String(i).padStart(4,'0')}`,code:`SYN-${i}`,countyId:i%2?'kisumu':'homabay',areaId:'a'}))};
largeDb.patients.push({...largeDb.patients[1]});
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'sy').code,'query_short');
assert.equal(searchWorkspacePatients(ledger,scope('admin'),largeDb,'synthetic').status,403);
assert.equal(searchWorkspacePatients(null,scope('ccc'),largeDb,'synthetic').status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic',-1).code,'offset_invalid');
let offset=0,found=[];
do {const result=searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic',offset);assert.equal(result.ok,true);assert.ok(result.patients.length<=50);found.push(...result.patients);offset=result.nextOffset;}while(offset!==null);
assert.equal(found.length,2221);assert.ok(found.some(p=>p.id==='synthetic-4443'));assert.ok(!found.some(p=>p.id==='synthetic-0001'));
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic-4442').patients.length,0,'other-county patient is not returned');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic-4443').patients.length,1);
assert.equal(searchWorkspacePatients({...ledger,desks:[...ledger.desks,ledger.desks[0]]},scope('ccc'),largeDb,'synthetic').code,'workflow_invalid');
const payload={patientId:'patient',facilityId:'facility-a',notes:'Synthetic referral'};
const first=send('ccc','referral.submit',payload,'synthetic-referral-1');assert.equal(first.ok,true);
assert.equal(ledger.referrals.find(r=>r.id===first.id).facility,'Synthetic hospital','the server owns the facility name');
assert.equal(ledger.referrals.find(r=>r.id===first.id).facilityId,'facility-a');
assert.equal('people' in readWorkspaceFlows(ledger,scope('field'),db),false,'the referral endpoint must not enumerate all staff');
assert.deepEqual(workspaceFlowReceipt(ledger,scope('ccc'),db,'synthetic-referral-1'),{ok:true,found:true,requestId:'synthetic-referral-1',command:'referral.submit'});
assert.deepEqual(workspaceFlowReceipt(ledger,scope('mcm'),db,'synthetic-referral-1'),{ok:true,found:false});
assert.equal(workspaceFlowReceipt(ledger,{...scope('ccc'),roleId:'mcm'},db,'synthetic-referral-1').status,403);
const fingerprint=createHash('sha256').update(JSON.stringify(['synthetic-referral-1','referral.submit',payload])).digest('hex');
assert.deepEqual(confirmWorkspaceFlow(ledger,scope('ccc'),db,'synthetic-referral-1','referral.submit',fingerprint),
 {ok:true,protocol:'referral-recovery-v2',requestId:'synthetic-referral-1',command:'referral.submit',found:true,matches:true});
assert.equal(confirmWorkspaceFlow(ledger,scope('ccc'),db,'synthetic-referral-1','referral.submit','0'.repeat(64)).found,false);
assert.equal(confirmWorkspaceFlow(ledger,scope('mcm'),db,'synthetic-referral-1','referral.submit',fingerprint).found,false);
const renamed={...scope('ccc'),username:'renamed.ccc'},renamedDb={...db,users:accounts.map(u=>u.id==='ccc'?{...u,username:'renamed.ccc'}:u)};
assert.equal(confirmWorkspaceFlow(ledger,renamed,renamedDb,'synthetic-referral-1','referral.submit',fingerprint).found,false,'reused IDs do not inherit a receipt');
const legacyReceipts=structuredClone(ledger),old=legacyReceipts.receipts.find(r=>r.id==='synthetic-referral-1');delete old.actorBinding;delete old.actorUsername;delete old.recoveryFingerprint;
assert.equal(confirmWorkspaceFlow(legacyReceipts,scope('ccc'),db,'synthetic-referral-1','referral.submit',fingerprint).found,false);
assert.equal(workspaceFlowReceipt(legacyReceipts,scope('ccc'),db,'synthetic-referral-1').found,false);
assert.equal(workspaceFlowCommand(legacyReceipts,scope('ccc'),db,'referral.submit',payload,{requestId:'synthetic-referral-1',digest:JSON.stringify(payload),now:'2030-01-01',id:()=> 'never'}).status,409);
const beforeCancel=JSON.stringify(ledger);
for(const id of ['synthetic-referral-1','synthetic-cancel-1'])
 assert.equal(cancelWorkspaceFlow(ledger,scope('ccc'),db,id).code,'workflow_cancellation_requires_review');
assert.equal(JSON.stringify(ledger),beforeCancel,'cancellation preserves the ledger even when the receipt is missing');
const tombstone=structuredClone(ledger);tombstone.receipts.push({id:'synthetic-cancel-1',actor:'ccc',command:'referral.cancelled',digest:'',at:'2030-01-01'});
assert.equal(workspaceFlowReceipt(tombstone,scope('ccc'),db,'synthetic-cancel-1').found,false,'legacy cancellation is not proof of non-application');
assert.equal(confirmWorkspaceFlow(tombstone,scope('ccc'),db,'synthetic-cancel-1','referral.submit',fingerprint).found,false);
assert.equal(send('ccc','referral.submit',payload,'synthetic-referral-1').duplicate,true);
assert.equal(send('ccc','referral.submit',{...payload,notes:'changed'},'synthetic-referral-1').status,409);
assert.equal(readWorkspaceFlows(ledger,scope('field'),db).referrals.length,0);
assert.equal(send('admin','referral.approve',{id:first.id}).status,403);
const approvalOpts={requestId:'request-scope-change',digest:'approval',now:'2030-01-01T00:00:00Z',id:prefix=>prefix+'-unused'};
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),{...db,patients:[{...db.patients[0],areaId:'other'}]},'referral.approve',{id:first.id},approvalOpts).code,'patient_scope_changed');
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),{...db,patients:[...db.patients,db.patients[0]]},'referral.approve',{id:first.id},approvalOpts).code,'patient_scope_changed');
assert.equal(send('mcm','referral.approve',{id:first.id}).ok,true);
assert.equal(send('field','referral.feedback',{id:first.id,text:'not permitted'}).status,403);
assert.equal(send('admin','referral.feedback',{id:first.id,text:'not permitted'}).status,403);
assert.equal(send('ccc','referral.feedback',{id:first.id,text:'   '}).status,400);
assert.equal(send('ccc','referral.feedback',{id:first.id,text:'x'.repeat(2001)}).status,400);
assert.equal(workspaceFlowCommand(ledger,scope('ccc'),{...db,patients:[{...db.patients[0],areaId:'other'}]},'referral.feedback',{id:first.id,text:'Synthetic'},approvalOpts).code,'patient_scope_changed');
const otherClinician={id:'ccc-other',username:'ccc.other',roleId:'ccc.clinician',countyId:'kisumu',areaIds:[],status:'active',active:true};
const extraDb={...db,users:[...accounts,otherClinician]};
assert.equal(workspaceFlowCommand(ledger,{...otherClinician,userId:otherClinician.id},extraDb,'referral.feedback',{id:first.id,text:'Synthetic'},approvalOpts).status,403,'another clinician cannot add feedback to the referral');
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),{...db,patients:[...db.patients,db.patients[0]]},'referral.feedback',{id:first.id,text:'Synthetic'},approvalOpts).code,'patient_scope_changed');
const fullFeedback={...ledger,referrals:ledger.referrals.map(r=>({...r,feedback:Array.from({length:200},(_,i)=>({id:'feedback-'+i,by:'mcm',at:'2030-01-01',text:'Synthetic'}))}))};
assert.equal(workspaceFlowCommand(fullFeedback,scope('mcm'),db,'referral.feedback',{id:first.id,text:'Synthetic'},approvalOpts).code,'feedback_capacity');
assert.equal(readWorkspaceFlows({...ledger,referrals:ledger.referrals.map(r=>({...r,feedback:'invalid'}))},scope('mcm'),db).code,'workflow_invalid');
assert.equal(send('ccc','referral.feedback',{id:first.id,text:'Synthetic clinician follow-up'},'synthetic-feedback-1').ok,true);
assert.equal(send('ccc','referral.feedback',{id:first.id,text:'Synthetic clinician follow-up'},'synthetic-feedback-1').duplicate,true);
assert.equal(send('mcm','referral.feedback',{id:first.id,text:'Synthetic MCM response'}).ok,true);
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),db).referrals[0].feedback.length,2);
const legacyDb={...db,cccReferrals:[
 {id:'legacy-linked',patientId:'patient',countyId:'kisumu',areaId:'a',facilityName:'Synthetic hospital',status:'enrolled_active',clinicalNotes:'Synthetic retained notes',nationalId:'synthetic-id',privateUnrelated:'withheld',feedbackThread:[{by:'Synthetic clinician',role:'Clinician',at:'2030-01-01',msg:'Synthetic retained feedback'}]},
 {id:'legacy-unlinked',countyId:'kisumu',areaId:'a',patientInitials:'Synthetic initials',clinicalNotes:'Synthetic unlinked clinical note',nationalId:'synthetic-unlinked-id',feedbackThread:[{by:'Synthetic clinician',msg:'Synthetic unlinked feedback'}]},
 {id:'legacy-moved',patientId:'patient',countyId:'kisumu',areaId:'other',clinicalNotes:'Must stay withheld'},
 {id:'legacy-duplicate',patientId:'patient',countyId:'kisumu',areaId:'a'}, {id:'legacy-duplicate',patientId:'patient',countyId:'kisumu',areaId:'a'},
 {id:'legacy-other-county',patientId:'patient',countyId:'homabay',areaId:'a'}]};
const legacyBefore=JSON.stringify(legacyDb.cccReferrals),legacy=readWorkspaceFlows(ledger,scope('mcm'),legacyDb);
assert.equal(legacy.legacyReferrals.length,1);assert.equal(legacy.legacyReferrals[0].id,'legacy-linked');
assert.equal(legacy.legacyNeedsReview,4,'unlinked, stale and ambiguous records require review; other-county records stay out of scope');
assert.equal(legacy.legacyReferrals[0].nationalId,'synthetic-id');assert.equal(legacy.legacyReferrals[0].feedbackThread[0].msg,'Synthetic retained feedback');
assert.equal('privateUnrelated' in legacy.legacyReferrals[0],false,'only the scoped legacy projection is returned');
assert.deepEqual(readWorkspaceFlows(ledger,scope('ccc'),legacyDb).legacyReferrals,[]);
assert.deepEqual(readWorkspaceFlows(ledger,scope('field'),legacyDb).legacyReferrals,[]);
const deniedLegacyDb={...legacyDb,users:accounts.map(u=>u.id==='mcm'?{...u,permOverrides:{deny:['patient.view.basic']}}:u)};
assert.deepEqual(readWorkspaceFlows(ledger,scope('mcm'),deniedLegacyDb).legacyReferrals,[],'a permission denial also withholds retained notes');
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),{...legacyDb,patients:[...db.patients,db.patients[0],db.patients[0]]}).legacyReferrals.length,0,'ambiguous patient identities stay withheld even with three duplicates');
assert.equal(JSON.stringify(legacyDb.cccReferrals),legacyBefore,'legacy records remain untouched');
assert.deepEqual(legacy.legacyCandidates.map(x=>x.id),['legacy-unlinked']);
assert.equal(legacy.legacyCandidates[0].clinicalNotes,'Synthetic unlinked clinical note');
assert.equal(legacy.legacyCandidates[0].nationalId,'synthetic-unlinked-id');
assert.equal(legacy.legacyCandidates[0].feedbackThread[0].msg,'Synthetic unlinked feedback');
assert.deepEqual(readWorkspaceFlows(ledger,scope('field'),legacyDb).legacyCandidates,[]);
assert.deepEqual(readWorkspaceFlows(ledger,scope('ccc'),legacyDb).legacyCandidates,[]);
assert.deepEqual(readWorkspaceFlows(ledger,scope('mcm'),deniedLegacyDb).legacyCandidates,[]);
assert.equal(searchWorkspacePatients(ledger,scope('mcm'),legacyDb,'patient').patients[0].id,'patient');
const linkPayload={id:'legacy-unlinked',patientId:'patient',countyId:'kisumu',areaId:'a',patientInitials:'Synthetic initials',facilityName:'',referralDate:'',sourceDigest:legacy.legacyCandidates[0].sourceDigest,confirm:true};
const linkOpts={requestId:'synthetic-legacy-link-1',digest:JSON.stringify(linkPayload),now:'2030-01-01',id:()=>''};
assert.equal(workspaceFlowCommand(ledger,scope('field'),legacyDb,'referral.legacy_link',linkPayload,linkOpts).status,403);
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),legacyDb,'referral.legacy_link',{...linkPayload,confirm:false},linkOpts).status,403);
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),legacyDb,'referral.legacy_link',{...linkPayload,patientInitials:'changed'},linkOpts).code,'legacy_changed');
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),{...legacyDb,cccReferrals:legacyDb.cccReferrals.map(r=>r.id==='legacy-unlinked'?{...r,clinicalNotes:'Changed since review'}:r)},'referral.legacy_link',linkPayload,linkOpts).code,'legacy_changed','any changed source must be re-reviewed before linking');
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),legacyDb,'referral.legacy_link',{...linkPayload,patientId:'unknown'},linkOpts).code,'patient_scope_changed');
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),{...legacyDb,patients:[...db.patients,db.patients[0]]},'referral.legacy_link',linkPayload,linkOpts).code,'patient_scope_changed');
let linkResult=workspaceFlowCommand(ledger,scope('mcm'),legacyDb,'referral.legacy_link',linkPayload,linkOpts);assert.equal(linkResult.ok,true);
let linked=linkResult.ledger;assert.equal(workspaceFlowCommand(linked,scope('mcm'),legacyDb,'referral.legacy_link',linkPayload,linkOpts).duplicate,true);
assert.equal(readWorkspaceFlows(linked,scope('mcm'),legacyDb).legacyReferrals.find(x=>x.id==='legacy-unlinked').patientId,'patient');
assert.equal(readWorkspaceFlows(linked,scope('field'),legacyDb).legacyReferrals.length,0,'reviewed links do not grant field visibility');
const changedSource={...legacyDb,cccReferrals:legacyDb.cccReferrals.map(r=>r.id==='legacy-unlinked'?{...r,patientInitials:'Changed'}:r)};
assert.equal(readWorkspaceFlows(linked,scope('mcm'),changedSource).legacyReferrals.some(x=>x.id==='legacy-unlinked'),false);
assert.equal(readWorkspaceFlows(linked,scope('mcm'),changedSource).legacyStaleLinks[0].id,'legacy-unlinked');
const unlinkOpts={requestId:'synthetic-legacy-unlink-1',digest:'unlink',now:'2030-01-02',id:()=>''};
assert.equal(workspaceFlowCommand(linked,scope('field'),legacyDb,'referral.legacy_unlink',{id:'legacy-unlinked',confirm:true},unlinkOpts).status,403);
linkResult=workspaceFlowCommand(linked,scope('mcm'),legacyDb,'referral.legacy_unlink',{id:'legacy-unlinked',confirm:true},unlinkOpts);assert.equal(linkResult.ok,true);linked=linkResult.ledger;
assert.equal(readWorkspaceFlows(linked,scope('mcm'),legacyDb).legacyReferrals.some(x=>x.id==='legacy-unlinked'),false);
assert.equal(readWorkspaceFlows(linked,scope('mcm'),legacyDb).legacyCandidates[0].id,'legacy-unlinked');
linkResult=workspaceFlowCommand(linked,scope('mcm'),legacyDb,'referral.legacy_link',linkPayload,{...linkOpts,requestId:'synthetic-legacy-link-2'});assert.equal(linkResult.ok,true);
assert.equal(linkResult.ledger.legacyLinks[0].history.length,1,'prior reviewed link and revocation remain recorded');
assert.equal(JSON.stringify(legacyDb.cccReferrals),legacyBefore,'link decisions never edit retained referrals');
const fieldReferral=readWorkspaceFlows(ledger,scope('field'),db).referrals[0];
assert.equal(fieldReferral.status,'approved');assert.equal('notes' in fieldReferral,false,'approval does not expose clinical notes to field staff');
assert.equal('feedback' in fieldReferral,false,'field summaries do not expose clinical feedback');
assert.equal(readWorkspaceFlows(ledger,scope('admin'),db).referrals.length,0,'desk administration does not itself grant clinical access');
assert.equal(readWorkspaceFlows(ledger,scope('other'),db).referrals.length,0);
assert.equal(readWorkspaceFlows(ledger,{...scope('field'),areaIds:['other']},db).referrals.length,1,'scope comes from the current account, not caller claims');
const moved={...db,patients:[{...db.patients[0],areaId:'other'}]};
assert.equal(readWorkspaceFlows(ledger,scope('field'),moved).referrals.length,0,'stale patient area cannot grant access');
assert.equal(readWorkspaceFlows(ledger,scope('field'),{...db,patients:[...db.patients,db.patients[0]]}).referrals.length,0,'ambiguous patient link withheld');
assert.equal(readWorkspaceFlows(ledger,{...scope('field'),roleId:'mcm'},db).status,403,'stale role cannot grant access');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,users:accounts.map(u=>u.id==='mcm'?{...u,active:false}:u)},'patient').status,403,'inactive grantor cannot continue granting access');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,users:accounts.map(u=>u.id==='admin'?{...u,roleId:'assistant'}:u)},'patient').status,403,'changed grantor role revokes desk use');
const withDeny=(id,deny)=>({...db,users:accounts.map(u=>u.id===id?{...u,permOverrides:{deny}}:u)});
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),withDeny('ccc',['ccc.desk']),'patient').status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),withDeny('ccc',['patient.view.basic']),'patient').status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),withDeny('mcm',['clinical.mcm']),'patient').status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,users:accounts.map(u=>u.id==='mcm'?{...u,unconfirmed:true}:u)},'patient').status,403,'an unconfirmed grantor cannot continue granting access');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,users:[...accounts,{...accounts[0],id:'duplicate-mcm'}]},'patient').status,403,'ambiguous grantor username fails closed');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),{...db,users:[...accounts,{...accounts[2],username:'duplicate-ccc'}]},'patient').status,403,'ambiguous actor ID fails closed');
assert.equal(searchWorkspacePatients({...ledger,desks:ledger.desks.map(d=>({...d,permittedBy:undefined}))},scope('ccc'),db,'patient').status,403);
assert.equal(readWorkspaceFlows(ledger,scope('field'),withDeny('field',['patient.view.basic'])).referrals.length,0);
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),withDeny('mcm',['clinical.*'])).referrals.length,0);
assert.equal(readWorkspaceFlows(ledger,scope('mcm'),withDeny('mcm',['patient.view.basic'])).referrals.length,0);
assert.equal(workspaceFlowCommand(ledger,scope('mcm'),withDeny('mcm',['clinical.mcm']),'desk.revoke',{id:'ccc'},approvalOpts).code,'permission_denied');
assert.equal(send('other','desk.revoke',{id:'ccc'}).status,403);
assert.equal(send('admin','desk.revoke',{id:'ccc'}).ok,true);
assert.equal(send('ccc','referral.feedback',{id:first.id,text:'After revocation'}).status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),db,'patient').status,403);
assert.equal(send('ccc','referral.submit',payload).code,'desk_not_authorized');
assert.equal(readWorkspaceFlows(ledger,scope('ccc'),db).referrals.length,0);
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'facility-a'}).ok,true);
assert.equal(send('mcm','desk.revoke',{id:'ccc'}).ok,true);
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'facility-a'}).code,'desk_order');
assert.equal(send('mcm','desk.permit',{id:'ccc',facilityId:'facility-a'}).ok,true);
assert.equal(send('admin','desk.authorize',{id:'ccc',facilityId:'facility-a'}).ok,true);
assert.equal(ledger.desks[0].history.length,2,'revocation retains prior grant provenance');
const draft=send('admin','report.save',{title:'Synthetic report',body:'Version one',recipientId:'recipient'});assert.equal(draft.ok,true);
assert.equal(readWorkspaceFlows(ledger,scope('other'),db).reports.length,0);
assert.equal(send('admin','report.publish',{id:draft.id,version:1}).ok,true);
assert.equal(send('admin','report.save',{id:draft.id,version:1,title:'Updated',body:'Version two',recipientId:'recipient'}).ok,true);
assert.equal(send('admin','report.publish',{id:draft.id,version:1}).status,409);
const visible=readWorkspaceFlows(ledger,scope('recipient'),db).reports[0];
assert.equal(visible.body,'Version two');assert.equal(visible.publications[0].body,'Version one');
// Only the established Kisumu lead MCM exception may permit a Homa Bay desk.
const lead={id:'synthetic-lead',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active',active:true};
const homaDesk={id:'synthetic-homa-desk',username:'synthetic.homa.desk',roleId:'ccc.clinician',countyId:'homabay',status:'active',active:true};
const homaAdmin={id:'synthetic-homa-admin',username:'synthetic.homa.admin',roleId:'countyadmin',countyId:'homabay',status:'active',active:true};
const acrossDb={users:[lead,homaDesk,homaAdmin],patients:[{id:'synthetic-homa-patient',name:'Synthetic patient',countyId:'homabay',areaId:'homa-area'}],referralEntities:[{id:'facility-h',name:'Synthetic Homa facility',county:'Homa Bay',status:'verified',active:true}]};
const acrossScope=u=>({...u,userId:u.id,areaIds:[]});
let across=workspaceFlowCommand(null,acrossScope(lead),acrossDb,'desk.permit',{id:homaDesk.id,facilityId:'facility-h'},{requestId:'synthetic-cross-01',digest:'a',now:'2030-01-01',id:()=>''});assert.equal(across.ok,true);
across=workspaceFlowCommand(across.ledger,acrossScope(homaAdmin),acrossDb,'desk.authorize',{id:homaDesk.id,facilityId:'facility-h'},{requestId:'synthetic-cross-02',digest:'b',now:'2030-01-01',id:()=>''});assert.equal(across.ok,true);
assert.equal(searchWorkspacePatients(across.ledger,acrossScope(homaDesk),acrossDb,'synthetic').patients.length,1);
const notLead={...lead,username:'synthetic.other.mcm'};
assert.equal(workspaceFlowCommand(null,acrossScope(notLead),{...acrossDb,users:[notLead,homaDesk,homaAdmin]},'desk.permit',{id:homaDesk.id,facilityId:'facility-h'},{requestId:'synthetic-cross-03',digest:'c',now:'2030-01-01',id:()=>''}).status,403);
const fixture=await clinicalFixture();
for(const token of ['',fixture.tokens.chief]){
 for(const path of ['workspace-flows','workspace-flows/patients?q=synthetic','workspace-flows/receipt?requestId=synthetic-referral-1']){
  const r=await fixture.call(path,{token});assert.equal(r.status,404,'experimental endpoint is unavailable in live namespace');
 }
}
console.log('Workspace workflow unit checks passed; the non-production handler remains disabled.');
