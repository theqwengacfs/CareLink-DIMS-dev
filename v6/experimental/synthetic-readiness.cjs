/* Aggregate, read-only readiness checks for the isolated synthetic estate.
   This is not a clinical validation, import tool, or authorization to seed a
   hosted database. Never run against real patient data. */
const R = require('../src/care_rules.js');
const ELIGIBLE = new Set(['active','extension','discharge_recommended','discharged']);
const present = value => value !== undefined && value !== null && String(value).trim() !== '';

function syntheticReadiness(db, anchor){
  const patients = Array.isArray(db?.patients) ? db.patients : [];
  if(!db?.meta?.synthetic || db.meta.realPatientData !== false || patients.some(p=>p?.synthetic!==true))
    throw new Error('Readiness checks accept explicitly synthetic data only.');
  const day = R.programDate(anchor);
  if(!day) throw new Error('A valid evaluation anchor is required.');
  const patientIds = new Set(patients.map(p=>p.id));
  const links = ['careCycles','careReviews','careReviewRevisions','careReferrals','careEvidence','programAdmissions','intlPdcaDossiers','formRecords','clinicalRx','omahaPlans'];
  const related = {};
  for(const name of links){
    const rows=Array.isArray(db[name])?db[name]:[];
    const linked=new Set(); let orphaned=0;
    for(const row of rows){
      if(!present(row.patientId)) continue; // Some forms and departmental records are not patient-specific.
      if(!patientIds.has(row.patientId)) orphaned++; else linked.add(row.patientId);
    }
    related[name]={records:rows.length,patients:linked.size,orphaned};
  }
  const reviewsByPatient=new Map();
  for(const r of db.careReviews||[]){
    if(!patientIds.has(r.patientId)) continue;
    const list=reviewsByPatient.get(r.patientId)||[];list.push(r);reviewsByPatient.set(r.patientId,list);
  }
  const cycles=new Map((db.careCycles||[]).map(c=>[c.id,c]));
  const revisions=new Map((db.careReviewRevisions||[]).map(r=>[r.id,r]));
  const fieldMissing=Object.fromEntries(R.FIELDS.map(([key])=>[key,0]));
  let eligible=0, enrolledMissingStart=0, noCurrentCycle=0, noReview=0, incompleteReview=0, invalidReview=0, noRevision=0;
  for(const p of patients){
    if(!ELIGIBLE.has(p.status)) continue;
    if(!R.cycleStart(p) || R.cycleStart(p)>day){enrolledMissingStart++;continue;}
    if(R.days(p,anchor)<30) continue;
    eligible++;
    const cycleId=R.cycleId(p), cycle=cycles.get(cycleId);
    if(!cycle || cycle.patientId!==p.id || R.programDate(cycle.startedAt)!==R.cycleStart(p)) noCurrentCycle++;
    const candidates=(reviewsByPatient.get(p.id)||[]).filter(r=>r.cycleId===cycleId);
    if(!candidates.length){noReview++;for(const [key] of R.FIELDS)fieldMissing[key]++;continue;}
    const report=candidates.slice().sort((a,b)=>String(b.evaluatedAt||'').localeCompare(String(a.evaluatedAt||'')))[0];
    const fields=R.cleanFields(report.fields);
    let missing=false;
    for(const [key] of R.FIELDS) if(!present(fields[key])){fieldMissing[key]++;missing=true;}
    if(missing) incompleteReview++;
    const evaluated=R.programDate(report.evaluatedAt);
    if(!evaluated || evaluated<R.cycleStart(p) || evaluated>day ||
       (p.status==='discharged' && R.programDate(p.dischargedAt||p.discharge) && evaluated>R.programDate(p.dischargedAt||p.discharge)) ||
       R.validateFields(fields,{policyDays:report.policyDays??120})) invalidReview++;
    const revision=revisions.get(report.latestRevisionId);
    if(!revision || revision.reviewId!==report.id || revision.patientId!==p.id || revision.cycleId!==cycleId ||
       revision.version!==report.version || JSON.stringify(R.cleanFields(revision.fields))!==JSON.stringify(fields)) noRevision++;
  }
  return {anchor:day,patients:patients.length,related,reviewCoverage:{eligible,enrolledMissingStart,noCurrentCycle,noReview,incompleteReview,invalidReview,noRevision,fieldMissing},
    limitation:'Coverage is a conservative checkpoint, not a complete field inventory, clinical quality assessment, access-control test, or proof of hosted readiness. Empty event collections may be appropriate when an event did not occur.'};
}
module.exports={syntheticReadiness};
