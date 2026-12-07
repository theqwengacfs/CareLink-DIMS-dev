/* Client-side checks for the volunteer (CHW) form boundary.

   The server refuses an unregistered or out-of-area volunteer (see
   v6/test/volunteer-form-authority.mjs). This suite pins the console half so
   the interface never offers a write the server would reject:

     - an unregistered CHW is shown the blocked notice and no form cards;
     - a registered CHW sees home visits only;
     - a draft or submission outside the registration is refused before it is
       written, with the reason on screen;
     - staff roles are untouched. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const assert = require('assert');

const SRC = path.join(__dirname, '..', 'src');
const store = new Map();
const mk = () => ({ style: { setProperty() {} }, classList: { add() {}, remove() {} }, appendChild() {}, remove() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, innerHTML: '', value: '', dataset: {}, closest: () => null });
const ctx = {
  console,
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  Blob: class { constructor(a) { this.size = String(a[0] || '').length; } },
  URL: { createObjectURL: () => 'b', revokeObjectURL() {} },
  document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: mk, body: { appendChild() {} }, documentElement: { setAttribute() {}, style: { setProperty() {} } } },
  window: { addEventListener() {}, LOGO: 'x', scrollTo() {} },
  setTimeout, clearTimeout, setInterval: () => 0, AbortController, Date, Math, JSON,
  FormData: class { get() { return ''; } },
  fetch: () => Promise.reject(new Error('offline')),
  location: { hash: '' }, history: { replaceState() {} },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of require('./modules')) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
const run = (code) => vm.runInContext(code, ctx);
run('DB.load(); DB.seedDemo();');

const CHW = 'chw.nyalenda';
const signIn = (username) => run(`AUTH.logout(); AUTH.login(${JSON.stringify(username)},'LOMAMO2026');`);
let passed = 0;
/* Values crossing out of the vm context carry that realm's prototypes, so
   array comparisons go through JSON rather than assert.deepStrictEqual. */
const same = (value, expected) => assert.strictEqual(JSON.stringify(value), JSON.stringify(expected));
const check = (name, fn) => {
  try { fn(); passed++; } catch (e) { console.error(`FAILED: ${name}: ${e.message}`); process.exitCode = 1; throw e; }
};

signIn(CHW);

check('an unregistered CHW is restricted and told why', () => {
  const reg = run(`FORMSX.volunteerRegistration(AUTH.user)`);
  assert.strictEqual(reg.restricted, true);
  assert.strictEqual(reg.registered, false);
  assert.match(reg.msg, /no volunteer registration/i);
  same(reg.kinds, []);
});

check('an unregistered CHW cannot save a home-visit draft', () => {
  const r = run(`(()=>{const p=repo.patientList(AUTH.user)[0];return {msg:FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:p?p.id:null,data:{notes:'synthetic'}}).msg, patient:p?p.id:null};})()`);
  assert.ok(r.patient, 'the fixture CHW must have a patient in scope');
  assert.match(r.msg, /no volunteer registration/i);
  assert.strictEqual(run(`(DB.db.formRecords||[]).filter(r=>r.data&&r.data.notes==='synthetic').length`), 0,
    'a refused draft must not be written');
});

check('the forms workspace shows the blocked notice and no form cards', () => {
  const html = run(`contentFor('forms',{},AUTH.user)`);
  assert.match(html, /Entering forms blocked/, 'the blocked state must be visible');
  assert.match(html, /No volunteer registration on file/);
  assert.ok(!/data-kind="hospital_inpatient"/.test(html), 'no hospital form may be offered');
  assert.ok(!/data-kind="home_visit"/.test(html), 'no form card at all may be offered');
});

check('a registered CHW is offered home visits only', () => {
  run(`(()=>{const u=DB.db.users.find(x=>x.username===${JSON.stringify(CHW)});
    u.volunteer={kind:'chw',areas:u.areaIds.slice(),status:'active',registeredBy:'fx-coordinator',registeredAt:'2026-02-14'};})()`);
  const reg = run(`FORMSX.volunteerRegistration(AUTH.user)`);
  assert.strictEqual(reg.registered, true);
  same(reg.kinds, ['home_visit']);
  const html = run(`contentFor('forms',{},AUTH.user)`);
  assert.match(html, /Home visits only/);
  assert.match(html, /data-kind="home_visit"/);
  assert.ok(!/data-kind="patient_assessment"/.test(html), 'assessment forms stay staff tasks');
  assert.ok(!/data-kind="discharge"/.test(html), 'discharge forms stay staff tasks');
});

check('a registered CHW may save a home visit for a patient in its areas', () => {
  const r = run(`(()=>{const p=repo.patientList(AUTH.user)[0];
    return FORMSX.saveDraft(AUTH.user,{kind:'home_visit',patientId:p.id,data:{notes:'synthetic volunteer visit'}});})()`);
  assert.strictEqual(r.ok, true, r.msg);
  assert.strictEqual(r.rec.kind, 'home_visit');
});

check('a registered CHW cannot submit a hospital form', () => {
  const r = run(`(()=>{const p=repo.patientList(AUTH.user)[0];
    return FORMSX.submit(AUTH.user,{kind:'hospital_inpatient',patientId:p.id,data:{notes:'synthetic'}});})()`);
  assert.strictEqual(r.ok, false);
  assert.match(r.msg, /home-visit forms only/i);
});

check('a registered CHW cannot use a patient outside its areas', () => {
  const r = run(`(()=>{const p=DB.db.patients.find(x=>!(AUTH.user.areaIds||[]).includes(x.areaId));
    return {blocker: p? FORMSX.volunteerBlocker(AUTH.user,'home_visit',p): 'none', id: p?p.id:null};})()`);
  assert.ok(r.id, 'the demo register must hold a patient outside the CHW areas');
  assert.match(r.blocker, /outside the areas this volunteer registration covers/i);
});

check('staff roles keep their form authority', () => {
  signIn('caregiver.nairobird');
  const reg = run(`FORMSX.volunteerRegistration(AUTH.user)`);
  assert.strictEqual(reg.restricted, false);
  assert.strictEqual(run(`FORMSX.volunteerBlocker(AUTH.user,'hospital_inpatient',{areaId:'elsewhere',countyId:'homabay'})`), '');
  const html = run(`contentFor('forms',{},AUTH.user)`);
  assert.ok(!/Entering forms blocked|Home visits only/.test(html), 'the volunteer notice must not appear for staff');
  assert.match(html, /data-kind="hospital_inpatient"/);
});

console.log(`${passed} volunteer form UI checks passed`);
