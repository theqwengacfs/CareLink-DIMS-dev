/* Synthetic fast-pack cache tests; no real accounts or records. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),token=f.tokens['mcm.kisumu'];
f.change(s=>{
 s.db.careResidents=[{id:'synthetic-resident',patientId:'long'}];
 s.db.careLogs=[{id:'synthetic-log',residentId:'synthetic-resident',note:'SYNTHETIC-ORIGINAL'}];
 s.db.careIncidents=[{id:'synthetic-incident',residentId:'synthetic-resident',actions:'SYNTHETIC-INCIDENT'}];
});
async function first(){const r=await f.call('state?fast=1',{token});assert.equal(r.status,200);assert.match(r.body.packVersion,/^[a-f0-9]{64}$/);return r.body;}
async function data(pack){let b64=pack.part0;for(let i=1;i<pack.totalParts;i++){const p=await f.call(`state?fast=1&targetRev=${pack.rev}&part=${i}`,{token});assert.equal(p.status,200);assert.equal(p.body.packVersion,pack.packVersion);b64+=p.body.data;}return JSON.parse(zlib.gunzipSync(Buffer.from(b64,'base64'))).db;}
const initial=await first(),same=await first();
assert.equal(same.packVersion,initial.packVersion);assert.equal(same.part0,initial.part0);
assert.match(JSON.stringify(await data(initial)),/SYNTHETIC-ORIGINAL/);
// Deliberately bypass fixture cache reset to retain the old fast pack. These
// mutations simulate a changed root with the same advertised revision/saved.
const s=f.state(),rev=s.rev,saved=s.saved;
s.db.careLogs[0].note='SYNTHETIC-REDACTED';
f.kv.set('carelink_cloud_v66',JSON.stringify(s));
const changed=await first();assert.equal(changed.rev,rev);assert.equal(changed.saved,saved);
assert.notEqual(changed.packVersion,initial.packVersion);
const changedDb=await data(changed);assert.match(JSON.stringify(changedDb.careLogs),/SYNTHETIC-REDACTED/);assert.doesNotMatch(JSON.stringify(changedDb),/SYNTHETIC-ORIGINAL/);
const next=f.state();next.db.users.find(u=>u.username==='mcm.kisumu').permOverrides={deny:['care.incident']};
f.kv.set('carelink_cloud_v66',JSON.stringify(next));
const denied=await first();assert.equal(denied.rev,rev);assert.notEqual(denied.packVersion,changed.packVersion);
assert.doesNotMatch(JSON.stringify(await data(denied)),/SYNTHETIC-INCIDENT/);
const part=await f.call(`state?fast=1&targetRev=${rev}&part=0`,{token});assert.equal(part.status,200);assert.equal(part.body.packVersion,denied.packVersion);
assert.equal(f.state().db.careIncidents[0].actions,'SYNTHETIC-INCIDENT','authorization never modifies source');
// The full snapshot's paged manifest and separately requested pages also bind
// the same authorized projection, even when public rev/saved don't change.
const large=f.state();large.db.careLogs[0].note='SYNTHETIC-PAGE-'+ 'x'.repeat(530000);
f.kv.set('carelink_cloud_v66',JSON.stringify(large));
const base=await f.call('state',{token});assert.equal(base.status,200);
assert.ok(base.body.pagedCollections.some(c=>c.name==='careLogs'));assert.match(base.body.projectionVersion,/^[a-f0-9]{64}$/);
const page=await f.call('state/collection?name=careLogs&offset=0&projectionVersion=1',{token});
assert.equal(page.status,200);assert.equal(page.body.projectionVersion,base.body.projectionVersion);
assert.equal(page.body.offset,0);assert.equal(page.body.nextOffset,page.body.records.length);
const changedPage=f.state();changedPage.db.careLogs[0].note='SYNTHETIC-NEW-PAGE-'+ 'x'.repeat(530000);
f.kv.set('carelink_cloud_v66',JSON.stringify(changedPage));
const pageAfter=await f.call('state/collection?name=careLogs&offset=0&projectionVersion=1',{token});
assert.equal(pageAfter.body.rev,base.body.rev);assert.notEqual(pageAfter.body.projectionVersion,base.body.projectionVersion);
assert.match(pageAfter.body.records[0].note,/SYNTHETIC-NEW-PAGE/);
const hidden=f.state();hidden.db.careLogs.push({id:'synthetic-hidden',residentId:'missing',note:'SYNTHETIC-HIDDEN'});
f.kv.set('carelink_cloud_v66',JSON.stringify(hidden));
const pageHidden=await f.call('state/collection?name=careLogs&offset=0&projectionVersion=1',{token});
assert.equal(pageHidden.body.projectionVersion,pageAfter.body.projectionVersion,'hidden content does not influence the visible projection token');
console.log('Fast-pack and paged scope: same-revision changes cannot reuse obsolete cached projections or silently match changed pages.');
