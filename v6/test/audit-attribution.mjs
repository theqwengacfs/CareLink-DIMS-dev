/* An audit trail that records whatever the reporter says is a claim, not a
   record. These checks hold the server to the narrower promise it can keep: a
   browser may report what happened, it may not decide how the report is
   attributed, and a stored row says which of the two it is.

   Synthetic hosted API only: no real account, patient or event is used. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fixture = await clinicalFixture();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};
const db = () => fixture.state().db;
const audit = () => db().audit || [];
const bySeq = (seq) => audit().find((a) => a && a.seq === seq);
const put = (patches, user = 'caregiver.nairobird') => fixture.call('state', {
  method: 'PUT', token: fixture.tokens[user], body: { patches },
});
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const users = db().users;
const caregiver = users.find((u) => u.username === 'caregiver.nairobird');
const mcm = users.find((u) => u.username === 'mcm.kisumu');
const note = 'Synthetic row written by the audit-attribution check.';

/* ---- a browser cannot mint a server-attested row ------------------------ */
const forged = {
  seq: 9001, ts: '2026-01-01T00:00:00.000Z', actor: 'chief.admin', action: 'support.issued',
  entity: 'patient', entityId: 'p-synthetic', detail: note, prevHash: 'GENESIS', hash: 'synthetic-hash-9001',
  /* every attempt to look attested, in the row itself */
  source: 'server', attestedAt: '2020-01-01T00:00:00.000Z', submittedBy: 'chief.admin',
  submittedRole: 'chief', submittedAt: '2020-01-01T00:00:00.000Z',
};
const write = await put([{ c: 'audit', id: '9001', set: forged }]);
ok('the row is kept, so an honest report is never silently dropped',
  reasons(write).length === 0 && Boolean(bySeq(9001)), JSON.stringify(reasons(write)));
const stored = bySeq(9001);
ok('it is stored as a client claim, not as server attestation', stored.source === 'client', stored.source);
ok('the server stamps the session that submitted it, not the name the row carries',
  stored.submittedBy === caregiver.id, `${stored.submittedBy} vs ${caregiver.id}`);
ok('the submitting role is the session role, not the claimed one',
  stored.submittedRole === 'caregiver', stored.submittedRole);
ok('a client row carries no server attestation timestamp', stored.attestedAt === undefined);
ok('the stamp is the server time, not the 2020 time the row asked for',
  String(stored.submittedAt).slice(0, 4) !== '2020' && !Number.isNaN(Date.parse(stored.submittedAt)),
  stored.submittedAt);
ok('the claim itself is preserved rather than hidden',
  stored.actor === 'chief.admin' && stored.action === 'support.issued' && stored.detail === note);
ok('so the row reads as what it is: chief.admin named, by a caregiver session',
  stored.actor !== stored.submittedBy && stored.submittedBy === caregiver.id);

/* ---- attribution is per session ---------------------------------------- */
const second = await put([{ c: 'audit', id: '9002', set: { seq: 9002, ts: '2026-01-02T00:00:00.000Z', actor: 'chief.admin', action: 'support.issued', entity: 'patient', entityId: 'p-synthetic', detail: note, prevHash: 'GENESIS', hash: 'synthetic-hash-9002', source: 'server' } }], 'mcm.kisumu');
ok('a second session stamps its own identity on a row claiming the same actor',
  reasons(second).length === 0 && bySeq(9002).submittedBy === mcm.id && bySeq(9002).submittedRole === 'mcm',
  `${bySeq(9002).submittedBy} / ${bySeq(9002).submittedRole}`);
ok('and it still cannot mark the row as server-attested', bySeq(9002).source === 'client');

/* ---- the trail is append-only ------------------------------------------ */
const beforeLength = audit().length;
const del = await put([{ c: 'audit', id: '9001', del: true }]);
ok('a delete is refused by name rather than silently ignored',
  JSON.stringify(reasons(del)) === '["audit_append_only"]', JSON.stringify(reasons(del)));
ok('the entry is still there afterwards', Boolean(bySeq(9001)));
ok('and the trail only grew, by the server\'s own record of the refusal',
  audit().length > beforeLength && !audit().some((a) => a && a.seq === 9001 && a.deleted));
const refusal = audit().filter((a) => a && a.action === 'sync.patch_rejected').slice(-1)[0];
ok('the refusal itself is recorded by the server, not by the browser',
  refusal && refusal.source === 'server' && typeof refusal.attestedAt === 'string',
  refusal && `${refusal.source} / ${refusal.attestedAt}`);

/* A rewrite is not a rewrite: there is no addressable entry to change, so the
   patch can only add another claim. */
const rewrite = await put([{ c: 'audit', id: '9001', set: { ...forged, detail: 'Rewritten history', hash: 'synthetic-hash-9001b' } }]);
const sameSeq = audit().filter((a) => a && a.seq === 9001);
ok('an entry cannot be rewritten in place', reasons(rewrite).length === 0 && bySeq(9001).detail === note);
ok('the attempted rewrite becomes a second, self-reported claim instead',
  sameSeq.length >= 2 && sameSeq.every((a) => a.source === 'client') &&
  sameSeq.some((a) => a.detail === 'Rewritten history' && a.submittedBy === caregiver.id));
ok('and the original claim is still readable beside it', bySeq(9001).detail === note);

/* ---- what a hosted reader is told --------------------------------------
   The shared trail is withheld from every browser in hosted mode, and that is
   stated rather than left as an empty list that reads like "nothing happened".
   The attribution above is therefore what a reviewer sees when the stored
   register is examined server-side; no client is handed a trail it could
   misread, and none is handed a row marked as attested. */
for (const user of ['mcm.kisumu', 'kisumu.admin', 'chief']) {
  const read = await fixture.call('state', { token: fixture.tokens[user] });
  const delivered = read.body.db || {};
  ok(`${user} is not handed the shared trail, and the absence is labelled`,
    (delivered.audit || []).length === 0 && delivered.meta?.auditHistoryUnavailable === true,
    JSON.stringify({ rows: (delivered.audit || []).length, flag: delivered.meta?.auditHistoryUnavailable }));
}
ok('the stored trail does hold the attributed rows a reviewer would read',
  audit().filter((a) => a && a.seq === 9001).every((a) => a.source === 'client' && a.submittedBy === caregiver.id) &&
  audit().some((a) => a && a.source === 'server' && typeof a.attestedAt === 'string'));
ok('and no stored row carries a client claim dressed as server attestation',
  !audit().some((a) => a && a.source === 'server' && a.seq === 9001));

console.log(`audit-attribution: ${passed} checks passed`);
