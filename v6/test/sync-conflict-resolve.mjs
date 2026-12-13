/* The other half of a revision conflict, which only ever existed as a button.

   sync.js has offered "keep this device's copy" for a long time. It posts to
   api/state/resolve. That route did not exist; `_json()` returns ok:false for a
   404 and the handler ran entirely inside `if(r.ok)`, so pressing it did
   nothing, said nothing, and the conflict stayed on screen looking like a
   failure of the network rather than of the product.

   Adding the route is the easy half. The hard half is that "keep the device
   copy" means accepting a database from a browser, and that is how authority is
   manufactured. So what is tested here is mostly what the route REFUSES: it may
   add records, never delete them, never take identity or credentials from a
   device, and never carry a record outside the authority of the person doing it.
 */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const f = await clinicalFixture();
const t = f.tokens;
const patientIn = (id) => (f.state().db.patients || []).find((p) => p.id === id);

/* The route must exist at all — this is the defect that started it. */
const bare = await f.call('state/resolve', { method: 'POST', token: t['caregiver.nairobird'], body: {} });
ok('the resolve route exists rather than 404-ing', bare.status !== 404, String(bare.status));
ok('and a request with no database is refused, not guessed at',
  bare.status === 400 && /no database/i.test(bare.body.error || ''), JSON.stringify(bare.body));

const anonymous = await f.call('state/resolve', { method: 'POST', body: { db: {} } });
ok('an unsigned request cannot resolve a conflict', anonymous.status === 401, String(anonymous.status));

/* ---- what may be carried over ------------------------------------------ */

const mine = 'long';
const p = patientIn(mine);
const theirCounty = p.countyId, theirArea = p.areaId;

const attempt = (db, tok, extra = {}) => f.call('state/resolve', {
  method: 'POST', token: tok, body: { db, note: 'synthetic conflict resolution', ...extra } });

/* A record for a patient this person can already see. */
const visitId = 'VISIT-RESOLVE-1';
const good = await attempt({ visits: [{ id: visitId, patientId: mine, countyId: theirCounty, areaId: theirArea,
  date: f.today, notes: 'Synthetic resolved visit' }] }, t['caregiver.nairobird']);
ok('a record for a patient in scope is carried over', good.status === 200 && good.body.ok === true, JSON.stringify(good.body));
ok('and it is actually stored', (f.state().db.visits || []).some((v) => v.id === visitId));
ok('and the revision advanced so the device knows where it stands',
  Number(good.body.rev) > 0 && good.body.rev === f.state().rev);

/* Idempotence of a sort: the same row is not duplicated. */
const again = await attempt({ visits: [{ id: visitId, patientId: mine, countyId: theirCounty, areaId: theirArea, date: f.today }] },
  t['caregiver.nairobird']);
const count = (f.state().db.visits || []).filter((v) => v.id === visitId).length;
ok('replaying the same resolution does not duplicate the record', count === 1, String(count));
ok('and it is reported as nothing new', again.status === 200 && (again.body.carried || []).length === 0);

/* ---- what may never be carried over ------------------------------------ */

const before = f.state().db;
const escalated = await attempt({
  users: [{ id: 'u-evil', username: 'evil.admin', roleId: 'chief', countyId: 'kisumu', status: 'active' }],
  creds: { 'evil.admin': { id: 'u-evil', roleId: 'chief', digest: 'forged' } },
  sessions: { 'forged-token': { username: 'evil.admin' } },
  settings: { programme: { maxDays: 100000 } },
}, t['caregiver.nairobird']);
ok('a device cannot add an account to the central state', escalated.status === 200
  && !(f.state().db.users || []).some((u) => u.username === 'evil.admin'));
ok('and says so, naming the collections it refused',
  (escalated.body.skipped || []).some((s) => s.collection === 'users' && s.reason === 'server_owned'),
  JSON.stringify(escalated.body.skipped));
ok('a device cannot inject credentials',
  !(f.state().creds || {})['evil.admin']);
ok('a device cannot inject sessions', !(f.state().sessions || {})['forged-token']);
ok('a device cannot rewrite settings', JSON.stringify(f.state().db.settings) === JSON.stringify(before.settings));

/* Deletion is the quiet loss. A body that omits a collection must not remove it. */
const patientsBefore = (f.state().db.patients || []).length;
await attempt({ patients: [] }, t['caregiver.nairobird']);
ok('an empty collection does not delete the central records',
  (f.state().db.patients || []).length === patientsBefore, `${(f.state().db.patients || []).length} vs ${patientsBefore}`);

/* A record for somebody else's patient is out of scope. */
const foreign = await attempt({ visits: [{ id: 'VISIT-FOREIGN-1', patientId: 'homa', countyId: 'homabay',
  areaId: 'makongeni', date: f.today }] }, t['caregiver.nairobird']);
ok('a record for a patient in another county is refused',
  !(f.state().db.visits || []).some((v) => v.id === 'VISIT-FOREIGN-1'));
ok('and the refusal is reported rather than silent',
  (foreign.body.skipped || []).some((s) => s.id === 'VISIT-FOREIGN-1' && s.reason === 'out_of_scope'),
  JSON.stringify(foreign.body.skipped));

/* An older device body must not overwrite a newer central row. */
const central = (f.state().db.visits || []).find((v) => v.id === visitId);
const overwrite = await attempt({ visits: [{ id: visitId, patientId: mine, countyId: theirCounty,
  areaId: theirArea, date: f.today, notes: 'STALE DEVICE TEXT' }] }, t['caregiver.nairobird']);
const afterRow = (f.state().db.visits || []).find((v) => v.id === visitId);
ok('a stale device copy does not overwrite the central record',
  afterRow.notes === central.notes, String(afterRow.notes));
ok('and the attempt is reported', overwrite.status === 200);

/* ---- the superseded revision is retained, not merely promised ---------- */

const audit = (f.state().audit || []).filter((a) => a.action === 'sync.conflict_kept_local');
ok('the resolution is on the server audit trail', audit.length >= 1, String(audit.length));
const entry = audit[audit.length - 1];
ok('the audit entry is server-sourced', entry && entry.source === 'server');
ok('it records the revision that was superseded', entry && entry.meta && entry.meta.superseded
  && typeof entry.meta.superseded.revBefore === 'number');
/* Not the LAST entry: the stale-copy attempt carried nothing, correctly. The
   question is whether the audit records the counts it actually made. */
ok('at least one entry records the records it carried',
  audit.some((a) => Array.isArray(a.meta && a.meta.carried) && a.meta.carried.length >= 1));
ok('and an entry that carried nothing says so rather than staying silent',
  audit.some((a) => Array.isArray(a.meta && a.meta.carried) && a.meta.carried.length === 0));

/* An oversized device body is refused rather than half-preserved. */
const huge = { visits: [{ id: 'VISIT-HUGE', patientId: mine, countyId: theirCounty, areaId: theirArea,
  date: f.today, notes: 'x'.repeat(300 * 1024) }] };
const tooBig = await attempt(huge, t['caregiver.nairobird']);
ok('a device body too large to preserve is refused, not truncated',
  tooBig.status === 413 && /too large/i.test(tooBig.body.error || ''), JSON.stringify(tooBig.body && tooBig.body.code));
ok('and nothing from it was stored', !(f.state().db.visits || []).some((v) => v.id === 'VISIT-HUGE'));

console.log(`\n${passed} sync conflict resolve checks passed\n`);
