/* Synthetic records only. Tests reporting honesty, not clinical policy. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');const {run}=makeCtx();
run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');
 repo.patientList=()=>DB.db.patients;
 DB.db.patients=[
 {id:'synthetic-valid',code:'SYN-1',name:'Synthetic valid',countyId:'kisumu',areaId:'nyalenda',status:'active',intake:'2026-10-01',master:{orphansPrevented:0,becameOrphans:'2'},household:{orphansPrevented:7,orphansSupported:3}},
 {id:'synthetic-blank',code:'SYN-2',name:'Synthetic missing',countyId:'kisumu',areaId:'nyalenda',status:'active',intake:'',master:{},household:{}},
 {id:'synthetic-invalid',code:'SYN-3',name:'Synthetic invalid',countyId:'kisumu',areaId:'nyalenda',status:'active',intake:'2026-02-30',master:{orphansPrevented:'-2',becameOrphans:'not-known'},household:{orphansSupported:'bad'}},
 {id:'synthetic-future',code:'SYN-4',name:'Synthetic future',countyId:'kisumu',areaId:'nyalenda',status:'active',intake:'2099-01-01',master:{orphansPrevented:'3'},household:{}},
 {id:'synthetic-discharge',code:'SYN-5',name:'Synthetic incomplete discharge',countyId:'kisumu',areaId:'nyalenda',status:'discharged',intake:'2026-10-01',master:{},household:{}} ];
 DB.db.visits=[];DB.db.requests=[];DB.db.pdcas=[];DB.db.careReviews=[];DB.db.supportIssues=[];`);
const days=JSON.parse(run(`JSON.stringify(REPORTS.patientDays(AUTH.user,{cutoff:'2026-11-22T12:00:00Z'}))`));
assert.equal(days.rows.find(r=>r.p.id==='synthetic-valid').days,52);assert.equal(days.buckets.unknown,4);
for(const id of ['synthetic-blank','synthetic-invalid','synthetic-future','synthetic-discharge'])assert.equal(days.rows.find(r=>r.p.id===id).days,null);
assert.equal(run(`REPORTS.programmeDays({status:'active',intake:'2026-11-22'},'2026-11-22T12:00:00Z')`),0);
assert.equal(run(`REPORTS.programmeDays({status:'discharged',intake:'2026-11-22',discharge:'2026-11-21'},'2026-11-22T12:00:00Z')`),null);
assert.equal(run(`REPORTS.programmeDays({status:'assessment_initiated',enrolledAt:'2026-10-01'},'2026-11-22T12:00:00Z')`),null);
const weekly=JSON.parse(run(`JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{date:'2026-11-18'}))`));
assert.deepEqual(weekly.childFieldCoverage.childrenRescued,{total:3,recorded:2,unknown:2});
assert.deepEqual(weekly.childFieldCoverage.becameOrphans,{total:2,recorded:1,unknown:3});
assert.deepEqual(weekly.childFieldCoverage.orphanedChildren,{total:3,recorded:1,unknown:3});
const doc=run(`buildReportDoc('weekly_indicators',{date:'2026-11-18'},AUTH.user)`);
assert.doesNotMatch(doc,/Children rescued from orphanhood/);assert.match(doc,/not confirmed outcomes or evidence/);assert.match(doc,/missing or invalid/);
const dayDoc=run(`buildReportDoc('patient_days',{},AUTH.user)`);assert.match(dayDoc,/Unavailable/);assert.match(dayDoc,/do not establish eligibility/);assert.doesNotMatch(dayDoc,/Discharge evaluation with evidence required/);
const figureDoc=run(`buildReportDoc('patient_figures',{countyId:'all'},AUTH.user)`);
assert.match(figureDoc,/Target comparisons are withheld/);assert.match(figureDoc,/Transfers and other changes are not assessed/);
assert.doesNotMatch(figureDoc,/Historical reports retain the target version|No target set|On track/);
const overview=run(`patientOverview(AUTH.user,DB.db.patients.find(p=>p.id==='synthetic-blank'))`);assert.match(overview,/Recorded duration unavailable/);assert.doesNotMatch(overview,/Within the planned programme duration/);
// Fixed synthetic Monday–Friday boundaries, including weekend and later-month
// records, ensure a reporting label agrees with both counts and the visit log.
run(`PERIOD.lastCompletedWorkWeek=()=>PERIOD.workWeek('2026-11-18');
 DB.db.careCycles=[
 {id:'cycle-1',patientId:'synthetic-valid',startedAt:'2026-10-01',dischargedAt:'2026-11-16'},
 {id:'cycle-2',patientId:'synthetic-valid',startedAt:'2026-11-17',dischargedAt:'2026-11-20'},
 {id:'cycle-3',patientId:'synthetic-valid',startedAt:'2026-11-21',dischargedAt:'2026-11-21'},
 {id:'cycle-4',patientId:'synthetic-valid',startedAt:'2026-11-25',dischargedAt:'2026-11-27'}];
 DB.db.visits=[
 {id:'v1',patientId:'synthetic-valid',date:'2026-11-16',outcome:'seen',notes:'SYN MONDAY'},
 {id:'v2',patientId:'synthetic-valid',date:'2026-11-20',outcome:'seen',notes:'SYN FRIDAY'},
 {id:'v3',patientId:'synthetic-valid',date:'2026-11-21',outcome:'seen',notes:'SYN WEEKEND'},
 {id:'v4',patientId:'synthetic-valid',date:'2026-11-27',outcome:'seen',notes:'SYN FUTURE'}];`);
const figures=JSON.parse(run(`JSON.stringify(REPORTS.patientFigures(AUTH.user,{period:PERIOD.lastCompletedWorkWeek()}))`));
assert.equal(figures.dischargedWeek.length,2);assert.equal(figures.dischargedMonth.length,2);
const fixedFigure=run(`buildReportDoc('patient_figures',{},AUTH.user)`);
assert.match(fixedFigure,/2026-11-20T20:59:59\.999Z/);assert.match(fixedFigure,/Initial and repeat assessment records \(not unique patients\)/);
const visits=run(`buildReportDoc('home_visits',{},AUTH.user)`);
assert.match(visits,/SYN MONDAY/);assert.match(visits,/SYN FRIDAY/);assert.doesNotMatch(visits,/SYN WEEKEND|SYN FUTURE/);
assert.match(visits,/2026-11-20T20:59:59\.999Z/);
assert.match(dayDoc,/Snapshot as at/);
console.log('Report integrity: synthetic unknown dates, unverified outcomes and fixed work-week/cut-off boundaries passed.');
