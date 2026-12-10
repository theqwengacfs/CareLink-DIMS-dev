/* Actual hosted-namespace handler with synthetic accounts and mock KV only.
   It never connects to Vercel or touches the commissioned installation. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture({referralDesk:true});
const token=name=>f.tokens[name];
const mcm='mcm.kisumu',admin='kisumu.admin',clinician='synthetic-ccc.localtest',field='caregiver.nairobird';
const desk='fx-referral-clinician',facilityId='synthetic-facility';
f.change(s=>{s.db.referralEntities=[{id:facilityId,name:'Synthetic facility',county:'Kisumu',active:true,status:'verified'}];
 s.db.cccReferrals=[{id:'synthetic-legacy-linked',patientId:'long',countyId:'kisumu',areaId:'nairobird',facilityName:'Synthetic facility',clinicalNotes:'Synthetic retained clinical note'},
 {id:'synthetic-legacy-unlinked',countyId:'kisumu',areaId:'nairobird',clinicalNotes:'Synthetic withheld note'}];});
const before=f.state(),accounts=JSON.stringify([before.creds,before.db.users]),retained=JSON.stringify(before.db.cccReferrals);
const call=(path,name,method='GET',body={})=>f.call(path,{method,token:token(name),body});
const op=(name,command,payload,requestId)=>call('workspace-flows',name,'POST',{command,payload,requestId});
const syntheticFetch=globalThis.fetch;let reads=0;globalThis.fetch=(...args)=>{reads++;return syntheticFetch(...args);};
assert.equal((await call('workspace-flows',mcm)).status,404,'non-production hosted routes are unavailable');
assert.equal(reads,0,'a non-production route must not load the shared root');
process.env.VERCEL_ENV='preview';
assert.equal((await call('workspace-flows',mcm)).status,404,'preview must not access the shared hosted ledger');
assert.equal(reads,0,'a preview must not read the shared KV root through this route');
globalThis.fetch=syntheticFetch;process.env.VERCEL_ENV='production';
process.env.CARELINK_HOSTED_REFERRALS='disabled-v1';assert.equal((await call('workspace-flows',mcm)).status,404,'emergency disable must stop the production route');
delete process.env.CARELINK_HOSTED_REFERRALS;
f.change(s=>{s.setup=false;});assert.equal((await call('workspace-flows',mcm)).status,404,'an uncommissioned installation cannot enable this path');
f.change(s=>{s.setup=true;s.globallyActivated=false;s.db.settings.globallyActivated=false;s.db.meta.globallyActivated=false;s.db.meta.demoDisabled=false;});
assert.equal((await call('workspace-flows',mcm)).status,404,'an installation without global activation cannot enable this path');
f.change(s=>{s.globallyActivated=true;});
assert.equal((await f.call('workspace-flows')).status,401,'an online session is required');
assert.equal((await op(mcm,'report.save',{title:'Synthetic',body:'Synthetic'},'synthetic-report-001')).status,404,'report commands stay disabled');
let r=await call('workspace-flows',mcm);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.facilities[0].id,facilityId);assert.deepEqual(r.body.reports,[]);
assert.equal(r.body.legacyReferrals.length,1);assert.equal(r.body.legacyReferrals[0].id,'synthetic-legacy-linked');assert.equal(r.body.legacyNeedsReview,1);
assert.deepEqual((await call('workspace-flows',field)).body.legacyReferrals,[]);
assert.equal((await call('workspace-flows/patients?q=SYNTHETIC-long',mcm)).body.patients[0].id,'long');
assert.equal(r.body.legacyCandidates[0].clinicalNotes,'Synthetic withheld note');
assert.deepEqual((await call('workspace-flows',field)).body.legacyCandidates,[]);
const reviewLink={id:'synthetic-legacy-unlinked',patientId:'long',countyId:'kisumu',areaId:'nairobird',patientInitials:'',facilityName:'',referralDate:'',sourceDigest:r.body.legacyCandidates[0].sourceDigest,confirm:true};
assert.equal((await op(field,'referral.legacy_link',reviewLink,'synthetic-link-bad')).status,403);
f.loseNextCommitResponse();r=await op(mcm,'referral.legacy_link',reviewLink,'synthetic-link-001');assert.equal(r.status,503);
assert.equal((await call('workspace-flows/receipt?requestId=synthetic-link-001',mcm)).body.command,'referral.legacy_link');
r=await op(mcm,'referral.legacy_link',reviewLink,'synthetic-link-001');assert.equal(r.body.duplicate,true);
assert.equal((await call('workspace-flows',mcm)).body.legacyReferrals.length,2);
assert.deepEqual((await call('workspace-flows',field)).body.legacyReferrals,[]);
assert.equal((await op(admin,'desk.authorize',{id:desk,facilityId},'synthetic-auth-001')).body.code,'desk_order');
r=await op(mcm,'desk.permit',{id:desk,facilityId},'synthetic-permit-001');assert.equal(r.status,200,JSON.stringify(r.body));
r=await op(admin,'desk.authorize',{id:desk,facilityId},'synthetic-auth-002');assert.equal(r.status,200,JSON.stringify(r.body));
r=await call('workspace-flows/patients?q=SYNTHETIC-long',clinician);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.patients[0].id,'long');
assert.equal((await op(clinician,'referral.submit',{patientId:'long',facilityId:'other',notes:'Synthetic'},'synthetic-ref-bad')).body.code,'facility_scope');
const payload={patientId:'long',facilityId,notes:'Synthetic private referral details'},requestId='synthetic-referral-001';
const priorRoot=f.kv.get('carelink_cloud_v66');
f.loseNextCommitResponse();r=await op(clinician,'referral.submit',payload,requestId);assert.equal(r.status,503);
r=await call('workspace-flows/receipt?requestId=synthetic-referral-001',clinician);assert.equal(r.body.found,true);assert.equal(r.body.command,'referral.submit');
assert.equal((await call('workspace-flows/receipt?requestId=synthetic-referral-001',admin)).body.found,false,'receipt is private to its actor');
const proof={requestId,command:'referral.submit',fingerprint:crypto.createHash('sha256').update(JSON.stringify([requestId,'referral.submit',payload])).digest('hex')};
r=await call('workspace-flows/confirm',clinician,'POST',proof);assert.equal(r.body.found,true);assert.equal(r.body.matches,true);
assert.equal((await call('workspace-flows/confirm',clinician,'POST',{...proof,fingerprint:'0'.repeat(64)})).body.found,false);
assert.equal((await call('workspace-flows/confirm',admin,'POST',proof)).body.found,false);
// Simulate complete restore of the earlier primary root: missing evidence and
// cancellation do not establish that the first action was never executed.
const committedRoot=f.kv.get('carelink_cloud_v66');const {__resetCloudCachesForTests}=await import('../../api/index.js');
f.kv.set('carelink_cloud_v66',priorRoot);__resetCloudCachesForTests();
assert.equal((await call('workspace-flows/confirm',clinician,'POST',proof)).body.found,false);
const restoredRoot=f.kv.get('carelink_cloud_v66');r=await call('workspace-flows/cancel',clinician,'POST',{requestId});
assert.equal(r.status,409);assert.equal(r.body.code,'workflow_cancellation_requires_review');assert.equal(f.kv.get('carelink_cloud_v66'),restoredRoot);
f.kv.set('carelink_cloud_v66',committedRoot);__resetCloudCachesForTests();
const ledger=f.state().workspaceFlowLedger;assert.equal(ledger.referrals.length,1);const referralId=ledger.referrals[0].id;
assert.equal((await call('workspace-flows',field)).body.referrals.length,0,'field cannot see an unapproved referral');
r=await op(mcm,'referral.approve',{id:referralId},'synthetic-approve-001');assert.equal(r.status,200,JSON.stringify(r.body));
r=await op(clinician,'referral.feedback',{id:referralId,text:'Synthetic follow-up'},'synthetic-feedback-001');assert.equal(r.status,200,JSON.stringify(r.body));
r=await op(mcm,'referral.feedback',{id:referralId,text:'Synthetic response'},'synthetic-feedback-002');assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal((await call('workspace-flows',clinician)).body.referrals[0].feedback.length,2);
assert.equal((await op(field,'referral.feedback',{id:referralId,text:'Not allowed'},'synthetic-feedback-bad')).status,403);
r=await call('workspace-flows',field);assert.equal(r.body.referrals.length,1);assert.equal('notes' in r.body.referrals[0],false,'field access does not disclose clinician notes');assert.equal('feedback' in r.body.referrals[0],false,'field access does not disclose clinical feedback');
// A concurrent change cannot be overwritten by a stale referral decision.
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrentMarker='preserved';}));
r=await op(admin,'desk.revoke',{id:desk},'synthetic-revoke-001');assert.equal(r.status,409,JSON.stringify(r.body));
assert.equal(f.state().db.meta.syntheticConcurrentMarker,'preserved');assert.ok(f.state().workspaceFlowLedger.desks[0].authorizedBy);
r=await op(admin,'desk.revoke',{id:desk},'synthetic-revoke-001');assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal((await call('workspace-flows/patients?q=SYNTHETIC-long',clinician)).status,403);
assert.equal(JSON.stringify([f.state().creds,f.state().db.users]),accounts,'existing account records and credentials are not replaced');
assert.equal(JSON.stringify(f.state().db.cccReferrals),retained,'retained referrals are not migrated, modified or deleted');
// Exercise the actual compressed head and shard-recovery path. An older
// snapshot may match a manifest fingerprint yet still lack a newer workflow
// receipt; it must not be promoted when the authoritative ledger digest differs.
f.change(s=>{s.db.meta.syntheticPadding='x'.repeat(140000);});
const previous=f.state();
r=await op(admin,'desk.authorize',{id:desk,facilityId},'synthetic-recovery-auth');assert.equal(r.status,200,JSON.stringify(r.body));
const newer=f.state(),liveRoot=f.kv.get('carelink_cloud_v66'),digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
assert.equal(JSON.parse(liveRoot).head.workspaceFlowRecoveryDigest,digest(newer.workspaceFlowLedger));
const previousJson=JSON.stringify(previous),snapshotDigest=crypto.createHash('sha256').update(previousJson).digest('hex');
f.kv.set('synthetic-workflow-old-shard',zlib.gzipSync(Buffer.from(previousJson)).toString('base64'));
const manifest=expected=>JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:['synthetic-workflow-missing-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-workflow-old-shard'],snapshotDigest,head:{...JSON.parse(liveRoot).head,workspaceFlowRecoveryDigest:expected}});
try{
 const broken=manifest(digest(newer.workspaceFlowLedger));f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
 assert.equal((await call('workspace-flows',mcm)).status,503,'a stale decision and receipt must not be recovered');
 assert.equal(f.kv.get('carelink_cloud_v66'),broken,'failed recovery preserves the manifest');
 f.kv.set('carelink_cloud_v66',manifest(digest(previous.workspaceFlowLedger)));__resetCloudCachesForTests();
 assert.equal((await call('workspace-flows',mcm)).status,200,'an otherwise valid matching snapshot can recover');
}finally{f.kv.set('carelink_cloud_v66',liveRoot);__resetCloudCachesForTests();}
delete process.env.CARELINK_HOSTED_REFERRALS;delete process.env.VERCEL_ENV;
console.log('Hosted-namespace referral path: production activation, preview/rollback gates, scoped grants, lost response, approval, field redaction and account preservation passed against mock KV.');
