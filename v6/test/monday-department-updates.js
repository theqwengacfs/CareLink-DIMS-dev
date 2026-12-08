/* The Monday meeting needs each department's update tracked, decided and open to
   correction without losing what was decided on. These checks drive the real
   register, the real page section and the real actions on synthetic data.

   What is deliberately NOT tested here as "working": there is no attendance, no
   figure and no claim that the meeting processed or dispatched anything. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run, nodes } = makeCtx();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

run('DB.load();DB.seedDemo();');
const WEEK = '2026-11-23';           // a Monday
const SUMMARY = 'Nyalenda households visited this week and two patients are due for review.';

run('DB.db.mondayDepartmentUpdates=[]');
const as = (username) => run(`AUTH.user=DB.db.users.find(u=>u.username===${JSON.stringify(username)});`);
const cmd = (name, payload) => run(`MONDAY_UPDATES.command(DB.db,AUTH.user,${JSON.stringify(name)},${JSON.stringify(payload)})`);
const sitting = () => run(`MONDAY_UPDATES.sitting(DB.db,{countyId:'kisumu',week:'${WEEK}'})`);

/* ---- the sitting's week ------------------------------------------------ */
ok('any day of the week resolves to its meeting Monday', run(`MONDAY_UPDATES.weekOf('2026-11-25')`) === WEEK);
ok('a Monday is its own week', run(`MONDAY_UPDATES.weekOf('${WEEK}')`) === WEEK);
ok('an unreadable week is refused', run(`MONDAY_UPDATES.weekOf('not-a-date')`) === '');

/* ---- submission ------------------------------------------------------- */
as('caregiver.nyalenda');
ok('the demo caregiver belongs to the ministry department', run('AUTH.user.departmentId') === 'ministry');
let r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', summary: SUMMARY });
ok('a departmental officer records their own department update', r.ok === true && r.rec.status === 'submitted');
ok('the record carries the submitter, the date and a version',
  r.rec.submittedBy === run('AUTH.user.id') && /^\d{4}-\d{2}-\d{2}T/.test(r.rec.submittedAt) && r.rec.version === 1);
ok('the record cannot record attendance or a figure that was not registered',
  !('attendance' in r.rec) && !('figures' in r.rec));
const recId = r.rec.id;

r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', summary: SUMMARY });
ok('submitting exactly the same text twice is recognised, not duplicated', r.ok === true && r.duplicate === true);
ok('and it does not bump the version', run(`MONDAY_UPDATES.find(DB.db,{countyId:'kisumu',week:'${WEEK}',departmentId:'ministry'}).version`) === 1);

r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', summary: SUMMARY + ' One escort is still needed.' });
ok('an amended update keeps the wording it replaced',
  r.ok === true && r.rec.corrections.length === 1 && r.rec.corrections[0].previousSummary === SUMMARY);
ok('and the version moves so a decision can be tied to the text it saw', r.rec.version === 2);

r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', summary: SUMMARY });
ok('an officer cannot submit another department\u2019s update', r.ok === false && /own department only/i.test(r.msg));
r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', summary: 'Too short.' });
ok('an update shorter than twenty characters is refused', r.ok === false && /at least 20/i.test(r.msg));
r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'no-such-department', summary: SUMMARY });
ok('an unknown department is refused', r.ok === false && /registered department/i.test(r.msg));
r = cmd('submit', { countyId: 'homabay', week: WEEK, departmentId: 'ministry', summary: SUMMARY });
ok('a county outside the officer\u2019s scope is refused', r.ok === false && /outside your staff scope/i.test(r.msg));
as('kisumu.admin');
r = cmd('submit', { countyId: 'kisumu', week: '2026-11-25', departmentId: 'hospital', summary: SUMMARY });
ok('a mid-week date is recorded against that week\u2019s Monday', r.ok === true && r.rec.week === WEEK);

/* ---- the chair's decisions -------------------------------------------- */
as('caregiver.nyalenda');
r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', outcome: 'accepted' });
ok('a department officer cannot decide their own update', r.ok === false && /chair/i.test(r.msg));

as('kisumu.admin');
ok('the county administrator is a meeting chair', run(`MONDAY_UPDATES.isChair(AUTH.user,'kisumu')`) === true);
r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', summary: SUMMARY });
ok('a chair can record another department\u2019s update', r.ok === true && r.rec.departmentId === 'finance');
r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', outcome: 'held' });
ok('holding an update without a reason is refused', r.ok === false && /stated reason/i.test(r.msg));
r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', outcome: 'held', reason: 'The spend line is missing its receipt.' });
ok('a held update carries the chair\u2019s name, role, date and reason',
  r.ok === true && r.rec.status === 'held' && r.rec.decision.by === run('AUTH.user.id') &&
  r.rec.decision.roleId === 'countyadmin' && /^\d{4}-\d{2}-\d{2}T/.test(r.rec.decision.at) &&
  /receipt/.test(r.rec.decision.reason));
r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', outcome: 'held', reason: 'The spend line is missing its receipt.' });
ok('the same decision twice is recognised rather than rewritten', r.ok === true && r.duplicate === true);

r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', outcome: 'accepted' });
ok('a held update can later be accepted', r.ok === true && r.rec.status === 'accepted' && r.rec.decisions.length === 2);
ok('the later decision records the one it replaced',
  r.rec.decisions[1].supersedes && r.rec.decisions[1].supersedes.outcome === 'held');

r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', outcome: 'not_accepted', reason: 'Changed my mind.' });
ok('an accepted update is not reopened by a later decision', r.ok === false && /already been decided/i.test(r.msg));
r = cmd('decide', { countyId: 'kisumu', week: WEEK, departmentId: 'audit', outcome: 'accepted' });
ok('a department with no update cannot be decided', r.ok === false && /No update has been submitted/i.test(r.msg));

/* ---- corrections after a decision ------------------------------------- */
as('caregiver.nyalenda');
r = cmd('correct', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', note: 'Add the escort.', summary: SUMMARY });
ok('the author can correct their own update', r.ok === true && r.rec.corrections.length >= 1);
as('caregiver.manyatta');
r = cmd('correct', { countyId: 'kisumu', week: WEEK, departmentId: 'ministry', note: 'Not mine.', summary: SUMMARY });
ok('another department cannot correct it', r.ok === false && /Only the officer who submitted/i.test(r.msg));
as('kisumu.admin');
r = cmd('correct', { countyId: 'kisumu', week: WEEK, departmentId: 'finance', note: 'Receipt attached after the sitting.', summary: SUMMARY + ' Receipt attached.' });
ok('a correction to a decided update is allowed for the chair and is flagged',
  r.ok === true && r.rec.amendedAfterDecision === true &&
  r.rec.corrections.some((c) => c.previousSummary && /Receipt attached/.test(r.rec.summary)));

/* ---- the sitting register --------------------------------------------- */
r = cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'hospital', summary: 'Friday visit list and transport cover confirmed.' });
const s = sitting();
ok('every registered department appears in the sitting', s.departments.length === run('DEPARTMENTS.length'));
ok('the counts describe registered statuses only',
  s.counts.accepted === 1 && s.counts.held === 0 && s.counts.submitted >= 1 && s.counts.missing >= 1);
ok('the indicator prints those counts and nothing else',
  /accepted · .*held · .*not accepted · .*\d+ missing/.test(s.indicator));
ok('the hospital rows are identified as dedicated hospital updates',
  s.departments.filter((d) => d.hospital).map((d) => d.departmentId).sort().join(',') === 'hospital,medical');
ok('the clinical department still counts as missing', s.hospitalMissing === true &&
  s.hospitalMissingNames.join(',') === 'Medical & Clinical Services');
cmd('submit', { countyId: 'kisumu', week: WEEK, departmentId: 'medical', summary: 'Clinical update: two admissions reviewed, one discharge planned.' });
ok('once the clinical department submits, the hospital warning clears',
  sitting().hospitalMissing === false && sitting().hospitalMissingNames.length === 0);
ok('the register states its own limit in words', /not attendance, not a resolution/i.test(s.note));

/* ---- the page and the actions ----------------------------------------- */
const page = run(`MONDAY_PROC.render(AUTH.user,{county:'kisumu',tab:'departments',week:'${WEEK}'})`);
ok('the Monday page offers a departmental updates tab', /Departmental Updates/.test(page));
ok('the tab shows the register, its counts and the decision state',
  /Departmental updates · Kisumu/.test(page) && /Accepted/.test(page) && /Dedicated hospital update/.test(page));
ok('the page does not claim the meeting processed the updates',
  /not a claim that the meeting processed anything/i.test(page));

/* The harness gives a minimal document: install persistent field nodes so the
   actions can be driven the way the browser would drive them. */
run(`globalThis.__fields={};globalThis.__origQS=document.querySelector.bind(document);
  document.querySelector=(sel)=>{ if(sel==='#root') return __origQS(sel);
    if(!__fields[sel]) __fields[sel]={value:'',innerHTML:'',dataset:{},children:[],style:{setProperty(){}},
      classList:{add(){},remove(){},contains(){return false}},appendChild(){},remove(){},focus(){},click(){},
      addEventListener(){},setAttribute(){},getAttribute(){return null},querySelector(){return null},querySelectorAll(){return[]}};
    return __fields[sel]; };`);
const modalText = () => nodes.map((n) => String(n.innerHTML || '')).join('\n');

as('caregiver.nyalenda');
run(`DB.db.mondayDepartmentUpdates=[];`);
run(`ACTIONS['monday-dept-open']({county:'kisumu',week:'${WEEK}',dept:'ministry'})`);
ok('the record action opens a form for the officer\u2019s own department',
  /Record departmental update · Ministry &amp; Field Programmes/.test(modalText()),
  modalText().slice(0, 120));
run(`document.querySelector('#deptUpdateCounty').value='kisumu';document.querySelector('#deptUpdateWeek').value='${WEEK}';
  document.querySelector('#deptUpdateDept').value='ministry';
  document.querySelector('#deptUpdateText').value=${JSON.stringify(SUMMARY)};document.querySelector('#deptUpdateNote').value='';`);
const auditBefore = run('(DB.db.audit||[]).length');
run(`ACTIONS['monday-dept-submit']()`);
ok('the action records the update through the real register', run('DB.db.mondayDepartmentUpdates.length') === 1);
ok('and the action is audited', run('(DB.db.audit||[]).length') === auditBefore + 1 &&
  /monday\.update\.submitted/.test(run('JSON.stringify(DB.db.audit.slice(-1))')));

as('kisumu.admin');
run(`ACTIONS['monday-dept-decide-open']({county:'kisumu',week:'${WEEK}',dept:'ministry'})`);
ok('the decide action opens the chair\u2019s decision form', /Decide · Ministry &amp; Field Programmes/.test(modalText()));
run(`document.querySelector('#deptDecideCounty').value='kisumu';document.querySelector('#deptDecideWeek').value='${WEEK}';
  document.querySelector('#deptDecideDept').value='ministry';
  document.querySelector('#deptDecideOutcome').value='not_accepted';document.querySelector('#deptDecideReason').value='The escort request arrived after the sitting.';`);
run(`ACTIONS['monday-dept-decide']()`);
ok('the decision is recorded and dated through the register',
  run(`MONDAY_UPDATES.find(DB.db,{countyId:'kisumu',week:'${WEEK}',departmentId:'ministry'}).status`) === 'not_accepted');
ok('the decision is audited with its department',
  /monday\.update\.decided/.test(run('JSON.stringify(DB.db.audit.slice(-1))')));

const decided = run(`MONDAY_PROC.render(AUTH.user,{county:'kisumu',tab:'departments',week:'${WEEK}'})`);
ok('the page then shows the decided state with its reason',
  /Not accepted/.test(decided) && /escort request arrived after the sitting/.test(decided));

console.log(`monday-department-updates: ${passed} checks passed`);
