/* The movement ledger follows the same write authority as inventory items.
   These are synthetic state patches, not a claim that movement rows are
   append-only or that movement and item changes are atomic. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const f = await clinicalFixture();
const put = (user, patch) => f.call('state', {method:'PUT', token:f.tokens[user], body:{patches:[patch]}});
const reasons = r => (r.body.rejected || []).map(x => x.reason);
const row = id => (f.state().db.inventoryMoves || []).find(x => x.id === id);
const patch = (id, set) => ({c:'inventoryMoves', id, set});
let r = await put('kisumu.admin', patch('move-1', {itemId:'synthetic-item', from:'A', to:'B'}));
assert.deepEqual(reasons(r), [], JSON.stringify(r.body));
assert.equal(row('move-1').to, 'B');
for (const user of ['caregiver.nairobird', 'synthetic-finance.localtest']) {
  for (const p of [patch('forged', {itemId:'synthetic-item', to:'C'}), patch('move-1', {to:'C'}), {c:'inventoryMoves', id:'move-1', del:true}]) {
    r = await put(user, p);
    assert.ok(reasons(r).includes('inventory_authority_required'), JSON.stringify(r.body));
    assert.equal(row('move-1').to, 'B');
    assert.equal(row('forged'), undefined);
  }
}
/* An explicitly delegated inventory capability is accepted just as for the
   existing inventoryItems gate; an explicit denial always overrides it. */
f.change(s => { s.db.users.find(u => u.username === 'synthetic-finance.localtest').permOverrides = {grant:['inventory.manage']}; });
r = await put('synthetic-finance.localtest', patch('move-2', {itemId:'synthetic-item', to:'D'}));
assert.deepEqual(reasons(r), [], JSON.stringify(r.body));
assert.equal(row('move-2').to, 'D');
f.change(s => { s.db.users.find(u => u.username === 'synthetic-finance.localtest').permOverrides = {grant:['inventory.manage'], deny:['inventory.manage']}; });
r = await put('synthetic-finance.localtest', patch('move-2', {to:'E'}));
assert.ok(reasons(r).includes('inventory_authority_required'), JSON.stringify(r.body));
assert.equal(row('move-2').to, 'D');
f.change(s => { s.db.users.find(u => u.username === 'kisumu.admin').permOverrides = {deny:['inventory.manage']}; });
r = await put('kisumu.admin', {c:'inventoryMoves', id:'move-1', del:true});
assert.ok(reasons(r).includes('inventory_authority_required'), JSON.stringify(r.body));
assert.equal(row('move-1').to, 'B');
f.change(s => { s.db.users.find(u => u.username === 'kisumu.admin').permOverrides = {deny:'inventory.manage'}; });
r = await put('kisumu.admin', patch('move-1', {to:'E'}));
assert.ok(reasons(r).includes('inventory_authority_required'), JSON.stringify(r.body));
assert.equal(row('move-1').to, 'B');
console.log('Inventory movement write authority: passed');
