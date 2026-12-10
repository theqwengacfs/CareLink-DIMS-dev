/* A care-cycle file is evidence: sealed when issued, citable by id and version,
   served only while its content still matches the digest taken at issue, and
   accompanied by an access history that cannot be edited without being noticed.
   Synthetic fixture only; this is not archive certification. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f = await clinicalFixture();
let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

f.change(s => {
  s.cycleFiles = [];
  s.cycleFileAccess = [];
  s.db.careCycles = [
    { id:'synthetic-seal-c1', patientId:'long', startedAt:'2025-01-01', dischargedAt:'2025-12-31', status:'discharged' },
    { id:'synthetic-seal-c2', patientId:'long', startedAt:'2025-06-01', status:'active' },
    { id:'synthetic-homa-cycle', patientId:'homa', startedAt:'2025-01-01', status:'active' },
  ];
  s.db.visits = [
    { id:'synthetic-seal-v1', patientId:'long', cycleId:'synthetic-seal-c1', date:'2025-03-01' },
    { id:'synthetic-seal-v2', patientId:'long', date:'2025-07-01' },
    { id:'synthetic-other-visit', patientId:'homa', date:'2025-03-01' },
  ];
});

const token = f.tokens['caregiver.nairobird'];
const open = () => f.call('care/cycle-file', { method:'POST', token, body:{ patientId:'long' } });

/* ---- issuing a sealed file ---------------------------------------------- */
const first = await open();
ok('a scoped clinician can issue a care-cycle file', first.status === 200, String(first.status));
const m1 = first.body.manifest || {};
ok('the issue carries an identifier a person can cite', /^[a-f0-9-]{8,64}$/i.test(String(m1.id)));
ok('and a version, starting at one', m1.version === 1, String(m1.version));
ok('and a content digest', /^[a-f0-9]{64}$/.test(String(m1.digest)));
ok('and names who issued it, in what role, on which device',
  m1.issuedBy && m1.issuedBy.username === 'caregiver.nairobird' &&
  m1.issuedBy.roleId === 'caregiver' && String(m1.issuedBy.deviceId || '').length > 0,
  JSON.stringify(m1.issuedBy));
ok('the file is kept by the shared source', f.state().cycleFiles.length === 1);
ok('its payload does not contain another patient\'s activity',
  !JSON.stringify(first.body).includes('synthetic-other-visit'));

const second = await open();
const m2 = second.body.manifest || {};
ok('issuing the same patient again makes a new version rather than changing the old one',
  m2.version === 2 && m2.id !== m1.id, `${m2.version} ${m2.id}`);
ok('an unchanged record produces the same content digest',
  m2.digest === m1.digest);

/* ---- re-opening by id ---------------------------------------------------- */
const opened = await f.call('care/cycle-file?id=' + encodeURIComponent(m1.id), { method:'GET', token });
ok('a sealed file can be re-opened by its id', opened.status === 200, String(opened.status));
ok('and the re-opened content is the content that was issued',
  opened.body.verified === true && opened.body.manifest.digest === m1.digest &&
  JSON.stringify(opened.body.cycles) === JSON.stringify(first.body.cycles));
ok('the version-one file still says version one after version two was issued',
  opened.body.manifest.version === 1);
ok('a colleague outside the patient scope cannot re-open it by id',
  (await f.call('care/cycle-file?id=' + encodeURIComponent(m1.id), { method:'GET', token:f.tokens['synthetic-finance.localtest'] })).status === 404);
ok('a file id is required', (await f.call('care/cycle-file', { method:'GET', token })).status === 400);

/* ---- append-only, attributed access history ------------------------------ */
const access = f.state().cycleFileAccess;
ok('every open is recorded', access.length === 3, String(access.length));
ok('and an attempt by somebody outside the scope records nothing, so it is not an existence oracle',
  access.every(e => e.outcome === 'opened'));
ok('each entry names the person, role, device, manifest and outcome',
  access.every(e => e.username && e.roleId && e.deviceId && e.manifestId && e.outcome && e.at));
ok('entries are chained in order', access[1].prevHash === access[0].hash &&
  access[2].prevHash === access[1].hash);
ok('the chain starts from a stated genesis link', access[0].prevHash === 'genesis');
ok('sequence numbers cannot be reused', access.map(e => e.seq).join(',') === '1,2,3');

/* ---- the file is immutable, and a mismatch is refused -------------------- */
f.change(s => { s.cycleFiles.find(file => file.id === m1.id).payload.unassigned.visits = 99; });
const tampered = await f.call('care/cycle-file?id=' + encodeURIComponent(m1.id), { method:'GET', token });
ok('a stored file that no longer matches its digest is refused',
  tampered.status === 409 && tampered.body.code === 'cycle_file_integrity_failed',
  `${tampered.status} ${tampered.body.code || ''}`);
ok('the refusal does not serve the altered content', !JSON.stringify(tampered.body).includes('"visits":99'));
const afterTamper = f.state();
ok('the refused attempt is recorded in the access history',
  afterTamper.cycleFileAccess.at(-1).outcome === 'refused_integrity');
ok('and in the audit trail, without a patient identifier',
  afterTamper.db.audit.some(a => a.action === 'care.cycle_file_refused') &&
  !JSON.stringify(afterTamper.db.audit.filter(a => a.action === 'care.cycle_file_refused')).includes('"long"'));

/* ---- an edited access history stops the endpoint ------------------------- */
f.change(s => { s.cycleFileAccess[0].username = 'somebody.else'; });
const alteredChain = await open();
ok('an altered access entry stops a new file being issued',
  alteredChain.status === 503 && alteredChain.body.code === 'cycle_file_audit_integrity_failed',
  `${alteredChain.status} ${alteredChain.body.code || ''}`);
f.change(s => { s.cycleFileAccess.shift(); });
const shortenedChain = await f.call('care/cycle-file?id=' + encodeURIComponent(m2.id), { method:'GET', token });
ok('a removed access entry stops a file being re-opened',
  shortenedChain.status === 503 && shortenedChain.body.code === 'cycle_file_audit_integrity_failed',
  `${shortenedChain.status} ${shortenedChain.body.code || ''}`);

/* ---- an unchained history from an older build is sealed, not trusted ----- */
f.change(s => {
  s.cycleFiles = [];
  s.cycleFileAccess = [{ id:'legacy-access-0001', patientId:'long', actorId:'fx-caregiver', roleId:'caregiver', at:'2025-01-01T00:00:00.000Z' }];
});
const legacyIssue = await open();
ok('a file can still be issued over an unchained history from an older build',
  legacyIssue.status === 200, String(legacyIssue.status));
ok('and the first chained entry seals the older prefix',
  String(f.state().cycleFileAccess[1].prevHash).startsWith('legacy:'));
f.change(s => { s.cycleFileAccess[0].actorId = 'somebody.else'; });
const legacyEdited = await open();
ok('editing that older prefix is detected', legacyEdited.status === 503 &&
  legacyEdited.body.code === 'cycle_file_audit_integrity_failed', String(legacyEdited.status));

console.log(`cycle-file-sealing: ${passed} checks passed`);
