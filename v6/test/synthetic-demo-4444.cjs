/* No generated data is written, served, imported, or provisioned. */
const assert=require('node:assert/strict');
const {TARGET,ANCHOR,createSyntheticEvaluation,auditSyntheticEvaluation}=require('../experimental/synthetic-demo-4444.cjs');
const {syntheticReadiness}=require('../experimental/synthetic-readiness.cjs');
const {enrichFreshSyntheticEstate}=require('../experimental/synthetic-patient-enrichment.cjs');
const workflow=require('../src/care_workflow.js');
const rules=require('../src/care_rules.js');
const db=createSyntheticEvaluation();
const audit=auditSyntheticEvaluation(db);
assert.equal(audit.patients,TARGET);assert.equal(audit.uniquePatients,TARGET);
assert.equal(audit.invalidPatients,0);assert.equal(audit.missingSyntheticLabels,0);
assert.equal(audit.credentialFields,0);assert.equal(audit.hasSyntheticPresident,true);
assert.equal(db.meta.notForImport,true);assert.equal(db.meta.realPatientData,false);
assert.ok(audit.counts.visits>0 && audit.counts.pdcas>0);
// Fail-closed audit checks: corrupting an isolated fixture must be detectable.
const first=db.visits.find(v=>v.patientId);const original=first.patientId;
first.patientId='synthetic-nonexistent';assert.ok(auditSyntheticEvaluation(db).orphanLinks>audit.orphanLinks);
first.patientId=original;
const old=db.users[0].hash;db.users[0].hash='synthetic-test-only';assert.equal(auditSyntheticEvaluation(db).credentialFields,1);
if(old===undefined)delete db.users[0].hash;else db.users[0].hash=old;
const oldDate=first.date;first.date='1900-01-01';assert.ok(auditSyntheticEvaluation(db).visitsBeforeIntake>audit.visitsBeforeIntake);
first.date='2026-02-30';assert.ok(auditSyntheticEvaluation(db).invalidVisitDates>audit.invalidVisitDates);first.date=oldDate;
first.patientId='';assert.ok(auditSyntheticEvaluation(db).missingPatientLinks>audit.missingPatientLinks);first.patientId=original;
const oldCounty=first.countyId;first.countyId='synthetic-wrong-county';assert.ok(auditSyntheticEvaluation(db).visitScopeMismatches>audit.visitScopeMismatches);first.countyId=oldCounty;
const oldDays=db.patients[0].programDays;db.patients[0].programDays=null;assert.equal(auditSyntheticEvaluation(db).patientsMissingProgramDays,audit.patientsMissingProgramDays+1);db.patients[0].programDays=oldDays;
assert.ok(audit.preEnrolmentWithCare>0,'legacy fixture contains pre-enrolment rows with care history; review instead of silently approving them');
assert.equal(audit.counts.careCycles,0,'legacy seed must not be misrepresented as completed authoritative workflows');
assert.ok(audit.diagnosisNotClearlyHivOrTb>0,'diagnosis keyword findings stay visible for review');
const readiness=syntheticReadiness(db,ANCHOR);
assert.equal(readiness.patients,TARGET);
assert.ok(readiness.reviewCoverage.eligible>0);
assert.equal(readiness.reviewCoverage.noReview,readiness.reviewCoverage.eligible);
assert.equal(readiness.reviewCoverage.noCurrentCycle,readiness.reviewCoverage.eligible);
for(const [key] of rules.FIELDS) assert.equal(readiness.reviewCoverage.fieldMissing[key],readiness.reviewCoverage.eligible);
assert.throws(()=>syntheticReadiness({...db,meta:{synthetic:false}},ANCHOR),/synthetic data only/);
assert.throws(()=>syntheticReadiness(db,'not-a-date'),/valid evaluation anchor/);

// A small fixture exercises the positive path and detects missing fields,
// wrong-patient revisions and broken links without changing the 4,444 estate.
const fields=Object.fromEntries(rules.FIELDS.map(([key,,type])=>[key,type==='date'?'2026-02-01':type==='number'?'1':'Synthetic scenario']));
const patient={id:'p',synthetic:true,status:'active',enrolledAt:'2026-01-01',careCycleId:'cycle'};
const review={id:'review',patientId:'p',cycleId:'cycle',evaluatedAt:'2026-02-01T12:00:00Z',policyDays:31,version:1,latestRevisionId:'revision',fields};
const small={meta:{synthetic:true,realPatientData:false},patients:[patient],careCycles:[{id:'cycle',patientId:'p',startedAt:'2026-01-01'}],careReviews:[review],careReviewRevisions:[{id:'revision',reviewId:'review',patientId:'p',cycleId:'cycle',version:1,fields:{...fields}}]};
let check=syntheticReadiness(small,ANCHOR);
assert.equal(check.reviewCoverage.noCurrentCycle+check.reviewCoverage.noReview+check.reviewCoverage.incompleteReview+check.reviewCoverage.invalidReview+check.reviewCoverage.noRevision,0);
review.fields.plan='';check=syntheticReadiness(small,ANCHOR);
assert.equal(check.reviewCoverage.fieldMissing.plan,1);assert.equal(check.reviewCoverage.invalidReview,1);assert.equal(check.reviewCoverage.noRevision,1);
review.fields.plan='Synthetic scenario';small.careCycles[0].patientId='other';small.formRecords=[{id:'orphan',patientId:'other'}];
check=syntheticReadiness(small,ANCHOR);assert.equal(check.reviewCoverage.noCurrentCycle,1);assert.equal(check.related.formRecords.orphaned,1);
patient.enrolledAt='invalid';check=syntheticReadiness(small,ANCHOR);assert.equal(check.reviewCoverage.enrolledMissingStart,1);
enrichFreshSyntheticEstate(db,ANCHOR);
const improved=syntheticReadiness(db,ANCHOR),coverage=improved.reviewCoverage;
assert.equal(coverage.eligible,TARGET);assert.equal(coverage.enrolledMissingStart,0);
for(const key of ['noCurrentCycle','noReview','incompleteReview','invalidReview','noRevision'])assert.equal(coverage[key],0,key);
for(const [key] of rules.FIELDS)assert.equal(coverage.fieldMissing[key],0,key);
assert.equal(improved.related.formRecords.patients,TARGET);
assert.equal(db.careReviews.length,TARGET);assert.equal(db.careCycles.length,TARGET);
assert.equal(db.formRecords.length,TARGET);assert.equal(improved.related.omahaPlans.patients,TARGET);
assert.equal(db.omahaPlans.length,TARGET);assert.ok(db.intlPdcaDossiers.length>0);
// The hosted reader's raw limit applies to the entire state, including all
// retained accounts and records. The candidate database alone exceeds it;
// this fixture must not be used as a hosted snapshot or replacement import.
const candidateJson=JSON.stringify(db),candidateRawBytes=Buffer.byteLength(candidateJson);
const candidateEncodedChars=require('node:zlib').gzipSync(candidateJson,{level:6}).toString('base64').length;
assert.ok(candidateRawBytes>128*1024*1024,'re-evaluate hosted capacity before changing the oversize safety finding');
assert.ok(candidateEncodedChars<16*1024*1024,'the candidate alone also exceeds the encoded snapshot limit');
// Neither number includes retained hosted records or credentials. Compression
// is not a solution to the reader's raw limit or the full-state memory cost.
console.log(JSON.stringify({syntheticCandidateCapacity:{rawBytes:candidateRawBytes,encodedChars:candidateEncodedChars,
 rawLimitBytes:128*1024*1024,encodedLimitChars:16*1024*1024,retainedHostedDataIncluded:false}}));
assert.ok(db.patients.every(p=>p.docsVerified===false),'metadata does not prove paper verification');
const improvedAudit=auditSyntheticEvaluation(db);
for(const key of ['preEnrolmentWithCare','visitsBeforeIntake','visitsAfterDischarge','visitsAfterAnchor','invalidVisitDates','orphanLinks','duplicateRecordIds'])assert.equal(improvedAudit[key],0,key);
const users=new Map(db.users.map(u=>[u.id,u]));
const patientMap=new Map(db.patients.map(p=>[p.id,p]));
for(const report of db.careReviews){
 const p=patientMap.get(report.patientId),cg=users.get(report.preparedBy),mcm=users.get(report.reviewedBy);
 assert.ok(workflow.canSee(cg,p));assert.ok(workflow.canSee(mcm,p));
 assert.equal(report.fields.diagnoses,p.clinical.diagnosis);
 assert.equal(report.status,report.dueDay>=120?'shared':'reviewed');
 assert.equal(report.synthetic,true);
}
for(const form of db.formRecords){const p=patientMap.get(form.patientId);assert.equal(form.data.name,p.name);assert.equal(form.data.doctorDiagnosis,p.clinical.diagnosis);assert.equal(form.status,'draft');}
for(const row of db.supportIssues){const p=patientMap.get(row.patientId);if(p.status==='discharged')assert.ok(row.date<=rules.programDate(p.dischargedAt));}
for(const p of db.patients){assert.equal(Boolean(p.ccc),Boolean(p.clinical.art));assert.equal(p.master.repeatPatient,false);assert.equal(p.clinical.chiefComplaints,db.careReviews.find(r=>r.patientId===p.id).fields.symptoms);}
assert.equal(workflow.canSee({id:'outside',roleId:'caregiver',countyId:'other',areaIds:[]},db.patients[0]),false);
assert.throws(()=>enrichFreshSyntheticEstate(db,ANCHOR),/existing clinical workspace/);
console.log(JSON.stringify({audit,readiness,improved},null,2));
