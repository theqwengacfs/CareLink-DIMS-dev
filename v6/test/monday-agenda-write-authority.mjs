/* Generic state writes must not let an attendee rewrite the Monday agenda.
   The agenda remains readable to attendees; only its management is gated. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { clinicalFixture } from './clinical-api-fixture.mjs';

/* capability-baseline.js independently checks this catalogue against RBAC.
   Pin the server set to it so an intended change requires reviewing both. */
const baseline = JSON.parse(readFileSync(new URL('./capability-baseline.json', import.meta.url), 'utf8'));
const server = readFileSync(new URL('../../api/index.js', import.meta.url), 'utf8');
const roleLiteral = server.match(/const MONDAY_AGENDA_MANAGERS = new Set\(\[([^\]]*)\]\)/);
assert.ok(roleLiteral, 'agenda role set must be present');
const serverRoles = [...roleLiteral[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
const clientRoles = Object.keys(baseline).filter(role => baseline[role].includes('monday.manage')).sort();
assert.deepEqual(serverRoles, clientRoles, 'agenda write roles must match the pinned client capability catalogue');

const f = await clinicalFixture();
const put = (user, patch) => f.call('state', { method:'PUT', token:f.tokens[user], body:{patches:[patch]} });
const reasons = r => (r.body.rejected || []).map(x => x.reason);
const agenda = () => (f.state().db.mondayAgendas || []).find(x => x.id === 'synthetic-agenda');
const create = {c:'mondayAgendas', id:'synthetic-agenda', set:{title:'Original agenda', countyId:'kisumu', items:[]}};
let r = await put('synthetic-assistant.localtest', create);
assert.deepEqual(reasons(r), [], JSON.stringify(r.body));
assert.equal(agenda().title, 'Original agenda');
for (const user of ['caregiver.nairobird', 'synthetic-finance.localtest']) {
  for (const patch of [
    {c:'mondayAgendas', id:'synthetic-agenda', set:{title:'Forged'}},
    {c:'mondayAgendas', id:'synthetic-agenda', del:true},
    {c:'mondayAgendas', id:'synthetic-forgery', set:{title:'Forged'}}
  ]) {
    r = await put(user, patch);
    assert.ok(reasons(r).includes('collection_authority_required'), JSON.stringify(r.body));
    assert.equal(agenda().title, 'Original agenda');
  }
}
r = await put('synthetic-homa-assistant.localtest', {c:'mondayAgendas',id:'synthetic-agenda',set:{title:'Cross-county'}});
assert.ok(reasons(r).includes('monday_agenda_scope_denied'),JSON.stringify(r.body));
r = await put('synthetic-assistant.localtest', {c:'mondayAgendas',id:'synthetic-agenda',set:{countyId:'homabay'}});
assert.ok(reasons(r).includes('monday_agenda_identity_denied'),JSON.stringify(r.body));
r = await put('synthetic-assistant.localtest', {c:'mondayAgendas',id:'other',set:{title:'Wrong county',countyId:'homabay'}});
assert.ok(reasons(r).includes('monday_agenda_scope_denied'),JSON.stringify(r.body));
assert.equal(agenda().title,'Original agenda');
r = await f.call('state', {method:'GET', token:f.tokens['caregiver.nairobird']});
assert.equal(r.status, 200);
assert.ok(JSON.stringify(r.body).includes('Original agenda'), 'attendees retain read access');
f.change(s => { s.db.users.find(u => u.username === 'synthetic-assistant.localtest').permOverrides = {deny:['monday.manage']}; });
r = await put('synthetic-assistant.localtest', {c:'mondayAgendas', id:'synthetic-agenda', set:{title:'Denied'}});
assert.ok(reasons(r).includes('collection_authority_required'), JSON.stringify(r.body));
assert.equal(agenda().title, 'Original agenda');
r = await put('chief', {c:'mondayAgendas', id:'synthetic-agenda', set:{title:'Chief update'}});
assert.deepEqual(reasons(r), [], JSON.stringify(r.body));
assert.equal(agenda().title, 'Chief update');
console.log('Monday agenda write authority: passed');
