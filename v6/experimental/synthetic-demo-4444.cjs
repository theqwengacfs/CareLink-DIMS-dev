/* Local, in-memory evaluation only. This module is not an API, a build asset,
   an import package or a provisioning mechanism. Do not connect it to live
   state, expose it publicly, or treat generated records as evidence. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const TARGET = 4444;
const ANCHOR = '2026-11-22T00:00:00.000Z';

function createSyntheticEvaluation(){
  const source = path.join(__dirname,'..','src');
  const ctx = vm.createContext({console,localStorage:{getItem(){return null},setItem(){},removeItem(){}},
    window:{},setTimeout(){},setInterval(){},Date,Math,JSON});
  for(const name of ['data.js','data6.js','inventory_data.js','core.js'])
    vm.runInContext(fs.readFileSync(path.join(source,name),'utf8'),ctx,{filename:name,timeout:30000});
  vm.runInContext(`DB.db=DB.blank();seedSyntheticDataset(DB.db,new Date('${ANCHOR}'),{patients:${TARGET},seed:20261022,mustChange:true});`,ctx,{timeout:120000});
  const db=vm.runInContext('DB.db',ctx);
  // The seeder creates demo-only weak hashes. They are unnecessary for an
  // evaluation and must not be mistaken for account-provisioning material.
  for(const user of db.users||[]) for(const key of ['hash','salt','password','digest','temporary','tempPassword']) delete user[key];
  db.meta={...db.meta,label:'LOCAL SYNTHETIC EVALUATION — NOT REAL RECORDS',synthetic:true,demoMode:true,
    realPatientData:false,evaluationOnly:true,notForImport:true};
  return db;
}

function auditSyntheticEvaluation(db){
  const patients=Array.isArray(db?.patients)?db.patients:[];
  const ids=new Set(patients.map(p=>p?.id));
  const invalidPatients=patients.filter(p=>!p||p.synthetic!==true||p.demo!==true||!p.id||!p.code||!p.intake||!p.clinical?.diagnosis).length;
  const collections=['visits','pdcas','patientConditions','support','supportIssues','documents','requests','concerns'];
  let orphanLinks=0,missingPatientLinks=0,missingSyntheticLabels=0,duplicateRecordIds=0;
  const counts={};
  for(const [key,records] of Object.entries(db||{})){
    if(!Array.isArray(records)) continue;
    counts[key]=records.length;
    const seen=new Set();
    for(const row of records){
      if(!row||typeof row!=='object'||row.synthetic!==true) missingSyntheticLabels++;
      if(row?.id!=null){if(seen.has(String(row.id))) duplicateRecordIds++;else seen.add(String(row.id));}
      if(collections.includes(key)){
        if(row?.patientId==null||row.patientId==='')missingPatientLinks++;
        else if(!ids.has(row.patientId))orphanLinks++;
      }
    }
  }
  const byId=new Map(patients.map(p=>[p?.id,p]));
  const validDay=value=>{
    const day=String(value||'').slice(0,10), n=Date.parse(day+'T00:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===day?day:'';
  };
  let visitsBeforeIntake=0,visitsAfterDischarge=0,visitsAfterAnchor=0,invalidVisitDates=0,visitScopeMismatches=0;
  for(const visit of db?.visits||[]){
    const patient=byId.get(visit.patientId), date=validDay(visit.date);
    if(patient&&((visit.countyId&&visit.countyId!==patient.countyId)||(visit.areaId&&visit.areaId!==patient.areaId)))visitScopeMismatches++;
    if(!date){invalidVisitDates++;continue;}
    if(patient?.intake && date<String(patient.intake).slice(0,10))visitsBeforeIntake++;
    if(patient?.discharge && date>String(patient.discharge).slice(0,10))visitsAfterDischarge++;
    if(date>ANCHOR.slice(0,10))visitsAfterAnchor++;
  }
  const visits=new Set((db?.visits||[]).map(v=>v.patientId)),pdcas=new Set((db?.pdcas||[]).map(v=>v.patientId));
  const preEnrolment=new Set(['assessment_initiated','physical_completed','digital_entered','awaiting_verification','returned','approved_enrolment']);
  const preEnrolmentWithCare=patients.filter(p=>preEnrolment.has(p.status)&&(p.enrolledAt||p.careCycleId||visits.has(p.id)||pdcas.has(p.id))).length;
  const futureCompletedPdca=(db?.pdcas||[]).filter(r=>r.completedAt&&validDay(r.completedAt)>ANCHOR.slice(0,10)).length;
  const invalidPdcaCompletion=(db?.pdcas||[]).filter(r=>r.completedAt&&!validDay(r.completedAt)).length;
  return {patients:patients.length,counts,uniquePatients:ids.size,invalidPatients,orphanLinks,missingPatientLinks,missingSyntheticLabels,duplicateRecordIds,
    preEnrolmentWithCare,futureCompletedPdca,invalidPdcaCompletion,visitScopeMismatches,
    withoutVisits:patients.filter(p=>!visits.has(p.id)).length,withoutPdca:patients.filter(p=>!pdcas.has(p.id)).length,
    visitsBeforeIntake,visitsAfterDischarge,visitsAfterAnchor,invalidVisitDates,
    diagnosisNotClearlyHivOrTb:patients.filter(p=>!/(?:\bHIV\b|\bTB\b|\bPTB\b)/i.test(String(p.clinical?.diagnosis||''))).length,
    programDaysOver120:patients.filter(p=>Number(p.programDays)>120).length,
    patientsMissingProgramDays:patients.filter(p=>p.programDays==null||String(p.programDays).trim()===''||!Number.isFinite(Number(p.programDays))).length,
    credentialFields:(db?.users||[]).filter(u=>['hash','salt','password','digest','temporary','tempPassword'].some(k=>k in u)).length,
    hasSyntheticPresident:(db?.users||[]).some(u=>u.roleId==='president'&&u.synthetic===true),
    limitations:'Synthetic local evaluation only. Coverage counts and keyword checks are not clinical review, identity clearance or proof of 100% data quality.'};
}
module.exports={TARGET,ANCHOR,createSyntheticEvaluation,auditSyntheticEvaluation};
