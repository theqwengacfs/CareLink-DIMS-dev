/* No generated data is written, served, imported, or provisioned. */
const assert=require('node:assert/strict');
const {TARGET,createSyntheticEvaluation,auditSyntheticEvaluation}=require('../experimental/synthetic-demo-4444.cjs');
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
console.log(JSON.stringify(audit,null,2));
