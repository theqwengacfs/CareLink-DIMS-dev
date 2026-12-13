/* ============================================================================
   library-loan-durability.mjs

   "Development-mode ledger only" was the tracker's phrase for staff borrowing.
   It was accurate, and the cause was a one-word omission.

   `borrowRequests` sits in the server's gated collection map with the governing
   capability `library.manage`, which is the approver's capability. A caregiver
   opening a request against a book therefore had their own row refused:

       status 200
       rejected  [{ c:"borrowRequests", reason:"collection_authority_required" }]
       stored on server  false

   Every request a field role made lived on the device that made it and vanished
   on the next sync. The client-side workflow was complete - gate, audit, save -
   and the row had nowhere durable to go.

   There is already a mechanism for exactly this. `SELF_SERVICE_COLLECTIONS`
   exists so that "any person may create and maintain their OWN row, while the
   governing capability is what lets someone touch another person's", and it is
   documented with the same reasoning: requiring the approver's capability to
   open a request "would lock out the very people the process is for". It named
   one collection, `approvals`. It now names two.

   Extending it exposed a second defect, which is the more serious one. A
   self-service row still belongs to its author, so the author could write
   `status: 'approved'` to their own request and be granted their own loan:

       before   caregiver sets status=approved  -> no refusal, stored as approved

   Approval by the requester is not approval. The server now refuses a
   self-service write that moves a row into a decided state, and the client stops
   offering the person their own row to decide at all - `decide()` refuses it and
   the inbox query excludes it, because a button that always fails is not a fix.

   What this pins:
     * a requester's own row persists on the server, and only their own;
     * a requester cannot decide their own loan, by either route;
     * an authorised custodian can, so the workflow still completes;
     * the client refuses the same thing rather than only the server doing so.
   ============================================================================ */
'use strict';

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const require = createRequire(import.meta.url);

let passed = 0, failed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { failed += 1; console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const fixture = await clinicalFixture();
const db = fixture.state().db;
const caregiver = (db.users || []).find(u => u.roleId === 'caregiver' && String(u.username).includes('nairobird'));
const caregiverId = caregiver ? caregiver.id : 'fx-caregiver';

const patch = (user, row) => fixture.call('state', {
  method: 'PUT', token: fixture.tokens[user],
  body: { patches: [{ c: 'borrowRequests', id: row.id, set: row }] },
});
const reasons = (res) => (res.body.rejected || []).map(r => r.reason);
const stored = (id) => (fixture.state().db.borrowRequests || []).find(x => x.id === id);

const base = { itemId: 'i1', item: 'Synthetic Manual', owner: 'Field Care',
  from: '2026-12-13', to: '2026-12-27', purpose: 'synthetic acceptance' };

console.log('\nA field role can open their own request and it survives\n');

{
  const res = await patch('caregiver.nairobird', { ...base, id: 'br-own', requestedBy: caregiverId, status: 'requested' });
  ok('the request is accepted', reasons(res).length === 0, reasons(res).join(','));
  ok('the row is stored on the server, not only on the device', Boolean(stored('br-own')),
    'the request did not reach the shared register');
  ok('it is stored against its author', stored('br-own')?.requestedBy === caregiverId);
  ok('it is still pending, not self-granted', stored('br-own')?.status === 'requested');
}

console.log('\nBut only their own\n');

{
  const res = await patch('caregiver.nairobird', { ...base, id: 'br-someone-else', requestedBy: 'u-director', status: 'requested' });
  ok('a request opened for another person is refused',
    reasons(res).includes('collection_authority_required'), reasons(res).join(',') || 'no refusal returned');
  ok('and is not stored', !stored('br-someone-else'));
}

console.log('\nThe requester cannot grant their own loan\n');

{
  const res = await patch('caregiver.nairobird', { ...base, id: 'br-own', requestedBy: caregiverId, status: 'approved' });
  ok('self-approval is refused', reasons(res).includes('self_decision_not_permitted'),
    reasons(res).join(',') || 'the write was accepted');
  ok('the stored status did not move', stored('br-own')?.status === 'requested',
    `status became ${stored('br-own')?.status}`);
}

{
  const res = await patch('caregiver.nairobird', { ...base, id: 'br-own', requestedBy: caregiverId, status: 'declined' });
  ok('self-decline is refused too, so the rule is about deciding and not about approvals',
    reasons(res).includes('self_decision_not_permitted'), reasons(res).join(',') || 'the write was accepted');
}

console.log('\nAn authorised custodian still completes the workflow\n');

{
  const res = await patch('chief', { ...base, id: 'br-own', requestedBy: caregiverId, status: 'approved' });
  ok('the custodian may approve', reasons(res).length === 0, reasons(res).join(','));
  ok('the stored status is approved', stored('br-own')?.status === 'approved',
    `status is ${stored('br-own')?.status}`);
}

console.log('\nThe client refuses the same things, and does not merely fail a button\n');

{
  const { makeCtx } = require('./dom');
  const { run } = makeCtx({ setTimeout: () => 0 });
  run('DB.load(); DB.seedDemo();');

  const r = run(`
    (function(){
      const head = (DB.db.users||[]).find(u => u.roleId === 'mediahead');
      const cg   = (DB.db.users||[]).find(u => u.roleId === 'caregiver');
      const item = ((DB.db.libraryItems||[]).find(i => i.borrowable !== false)) || { id:'i', title:'T', department:'Field Care' };
      /* The head requests a book owned by another department, so it needs a
         decision rather than being auto-approved. */
      const other = (DB.db.departments||[]).find(d => d.name && d.name !== (deptObj(head.departmentId)||{}).name);
      const book = { ...item, ownerDepartment: (other && other.name) || 'Media & IT', department:(other && other.name) || 'Media & IT' };
      const gate = LIBRARY.canBorrow(head, book);
      if (!gate.ok) return { skipped: gate.why };
      LIBRARY.request(head, book, '2026-12-13', '2026-12-27', 'synthetic');
      const mine = (DB.db.borrowRequests||[]).find(x => x.requestedBy === head.id);
      if (!mine) return { skipped: 'no request created' };
      const decision = LIBRARY.decide(head, mine.id, 'approve');
      return { ok: decision.ok, error: decision.error || '', status: mine.status,
               canDecide: (LIBRARY.decide(head, mine.id, 'approve')||{}).ok };
    })()`);

  if (r && r.skipped) {
    /* A skipped assertion is a gap, not a pass. Fail loudly so a role change
       cannot quietly remove this check. */
    ok('a borrowing role exists to test the client with', false, r.skipped);
  } else {
    ok('the client refuses a person deciding their own request', r.ok === false, JSON.stringify(r));
    ok('the refusal explains that another person must approve',
      /cannot decide your own/i.test(r.error), r.error || '(no message)');
    ok('the client did not move the status', r.status === 'requested', r.status);
  }
}

/* A self-service collection is a standing invitation to self-grant. Every one
   must either carry its own signer rule or be listed as decision-guarded; a
   collection added to the first list and neither of the others is unguarded by
   construction, and nothing else would notice. This check is what makes the
   next such addition safe rather than lucky. */
{
  const src = readFileSync(new URL('../../api/index.js', import.meta.url), 'utf8');
  const pick = (re) => { const m = re.exec(src); return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : null; };
  const selfList = pick(/SELF_SERVICE_COLLECTIONS = new Set\(\[([^\]]*)\]\)/);
  const guardedList = pick(/SELF_DECISION_GUARDED = new Set\(\[([^\]]*)\]\)/);
  ok('the self-service collection list is readable', Array.isArray(selfList));
  ok('the decision-guarded list is readable', Array.isArray(guardedList));
  /* `approvals` is guarded by its own two-signature rule instead. */
  const signerRule = ['approvals'];
  const unguarded = (selfList || []).filter(c => !(guardedList || []).includes(c) && !signerRule.includes(c));
  ok('no self-service collection is left without a decision rule',
    unguarded.length === 0, `unguarded: ${unguarded.join(', ')}`);
}

console.log(`\n${passed}/${passed + failed} library loan durability checks passed\n`);
process.exit(failed ? 1 : 0);
