/* What the audit hash covers, and what it therefore proves.

   FIXED in v6.11.69: this file was written to pin a KNOWN LIMIT - the hash
   covered seq|ts|actor|action|entity|entityId|detail|prevHash, so a row's
   recorded `before`/`after` values could be rewritten and the chain still
   verified. The scheme is now v2 and seals the values too. The limit assertions
   below were replaced by the closed contract, and a v1 compatibility case was
   added, because a trail written under the old scheme must not begin reporting
   itself as tampered.

   What it used to say:

   `AUDIT.verify()` returns ok:true only when every row's hash recomputes and
   every prevHash links to the row before it. That is a real guarantee, and it is
   narrower than it looks: the hashed string is

       seq|ts|actor|action|entity|entityId|detail|prevHash

   which does not include `before`, `after`, or `meta`. So a row's recorded
   values can be rewritten and the chain still verifies. Measured, on the client:

       AUDIT.append({... before:{weightKg:40}, after:{weightKg:42} ...})
       DB.db.audit[0].before = {weightKg:99}
       DB.db.audit[0].after  = {weightKg:120}
       AUDIT.verify()  ->  { ok: true }

   The server's appendServerAudit() hashes the same eight fields and omits the
   same three, so this is a consistent design limit rather than a divergence
   between the two implementations - a reconciliation would not catch it either.

   This file pins the boundary in BOTH directions, because either one alone is
   misleading:
     - the fields that are covered must still be detected when edited, so the
       guarantee that does exist is not weakened; and
     - the fields that are NOT covered are asserted to be undetected, so nobody
       reads a green verify() as proof that the values are original.

   It is written as an assertion of a known limit, not an endorsement. If the
   hash is widened to include the values, the "not detected" checks fail and this
   file must be updated - which is the point: closing the gap should force a
   deliberate edit here, not pass quietly.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const { run } = makeCtx();
run('DB.load(); DB.seedDemo();');

const fresh = () => run(`(() => {
  DB.db.audit.length = 0;
  AUDIT.append({ actor:'u-synthetic', action:'patient.update', entity:'patient', entityId:'p-1',
    before:{ weightKg:40 }, after:{ weightKg:42 }, detail:'weight recorded', meta:{ source:'synthetic' } });
  return AUDIT.verify();
})()`);

/* --- the guarantee that does exist --------------------------------------- */
{
  const clean = fresh();
  ok('a freshly appended row verifies', clean.ok === true && clean.entries === 1);
}

{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'a', entity:'e', entityId:'x', detail:'one' });
    AUDIT.append({ actor:'u1', action:'a', entity:'e', entityId:'x', detail:'two' });
    const ok2 = AUDIT.verify().ok;
    DB.db.audit[0].prevHash = 'FORGED';
    return { ok2, afterBreakingLink: AUDIT.verify() };
  })()`);
  ok('two chained rows verify before tampering', r.ok2 === true);
  ok('breaking a prevHash link is detected', r.afterBreakingLink.ok === false && r.afterBreakingLink.broken.length > 0,
    JSON.stringify(r.afterBreakingLink.broken));
}

/* --- each covered field, edited on its own ------------------------------ */
for (const [field, value] of [
  ['actor', 'someone.else'],
  ['action', 'patient.delete'],
  ['entity', 'user'],
  ['entityId', 'p-999'],
  ['detail', 'the record was fine'],
]) {
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'patient.update', entity:'patient', entityId:'p-1', detail:'original' });
    DB.db.audit[0].${field} = ${JSON.stringify(value)};
    return AUDIT.verify();
  })()`);
  ok(`editing ${field} is detected`, r.ok === false, JSON.stringify(r.broken));
}

/* --- the fields the hash NOW covers, which it did not before ------------ */
/* These three assertions used to read "KNOWN LIMIT: ... NOT detected" and assert
   `verify().ok === true`. They invert when the gap closes, which is the point of
   writing a limitation down rather than leaving it undescribed. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'patient.update', entity:'patient', entityId:'p-1',
      before:{ weightKg:40 }, after:{ weightKg:42 } });
    const e = DB.db.audit[0];
    e.before = { weightKg:99 };
    return AUDIT.verify();
  })()`);
  ok('rewriting the recorded before-values IS detected',
    r.ok === false && r.broken.length === 1, JSON.stringify(r));
}
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'patient.update', entity:'patient', entityId:'p-1',
      before:{ weightKg:40 }, after:{ weightKg:42 } });
    DB.db.audit[0].after = { weightKg:120 };
    return AUDIT.verify();
  })()`);
  ok('rewriting the recorded after-values IS detected', r.ok === false, JSON.stringify(r));
}
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'a', entity:'e', entityId:'x', meta:{ source:'server' } });
    DB.db.audit[0].meta = { source:'client' };
    return AUDIT.verify();
  })()`);
  ok('rewriting meta IS detected', r.ok === false, JSON.stringify(r));
}

/* Changing a value must not be confusable with re-sealing the row: a forger who
   edits before/after AND recomputes the hash still breaks the next row's link,
   because the hash they must forge is the one the row after them points at. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'u1', action:'first', entity:'e', entityId:'x', before:{a:1} });
    AUDIT.append({ actor:'u1', action:'second', entity:'e', entityId:'x' });
    const e = DB.db.audit[0];
    e.before = { a: 2 };
    e.hash = (typeof fnv1a === 'function') ? fnv1a([e.seq,e.ts,e.actor,e.action,e.entity,e.entityId,e.detail,e.prevHash].join('|')) : e.hash;
    return AUDIT.verify();
  })()`);
  ok('editing a value and re-sealing with the OLD scheme still breaks the chain',
    r.ok === false, JSON.stringify(r));
}

/* --- an older trail must keep verifying --------------------------------- */
/* Rows written before v6.11.69 carry no hashScheme and were sealed over the eight
   fields. They must still verify, or every existing installation would report its
   own history as tampered. The result says how much of the trail is v1, so the
   weaker guarantee is visible rather than assumed away. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    const legacy = { seq:1, ts:'2026-01-01', actor:'u-old', action:'legacy.action', entity:'e', entityId:'x',
      detail:'written before v6.11.69', before:null, after:null, meta:{}, prevHash:'GENESIS' };
    legacy.hash = fnv1a([legacy.seq,legacy.ts,legacy.actor,legacy.action,legacy.entity,legacy.entityId,legacy.detail,legacy.prevHash].join('|'));
    DB.db.audit.push(legacy);
    return AUDIT.verify();
  })()`);
  ok('a v1 row still verifies', r.ok === true, JSON.stringify(r));
  ok('and is reported as v1 rather than counted as fully covered',
    r.v1Entries === 1, JSON.stringify(r));
  ok('a fresh row is sealed under v2 and reports no v1 entries',
    run(`(() => { DB.db.audit.length = 0; AUDIT.append({actor:'u1',action:'a',entity:'e',entityId:'x'}); return AUDIT.verify().v1Entries; })()`) === 0);
}

/* --- a trail that mixes both writers ------------------------------------ */
/* Rows sealed by the shared source land in the same db.audit that a pull
   delivers here, and they are sealed with sha256 over a different field list.
   Before this was classified, a correctly sealed server row was reported as
   `broken` - a check failing on valid data, which teaches people to ignore it. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'cg1', action:'visit.saved', entity:'visit', entityId:'v1', detail:'recorded' });
    const clean = AUDIT.verify();
    DB.db.audit.push({ seq:2, ts:'2026-12-01T10:00:00Z', actor:'server.actor', action:'device.enrolled',
      entity:'device', entityId:'d1', detail:'Server sealed this.', meta:{},
      prevHash:DB.db.audit[0].hash, source:'server', attestedAt:'2026-12-01T10:00:00Z',
      hash:'a1b2c3d4e5f60718' });
    return { clean, mixed: AUDIT.verify() };
  })()`);
  ok('one client row verifies on its own', r.clean.ok === true);
  ok('a correctly linked server-sealed row does NOT break the chain',
    r.mixed.ok === true, JSON.stringify(r.mixed));
  ok('and is counted as sealed elsewhere rather than verified here',
    r.mixed.serverSealed === 1 && r.mixed.verified === 1, JSON.stringify(r.mixed));
  ok('and the result says so instead of implying it was checked',
    /not verifiable here/.test(r.mixed.covers), r.mixed.covers);
}

/* The exemption is only for the hash computation. The link is still checked, so a
   server row whose predecessor does not match is caught - otherwise the exemption
   would be a hole through which any row could be spliced in. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    AUDIT.append({ actor:'cg1', action:'a', entity:'e', entityId:'x', detail:'d' });
    DB.db.audit.push({ seq:2, ts:'2026-12-01', actor:'server.actor', action:'x', entity:'device',
      entityId:'d1', detail:'spliced', meta:{}, prevHash:'WRONG-PREDECESSOR', source:'server', hash:'deadbeefdeadbeef' });
    return AUDIT.verify();
  })()`);
  ok('a server-sealed row with a broken link IS reported',
    r.ok === false && r.broken.length === 1, JSON.stringify(r));
}

/* --- the limit must not be worse than stated --------------------------- */
/* If the values were also outside the chain's reach in some other way - for
   instance if a row could be DELETED without detection - the limit would be much
   larger. Deletion is checked so the boundary above is the real one. */
{
  const r = run(`(() => {
    DB.db.audit.length = 0;
    for (let i = 0; i < 4; i++) AUDIT.append({ actor:'u1', action:'a'+i, entity:'e', entityId:'x'+i });
    const before = AUDIT.verify().ok;
    DB.db.audit.splice(1, 1);
    return { before, after: AUDIT.verify() };
  })()`);
  ok('four chained rows verify', r.before === true);
  ok('deleting a row from the middle is detected', r.after.ok === false, JSON.stringify(r.after.broken));
}

console.log(`\n${passed} audit-coverage checks passed\n`);
