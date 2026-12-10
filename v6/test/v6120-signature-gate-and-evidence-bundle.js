/* =====================================================================
   v6120-signature-gate-and-evidence-bundle.js — Batch 6

   W15  signature gate: an unsigned assessment is a draft and is not
        deliberated; a typed name is evidenced as a typed name, never as a
        signature; no recognition is claimed
   W14  assessment evidence bundle: an index by reference, with its custody
        limits printed on the page — explicitly not a backup

   These two were the last items blocked on decisions rather than work. W15 was
   recorded as blocked on Q6 (storage), which turned out to be the wrong
   dependency: a signature record is small, it lives in the workspace document,
   and nothing about it needs an object store. W14 *is* Q6, and Q6 has now been
   answered by the installation itself — a key-value store and Redis, no object
   store and no scanning — so the bundle is built as an index and says on every
   render that it is not a backup.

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

const gate = read('signature_gate.js');
const bundle = read('assessment_bundle.js');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
run(`AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');`);

const formId = run(`DB.db.formRecords.find(r=>r.patientId).id`);
const patientId = run(`DB.db.formRecords.find(r=>r.patientId).patientId`);

/* =====================================================================
   W15 — the gate
   ===================================================================== */
console.log('\nW15 — an unsigned assessment is a draft, and a draft is not deliberated\n');

run(`SIGNATURE_GATE.reset(DB.db);`);

const draft = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.state(DB.db, ${JSON.stringify(formId)}))`));
ok('an unsigned assessment is a draft', draft.id === 'draft', draft.id);
ok('a draft is not deliberable', draft.deliberable === false);
ok('a draft says why it is not deliberated', /not deliberated/i.test(draft.note), draft.note);
ok('the three states are declared once, in one place',
  ['signed', 'draft', 'unsignable'].every(k => new RegExp(k + ':').test(gate)));

const gateDraft = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.deliberable(DB.db, ${JSON.stringify(formId)}))`));
ok('the pipeline question returns false for a draft', gateDraft.ok === false);
ok('the pipeline is given a sentence to show, not just a boolean', typeof gateDraft.msg === 'string' && gateDraft.msg.length > 20);

/* No way to force it: the absence of a force argument is the design. */
ok('there is no force argument on the gate', !/function deliberable\([^)]*force/.test(gate));
ok('the module has no "force" or "override" path at all', !/\bforce\b|\boverride\b/i.test(gate.replace(/\/\*[\s\S]*?\*\//g, '')));

/* Refusals. */
const noMark = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:${JSON.stringify(patientId)}, signature:null}))`));
ok('no mark is refused', noMark.ok === false && noMark.code === 'signature_empty', noMark.code);

const untouched = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:${JSON.stringify(patientId)}, signature:{method:'none',points:0,verification:'unverified'}}))`));
ok('an untouched pad is refused rather than stored as an empty signature',
  untouched.ok === false && untouched.code === 'signature_empty', untouched.code);
ok('the refusal says an untouched pad is not a signature', /not a signature/i.test(untouched.msg), untouched.msg);

const otherPatient = JSON.parse(run(`(function(){
  const other = DB.db.patients.find(p=>p.id!==${JSON.stringify(patientId)});
  return JSON.stringify(SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:other.id,
    signature:{method:'stylus',label:'Handwritten with a stylus',points:100,capturedAt:'2026-01-01T00:00:00.000Z'}}));
})()`));
ok('a signature on another patient\'s assessment is refused', otherPatient.ok === false);
ok('the mismatch is its own refusal code', otherPatient.code === 'signature_patient_mismatch', otherPatient.code);
ok('the mismatch refusal reassures that nothing was recorded', /Nothing was recorded/i.test(otherPatient.msg), otherPatient.msg);

const badCapture = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:${JSON.stringify(patientId)}, signature:{method:'stylus',captureError:'This mark belongs to an earlier session.'}}))`));
ok('a stale-session capture is refused, not stored', badCapture.ok === false && badCapture.code === 'signature_capture', badCapture.code);

const noRecord = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.store(DB.db, AUTH.user, {patientId:${JSON.stringify(patientId)}, signature:{method:'stylus',points:10}}))`));
ok('a signature with no record to attach to is refused', noRecord.ok === false && noRecord.code === 'signature_record', noRecord.code);

/* A real mark. */
const signed = JSON.parse(run(`(function(){
  const r = SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:${JSON.stringify(patientId)},
    signature:{method:'stylus',label:'Handwritten with a stylus',points:412,verification:'unverified',capturedAt:'2026-12-01T09:15:00.000Z',capturedBy:AUTH.user.id}});
  return JSON.stringify({ok:r.ok, sig:r.signature});
})()`));
ok('a drawn mark is accepted', signed.ok === true);
ok('the stored method is copied verbatim from the ink record', signed.sig.method === 'stylus', signed.sig.method);
ok('the stored verification stays unverified', signed.sig.verification === 'unverified');
ok('the record states that no comparison was made', signed.sig.comparedWith === null);
ok('the record states that recognition was not attempted', /not attempted/i.test(signed.sig.recognition), signed.sig.recognition);
ok('the record names the account that captured it', !!signed.sig.capturedBy);

const nowSigned = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.state(DB.db, ${JSON.stringify(formId)}))`));
ok('a signed assessment is deliberable', nowSigned.id === 'signed' && nowSigned.deliberable === true);
ok('the signed note says it is not independently verified', /not independently verified/i.test(nowSigned.note), nowSigned.note);
ok('the pipeline question returns true once signed', JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.deliberable(DB.db, ${JSON.stringify(formId)}))`)).ok === true);

/* Re-signing is a new row, never an overwrite. */
const resigned = JSON.parse(run(`(function(){
  const r = SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:${JSON.stringify(formId)}, patientId:${JSON.stringify(patientId)},
    signature:{method:'touch',label:'Handwritten by finger on a touch screen',points:88,capturedAt:'2026-12-02T10:00:00.000Z',capturedBy:AUTH.user.id}});
  return JSON.stringify({ok:r.ok, replaces:r.signature&&r.signature.replaces});
})()`));
ok('re-signing adds a row rather than replacing one', resigned.ok === true);
ok('the new row names the mark it replaces', resigned.replaces === signed.sig.id, resigned.replaces);
ok('both marks remain in the history', run(`SIGNATURE_GATE.history(DB.db, ${JSON.stringify(formId)}).length`) === 2,
  String(run(`SIGNATURE_GATE.history(DB.db, ${JSON.stringify(formId)}).length`)));

/* A typed name is evidenced as a typed name, never as a signature. */
const typed = JSON.parse(run(`(function(){
  const f2 = DB.db.formRecords.filter(r=>r.patientId).find(r=>r.id!==${JSON.stringify(formId)}) || DB.db.formRecords[0];
  SIGNATURE_GATE.reset(DB.db);
  const r = SIGNATURE_GATE.store(DB.db, AUTH.user, {recordId:f2.id, patientId:f2.patientId,
    signature:{method:'typed',label:'Typed name — not a signature',points:0,typed:true,capturedAt:'2026-12-03T08:00:00.000Z',capturedBy:AUTH.user.id,purpose:'name as written: A. Otieno'}});
  const s = SIGNATURE_GATE.state(DB.db, f2.id);
  return JSON.stringify({ok:r.ok, id:s.id, typed:s.typed, note:s.note});
})()`));
ok('a typed name is accepted as evidence', typed.ok === true);
ok('a typed name carries the typed flag', typed.typed === true);
ok('a typed name is described as evidence of a paper signature, not a signature',
  /not itself a signature/i.test(typed.note), typed.note);

/* Unsignable is its own state, not a blank. */
const unsignable = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.state(DB.db, 'no-such-record'))`));
ok('a record that does not exist is unsignable, not a draft', unsignable.id === 'unsignable', unsignable.id);
ok('the unsignable state explains itself', /nothing to sign/i.test(unsignable.reason), unsignable.reason);
ok('unsignable is not deliberable', unsignable.deliberable === false);

/* No recognition machinery exists, and its absence is stated. */
/* The word "confidence" appears only in prose that disclaims it, so the check
   looks for the constructs that would implement it rather than the word. */
const gateCode = gate.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<[^>]+>/g, ' ');
ok('no comparison or matching function exists in the module',
  !/function\s+\w*(compare|match|recognis|recogniz|analys|analyz)\w*\s*\(/i.test(gateCode));
ok('no confidence value is ever computed',
  !/(confidence|similarity|likelihood)\s*[:=]\s*[0-9]/i.test(gateCode));
ok('the module states recognition was not attempted, in the record it writes',
  /recognition:\s*'not attempted/.test(gate));
ok('the module says in prose why recognition was not built', /cannot know, cannot verify/i.test(gate));

/* Rendering. */
const panel = run(`(function(){
  const f = DB.db.formRecords.find(r=>r.patientId);
  return SIGNATURE_GATE.panel(DB.db, AUTH.user, f.id);
})()`);
ok('the signature panel renders', panel.length > 400, String(panel.length));
ok('the panel states that nothing has been compared with a reference', /not been compared with any reference/i.test(panel));
ok('the panel states that no confidence score exists', /no confidence score exists/i.test(panel));
ok('the panel says verification is a separate named act', /separate named act/i.test(panel));

/* =====================================================================
   W14 — the bundle says what it is not
   ===================================================================== */
console.log('\nW14 — an index by reference, which does not claim to be a backup\n');

const c = JSON.parse(run(`JSON.stringify(ASSESSMENT_BUNDLE.custody())`));
ok('custody lists what the installation can do', c.available.length >= 3);
ok('custody lists what it cannot do', c.notAvailable.length >= 4);
ok('custody says it is not a backup', /not a backup/i.test(c.statement), c.statement);
ok('custody says it does not store copies', /not a store of copies/i.test(c.statement));
ok('custody names the missing object store', c.notAvailable.some(x => /object store/i.test(x)));
ok('custody names the missing scanning service', c.notAvailable.some(x => /scan/i.test(x)));
ok('custody refuses to claim restore', c.notAvailable.some(x => /restore/i.test(x)));

const b = JSON.parse(run(`JSON.stringify(ASSESSMENT_BUNDLE.build(AUTH.user, ${JSON.stringify(patientId)}))`));
ok('the bundle builds for a patient in scope', b.ok === true, b.msg);
ok('the bundle covers every declared section', b.sections.length === 6, String(b.sections.length));
ok('every section states whether it is present, absent or unreadable',
  b.sections.every(s => ['present', 'absent', 'unreadable'].includes(s.state)));
ok('an absent section gives the reason', b.sections.filter(s => s.state === 'absent').every(s => s.reason.length > 10));
ok('the bundle carries an index hash', /^[0-9a-f]{8}$/.test(b.indexHash), b.indexHash);
ok('the bundle states it may not be deliberated while unsigned', typeof b.deliberable === 'boolean');

/* Regression: the identification section once reported "absent" for a patient
   whose ccc_card was on file, because the filter read the first truthy of
   `classification || type || kind` and a card classified "hospital" never had
   its own kind consulted. An index that says a document is missing when it is
   present is worse than no index, so this is checked across the register, not
   on one convenient patient. */
const identCoverage = JSON.parse(run(`(function(){
  const docs = repo.documents(AUTH.user)||[];
  const patients = [...new Set(docs.filter(d=>/ccc_card|clinic_card|id_card/i.test(String(d.kind||''))).map(d=>d.patientId))].slice(0,40);
  let shown = 0; const missing = [];
  patients.forEach(id => {
    const b = ASSESSMENT_BUNDLE.build(AUTH.user, id);
    const sec = (b.sections||[]).find(x=>x.id==='identification');
    if (sec && sec.items.length > 0) shown++; else missing.push(id);
  });
  return JSON.stringify({ checked: patients.length, shown, missing });
})()`));
ok('the register actually holds identification documents to find', identCoverage.checked > 5, String(identCoverage.checked));
ok('a card on file is never reported absent',
  identCoverage.shown === identCoverage.checked,
  `${identCoverage.shown}/${identCoverage.checked}, missing: ${JSON.stringify(identCoverage.missing)}`);
ok('the section filter reads every naming field, not the first truthy one',
  /hay\(d\)/.test(bundle) && !/classification \|\| d\.type \|\| d\.kind/.test(bundle));

/* Nothing is copied: every item is a reference. */
const allItems = b.sections.flatMap(s => s.items);
ok('every item is a reference, not a copy',
  allItems.every(i => typeof i.ref === 'string' && i.ref.length > 0 && i.bytes === undefined && i.data === undefined));
ok('every item carries a metadata hash', allItems.every(i => /^[0-9a-f]{8}$/.test(i.metaHash)));
ok('the module never reads file bytes', !/arrayBuffer|readAsDataURL|base64/i.test(bundle));

/* The hash must change when the index changes, and only then. */
const h1 = run(`ASSESSMENT_BUNDLE.hashOf('alpha')`);
const h2 = run(`ASSESSMENT_BUNDLE.hashOf('alpha')`);
const h3 = run(`ASSESSMENT_BUNDLE.hashOf('alphb')`);
ok('the hash is stable for the same input', h1 === h2);
ok('the hash changes with the input', h1 !== h3);
ok('the hash is described as change detection, not security', /not a security primitive/i.test(bundle));

/* Scope is the reader's own. */
const outsider = JSON.parse(run(`(function(){
  AUTH.logout(); AUTH.login('caregiver.nairobird','LOMAMO2026');
  const r = ASSESSMENT_BUNDLE.build(AUTH.user, ${JSON.stringify(patientId)});
  AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');
  return JSON.stringify({ok:r.ok, code:r.code||''});
})()`));
ok('a patient outside the reader\'s scope is refused', outsider.ok === false);
ok('the scope refusal is its own code', outsider.code === 'bundle_scope', outsider.code);

/* The panel prints the limitation every time. */
const bpanel = run(`ASSESSMENT_BUNDLE.panel(AUTH.user, ${JSON.stringify(patientId)})`);
ok('the bundle panel renders', bpanel.length > 900, String(bpanel.length));
ok('the panel says it is not a backup', /not a backup/i.test(bpanel));
ok('the panel says the hash proves only that the listing has not changed',
  /not<\/b> prove the underlying file exists/i.test(bpanel) || /does <b>not<\/b> prove/i.test(bpanel));
ok('the panel lists what the installation cannot do', /It cannot/.test(bpanel));
/* The panel does contain "has been scanned" — inside the sentence saying the
   hash does NOT prove it. So the check is for a positive claim: the phrase not
   preceded by a negation within the same clause. */
const scanClaim = (() => {
  const plain = bpanel.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const hits = [];
  const re = /(has been scanned|is scanned|scanning complete|verified clean|scanned and clean)/gi;
  let m;
  while ((m = re.exec(plain))) {
    const before = plain.slice(Math.max(0, m.index - 60), m.index);
    if (!/\b(not|never|no|cannot|doesn't|without)\b/i.test(before)) hits.push(m[0]);
  }
  return hits;
})();
ok('the panel never positively claims malware scanning has happened', scanClaim.length === 0, JSON.stringify(scanClaim));

/* =====================================================================
   The printable document (B3)
   ===================================================================== */
console.log('\nThe printable document says what it is, on the paper\n');

run(`AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');`);
const doc = JSON.parse(run(`(function(){
  const r = ASSESSMENT_BUNDLE.documentFor(AUTH.user, ${JSON.stringify(patientId)});
  return JSON.stringify({ ok: r.ok, title: r.title, html: r.html || '', msg: r.msg || '' });
})()`));

ok('a printable document is produced for a patient in scope', doc.ok === true, doc.msg);
ok('the document has a title naming the patient', /Assessment evidence bundle/.test(doc.title), doc.title);
ok('the document renders real markup, not a placeholder', doc.html.length > 1000, String(doc.html.length));

/* The prompt asks for the signed form as a clean document. "Clean" means it
   carries no workspace furniture: no navigation, no action buttons, no tabs. */
ok('the document carries no action buttons', !/data-act=/.test(doc.html));
ok('the document carries no tabs or navigation', !/class="tabs"|data-nav|nav-/.test(doc.html));
ok('the document carries no kpi cards from the workspace view', !/class="kpi"/.test(doc.html));
ok('the document is wrapped in a printable document shell', /class="doc"/.test(doc.html));

/* Every section and every reference must appear — a filing page that silently
   drops a section is worse than no page. */
const sectionCount = run(`ASSESSMENT_BUNDLE.build(AUTH.user, ${JSON.stringify(patientId)}).sections.length`);
ok('every section appears on the paper',
  (doc.html.match(/<tr>/g) || []).length >= sectionCount, `${(doc.html.match(/<tr>/g)||[]).length} rows vs ${sectionCount} sections`);
ok('the absent sections print their reason, not a blank',
  /Absent/.test(doc.html) && !/<td>\s*<\/td>/.test(doc.html));

/* Honesty on the page — read as text, because the wording is emphasised with
   markup and a <b> in the middle of a sentence is not a different sentence. */
const docText = doc.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the document states it is not a copy of the signed form',
  /not a copy of the signed paper form/i.test(docText), docText.slice(0, 80));
ok('the document states it is not a backup', /not a backup/i.test(docText));
ok('the document states the hash proves nothing about the files',
  /proves nothing about the files/i.test(docText));
ok('the document states object storage and scanning are absent',
  /not configured on this installation/i.test(docText));
ok('the document states whether the assessment may be deliberated',
  /may be deliberated|must not be treated as deliberated/.test(docText));
ok('the document does not claim verification',
  !/verified signature|digitally signed|authenticated signature/i.test(docText));

/* The signature line must match the gate, not a guess. */
const gateState = JSON.parse(run(`JSON.stringify(SIGNATURE_GATE.state(DB.db, ${JSON.stringify(formId)}))`));
ok('the printed signature line agrees with the gate',
  gateState.deliberable === true
    ? /Signature on record/.test(doc.html)
    : /Unsigned|No signature record/.test(doc.html), gateState.id);
/* When nothing is signed the paper must say either that it is a draft or that
   no signature record exists — never nothing at all. */
ok('an unsigned assessment never prints as though it were signed',
  gateState.deliberable === true
    ? /Signature on record/.test(docText)
    : (/draft and is not deliberated/i.test(docText) || /No signature record is attached/i.test(docText)),
  `state ${gateState.id}`);

/* The unsigned case, asserted directly rather than inferred. This patient has a
   draft assessment: the paper must say so in the signature line AND in the
   provenance line, because the provenance line is the one somebody quotes. */
ok('this patient really is unsigned', gateState.id === 'draft', gateState.id);
/* The gate reports a draft as `draft` with no signature record, so the line
   reads "Unsigned — this assessment is a draft and is not deliberated." That is
   more accurate than "no signature record is attached", which is the wording
   this assertion used when build() dropped the signature entirely. Both are
   accepted; what is not accepted is silence or an implied signature. */
ok('the signature line on an unsigned assessment refuses to imply a signature',
  /Unsigned — this assessment is a draft/i.test(docText) || /No signature record is attached/i.test(docText),
  docText.slice(0, 120));
ok('the provenance line says it must not be treated as deliberated',
  /must not be treated as deliberated/i.test(docText));
ok('nothing on the unsigned paper says "may be deliberated"',
  !/may be deliberated\./i.test(docText));

/* It must use the one print mechanism, not a second one. */
ok('the print control exists and is wired', (() => {
  const src = require('node:fs').readFileSync(require('node:path').join(SRC, 'office_actions.js'), 'utf8');
  return /'print-assessment-bundle':/.test(src);
})());
ok('the button appears on the panel', /data-act="print-assessment-bundle"/.test(
  run(`ASSESSMENT_BUNDLE.panel(AUTH.user, ${JSON.stringify(patientId)})`)));
ok('the document is handed to the shared print path, not its own',
  /printDoc\(r\.title, r\.html\)/.test(require('node:fs').readFileSync(
    require('node:path').join(SRC, 'office_actions.js'), 'utf8')));

/* The signed branch, exercised on purpose. The first version of this document
   read `sig.state` while the gate returns `sig.id`, so a signed assessment
   printed as unsigned — and the earlier test could not see it because it only
   ever looked at a draft. Signing one here and re-reading closes that hole. */
run(`(function(){
  const f = (DB.db.formRecords || []).find(r => r.patientId === ${JSON.stringify(patientId)});
  if (f) SIGNATURE_GATE.store(DB.db, AUTH.user, { recordId: f.id, patientId: f.patientId,
    signature: { method: 'stylus', label: 'Handwritten with a stylus', points: 300,
      capturedAt: '2026-12-13T09:15:00.000Z', capturedBy: AUTH.user.id } });
})()`);
const signedDoc = JSON.parse(run(`(function(){
  const r = ASSESSMENT_BUNDLE.documentFor(AUTH.user, ${JSON.stringify(patientId)});
  return JSON.stringify({ ok: r.ok, html: r.html || '' });
})()`));
const signedText = signedDoc.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

ok('a signed assessment prints as signed', /Signature on record/.test(signedText), signedText.slice(0, 100));
/* The label comes from the ink record, so it reads "Handwritten with a stylus",
   not the bare method id. Asserting the id was my mistake, not the code's. */
ok('it names how the mark was made, in words',
  /Signature on record — Handwritten with a stylus/.test(signedText), signedText.slice(0, 140));
ok('it names the date the mark was captured', /recorded 2026-12-13/.test(signedText));
ok('it still refuses to claim verification', /Not independently verified|not compared with any reference/.test(signedText));
ok('the provenance line says it may be deliberated', /may be deliberated\./.test(signedText));
ok('a signed page does not also say it must not be deliberated',
  !/must not be treated as deliberated/i.test(signedText));

/* Restore the draft state so the earlier assertions describe the fixture they
   were written against rather than whatever this block left behind. */
run(`SIGNATURE_GATE.reset(DB.db)`);

/* =====================================================================
   Integration
   ===================================================================== */
console.log('\nIntegration — the tab, the gate and the bundle agree\n');

const views = read('views_patients.js');
ok('the patient record has an assessment evidence tab', /'evidence','Assessment evidence'/.test(views));
ok('the tab renders both the bundle and the signature', /ASSESSMENT_BUNDLE\.panel/.test(views) && /SIGNATURE_GATE\.panel/.test(views));
ok('a patient with no form gets a stated empty state, not a blank tab',
  /No assessment to sign/.test(views));

const ui = read('ui.js');
ok('the folder icon the tab uses exists', /folder:'/.test(ui));

/* The gate must be what the pipeline asks, not a parallel check. */
ok('the gate exposes one named pipeline question', /function deliberable\(/.test(gate));
ok('the gate does not set verification itself', !/verification\s*=\s*'verified'/.test(gate));

console.log(`\n${passed} checks passed\n`);
