/* ============================================================================
   v6138-identity-matches-what-the-account-can-open.js

   The estate-wide identity detector. Every earlier suite in this sequence
   hunted a leak on a named screen. This one stops naming screens: it renders
   every view as every role - 684 renders - and asks one question of each.

       the patient names a render prints
         ==
       the patients that same account can actually open

   Both directions. A name shown for a record the account cannot open is a
   disclosure. A name withheld from an account that CAN open the record is a
   different defect with the same consequence: the screen teaches the reader
   that it lies about what they hold. Both fail here.

   The finding this suite was written to catch - Leak 19 - is why it exists.
   `finance` is granted patient.list without patient.view.basic: it may
   enumerate the register for reconciliation and may not open a case. Five
   surfaces took "the account is in the county" as "the account may identify":
   the register (name, code, phone, village, GPS, weight, height, caregiver,
   72 dead Open buttons), the visits log, the requests page, and two clinic
   panels. 684 renders reported exactly those five and nothing else.

   Three probe mistakes are recorded here so they are not repeated:

   1. `contentFor(view)` with no user throws a TypeError from app.js on
      `roleId`; the throw was caught and every home page silently skipped.
      The signature is contentFor(view, params, user).
   2. A try/catch/continue hid the fact that the sweep itself was broken.
      The catch now prints the exception.
   3. `DB.db.users` keys people by `username`, not `id`. Sweeping `id` produced
      zero roles and a perfectly clean, perfectly empty result.
   ========================================================================== */
const { makeCtx } = require('./dom');
/* This is an identity/rendering audit, not a 4,000-patient seed benchmark.
   The local/file fixture in dom.js makes DB.load() synthesize the full
   reference dataset before seedDemo replaces it with 50 demo records. Boot as
   a hosted client so DB.load() starts empty; seedDemo below still gives this
   audit its complete demo roster, accounts and representative records. */
const { run } = makeCtx({
  setTimeout: () => 0,
  location: { hash: '', protocol: 'https:', origin: 'https://identity.test', host: 'identity.test', hostname: 'identity.test' }
});

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

run('DB.load(); DB.seedDemo();');

/* Every view the router can dispatch, not a chosen subset. The subset started
   at 18, grew to 25 when Leak 22 (pmi) was found outside it, and widening it to
   the full router found four more leaking surfaces in the same afternoon:
   attention, appointments, calendar and the liaison PDCA register.
   25 views = 684 renders = "zero leaks". 80 views = 2,880 renders = 7 leaks.
   A detector that samples is a detector that reports on its sample. */
const VIEWS = ('devices staffaccounts home attention patients patient pipeline boardworkspace visits pdca requests reviewqueue mail '
  + 'performance appointments liaison recon reports report referral archive targets finance budget procurement media consent publish '
  + 'policy staff leave forms form pharmacy careplans careplan schedule welfare vehicles trips audit history security users roles org '
  + 'workflows import health backup settings care care-resident care-incidents conditions delegation workplans studio messages calendar '
  + 'registry pr donor executive compare repeat programdays recognition evaluation library execconsole inventory equipmentloans interns '
  + 'ohs presence weather mergejournal quality indicators pmi').split(' ');
const users = JSON.parse(run('JSON.stringify(DB.db.users.map(u=>u.username))'));
const allNames = JSON.parse(run('JSON.stringify((DB.db.patients||[]).map(p=>p.name).filter(Boolean))'));

console.log('\nThe sweep is not vacuous\n');

ok('there is a population of roles to sweep', users.length >= 30, 'users=' + users.length);
ok('there is a register to leak', allNames.length === 50, 'names=' + allNames.length);

/* A render that shows a name it may show proves the probe can see names at
   all. Without this the zero below would also be what a broken string match
   returns. */
run("AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');");
const adminHome = String(run("contentFor('patients',{},AUTH.user)"));
ok('positive control: an account that can open records still names them',
   allNames.some(n => adminHome.includes(n)), 'the register is not blanked');
ok('positive control: and offers the action to open them',
   /data-act="open-patient"/.test(adminHome));

console.log('\nEvery surface, every role: names shown == records openable\n');

const seenRoles = new Set();   /* actually authorities, not roles */
let rendered = 0;
const leaks = [];
const overSuppressed = [];
/* Requests is paginated by status, not by page, so its identity column is a
   set we can compare exactly rather than sample. For every account it must
   hold: names printed == openable patients referenced by the rows shown. */
const requestsMismatch = [];

for (const u of users) {
  run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
  if (!run('!!AUTH.user')) { console.error('  login failed for ' + u); process.exitCode = 1; continue; }
  /* One account per ROLE was the dedupe, and a role is not an authority: there
     are 93 usernames, 36 role ids and 65 distinct authorities. The seven area
     coordinators share roleId `coordinator` and see different villages, so the
     first one rendered and the other six were skipped - the render sweep tested
     36 of 65 authorities and reported on its sample, which is the very mistake
     this suite was written to stop making about views. The key is now the
     authority itself: the cells the account is scoped to plus the records it can
     actually open. Accounts that differ only by name collapse; accounts that
     differ by area do not. */
  const authoritySig = run("(function(u){var s=(u.roleId||'')+'|'+((u.areaIds||[]).slice().sort().join(','))+'|'+(u.countyId||'')+'|'+DB.db.patients.filter(function(p){try{return !!repo.patient(u,p.id)}catch(e){return false}}).map(function(p){return p.id}).sort().join(',');return s;})(AUTH.user)");
  if (seenRoles.has(authoritySig)) continue;
  seenRoles.add(authoritySig);

  const openable = new Set(JSON.parse(run(
    "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
  const openableCodes = new Set(JSON.parse(run(
    "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.code))")));

  for (const v of VIEWS) {
    run('APPX.params={};');
    let t = '';
    try { t = String(run("contentFor('" + v + "',{},AUTH.user)")); }
    catch (e) { console.error('  THREW ' + u + '/' + v + ' ' + String(e.message).slice(0, 80)); process.exitCode = 1; continue; }
    if (!t || t.length < 300) continue;
    rendered += 1;

    /* Names first, then the identifiers that identify without a name. A
       CareLink code in a sentence identifies a person as surely as a name,
       and matching only names let Leak 20 through untouched: the data-quality
       screen printed twenty-five codes to an account that could open none. */
    const shown = new Set((t.match(/DEMO Patient \d+/g) || []));
    const leaked = [...shown].filter(n => !openable.has(n));
    const codeLeak = JSON.parse(run('JSON.stringify(DB.db.patients.map(p=>p.code).filter(Boolean))'))
      .filter(c => t.includes(c) && !openableCodes.has(c));
    if (leaked.length) leaks.push(u + '/' + v + ' -> ' + leaked.length + ' e.g. ' + leaked[0]);
    if (codeLeak.length) leaks.push(u + '/' + v + ' -> ' + codeLeak.length + ' by code e.g. ' + codeLeak[0]);

    if (v === 'requests' && !/Access denied/.test(t)) {
      const expected = new Set(JSON.parse(run(
        "JSON.stringify(repo.requests(AUTH.user).map(r=>DB.db.patients.find(p=>p.id===r.patientId)).filter(p=>p&&repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
      const same = expected.size === shown.size && [...expected].every(n => shown.has(n));
      if (!same) requestsMismatch.push(u + ' expected ' + expected.size + ' named ' + shown.size);
    }

    /* Over-suppression: a page that lives on the patient register, rendered
       for an account that can open records, and names none of them. An
       "Access denied" page is a refusal, not a suppression, and is excluded. */
    if (['patients', 'visits'].includes(v) && openable.size && shown.size === 0 && !/Access denied/.test(t)) {
      overSuppressed.push(u + '/' + v + ' can open ' + openable.size + ' names 0');
    }
  }
}

/* The floor is a guard against the sweep shrinking, which is exactly how two
   leaks survived: a narrow view list reported a clean estate. The coverage has
   now widened twice: 684 renders (25 hand-chosen views), 2,880 (the full router,
   80 views, 36 accounts) and 5,751 (the full router, 71 authorities, 93
   usernames). The floors sit at 5,000 renders and 68 authorities - far enough
   below the real figures to survive a view added or removed, far enough above
   the old ones that putting either narrowing back fails here rather than
   reporting a clean estate again.
   Injections that must fail both: keying the dedupe on roleId (renders fall to
   2,880, authorities to 36); truncating VIEWS to the 25-view list (684). */
ok('the sweep really rendered the estate', rendered >= 5000, 'renders=' + rendered);
ok('the sweep covers every authority, not one account per role', seenRoles.size >= 68,
   'authorities=' + seenRoles.size);
ok('no surface names a patient the account cannot open', leaks.length === 0, leaks.slice(0, 5).join(' | '));
ok('no register surface withholds names from an account that can open them',
   overSuppressed.length === 0, overSuppressed.slice(0, 5).join(' | '));
ok('the requests page names exactly the openable patients its rows refer to',
   requestsMismatch.length === 0, requestsMismatch.slice(0, 5).join(' | '));

console.log('\nThe roles that may enumerate but not identify are stated, not blank\n');

for (const u of ['finance.kisumu', 'president']) {
  run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
  const listed = run('repo.patientList(AUTH.user,{}).length');
  const openable = run("repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).length");
  const t = String(run("contentFor('patients',{},AUTH.user)"));
  ok(u + ' lists rows it cannot open (the enumeration grant is real)', listed > 0 && openable === 0,
     'listed=' + listed + ' openable=' + openable);
  ok(u + ' says which rows are withheld, per cell', /Not named to this account/.test(t));
  ok(u + ' explains why at page level', /patient\.view\.basic/.test(t) && /cannot open a patient record/.test(t));
  ok(u + ' offers no button to a record it cannot open', !/data-act="open-patient"/.test(t));
  ok(u + ' withholds contact detail with identity, not just the name',
     !/0700198277/.test(t) && /Contact and location withheld/.test(t));
}

console.log('\nFree text cannot be scanned for the thing it contains (Leak 28)\n');

/* Every check above matches recorded identifiers. A caregiver note is free
   text: "she missed the ART refill again, spoke to her mother" identifies the
   patient and describes her care without containing her recorded name. The
   demo register's notes are generic, so this path was clean in every sweep
   until a fixture wrote a note that names its own patient. */
{
  run('DB.db.careNotes=(DB.db.careNotes||[]).filter(n=>n.id!=="t-note-1");');
  run('DB.db.careNotes.push({id:"t-note-1",patientId:"p001",countyId:"kisumu",areaId:"nyalenda",'
    + 'kind:"barrier",body:"DEMO Patient 001 missed the ART refill again, spoke to her mother.",'
    + 'at:new Date().toISOString(),by:"caregiver.nyalenda"});');
  const BODY = 'missed the ART refill again';

  for (const [u, expect] of [['kisumu.admin', true], ['finance.kisumu', false], ['president', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const t = String(run("contentFor('patients',{},AUTH.user)"));
    if (expect) ok(u + ' reads the caregiver note on a record it may open', t.includes(BODY));
    else {
      ok(u + ' does not read a caregiver note on a record it cannot open', !t.includes(BODY));
      ok(u + ' is told a note exists but is withheld', /Note on file/.test(t) && /Withheld with identity/.test(t));
    }
  }
  run('DB.db.careNotes=(DB.db.careNotes||[]).filter(n=>n.id!=="t-note-1");');
}

console.log('\nEvery free-text field, not only the one that was found (Leak 29)\n');

/* The caregiver note taught that free text has to be gated rather than scanned.
   The same question applied to every other free-text field on a record that an
   enumerating account can list: a request `reason` reads "DEMO Patient 001
   transport to JOOTRH, mother accompanying" and identifies the patient just as
   well. Visit notes and concern details were already gated; this one was not. */
{
  run('DB.db.requests[0].reason="DEMO Patient 001 transport to JOOTRH, mother accompanying.";');
  const FRAGMENT = 'mother accompanying';
  for (const [u, expect] of [['kisumu.admin', true], ['finance.kisumu', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const t = String(run("contentFor('requests',{},AUTH.user)"));
    if (expect) ok(u + ' reads the free-text reason on a request it may open', t.includes(FRAGMENT));
    else {
      ok(u + ' reads no free-text reason that names a patient it cannot open', !t.includes(FRAGMENT));
      ok(u + ' is told the reason is withheld rather than left blank', /Reason withheld with/.test(t));
      ok(u + ' still sees the request number, which does not identify anyone', /HR-2026-/.test(t));
    }
  }
}

console.log('\nA free-text field is gated once, or it is gated nowhere (Leak 30)\n');

/* v6.11.36 gated the clinical priority block on the attention screen and left
   the administrative block a few lines below it printing `concern.detail` -
   free text, with the ministry area beside it. Gating one of two blocks that
   draw the same records is not a partial fix; it is a fix that makes the next
   screen look audited. */
{
  run('DB.db.concerns.forEach(c=>{c.detail="DEMO-ZZ "+String(c.detail||"")});');
  for (const [u, expect] of [['kisumu.admin', true], ['finance.kisumu', false], ['president', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const t = String(run("contentFor('attention',{},AUTH.user)"));
    if (expect) ok(u + ' reads concern detail on records it may open', t.includes('DEMO-ZZ'));
    else {
      ok(u + ' reads no concern detail that describes a patient it cannot open', !t.includes('DEMO-ZZ'));
      ok(u + ' is told the evidence is withheld rather than left blank', /Withheld with identity/.test(t));
    }
  }
  run('DB.db.concerns.forEach(c=>{c.detail=String(c.detail||"").replace(/^DEMO-ZZ /,"")});');
}

console.log('\nAn advisory is the most sensitive name on any screen (Leak 22)\n');

/* The demo register carries no retained discharge advisory, so this path is
   vacuous unless a fixture supplies one. The two branches are asserted
   separately: a reader who may open the record is named it, a reader who may
   not gets the flag and the reason. */
{
  /* Rendering the pmi view seeds an advisory of its own, so the fixture must
     establish its own state rather than assume a clean register. The first
     version of this block asserted "exactly 2" and broke the moment the sweep
     grew a view - an order-dependent test is a test that will fail for the
     wrong reason later. */
  run('DB.db.patients.forEach(p=>{delete p.dischargeAdvisory;});');
  run('DB.db.patients[5].dischargeAdvisory={flagged:true};DB.db.patients[9].dischargeAdvisory={flagged:true};');
  const flaggedNames = JSON.parse(run('JSON.stringify(DB.db.patients.filter(p=>p.dischargeAdvisory).map(p=>p.name))'));
  ok('the fixture really carries an advisory', flaggedNames.length === 2, 'flagged=' + flaggedNames.length);

  for (const [u, expectNames] of [['kisumu.admin', true], ['finance.kisumu', false], ['president', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const banner = String(run('DISCHARGE_HARDCOPY.watchlistBannerFor(DB.db.patients,AUTH.user)'));
    const cardHtml = String(run('DISCHARGE_HARDCOPY.watchlistSummaryCard(AUTH.user)'));
    const named = flaggedNames.filter(n => banner.includes(n) || cardHtml.includes(n)).length;
    if (expectNames) ok(u + ' is named the advisory it may open', named === 2, 'named=' + named);
    else {
      ok(u + ' is shown no advisory identity it cannot open', named === 0, 'named=' + named);
      ok(u + ' is told the identity is withheld', /identity withheld|Not named to this account/.test(banner + cardHtml));
      ok(u + ' still sees that the advisory exists, which is the safety signal', /Prior advisory recorded/.test(banner));
    }
  }
  run('DB.db.patients.forEach(p=>{delete p.dischargeAdvisory;});');
}

console.log('\nGenerated prose is a surface too (Leak 21)\n');

/* The render sweep cannot see the assistant: its answers are produced strings,
   not views. The gate was `patient.list`, which is permission to enumerate,
   and the finance officer and the president both hold it while being able to
   open nothing - so "visit plan" and "highest risk" returned five patient
   names each. The gate now asks what opening a record asks, and both
   directions are asserted here: nothing outside the list, and the names still
   there for an account that may open its records. */
{
  const QUESTIONS = ['visit plan', 'highest risk', 'concerns in my caseload'];
  let aiLeaks = 0, aiSawNames = 0;
  for (const u of ['finance.kisumu', 'president', 'kisumu.admin', 'coord.nyalenda']) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const openableNames = new Set(JSON.parse(run(
      "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
    let mine = 0;
    for (const q of QUESTIONS) {
      const a = String(run('AI.answer(AUTH.user,' + JSON.stringify(q) + ').text'));
      const named = a.match(/DEMO Patient \d+/g) || [];
      named.forEach(n => { if (!openableNames.has(n)) aiLeaks += 1; else mine += 1; });
    }
    if (openableNames.size) aiSawNames += mine;
  }
  ok('the assistant names no patient its reader cannot open', aiLeaks === 0, 'leaked=' + aiLeaks);
  ok('the assistant still names patients for accounts that can open them', aiSawNames > 0, 'named=' + aiSawNames);

  /* Counting and naming are separate entitlements. The first attempt at this
     fix gated both, and told the finance officer that patient records were
     "not within your authority" while removing 36 records from its own
     reconciliation figures - the v6.11.30 over-suppression defect in a new
     place. A count is not an identity. */
  const financeCounts = (() => {
    run("AUTH.logout(); AUTH.login('finance.kisumu','LOMAMO2026');");
    return run('JSON.stringify(AI.context(AUTH.user).patients)');
  })();
  ok('the assistant still gives an enumerating account its reconciliation counts',
     JSON.parse(financeCounts).total > 0, financeCounts);
  const financeAnswer = (() => {
    run("AUTH.logout(); AUTH.login('finance.kisumu','LOMAMO2026');");
    return String(run('AI.answer(AUTH.user,"caseload").text'));
  })();
  ok('and does not tell that account patient records are out of its authority',
     !/not within your authority/.test(financeAnswer), financeAnswer.slice(0, 80));
  ok('but says plainly that the households are not named to it',
     /not named to this account/.test(String((() => {
       run("AUTH.logout(); AUTH.login('finance.kisumu','LOMAMO2026');");
       return run('AI.answer(AUTH.user,"visit plan").text');
     })())));
}

console.log('\nA code in a sentence is still an identifier (Leak 20)\n');

/* The data-quality layer writes identifiers into prose. "LOM-NYA-1001 has no
   assessment intake date" is a sentence, and a detector matching names cannot
   see a code inside it - which is exactly how this survived the sweep above
   until the sweep was extended to codes. Two producers format these sentences:
   DQ6.scan() and DQ_RULES.scan(). Both now ask donorPatientLabel(). */
for (const u of ['kisumu.admin', 'finance.kisumu']) {
  run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
  const canOpen = run("repo.patientList(AUTH.user,{}).some(p=>!!repo.patient(AUTH.user,p.id))");
  const t = String(run("contentFor('quality',{},AUTH.user)"));
  const codes = (t.match(/LOM-[A-Z]{3}-\d{4}/g) || []).length;
  const dq = run('DQ6.scan(AUTH.user).length');
  const rules = run('DQ_RULES.scan(AUTH.user).length');
  if (canOpen) {
    ok(u + ' reads the CareLink code for records it may open', codes > 0, 'codes=' + codes);
  } else {
    ok(u + ' reads no CareLink code on the data-quality screen', codes === 0, 'codes=' + codes);
    ok(u + ' is told why, not left blank', (t.match(/A record you cannot open/g) || []).length > 0);
    ok(u + ' still gets every finding it is entitled to count', dq > 0 && rules > 0, 'dq=' + dq + ' rules=' + rules);
  }
}
/* The counts must be identical across the two accounts: withholding the code
   changes what is printed, never what is found. */
run("AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');");
const adminCounts = [run('DQ6.scan(AUTH.user).length'), run('DQ_RULES.scan(AUTH.user).length')].join('/');
run("AUTH.logout(); AUTH.login('finance.kisumu','LOMAMO2026');");
const financeCounts = [run('DQ6.scan(AUTH.user).length'), run('DQ_RULES.scan(AUTH.user).length')].join('/');
ok('withholding the identifier changes nothing that is counted', adminCounts === financeCounts,
   'admin=' + adminCounts + ' finance=' + financeCounts);

/* ---- the same rule, in the file a user actually downloads -----------------
   Every check above reads v6/src/*. The artefact that ships is the built
   bundle, assembled by concatenation; it can be stale, out of order, or
   missing a module while all of the above stays green. bundle-boot proves the
   bundle runs; this proves the disclosure rule runs inside it. */
console.log('\nA modal is a surface too (Leak 31)\n');

/* The render sweep cannot reach a modal: it is built by a click, not by the
   router. The discharge-review modal printed the patient's name, their code and
   the clinician's discharge reason to every account that may merely list them,
   and it offers the action "Review" - which those accounts cannot perform. */
{
  run("(function(){var p=DB.db.patients[2];p.status='discharge_recommended';"
    + "p.dischargeRecommendation={reason:'Care goals met after 210 days.'};})()");
  const TARGET = run('DB.db.patients[2].name');
  run('globalThis.__m=null;globalThis.__om=openModal;openModal=function(c){globalThis.__m=c;return globalThis.__om(c);};');

  for (const [u, expect] of [['kisumu.admin', true], ['finance.kisumu', false], ['president', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    run('globalThis.__m=null;');
    run("ACTIONS['discharge-review']({})");
    const body = String(run('(globalThis.__m&&globalThis.__m.body)||""'));
    ok(u + ' opens the discharge-review modal', body.length > 0, 'len=' + body.length);
    if (expect) ok(u + ' reads the name and reason in the modal it may act on', body.includes(TARGET) && /Care goals met/.test(body));
    else {
      ok(u + ' reads no patient name in the modal it cannot act on', !body.includes(TARGET));
      ok(u + ' reads no clinical discharge reason there either', !/Care goals met/.test(body));
      ok(u + ' is told the identity is withheld rather than shown a blank', /Withheld with identity|Not named to this account/.test(body));
    }
  }
  run('openModal=globalThis.__om;');
}

console.log('\nA gate on the button is not a gate on the surface (Leak 32)\n');

/* The Resolve-concern button was capability-gated in the view, and the ACTION
   behind it was not - so any caller reached a modal printing the concern detail
   and the resolution form. Both layers are checked here, because a UI gate is a
   suggestion and the action is the boundary. */
{
  run('DB.db.concerns[0].detail="ZCONCERN " + String(DB.db.concerns[0].detail||"");');
  const CID = run('DB.db.concerns[0].id');
  run('globalThis.__m=null;globalThis.__om2=openModal;openModal=function(c){globalThis.__m=c;return globalThis.__om2(c);};');

  run("AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');");
  run('globalThis.__m=null;');
  run("ACTIONS['resolve-concern']({id:" + JSON.stringify(CID) + "})");
  const adminBody = String(run('(globalThis.__m&&globalThis.__m.body)||""'));
  ok('a reader who may resolve a concern sees its detail', /ZCONCERN/.test(adminBody));

  for (const u of ['finance.kisumu', 'president']) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    run('globalThis.__m=null;');
    run("ACTIONS['resolve-concern']({id:" + JSON.stringify(CID) + "})");
    const body = String(run('(globalThis.__m&&globalThis.__m.body)||""'));
    ok(u + ' cannot open the resolve-concern modal at all', body.length === 0, 'len=' + body.length);
  }
  run('openModal=globalThis.__om2;');
  run('DB.db.concerns[0].detail=String(DB.db.concerns[0].detail||"").replace(/^ZCONCERN /,"");');
}

console.log('\nA report type is a surface\n');

/* `report` is one view with many types behind a parameter, so the view sweep
   only ever rendered whichever type it defaulted to. Checking each type is
   still right - a parameterised view has as many surfaces as it has
   parameters.
   CORRECTION, recorded rather than quietly dropped: this was first written up
   as a finding, because the patient-days table prints `r.p.code` and
   `r.p.name` with no gate of its own. It is not a leak. Six roles reach that
   report and every one of them can open every row it lists - `listable ==
   openable` for all six - because the capability gate upstream refuses the
   report to the two roles that can only enumerate. The column was given a gate
   anyway, as defence in depth, but the claim "Leak 35" was wrong and is
   withdrawn. A table that names only records its reader can open is doing what
   it should. */
{
  const TYPES = ['patient_figures', 'patient_days', 'expenditure', 'weekly_indicators', 'referral', 'executive', 'departmental'];
  for (const [u, expect] of [['kisumu.admin', true], ['finance.kisumu', false], ['president', false]]) {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const openable = new Set(JSON.parse(run(
      "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
    let rendered = 0, leaked = 0, named = 0;
    for (const t of TYPES) {
      let out = '';
      try { out = String(run('contentFor("report",{type:' + JSON.stringify(t) + '},AUTH.user)')); } catch (_e) { continue; }
      if (out.length < 300) continue;
      rendered += 1;
      leaked += allNames.filter(n => out.includes(n) && !openable.has(n)).length;
      named += allNames.filter(n => out.includes(n) && openable.has(n)).length;
    }
    ok(u + ': every report type rendered', rendered >= 2, 'types=' + rendered);
    if (expect) {
      /* The positive control has to be a report that actually renders a table.
         The first version asserted `true`, and the fault injection that should
         have caught the ungated patient-days table passed instead. */
      ok(u + ' reads patient names in a report it may open', named > 0, 'named=' + named);
    } else {
      ok(u + ' is refused the patient-days report altogether',
         !/LOM-[A-Z]{3}-\d{4}/.test(String(run('contentFor("report",{type:"patient_days"},AUTH.user)'))));
      ok(u + ' is shown no patient name in any report type', leaked === 0, 'leaked=' + leaked);
    }
  }
}

console.log('\nEvery modal action, not the one that was noticed (Leaks 33-34)\n');

/* A modal is not a view, so the sweep cannot reach any of them. Rather than
   check the one modal that was found, drive every registered action and ask
   what its body would print. 614 actions; four surfaces were listing every
   enumerated patient as a select option with their name on it - a form picker,
   a request picker, an urgent-case picker and a publication picker - and the
   finance officer and president were offered 36-50 names to choose from. */
{
  run("DB.db.patients[2].status='discharge_recommended';DB.db.patients[2].dischargeRecommendation={reason:'Care goals met.'};");
  const actions = JSON.parse(run('JSON.stringify(Object.keys(ACTIONS))'));
  const PROBE_PATIENT = run('DB.db.patients[0].id');
  const PROBE_REQUEST = run('(DB.db.requests[0]||{}).id');
  ok('the action registry is discoverable', actions.length > 500, 'actions=' + actions.length);

  run('globalThis.__m=null;globalThis.__om3=openModal;openModal=function(c){globalThis.__m=c;return null;};');
  run('globalThis.__ot3=toast;toast=function(){return null;};');

  const audit = (u) => {
    run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const openable = new Set(JSON.parse(run(
      "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
    const offenders = [];
    let modals = 0, namedOpenable = 0;
    for (const a of actions) {
      /* The audit reads the title and subtitle as well as the body. Leak 39
         (the PDCA/discharge summary) put the patient's name, code, county,
         village and days in the programme in the modal TITLE, above a body
         that had already been scoped and said it was unavailable. An audit
         that reads one channel reports on one channel. */
      /* An action keyed on a patient id will not fire for a concern id. The
         first version of this audit passed {id:"cnp001"} to everything, so
         `open-note` - which takes a patient id and printed the patient's name
         and code - never opened during the audit at all, and the audit
         reported it clean. Each action is now tried with several plausible
         targets; opening the same modal twice is harmless because only the
         body is inspected. */
      let body = '';
      for (const probeId of ["cnp001", PROBE_PATIENT, PROBE_REQUEST]) {
        run('globalThis.__m=null;');
        try { run('ACTIONS[' + JSON.stringify(a) + ']({id:' + JSON.stringify(probeId) + '})'); } catch (_e) { /* next probe */ }
        const b = String(run('(function(){var m=globalThis.__m;if(!m)return "";return String(m.title||"")+" \u00b7 "+String(m.sub||"")+" "+String(m.body||"");})()'));
        if (b) { body = b; break; }
      }
      if (!body) continue;
      modals += 1;
      const bad = allNamesForAudit.filter(n => body.includes(n) && !openable.has(n));
      if (bad.length) offenders.push(a + ':' + bad.length);
      /* The positive control cannot be "an entitled account has offenders" -
         by definition it has none. It must be "an entitled account is still
         SHOWN names", which is what proves the audit can see a name at all. */
      if (allNamesForAudit.some(n => body.includes(n) && openable.has(n))) namedOpenable += 1;
    }
    return { offenders, modals, namedOpenable };
  };
  const allNamesForAudit = JSON.parse(run('JSON.stringify(DB.db.patients.map(p=>p.name))'));

  const admin = audit('kisumu.admin');
  /* The width of the probe is part of the audit, not an implementation detail.
     Passing one placeholder to every action opened 80 modals; passing a concern,
     a patient and a request id opens 89 and names 11 → 17 entitled patients. The
     older, narrower probe reported the whole patient-keyed category - the
     largest one in the registry - as clean because it never opened it. If this
     number ever falls back, the audit has gone quiet again.
     Fault injection, both gates removed from both modules: the two assertions
     below fail with `open-hosp-followup:1 open-tca:1` for each account. Removing
     either gate alone leaves the other holding - the assertion is a conjunction
     and is stated as one. */
  ok('the modal audit really opened modals', admin.modals >= 85, 'modals=' + admin.modals);
  ok('the modal probes reach the patient-keyed actions', admin.namedOpenable >= 15,
     'modals naming an openable patient=' + admin.namedOpenable);
  ok('an entitled account is still offered patient names in its modals', admin.namedOpenable > 0,
     'modals naming an openable patient=' + admin.namedOpenable);

  for (const u of ['finance.kisumu', 'president']) {
    const r = audit(u);
    ok('no modal offers ' + u + ' a patient it cannot open', r.offenders.length === 0,
       r.offenders.slice(0, 5).join(' '));
  }
  run('openModal=globalThis.__om3;toast=globalThis.__ot3;');
}

console.log('\nThe shipped artefact enforces it too\n');
{
  const fs = require('node:fs');
  const vm = require('node:vm');
  const bundle = 'v6/LOMAMO-CareLink-DIMS-v6.0.html';
  const html = fs.readFileSync(bundle, 'utf8');
  ok('the bundle carries the shared identity predicate', /function donorMayNamePatient/.test(html));

  const store = new Map();
  const el = (tag = 'div') => ({ tagName: tag, style: { setProperty() {} }, dataset: {}, children: [], value: '', checked: false,
    className: '', classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { this.children.push(c); return c; }, remove() {}, setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, focus() {}, click() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    insertAdjacentHTML() {}, replaceChildren() {}, closest() { return null; },
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html || ''; } });
  const root = el('div'); root.id = 'root';
  const ctx = { console,
    localStorage: { get length() { return store.size; }, key: i => [...store.keys()][i] ?? null, getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    sessionStorage: { get length() { return 0; }, key: () => null, getItem: () => null, setItem() {}, removeItem() {} },
    Blob: class { constructor(a) { this.size = String(a[0] || '').length; } }, URL: { createObjectURL: () => 'b', revokeObjectURL() {} },
    document: { addEventListener() {}, querySelector(s) { return s === '#root' ? root : el(); }, querySelectorAll() { return []; },
      createElement: el, body: { appendChild() {}, removeChild() {}, classList: { add() {}, remove() {} } },
      head: { appendChild() {} }, documentElement: { setAttribute() {}, style: { setProperty() {} } }, hidden: false, visibilityState: 'visible' },
    window: { addEventListener() {}, LOGO: '', scrollTo() {}, print() {}, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }) },
    navigator: { userAgent: 'synthetic', onLine: true },
    setTimeout: f => { try { f && f(); } catch (e) { throw e; } }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    AbortController, Date, Math, JSON, Intl, Promise, TextEncoder, TextDecoder,
    crypto: require('node:crypto').webcrypto,
    indexedDB: new (require('fake-indexeddb').IDBFactory)(),
    FormData: class { get() { return ''; } forEach() {} }, fetch: () => Promise.reject(new Error('offline')),
    location: { hash: '', protocol: 'https:', host: 'carelink.test', pathname: '/' }, history: { replaceState() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } } };
  ctx.globalThis = ctx; vm.createContext(ctx);
  const blocks = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(x => x.trim().length > 1000);
  for (const b of blocks) vm.runInContext(b, ctx, { filename: bundle });
  const R = c => vm.runInContext(c, ctx);
  R('DB.load(); DB.seedDemo();');

  ok('the artefact is the version that carries the fix', String(R("DB.db.settings.version||APP.version||''")).length > 0);
  const artefactLeaks = [];
  for (const u of ['finance.kisumu', 'president']) {
    R("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    const openable = new Set(JSON.parse(R("JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
    ok(u + ' opens no record in the artefact either, so the test is about a real refusal', openable.size === 0);
    for (const v of ['patients', 'visits', 'requests', 'home']) {
      const t = String(R("contentFor('" + v + "',{},AUTH.user)"));
      const bad = allNames.filter(n => t.includes(n) && !openable.has(n));
      if (bad.length) artefactLeaks.push(u + '/' + v + ' -> ' + bad.length);
    }
  }
  ok('the shipped bundle names no patient those accounts cannot open', artefactLeaks.length === 0, artefactLeaks.join(' | '));

  /* The greeting check above greps the bundle. This runs it. Three free-text
     fields carry a fixture that names its own patient, and the shipped file is
     asked which accounts can read them - the fixes are only real if they are
     in the artefact, since the artefact is the only thing a user downloads. */
  const fixture = () => {
    R('DB.db.careNotes=(DB.db.careNotes||[]).filter(n=>n.id!=="b-note");');
    R('DB.db.careNotes.push({id:"b-note",patientId:"p001",countyId:"kisumu",areaId:"nyalenda",kind:"barrier",'
      + 'body:"BUNDLE-NOTE missed the ART refill again.",at:new Date().toISOString(),by:"caregiver.nyalenda"});');
    R('DB.db.requests[0].reason="BUNDLE-REASON transport, mother accompanying.";');
    R('DB.db.concerns.forEach(c=>{c.detail="BUNDLE-DETAIL "+String(c.detail||"");});');
  };
  fixture();
  const artefactText = {};
  for (const u of ['kisumu.admin', 'finance.kisumu', 'president']) {
    R("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");
    artefactText[u] = String(R('contentFor("patients",{},AUTH.user)'))
      + String(R('contentFor("requests",{},AUTH.user)'))
      + String(R('contentFor("attention",{},AUTH.user)'));
  }
  ok('the artefact still shows free text to an account that may open the record',
     /BUNDLE-NOTE/.test(artefactText['kisumu.admin']));
  for (const u of ['finance.kisumu', 'president']) {
    ok('the artefact withholds the caregiver note body from ' + u, !/BUNDLE-NOTE/.test(artefactText[u]));
    ok('the artefact withholds the request reason from ' + u, !/BUNDLE-REASON/.test(artefactText[u]));
    ok('the artefact withholds the concern detail from ' + u, !/BUNDLE-DETAIL/.test(artefactText[u]));
  }
}

console.log('\n' + passed + ' checks passed');
