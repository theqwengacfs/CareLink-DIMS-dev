/* Real handler, authenticated synthetic roles, isolated mock writable primary. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import R from '../src/care_rules.js';
import W from '../src/care_workflow.js';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
const f=await clinicalFixture();let checks=0,review,referral;
const cg='caregiver.nairobird',mcm='mcm.kisumu',coord='coord.nairobird',intl='synthetic-intl.localtest';
const check=async(name,fn)=>{await fn();checks++;console.log('  ok  '+name);};
const good=async(user,name,payload,id)=>{const r=await f.command(user,name,payload,id);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.ok,true);return r.body.rec;};
const denied=async(user,name,payload,code)=>{const before=f.kv.get('carelink_cloud_v66'),r=await f.command(user,name,payload);assert.ok(r.status>=400,JSON.stringify(r.body));if(code)assert.equal(r.body.code,code);assert.equal(f.kv.get('carelink_cloud_v66'),before,'denied commands cannot save partial work');return r;};
const patch=async(user,patches)=>f.call('state',{method:'PUT',token:f.tokens[user],body:{patches}});
await check('commands require admitted active sessions and same-origin writes',async()=>{
 assert.equal((await f.call('care/command',{method:'POST',body:{command:'create_review',payload:{patientId:'short'},requestId:'synthetic-no-session'}})).status,401);
 assert.equal((await f.call('care/command',{method:'POST',token:f.tokens[cg],headers:{origin:'https://elsewhere.example'},body:{}})).status,403);
 await denied('synthetic-finance.localtest','create_review',{patientId:'long',fields:f.fields,evaluatedAt:new Date().toISOString()},'clinical_scope_denied');
 await denied(cg,'create_review',{patientId:'otherarea',fields:f.fields,evaluatedAt:new Date().toISOString()},'clinical_scope_denied');
 await denied('synthetic-homa-mcm.localtest','create_review',{patientId:'long',fields:f.fields,evaluatedAt:new Date().toISOString()},'clinical_scope_denied');
});
await check('global diagnostic endpoints fail closed without deleting legacy history',async()=>{
 const oldJournal=f.state().mergeJournal, oldAudit=f.state().audit;
 f.change(s=>{s.mergeJournal=[{id:'synthetic-conflict',collection:'mcmNotes',recordId:'synthetic-patient',kept:'SYNTHETIC-KEPT-SECRET',replaced:'SYNTHETIC-REPLACED-SECRET'}];
  s.audit.push({seq:999999,action:'synthetic.event',detail:'SYNTHETIC-AUDIT-SECRET'});});
 const journalBefore=JSON.stringify(f.state().mergeJournal),auditBefore=JSON.stringify(f.state().audit);
 for(const route of ['merge-journal','audit']){
  assert.equal((await f.call(route)).status,401);
  for(const user of ['chief',cg,mcm,'synthetic-finance.localtest','synthetic-director.localtest']){
   const res=await f.call(route,{token:f.tokens[user]});assert.equal(res.status,503,route+' '+user);
   assert.equal(res.body.code,'diagnostic_review_paused');assert.doesNotMatch(JSON.stringify(res.body),/SYNTHETIC-(KEPT|REPLACED|AUDIT)-SECRET/);
   assert.equal(res.headers['cache-control'],'no-store, max-age=0');
  }
 }
 assert.equal(JSON.stringify(f.state().mergeJournal),journalBefore);assert.equal(JSON.stringify(f.state().audit),auditBefore);
 f.change(s=>{s.mergeJournal=oldJournal;s.audit=oldAudit;});
});
await check('legacy audit and merge diagnostics are withheld from every state transport without deleting them',async()=>{
 const before=f.state(),oldAudit=before.db.audit,oldJournal=before.db.mergeJournal,oldBackups=before.db.backups,oldDeltas=before.deltas,oldMeta=JSON.stringify(before.db.meta);
 f.change(s=>{s.db.audit=[...(s.db.audit||[]),{id:'synthetic-clinical-audit',seq:90001,detail:'SYNTHETIC-STATE-AUDIT-SECRET'}];
  s.db.mergeJournal=[{id:'synthetic-clinical-merge',kept:'SYNTHETIC-STATE-MERGE-SECRET'}];
  s.db.backups=[{id:'synthetic-old-backup',payload:JSON.stringify({audit:[{detail:'SYNTHETIC-STATE-BACKUP-SECRET'}],mcmNotes:[{subjective:'SYNTHETIC-STATE-BACKUP-SECRET'}]})}];s.rev++;
  s.deltas=[{rev:s.rev,patches:[{c:'audit',id:'synthetic-clinical-audit',set:{detail:'SYNTHETIC-STATE-AUDIT-SECRET'}},{c:'mergeJournal',id:'synthetic-clinical-merge',before:{kept:'SYNTHETIC-STATE-MERGE-SECRET'}},{c:'backups',id:'synthetic-old-backup',set:{payload:'SYNTHETIC-STATE-BACKUP-SECRET'}}]}];});
 const persisted=JSON.stringify([f.state().db.audit,f.state().db.mergeJournal,f.state().db.backups]),since=f.state().rev-1;
 try{
  for(const user of ['chief',mcm,cg,'synthetic-finance.localtest']){
   for(const route of ['state','state/collection?name=audit','state/collection?name=mergeJournal','state/collection?name=backups','state?since='+since,'state?fast=1']){
    const r=await f.call(route,{token:f.tokens[user]});assert.equal(r.status,200,user+' '+route);
    assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC-STATE-(AUDIT|MERGE|BACKUP)-SECRET/);
    if(route==='state'){assert.deepEqual(r.body.db.audit,[]);assert.deepEqual(r.body.db.mergeJournal,[]);assert.deepEqual(r.body.db.backups,[]);assert.equal(r.body.db.meta.auditHistoryUnavailable,true);assert.equal(r.body.db.meta.backupHistoryUnavailable,true);}
    else if(route.includes('collection'))assert.deepEqual(r.body.records,[]);
    else if(route.includes('since='))assert.ok((r.body.patches||[]).every(p=>!['audit','mergeJournal','backups'].includes(p.c)));
    else {let parts=r.body.part0;for(let i=1;i<r.body.totalParts;i++){const part=await f.call('state?fast=1&targetRev='+r.body.rev+'&part='+i,{token:f.tokens[user]});assert.equal(part.body.rev,r.body.rev);parts+=part.body.data;}const db=JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64'))).db;
     assert.deepEqual(db.audit,[]);assert.deepEqual(db.mergeJournal,[]);assert.deepEqual(db.backups,[]);assert.equal(db.meta.auditHistoryUnavailable,true);assert.equal(db.meta.backupHistoryUnavailable,true);}
   }
  }
  const boardUser='synthetic-finance.localtest',oldRole=f.state().creds[boardUser].roleId,oldUserRole=f.state().db.users.find(u=>u.username===boardUser).roleId;
  f.change(s=>{s.creds[boardUser].roleId='board.member';s.db.users.find(u=>u.username===boardUser).roleId='board.member';});
  try{const board=await f.call('state',{token:f.tokens[boardUser]});assert.equal(board.status,200);
   assert.equal(board.body.db.meta.auditHistoryUnavailable,true);assert.deepEqual(board.body.db.audit,[]);
   assert.doesNotMatch(JSON.stringify(board.body),/SYNTHETIC-STATE-(AUDIT|MERGE)-SECRET/);
  }finally{f.change(s=>{s.creds[boardUser].roleId=oldRole;s.db.users.find(u=>u.username===boardUser).roleId=oldUserRole;});}
  assert.equal(JSON.stringify([f.state().db.audit,f.state().db.mergeJournal,f.state().db.backups]),persisted);
  const heldBackup=JSON.stringify(f.state().db.backups);
  for(const p of [{c:'backups',id:'synthetic-old-backup',del:true},{c:'backups',id:'synthetic-old-backup',set:{payload:'forged'}},{c:'backups',id:'synthetic-new',set:{payload:'forged'}}]){
   const refusal=await patch('chief',[p]);assert.equal(refusal.status,200);assert.equal(refusal.body.rejected[0].reason,'backup_service_required');
  }
  assert.equal(JSON.stringify(f.state().db.backups),heldBackup);
  assert.equal(JSON.stringify(f.state().db.meta),oldMeta,'the client-only unavailable marker is not persisted');
 }finally{f.change(s=>{s.db.audit=oldAudit;if(oldJournal===undefined)delete s.db.mergeJournal;else s.db.mergeJournal=oldJournal;s.db.backups=oldBackups;s.deltas=oldDeltas;});}
});
await check('SOAP notes are scoped on full, paged, fast and delta reads and legacy writes cannot alter them',async()=>{
 const before=f.state(), oldNotes=before.db.mcmNotes, oldDeltas=before.deltas, oldOverrides=before.db.users.find(u=>u.username===mcm).permOverrides;
 f.change(s=>{
  s.db.mcmNotes=[{id:'note-ksm',patientId:'long',subjective:'SYNTHETIC-KISUMU-SECRET'},
   {id:'note-homa',patientId:'homa',subjective:'SYNTHETIC-HOMA-SECRET'},
   {id:'note-other',patientId:'other',subjective:'SYNTHETIC-OTHER-SECRET'},
   {id:'note-orphan',subjective:'SYNTHETIC-ORPHAN-SECRET'}];
  s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'mcmNotes',id:'note-ksm',set:{patientId:'long',subjective:'SYNTHETIC-OLDER-VALUE'},before:{subjective:'SYNTHETIC-BEFORE-SECRET'}},
   {c:'mcmNotes',id:'note-homa',set:{patientId:'homa'}},{c:'mcmNotes',id:'note-other',set:{patientId:'other'}},{c:'mcmNotes',id:'note-orphan',set:{subjective:'SYNTHETIC-ORPHAN-SECRET'}}]}];
 });
 const current=f.state(), stored=JSON.stringify(current.db.mcmNotes),base=current.rev-1;
 const expected={ [mcm]:['note-homa','note-ksm'], 'synthetic-homa-mcm.localtest':['note-homa'],[cg]:[],'synthetic-finance.localtest':[],'chief':[]};
 try{
  for(const [user,ids] of Object.entries(expected)){
   for(const route of ['state','state/collection?name=mcmNotes','state?since='+base]){
    const r=await f.call(route,{token:f.tokens[user]});assert.equal(r.status,200,user+' '+route);
    const rows=route==='state'?(r.body.db.mcmNotes||[]):route.includes('collection')?r.body.records:(r.body.patches||[]).filter(p=>p.c==='mcmNotes');
    assert.deepEqual(rows.map(row=>row.id).sort(),ids.slice().sort(),user+' '+route);
    assert.doesNotMatch(JSON.stringify(rows),/SYNTHETIC-ORPHAN-SECRET|SYNTHETIC-OTHER-SECRET|SYNTHETIC-BEFORE-SECRET|SYNTHETIC-OLDER-VALUE/);
   }
   const fast=await f.call('state?fast=1',{token:f.tokens[user]});assert.equal(fast.status,200);
   let parts=fast.body.part0;
   for(let i=1;i<fast.body.totalParts;i++){const part=await f.call('state?fast=1&targetRev='+fast.body.rev+'&part='+i,{token:f.tokens[user]});assert.equal(part.body.rev,fast.body.rev);parts+=part.body.data;}
   const db=JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64'))).db;
   assert.deepEqual((db.mcmNotes||[]).map(n=>n.id).sort(),ids.slice().sort(),user+' fast');
  }
  for(const user of [mcm,cg,'synthetic-finance.localtest']){
   const r=await patch(user,[{c:'mcmNotes',id:'note-ksm',set:{subjective:'SYNTHETIC-FORGED'}},{c:'mcmNotes',id:'note-ksm',del:true},
    {c:'mcmNotes',id:'note-new',set:{patientId:'long',subjective:'SYNTHETIC-FORGED'}}]);
   assert.equal(r.body.rejected.length,3);assert.ok(r.body.rejected.every(x=>x.reason==='clinical_command_required'));
   assert.equal(JSON.stringify(f.state().db.mcmNotes),stored);
  }
  // Populate the old fast-pack cache, then change authorization without clearing
  // the cache. A request for the old revision must not serve its prior content.
  const previous=await f.call('state?fast=1',{token:f.tokens[mcm]});const oldRev=previous.body.rev;
  const redacted=f.state();redacted.db.mcmNotes.find(n=>n.id==='note-ksm').subjective='SYNTHETIC-REDACTED';redacted.rev++;redacted.saved=new Date().toISOString();
  f.kv.set('carelink_cloud_v66',JSON.stringify(redacted));
  const afterRedaction=await f.call('state?fast=1&targetRev='+oldRev,{token:f.tokens[mcm]});assert.notEqual(afterRedaction.body.rev,oldRev,'a redacted note cannot be read from an old pack');
  const redactedDb=JSON.parse(zlib.gunzipSync(Buffer.from(afterRedaction.body.part0,'base64'))).db;
  assert.equal(redactedDb.mcmNotes.find(n=>n.id==='note-ksm').subjective,'SYNTHETIC-REDACTED');
  const changed=f.state();changed.db.users.find(u=>u.username===mcm).permOverrides={deny:['clinical.mcm']};changed.rev++;changed.saved=new Date().toISOString();
  f.kv.set('carelink_cloud_v66',JSON.stringify(changed));
  const revoked=await f.call('state?fast=1&targetRev='+oldRev,{token:f.tokens[mcm]});assert.equal(revoked.status,200);
  assert.notEqual(revoked.body.rev,oldRev,'a cached earlier scope cannot be reused after an explicit denial');
  const decoded=JSON.parse(zlib.gunzipSync(Buffer.from(revoked.body.part0,'base64'))).db;
  assert.deepEqual(decoded.mcmNotes,[]);
  const paged=await f.call('state/collection?name=mcmNotes',{token:f.tokens[mcm]});assert.deepEqual(paged.body.records,[]);
  f.change(s=>{delete s.db.users.find(u=>u.username===mcm).permOverrides;s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other'});});
  const ambiguous=await f.call('state/collection?name=mcmNotes',{token:f.tokens[mcm]});
  assert.deepEqual(ambiguous.body.records.map(n=>n.id),['note-homa'],'ambiguous duplicate patient IDs are withheld');
  f.change(s=>{s.db.patients.pop();s.db.mcmNotes={unreadable:'SYNTHETIC-MALFORMED-SECRET'};});
  const malformed=await f.call('state',{token:f.tokens[mcm]});assert.deepEqual(malformed.body.db.mcmNotes,[]);
  assert.equal(f.state().db.mcmNotes.unreadable,'SYNTHETIC-MALFORMED-SECRET','malformed legacy content remains stored');
 }finally{f.change(s=>{if(oldNotes===undefined)delete s.db.mcmNotes;else s.db.mcmNotes=oldNotes;s.deltas=oldDeltas;const u=s.db.users.find(u=>u.username===mcm);if(oldOverrides===undefined)delete u.permOverrides;else u.permOverrides=oldOverrides;});}
});
await check('condition reads and writes enforce scoped sensitive access without trusting historical patch data',async()=>{
 const initial=f.state(),oldConditions=initial.db.patientConditions,oldDeltas=initial.deltas;
 const cgOverrides=initial.db.users.find(u=>u.username===cg).permOverrides,mcmOverrides=initial.db.users.find(u=>u.username===mcm).permOverrides;
 f.change(s=>{
  s.db.patientConditions=[
   {id:'cond-malaria',patientId:'long',key:'malaria',status:'suspected',label:'SYNTHETIC-PRIVATE-LABEL',note:'SYNTHETIC-PRIVATE-NOTE',details:{private:'SYNTHETIC-PRIVATE-DETAIL'}},
   {id:'cond-hiv',patientId:'long',key:'hiv',sensitive:false,label:'SYNTHETIC-HIV-SECRET'},
   {id:'cond-flagged',patientId:'long',key:'malaria',sensitive:true,note:'SYNTHETIC-FLAG-SECRET'},
   {id:'cond-unknown',patientId:'long',key:'legacy-unknown',note:'SYNTHETIC-UNKNOWN-SECRET'},
   {id:'cond-otherarea',patientId:'otherarea',key:'malaria',note:'SYNTHETIC-AREA-SECRET'},
   {id:'cond-homa',patientId:'homa',key:'tb',note:'SYNTHETIC-HOMA-CONDITION'},
   {id:'cond-orphan',key:'malaria',note:'SYNTHETIC-ORPHAN-CONDITION'}];
  s.rev++;s.deltas=[{rev:s.rev,patches:s.db.patientConditions.map(r=>({c:'patientConditions',id:r.id,set:r,before:{note:'SYNTHETIC-OLD-CONDITION'}}))}];
 });
 const base=f.state().rev-1;
 try{
  for(const [user,ids] of [[cg,['cond-malaria']],[coord,['cond-malaria']],
   [mcm,['cond-malaria','cond-hiv','cond-flagged','cond-unknown','cond-otherarea','cond-homa']],
   ['synthetic-homa-mcm.localtest',['cond-homa']],['synthetic-finance.localtest',[]]]){
   for(const route of ['state','state/collection?name=patientConditions','state?since='+base,'state?fast=1']){
    const res=await f.call(route,{token:f.tokens[user]});assert.equal(res.status,200,user+' '+route);
    let rows;
    if(route==='state')rows=res.body.db.patientConditions||[];
    else if(route.includes('collection'))rows=res.body.records;
    else if(route.includes('since='))rows=(res.body.patches||[]).filter(p=>p.c==='patientConditions').map(p=>p.set);
    else {let parts=res.body.part0;for(let i=1;i<res.body.totalParts;i++){const part=await f.call('state?fast=1&targetRev='+res.body.rev+'&part='+i,{token:f.tokens[user]});assert.equal(part.body.rev,res.body.rev);parts+=part.body.data;}rows=JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64'))).db.patientConditions||[];}
    assert.deepEqual(rows.map(r=>r.id).sort(),ids.slice().sort(),user+' '+route);
    if(user===cg||user===coord){assert.deepEqual(rows[0],{id:'cond-malaria',patientId:'long',key:'malaria',label:'Malaria',sensitive:false,status:'suspected'});assert.doesNotMatch(JSON.stringify(res.body),/SYNTHETIC-(OLD-CONDITION|HIV-SECRET|FLAG-SECRET|UNKNOWN-SECRET|PRIVATE-(LABEL|NOTE|DETAIL)|HOMA-CONDITION)/);}
   }
  }
  const before=JSON.stringify(f.state().db.patientConditions);
  const forged=await patch(cg,[
   {c:'patientConditions',id:'cond-hiv',set:{key:'malaria',sensitive:false},before:{patientId:'long',key:'malaria'}},
   {c:'patientConditions',id:'cond-flagged',del:true},
   {c:'patientConditions',id:'cond-new-sensitive',set:{patientId:'long',key:'tb',sensitive:false}},
   {c:'patientConditions',id:'cond-new-unknown',set:{patientId:'long',key:'legacy-unknown'}},
   {c:'patientConditions',id:'cond-malaria',set:{patientId:'short'}},
   {c:'patientConditions',id:'cond-malaria',set:{id:'cond-forged-id'}}]);
  assert.equal(forged.body.rejected.length,6);assert.equal(JSON.stringify(f.state().db.patientConditions),before);
  const normal=await patch(cg,[{c:'patientConditions',id:'cond-new-normal',set:{patientId:'long',key:'malaria',status:'suspected'}}]);
  assert.equal(normal.body.rejected.length,0);
  const removed=await patch(mcm,[{c:'patientConditions',id:'cond-hiv',del:true}]);assert.equal(removed.body.rejected[0].reason,'condition_write_restricted');
  const previous=await f.call('state?fast=1',{token:f.tokens[mcm]}),oldRev=previous.body.rev;
  const changed=f.state();changed.db.users.find(u=>u.username===mcm).permOverrides={grant:['condition.sensitive'],deny:['condition.sensitive']};changed.rev++;changed.saved=new Date().toISOString();f.kv.set('carelink_cloud_v66',JSON.stringify(changed));
  const revoked=await f.call('state?fast=1&targetRev='+oldRev,{token:f.tokens[mcm]});assert.notEqual(revoked.body.rev,oldRev);
  const deniedDb=JSON.parse(zlib.gunzipSync(Buffer.from(revoked.body.part0,'base64'))).db;
  assert.ok(!deniedDb.patientConditions.some(r=>r.id==='cond-hiv'));
  const deniedWrite=await patch(mcm,[{c:'patientConditions',id:'cond-hiv',set:{note:'SYNTHETIC-FORGED'}}]);assert.equal(deniedWrite.body.rejected.length,1);
  const fieldPack=await f.call('state?fast=1',{token:f.tokens[cg]}),fieldRev=fieldPack.body.rev;
  const reclassified=f.state();reclassified.db.patientConditions.find(r=>r.id==='cond-malaria').key='hiv';reclassified.rev++;reclassified.saved=new Date().toISOString();f.kv.set('carelink_cloud_v66',JSON.stringify(reclassified));
  const afterReclassification=await f.call('state?fast=1&targetRev='+fieldRev,{token:f.tokens[cg]});assert.notEqual(afterReclassification.body.rev,fieldRev);
  const fieldDb=JSON.parse(zlib.gunzipSync(Buffer.from(afterReclassification.body.part0,'base64'))).db;
  assert.ok(!fieldDb.patientConditions.some(r=>r.id==='cond-malaria'));
  f.change(s=>{s.db.patientConditions.find(r=>r.id==='cond-malaria').key='malaria';s.db.users.find(u=>u.username===cg).permOverrides={grant:['condition.sensitive']};});
  const granted=await f.call('state/collection?name=patientConditions',{token:f.tokens[cg]});assert.ok(granted.body.records.some(r=>r.id==='cond-hiv'));
  assert.ok(!granted.body.records.some(r=>r.id==='cond-homa'||r.id==='cond-otherarea'),'a grant does not widen patient scope');
  f.change(s=>{s.db.users.find(u=>u.username===cg).permOverrides={grant:['condition.sensitive','condition.view'],deny:['condition.view']};});
  const noView=await f.call('state/collection?name=patientConditions',{token:f.tokens[cg]});assert.deepEqual(noView.body.records,[]);
  const noViewWrite=await patch(cg,[{c:'patientConditions',id:'cond-normal-denied',set:{patientId:'long',key:'malaria'}}]);assert.equal(noViewWrite.body.rejected.length,1);
  f.change(s=>{s.db.users.find(u=>u.username===cg).permOverrides={grant:['condition.record'],deny:['condition.record']};});
  const noRecord=await patch(cg,[{c:'patientConditions',id:'cond-normal-denied',set:{patientId:'long',key:'malaria'}}]);assert.equal(noRecord.body.rejected.length,1);
  f.change(s=>{delete s.db.users.find(u=>u.username===cg).permOverrides;s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other'});});
  const ambiguous=await f.call('state/collection?name=patientConditions',{token:f.tokens[cg]});
  assert.ok(!ambiguous.body.records.some(r=>r.patientId==='long'),'ambiguous patient IDs are withheld');
  const ambiguousWrite=await patch(cg,[{c:'patientConditions',id:'cond-ambiguous',set:{patientId:'long',key:'malaria'}}]);assert.equal(ambiguousWrite.body.rejected.length,1);
  f.change(s=>{s.db.patients.pop();s.db.patientConditions={legacy:'SYNTHETIC-MALFORMED-CONDITION'};});
  const malformed=await f.call('state',{token:f.tokens[mcm]});assert.deepEqual(malformed.body.db.patientConditions,[]);
  const blocked=await patch(mcm,[{c:'patientConditions',id:'cond-replacement',set:{patientId:'long',key:'malaria'}}]);assert.equal(blocked.body.rejected.length,1);
  assert.equal(f.state().db.patientConditions.legacy,'SYNTHETIC-MALFORMED-CONDITION');
 }finally{f.change(s=>{if(oldConditions===undefined)delete s.db.patientConditions;else s.db.patientConditions=oldConditions;s.deltas=oldDeltas;
  for(const [username,value] of [[cg,cgOverrides],[mcm,mcmOverrides]]){const u=s.db.users.find(x=>x.username===username);if(value===undefined)delete u.permOverrides;else u.permOverrides=value;}});}
});
await check('surveillance source conditions remain filtered by server-side patient scope',async()=>{
 const original=f.state().db.patientConditions||[];
 f.change(s=>{s.db.patientConditions=[
  {id:'synthetic-source-kisumu',patientId:'long',key:'malaria',status:'suspected'},
  {id:'synthetic-source-homa',patientId:'homa',key:'tb',status:'confirmed'},
  {id:'synthetic-source-other',patientId:'other',key:'diarrhoea',status:'suspected'}];});
 try{
  for(const route of ['state','state/collection?name=patientConditions']){
   for(const [user,expected] of [[mcm,['synthetic-source-kisumu','synthetic-source-homa']],
     ['synthetic-homa-mcm.localtest',['synthetic-source-homa']], ['synthetic-finance.localtest',[]]]){
    const res=await f.call(route,{token:f.tokens[user]});assert.equal(res.status,200);
    const rows=route==='state'?(res.body.db.patientConditions||[]):(res.body.records||[]);
    assert.deepEqual(rows.map(row=>row.id).sort(),expected.slice().sort(),user+' '+route);
   }
  }
 }finally{f.change(s=>{s.db.patientConditions=original;});}
});
await check('net support source records remain filtered by hosted patient scope',async()=>{
 const original=f.state().db.supportIssues||[];
 f.change(s=>{s.db.supportIssues=[
  {id:'synthetic-net-ksm',patientId:'long',item:'Mosquito net'},
  {id:'synthetic-net-homa',patientId:'homa',item:'Mosquito net'},
  {id:'synthetic-net-other',patientId:'other',item:'Mosquito net'}];});
 try{
  for(const route of ['state','state/collection?name=supportIssues']){
   for(const [user,expected] of [[mcm,['synthetic-net-ksm','synthetic-net-homa']],
    ['synthetic-homa-mcm.localtest',['synthetic-net-homa']],['synthetic-finance.localtest',[]]]){
    const res=await f.call(route,{token:f.tokens[user]});assert.equal(res.status,200);
    const rows=route==='state'?(res.body.db.supportIssues||[]):(res.body.records||[]);
    assert.deepEqual(rows.map(row=>row.id).sort(),expected.slice().sort(),user+' '+route);
   }
  }
 }finally{f.change(s=>{s.db.supportIssues=original;});}
});
await check('home visit writes respect trusted patient scope for field staff and lead MCM',async()=>{
 const form=(id,patientId)=>({c:'formRecords',id,set:{id,patientId,kind:'home_visit',status:'draft',data:{conditionToday:'Synthetic visit'}}});
 for(const [user,id,patientId,allowed] of [
  [cg,'synthetic-field-visit','long',true], [cg,'synthetic-field-outside','otherarea',false],
  [mcm,'synthetic-lead-homa','homa',true], [mcm,'synthetic-lead-outside','other',false],
  ['synthetic-homa-mcm.localtest','synthetic-homa-outside','long',false],
  ['synthetic-finance.localtest','synthetic-finance-visit','long',false]]){
  const r=await patch(user,[form(id,patientId)]);
  assert.equal(r.status,200);
  assert.equal(r.body.rejected.length,allowed?0:1,id);
  assert.equal((f.state().db.formRecords||[]).some(row=>row.id===id),allowed,id+' durable result');
 }
});
await check('an explicit account denial blocks new scoped forms at the server, including existing sessions',async()=>{
 const original=f.state().db.users.find(u=>u.username===cg).permOverrides;
 const form=id=>({c:'formRecords',id,set:{id,patientId:'long',kind:'home_visit',status:'draft',data:{conditionToday:'Synthetic private text'}}});
 try{
  const initial=await patch(cg,[form('synthetic-prior-draft'),form('synthetic-prior-returned')]);assert.equal(initial.body.rejected.length,0);
  f.change(s=>{s.db.formRecords.find(row=>row.id==='synthetic-prior-returned').status='returned';});
  const before=JSON.stringify(f.state().db.formRecords.filter(row=>['synthetic-prior-draft','synthetic-prior-returned'].includes(row.id)));
  // The same signed-in session sees an administrator's current restriction.
  f.change(s=>{s.db.users.find(u=>u.username===cg).permOverrides={deny:['form.create'],grant:['form.create']};});
  const refused=await patch(cg,[form('synthetic-explicit-deny'),
   {c:'formRecords',id:'synthetic-prior-draft',set:{status:'submitted',data:{conditionToday:'Synthetic changed private text'}}},
   {c:'formRecords',id:'synthetic-prior-draft',del:true},
   {c:'formRecords',id:'synthetic-prior-returned',set:{status:'submitted'}}]);
  assert.equal(refused.status,200);assert.deepEqual(refused.body.rejected.map(r=>r.reason),['form_create_denied','form_create_denied','clinical_history_retained','form_create_denied']);
  assert.equal((f.state().db.formRecords||[]).some(row=>row.id==='synthetic-explicit-deny'),false);
  assert.equal(JSON.stringify(f.state().db.formRecords.filter(row=>['synthetic-prior-draft','synthetic-prior-returned'].includes(row.id))),before);
  assert.doesNotMatch(JSON.stringify(refused.body),/Synthetic (changed )?private text/);
  // The restriction belongs to this account, not every staff member in scope.
  const other=await patch(mcm,[form('synthetic-other-account')]);assert.equal(other.body.rejected.length,0);
  f.change(s=>{s.db.users.find(u=>u.username===cg).permOverrides={deny:[]};});
  const allowed=await patch(cg,[form('synthetic-after-revocation-removed')]);assert.equal(allowed.body.rejected.length,0);
  assert.ok(f.state().db.formRecords.some(row=>row.id==='synthetic-after-revocation-removed'));
 }finally{f.change(s=>{const u=s.db.users.find(u=>u.username===cg);if(original===undefined)delete u.permOverrides;else u.permOverrides=original;});}
});
/* A malformed permission override must not read as permission. The fixture
   account here holds clinical write scope, so the form.create gate is the only
   thing standing between a restricted account and a new form record. */
await check('a malformed form.create restriction fails closed instead of creating a form',async()=>{
 /* The account under test must actually hold form.create, or the check would
    pass for the wrong reason. countyadmin holds form.verify but not
    form.create - the client never offers it "Enter a form" - so this uses the
    assistant account, which does hold it. */
 const cg='caregiver.nairobird', target='synthetic-assistant.localtest';
 const original=f.state().db.users.find(u=>u.username===target).permOverrides;
 const form=id=>({c:'formRecords',id,set:{status:'draft',patientId:'long'}});
 const created=id=>(f.state().db.formRecords||[]).some(row=>row.id===id);
 try{
  f.change(s=>{s.db.users.find(u=>u.username===target).permOverrides={deny:['form.create']};});
  const wellFormed=await f.call('state',{method:'PUT',token:f.tokens[target],body:{patches:[form('synthetic-malformed-wellformed')]}});
  assert.deepEqual(wellFormed.body.rejected.map(r=>r.reason),['form_create_denied']);
  assert.equal(created('synthetic-malformed-wellformed'),false);
  // deny given as a bare string: previously skipped the denial entirely
  f.change(s=>{s.db.users.find(u=>u.username===target).permOverrides={deny:'form.create'};});
  const stringDeny=await f.call('state',{method:'PUT',token:f.tokens[target],body:{patches:[form('synthetic-malformed-string')]}});
  assert.deepEqual(stringDeny.body.rejected.map(r=>r.reason),['form_create_denied']);
  assert.equal(created('synthetic-malformed-string'),false);
  // the whole override replaced by a non-object
  f.change(s=>{s.db.users.find(u=>u.username===target).permOverrides='form.create';});
  const scalarOverride=await f.call('state',{method:'PUT',token:f.tokens[target],body:{patches:[form('synthetic-malformed-scalar')]}});
  assert.deepEqual(scalarOverride.body.rejected.map(r=>r.reason),['form_create_denied']);
  assert.equal(created('synthetic-malformed-scalar'),false);
  // wildcard denial also covers form creation
  f.change(s=>{s.db.users.find(u=>u.username===target).permOverrides={deny:['*']};});
  const wildcard=await f.call('state',{method:'PUT',token:f.tokens[target],body:{patches:[form('synthetic-malformed-wildcard')]}});
  assert.deepEqual(wildcard.body.rejected.map(r=>r.reason),['form_create_denied']);
  assert.equal(created('synthetic-malformed-wildcard'),false);
  // and a cleared restriction still permits ordinary clinical entry
  f.change(s=>{s.db.users.find(u=>u.username===target).permOverrides={deny:[]};});
  const cleared=await f.call('state',{method:'PUT',token:f.tokens[target],body:{patches:[form('synthetic-malformed-cleared')]}});
  assert.equal(cleared.body.rejected.length,0,JSON.stringify(cleared.body));
  assert.equal(created('synthetic-malformed-cleared'),true);
 }finally{f.change(s=>{const u=s.db.users.find(u=>u.username===target);if(original===undefined)delete u.permOverrides;else u.permOverrides=original;});}
});
await check('direct sync, forged before-state and alternate collections cannot enroll or authorize / transmit',async()=>{
 const cases=[{c:'patients',id:'return',before:{countyId:'kisumu',status:'approved_enrolment'},set:{status:'active',careCycleId:'forged'}},
  {c:'patients',id:'forged-identity',set:{id:'forged-identity',name:'Synthetic forbidden active intake',countyId:'kisumu',areaId:'nairobird',status:'active'}},
  {c:'careCycles',id:'forged-cycle',set:{patientId:'long',status:'active'}},{c:'careReviews',id:'forged-review',set:{patientId:'long',status:'authorized',authorizedBy:'fx-mcm'}},
  {c:'careReviewRevisions',id:'forged-revision',set:{patientId:'long',event:'authorized'}},{c:'programAdmissions',id:'forged-admission',set:{patientId:'long',confirmedBy:'fx-mcm',foundationSupported:true}},
  {c:'intlPdcaDossiers',id:'forged-dossier',set:{patientId:'long',sharedAt:new Date().toISOString()}},{c:'pdcas',id:'legacy-bypass',set:{patientId:'long',kind:'review',status:'closed'}},
  {c:'calendarEvents',id:'unreviewed-schedule',set:{patientId:'long',kind:'pdca_review',careReviewId:'forged-review'}}];
 for(const user of [cg,mcm,'kisumu.admin']){const r=await patch(user,cases);assert.equal(r.status,200);assert.equal(r.body.rejected.length,cases.length,JSON.stringify(r.body));}
 const db=f.state().db;assert.equal(db.patients.find(p=>p.id==='return').status,'discharged');assert.equal(db.careReviews.length,0);assert.equal(db.intlPdcaDossiers.length,0);
});
await check('server checks exact IDs even outside the caller’s visible area, without returning hidden identity details',async()=>{
 const r=await patch(cg,[{c:'patients',id:'fx-new-assessment',set:{name:'Synthetic distinct assessment',nationalId:'SYNTHETIC-ID-otherarea',status:'assessment_initiated',countyId:'kisumu',areaId:'nairobird'}}]);
 assert.equal(r.body.rejected[0].reason,'identity_review_required');assert.equal(JSON.stringify(r.body).includes('Synthetic clinical case otherarea'),false);
 const sameName=await patch(cg,[{c:'patients',id:'fx-distinct-person',set:{name:'Synthetic clinical case long',nationalId:'SYNTHETIC-DISTINCT-ID',status:'assessment_initiated',assessmentKind:'new',discharge:null,countyId:'kisumu',areaId:'nairobird'}}]);
 assert.equal(sameName.body.rejected.length,0,'a name match is not an automatic merge or blanket refusal of a different person');
});
await check('non-MCM office decisions are denied; repeat referral is stored without field enrollment and alerts correct county MCM',async()=>{
 await denied('kisumu.admin','enrol_fresh',{patientId:'fresh',...f.plan},'mcm_office_required');await denied(cg,'enrol_fresh',{patientId:'fresh',...f.plan},'mcm_office_required');
 referral=await good(cg,'assess_return',{patientId:'return',identityConfirmed:true,evaluatedAt:new Date().toISOString(),newComplaints:'Synthetic new complaint for three days',comparison:'Synthetic new vs prior comparison',evidence:[{sourceDate:f.today,facility:'Synthetic medical facility',reference:'SYNTHETIC-NEW-SOURCE'}]});
 assert.equal(referral.status,'pending_mcm');assert.equal(f.state().db.patients.find(p=>p.id==='return').status,'discharged');
 assert.equal(f.state().db.notifications.filter(n=>n.title.startsWith('Repeat assessment')).length,1);
 assert.equal(f.state().db.notifications.find(n=>n.title.startsWith('Repeat assessment')).userId,'fx-mcm');
 await denied(cg,'decide_referral',{patientId:'return',id:referral.id,version:referral.version,decision:'enrol',reason:'Synthetic attempted field decision',evidenceReviewed:true,...f.plan},'mcm_office_required');
});
await check('final MCM office enrollment creates a durable new cycle and preserves prior records under one identity',async()=>{
 const count=f.state().db.patients.length;
 const p=await good(mcm,'decide_referral',{patientId:'return',id:referral.id,version:referral.version,decision:'enrol',reason:'Synthetic approved office review',evidenceReviewed:true,...f.plan});
 assert.equal(p.id,'return');assert.equal(p.status,'active');assert.equal(p.intake,f.today);assert.equal(f.state().db.patients.length,count);
 assert.equal(f.state().db.careCycles.filter(c=>c.patientId==='return').length,2);assert.notEqual(f.state().db.visits[0].cycleId,p.careCycleId);
 assert.equal(f.state().db.careEvidence[0].verifiedBy,'fx-mcm');
 const changed=await patch(cg,[{c:'patients',id:'return',set:{intake:'2000-01-01',discharge:'2001-01-01'}}]);assert.equal(changed.body.rejected.length,1);
 const deletion=await patch(mcm,[{c:'patients',id:'return',del:true}]);assert.equal(deletion.body.rejected[0].reason,'clinical_history_retained');
});
await check('under120 drafts need actual evaluation time, complete fields and MCM review before schedule/archive',async()=>{
 await denied(cg,'create_review',{patientId:'short',evaluatedAt:'2026-01-01',fields:f.fields});
 let r=await good(coord,'create_review',{patientId:'short',dueDay:30,evaluatedAt:new Date().toISOString(),fields:{}});
 assert.equal(r.fields.adherence,'');assert.equal(r.fields.heightCm,'');assert.equal(r.fields.children,'');
 await denied(coord,'submit_review',{id:r.id,version:r.version});
 await denied(coord,'schedule_review',{id:r.id,version:r.version,nextReviewAt:new Date(Date.now()+86400000).toISOString()},'pdca_mcm_review_required');
 await denied(coord,'archive_review',{id:r.id,version:r.version},'pdca_mcm_review_required');
 const normalFields={...f.fields};for(const key of R.EXTENSION_FIELDS)normalFields[key]='';
 r=await good(coord,'save_review',{id:r.id,version:r.version,fields:normalFields});const originalDue=r.dueDate;
 r=await good(coord,'submit_review',{id:r.id,version:r.version});assert.equal(r.fields.clinicalReasons,'');
 r=await good(mcm,'review_report',{id:r.id,version:r.version,comment:'Synthetic county MCM review'});
 r=await good(coord,'schedule_review',{id:r.id,version:r.version,nextReviewAt:new Date(Date.now()+86400000).toISOString()});assert.equal(r.dueDate,originalDue);
 assert.equal(f.state().db.calendarEvents[0].careReviewId,r.id);r=await good(cg,'archive_review',{id:r.id,version:r.version});assert.equal(r.status,'archived');
});
await check('MCM preparation is for120+ supported hospitalizations, not all long-stay cases or forged inpatient checkboxes',async()=>{
 await denied(mcm,'create_review',{patientId:'long',evaluatedAt:new Date().toISOString(),fields:f.fields},'pdca_preparer_required');
 const encounter=await patch(cg,[{c:'encounters',id:'fx-forged-inpatient',set:{patientId:'long',type:'inpatient',foundationSupported:true,programSupported:true}}]);assert.equal(encounter.body.rejected.length,0,'inpatient notes do not grant MCM provenance');
 assert.equal(R.supportedAdmission(f.state().db.patients.find(p=>p.id==='long'),f.state().db),false);
 await good(mcm,'record_admission',{patientId:'long',admittedAt:R.addDays(f.today,-200),dischargedAt:R.addDays(f.today,-195),foundationSupported:true,sourceReviewed:true,supportReference:'SYNTHETIC-SUPPORT-AUTH',evidence:{sourceDate:R.addDays(f.today,-195),facility:'Synthetic facility',reference:'SYNTHETIC-PAST-HOSPITAL-DOC'}});
 await denied(cg,'create_review',{patientId:'long',evaluatedAt:new Date().toISOString(),fields:f.fields},'pdca_preparer_required');
 review=await good(mcm,'create_review',{patientId:'long',dueDay:120,evaluatedAt:new Date().toISOString(),fields:f.fields});assert.equal(review.preparedRole,'mcm');
});
await check('every120+ report enforces the complete multistep chain and rejects stale edits / premature sharing',async()=>{
 await denied(mcm,'share_review',{id:review.id,version:review.version},'pdca_authorization_required');
 const missingExtension={...f.fields};for(const key of R.EXTENSION_FIELDS)missingExtension[key]='';
 review=await good(mcm,'save_review',{id:review.id,version:review.version,fields:missingExtension});
 await denied(mcm,'submit_review',{id:review.id,version:review.version});
 review=await good(mcm,'save_review',{id:review.id,version:review.version,fields:f.fields});
 review=await good(mcm,'submit_review',{id:review.id,version:review.version});
 await denied(mcm,'authorize_review',{id:review.id,version:review.version,comment:'Synthetic early authorization'},'pdca_review_chain_required');
 review=await good(mcm,'review_report',{id:review.id,version:review.version,comment:'Synthetic MCM comments: correct duration',hospitalizationChecked:true});
 await denied(coord,'save_review',{id:review.id,version:review.version,fields:f.fields},'pdca_preparer_required');
 await denied(cg,'resubmit_review',{id:review.id,version:review.version,correctionNote:'Synthetic comment without editing'},'caregiver_corrections_required');
 const stale=review.version;
 review=await good(cg,'save_review',{id:review.id,version:review.version,fields:{...f.fields,nextSteps:'Synthetic corrected action for fourteen days'},correctionNote:'Synthetic duration correction'});
 await denied(cg,'save_review',{id:review.id,version:stale,fields:f.fields},'clinical_version_conflict');
 review=await good(cg,'resubmit_review',{id:review.id,version:review.version});review=await good(mcm,'authorize_review',{id:review.id,version:review.version,comment:'Synthetic explicit international sharing authorization'});
 assert.equal(f.state().db.intlPdcaDossiers.length,0,'authorized is not implicitly transmitted');
});
await check('international full / paged / fast / delta reads see no unshared clinical record, even after authorization',async()=>{
 for(const route of ['state','state?fast=1','state?since=1','state/collection?name=careReviews','state/collection?name=careReviewRevisions','state/collection?name=patients']){
  const r=await f.call(route,{token:f.tokens[intl]});assert.equal(r.status,200);assert.equal(JSON.stringify(r.body).includes('Synthetic clinical case long'),false,route);assert.equal(JSON.stringify(r.body).includes('Synthetic corrected action'),false,route);
 }
});
await check('shared dossier contains only the immutable authorized fields and remains visible across delta and paged transports',async()=>{
 const baseRev=f.state().rev;
 review=await good(cg,'share_review',{id:review.id,version:review.version});
 const db=f.state().db,dossier=db.intlPdcaDossiers[0],version=db.careReviewRevisions.find(v=>v.id===dossier.authorizedRevisionId);
 assert.equal(dossier.sharedBy,'fx-caregiver');
 assert.deepEqual(dossier.fields,version.fields);assert.equal(version.event,'authorized');assert.equal(dossier.fields.nextSteps,'Synthetic corrected action for fourteen days');
 const full=await f.call('state',{token:f.tokens[intl]});assert.equal(full.body.db.intlPdcaDossiers.length,1);assert.equal(full.body.db.patients.length,0);assert.equal(full.body.db.careReviews.length,0);assert.equal(full.body.db.careReviewRevisions.length,0);
 const paged=await f.call('state/collection?name=intlPdcaDossiers',{token:f.tokens[intl]});assert.equal(paged.body.records.length,1);
 const delta=await f.call('state?since='+baseRev,{token:f.tokens[intl]});assert.ok(delta.body.patches.some(p=>p.c==='intlPdcaDossiers'));assert.ok(!delta.body.patches.some(p=>p.c==='careReviews'||p.c==='careReviewRevisions'));
 await denied(mcm,'international_review',{id:dossier.id,version:1,decision:'reviewed_concurred',recommendation:'Attempted'},'international_scope_denied');
 const advisory=await good(intl,'international_review',{id:dossier.id,version:1,decision:'awaiting_intl_review',recommendation:'Synthetic specialist asks for new diagnostic result'});assert.equal(advisory.advisories.length,1);
});
await check('line discussions are revision-anchored, scope-checked, durable and idempotent',async()=>{
 let d=f.state().db.intlPdcaDossiers[0];
 const payload={id:d.id,version:d.version,field:'nextSteps',line:0,kind:'evidence_request',message:'Synthetic please provide dated evidence'};
 await denied(cg,'dossier_comment',payload,'international_scope_denied');
 await denied(intl,'dossier_comment',{...payload,field:'not-a-field'});
 await denied(intl,'dossier_comment',{...payload,line:99});
 await denied('synthetic-finance.localtest','dossier_reply',{id:d.id,version:d.version,commentId:'unknown',message:'Synthetic unauthorized'},'clinical_scope_denied');
 const requestId='synthetic-line-comment-retry';
 const first=await f.command(intl,'dossier_comment',payload,requestId);assert.equal(first.status,200,JSON.stringify(first.body));
 const again=await f.command(intl,'dossier_comment',payload,requestId);assert.equal(again.status,200);assert.equal(again.body.duplicate,true);
 d=f.state().db.intlPdcaDossiers[0];assert.equal(d.comments.length,1);assert.equal(d.comments[0].quote,d.fields.nextSteps);
 assert.equal(d.comments[0].by,'fx-intl');assert.equal(d.comments[0].field,'nextSteps');
 await denied(cg,'dossier_reply',{id:d.id,version:d.version-1,commentId:d.comments[0].id,message:'Synthetic stale reply'},'clinical_version_conflict');
 const replied=await good(cg,'dossier_reply',{id:d.id,version:d.version,commentId:d.comments[0].id,message:'Synthetic caregiver response'});
 assert.equal(replied.comments[0].replies[0].by,'fx-caregiver');
 const international=await f.call('state',{token:f.tokens[intl]});assert.equal(international.body.db.intlPdcaDossiers[0].comments[0].replies[0].message,'Synthetic caregiver response');
 const local=await f.call('state',{token:f.tokens[cg]});assert.equal(local.body.db.intlPdcaDossiers[0].comments[0].message,payload.message);
 assert.ok(f.state().db.audit.some(a=>a.action==='pdca.international_comment_added'));
 assert.ok(!JSON.stringify(f.state().db.audit).includes(payload.message),'audit does not contain clinical comment text');
 const forged=await patch(cg,[{c:'intlPdcaDossiers',id:d.id,set:{comments:[]}}]);assert.equal(forged.body.rejected[0].reason,'clinical_command_required');
});
await check('coordinator clinical reads are area-limited, and neither widen finance nor alter generic patient scope',async()=>{
 const r=await f.call('state',{token:f.tokens[coord]});assert.ok(r.body.db.patients.some(p=>p.id==='long'));assert.ok(!r.body.db.patients.some(p=>p.id==='otherarea'||p.id==='homa'));
 assert.equal(r.body.db.transactions.length,0);assert.equal(r.body.db.hardcopyBatches.length,0);
 const unauthorized=await patch(coord,[{c:'transactions',id:'fx-private-accounting',set:{amount:999}}]);assert.equal(unauthorized.body.rejected.length,1);
 const scopeChange=await patch(mcm,[{c:'patients',id:'long',set:{countyId:'homabay',areaId:'makongeni'}}]);assert.equal(scopeChange.body.rejected.length,1);
});
await check('command request receipts make response-loss retries idempotent; changed payload cannot reuse an identifier',async()=>{
 const payload={patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},requestId='synthetic-idempotency-retry';
 const first=await f.command(cg,'create_review',payload,requestId);assert.equal(first.status,200,JSON.stringify(first.body));const count=f.state().db.careReviews.length,revision=f.state().rev;
 const second=await f.command(cg,'create_review',payload,requestId);assert.equal(second.status,200);assert.equal(second.body.duplicate,true);assert.equal(f.state().rev,revision);assert.equal(f.state().db.careReviews.length,count);
 const conflict=await f.command(cg,'create_review',{...payload,dueDay:60},requestId);assert.equal(conflict.status,409);assert.equal(conflict.body.code,'request_id_conflict');
});
await check('clinical commands preserve full or malformed audit history and still allow exact scoped receipt retries',async()=>{
 const payload={patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},id='synthetic-clinical-audit-retry';
 assert.equal((await f.command(cg,'create_review',payload,id)).status,200);
 const original=f.state();
 try{
  for(const mutate of [
   s=>{s.audit=Array.from({length:5000},(_,i)=>({id:'synthetic-server-audit-'+i}));},
   s=>{s.db.audit=Array.from({length:5000},(_,i)=>({id:'synthetic-db-audit-'+i}));},
   s=>{s.rev=Number.MAX_SAFE_INTEGER;}
  ]){
   f.change(s=>{s.audit=structuredClone(original.audit);s.db.audit=structuredClone(original.db.audit);s.rev=original.rev;mutate(s);});
   const before=f.kv.get('carelink_cloud_v66');
   assert.equal((await f.command(cg,'create_review',payload,id)).body.duplicate,true);
   const blocked=await f.command(cg,'create_review',payload,'synthetic-clinical-audit-new');
   assert.equal(blocked.status,503);assert.equal(blocked.body.code,'clinical_audit_or_revision_unavailable');
   assert.equal(f.kv.get('carelink_cloud_v66'),before,'refusal must not rewrite any retained data');
  }
 }finally{f.change(s=>{s.audit=original.audit;s.db.audit=original.db.audit;s.rev=original.rev;});}
});
await check('malformed or duplicate clinical receipts block both new commands and retry without rewriting storage',async()=>{
 const original=f.state().db.careCommandReceipts;
 try{
  for(const bad of [{broken:true},[null],[{id:'synthetic-invalid-receipt'}],[original[0],structuredClone(original[0])]]){
   f.change(s=>{s.db.careCommandReceipts=bad;});const before=f.kv.get('carelink_cloud_v66');
   const r=await f.command(cg,'create_review',{patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},'synthetic-invalid-receipts');
   assert.equal(r.status,503);assert.equal(r.body.code,'clinical_receipts_invalid');assert.equal(f.kv.get('carelink_cloud_v66'),before);
  }
 }finally{f.change(s=>{s.db.careCommandReceipts=original;});}
});
await check('write failures never acknowledge decisions and CAS conflicts cannot erase another client’s save',async()=>{
 const before=f.kv.get('carelink_cloud_v66');f.setWriteFailure(true);
 let r=await f.command(mcm,'enrol_fresh',{patientId:'fresh',...f.plan});assert.equal(r.status,503);assert.equal(f.kv.get('carelink_cloud_v66'),before);f.setWriteFailure(false);
 f.onCommit(()=>f.change(s=>{s.rev++;s.db.settings.syntheticConcurrentMarker='preserved';}));
 r=await f.command(mcm,'enrol_fresh',{patientId:'fresh',...f.plan});assert.equal(r.status,409);assert.equal(f.state().db.settings.syntheticConcurrentMarker,'preserved');assert.equal(f.state().db.patients.find(p=>p.id==='fresh').status,'approved_enrolment');
});
await check('simultaneous office decisions create only one cycle, and a receipt retry rechecks current patient scope',async()=>{
 const decisions=await Promise.all([f.command(mcm,'enrol_fresh',{patientId:'fresh',...f.plan},'synthetic-race-office-one'),f.command(mcm,'enrol_fresh',{patientId:'fresh',...f.plan},'synthetic-race-office-two')]);
 assert.equal(decisions.filter(r=>r.status===200).length,1,JSON.stringify(decisions));assert.ok(decisions.some(r=>r.status>=400));assert.equal(f.state().db.careCycles.filter(c=>c.patientId==='fresh').length,1);
 const payload={patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},requestId='synthetic-scope-replay';assert.equal((await f.command(cg,'create_review',payload,requestId)).status,200);
 f.change(s=>{s.db.users.find(u=>u.username===cg).areaIds=[];});const retry=await f.command(cg,'create_review',payload,requestId);assert.equal(retry.status,403);assert.equal(retry.body.code,'clinical_scope_denied');
 f.change(s=>{s.db.users.find(u=>u.username===cg).areaIds=['nairobird'];});
});
await check('reference-import alternatives cannot replace clinical history, even in a pre-activation fixture',async()=>{
 const old=f.state();
 f.change(s=>{s.globallyActivated=false;s.db.settings.globallyActivated=false;s.db.settings.awaitingGlobalActivation=true;s.db.meta.globallyActivated=false;s.db.meta.demoDisabled=false;
  s.masterImports=[{id:'synthetic-upload-before-clinical-work',username:'chief.admin',status:'uploading',chunkCount:1,received:{}}];});
 const before=JSON.stringify(f.state().db.careReviews);
 try{
  for(const route of ['master-import/start','master-import/auto-seed','master-import/finalize']){
   const r=await f.call(route,{method:'POST',token:f.tokens.chief,body:{uploadId:'synthetic-upload-before-clinical-work'}});assert.equal(r.status,409,JSON.stringify(r.body));assert.equal(r.body.code,'clinical_history_retained');
  }
  assert.equal(JSON.stringify(f.state().db.careReviews),before);
 }finally{f.change(s=>Object.assign(s,old));}
});
await check('actual reference upload / finalize refuses forged clinical provenance and non-synthetic patient payloads',async()=>{
 const old=f.state();
 try{
  f.change(s=>{s.globallyActivated=false;s.db.settings.globallyActivated=false;s.db.settings.awaitingGlobalActivation=true;s.db.meta.globallyActivated=false;s.db.meta.demoDisabled=false;
   for(const key of W.OWNED)s.db[key]=[];s.db.patients.forEach(p=>p.demo=true);});
  const live=JSON.stringify(f.state().db.patients),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
  const required=['patients','visits','pdcas','patientConditions','support','documents','requests','transactions','employees','inventoryItems','budgets','referralEntities','careBeds','careResidents','stockLots','stockMoves'];
  const cases=[...W.OWNED.map(key=>({key,value:[{id:'synthetic-forged-import-record'}],code:'master_clinical_workflow_forbidden'})),
   {key:'careReviews',value:{status:'authorized'},code:'master_clinical_workflow_forbidden'},
   {key:'patients',value:[{id:'synthetic-unmarked-record'}],code:'master_synthetic_only'}];
  for(const test of cases){
   const db=Object.fromEntries(required.map(key=>[key,[]]));db.patients=[{id:'synthetic-import-patient',demo:true}];db[test.key]=test.value;
   const raw=JSON.stringify({format:'carelink-reference-payload-v1',db}),compressed=zlib.brotliCompressSync(Buffer.from(raw)),encoded=compressed.toString('base64');
   const start=await f.call('master-import/start',{method:'POST',token:f.tokens.chief,body:{format:'carelink-reference-master-v1',encoding:'brotli-base64',digest:sha(raw),compressedDigest:sha(compressed),rawBytes:Buffer.byteLength(raw),compressedBytes:compressed.length,base64Length:encoded.length,chunkSize:encoded.length,chunkCount:1}});
   assert.equal(start.status,200,JSON.stringify(start.body));const uploadId=start.body.uploadId;
   const chunk=await f.call('master-import/chunk',{method:'POST',token:f.tokens.chief,body:{uploadId,index:0,data:encoded}});assert.equal(chunk.status,200,JSON.stringify(chunk.body));
   const done=await f.call('master-import/finalize',{method:'POST',token:f.tokens.chief,body:{uploadId}});assert.equal(done.status,400,JSON.stringify(done.body));assert.equal(done.body.code,test.code,test.key);
   assert.equal(JSON.stringify(f.state().db.patients),live,'refused payload must not replace any live records');
   for(const key of W.OWNED)assert.equal(f.state().db[key].length,0,'no imported clinical decision / provenance may leak through');
  }
 }finally{f.change(s=>Object.assign(s,old));}
});
await check('MCM can explicitly authorize a reviewed under-120 PDCA for assigned-caregiver sharing',async()=>{
 let r=await good(cg,'create_review',{patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields});
 await denied(cg,'share_review',{id:r.id,version:r.version},'pdca_authorization_required');
 r=await good(cg,'submit_review',{id:r.id,version:r.version});
 await denied(mcm,'authorize_review',{id:r.id,version:r.version,comment:'Synthetic premature approval'},'pdca_review_chain_required');
 r=await good(mcm,'review_report',{id:r.id,version:r.version,comment:'Synthetic careful review'});
 r=await good(mcm,'authorize_review',{id:r.id,version:r.version,comment:'Synthetic authorization for expert review'});
 r=await good(cg,'share_review',{id:r.id,version:r.version});assert.equal(r.status,'shared');
 const dossier=f.state().db.intlPdcaDossiers.find(d=>d.reviewId===r.id);assert.ok(dossier);assert.equal(dossier.sharedBy,'fx-caregiver');
 assert.deepEqual(dossier.fields,f.state().db.careReviewRevisions.find(v=>v.id===dossier.authorizedRevisionId).fields);
});
await check('revoked account / unapproved device cannot keep clinical command authority',async()=>{
 const noDevice=await f.call('care/command',{method:'POST',token:f.tokens[cg],deviceJar:{cookie:''},body:{command:'create_review',payload:{patientId:'short'},requestId:'synthetic-no-device'}});assert.equal(noDevice.status,401);
 f.change(s=>{s.creds[cg].active=false;});const revoked=await f.command(cg,'create_review',{patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields});assert.equal(revoked.status,401);
});
await check('inline login snapshots withhold retained legacy audit contents',async()=>{
 const user='synthetic-finance.localtest';
 f.change(s=>{s.db.audit.push({id:'synthetic-login-audit',detail:'SYNTHETIC-LOGIN-AUDIT-SECRET'});
  s.db.backups=[...(s.db.backups||[]),{id:'synthetic-login-backup',payload:'SYNTHETIC-LOGIN-BACKUP-SECRET'}];});
 const out=await f.call('auth/logout',{method:'POST',token:f.tokens[user]});assert.equal(out.status,200);
 const login=await f.call('auth/login',{method:'POST',body:{username:user,password:f.passwords[user]}});assert.equal(login.status,200,JSON.stringify(login.body));
 assert.ok(login.body.inlineState,'synthetic login must exercise the inline state path');
 assert.deepEqual(login.body.inlineState.db.audit,[]);assert.deepEqual(login.body.inlineState.db.backups,[]);
 assert.equal(login.body.inlineState.db.meta.auditHistoryUnavailable,true);assert.equal(login.body.inlineState.db.meta.backupHistoryUnavailable,true);
 assert.doesNotMatch(JSON.stringify(login.body),/SYNTHETIC-LOGIN-(AUDIT|BACKUP)-SECRET/);
 assert.ok(f.state().db.audit.some(r=>r.id==='synthetic-login-audit'),'stored history remains intact');
 assert.ok(f.state().db.backups.some(r=>r.id==='synthetic-login-backup'),'stored backup remains intact');
});
await check('a window that signs itself out is not told its account was taken over',async()=>{
 /* A retired window asks why it is signed out. "Somebody signed this account in
    on another browser" is the right answer for a takeover and the wrong answer
    for a person who simply logged out, and it used to be given for both.
    This check signs in on a clean installation of its own, because any token the
    shared fixture already issued may have been retired by an earlier group -
    and a revocation observed there would be that group's, not this one's. */
 const solo=await clinicalFixture({referralDesk:false});
 try{
  const user='caregiver.nairobird';
  const token=solo.tokens[user];
  assert.equal((await solo.call('session/whoami',{method:'GET',token})).status,200,'the session is live before sign-out');
  assert.equal((await solo.call('auth/logout',{method:'POST',token})).status,200);
  const after=await solo.call('session/whoami',{method:'GET',token});
  assert.equal(after.status,401,'a signed-out token cannot read a session');
  assert.equal(after.body.code,'session_signed_out','a deliberate sign-out is reported as one');
  assert.match(String(after.body.error||''),/signed out/i);
  assert.doesNotMatch(String(after.body.error||''),/another browser/i,
    'a person who logged out is not told their account was taken over');
  assert.ok(Object.values(solo.state().selfSignedOutSessions||{}).length>0,
    'the sign-out reason is recorded server-side rather than inferred');
 }finally{ /* isolated installation; nothing to undo */ }
});
console.log(`Clinical API: ${checks} policy groups passed`);
