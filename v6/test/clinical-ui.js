/* Synthetic view / export / backup compatibility assertions. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run,ctx,nodes}=makeCtx({setTimeout:()=>0,clearTimeout(){}});let checks=0;
run(`DB.db=DB.blank();DB.db.meta={schema:6,label:'Synthetic clinical UI fixture',synthetic:true};
 DB.db.users=[{id:'synthetic-cg',username:'caregiver.ombeyi',name:'Synthetic caregiver',roleId:'caregiver',countyId:'kisumu',areaIds:['ombeyi'],status:'active'},
  {id:'synthetic-mcm',username:'mcm.kisumu',name:'Synthetic MCM',roleId:'mcm',countyId:'kisumu',status:'active'}];
 DB.db.patients=[{id:'synthetic-p',code:'SYNTHETIC-CASE-UI',name:'Synthetic patient <script>not executable</script>',nationalId:'SYNTHETIC-NATIONAL-ID-ONE',
  countyId:'kisumu',areaId:'ombeyi',caregiverId:'synthetic-cg',status:'active',intake:'2028-03-02',careCycleId:'synthetic-cycle',
  clinical:{diagnosis:'Synthetic recorded diagnosis',chiefComplaints:'Synthetic recorded symptoms for seven days'},demo:true},
  {id:'synthetic-hidden',name:'Synthetic hidden patient',nationalId:'SYNTHETIC-HIDDEN-ID',countyId:'homabay',areaId:'makongeni',status:'discharged',discharge:'2027-06-30',demo:true}];
 AUTH.user=DB.db.users[0];SYNC.rebase();`);
function check(name,fn){fn();checks++;console.log('  ok  '+name);}
const J=code=>JSON.parse(run('JSON.stringify('+code+')'));
check('merge journal does not display cached conflict values or claim no conflicts',()=>{
 run(`SYNC.journal=[{actor:'synthetic',mine:'SYNTHETIC-PRIVATE-CONFLICT'}]`);
 const html=run(`renderMergeJournal({id:'synthetic-admin',roleId:'chief'})`);
 assert.match(html,/Journal unavailable/);assert.match(html,/does not mean there are no conflicts/);
 assert.doesNotMatch(html,/SYNTHETIC-PRIVATE-CONFLICT|Nothing to reconcile/);
});
check('withheld shared audit history is never presented as empty or verified',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();DB.db.meta.auditHistoryUnavailable=true;DB.db.audit=[{seq:1,ts:'2028-01-01',actor:'synthetic',action:'synthetic.event',entity:'patient',entityId:'synthetic',detail:'SYNTHETIC-CACHED-AUDIT-SECRET',hash:'synthetic',prevHash:'GENESIS'}];
 AUTH.user={id:'synthetic-chief',username:'synthetic-chief',roleId:'chief',countyId:'kisumu',status:'active'};`);
 assert.equal(r('AUDIT.verify().unavailable'),true);assert.equal(r('AUDIT.verify().ok'),false);
 assert.equal(r('repo.auditLog(AUTH.user).length'),0);assert.equal(r('DB.db.audit.length'),1,'cached entries are not destructively deleted');
 for(const expr of ['renderHistory(AUTH.user)','renderAudit(AUTH.user)','renderHealth(AUTH.user)','auditorHome(AUTH.user).join(\'\')','settingsSystem(AUTH.user)','settingsBackup(AUTH.user)','patientTimeline(AUTH.user,{id:\'synthetic\',code:\'SYNTHETIC\'})']){
  const html=r(expr);assert.match(html,/withheld|Unavailable/i,expr);assert.doesNotMatch(html,/SYNTHETIC-CACHED-AUDIT-SECRET|No authorisation denials recorded|100% Verified/i,expr);
 }
 r(`globalThis.__auditToasts=[];toast=(...a)=>__auditToasts.push(a);ACTIONS['verify-chain']();`);
 assert.match(r('__auditToasts[0][0]'),/unavailable/i);
 r(`const __bk=BACKUP.create(AUTH.user,'Synthetic restricted backup');globalThis.__bv=BACKUP.validate(AUTH.user,__bk.id);`);
 assert.equal(r('__bv.ok'),false);assert.match(r(`__bv.checks.find(c=>c.name.includes('audit trail')).detail`),/withheld/i);
 r(`DB.db.meta.backupHistoryUnavailable=true;DB.db.backups.push({id:'cached-secret',label:'SYNTHETIC-CACHED-BACKUP-SECRET'});`);
 const backupHtml=r('renderBackup(AUTH.user)');assert.match(backupHtml,/Shared backup history unavailable/);assert.doesNotMatch(backupHtml,/SYNTHETIC-CACHED-BACKUP-SECRET|No backups yet|Take a backup now/);
 const cached=r('JSON.stringify(DB.db.backups)');
 for(const action of ['create-backup','backup-validate','backup-plan','backup-verify','backup-activate','backup-execute','submit-restore','backup-report','download-backup','request-restore'])
  r(`ACTIONS[${JSON.stringify(action)}]({id:'cached-secret',b:'cached-secret'})`);
 assert.equal(r('JSON.stringify(DB.db.backups)'),cached,'paused actions preserve cached copies without creating a misleading backup');
});
check('field users cannot create a locally accepted sensitive condition without access',()=>{
 const before=run('(DB.db.patientConditions||[]).length');
 const refused=J(`COND.record(AUTH.user,{patientId:'synthetic-p',key:'hiv',status:'suspected'})`);
 assert.equal(refused.ok,false);assert.match(refused.msg,/authorised clinical access/);
 assert.equal(run('(DB.db.patientConditions||[]).length'),before);
 run(`AUTH.user={...DB.db.users[1],permOverrides:{grant:['condition.sensitive'],deny:['condition.sensitive']}}`);
 const denied=J(`COND.record(AUTH.user,{patientId:'synthetic-p',key:'tb',status:'suspected'})`);
 assert.equal(denied.ok,false);assert.equal(run('(DB.db.patientConditions||[]).length'),before);
 run(`AUTH.user={...DB.db.users[0],permOverrides:{grant:['condition.record'],deny:['condition.record']}}`);
 const blocked=J(`COND.record(AUTH.user,{patientId:'synthetic-p',key:'malaria',status:'suspected'})`);
 assert.equal(blocked.ok,false);assert.equal(run('(DB.db.patientConditions||[]).length'),before);
 run(`AUTH.user=DB.db.users[0]`);
});
check('classification flags differ and use visible labels, not color alone',()=>{
 const html=run(`['2027-06-30','2026-06-30'].map(discharge=>CARE_REVIEW.flag({...DB.db.patients[0],status:'discharged',discharge},'2028-06-30')).join('')`);
 assert.match(html,/care-kind-repeat/);assert.match(html,/care-kind-returning/);assert.match(html,/within 12 months/);assert.match(html,/after 12 months/);
 assert.match(run('CARE_REVIEW.flag(null)'),/New \/ fresh/);
});
check('no missing clinical or demographic field is invented by data / template generation',()=>{
 const d=J(`CARE_REVIEW.data('synthetic-p',{mode:'120day'})`);
 assert.equal(d.status,'blank_template');assert.equal(d.evaluatedAt,'');assert.equal(d.fields.diagnoses,'Synthetic recorded diagnosis');
 for(const key of ['age','children','maritalStatus','education','heightCm','intakeWeightKg','currentWeightKg','currentBmi','aimDate','aimOutcome','adherence','labsStatus','estimatedDischargeDate'])assert.equal(d.fields[key],'',key);
 const html=run(`CARE_REVIEW.template(CARE_REVIEW.data('synthetic-p',{mode:'120day'}))`);
 assert.equal((html.match(/class="care-template-page"/g)||[]).length,2);assert.equal((html.match(/class="care-template-columns"/g)||[]).length,2);
 assert.match(html,/BLANK TEMPLATE/);assert.match(html,/Actual evaluation date/);assert.match(html,/next steps &amp; durations/);assert.match(html,/WITH durations/);
 assert.match(html,/LOMAMO Foundation Kenya/);assert.match(html,/care-letterhead/);
 run(`window.LOGO='data:image/png;base64,c3ludGhldGlj';`);
 assert.match(run(`CARE_REVIEW.template(CARE_REVIEW.data('synthetic-p',{mode:'120day'}))`),/alt="LOMAMO Foundation Kenya logo"/);
 assert.match(html,/&lt;script&gt;not executable&lt;\/script&gt;/);assert.equal(html.includes('<script>not executable'),false);
 const patientView=run(`renderPatient(AUTH.user,{id:'synthetic-p'})`);assert.match(patientView,/Sex not recorded/);assert.match(patientView,/Age not recorded/);
});
check('normal and extended PDCA output keeps legacy details and uses the right title',()=>{
 run(`globalThis.__pdcaOutput={fields:CARE_RULES.cleanFields({nextSteps:'Synthetic next step'}),patient_code:'SYNTHETIC-CASE',report:{id:'synthetic-review',policyDays:90,version:1},cycleId:'synthetic-cycle',status:'draft',mode:'120day',report_title:'Patient PDCA Review Report'};`);
 let html=run('CARE_REVIEW.template(__pdcaOutput)');assert.doesNotMatch(html,/JUSTIFICATION/);assert.match(html,/ESTIMATED DATE OF DISCHARGE/);
 let word=Buffer.from(run('CARE_REVIEW.wordBytes(__pdcaOutput)')).toString('utf8');assert(!word.includes('JUSTIFICATION'));
 run(`__pdcaOutput.fields.clinicalReasons='Synthetic historical justification';`);
 html=run('CARE_REVIEW.template(__pdcaOutput)');assert.match(html,/Previously recorded extended-stay information/);assert.match(html,/Synthetic historical justification/);
 word=Buffer.from(run('CARE_REVIEW.wordBytes(__pdcaOutput)')).toString('utf8');assert(word.includes('Synthetic historical justification'));
 run(`__pdcaOutput.report.policyDays=120`);html=run('CARE_REVIEW.template(__pdcaOutput)');assert.match(html,/JUSTIFICATION/);
 assert.match(run(`CARE_REVIEW.reportData({id:'s',patientId:'synthetic-p',policyDays:180,fields:{},status:'draft'},DB.db.patients[0]).report_title`),/180-Day/);
 assert.match(run(`CARE_REVIEW.reportData({id:'s',patientId:'synthetic-p',policyDays:120,fields:{},status:'draft'},DB.db.patients[0]).report_title`),/120-Day/);
});
check('line discussion shows escaped text, anchors and role-appropriate actions',()=>{
 run(`DB.db.intlPdcaDossiers=[{id:'synthetic-dossier',patientId:'synthetic-p',reviewId:'synthetic-review',sharedAt:'2028-06-30T10:00:00Z',authorizedRevisionId:'revision-1',authorizedBy:'synthetic-mcm',version:2,
  fields:CARE_RULES.cleanFields({nextSteps:'First line\\nSecond line'}),comments:[{id:'thread-1',field:'nextSteps',line:1,kind:'question',by:'synthetic-mcm',at:'2028-06-30T10:00:00Z',message:'<script>synthetic question</script>',replies:[]}]}];`);
 let html=run(`CARE_REVIEW.discussion(DB.db.intlPdcaDossiers[0])`);
 assert.match(html,/Second line/);assert.match(html,/&lt;script&gt;synthetic question/);assert.equal(html.includes('<script>synthetic question'),false);
 assert.match(html,/pdca-reply-open/);assert.doesNotMatch(html,/pdca-comment-open/);
 run(`AUTH.user={id:'synthetic-intl',roleId:'intl.medical'}`);
 html=run(`CARE_REVIEW.discussion(DB.db.intlPdcaDossiers[0])`);assert.match(html,/pdca-comment-open/);assert.match(html,/data-field="nextSteps" data-line="1"/);
 run(`AUTH.user=DB.db.users[0]`);
});
check('normal editor keeps old justification fields hidden and offers only transparent review prompts',()=>{
 run(`CARE_REVIEW.editor('synthetic-p')`);
 const html=nodes.at(-1).innerHTML;
 assert.match(html,/Caregiver \/ ministry-area review prompts/);assert.match(html,/not trained on MCM records/);
 assert.match(html,/Normal PDCA: extended-stay justification is not requested/);
 assert.match(html,/<input type="hidden" name="clinicalReasons"/);
 assert.doesNotMatch(html,/<textarea[^>]*name="clinicalReasons"/);
});
check('editable fields cover the supplied format, decimals and actual timestamp independently of milestone date',()=>{
 const fields=J('CARE_RULES.FIELDS.map(([key])=>key)');
 for(const key of ['aimDate','aimOutcome','aimFunction','symptoms','plan','actions','treatment','procedures','educationCounselling','resolvedSymptoms','newComplaints','adherence','anthropometry','actionStatus','nextSteps','clinicalReasons','labsStatus','recoveryNeeds','externalDelays','estimatedDischargeDate'])assert.ok(fields.includes(key),key);
 assert.match(run(`field('Synthetic decimal','heightCm','number',{value:'164.5'})`),/step="any"/);
 assert.match(run(`field('Synthetic office confirmation','officeConfirmed','checkbox',{required:true})`),/required/);
 const schedule=J(`PDCAX.schedule(DB.db.patients[0]).map(x=>x.day)`);assert.deepEqual(schedule,[30,60,90,120,150,180,210,240,270,300,330,360]);
});
check('identity matching is scoped; name / shared phone matches are human-review prompts only',()=>{
 assert.equal(J(`PMI.look(DB.db,'SYNTHETIC-HIDDEN-ID')`).matches.length,0);
 const match=J(`PMI.look(DB.db,'SYNTHETIC-NATIONAL-ID-ONE')`);assert.equal(match.matches.length,1);assert.equal(match.level,'national-id');
 assert.match(J(`PMI.verdict(PMI.look(DB.db,'Synthetic patient'))`).body,/name is not an identifier/);
 run(`DB.db.patients[0].phone='+1-202-555-0111';`);
 assert.match(J(`PMI.verdict(PMI.look(DB.db,'+1-202-555-0111'))`).body,/Families often share a phone/);
 assert.equal(run('DB.db.patients.length'),2);
});
check('prior-cycle support, legacy PDCA and summary notes remain visible without satisfying current slots',()=>{
 run(`DB.db.careCycles=[{id:'synthetic-prior',patientId:'synthetic-p',startedAt:'2027-01-01',dischargedAt:'2027-06-30',status:'discharged',snapshot:{summaryNotes:'Synthetic previous cycle summary',clinical:{chiefComplaints:'Synthetic old symptoms'},carePlan:{needs:'Synthetic prior support need',interventions:'Synthetic prior support'}}}];
  DB.db.support=[{id:'synthetic-support',patientId:'synthetic-p',cycleId:'synthetic-prior',date:'2027-03-01',type:'Synthetic historical support'}];
  DB.db.pdcas=[{id:'synthetic-legacy',patientId:'synthetic-p',cycleId:'synthetic-prior',kind:'review',dueDay:30,status:'closed',note:'Synthetic previous legacy PDCA'}];
  DB.db.visits=[{id:'synthetic-old-visit',patientId:'synthetic-p',cycleId:'synthetic-prior',date:'2027-03-01',notes:'Synthetic caregiver previous note'}];`);
 const html=run('CARE_REVIEW.history(AUTH.user,DB.db.patients[0],{priorOnly:true})');for(const phrase of ['Synthetic previous cycle summary','Synthetic historical support','Synthetic previous legacy PDCA','Synthetic caregiver previous note'])assert.ok(html.includes(phrase),phrase);
 assert.equal(run('PDCAX.schedule(DB.db.patients[0]).some(x=>x.completed)'),false);assert.equal(run('PAT.lastVisit(DB.db.patients[0])'),null);
 assert.match(run(`formEditor('home_visit','synthetic-p')`),/Home Visit #1/,'new-cycle home-visit cadence must not inherit previous visits');
});
check('overlapping and undated visits are not incorrectly attributed to a cycle history',()=>{
 const oldCycles=run('JSON.stringify(DB.db.careCycles)'),oldVisits=run('JSON.stringify(DB.db.visits)');
 run(`DB.db.careCycles=[{id:'synthetic-overlap-a',patientId:'synthetic-p',startedAt:'2027-01-01',dischargedAt:'2027-12-31'},
  {id:'synthetic-overlap-b',patientId:'synthetic-p',startedAt:'2027-06-01',dischargedAt:'2028-01-01'}];
  DB.db.visits=[{id:'ambiguous',patientId:'synthetic-p',date:'2027-07-01',notes:'Synthetic ambiguous visit'},
    {id:'undated',patientId:'synthetic-p',notes:'Synthetic undated visit'},
    {id:'assigned',patientId:'synthetic-p',cycleId:'synthetic-overlap-a',notes:'Synthetic explicitly linked visit'}];`);
 const html=run('CARE_REVIEW.history(AUTH.user,DB.db.patients[0])');assert(!html.includes('Synthetic ambiguous visit'));assert(!html.includes('Synthetic undated visit'));assert(html.includes('Synthetic explicitly linked visit'));
 ctx.__oldCycles=oldCycles;ctx.__oldVisits=oldVisits;run('DB.db.careCycles=JSON.parse(__oldCycles);DB.db.visits=JSON.parse(__oldVisits)');
});
check('revision exports use the selected immutable snapshot, not the latest mutable patient diagnosis',()=>{
 run(`DB.db.careReviews=[{id:'synthetic-review',patientId:'synthetic-p',cycleId:'synthetic-cycle',evaluatedAt:'2028-06-30T10:23:00.000Z',programmeDay:120,policyDays:120,status:'draft',version:2,
  fields:{...CARE_REVIEW.data('synthetic-p').fields,diagnoses:'Synthetic latest evaluation diagnosis',aimOutcome:'Synthetic actual measurable outcome'}}];
  DB.db.careReviewRevisions=[{id:'synthetic-revision-1',reviewId:'synthetic-review',patientId:'synthetic-p',cycleId:'synthetic-cycle',version:1,event:'created',status:'draft',at:'2028-06-30T10:24:00Z',by:'synthetic-cg',fields:CARE_RULES.cleanFields({diagnoses:'Synthetic exact first diagnosis'}),
   reportSnapshot:{id:'synthetic-review',patientId:'synthetic-p',cycleId:'synthetic-cycle',version:1,status:'draft',evaluatedAt:'2028-06-30T10:23:00.000Z',programmeDay:120}}];
  DB.db.patients[0].clinical.diagnosis='Synthetic later master diagnosis';`);
 const latest=J(`CARE_REVIEW.data('synthetic-p')`);assert.equal(latest.fields.diagnoses,'Synthetic latest evaluation diagnosis');
 run(`CARE_REVIEW.openReport('synthetic-review','synthetic-revision-1')`);
 const retained=nodes[nodes.length-1].innerHTML;
 assert.match(retained,/Synthetic exact first diagnosis/);assert.equal(retained.includes('Synthetic later master diagnosis'),false);assert.equal(retained.includes('Synthetic latest evaluation diagnosis'),false);
 run(`closeModal(true)`);
});
function unzipStored(input){const b=Buffer.from(input),out={};let i=0;while(b.readUInt32LE(i)===0x04034b50){assert.equal(b.readUInt16LE(i+8),0);const size=b.readUInt32LE(i+18),n=b.readUInt16LE(i+26),e=b.readUInt16LE(i+28),start=i+30+n+e;out[b.toString('utf8',i+30,i+30+n)]=b.toString('utf8',start,start+size);i=start+size;}assert.equal(b.readUInt32LE(i),0x02014b50);return out;}
check('Word is an actual OOXML document with two-spread core / two columns, all recorded fields and timestamp',()=>{
 const bytes=run(`CARE_REVIEW.wordBytes(CARE_REVIEW.data('synthetic-p'))`),zip=unzipStored(bytes);
 for(const name of ['[Content_Types].xml','_rels/.rels','word/document.xml','word/styles.xml','word/_rels/document.xml.rels'])assert.ok(zip[name],name);
 const xml=zip['word/document.xml'];assert.equal((xml.match(/<w:tbl>/g)||[]).length,2);assert.equal((xml.match(/w:type="page"/g)||[]).length,1);
 assert.equal((xml.match(/<w:gridCol /g)||[]).length,4);assert.match(xml,/Synthetic latest evaluation diagnosis/);assert.match(xml,/2028-06-30T10:23:00.000Z/);assert.match(xml,/Actual evaluation/);
 assert.equal((xml.match(/LOMAMO FOUNDATION KENYA/g)||[]).length,2);assert.match(xml,/CONFIDENTIAL CLINICAL DOCUMENT/);
 assert.match(xml,/Synthetic patient &lt;script&gt;/);assert.match(xml,/Treatment \/ interventions AND indications/);assert.match(xml,/Next steps AND durations/);
 assert.match(zip['[Content_Types].xml'],/wordprocessingml.document.main\+xml/);
 const discharge=unzipStored(run(`CARE_REVIEW.wordBytes(CARE_REVIEW.data('synthetic-p',{mode:'discharge'}))`));assert.match(discharge['word/document.xml'],/physical signatures/);assert.match(discharge['word/document.xml'],/do not prove physical signatures/);
});
check('cohort figures retain prior-cycle enrollment/discharge and never treat paper verification as enrollment',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-report-mcm',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-cohort',countyId:'kisumu',areaId:'ombeyi',status:'active',careCycleId:'synthetic-cohort-new',intake:'2028-07-10',assessmentDate:'2028-07-09',household:{orphansSupported:9}},
   {id:'synthetic-pending',countyId:'kisumu',areaId:'ombeyi',status:'awaiting_verification',intake:'2028-06-19',verifiedAt:'2028-06-20'}];
  DB.db.careCycles=[{id:'synthetic-cohort-old',patientId:'synthetic-cohort',startedAt:'2028-06-01',dischargedAt:'2028-06-30',snapshot:{assessmentDate:'2028-05-31',household:{orphansSupported:2}}},
   {id:'synthetic-cohort-new',patientId:'synthetic-cohort',startedAt:'2028-07-10',dischargedAt:'',snapshot:{assessmentDate:'2028-07-09'}}];
  DB.db.careReferrals=[{id:'synthetic-cohort-referral',patientId:'synthetic-cohort',evaluatedAt:'2028-07-09T10:00:00Z'}];`);
 const report=(start,end)=>JSON.parse(r(`JSON.stringify(REPORTS.patientFigures(AUTH.user,{period:{start:new Date('${start}T00:00:00+03:00'),end:new Date('${end}T23:59:59+03:00')}}))`));
 const june=report('2028-06-01','2028-06-30');assert.equal(june.enrolledPeriod.length,1);assert.equal(june.dischargedPeriod.length,1);assert.equal(june.active.length,0);assert.equal(june.opening.length,0);assert.equal(june.closingCalc,0);assert.equal(june.approved.length,1);
 const july=report('2028-07-01','2028-07-31');assert.equal(july.enrolledPeriod.length,1);assert.equal(july.dischargedPeriod.length,0);assert.equal(july.active.length,1);assert.equal(july.newAssessed.length,1);assert.equal(july.newAssessed[0].assessmentId,'synthetic-cohort-referral');assert.equal(july.closingCalc,july.active.length);
 assert.equal(r(`CARE_RULES.days({status:'discharged',intake:'2028-06-01',discharge:'2028-06-30'},'2028-06-10')`),9,'cutoff cannot include later discharged days');
 const may=report('2028-05-01','2028-05-31');assert.equal(may.newAssessed.length,1,'initial assessment remains in its own historical period');
 const midJune=report('2028-06-01','2028-06-15');assert.equal(midJune.orphans,2,'historic active cycle uses its retained household snapshot');
});
check('cutoff visit / overdue figures exclude future visits and inspect the cycle active at that cutoff',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-cutoff-mcm',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-cutoff',name:'Synthetic cutoff patient',countyId:'kisumu',areaId:'ombeyi',status:'active',careCycleId:'synthetic-cutoff-new',intake:'2028-07-10'}];
  DB.db.careCycles=[{id:'synthetic-cutoff-old',patientId:'synthetic-cutoff',startedAt:'2028-05-01',dischargedAt:'2028-06-30'},
   {id:'synthetic-cutoff-new',patientId:'synthetic-cutoff',startedAt:'2028-07-10'}];
  DB.db.visits=[{id:'synthetic-cutoff-future',patientId:'synthetic-cutoff',cycleId:'synthetic-cutoff-new',date:'2028-08-12'},
   {id:'synthetic-cutoff-latest',patientId:'synthetic-cutoff',cycleId:'synthetic-cutoff-new',date:'2028-07-10'},
   {id:'synthetic-old-future',patientId:'synthetic-cutoff',cycleId:'synthetic-cutoff-old',date:'2028-06-20'},
   {id:'synthetic-old-latest',patientId:'synthetic-cutoff',cycleId:'synthetic-cutoff-old',date:'2028-05-20'}];`);
 assert.equal(r(`REPORTS.patientDays(AUTH.user,{cutoff:'2028-08-10'}).rows[0].lastVisit.id`),'synthetic-cutoff-latest');
 const historical=JSON.parse(r(`JSON.stringify(REPORTS.patientFigures(AUTH.user,{period:{start:new Date('2028-06-01T00:00:00+03:00'),end:new Date('2028-06-15T23:59:59+03:00')}}))`));
 assert.equal(historical.overdue.length,1);assert.equal(historical.overdue[0].careCycleId,'synthetic-cutoff-old');
 const current=JSON.parse(r(`JSON.stringify(REPORTS.patientFigures(AUTH.user,{period:{start:new Date('2028-08-01T00:00:00+03:00'),end:new Date('2028-08-10T23:59:59+03:00')}}))`));assert.equal(current.overdue.length,1);
 r(`DB.db.visits=DB.db.visits.filter(v=>v.cycleId!=='synthetic-cutoff-new'||v.id==='synthetic-cutoff-future');`);
 assert.equal(r(`REPORTS.patientDays(AUTH.user,{cutoff:'2028-08-10'}).rows[0].lastVisit`),undefined,'a future-only visit is not a completed visit at cutoff');
});
check('paper verification never invents discharge facts or overwrites a later cycle',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-verifier',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-paper',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2028-06-01',careCycleId:'synthetic-paper-new',clinical:{weightKg:50}}];
  DB.db.formRecords=[{id:'synthetic-paper-current',kind:'discharge',patientId:'synthetic-paper',cycleId:'synthetic-paper-new',status:'submitted',enteredBy:'synthetic-other-author',visitDate:'2028-06-30',data:{}},
   {id:'synthetic-paper-old',kind:'discharge',patientId:'synthetic-paper',cycleId:'synthetic-paper-old-cycle',status:'submitted',enteredBy:'synthetic-other-author',visitDate:'2027-06-30',data:{weightKg:'1',believer:'Yes',orphansPrevented:'12'}}];`);
 assert.equal(r(`FORMSX.verify(AUTH.user,'synthetic-paper-current').ok`),true);
 const facts=JSON.parse(r('JSON.stringify(DB.db.patients[0].dischargeProtocol)'));
 for(const k of ['shaActive','shaLastPaymentDate','believer','convertedDuringLomamo','completedCycle','repeatPatient','otherProgramsDetail'])assert.equal(facts[k],'',k);
 assert.equal(facts.orphansPrevented,null);assert.equal(facts.daysInProgram,null);
 assert.equal(r(`FORMSX.verify(AUTH.user,'synthetic-paper-old').ok`),true);assert.equal(r('DB.db.patients[0].clinical.weightKg'),50);assert.equal(r('DB.db.patients[0].dischargeProtocol.believer'),'');
});
check('paper measurements stay on their source without inferred baseline or current BMI',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-verifier',username:'mcm.kisumu',name:'Synthetic verifier',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-measure-p',name:'Synthetic patient',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2028-01-01',careCycleId:'synthetic-cycle',heightCm:165,clinical:{weightKg:50,heightCm:160,bmi:19.5}},
    {id:'synthetic-measure-empty',name:'Synthetic empty patient',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2028-01-01',careCycleId:'synthetic-cycle-empty'}];
  DB.db.formRecords=[{id:'synthetic-measure-form',kind:'home_visit',patientId:'synthetic-measure-p',cycleId:'synthetic-cycle',status:'submitted',enteredBy:'synthetic-other',visitDate:'2028-02-01',data:{weightKg:'20'}},
    {id:'synthetic-measure-form-2',kind:'home_visit',patientId:'synthetic-measure-empty',cycleId:'synthetic-cycle-empty',status:'submitted',enteredBy:'synthetic-other',visitDate:'2028-02-01',data:{weightKg:'12',heightCm:'95',bmi:'13.3'}}];`);
 const before=r('JSON.stringify(DB.db.patients[0].clinical)');
 assert.equal(r(`FORMSX.verify(AUTH.user,'synthetic-measure-form').ok`),true);
 assert.equal(r('JSON.stringify(DB.db.patients[0].clinical)'),before,'verification cannot combine a source weight with a stale height or replace current fields');
 assert.equal(r('DB.db.patients[0].baselineWeightKg'),undefined);
 assert.equal(r(`DB.db.formRecords.find(x=>x.id==='synthetic-measure-form').data.weightKg`),'20');
 assert.equal(r(`FORMSX.verify(AUTH.user,'synthetic-measure-form-2').ok`),true);
 assert.equal(r('DB.db.patients[1].clinical'),undefined);assert.equal(r('DB.db.patients[1].baselineWeightKg'),undefined);
 assert.equal(r(`DB.db.formRecords.find(x=>x.id==='synthetic-measure-form-2').data.bmi`),'13.3','recorded source value retained');
 const html=r(`formEditor('home_visit','synthetic-measure-p',null)`);
 assert.match(html,/No automatic calculation or classification/);assert.match(html,/does not establish a clinical schedule/);
 assert.match(html,/id="ff_heightCm"[^>]*value=""/);assert.match(html,/id="ff_bmi"[^>]*value=""/);
 assert.doesNotMatch(html,/Weight check is DUE|Auto-calculates|Baseline height \(cm, for live BMI\)|Multivitamins follow a 7-day cycle/);
 assert.match(html,/Older dates may have been calculated automatically/);
 assert.match(html,/Legacy options are not validated treatment guidance/);
 const source=r(`formDataFrom({get:k=>({kind:'home_visit',atHome:'Yes',weightKg:'50',heightCm:'160',bmi:'21.2'}[k]??''),getAll:()=>[]})`);
 assert.equal(source.bmi,'21.2','form reader preserves a source BMI instead of recalculating it');
 const noBmi=r(`formDataFrom({get:k=>({kind:'home_visit',atHome:'Yes',weightKg:'50',heightCm:'160'}[k]??''),getAll:()=>[]})`);
 assert.equal(noBmi.bmi,'','weight and height do not silently manufacture BMI');
 assert.ok(r(`FORMSX.validate('home_visit',{atHome:'Yes',bmi:'Infinity'}).errors.some(e=>/BMI recorded/.test(e))`));
 const {run:eventRun}=makeCtx({setTimeout:()=>0,clearTimeout(){},document:{handlers:{},addEventListener(type,fn){if(new Error().stack.includes('forms.js:'))(this.handlers[type]??=[]).push(fn)},querySelector(){return null},querySelectorAll(){return[]},createElement(){return{}},body:{appendChild(){}},documentElement:{setAttribute(){},style:{setProperty(){}}}}});
 assert.equal(eventRun(`(document.handlers.input||[]).length`),1,'exercise the form input listener');
 assert.equal(eventRun(`(()=>{const form={elements:{kind:{value:'home_visit'},patientId:{value:'p'},visitDate:{value:'2028-01-01'},multivitaminDate:{value:'2028-01-01'},multivitaminExpectedUntil:{value:'2028-01-19'}},querySelectorAll:()=>[],querySelector:()=>null}; const e={target:{closest:()=>form}}; document.handlers.input.forEach(f=>f(e)); return form.elements.multivitaminExpectedUntil.value;})()`),'2028-01-19','editing must not replace recorded course end with an inferred seven-day date');
});
check('new / legacy paper drafts bind their actual source date on submission and cannot relink retained forms',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();DB.db.users=[{id:'synthetic-paper-author',name:'Synthetic paper author',roleId:'caregiver',countyId:'kisumu',areaIds:['ombeyi'],status:'active'},
  {id:'synthetic-paper-verifier',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active'}];AUTH.user=DB.db.users[0];
  DB.db.patients=[{id:'synthetic-draft-patient',name:'Synthetic paper patient',countyId:'kisumu',areaId:'ombeyi',caregiverId:'synthetic-paper-author',status:'active',intake:'2028-06-01',careCycleId:'synthetic-draft-current',clinical:{weightKg:50}}];
  DB.db.careCycles=[{id:'synthetic-draft-prior',patientId:'synthetic-draft-patient',startedAt:'2027-01-01',dischargedAt:'2027-06-30'},
   {id:'synthetic-draft-current',patientId:'synthetic-draft-patient',startedAt:'2028-06-01'}];
  globalThis.__paperData={visitDate:'2027-03-01',caregiverName:'Synthetic paper author',foodBagLeft:'No food bag left',atHome:'Yes',conditionToday:'Synthetic recorded condition',caregiverRecommendation:'Synthetic documented follow-up',weightKg:'12'};
  globalThis.__paperDraft=FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-draft-patient',data:__paperData});`);
 assert.equal(r('__paperDraft.ok'),true);assert.equal(r('__paperDraft.rec.cycleId'),'synthetic-draft-prior');
 assert.equal(r(`FORMSX.submit(AUTH.user,{kind:'home_visit',id:__paperDraft.rec.id,patientId:'synthetic-draft-patient',data:__paperData}).ok`),true);
 assert.equal(r(`FORMSX.verify(DB.db.users[1],__paperDraft.rec.id).ok`),true);assert.equal(r('DB.db.patients[0].clinical.weightKg'),50);
 r(`DB.db.formRecords.push({id:'synthetic-legacy-draft',kind:'home_visit',patientId:'synthetic-draft-patient',status:'draft',enteredBy:AUTH.user.id});__paperData.visitDate='2027-04-01';`);
 assert.equal(r(`FORMSX.submit(AUTH.user,{kind:'home_visit',id:'synthetic-legacy-draft',patientId:'synthetic-draft-patient',data:__paperData}).rec.cycleId`),'synthetic-draft-prior');
 assert.equal(r(`FORMSX.verify(DB.db.users[1],'synthetic-legacy-draft').ok`),true);assert.equal(r('DB.db.patients[0].clinical.weightKg'),50);
 r(`__paperData.visitDate='2028-06-02';globalThis.__correctedDraft=FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-draft-patient',data:__paperData});__paperData.visitDate='2027-05-01';`);
 assert.equal(r('__correctedDraft.rec.cycleId'),'synthetic-draft-current');
 assert.equal(r(`FORMSX.submit(AUTH.user,{kind:'home_visit',id:__correctedDraft.rec.id,patientId:'synthetic-draft-patient',data:__paperData}).rec.cycleId`),'synthetic-draft-prior','correcting a draft date cannot keep its stale new-cycle attribution');
 const before=r('JSON.stringify(DB.db.formRecords)');
 for(const method of ['saveDraft','submit']){
  assert.equal(r(`FORMSX.${method}(AUTH.user,{kind:'home_visit',id:__correctedDraft.rec.id,patientId:'synthetic-draft-patient',data:__paperData}).ok`),false,'submitted source cannot be rewritten');
  assert.equal(r(`FORMSX.${method}(AUTH.user,{kind:'hospital_outpatient',id:__correctedDraft.rec.id,patientId:'synthetic-draft-patient',data:__paperData}).ok`),false,'record cannot change form type');
 }
 assert.equal(r('JSON.stringify(DB.db.formRecords)'),before);
});
check('live hardcopy / partner desks cannot seed fabricated source packets, enrollment or specialist concurrence',()=>{
 run(`DB.db.meta={schema:6,label:'Hosted production fixture'};DB.db.patients.forEach(p=>delete p.demo);DB.db.hardcopyBatches=[];DB.db.intlPdcaDossiers=[];DB.db.handoverPackets=[];DB.db.cccReferrals=[];
  DISCHARGE_HARDCOPY.ensureStore();HANDOVER_PARTNERS.ensureStore();`);
 assert.equal(run('DB.db.hardcopyBatches.length'),0);assert.equal(run('DB.db.intlPdcaDossiers.length'),0);assert.equal(run('DB.db.handoverPackets.length'),0);assert.equal(run('DB.db.patients.some(p=>p.dischargeAdvisory)'),false);
 const p=J(`(()=>{const p={id:'synthetic-fd',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2028-03-02'};PAT_DISCHARGE.captureReferralFromForm(p,{get:()=>''},AUTH.user);return p;})()`);
 assert.equal(p.dischargeReferral,undefined);assert.equal(p.dischargeProtocol,undefined);
 const form=run('PAT_DISCHARGE.referralFieldsHTML(DB.db.patients[0])');assert.equal(form.includes('value="Signed on physical hard copy'),false);assert.equal(form.includes('value="JOOTRH Specialist'),false);
});
check('backup includes clinical parents / child sources, rejects orphan revisions and never activates a hosted restore',()=>{
 run(`DB.db.supportIssues=[];DB.db.clinicalRx=[];DB.db.omahaPlans=[];DB.db.formRecords=[];DB.db.programAdmissions=[];DB.db.careEvidence=[];DB.db.careReferrals=[];DB.db.intlPdcaDossiers=[];
  const b=BACKUP.create(AUTH.user,'Synthetic clinical backup');globalThis.__clinicalBackupId=b.id;`);
 const b=J('DB.db.backups[0]');
 for(const key of ['careCycles','careReferrals','careEvidence','programAdmissions','careReviews','careReviewRevisions','intlPdcaDossiers','support','supportIssues','clinicalRx','formRecords'])assert.equal(typeof b.counts[key],'number',key);
 assert.equal(run('BACKUP.validate(AUTH.user,__clinicalBackupId).ok'),true);
 run(`const cb=DB.db.backups.find(b=>b.id===__clinicalBackupId),copy=JSON.parse(cb.payload);copy.careReviewRevisions[0].reviewId='synthetic-missing-parent';cb.payload=JSON.stringify(copy);cb.digest=fnv1a(cb.payload);`);
 assert.equal(run('BACKUP.validate(AUTH.user,__clinicalBackupId).ok'),false);
 const before=run('JSON.stringify(DB.db.patients)');run(`SYNC.storeToken('synthetic-hosted-session');`);
 assert.equal(run(`BACKUP.activate(AUTH.user,'synthetic-no-approval').ok`),false);assert.equal(run('JSON.stringify(DB.db.patients)'),before);
});
check('Chief default role stays nonclinical; the existing audited target-account lens retains scoped read access',()=>{
 run(`AUTH.user={id:'synthetic-chief',username:'chief.admin',roleId:'chief',countyId:'kisumu'};`);
 assert.equal(run('CARE_WORKFLOW.canSee(AUTH.user,DB.db.patients[0])'),false);assert.equal(run(`CARE_REVIEW.data('synthetic-p')`),null);
 assert.equal(run(`CARE_WORKFLOW.run(DB.db,AUTH.user,'enrol_fresh',{patientId:'synthetic-p',officeConfirmed:true}).code`),'clinical_scope_denied');
 assert.equal(run('CARE_WORKFLOW.writer(AUTH.user,DB.db.patients[0],{},DB.db)'),false);
 run(`AUTH.user=DB.db.users.find(u=>u.id==='synthetic-mcm');`);assert.ok(run(`CARE_REVIEW.data('synthetic-p')`));
});
check('home visit forms use the existing clinical scope for field staff and the lead case manager',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();
  DB.db.patients=[{id:'synthetic-kisumu',name:'Synthetic patient',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2028-01-01'},
   {id:'synthetic-homabay',name:'Synthetic patient two',countyId:'homabay',areaId:'makongeni',status:'active',intake:'2028-01-01'},
   {id:'synthetic-other',name:'Synthetic patient three',countyId:'other',areaId:'other-area',status:'active',intake:'2028-01-01'}];
  globalThis.__visit={visitDate:'2028-02-01',caregiverName:'Synthetic author',foodBagLeft:'No food bag left',atHome:'Yes',conditionToday:'Synthetic condition',caregiverRecommendation:'Synthetic follow-up'};`);
 /* A `chw` seat carries a volunteer registration now (item 10): the role label
    alone no longer authorises a form. The other two roles are staff seats and
    are unaffected by that gate. */
 for(const role of ['caregiver','chw','mcm']){
  r(`AUTH.user={id:'synthetic-${role}',username:'synthetic.${role}',roleId:'${role}',countyId:'kisumu',areaIds:['ombeyi'],status:'active',
    ${role==='chw'?"volunteer:{kind:'chw',areas:['ombeyi'],status:'active',registeredBy:'synthetic-coordinator',registeredAt:'2027-12-01'},":''}};`);
  assert.equal(r(`FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-kisumu',data:__visit}).ok`),true,role+' draft');
  assert.equal(r(`FORMSX.submit(AUTH.user,{kind:'home_visit',patientId:'synthetic-kisumu',data:{...__visit,visitDate:'2028-02-0${role==='caregiver'?2:role==='chw'?3:4}'}}).ok`),true,role+' submission');
  assert.equal(r(`FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-homabay',data:__visit}).ok`),false,role+' outside county');
 }
 /* The label alone is not authority: the same seat without a registration
    cannot enter the visit at all. */
 r(`AUTH.user={id:'synthetic-chw-unregistered',username:'synthetic.chw.unregistered',roleId:'chw',countyId:'kisumu',areaIds:['ombeyi'],status:'active'};`);
 assert.equal(r(`FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-kisumu',data:__visit}).ok`),false,'unregistered volunteer');
 r(`AUTH.user={id:'synthetic-lead',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',status:'active'};`);
 r(`globalThis.__leadDraft=FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-homabay',data:__visit});`);
 assert.equal(r('__leadDraft.ok'),true,'lead MCM existing clinical reach includes Homa Bay');
 assert.equal(r(`FORMSX.submit(AUTH.user,{kind:'home_visit',id:__leadDraft.rec.id,patientId:'synthetic-homabay',data:__visit}).ok`),true,'lead MCM can submit in existing clinical reach');
 assert.equal(r(`FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-other',data:__visit}).ok`),false,'no unrestricted national access');
 r(`AUTH.user.permOverrides={deny:['form.create']};`);
 assert.equal(r(`FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:'synthetic-homabay',data:__visit}).ok`),false,'explicit account denial is respected');
});
check('public health review is scoped, suppressed, read-only and never claims official reporting',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();DB.db.patients=Array.from({length:6},(_,i)=>({id:'synthetic-surv-'+i,name:'Synthetic sensitive name '+i,countyId:'kisumu',areaId:'ombeyi'}));
  DB.db.patients.push({id:'synthetic-surv-homa',name:'Synthetic hidden name',countyId:'homabay',areaId:'makongeni'}, {id:'synthetic-surv-outside',countyId:'other',areaId:'elsewhere'});
  DB.db.patientConditions=DB.db.patients.slice(0,6).map((p,i)=>({id:'synthetic-malaria-'+i,patientId:p.id,key:'malaria',status:i===0?'historical':'suspected'}));
  DB.db.patientConditions.push({id:'synthetic-duplicate',patientId:'synthetic-surv-0',key:'malaria',status:'confirmed'},
    {id:'synthetic-tb-1',patientId:'synthetic-surv-0',key:'tb',status:'suspected'},
    {id:'synthetic-tb-2',patientId:'synthetic-surv-0',key:'hiv_tb',status:'confirmed'},
    {id:'synthetic-homa',patientId:'synthetic-surv-homa',key:'diarrhoea',status:'suspected'},
    {id:'synthetic-outside',patientId:'synthetic-surv-outside',key:'tb',status:'confirmed'});
  DB.db.supportIssues=[{id:'synthetic-net',patientId:'synthetic-surv-0',item:'Mosquito net'},
    {id:'synthetic-net-duplicate',patientId:'synthetic-surv-0',item:'Mosquito net'},
    {id:'synthetic-net-hidden',patientId:'synthetic-surv-homa',item:'Mosquito net'},
    {id:'synthetic-not-net',patientId:'synthetic-surv-1',item:'Foodbag'}];
  AUTH.user={id:'synthetic-mcm-surv',username:'ordinary.mcm',roleId:'mcm',countyId:'kisumu',status:'active'};`);
 let s=JSON.parse(r('JSON.stringify(COND.surveillanceSnapshot(AUTH.user))'));
 assert.equal(s.allowed,true);assert.equal(s.rows.find(x=>x.key==='malaria').display,'6');
 assert.equal(s.rows.find(x=>x.key==='tb').display,'Fewer than 5');
 assert.equal(s.rows.find(x=>x.key==='diarrhoea').display,'No recorded entries');
 assert.equal(s.nets.display,'Fewer than 5');
 assert.deepEqual(Object.keys(s.nets),['display'],'no suppressed underlying count is exposed');
 assert.doesNotMatch(JSON.stringify(s),/synthetic-surv-|Synthetic sensitive name/);
 let html=r(`BMI_CLINICAL.renderMcmConsole(AUTH.user,{tab:'surveillance'})`);
 assert.match(html,/Not a statutory report/);assert.match(html,/not new or confirmed cases/);assert.match(html,/does not notify any authority/);
 assert.match(html,/not verified net distribution/);assert.match(html,/current household access/);
 assert.match(html,/Suppression alone does not guarantee confidentiality/);
 assert.doesNotMatch(html,/Synthetic sensitive name|synthetic-surv-/);
 r(`for(let i=1;i<5;i++) DB.db.supportIssues.push({id:'synthetic-net-'+i,patientId:'synthetic-surv-'+i,item:'Mosquito net'});`);
 assert.equal(r(`COND.surveillanceSnapshot(AUTH.user).nets.display`),'5');
 r(`AUTH.user.username='mcm.kisumu';`);
 s=JSON.parse(r('JSON.stringify(COND.surveillanceSnapshot(AUTH.user))'));
 assert.equal(s.rows.find(x=>x.key==='diarrhoea').display,'Fewer than 5','lead scope includes Homa Bay');
 r(`AUTH.user.permOverrides={deny:['condition.sensitive']};`);
 assert.equal(r(`COND.surveillanceSnapshot(AUTH.user).rows.find(x=>x.key==='tb').display`),'Restricted');
 r(`AUTH.user.status='inactive';`);assert.equal(r(`COND.surveillanceSnapshot(AUTH.user).allowed`),false);
 r(`AUTH.user={id:'synthetic-cg',roleId:'caregiver',countyId:'kisumu',areaIds:['ombeyi'],status:'active'};`);
 assert.equal(r(`COND.surveillanceSnapshot(AUTH.user).allowed`),false);
});
check('clinical and partner homes do not claim unverified privacy or recovery guarantees',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-active',countyId:'kisumu',areaId:'ombeyi',status:'active'},
  {id:'synthetic-discharged',countyId:'kisumu',areaId:'ombeyi',status:'discharged'}];
  AUTH.user={id:'synthetic-partner',roleId:'gov.partner',countyId:'kisumu',status:'active'};`);
 const gov=r(`govPartnerHome(AUTH.user).join('')`);
 assert.match(gov,/Patients recorded active/);assert.match(gov,/Patients recorded discharged/);
 assert.match(gov,/Small-cell suppression alone does not prevent inference/);
 assert.doesNotMatch(gov,/full compliance|Zero PII|Healthy graduations|active households/i);
 assert.match(r(`cccClinicianHome({id:'synthetic-ccc',roleId:'ccc',countyId:'kisumu'},{}).join('')`),/Hosted sensitive-field isolation unverified/);
 assert.match(r(`intlMedicalHome({id:'synthetic-intl',roleId:'intl.medical',countyId:'kisumu'},{}).join('')`),/Hosted sensitive-field isolation unverified/);
});
check('condition chart omits suppressed bars and escapes legacy measurement text',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();APPX.params={};
  AUTH.user={id:'synthetic-condition-mcm',username:'ordinary.mcm',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=Array.from({length:6},(_,i)=>({id:'synthetic-condition-'+i,code:'SYN-'+i,name:'Synthetic patient '+i,countyId:'kisumu',areaId:'ombeyi',status:'active'}));
  DB.db.patientConditions=DB.db.patients.map((p,i)=>({id:'synthetic-malaria-'+i,patientId:p.id,key:'malaria',label:'Synthetic malaria',status:'suspected',details:i===0?{bmi:'<img src=x onerror=alert(1)>',muacCm:'<svg onload=alert(1)>'}:{}}));
  DB.db.patientConditions.push({id:'synthetic-diarrhoea',patientId:'synthetic-condition-0',key:'diarrhoea',label:'Synthetic diarrhoea',status:'suspected'});
  globalThis.capturedChart=null;chartRows=opts=>{capturedChart=opts;return '<div>synthetic chart</div>'};`);
 const html=r('renderConditions(AUTH.user)');
 const rows=JSON.parse(r('JSON.stringify(capturedChart.rows)'));
 assert.deepEqual(rows,[{label:'Synthetic malaria',value:6}]);
 assert.match(html,/Fewer than 5/);assert.match(html,/Suppressed categories are omitted from this chart/);
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.match(html,/&lt;svg onload=alert\(1\)&gt;/);
 assert.doesNotMatch(html,/<img src=x onerror=alert\(1\)>|<svg onload=alert\(1\)>/);
 assert.match(html,/do not establish hosted sensitive-field isolation/);
});
check('clinical console preserves existing notes and pauses SOAP entry until server privacy is ready',()=>{
 const {run:r,ctx:c}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-soap-author',username:'mcm.kisumu',name:'Synthetic clinician',roleId:'mcm',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-soap-p',name:'Synthetic patient',code:'SYN-SOAP',countyId:'kisumu',areaId:'ombeyi',status:'active',clinical:{weightKg:43,heightCm:150,bmi:19.1,bp:'110/70'}}];
  DB.db.mcmNotes=[{id:'synthetic-existing',patientId:'synthetic-soap-p',countyId:'kisumu',subjective:'Existing retained note'}];
  DB.save=()=>{};render=()=>{};INK_PAD.record=()=>undefined;`);
 const before=r('JSON.stringify(DB.db.mcmNotes)');
 const html=r(`BMI_CLINICAL.renderMcmConsole(AUTH.user,{tab:'soap'})`);
 assert.match(html,/SOAP privacy safeguard/);assert.match(html,/Hosted note reads are scoped/);assert.match(html,/broader clinical privacy and safe recovery are not yet established/);assert.match(html,/nutrition calculations under review/);
 assert.equal(r('JSON.stringify(DB.db.mcmNotes)'),before,'opening console retains fewer than eight existing notes');
 c.__form={patientId:'synthetic-soap-p',subjective:'Synthetic S',objective:'Synthetic O',assessment:'Synthetic A',plan:'Synthetic P',acuity:'moderate',weightKg:'',heightCm:'',bp:'',spo2:''};
 r(`ACTIONS['mcm-soap-modal']({id:'synthetic-soap-p'});ACTIONS['mcm-soap-save']()`);
 assert.equal(r('JSON.stringify(DB.db.mcmNotes)'),before,'a direct client action cannot bypass the pause');
 assert.equal(r('DB.db.patients[0].clinical.weightKg'),43);assert.equal(r('DB.db.patients[0].clinical.bp'),'110/70');
 r(`DB.db.mcmNotes={unreadable:'synthetic retained value'};BMI_CLINICAL.ensureClinicalStore();`);
 assert.equal(r(`DB.db.mcmNotes.unreadable`),'synthetic retained value','invalid storage is not replaced');
});
check('workspace draft shortcuts retain visit and report drafts without inventing clinical data',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',roleId:'caregiver',countyId:'kisumu',areaIds:['ombeyi'],status:'active'};
   DB.db.patients=[{id:'synthetic-p',name:'Synthetic patient',countyId:'kisumu',areaId:'ombeyi',status:'active'}];
   DB.db.visits=[];
   DB.db.workspaceDrafts=['visit','request','report'].map((kind,i)=>({id:'synthetic-draft-'+i,kind,ownerId:'synthetic-owner',status:'draft',countyId:'kisumu',dept:'ministry',title:'Synthetic draft',summary:'Synthetic notes',payload:{patientId:'synthetic-p'}}));
   DB.db.workspaceDrafts.push({id:'synthetic-other',kind:'message',ownerId:'synthetic-other-owner',status:'draft',countyId:'kisumu',dept:'ministry',title:'Other draft',payload:{thread:'global:all',text:'Synthetic message'}});
   DB.db.drafts={'synthetic-other-owner:home_visit':{form:'home_visit',values:{notes:'keep'}}};
   DB.save=()=>{};render=()=>{}; globalThis.__sendCount=0;MESSAGING.send=()=>{__sendCount++;return {id:'synthetic-message'}};`);
 const before=r('JSON.stringify(DB.db.workspaceDrafts)');
 const html=r('WORKSPACE_DRAFTS.render(AUTH.user)');
 assert.match(html,/not submissions/);assert.doesNotMatch(html,/Sync Visit|Finalise/);
 r(`for(let i=0;i<3;i++) ACTIONS['draft-sync-now']({id:'synthetic-draft-'+i});
   ACTIONS['draft-sync-now']({id:'synthetic-other'});
   ACTIONS['draft-discard-item']({id:'synthetic-other'});
   ACTIONS['draft-discard-item']({id:'formdraft:synthetic-other-owner:home_visit'});`);
 assert.equal(r('DB.db.visits.length'),0);assert.equal(r('JSON.stringify(DB.db.workspaceDrafts)'),before);
 assert.equal(r('__sendCount'),0);assert.equal(r(`DB.db.drafts['synthetic-other-owner:home_visit'].values.notes`),'keep');
 r(`DB.db.workspaceDrafts.push({id:'synthetic-own-message',kind:'message',ownerId:'synthetic-owner',status:'draft',payload:{thread:'global:all',text:'Synthetic message'}});
   ACTIONS['draft-sync-now']({id:'synthetic-own-message'});ACTIONS['draft-sync-now']({id:'synthetic-own-message'});`);
 assert.equal(r('__sendCount'),1);assert.equal(r(`DB.db.workspaceDrafts.find(d=>d.id==='synthetic-own-message').status`),'synced');
});
check('nutrition review never invents missing measurements or unvalidated child classifications',()=>{
 const {run:r,ctx:c}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-cg',roleId:'caregiver',countyId:'kisumu',areaIds:['ombeyi'],status:'active'};
   DB.db.patients=[{id:'synthetic-missing',name:'Synthetic missing values',code:'SYN-MISSING',countyId:'kisumu',areaId:'ombeyi',status:'active',clinical:{}},
     {id:'synthetic-child',name:'Synthetic child',code:'SYN-CHILD',countyId:'kisumu',areaId:'ombeyi',status:'active',age:2,clinical:{weightKg:11,muacCm:12.4}}];
   DB.db.visits=[{id:'synthetic-observation',patientId:'synthetic-child',date:'2028-01-01',weight:10},
     {id:'synthetic-observation-2',patientId:'synthetic-child',date:'2028-02-01',weight:11,muacMm:124}];
   DB.save=()=>{};render=()=>{};`);
 const missing=JSON.parse(r(`JSON.stringify(BMI_CLINICAL.patientBmiInfo(DB.db.patients[0]))`));
 for(const field of ['age','weightKg','heightCm','bmi','muacMm','baselineWeightKg','weightDeltaKg']) assert.equal(missing[field],null,field);
 assert.equal(missing.band.id,'unknown');assert.equal(missing.muacBand.id,'unknown');assert.equal(missing.dueThreeVisitRule,false);
 const child=JSON.parse(r(`JSON.stringify(BMI_CLINICAL.patientBmiInfo(DB.db.patients[1]))`));
 assert.equal(child.weightKg,11);assert.equal(child.heightCm,null);assert.equal(child.bmi,null);assert.equal(child.muacMm,124);assert.equal(child.muacBand.id,'unknown');
 r(`DB.db.patients[1].baselineWeightKg=9;DB.db.patients[1].clinical.baselineMuacMm=110;`);
 const unverified=JSON.parse(r(`JSON.stringify(BMI_CLINICAL.patientBmiInfo(DB.db.patients[1]))`));
 assert.equal(unverified.baselineWeightKg,9);assert.equal(unverified.weightKg,11);
 assert.equal(unverified.baselineMuacMm,110);assert.equal(unverified.muacMm,124);
 assert.equal(unverified.weightDeltaKg,null);assert.equal(unverified.muacDeltaMm,null,'undated, unverified fields do not establish a trend');
 const chart=r(`BMI_CLINICAL.renderPatientGrowthCharts(DB.db.patients[1])`);
 assert.match(chart,/Recorded visit measurements only/);assert.match(chart,/124 mm/);assert.match(chart,/Not recorded/);
 assert.doesNotMatch(chart,/WHO BMI-for-Age Curve|RED Tape|GREEN Tape|SAM|MAM/);
 const board=r(`BMI_CLINICAL.renderBmiBoard(AUTH.user,{q:'SYN-CHILD'})`);
 assert.match(board,/Synthetic child/);assert.doesNotMatch(board,/Synthetic missing values/);assert.match(board,/No malnutrition classification or foodbag is inferred/);
 const before=r(`JSON.stringify(DB.db.patients)`);
 c.__form={patientId:'synthetic-child',weightKg:'40',heightCm:'160'};
 r(`ACTIONS['bmi-record-save']();ACTIONS['bmi-record-modal']({id:'synthetic-child'})`);
 assert.equal(r(`JSON.stringify(DB.db.patients)`),before,'paused shortcut must not modify a record');
 assert.equal(r(`BMI_CLINICAL.classifyPediatricBmi(14,null).id`),'unknown');
 assert.equal(r(`BMI_CLINICAL.classifyMuac(124,2).id`),'unknown');
 assert.match(r(`BMI_CLINICAL.foodBagTag(BMI_CLINICAL.patientBmiInfo(DB.db.patients[1]))`),/Not determined/);
});
check('focal desk separates accessible inpatient and outpatient forms without inferring current admission',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-focal',name:'Synthetic focal',roleId:'liaison',countyId:'kisumu',status:'active'};
  DB.db.patients=[{id:'synthetic-assigned',name:'Synthetic assigned patient',countyId:'kisumu',areaId:'ombeyi'},
    {id:'synthetic-other',name:'Synthetic unassigned patient',countyId:'kisumu',areaId:'ombeyi'}];
  DB.db.requests=[{id:'synthetic-req',patientId:'synthetic-assigned',assignedTo:'synthetic-focal',countyId:'kisumu',status:'assigned',no:'REQ-SYN',reason:'Synthetic',facility:'Synthetic',submittedAt:'2028-01-01'},
    {id:'synthetic-req-other',patientId:'synthetic-other',assignedTo:'other-focal',countyId:'kisumu',status:'assigned',no:'REQ-OTHER',reason:'Synthetic',facility:'Synthetic',submittedAt:'2028-01-01'}];
  DB.db.formRecords=[{id:'synthetic-in',kind:'hospital_inpatient',patientId:'synthetic-assigned',status:'verified',visitDate:'2028-01-01'},
    {id:'synthetic-out',kind:'hospital_outpatient',patientId:'synthetic-assigned',status:'submitted',visitDate:'2028-02-01'},
    {id:'synthetic-draft-in',kind:'hospital_inpatient',patientId:'synthetic-assigned',status:'draft',visitDate:'2028-03-01'},
    {id:'synthetic-hidden-form',kind:'hospital_inpatient',patientId:'synthetic-other',status:'verified',visitDate:'2028-01-01'}];`);
 const html=r('renderLiaison(AUTH.user)');
 /* The desk no longer says "unavailable": it names the episodes recorded in
    CareLink, counts the patients whose status is unknown, and still refuses to
    treat a form type as admission status. */
 assert.match(html,/Admission episodes recorded in CareLink/);
 assert.match(html,/Admission status is <b>unknown<\/b>|admission status is <b>unknown<\/b>/);
 assert.match(html,/not admission status/);
 assert.match(html,/Recorded inpatient forms/);assert.match(html,/Recorded outpatient forms/);
 assert.match(html,/synthetic-in/);assert.match(html,/synthetic-out/);assert.doesNotMatch(html,/synthetic-draft-in|synthetic-hidden-form|Synthetic unassigned patient/);
 assert.match(html,/historical form types/);
});

check('legacy finance and budget views warn before unverified amounts are relied on',()=>{
 run(`AUTH.user={id:'synthetic-finance',roleId:'chief',countyId:'kisumu',status:'active'}`);
 const finance=run(`renderFinance(AUTH.user,{})`);
 const budget=run(`renderBudget(AUTH.user)`);
 assert.match(finance,/Unverified financial estimates/);
 assert.match(finance,/not a server-owned approved ledger/);
 assert.match(budget,/Legacy budget figures are unverified/);
 assert.match(budget,/Do not use this view to authorize commitments/);
});

console.log(`Clinical UI/export: ${checks} policy groups passed`);
