/* Fresh local synthetic estates only. Never run against an existing workspace
   or a hosted store. Reviews are generated through the real workflow engine. */
const R=require('../src/care_rules.js');
const W=require('../src/care_workflow.js');
const PRE=new Set(['assessment_initiated','physical_completed','digital_entered','awaiting_verification','returned','approved_enrolment']);
function scenarioFor(p,age){
  const diagnosis=p.clinical.diagnosis;
  let symptom='fatigue';
  if(/TB|Pneumonia/i.test(diagnosis))symptom='cough and fatigue';
  else if(/wound/i.test(diagnosis))symptom='pain around a healing wound';
  else if(/malnutrition/i.test(diagnosis))symptom='reduced appetite and weight loss';
  else if(/diarrhoea/i.test(diagnosis))symptom='loose stools and reduced appetite';
  else if(/malaria/i.test(diagnosis))symptom='fever and fatigue';
  else if(/cancer|sarcoma/i.test(diagnosis))symptom='fatigue and reduced appetite';
  else if(/CVA/i.test(diagnosis))symptom='reduced mobility';
  else if(/diabetes/i.test(diagnosis))symptom='fatigue and increased thirst';
  else if(/meningitis/i.test(diagnosis))symptom='headache and fatigue';
  else if(/hypertension/i.test(diagnosis))symptom='intermittent headache';
  const n=Number(String(p.id).replace(/\D/g,''))||1;
  return {symptom,duration:2+n%5,maritalStatus:age<18?'Not applicable — minor':['Single','Married','Widowed','Separated'][n%4],
    education:age<18?(age<13?'Primary school':'Secondary school'):['Primary education','Secondary education','Vocational training'][n%3],
    occupation:age<18?'Student':['Small-scale farming','Market vendor','Casual work','Home duties'][n%4]};
}
function enrichFreshSyntheticEstate(db,anchor){
  const day=R.programDate(anchor);
  if(!day || !db?.meta?.synthetic || db.meta.realPatientData!==false || !Array.isArray(db.patients) || !db.patients.length || db.patients.some(p=>!p.synthetic||!p.demo)) throw Error('A fresh explicitly synthetic estate and valid anchor are required.');
  /* A row explicitly labelled demo:true is a synthetic fixture shipped with the
     demo dataset, not evidence of care. The guard exists to refuse a workspace
     that already holds clinical records, so it counts only rows that are not
     marked as fixtures — otherwise seeding the demo admission register would
     make every fresh demo estate permanently unenrichable. */
  const evidenceRows = k => (db[k]||[]).filter(r=>!(r && r.demo===true));
  if(W.OWNED.some(k=>evidenceRows(k).length) || db.meta.syntheticClinicalFixtureVersion) throw Error('Refusing to modify an existing clinical workspace.');
  const users=new Map((db.users||[]).map(u=>[u.id,u]));
  const patientsById=new Map(db.patients.map(p=>[p.id,p]));
  if(patientsById.size!==db.patients.length) throw Error('Duplicate synthetic patient IDs.');
  const visitsByPatient=new Map();
  for(const v of db.visits||[]){const rows=visitsByPatient.get(v.patientId)||[];rows.push(v);visitsByPatient.set(v.patientId,rows);}
  // seedOfficial attaches five unrelated demo forms and two unrelated demo
  // prescriptions/plans to arbitrary patients. They are not usable evidence.
  if((db.formRecords||[]).some(r=>!String(r.id).startsWith('frm-demo-')) || (db.clinicalRx||[]).some(r=>!String(r.id).startsWith('rx-demo-')) || (db.omahaPlans||[]).some(r=>!String(r.id).startsWith('om-demo-'))) throw Error('Non-seed records found; no enrichment performed.');
  const generated={careCycles:[],careReviews:[],careReviewRevisions:[],intlPdcaDossiers:[],formRecords:[],omahaPlans:[]};
  for(const p of db.patients){
    const start=R.cycleStart(p),end=p.status==='discharged'?R.programDate(p.dischargedAt||p.discharge):day;
    const cg=users.get(p.caregiverId),mcm=(db.users||[]).find(u=>u.roleId==='mcm'&&u.countyId===p.countyId&&!u.unconfirmed) || (db.users||[]).find(u=>u.roleId==='mcm'&&!u.unconfirmed&&W.canSee(u,p));
    if(!start||!end||end<start||end>day||!cg||!mcm||!W.canSee(cg,p)||!W.canSee(mcm,p)) throw Error('Synthetic patient has an invalid cycle or assigned clinical staff scope: '+p.id);
    const programmeDays=Math.floor((Date.parse(end)-Date.parse(start))/86400000);
    if(programmeDays<30) throw Error('Synthetic scenario requires at least one 30-day review: '+p.id);
    const dueDay=Math.min(360,Math.floor(programmeDays/30)*30),evaluation=R.addDays(start,dueDay),at=evaluation+'T09:00:00.000Z';
    const candidates=(visitsByPatient.get(p.id)||[]).filter(v=>R.programDate(v.date)<=evaluation).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    const visit=candidates[0], c=p.clinical||{};
    if(!visit || !Number(visit.weight) || !Number(visit.heightCm) || !Number(p.baselineWeightKg)) throw Error('Synthetic measurements missing: '+p.id);
    const currentWt=Number(visit.weight), currentHt=Number(visit.heightCm),baseHt=Number(c.baselineHeightCm),baseWt=Number(p.baselineWeightKg);
    if(!baseHt || !p.dob || !p.clinical?.diagnosis)throw Error('Synthetic baseline missing: '+p.id);
    const age=Number(evaluation.slice(0,4))-Number(p.dob.slice(0,4))-(evaluation.slice(5)<p.dob.slice(5)?1:0);
    const scenario=scenarioFor(p,age),estimate=R.addDays(evaluation,30);
    const fields={patientName:p.name,caregiverName:cg.name,ministryArea:p.areaId,intakeDate:start,age:String(age),
      children:`${p.household?.children??0} household dependants recorded`,maritalStatus:scenario.maritalStatus,education:scenario.education,occupation:scenario.occupation,assessmentDate:evaluation,
      heightCm:String(currentHt),intakeWeightKg:String(baseWt),currentWeightKg:String(currentWt),
      intakeBmi:String(+(baseWt/(baseHt/100)**2).toFixed(1)),currentBmi:String(+(currentWt/(currentHt/100)**2).toFixed(1)),
      aimDate:estimate,aimOutcome:'Monitor weight and symptoms through the next review.',aimFunction:'Maintain safe daily activity and household support.',diagnoses:c.diagnosis,
      symptoms:`Synthetic scenario: ${scenario.symptom} reported for ${scenario.duration} weeks at intake.`,
      plan:'Monitor clinical status, household nutrition and follow-up attendance.',actions:'Record household observations and support; link to the treating clinic as needed.',
      treatment:'Treating clinic manages condition-specific treatment; medicines and doses not recorded in this scenario.',procedures:'Clinical follow-up recorded; individual procedures not assessed.',educationCounselling:'Discuss follow-up attendance, nutrition and when to seek care.',
      resolvedSymptoms:'Progress recorded at the household review; specific symptom resolution not assessed.',newComplaints:'Not assessed in this synthetic scenario.',adherence:`Reported adherence: ${visit.adherence||c.adherence||'not assessed'}.`,anthropometry:`Recorded weight ${currentWt} kg; baseline ${baseWt} kg. Clinical interpretation not assessed.`,actionStatus:'Household follow-up recorded; individual action outcomes not assessed.',
      nextSteps:'Continue follow-up and reassess within 30 days.',clinicalReasons:'Continued monitoring pending the treating clinician’s assessment.',labsStatus:'Laboratory findings not assessed in this synthetic scenario.',recoveryNeeds:'Monitor function, nutrition and follow-up attendance.',externalDelays:'Not assessed in this synthetic scenario.',estimatedDischargeDate:estimate};
    const syntheticPatient={...p,status:'active',dischargedAt:null,discharge:null};
    const mini={patients:[syntheticPatient],users:[cg,mcm],careCycles:[],careReviews:[],careReviewRevisions:[],programAdmissions:[],intlPdcaDossiers:[],notifications:[]};
    let sequence=0;const id=prefix=>`syn-${p.id}-${prefix}-${++sequence}`;
    const run=(user,command,payload)=>{const result=W.run(mini,user,command,payload,{now:at,id});if(!result.ok)throw Error(`${p.id} ${command}: ${result.msg}`);W.apply(mini,result.patches);return result.rec;};
    let report=run(cg,'create_review',{patientId:p.id,evaluatedAt:at,dueDay,fields});
    report=run(cg,'submit_review',{id:report.id,version:report.version});
    report=run(mcm,'review_report',{id:report.id,version:report.version,comment:'Synthetic MCM review: continue follow-up and clarify outstanding findings.',hospitalizationChecked:true});
    if(dueDay>=120){
      report=run(cg,'save_review',{id:report.id,version:report.version,fields,correctionNote:'Synthetic correction: outstanding findings marked not assessed.'});
      report=run(cg,'resubmit_review',{id:report.id,version:report.version,correctionNote:'Synthetic correction: outstanding findings marked not assessed.'});
      report=run(mcm,'authorize_review',{id:report.id,version:report.version,comment:'Synthetic authorization for this training scenario.'});
      report=run(mcm,'share_review',{id:report.id,version:report.version});
    }
    const cycle=mini.careCycles[0];
    if(p.status==='discharged')Object.assign(cycle,{status:'discharged',dischargedAt:end,snapshot:W.snapshot(p),closedSnapshotAt:end+'T09:00:00.000Z'});
    for(const key of ['careCycles','careReviews','careReviewRevisions','intlPdcaDossiers']) for(const row of mini[key])generated[key].push({...row,synthetic:true,demo:true});
    const intakeAge=Number(start.slice(0,4))-Number(p.dob.slice(0,4))-(start.slice(5)<p.dob.slice(5)?1:0);
    const minor=intakeAge<18, kind=minor?'minor_assessment':'patient_assessment';
    const data={assessmentDate:start,intakeDate:start,name:p.name,areaLocation:p.areaId,sex:p.sex==='F'?'Female':'Male',age:intakeAge,weightKg:baseWt,heightCm:baseHt,
      doctorDiagnosis:c.diagnosis,medicationAllergies:c.allergies?.length?'Yes':'No',allergyList:(c.allergies||[]).join(', '),
      hivPositive:c.art?'Yes':'No',cardNumber:c.art?p.ccc:'',tbDiagnosis:c.tbType?'Yes':'No',tbType:c.tbType?(c.tbType==='Pulmonary TB'?'Pulmonary':'Extrapulmonary'):'',
      parentName:minor?`Synthetic guardian of ${p.name}`:'',notes:'Synthetic training scenario; unknown and inapplicable answers are not asserted as real evidence.'};
    data[minor?'chiefComplaint':'chiefComplaints']=`Synthetic scenario: ${scenario.symptom} reported for ${scenario.duration} weeks at intake.`;
    data.education=scenario.education;
    if(!minor)data.maritalStatus=scenario.maritalStatus;
    generated.formRecords.push({id:`syn-assessment-${p.id}`,kind,code:minor?'LMMK 004':'LMMK 001',title:minor?'LOMAMO Minor Child Assessment / Intake Form':'LOMAMO Patient Assessment Form',
      patientId:p.id,patientName:p.name,countyId:p.countyId,areaId:p.areaId,cycleId:R.cycleId(p),status:'draft',visitDate:start,enteredBy:cg.id,createdAt:start+'T08:00:00.000Z',enteredAt:start+'T08:00:00.000Z',updatedAt:start+'T08:00:00.000Z',version:1,data,synthetic:true,demo:true});
    const rating={knowledge:3,behaviour:3,status:3};
    generated.omahaPlans.push({id:`syn-omaha-${p.id}`,patientId:p.id,patientName:p.name,countyId:p.countyId,areaId:p.areaId,
      title:`Synthetic household care plan — ${c.diagnosis}`,templateId:null,status:'draft',version:1,createdBy:mcm.id,createdAt:at,updatedAt:at,
      problems:[{code:'H01',domain:'behaviour',category:'Nutrition',problem:'Nutrition',rating:{...rating},ratings:[{...rating,by:mcm.id,at,note:'Synthetic training assessment.'}],note:`Recorded weight ${currentWt} kg.`},
        {code:'H03',domain:'behaviour',category:'Health care supervision',problem:'Health care supervision',rating:{...rating},ratings:[{...rating,by:mcm.id,at,note:'Synthetic training assessment.'}],note:'Follow-up attendance to be reviewed.'}],
      interventions:[{problemCode:'H01',category:'SUR',target:'Weight',detail:'Record weight at each household visit.',frequency:'Each visit',responsible:'Caregiver'},
        {problemCode:'H03',category:'SUR',target:'Attendance',detail:'Review the next clinic appointment with the household.',frequency:'Each visit',responsible:'Caregiver'}],synthetic:true,demo:true});
  }
  // These normalizations apply only after all workflows have been staged. They
  // do not update any previously saved workspace, and do not assert a real event.
  const reportByPatient=new Map(generated.careReviews.map(r=>[r.patientId,r]));
  for(const p of db.patients){
    if(PRE.has(p.status)){p.status='active';p.flags=(p.flags||[]).filter(f=>f!=='duplicate_check_pending');}
    p.ccc=p.clinical?.art?p.ccc:'';
    const end=p.status==='discharged'?R.programDate(p.dischargedAt||p.discharge):day;
    p.clinical.tbTreatmentHistory=(p.clinical.tbTreatmentHistory||[]).filter(h=>R.programDate(h.date)<=end);
    const fields=reportByPatient.get(p.id).fields;
    p.maritalStatus=fields.maritalStatus;p.education=fields.education;p.occupation=fields.occupation;
    p.clinical.chiefComplaints=fields.symptoms;
    p.carePlan.objectives=[fields.aimOutcome,fields.aimFunction];
    p.carePlan.interventions=fields.actions;
    p.master.repeatPatient=false; // The fresh scenario has one supported cycle only.
    if(fields.maritalStatus!=='Married')p.master.spouseId='';
    p.master.sourceWorkbook='Synthetic generated scenario';
    p.docsVerified=false; // A generated metadata row is not a verified paper document.
    p.source='synthetic-generated-scenario';
  }
  for(const cycle of generated.careCycles)cycle.snapshot=W.snapshot(patientsById.get(cycle.patientId));
  for(const condition of db.patientConditions||[]){
    const p=patientsById.get(condition.patientId);
    if(p&&condition.details&&condition.key!=='anaemia')condition.details.tbTreatmentHistory=p.clinical.tbTreatmentHistory;
  }
  for(const v of db.visits||[]){
    const p=patientsById.get(v.patientId);
    if(p){v.summary=`Synthetic ${v.type} contact: ${p.clinical.diagnosis}; recorded weight ${v.weight} kg and reported adherence ${v.adherence||'not assessed'}.`;v.notes=v.summary;}
  }
  for(const rows of [db.support||[],db.supportIssues||[]])for(const item of rows){
    const p=patientsById.get(item.patientId),end=p?.status==='discharged'?R.programDate(p.dischargedAt||p.discharge):day;
    if(p && R.programDate(item.date)>end)item.date=end;
  }
  Object.assign(db,generated,{clinicalRx:[]});
  db.meta.syntheticClinicalFixtureVersion=1;
  return db;
}
module.exports={enrichFreshSyntheticEstate};
