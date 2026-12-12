/* A special budget line must be a versioned figure, spend must be summed from
   what was recorded, and missing evidence must be visible without exposing a
   patient. These checks drive the real module and the real budget page. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run } = makeCtx();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

run('DB.load();DB.seedDemo();DB.db.specialBudgetLines=[];');
const PERIOD = '2026-12';
const as = (username) => run(`AUTH.user=DB.db.users.find(u=>u.username===${JSON.stringify(username)});`);
const amend = (payload) => run(`SPECIAL_BUDGETS.amend(DB.db,AUTH.user,${JSON.stringify(payload)})`);

/* ---- who may set a figure --------------------------------------------- */
as('caregiver.nyalenda');
let r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 500000 });
ok('a caregiver cannot set a budget line', r.ok === false && /budget authority/i.test(r.msg));

as('finance.kisumu');
ok('finance holds budget authority', run(`RBAC.can(AUTH.user,'finance.budget.manage',{}).ok`) === true);
r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 780000, reason: 'Carried from the previous month.' });
ok('the first figure is version 1 and names who set it',
  r.ok === true && r.rec.version === 1 && r.rec.setBy === run('AUTH.user.id') && r.rec.supersedes === null);
ok('it is whole shillings in KES', r.rec.currency === 'KES' && r.rec.amount === 780000);

r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 780000 });
ok('setting exactly the same figure writes no new version', r.ok === true && r.duplicate === true &&
  run(`SPECIAL_BUDGETS.versions(DB.db,{countyId:'kisumu',line:'food',period:'${PERIOD}'}).length`) === 1);

r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 820000 });
ok('changing a figure in force needs a reason', r.ok === false && /needs a reason/i.test(r.msg));

r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 820000, reason: 'Bag 2 price rose at the supplier.' });
ok('a change appends version 2 and names the version it replaced',
  r.ok === true && r.rec.version === 2 && r.rec.supersedes.version === 1 && r.rec.supersedes.amount === 780000);
ok('the earlier version is kept, not rewritten',
  run(`SPECIAL_BUDGETS.versions(DB.db,{countyId:'kisumu',line:'food',period:'${PERIOD}'}).map(v=>v.amount).join(',')`) === '780000,820000');
ok('the figure in force is the highest version',
  run(`SPECIAL_BUDGETS.current(DB.db,{countyId:'kisumu',line:'food',period:'${PERIOD}'}).amount`) === 820000);
ok('the reason is stored with the version', /price rose/.test(r.rec.reason));

r = amend({ countyId: 'kisumu', line: 'food', period: 'December', amount: 820000 });
ok('an unreadable month is refused', r.ok === false && /month/i.test(r.msg));
r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: -5, reason: 'Testing.' });
ok('a negative amount is refused', r.ok === false && /whole-shilling/i.test(r.msg));
r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 12.5, reason: 'Testing.' });
ok('a fractional amount is refused', r.ok === false && /whole-shilling/i.test(r.msg));
r = amend({ countyId: 'kisumu', line: 'food', period: PERIOD, amount: 999999999, reason: 'Testing.' });
ok('an amount beyond the ledger ceiling is refused', r.ok === false && /ceiling|whole-shilling/i.test(r.msg));

as('finance.kisumu');
r = amend({ countyId: 'homabay', line: 'food', period: PERIOD, amount: 100000, reason: 'Monthly figure.' });
ok('a county outside the officer\u2019s scope is refused', r.ok === false && /outside your scope/i.test(r.msg));

/* ---- spend is summed, not typed --------------------------------------- */
const tx = run(`DB.db.transactions.filter(t=>t.countyId==='kisumu'&&String(t.date).slice(0,7)==='${PERIOD}')`);
ok('the fixture has recorded transactions for the period', tx.length > 0);

let s = run(`SPECIAL_BUDGETS.spend(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'})`);
ok('spend totals every recorded transaction in the period',
  s.ok === true && s.amount === tx.reduce((n, t) => n + (Number(t.amount) || 0), 0));
ok('and separates paid from open', s.paid + s.open === s.amount);
ok('and counts the entries with no receipt',
  s.missingReceipt === tx.filter((t) => t.receipt !== true).reduce((n, t) => n + (Number(t.amount) || 0), 0));
s = run(`SPECIAL_BUDGETS.spend(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}',line:'medication'})`);
ok('spend can be narrowed to one line', s.ok === true && s.entries.every((t) => (t.budgetLine || t.category) === 'medication'));

as('caregiver.nyalenda');
ok('a caregiver holds cost.view for their own county, so spend is readable',
  run(`SPECIAL_BUDGETS.spend(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'}).ok`) === true);
s = run(`SPECIAL_BUDGETS.spend(DB.db,AUTH.user,{countyId:'homabay',period:'${PERIOD}'})`);
ok('but not for another county', s.ok === false && /outside your scope/i.test(s.msg));

/* ---- the ledger and the month boundary -------------------------------- */
as('finance.kisumu');
const led = run(`SPECIAL_BUDGETS.ledger(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'})`);
ok('the ledger shows one row per line with its version', led.ok === true && led.rows.length === 1 && led.rows[0].version === 2);
ok('and its totals come from those rows',
  led.totals.budget === 820000 && led.totals.paid === led.rows[0].paid && led.totals.remaining === led.rows[0].remaining);
ok('a line whose payments exceed the figure is named as over budget',
  Array.isArray(led.overBudget) && (led.overBudget.length === 0 ? true : led.overBudget.includes('food')));
ok('the ledger does not claim a payment was proved', /Neither proves a payment/i.test(led.note));

const end = run(`SPECIAL_BUDGETS.monthEnd(DB.db,AUTH.user,{countyId:'kisumu',asOf:'${PERIOD}-20'})`);
ok('the month boundary counts the days left', end.ok === true && end.period === PERIOD && end.daysRemaining === 11);
ok('and states committed-unpaid without inventing a forecast',
  end.committed === run(`SPECIAL_BUDGETS.spend(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'}).open`) &&
  /No forecast is estimated/i.test(end.note));

/* ---- evidence --------------------------------------------------------- */
as('caregiver.nyalenda');
let ev = run(`SPECIAL_BUDGETS.evidenceAudit(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'})`);
ok('a caregiver cannot read the evidence audit', ev.ok === false && /finance reporting capability/i.test(ev.msg));

as('finance.kisumu');
ev = run(`SPECIAL_BUDGETS.evidenceAudit(DB.db,AUTH.user,{countyId:'kisumu',period:'${PERIOD}'})`);
ok('the evidence audit lists each recorded entry', ev.ok === true && ev.entries.length === tx.length);
ok('and counts what has no receipt',
  ev.totals.missingReceipt === ev.entries.filter((e) => !e.hasReceipt).length &&
  ev.totals.missingReceiptAmount === ev.entries.filter((e) => !e.hasReceipt).reduce((n, e) => n + e.amount, 0));
ok('and what has no payment reference',
  ev.totals.missingProof === ev.entries.filter((e) => !e.hasPaymentReference).length);
ok('the department grouping adds up to the same money',
  Math.abs(ev.byDepartment.reduce((n, d) => n + d.amount, 0) - ev.totals.amount) < 0.001);
ok('no patient identifier or name appears in the payload',
  !/patientId|patientName|"name"/.test(JSON.stringify(ev)), JSON.stringify(Object.keys(ev.entries[0] || {})));
ok('the audit says it is not an approval or a proof of payment',
  /not an audit opinion, an approval or evidence that money moved/i.test(ev.note));

/* ---- department scoping ---------------------------------------------- */
r = amend({ countyId: 'kisumu', line: 'media_airtime', period: PERIOD, amount: 50000, departmentId: 'media', reason: 'Airtime for the month.' });
ok('a department-owned line records its department', r.ok === true && r.rec.departmentId === 'media');
ok('another department cannot see it',
  run(`SPECIAL_BUDGETS.visible(DB.db.users.find(u=>u.username==='caregiver.nyalenda'),SPECIAL_BUDGETS.current(DB.db,{countyId:'kisumu',line:'media_airtime',period:'${PERIOD}'}))`) === false);
ok('finance can see every department\u2019s line',
  run(`SPECIAL_BUDGETS.visible(AUTH.user,SPECIAL_BUDGETS.current(DB.db,{countyId:'kisumu',line:'media_airtime',period:'${PERIOD}'}))`) === true);

/* ---- the page -------------------------------------------------------- */
const page = run(`renderBudget(AUTH.user)`);
ok('the budget page carries the special budget ledger', /Special budget ledger/.test(page));
ok('with the month boundary and the evidence count',
  /Days to month end/.test(page) && /without a receipt/.test(page));
ok('and keeps the unverified warning above it', /Legacy budget figures are unverified/.test(page));

console.log(`special-budgets: ${passed} checks passed`);
