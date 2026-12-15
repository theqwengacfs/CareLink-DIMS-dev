/* Monday personal notes promise owner-only visibility. Team notes are scoped
   to the selected county (or an explicitly global meeting role). */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const source=readFileSync(new URL('../../api/index.js',import.meta.url),'utf8');
const baseline=JSON.parse(readFileSync(new URL('./capability-baseline.json',import.meta.url),'utf8'));
const setOf=name=>{const m=source.match(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`));assert.ok(m,name);return [...m[1].matchAll(/'([^']+)'/g)].map(x=>x[1]).sort();};
const attendees=Object.keys(baseline).filter(role=>baseline[role].includes('monday.meeting')).sort();
assert.deepEqual(setOf('MONDAY_NOTE_ATTENDEES'),attendees);
const require=createRequire(import.meta.url), {makeCtx}=require('./dom.js');
const {run}=makeCtx({setTimeout:()=>0});
const globalRoles=JSON.parse(run(`JSON.stringify(ROLES.filter(r=>r.scope&&(r.scope.geo==='global'||r.scope.crossCounty)).map(r=>r.id))`));
assert.deepEqual(setOf('MONDAY_NOTE_GLOBAL_ROLES'),globalRoles.filter(id=>attendees.includes(id)).sort());
const f=await clinicalFixture();
const put=(u,p)=>f.call('state',{method:'PUT',token:f.tokens[u],body:{patches:[p]}});
const reasons=r=>(r.body.rejected||[]).map(x=>x.reason);
const row=id=>(f.state().db.mondayNotes||[]).find(x=>x.id===id);
const create=(id,visibility,text)=>({c:'mondayNotes',id,set:{id,countyId:'kisumu',authorId:'fx-caregiver',authorName:'FORGED NAME',createdAt:'2001-01-01',visibility,text,status:'open'}});
let r=await put('caregiver.nairobird',create('private','private','SYNTHETIC-PRIVATE-NOTE'));
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('private').authorId,'fx-caregiver');assert.notEqual(row('private').authorName,'FORGED NAME');assert.notEqual(row('private').createdAt,'2001-01-01');
r=await put('caregiver.nairobird',create('team','team','SYNTHETIC-TEAM-NOTE'));
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
for(const route of ['state','state?fast=1','state/collection?name=mondayNotes']) {
 let read=await f.call(route,{token:f.tokens['caregiver.nairobird']});assert.equal(read.status,200);
 if(route!=='state?fast=1') assert.match(JSON.stringify(read.body),/SYNTHETIC-PRIVATE-NOTE/);
 read=await f.call(route,{token:f.tokens['synthetic-assistant.localtest']});
 assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-PRIVATE-NOTE/);
 if(route!=='state?fast=1') assert.match(JSON.stringify(read.body),/SYNTHETIC-TEAM-NOTE/);
 read=await f.call(route,{token:f.tokens['synthetic-homa-assistant.localtest']});
 assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-PRIVATE-NOTE|SYNTHETIC-TEAM-NOTE/);
 read=await f.call(route,{token:f.tokens['synthetic-director.localtest']});
 assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-PRIVATE-NOTE/);
 if(route!=='state?fast=1') assert.match(JSON.stringify(read.body),/SYNTHETIC-TEAM-NOTE/);
}
r=await put('synthetic-assistant.localtest',{c:'mondayNotes',id:'private',set:{status:'done'}});
assert.ok(reasons(r).includes('monday_note_scope_denied'),JSON.stringify(r.body));
r=await put('synthetic-assistant.localtest',{c:'mondayNotes',id:'team',set:{status:'done'}});
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));assert.equal(row('team').status,'done');
r=await put('synthetic-assistant.localtest',{c:'mondayNotes',id:'team',set:{text:'FORGED'}});
assert.ok(reasons(r).includes('monday_note_edit_denied'),JSON.stringify(r.body));
r=await put('synthetic-homa-assistant.localtest',{c:'mondayNotes',id:'team',set:{status:'open'}});
assert.ok(reasons(r).includes('monday_note_scope_denied'),JSON.stringify(r.body));
r=await put('caregiver.nairobird',{c:'mondayNotes',id:'private',del:true});
assert.ok(reasons(r).includes('monday_note_delete_denied'),JSON.stringify(r.body));
r=await put('synthetic-assistant.localtest',create('forged','team','forged'));
assert.ok(reasons(r).includes('monday_note_scope_denied'),JSON.stringify(r.body));
f.change(s=>{s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides={deny:['monday.meeting']};});
r=await put('caregiver.nairobird',create('denied','team','denied'));
assert.ok(reasons(r).includes('monday_note_authority_required'),JSON.stringify(r.body));
f.change(s=>{delete s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides;});
let before=f.state().rev;
f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'mondayNotes',id:'private',set:{text:'SYNTHETIC-OLD-PRIVATE'},before:{text:'SYNTHETIC-OLD-PRIVATE'}}]}];});
let delta=await f.call('state?since='+before,{token:f.tokens['synthetic-assistant.localtest']});
assert.equal(delta.body.requiresScopedRefresh,true);assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-PRIVATE|SYNTHETIC-PRIVATE-NOTE/);
delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-PRIVATE/);
assert.equal(delta.body.patches.find(p=>p.c==='mondayNotes').set.text,'SYNTHETIC-PRIVATE-NOTE');
before=f.state().rev;
f.change(s=>{s.db.mondayNotes=s.db.mondayNotes.filter(n=>n.id!=='team');s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'mondayNotes',id:'team',del:true}]}];});
delta=await f.call('state?since='+before,{token:f.tokens['synthetic-assistant.localtest']});
assert.equal(delta.body.requiresScopedRefresh,true);
f.change(s=>{s.db.mondayNotes.push(
 {id:'invalid-visibility',authorId:'fx-caregiver',countyId:'kisumu',visibility:'unknown',text:'SYNTHETIC-MALFORMED-NOTE'},
 {id:'duplicate',authorId:'fx-caregiver',countyId:'kisumu',visibility:'team',text:'SYNTHETIC-DUPLICATE-NOTE'},
 {id:'duplicate',authorId:'fx-caregiver',countyId:'kisumu',visibility:'team',text:'SYNTHETIC-DUPLICATE-NOTE'});});
const read=await f.call('state/collection?name=mondayNotes',{token:f.tokens['caregiver.nairobird']});
assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-MALFORMED-NOTE|SYNTHETIC-DUPLICATE-NOTE/);
r=await put('caregiver.nairobird',{c:'mondayNotes',id:'duplicate',set:{status:'done'}});
assert.ok(reasons(r).includes('monday_note_ambiguous'),JSON.stringify(r.body));
console.log('Monday note privacy and write authority: passed');
