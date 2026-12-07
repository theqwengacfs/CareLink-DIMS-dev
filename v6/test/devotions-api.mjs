/* Authenticated synthetic fixture only; never contacts a real provider. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import D from '../src/devotion_rules.js';
const f=await clinicalFixture(),assistant='synthetic-assistant.localtest',cg='caregiver.nairobird',mcm='mcm.kisumu',other='synthetic-homa-assistant.localtest';
let n=0;const cmd=(user,command,payload,id)=>f.call('devotions/command',{method:'POST',token:f.tokens[user],body:{command,payload,requestId:id||`synthetic-devotion-${++n}`}});
const good=async(u,c,p,id)=>{const r=await cmd(u,c,p,id);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.rec;};
const deny=async(u,c,p,code)=>{const before=f.kv.get('carelink_cloud_v66'),r=await cmd(u,c,p);assert.ok(r.status>=400,JSON.stringify(r.body));if(code)assert.equal(r.body.code,code);assert.equal(f.kv.get('carelink_cloud_v66'),before);};
assert.equal(D.easter(2026),'2026-04-05');assert.equal(D.specialDays(2026)['2026-04-03'],'Good Friday');
const year=Number(f.today.slice(0,4)),p={countyId:'kisumu',year};
await deny(cg,'generate',p,'devotion_assistant_required');await deny(other,'generate',p,'devotion_scope_denied');
const requestId='synthetic-devotion-generate-retry',roster=await good(assistant,'generate',p,requestId);
const retry=await cmd(assistant,'generate',p,requestId);assert.equal(retry.body.duplicate,true);
await deny(assistant,'generate',p,'devotion_roster_exists');
assert(roster.assignments.length>=260&&roster.assignments.length<=262);
assert(roster.assignments.every(a=>{const d=new Date(a.date+'T00:00:00Z').getUTCDay();return d>=1&&d<=5&&(d>=2&&d<=4?a.time==='08:30–09:00':a.time==='Time not specified');}));
assert(roster.assignments.filter(a=>a.special).every(a=>a.leaderId==='fx-director'));
const eligible=f.state().db.users.filter(u=>D.active(u)&&u.countyId==='kisumu'&&u.roleId!=='director');
const counts=eligible.map(u=>roster.assignments.filter(a=>!a.special&&a.leaderId===u.id).length);
assert(Math.max(...counts)-Math.min(...counts)<=1,'fair randomized rounds');
const date=roster.assignments.find(a=>!a.special&&a.leaderId==='fx-caregiver').date;
const common={countyId:'kisumu',date};
await deny(mcm,'save',{...common,version:0,reference:'John 3:16',prayerNotes:'Synthetic private'},'devotion_leader_required');
const baseRev=f.state().rev;
let rec=await good(cg,'save',{...common,version:0,reference:'John 3:16',prayerNotes:'Synthetic private first draft',discussion:'',actions:''});
let view=await f.call('state',{token:f.tokens[mcm]});assert.equal(view.body.db.devotionMeetings?.length||0,0);
view=await f.call('state/collection?name=devotionMeetings',{token:f.tokens[mcm]});assert.equal(view.body.records.length,0);
view=await f.call('state?since='+baseRev,{token:f.tokens[mcm]});assert(!JSON.stringify(view.body).includes('Synthetic private first draft'));
rec=await good(cg,'save',{...common,version:rec.version,reference:'John 3:16',prayerNotes:'Synthetic final prayer',discussion:'Synthetic discussion',actions:'Synthetic action'});
await deny(cg,'share',{...common,version:1},'devotion_conflict');
rec=await good(cg,'share',{...common,version:rec.version});assert.equal(rec.status,'shared');
view=await f.call('state',{token:f.tokens[mcm]});assert.equal(view.body.db.devotionMeetings[0].prayerNotes,'Synthetic final prayer');
view=await f.call('state?since='+baseRev,{token:f.tokens[mcm]});assert(!JSON.stringify(view.body).includes('Synthetic private first draft'));assert(JSON.stringify(view.body).includes('Synthetic final prayer'));
view=await f.call('state',{token:f.tokens[other]});assert.equal(view.body.db.devotionMeetings?.length||0,0);assert.equal(view.body.db.devotionRosters?.length||0,0);
await deny(cg,'save',{...common,version:rec.version,reference:'Changed',prayerNotes:'Changed'},'devotion_shared_locked');
rec=await good(assistant,'closing',{...common,version:rec.version,closingId:'fx-mcm'});assert.equal(rec.closingId,'fx-mcm');
const forged=await f.call('state',{method:'PUT',token:f.tokens[cg],body:{patches:[{c:'devotionMeetings',id:rec.id,set:{prayerNotes:'forged'}}]}});assert.equal(forged.body.rejected[0].reason,'devotion_command_required');
const newDate=roster.assignments.find(a=>!a.special&&a.date!==date).date;
await deny(assistant,'assign',{countyId:'kisumu',date:newDate,version:0,leaderId:'fx-caregiver',reason:'Synthetic change'},'devotion_conflict');
const changed=await good(assistant,'assign',{countyId:'kisumu',date:newDate,version:roster.version,leaderId:'fx-caregiver',reason:'Synthetic coverage'});
assert.equal(changed.assignments.find(a=>a.date===newDate).changeReason,'Synthetic coverage');
assert(f.state().db.audit.some(x=>x.action==='devotion.minutes_shared'));assert(!JSON.stringify(f.state().db.audit).includes('Synthetic final prayer'));
const weekday=new Date(f.today+'T00:00:00Z').getUTCDay(),week=new Date(Date.parse(f.today+'T00:00:00Z')-((weekday+6)%7)*86400000).toISOString().slice(0,10);
const minutes={countyId:'kisumu',week,version:0,secretaryName:'Synthetic secretary',attendanceSummary:'Synthetic recorded attendance',keyResolutions:'Synthetic resolution',customNotes:'Synthetic notes'};
await deny(cg,'monday_minutes',minutes,'devotion_assistant_required');await deny(other,'monday_minutes',minutes,'devotion_scope_denied');
let mon=await good(assistant,'monday_minutes',minutes);assert.equal(mon.template,'provisional-v1');
await deny(assistant,'monday_minutes',minutes,'devotion_conflict');
mon=await good(assistant,'monday_minutes',{...minutes,version:mon.version,keyResolutions:'Synthetic revised resolution'});
assert.equal(mon.revisions[0].keyResolutions,'Synthetic resolution');
view=await f.call('state',{token:f.tokens[mcm]});assert.equal(view.body.db.mondaySittingMinutes[0].version,2);
view=await f.call('state',{token:f.tokens[cg]});assert.equal(view.body.db.mondaySittingMinutes?.length||0,0);
view=await f.call('state',{token:f.tokens[other]});assert.equal(view.body.db.mondaySittingMinutes?.length||0,0);
const badMinutes=await f.call('state',{method:'PUT',token:f.tokens[assistant],body:{patches:[{c:'mondaySittingMinutes',id:mon.id,set:{customNotes:'forged'}}]}});assert.equal(badMinutes.body.rejected[0].reason,'devotion_command_required');
// A lost provider response can follow a successful commit. The same request
// must return its receipt rather than append another revision.
const lostId='synthetic-minutes-lost-response',lostPayload={...minutes,version:mon.version,keyResolutions:'Synthetic third resolution'};
f.loseNextCommitResponse();assert.equal((await cmd(assistant,'monday_minutes',lostPayload,lostId)).status,503);
const committed=f.state();assert.equal(committed.db.mondaySittingMinutes[0].version,3);
assert.equal((await cmd(assistant,'monday_minutes',lostPayload,lostId)).body.duplicate,true);
assert.deepEqual(f.state().db.mondaySittingMinutes,committed.db.mondaySittingMinutes);
assert.equal((await cmd(assistant,'monday_minutes',{...lostPayload,keyResolutions:'Synthetic altered'},lostId)).body.code,'request_id_conflict');
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticDevotionConcurrent='preserved';}));
const conflict=await cmd(assistant,'monday_minutes',{...minutes,version:3},'synthetic-minutes-cas-conflict');
assert.equal(conflict.status,409);assert.equal(f.state().db.meta.syntheticDevotionConcurrent,'preserved');
assert(!f.state().db.devotionCommandReceipts.some(r=>r.id==='synthetic-minutes-cas-conflict'));

// Duplicate receipts remain available at capacity; no new command may truncate
// either audit array, and stored workflow data stays unchanged.
for(const field of ['audit','db.audit']){
 const original=f.state(),large=Array.from({length:5000},(_,i)=>({id:'synthetic-audit-'+i}));
 f.change(s=>{if(field==='audit')s.audit=large;else s.db.audit=large;});
 const before=f.state();assert.equal((await cmd(assistant,'monday_minutes',lostPayload,lostId)).body.duplicate,true);
 const blocked=await cmd(assistant,'monday_minutes',{...minutes,version:3},'synthetic-minutes-capacity-'+field.replace('.','-'));
 assert.equal(blocked.status,503);assert.equal(blocked.body.code,'devotion_audit_or_revision_unavailable');
 assert.deepEqual(f.state().db.mondaySittingMinutes,before.db.mondaySittingMinutes);
 assert.deepEqual(f.state().db.devotionCommandReceipts,before.db.devotionCommandReceipts);
 assert.deepEqual(field==='audit'?f.state().audit:f.state().db.audit,large);
 f.change(s=>{s.audit=original.audit;s.db.audit=original.db.audit;});
}

// Refuse ambiguous or malformed structures without rewriting their contents.
const clean=f.state();
for(const mutate of [
 db=>{db.devotionCommandReceipts.push({...db.devotionCommandReceipts[0]});},
 db=>{db.devotionCommandReceipts[0].digest='broken';},
 db=>{db.devotionRosters.push({...db.devotionRosters[0]});},
 db=>{db.devotionMeetings.push({...db.devotionMeetings[0],id:'synthetic-other-id'});},
 db=>{db.mondaySittingMinutes[0].revisions={broken:true};},
 db=>{db.devotionRosters[0].assignments.push({...db.devotionRosters[0].assignments[0]});},
 db=>{db.devotionMeetings={broken:true};}
]){
 f.change(s=>{for(const key of D.OWNED)s.db[key]=structuredClone(clean.db[key]);mutate(s.db);});
 const before=f.kv.get('carelink_cloud_v66');const r=await cmd(assistant,'monday_minutes',{...minutes,version:3});
 assert.equal(r.status,503);assert.equal(r.body.code,'devotion_storage_invalid');
 assert.equal(f.kv.get('carelink_cloud_v66'),before,'malformed data must remain intact');
}
f.change(s=>{for(const key of D.OWNED)s.db[key]=structuredClone(clean.db[key]);
 s.db.mondaySittingMinutes[0].countyId='synthetic-other-county';});
const collisionBefore=f.kv.get('carelink_cloud_v66');
const idCollision=await cmd(assistant,'monday_minutes',minutes,'synthetic-minutes-id-collision');
assert.equal(idCollision.status,503);assert.equal(idCollision.body.code,'devotion_storage_invalid');
assert.equal(f.kv.get('carelink_cloud_v66'),collisionBefore,'an ID collision must not overwrite an unrelated row');
f.change(s=>{for(const key of D.OWNED)s.db[key]=structuredClone(clean.db[key]);});

// The real compressed head binds all three workflow collections and receipts.
// A current head must not accept a prior shard missing the latest revision.
f.change(s=>{s.db.meta.syntheticPadding='x'.repeat(140000);});
const previous=f.state();
assert.equal((await cmd(assistant,'monday_minutes',{...minutes,version:3,keyResolutions:'Synthetic fourth resolution'},'synthetic-minutes-recovery')).status,200);
const newer=f.state(),liveRoot=f.kv.get('carelink_cloud_v66');
const digest=crypto.createHash('sha256').update(JSON.stringify(D.OWNED.map(name=>newer.db[name]))).digest('hex');
assert.equal(JSON.parse(liveRoot).head.devotionRecoveryDigest,digest);
f.kv.set('synthetic-devotion-old-shard',zlib.gzipSync(Buffer.from(JSON.stringify(previous))).toString('base64'));
const brokenRoot=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:['synthetic-devotion-missing-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-devotion-old-shard'],head:{rev:newer.rev,devotionRecoveryDigest:digest}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');
f.kv.set('carelink_cloud_v66',brokenRoot);__resetCloudCachesForTests();
try{
 assert.equal((await f.call('state',{token:f.tokens.chief})).status,503);
 assert.equal(f.kv.get('carelink_cloud_v66'),brokenRoot,'failed recovery must preserve the manifest');
}finally{f.kv.set('carelink_cloud_v66',liveRoot);__resetCloudCachesForTests();}
// Each bound collection matters even when the other three match.
for(const name of D.OWNED){
 const altered=structuredClone(newer);altered.db[name].pop();
 const key='synthetic-devotion-altered-shard';f.kv.set(key,zlib.gzipSync(Buffer.from(JSON.stringify(altered))).toString('base64'));
 const manifest=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:[key],shardDigests:['bad'],head:{rev:newer.rev,devotionRecoveryDigest:digest}});
 f.kv.set('carelink_cloud_v66',manifest);__resetCloudCachesForTests();
 try{assert.equal((await f.call('state',{token:f.tokens.chief})).status,503,`${name} mismatch must block recovery`);assert.equal(f.kv.get('carelink_cloud_v66'),manifest);}
 finally{f.kv.set('carelink_cloud_v66',liveRoot);__resetCloudCachesForTests();}
}
console.log('Devotions and Monday minutes: scope, revision, idempotency, corruption, audit capacity and stale-shard preservation passed.');
