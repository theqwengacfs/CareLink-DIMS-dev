/* =====================================================================
   v6118-index-budget-and-mail.js — Batch 4

   W6   performance index: timeliness, completion and capture, without scoring
   W16  inbox as a mail handler: To / CC / BCC, threads, attachments by ref
   W17  budget projection: burn rate and month end, or an honest refusal

   All three share one rule, and it is the reason they are one batch:

     a figure that cannot be computed is *absent with its reason*, never a
     zero and never an estimate. An empty register is not a good month, an
     unprojectable line is not on budget, and a message with no visible
     recipients is not confidential — it is broken.

   About two thirds of these checks are refusals.
   ===================================================================== */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const REPO = path.resolve(__dirname, '..', '..');
const SRC = path.join(REPO, 'v6', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

let passed = 0;
function ok(name, condition, detail) {
  if (!condition) throw new Error(name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log('  ok  ' + name);
}

const idx = read('performance_index.js');
const mail = read('mail_handler.js');
const fc = read('budget_forecast.js');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');

const as = (username) => run(`AUTH.logout(); AUTH.login(${JSON.stringify(username)},'LOMAMO2026'); AUTH.user.id`);
const admin = 'kisumu.admin';

/* =====================================================================
   W6 — the index measures queues, records and steps. Never a person.
   ===================================================================== */
console.log('\nW6 — an index that cannot express a judgement about a person\n');

as('director');
const built = run(`JSON.stringify(PERFORMANCE_INDEX.build(AUTH.user,{}))`);
const B = JSON.parse(built);

ok('the index builds for a director', B && B.metrics && B.byArea, 'no metrics returned');
ok('all four metrics are present', ['reviewWait', 'queueDepth', 'cycleCompletion', 'captureGaps'].every(k => B.metrics[k]));
ok('every metric carries its definition', Object.values(B.metrics).every(m => typeof m.definition === 'string' && m.definition.length > 40));
ok('every metric carries its denominator', Object.values(B.metrics).every(m => typeof m.denominator === 'string' && m.denominator.length > 0));
ok('every metric carries what it cannot see', Object.values(B.metrics).every(m => typeof m.caution === 'string' && m.caution.length > 20));

/* The invariant, checked mechanically rather than asserted in prose. */
ok('no forbidden scoring key appears anywhere in the payload',
  run(`JSON.stringify(PERFORMANCE_INDEX.scoringViolations(PERFORMANCE_INDEX.build(AUTH.user,{})))`) === '[]',
  run(`JSON.stringify(PERFORMANCE_INDEX.scoringViolations(PERFORMANCE_INDEX.build(AUTH.user,{})))`));
const planted = run(`JSON.stringify(PERFORMANCE_INDEX.scoringViolations({byArea:[{line:'x',score:9}]}))`);
ok('the violation checker actually catches a planted score',
  JSON.parse(planted).length === 1 && /\.score$/.test(JSON.parse(planted)[0]), planted);
ok('the declaration names the keys it forbids', Array.isArray(B.scoring.forbiddenKeys) && B.scoring.forbiddenKeys.includes('score'));
ok('the declaration states that no per-person figure exists', B.scoring.perPerson === false);

ok('no ministry-area row carries a combined figure', B.byArea.every(r => r.combined === null));
ok('no team row carries a per-person figure', B.byTeam.every(r => !('score' in r) && !('rank' in r)));
ok('team rows say in words that no per-person figure exists', B.byTeam.every(r => /No per-person figure/.test(r.note)));
/* The stronger form of the same rule: no account id of any kind appears in the
   output, so the index physically cannot single out a person. */
const leak = JSON.parse(run(`(function(){
  const s = JSON.stringify(PERFORMANCE_INDEX.build(AUTH.user,{}));
  const hits = DB.db.users.map(u=>u.id).filter(id=>id && s.indexOf('"'+id+'"')>=0);
  return JSON.stringify({hits:hits.slice(0,5), count:hits.length});
})()`));
ok('no account id appears anywhere in the index output', leak.count === 0, JSON.stringify(leak.hits));

/* Ordering must carry no meaning: sorted by name, not by a quantity. */
const areaNames = B.byArea.map(r => r.name);
ok('area rows are sorted by name so position is meaningless',
  JSON.stringify(areaNames) === JSON.stringify(areaNames.slice().sort((a, b) => a.localeCompare(b))),
  JSON.stringify(areaNames));
ok('the panel says the sort carries no meaning', /position carries no meaning|position carries no meaning at all/i.test(run('PERFORMANCE_INDEX.panel(AUTH.user)')));

/* An absent figure must be absent, not zero. */
const emptyCase = run(`(function(){
  const kept = DB.db.programAdmissions; DB.db.programAdmissions = [];
  const m = PERFORMANCE_INDEX.cycleCompletion(AUTH.user);
  DB.db.programAdmissions = kept;
  return JSON.stringify({available:m.available, pct:m.pct, reason:m.reason});
})()`);
const E = JSON.parse(emptyCase);
ok('completion with an empty register is not computable', E.available === false);
ok('completion with an empty register is null, not zero', E.pct === null, String(E.pct));
ok('completion says why rather than showing a zero', /does not hold|No care cycle/i.test(E.reason), E.reason);

const noBudgetWait = run(`(function(){
  const kept = DB.db.careReviews; DB.db.careReviews = [];
  const m = PERFORMANCE_INDEX.reviewWait(AUTH.user,{});
  DB.db.careReviews = kept;
  return JSON.stringify({available:m.available, median:m.medianDays, n:m.n});
})()`);
ok('review wait with no reports is not computable, and holds no median', JSON.parse(noBudgetWait).median === null);

/* Timeliness must not credit an unread report as instant. */
ok('a report still waiting is measured to today, not to zero',
  /stillWaiting|nowMs\(\)/.test(idx));
ok('the review-wait definition says waiting reports are counted at today', /still waiting are counted at today/i.test(B.metrics.reviewWait.definition));

/* Capture reads W10 rather than scanning again. */
ok('capture findings are read from DQ_RULES, not recomputed', /DQ_RULES\.coverage/.test(idx) && !/clinical\.hivStatus/.test(idx));
ok('capture reports how many records were checked, not how many were found',
  B.metrics.captureGaps.checked > 0, String(B.metrics.captureGaps.checked));

/* A figure may be unavailable, but it must never imply an empty register when
   the register is not empty. This estate holds four admissions; none records an
   expected length, so completion is unavailable — and says four cycles exist. */
ok('an unavailable figure still reports the size of what it looked at',
  B.metrics.cycleCompletion.checked > 0, String(B.metrics.cycleCompletion.checked));
const zeroClaim = run(`PERFORMANCE_INDEX.panel(AUTH.user)`);
ok('an unavailable figure never renders "from 0 records"',
  !/Not computable[\s\S]{0,300}from 0 records/.test(zeroClaim));

/* The method ledger must expose the whole arithmetic. */
const ledger = JSON.parse(run(`JSON.stringify(PERFORMANCE_INDEX.ledgerOf(AUTH.user,{}))`));
ok('the method ledger lists every metric', ledger.length === 4, String(ledger.length));
ok('every ledger row states what it counted from', ledger.every(r => r.denominator && r.n !== undefined));
ok('the ledger carries no score field', ledger.every(r => !('score' in r)));

/* =====================================================================
   W16 — a CC cannot read what a BCC was sent
   ===================================================================== */
console.log('\nW16 — mail, where a blind copy stays blind\n');

run(`MAIL.reset(DB.db);`);
const ids = run(`JSON.stringify({cg:DB.db.users.find(u=>u.roleId==='caregiver').id, mcm:DB.db.users.find(u=>u.roleId==='mcm').id, cc:DB.db.users.find(u=>u.roleId==='countyadmin').id, other:DB.db.users.filter(u=>u.roleId==='caregiver')[1].id})`);
const I = JSON.parse(ids);

const sent = JSON.parse(run(`(function(){
  DB.db.users.forEach(u=>u.active=true);
  const r = MAIL.send(DB.db, DB.db.users.find(u=>u.id===${JSON.stringify(I.mcm)}), {
    to:[${JSON.stringify(I.cg)}], cc:[${JSON.stringify(I.cc)}], bcc:[${JSON.stringify(I.other)}],
    subject:'Synthetic review note', body:'Synthetic message body used only for the confidentiality checks.'
  });
  return JSON.stringify({ok:r.ok, id:r.message.id, thread:r.message.thread, bcc:r.message.bcc.length, to:r.message.to.length, cc:r.message.cc.length, warn:r.check.warning});
})()`));
ok('a message with To, CC and BCC sends', sent.ok === true);
ok('BCC recipients are stored apart from To and CC', sent.bcc === 1 && sent.to === 1 && sent.cc === 1);
ok('the sender is told how many recipients will be hidden', /1 recipient will be hidden/.test(sent.warn || ''), sent.warn);

/* A CC recipient must not be able to see the BCC. */
const ccSees = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.id===${JSON.stringify(I.cc)});
  const t = MAIL.thread(DB.db, u, ${JSON.stringify(sent.thread)});
  const m = t.messages[0];
  return JSON.stringify({ok:t.ok, bccNames:(m.bcc||[]).length, hidden:m.hiddenFromYou, to:m.to.map(x=>x.name), cc:m.cc.map(x=>x.name)});
})()`));
ok('a CC recipient can read the message', ccSees.ok === true);
ok('a CC recipient sees no blind recipient', ccSees.bccNames === 0, String(ccSees.bccNames));
ok('a CC recipient is told how many recipients are hidden from them', ccSees.hidden === 1, String(ccSees.hidden));
const ccInbox = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.id===${JSON.stringify(I.cc)});
  const ib = MAIL.inbox(DB.db, u);
  const t = ib.threads.find(x=>x.thread===${JSON.stringify(sent.thread)});
  return JSON.stringify({hidden:t.hiddenFromYou, names:(t.to||[]).concat(t.cc||[])});
})()`));
ok('the inbox row tells a CC reader that a recipient is hidden', ccInbox.hidden === 1, String(ccInbox.hidden));
ok('the inbox row never names the blind recipient', !ccInbox.names.some(n => /${I.other}/.test(n)) && !JSON.stringify(ccInbox.names).includes('${I.other}'));

/* The BCC recipient sees only themselves in BCC. */
const bccSees = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.id===${JSON.stringify(I.other)});
  const t = MAIL.thread(DB.db, u, ${JSON.stringify(sent.thread)});
  const m = t.messages[0];
  return JSON.stringify({ok:t.ok, bccCount:m.bcc.length, bccId:(m.bcc[0]||{}).id, self:'${I.other}'});
})()`));
ok('a blind recipient can read the message', bccSees.ok === true);
ok('a blind recipient sees only themselves in BCC', bccSees.bccCount === 1 && bccSees.bccId === bccSees.self);

/* A bystander sees nothing at all. */
const outsider = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.roleId==='director');
  const t = MAIL.thread(DB.db, u, ${JSON.stringify(sent.thread)});
  const ib = MAIL.inbox(DB.db, u);
  return JSON.stringify({threadOk:t.ok, inInbox:ib.threads.some(x=>x.thread===${JSON.stringify(sent.thread)})});
})()`));
ok('someone not addressed cannot read the thread', outsider.threadOk === false);
ok('someone not addressed does not see it in their inbox', outsider.inInbox === false);
ok('an administrator role is granted no read access by virtue of the role',
  /administrator is not granted read access by role/.test(mail));

/* Sending rules. */
const noRecip = JSON.parse(run(`JSON.stringify(MAIL.send(DB.db, DB.db.users.find(u=>u.id===${JSON.stringify(I.mcm)}), {subject:'x', body:'y'}))`));
ok('a message with no recipient is refused', noRecip.ok === false);
ok('the refusal says a recipient is needed', /at least one recipient/i.test(noRecip.msg), noRecip.msg);

const ghost = JSON.parse(run(`JSON.stringify(MAIL.send(DB.db, DB.db.users.find(u=>u.id===${JSON.stringify(I.mcm)}), {to:['u-does-not-exist'], subject:'x', body:'y'}))`));
ok('a message to an account that does not exist is refused', ghost.ok === false);
ok('the refusal names the address', /u-does-not-exist/.test(ghost.msg), ghost.msg);

const noBody = JSON.parse(run(`JSON.stringify(MAIL.send(DB.db, DB.db.users.find(u=>u.id===${JSON.stringify(I.mcm)}), {to:[${JSON.stringify(I.cg)}]}))`));
ok('a message with neither subject nor body is refused', noBody.ok === false);

/* Duplicates resolve to the most restrictive list, and say so. */
const dup = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.id===${JSON.stringify(I.mcm)});
  const c = MAIL.check(DB.db, u, {to:[${JSON.stringify(I.cg)}], bcc:[${JSON.stringify(I.cg)}], subject:'s', body:'b'});
  return JSON.stringify({to:c.to.length, bcc:c.bcc.length, overridden:c.overridden});
})()`));
ok('a recipient in both To and BCC is kept in the more restrictive list only', dup.to === 0 && dup.bcc === 1, JSON.stringify(dup));
ok('the override is reported, not silently applied', dup.overridden.length === 1, JSON.stringify(dup.overridden));

/* Attachment policy: by reference, and a pointer is not a permission. */
const att = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.id===${JSON.stringify(I.mcm)});
  const r = MAIL.send(DB.db, u, {to:[${JSON.stringify(I.cg)}], subject:'with file', body:'see attached', attachments:[{id:'doc-not-yours', hash:'abc', name:'scan.pdf'}]});
  const cg = DB.db.users.find(x=>x.id===${JSON.stringify(I.cg)});
  const got = MAIL.attachment(DB.db, cg, r.message.id, 'doc-not-yours');
  return JSON.stringify({stored:r.message.attachments.length, refused:got.ok===false, code:got.code||''});
})()`));
ok('an attachment is stored by reference only', att.stored === 1);
ok('an attachment the reader cannot see in the document store is refused', att.refused === true);
ok('the refusal is a document refusal, not a message refusal', att.code === 'mail_document_denied', att.code);
ok('attachments are never copied into the message', !/bytes|base64|dataUrl/.test(mail));

/* Every send is audited. */
ok('a send is written to the audit trail', /AUDIT\.append/.test(mail) && /mail\.sent/.test(mail));

/* =====================================================================
   W17 — projection, or an honest refusal
   ===================================================================== */
console.log('\nW17 — burn rate and month end, or the reason there is none\n');

const bounds = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.periodBounds('2026-11'))`));
ok('period bounds give the real month length', bounds.daysInMonth === 30 && bounds.end === '2026-11-30');
ok('February in a non-leap year is 28 days', JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.periodBounds('2027-02'))`)).daysInMonth === 28);
ok('February in a leap year is 29 days', JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.periodBounds('2028-02'))`)).daysInMonth === 29);

const elapsed = JSON.parse(run(`JSON.stringify({
  before:BUDGET_FORECAST.elapsedDays('2026-11','2026-10-20'),
  mid:BUDGET_FORECAST.elapsedDays('2026-11','2026-11-10'),
  after:BUDGET_FORECAST.elapsedDays('2026-11','2026-12-05'),
  bad:BUDGET_FORECAST.elapsedDays('not-a-month','2026-11-10')
})`));
ok('a future period has zero elapsed days', elapsed.before === 0);
ok('a period in progress counts the days actually elapsed', elapsed.mid === 10, String(elapsed.mid));
ok('a closed period counts all of its days', elapsed.after === 30);
ok('an invalid period has no elapsed days', elapsed.bad === null);

/* The refusals are the point. */
const thin = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:780000,paid:20000,period:'2026-11',asOf:'2026-11-02'}))`));
ok('fewer than three elapsed days produces no projection', thin.projectionAvailable === false);
ok('the thin-period refusal is null rather than zero', thin.projected === null);
ok('the thin-period refusal says a rate from two days is noise', /noise/i.test(thin.reason), thin.reason);

const noBudget = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:null,paid:50000,period:'2026-11',asOf:'2026-11-15'}))`));
ok('a line with no registered amount is not projectable', noBudget.projectionAvailable === false);
ok('the no-budget refusal explains you cannot check a projection without a budget', /nothing to project against/i.test(noBudget.reason), noBudget.reason);

const future = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:100,paid:0,period:'2026-12',asOf:'2026-11-15'}))`));
ok('a period that has not started is not projectable', future.projectionAvailable === false);

/* A defensible projection shows its arithmetic. */
const good = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:780000,paid:300000,period:'2026-11',asOf:'2026-11-10'}))`));
ok('a period past the minimum projects', good.projectionAvailable === true);
ok('the projection is rate times month length', good.projected === Math.round((300000 / 10) * 30), String(good.projected));
ok('the projection states its elapsed and total days', good.elapsedDays === 10 && good.daysInMonth === 30);
ok('the projection states the daily rate it used', good.dailyRate === 30000, String(good.dailyRate));
ok('the projection states what is left to spend per remaining day', good.allowancePerRemainingDay === Math.round((780000 - 300000) / 20), String(good.allowancePerRemainingDay));
/* 2026-11 is closed at asOf 2026-11-30+, so this line must present a recorded
   total, not a projection. The distinction matters: one is arithmetic on what
   happened, the other is an estimate about what will. */
const closed = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:780000,paid:300000,period:'2026-11',asOf:'2026-12-05'}))`));
ok('a closed period reports a final total, not a projection', closed.final === true && closed.projected === 300000,
  JSON.stringify({final: closed.final, projected: closed.projected}));
ok('a closed period says in words that it is a recorded total', /period has closed/i.test(closed.basis), closed.basis);

const open = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.line('food',{budget:780000,paid:300000,period:'2026-11',asOf:'2026-11-10'}))`));
ok('an open period is described as projected from elapsed days', open.final === false && /from \d+ elapsed day/.test(open.basis), open.basis);
ok('the projection is not described as a commitment',
  /not a commitment/i.test(good.caveat) && !/guarantee|will be spent/i.test(good.caveat));
/* 300,000 over 10 days projects to 900,000 across 30 days, which is over the
   780,000 registered — so this case must be flagged, not waved through. */
ok('a projection over the registered amount is flagged', good.overBudget === true && good.variance === 120000,
  JSON.stringify({over: good.overBudget, variance: good.variance}));
ok('a projection inside the registered amount is not flagged',
  run(`JSON.stringify(BUDGET_FORECAST.line('x',{budget:900000,paid:90000,period:'2026-11',asOf:'2026-11-10'}).overBudget)`) === 'false');

/* The county build composes from the register and states its coverage. */
as(admin);
const county = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.build(AUTH.user,{countyId:'kisumu',period:'2026-11'}), function(k,v){ return k==='rows'?v.length:v; })`));
ok('the county projection reads the registered lines', county.ok === true && county.budgetTotal > 0, JSON.stringify(county.budgetTotal));
ok('the county projection reports projectable and unprojectable counts',
  typeof county.projectableLines === 'number' && typeof county.unprojectableLines === 'number');
ok('the county totals name their coverage limitation', /only the lines that could be projected/i.test(county.note));
const otherCounty = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.build(AUTH.user,{countyId:'homabay',period:'2026-11'}))`));
ok('another county reads its own register, not this one\'s lines', otherCounty.ok === true && otherCounty.budgetTotal !== county.budgetTotal,
  JSON.stringify({a: county.budgetTotal, b: otherCounty.budgetTotal}));

/* A reader with no finance capability is refused, not shown an empty month. */
const noCost = JSON.parse(run(`(function(){
  /* An HR account: no finance, cost or budget capability at all. A caregiver
     legitimately holds cost.view for their own transport, so that role proves
     nothing here. */
  const hr = DB.db.users.find(u=>u.roleId==='hr');
  AUTH.logout(); AUTH.login(hr.username,'LOMAMO2026');
  const f = BUDGET_FORECAST.build(AUTH.user,{countyId:'kisumu',period:'2026-11'});
  AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');
  return JSON.stringify({ok:f.ok, code:f.code||'', msg:f.msg||''});
})()`));
ok('a reader without a finance capability is refused', noCost.ok === false, JSON.stringify(noCost));
ok('that refusal is a capability refusal, not an empty register', noCost.code === 'budget_spend_authority', noCost.code);

/* An empty register is an empty register, not a projected zero. */
const emptyReg = JSON.parse(run(`(function(){
  const kept = DB.db.budgets; DB.db.budgets = [];
  const f = BUDGET_FORECAST.build(AUTH.user,{countyId:'kisumu',period:'2026-11'});
  DB.db.budgets = kept;
  return JSON.stringify({ok:f.ok, noLines:f.noLines, projected:f.projectedTotal, note:f.note});
})()`));
ok('a month with no registered line reports no lines', emptyReg.ok === true && emptyReg.noLines === true);
ok('an empty register is described as empty, not as a projection of zero', /empty register, not a projection of zero/i.test(emptyReg.note), emptyReg.note);
ok('an empty register projects nothing', emptyReg.projected === 0);

/* Transport legs are a declared reading, not an assumption. */
const oneWay = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.transportReading(AUTH.user,{legs:1}))`));
const twoWay = JSON.parse(run(`JSON.stringify(BUDGET_FORECAST.transportReading(AUTH.user,{legs:2}))`));
ok('one-way transport is read as a single leg', oneWay.reading === 'one-way' && oneWay.perLeg === oneWay.perTrip);
ok('two-way transport halves the trip standard into a leg', twoWay.perLeg === Math.round(twoWay.perTrip / 2), JSON.stringify(twoWay));
ok('the transport reading warns when the wrong declaration would overstate', /overstate transport/i.test(twoWay.basis), twoWay.basis);

/* =====================================================================
   Integration — the three panels render, and nothing scores a person
   ===================================================================== */
console.log('\nIntegration — the panels render for the roles that may see them\n');

const rendered = JSON.parse(run(`(function(){
  const out = {};
  DB.db.users.forEach(u=>u.active=true);
  AUTH.logout(); AUTH.login('director','LOMAMO2026');
  out.index = PERFORMANCE_INDEX.panel(AUTH.user).length;
  out.mail = MAIL.panel(AUTH.user).length;
  AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');
  out.forecast = BUDGET_FORECAST.panel(AUTH.user,{countyId:'kisumu',period:'2026-11'}).length;
  return JSON.stringify(out);
})()`));
ok('the index panel renders', rendered.index > 3000, String(rendered.index));
ok('the mail panel renders', rendered.mail > 300, String(rendered.mail));
ok('the projection panel renders', rendered.forecast > 1500, String(rendered.forecast));

const idxHtml = run(`(function(){AUTH.logout();AUTH.login('director','LOMAMO2026');return PERFORMANCE_INDEX.panel(AUTH.user);})()`);
ok('the index page says in words that it does not measure people', /does not measure people/i.test(idxHtml));
ok('the index page refuses to show a combined score', /not computed, by design/i.test(idxHtml));
/* The check that matters: when a metric is unavailable the page must not put a
   zero in its value slot. A zero reads as "all clear", which is the opposite of
   "the register cannot answer this". */
const unavailable = (idxHtml.match(/vl muted" style="font-size:15px;font-weight:600">([^<]*)</g) || [])
  .map(x => x.replace(/.*>/, ''));
ok('an unavailable figure is never rendered as a zero',
  unavailable.every(v => !/^\s*0\s*$/.test(v)), JSON.stringify(unavailable));

const fcHtml = run(`(function(){AUTH.logout();AUTH.login('kisumu.admin','LOMAMO2026');return BUDGET_FORECAST.panel(AUTH.user,{countyId:'kisumu',period:'2026-11'});})()`);
ok('the projection page labels itself as a projection from recorded history', /projection from recorded history/i.test(fcHtml));
ok('the projection page carries the "not a commitment" caveat', /not a commitment/i.test(fcHtml));

/* The menu and the capability map must agree with the routes. */
const ui = read('ui.js');
ok('the inbox is reachable from the menu', /id:'mail'/.test(ui));
ok('the index is reachable from reporting', /id:'performance'/.test(ui));
ok('both entries declare a capability', /mail:\['message\.use'\]/.test(ui) && /performance:\['report\.executive'/.test(ui));

const app = read('app.js');
ok('the mail route exists', /case 'mail':/.test(app));
ok('the performance route exists', /case 'performance':/.test(app));
ok('the budget export action exists', /'budget-export':/.test(app));
ok('the method ledger action exists', /'perf-ledger':/.test(app));

console.log(`\n${passed} checks passed\n`);
