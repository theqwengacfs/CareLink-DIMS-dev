/* =====================================================================
   v6121-donor-disclosure-gate.js — Batch 7 (prompt 1 / Q1)

   Prompt 1 was recorded as blocked on Q1 — the Foundation's disclosure rule.
   Half of that was true. The *rule* is still the Foundation's to state. The
   *enforcement* was not blocked on anything: the suppression arithmetic
   already existed and was tested on the server, and the donor screens simply
   did not use it. That is a defect, and it is fixed here.

   About half of these checks are refusals.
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

const gateSrc = read('donor_gate.js');
const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');

const G = (expr) => JSON.parse(run(`JSON.stringify(${expr})`));

/* =====================================================================
   The arithmetic — and that it cannot drift from the server
   ===================================================================== */
console.log('\nThe floor, and the mirror that keeps it honest\n');

ok('the floor is five people', run('DONOR_GATE.FLOOR') === 5);

/* The server rule is the authority. If someone changes one and not the other,
   this fails — which is the entire point of having two. */
const serverFloor = (() => {
  const src = fs.readFileSync(path.join(REPO, 'api', 'public-statistics.mjs'), 'utf8');
  const m = src.match(/SUPPRESSION_FLOOR\s*=\s*(\d+)/);
  return m ? Number(m[1]) : null;
})();
ok('the server file states a floor', serverFloor !== null, String(serverFloor));
ok('the client gate agrees with the server floor', run('DONOR_GATE.FLOOR') === serverFloor,
  `${run('DONOR_GATE.FLOOR')} vs ${serverFloor}`);
ok('the gate says which file it mirrors', /api\/public-statistics\.mjs/.test(G('DONOR_GATE.disclosure()').mirrors));

/* Cells at the boundary. */
ok('zero is shown, because zero people is not a disclosure',
  G("DONOR_GATE.cell(0,'none')").state === 'shown');
ok('one person is withheld', G("DONOR_GATE.cell(1,'one')").state === 'withheld');
ok('four people are withheld', G("DONOR_GATE.cell(4,'four')").state === 'withheld');
ok('five people are shown', G("DONOR_GATE.cell(5,'five')").state === 'shown');
ok('a withheld cell carries no value at all', G("DONOR_GATE.cell(3,'three')").value === null);
ok('a withheld cell explains itself', /no individual can be identified/i.test(G("DONOR_GATE.cell(3,'three')").reason));

/* Refusals, not approximations. */
ok('a figure that is not a whole count is refused, not rounded',
  G("DONOR_GATE.cell('12','text')").state === 'refused');
ok('a negative count is refused', G("DONOR_GATE.cell(-3,'neg')").state === 'refused');
ok('a fractional count is refused', G("DONOR_GATE.cell(4.5,'frac')").state === 'refused');
ok('an unreadable count is refused', G("DONOR_GATE.cell(NaN,'nan')").state === 'refused');
ok('a refused figure says so rather than printing zero',
  /could not be counted/i.test(G("DONOR_GATE.cell('x','y')").reason));
ok('figure() prints a dash, never a number, for anything withheld',
  G("DONOR_GATE.figure(3,'three')") === '—');
ok('figure() prints a dash for anything refused', G("DONOR_GATE.figure('x','y')") === '—');

/* =====================================================================
   Differenceable breakdowns
   ===================================================================== */
console.log('\nA breakdown that hides one cell is withheld in full\n');

const oneSmall = G("DONOR_GATE.partition([{label:'large',value:400},{label:'small',value:3}])");
ok('a breakdown hiding one cell is withheld in full', oneSmall.withheld === true);
ok('the large cell is withheld too, not just the small one',
  oneSmall.cells.every(c => c.state !== 'shown'));
ok('the withheld cells say why', /by subtraction/i.test(oneSmall.cells[0].reason));
ok('the note names the differencing risk', /subtracting what is shown/i.test(oneSmall.note), oneSmall.note);

const allBig = G("DONOR_GATE.partition([{label:'a',value:400},{label:'b',value:7}])");
ok('a breakdown where everything is above the floor is shown', allBig.withheld === false);
ok('every cell survives', allBig.cells.every(c => c.state === 'shown'));

const twoSmall = G("DONOR_GATE.partition([{label:'a',value:4},{label:'b',value:2},{label:'c',value:90}])");
ok('two small cells still withhold the whole breakdown (the big cell is the difference)',
  twoSmall.withheld === true);

/* Totals beside cells. */
const totalWithOneHidden = G("DONOR_GATE.totalIsSafe([{state:'shown',value:100},{state:'withheld',value:null}],100)");
ok('a total beside exactly one hidden cell is refused',
  totalWithOneHidden.ok === false);
ok('the refusal explains the subtraction risk', /by subtraction/i.test(totalWithOneHidden.reason));
const totalMismatch = G("DONOR_GATE.totalIsSafe([{state:'shown',value:100}],120)");
ok('a total that does not match its cells is refused', totalMismatch.ok === false);
ok('the mismatch is not silently corrected', /do not add up/i.test(totalMismatch.reason));
ok('a total that matches its cells is allowed',
  G("DONOR_GATE.totalIsSafe([{state:'shown',value:60},{state:'shown',value:40}],100)").ok === true);

/* =====================================================================
   Named review
   ===================================================================== */
console.log('\nA correct number is not a released number\n');

const noReview = G("DONOR_GATE.reviewed({state:'shown'},{})");
ok('a figure with no reviewer is not publishable', noReview.ok === false);
ok('the refusal says the number being correct is not enough',
  /does not make it released/i.test(noReview.reason));
ok('a reviewer with no date is refused',
  G("DONOR_GATE.reviewed({state:'shown'},{reviewedBy:'A. Otieno',basis:'board minute 12'})").ok === false);
ok('a reviewer with no basis is refused',
  G("DONOR_GATE.reviewed({state:'shown'},{reviewedBy:'A. Otieno',reviewedAt:'2026-12-01'})").ok === false);
ok('a complete release is accepted',
  G("DONOR_GATE.reviewed({state:'shown'},{reviewedBy:'A. Otieno',reviewedAt:'2026-12-01',basis:'board minute 12'})").ok === true);
ok('a release cannot un-suppress a withheld figure',
  G("DONOR_GATE.reviewed({state:'withheld'},{reviewedBy:'A. Otieno',reviewedAt:'2026-12-01',basis:'x'})").ok === false);

/* =====================================================================
   The surfaces actually use it
   ===================================================================== */
console.log('\nThe gate is on the surfaces, not just in a file\n');

run(`AUTH.logout(); AUTH.login('director','LOMAMO2026');`);
const donorScreen = run(`renderDonor(AUTH.user)`);
run(`AUTH.logout(); AUTH.login('caregiver.nyalenda','LOMAMO2026');`);
const scopedScreen = run(`renderDonor(AUTH.user)`);

ok('the donor screen renders', donorScreen.length > 2000, String(donorScreen.length));
ok('the donor screen prints the gate banner', /Aggregate only — small figures are withheld/.test(donorScreen));
ok('the banner names the open disclosure rule', /Q1/.test(donorScreen));
ok('the banner does not claim the rule is satisfied', !/satisfies the disclosure rule|compliant/i.test(donorScreen));
ok('the screen no longer claims identifiability protection without enforcing it',
  /withheld/.test(donorScreen));

/* The measured defect: a caregiver scoped to one ministry area used to get a
   286-patient cell. Now that single cell is a partition of one — which is the
   hard case, because a lone cell IS the total and cannot be differenced. */
const scopedText = scopedScreen.replace(/<[^>]+>/g, ' ');
ok('a single-area reader still receives an aggregate, not a refusal-everything page',
  scopedScreen.length > 1500, String(scopedScreen.length));
ok('the screen never names a patient', (() => {
  const names = G(`DB.db.patients.filter(p=>p.name).slice(0,300).map(p=>p.name)`);
  return names.filter(n => scopedText.includes(n)).length === 0;
})());

/* The honest measurement. On the synthetic 4,000-record register almost every
   cell is in the hundreds, so the floor of five only catches small populations.
   It does catch them: `focal.homabay` holds 10 patients and its support
   breakdown contains a Special bag count of 3. That figure must not print. */
run(`AUTH.logout(); AUTH.login('focal.homabay','LOMAMO2026');`);
const small = run(`(function(){
  const f = donorFigures(AUTH.user);
  const cells = f.counties.flatMap(c=>c.areas.map(a=>({label:a.name, value:f.patients.filter(x=>x.areaId===a.id).length}))).filter(r=>r.value>0);
  const sup = Object.values(f.support.reduce((a,x)=>{ (a[x.item]=a[x.item]||{item:x.item,qty:0}).qty+=x.qty; return a; },{}));
  return JSON.stringify({ cells, sup, patients: f.patients.length });
})()`);
const smallData = JSON.parse(small);
const smallFigures = [
  ...smallData.cells.map(c => c.value),
  ...smallData.sup.map(x => x.qty)
].filter(n => n > 0 && n < 5);

ok('this reader is small enough for the floor to matter', smallData.patients > 0 && smallData.patients < 50,
  String(smallData.patients));
ok('their data does contain a figure under five', smallFigures.length > 0, JSON.stringify(smallFigures));

const smallScreen = run(`renderDonor(AUTH.user)`);
const smallText = smallScreen.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/* The digits 1 to 4 do appear on the page — inside the sentence "counts of 1
   to 4 people are not published". That is the rule explaining itself. The
   check must look at the figure cells, not at prose. */
const figureCells = (() => {
  const cells = [];
  const re = /<td[^>]*class="[^"]*tnum[^"]*"[^>]*>([\s\S]*?)<\/td>|<b>([^<]*)<\/b>/g;
  let m;
  while ((m = re.exec(smallScreen))) cells.push((m[1] || m[2] || '').replace(/<[^>]+>/g, '').trim());
  return cells.filter(c => c !== '');
})();
ok('the withheld figures have figure cells to inspect', figureCells.length >= 4, String(figureCells.length));
ok('no figure cell prints a count under five',
  smallFigures.every(n => !figureCells.includes(String(n))),
  `cells ${JSON.stringify(figureCells)} still show ${JSON.stringify(smallFigures)}`);
ok('the withheld cells leave visible dashes rather than a blank table',
  (smallText.match(/—/g) || []).length >= 4);
run(`AUTH.logout(); AUTH.login('director','LOMAMO2026');`);

/* The printed report must behave the same as the screen. */
run(`AUTH.logout(); AUTH.login('director','LOMAMO2026');`);
const donorReport = run(`buildReportDocInner('donor',{},AUTH.user)`);
ok('the printed donor report renders', donorReport.length > 1500, String(donorReport.length));
ok('the printed report carries the same gate', /same gate as the on-screen donor summary/.test(donorReport));
ok('the printed report names Q1 rather than implying a legal basis',
  /Q1/.test(donorReport));
ok('the printed report says it is not a legal opinion', /not a legal opinion/i.test(donorReport));
ok('both surfaces read the same gate module',
  /DONOR_GATE/.test(read('views_care.js')) && /DONOR_GATE/.test(read('views_ops.js')));

/* No hand-rolled counting is left on the donor surfaces. */
ok('the donor screen has no bare patient count left',
  !/num\(f\.patients\.length\)/.test(read('views_care.js')));
ok('the donor report has no bare patient count left',
  !/\$\{f\.patients\.length\}/.test(read('views_ops.js')));

/* =====================================================================
   What it refuses to claim
   ===================================================================== */
console.log('\nWhat the module will not pretend to be\n');

const d = G('DONOR_GATE.disclosure()');
ok('it states the floor it uses', d.floor === 5);
ok('it lists what is enforced', d.enforced.length >= 4);
ok('it lists what is still open', d.open.length >= 3);
ok('it names the threshold as undecided rather than adopted',
  d.open.some(x => /threshold/i.test(x)));
ok('it names the legal basis as uncited, with the reason',
  d.open.some(x => /Kenyan-law|Data Protection Act/i.test(x)));
ok('it says a citation it cannot defend would be worse than none',
  /worse than not citing/i.test(gateSrc));
ok('it calls itself not a legal opinion', /not a legal opinion/i.test(d.statement));
ok('the module never cites a statute as satisfied compliance',
  !/complies with|in accordance with the Data Protection Act/i.test(gateSrc));

console.log(`\n${passed} checks passed\n`);
