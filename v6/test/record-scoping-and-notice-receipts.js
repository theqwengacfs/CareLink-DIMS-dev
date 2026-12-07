/* ============================================================================
   record-scoping-and-notice-receipts.js — a search result is a record, and a
   receipt is only a receipt once the host has it.

   Two requirements meet in this file.

   Per-record scoping (D8/D21): the search box and the assistant both summarise
   records. It is not enough for the *collection* to be filtered, because a
   request row can disagree with the register it points at - a household moved
   area, a referral re-assigned to a caregiver, a stale row left behind. The
   patient record decides, per row, whether the row may be shown. A search that
   returns a request about a household the searcher cannot open is a leak with a
   friendly face.

   Notice receipts (D21): "sent to 40, read by 31" is two different claims, and
   "acknowledged" is a third. A receipt typed on a tablet that the host never
   accepted must not be counted as delivered, and it must not vanish the next
   time the browser adopts a fresh copy of the document.
   ============================================================================ */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

/* ---- a DOM that records the listeners app.js registers ------------------- */
const events = [];
let panel = null;
const node = () => ({
  style: {}, dataset: {}, classList: { add() {}, remove() {}, contains() { return false; } },
  setAttribute() {}, focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
  remove() { if (this === panel) panel = null; }, innerHTML: '',
});
const searchRoot = node();
const doc = {
  addEventListener: (name, fn) => events.push({ name, fn }),
  querySelector: (sel) => (sel === '#searchPanel' ? panel : sel === '#root' ? searchRoot : null),
  querySelectorAll: () => [], createElement: () => node(),
  body: { appendChild(n) { panel = n; } },
  documentElement: { setAttribute() {}, style: { setProperty() {} } },
};
const { run } = makeCtx({ document: doc });
run('DB.load(); DB.seedDemo(); DB.db.announcements = [];');

/* ---- fixtures ------------------------------------------------------------ */
run(`
  globalThis.__care = DB.db.users.find(u => u.username === 'caregiver.nyalenda');
  globalThis.__dir = DB.db.users.find(u => u.roleId === 'director');
  globalThis.__finance = DB.db.users.find(u => u.roleId === 'finance' && u.status === 'active');
  /* An active Kisumu household that is NOT in this caregiver's ministry areas. */
  globalThis.__out = DB.db.patients.find(p => p && p.status === 'active' && p.countyId === 'kisumu'
    && p.areaId !== 'nyalenda' && !(DB.db.users.find(u => u.username === 'caregiver.nyalenda').areaIds || []).includes(p.areaId));
  /* A request that names it while every field the collection-level filter looks
     at says the caregiver's own area - a mis-filed row, a stale one, or a
     household moved after the referral was written. Only the patient record
     itself says no, which is why the row has to be checked against it. */
  DB.db.requests.push({ id:'request-leak-0001', no:'HR-LEAK-0001', reason:'SYNTHETIC out-of-scope referral',
    patientId: __out.id, countyId:'kisumu', areaId: 'nyalenda', assignedTo: __care.id,
    status:'submitted', priority:'routine', submittedAt:new Date().toISOString() });
  /* An administrative row with no patient is still theirs. */
  DB.db.requests.push({ id:'request-admin-0001', no:'HR-ADMIN-0001', reason:'SYNTHETIC transport booking',
    countyId:'kisumu', areaId:'nyalenda', assignedTo: __care.id, status:'submitted', priority:'routine',
    submittedAt:new Date().toISOString() });
`);
const outId = run('__out.id');
const outName = run('__out.name');

/* ---- the collection filters, then the row is checked --------------------- */
ok('the out-of-scope household is not in the caregiver patient list',
  run(`repo.patientList(__care,{q:${JSON.stringify(outName)}}).length`) === 0);
ok('its request no longer appears in the collection the caregiver may read',
  run(`repo.requests(__care).some(r => r.no === 'HR-LEAK-0001')`) === false);
ok('a request with no patient is not filtered away by the same rule',
  run(`repo.requests(__care).some(r => r.no === 'HR-ADMIN-0001')`) === true);
ok('a leadership role that may see the household still sees the request',
  run(`repo.requests(__dir).some(r => r.no === 'HR-LEAK-0001')`) === true);

/* ---- search: the same rule, applied per result --------------------------- */
ok('search returns no patient for the out-of-scope household',
  run(`repo.search(__care, ${JSON.stringify(outName.toLowerCase())}).patients.length`) === 0);
ok('search returns no request for it either',
  run(`repo.search(__care, 'hr-leak').requests.length`) === 0);
ok('search still finds an in-scope patient (the control)',
  run(`repo.search(__care, DB.db.patients.find(p => p.areaId === 'nyalenda').code.slice(0,4).toLowerCase()).patients.length`) >= 1);
ok('search refuses a query shorter than two characters rather than scanning',
  run(`repo.search(__care, 'h').patients.length === 0 && repo.search(__care, 'h').requests.length === 0`));
ok('a request naming a patient that is no longer in the register is hidden from a scoped role',
  (() => {
    run(`DB.db.requests.push({ id:'request-ghost-0001', no:'HR-GHOST-0001', reason:'SYNTHETIC ghost',
      patientId:'no-such-patient', countyId:'kisumu', areaId:'nyalenda', assignedTo:__care.id,
      status:'submitted', priority:'routine', submittedAt:new Date().toISOString() })`);
    return run(`repo.requests(__care).some(r => r.no === 'HR-GHOST-0001')`) === false;
  })());

/* ---- the assistant reads the same scoped rows ---------------------------- */
ok('the assistant context counts only requests the person may read',
  run(`AI.context(__care).requests.total`) === run(`repo.requests(__care).length`));
ok('the assistant context is smaller than the whole request table',
  run(`AI.context(__care).requests.total`) < run(`DB.db.requests.length`));
ok('the assistant\'s hospital answer does not name the out-of-scope request',
  !/HR-LEAK-0001/.test(run(`AI.answer(__care, 'hospital referral status').text`)));
ok('the assistant does not answer a named question about the out-of-scope household',
  !run(`AI.answer(__care, 'tell me about ${outName.replace(/'/g, "\\'")}').text`).includes(outName));

/* ---- the search popover contains no leaked row --------------------------- */
const listener = events.find((x) => x.name === 'input' && String(x.fn).includes("'#searchPanel'"));
ok('the search popover handler is present', Boolean(listener));
run(`AUTH.user = __care;`);
const input = { dataset: {}, value: 'hr-leak', matches: (s) => s === '[data-search]' };
listener.fn({ target: input });
ok('the popover is shown for a two-character query', Boolean(panel));
ok('the popover does not contain the out-of-scope request number',
  !/HR-LEAK-0001/.test(String(panel && panel.innerHTML)));
ok('the popover says there is nothing within the authorised records',
  /No results within your authorised records/.test(String(panel && panel.innerHTML)));
run(`AUTH.user = __dir;`);
input.value = 'hr-leak';
listener.fn({ target: input });
ok('the same query shows the request to a role that may read it',
  /HR-LEAK-0001/.test(String(panel && panel.innerHTML)));

/* ---- notice receipts ----------------------------------------------------- */
run(`
  globalThis.__notice = ANNOUNCEMENTS.publish(DB.db, __dir, {
    title:'SYNTHETIC infection-control policy', body:'Read and acknowledge.', severity:'policy',
    audience:'everyone'
  }, { id:'notice-synthetic-0001' }).rec;
`);
ok('a policy notice is published to its audience', run('__notice.resolvedCount') > 0);
const firstRead = '2026-11-20T08:00:00.000Z';
const acknowledgedAt = '2026-11-20T08:05:00.000Z';
run(`ANNOUNCEMENTS.markSeen(DB.db, __care, 'notice-synthetic-0001', ${JSON.stringify(firstRead)})`);
ok('opening a notice records a receipt but not an acknowledgement',
  run(`ANNOUNCEMENTS.receipt(DB.db, 'notice-synthetic-0001').seen`) >= 1 &&
  run(`(__notice.acknowledged || {})[__care.id] === undefined`));
run(`ANNOUNCEMENTS.acknowledge(DB.db, __care, 'notice-synthetic-0001', ${JSON.stringify(acknowledgedAt)}, { pending:true })`);
ok('an acknowledgement made while the host has not confirmed it is counted as acknowledged',
  run(`ANNOUNCEMENTS.receipt(DB.db, 'notice-synthetic-0001').acknowledged`) === 1);
ok('and it is counted separately as awaiting the server',
  run(`ANNOUNCEMENTS.receipt(DB.db, 'notice-synthetic-0001').pendingAcknowledged`) === 1);
ok('the person sees the receipt as pending rather than delivered',
  run(`ANNOUNCEMENTS.pendingFor(DB.db, __care).some(p => p.id === 'notice-synthetic-0001' && p.acknowledged)`));
run(`ANNOUNCEMENTS.acknowledge(DB.db, __care, 'notice-synthetic-0001', '2026-11-21T09:00:00.000Z', { pending:false })`);
ok('a second acknowledgement does not move the original date',
  run(`__notice.acknowledged[__care.id]`) === acknowledgedAt);
ok('and the pending marker is cleared when the receipt is recorded as confirmed',
  run(`(__notice.pending && __notice.pending[__care.id]) === undefined`));

/* The host has not received it: a refresh must carry it forward. */
run(`
  ANNOUNCEMENTS.acknowledge(DB.db, __care, 'notice-synthetic-0001', ${JSON.stringify(acknowledgedAt)}, { pending:true });
  globalThis.__remote = JSON.parse(JSON.stringify(DB.db));
  delete __remote.announcements[0].acknowledged[__care.id];
  delete __remote.announcements[0].pending;
`);
ok('an unconfirmed receipt survives the next host copy',
  run(`ANNOUNCEMENTS.carryReceipts(DB.db, __remote).carried`) >= 1 &&
  run(`__remote.announcements[0].acknowledged[__care.id]`) === acknowledgedAt);
ok('and it is still shown as awaiting the server, not as delivered',
  run(`ANNOUNCEMENTS.receipt(__remote, 'notice-synthetic-0001').pendingAcknowledged`) === 1);

/* The host has received it: the marker must go. */
run(`
  globalThis.__remoteAccepted = JSON.parse(JSON.stringify(DB.db));
  globalThis.__settled = ANNOUNCEMENTS.carryReceipts(DB.db, __remoteAccepted);
`);
ok('a receipt the host copy already contains is counted as confirmed',
  run('__settled.confirmed') >= 1);
ok('and it is no longer marked as awaiting the server',
  run(`(__remoteAccepted.announcements[0].pending && __remoteAccepted.announcements[0].pending[__care.id]) === undefined`));

/* Adopting a host copy keeps the receipt: DB.adopt is the real path. */
ok('adopting a fresh host copy keeps the receipt and its pending marker',
  (() => {
    run(`
      ANNOUNCEMENTS.acknowledge(DB.db, __care, 'notice-synthetic-0001', ${JSON.stringify(acknowledgedAt)}, { pending:true });
      globalThis.__adoptable = JSON.parse(JSON.stringify(DB.db));
      delete __adoptable.announcements[0].acknowledged[__care.id];
      delete __adoptable.announcements[0].seen[__care.id];
      delete __adoptable.announcements[0].pending;
      globalThis.__adopted = DB.adopt(__adoptable);
    `);
    return run('__adopted') === true &&
      run(`DB.db.announcements[0].acknowledged[__care.id]`) === acknowledgedAt &&
      run(`DB.db.announcements[0].pending[__care.id].acknowledged`) === acknowledgedAt;
  })());

console.log(`record-scoping-and-notice-receipts: ${passed} checks passed`);
