/* Synthetic in-page tests for the isolated development workspace only. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function fixture(){
 const c=makeCtx();let next=0;c.ctx.window.crypto={randomUUID:()=>`synthetic-save-request-${++next}`};
 c.run(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-1',name:'Synthetic first'}];DEV_WORKSPACE.baseJson=JSON.stringify(DB.db);DEV_WORKSPACE.revision=5;DEV_WORKSPACE.generation=1;DEV_WORKSPACE.acknowledged=0;DEV_WORKSPACE.queue=()=>{};`);
 c.requests=[];return c;
}
(async()=>{
 {
  const c=fixture(),lost=deferred();c.ctx.fetch=(url,opts)=>{c.requests.push({url,opts});return lost.promise;};
  const first=c.run('DEV_WORKSPACE.flush()');assert.equal(c.requests.length,1);
  c.run(`DB.db.patients[0].name='Synthetic later edit';DEV_WORKSPACE.generation++;`);
  lost.reject(Error('synthetic response lost after save'));await first;
  assert.match(c.run('DEV_WORKSPACE.status'),/unconfirmed/);assert.equal(c.run('DEV_WORKSPACE.pending.generation'),1);
  c.ctx.fetch=async(url,opts)=>{c.requests.push({url,opts});const sent=JSON.parse(opts.body);return {ok:true,status:200,json:async()=>({revision:6,requestId:sent.requestId,duplicate:true})};};
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.requests[0].opts.body,c.requests[1].opts.body,'retry must resend the exact original request');
  assert.equal(c.run('DEV_WORKSPACE.acknowledged'),1);assert.equal(c.run('DEV_WORKSPACE.generation'),2);assert.equal(c.run('DB.db.patients[0].name'),'Synthetic later edit');
  c.ctx.fetch=async(url,opts)=>{c.requests.push({url,opts});const sent=JSON.parse(opts.body);return {ok:true,status:200,json:async()=>({revision:7,requestId:sent.requestId,duplicate:false})};};
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.run('DEV_WORKSPACE.acknowledged'),2);assert.equal(c.run('DEV_WORKSPACE.revision'),7);
  const next=JSON.parse(c.requests[2].opts.body);assert.equal(next.db.patients[0].name,'Synthetic later edit');assert.notEqual(next.requestId,JSON.parse(c.requests[0].opts.body).requestId);
 }
 {
  const c=fixture();let tries=0;c.ctx.fetch=async(url,opts)=>{c.requests.push({url,opts});if(++tries===1)return {ok:true,status:200,json:async()=>({revision:6})};
   const sent=JSON.parse(opts.body);return {ok:true,status:200,json:async()=>({revision:6,requestId:sent.requestId,duplicate:true})};};
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.run('DEV_WORKSPACE.acknowledged'),0);assert.equal(c.run('DEV_WORKSPACE.revision'),5);assert.ok(c.run('DEV_WORKSPACE.pending'));
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.requests[0].opts.body,c.requests[1].opts.body);assert.equal(c.run('DEV_WORKSPACE.acknowledged'),1);
 }
 {
  const c=fixture();c.ctx.fetch=async(url,opts)=>{c.requests.push({url,opts});return {ok:false,status:409,json:async()=>({code:'revision_conflict'})};};
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.run('DEV_WORKSPACE.conflict'),true);assert.ok(c.run('DEV_WORKSPACE.pending'));assert.match(c.run('DEV_WORKSPACE.status'),/do not refresh/);
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.requests.length,1);
 }
 {
  const c=fixture();delete c.ctx.window.crypto;c.ctx.fetch=()=>{throw Error('must not send');};
  await c.run('DEV_WORKSPACE.flush()');assert.equal(c.run('DEV_WORKSPACE.acknowledged'),0);assert.equal(c.run('DEV_WORKSPACE.pending'),null);assert.match(c.run('DEV_WORKSPACE.status'),/unconfirmed/);
 }
 {
  const c=fixture();
  c.run(`globalThis.base={patients:[{id:'a',value:1},{id:'b',value:2}],settings:{one:true}};
   globalThis.local={patients:[{id:'a',value:3},{id:'b',value:2},{id:'local',value:4}],settings:{one:true}};
   globalThis.remote={patients:[{id:'a',value:1},{id:'b',value:5},{id:'remote',value:6}],settings:{one:true}};`);
  const merged=JSON.parse(c.run('JSON.stringify(DEV_MERGE.merge(base,local,remote))'));assert.equal(merged.ok,true);
  assert.deepEqual(merged.db.patients,[{id:'a',value:3},{id:'b',value:5},{id:'remote',value:6},{id:'local',value:4}]);
  c.run(`remote.patients[0].value=7`);assert.equal(c.run('DEV_MERGE.merge(base,local,remote).ok'),false,'same-record edits require review');
  c.run(`remote.patients[0].value=1;remote.patients.reverse()`);assert.equal(c.run('DEV_MERGE.merge(base,local,remote).ok'),false,'reordering is not silently merged');
  c.run(`globalThis.badbase={v:[{name:'a'}]},badlocal={v:[{name:'b'}]},badremote={v:[{name:'c'}]}`);
  assert.equal(c.run('DEV_MERGE.merge(badbase,badlocal,badremote).ok'),false,'unkeyed concurrent arrays require review');
  c.run(`globalThis.dupbase={v:[]},duplocal={v:[{id:'x'},{id:'x'}]},dupremote={v:[{id:'y'}]}`);
  assert.equal(c.run('DEV_MERGE.merge(dupbase,duplocal,dupremote).ok'),false,'duplicate IDs cannot be merged');
 }
 {
  const c=fixture();c.run(`DB.db.patients.push({id:'synthetic-local',name:'Local'});DEV_WORKSPACE.pending={revision:5,payload:'synthetic-held'};DEV_WORKSPACE.conflict=true;DEV_WORKSPACE.conflictCode='revision_conflict';DEV_WORKSPACE.editing=()=>false;globalThis.__queued=0;DEV_WORKSPACE.queue=()=>__queued++;render=()=>{};`);
  const latest=JSON.parse(c.run('DEV_WORKSPACE.baseJson'));latest.patients.push({id:'synthetic-remote',name:'Remote'});
  c.ctx.fetch=async()=>({ok:true,json:async()=>({revision:6,db:latest})});await c.run('DEV_WORKSPACE.reconcile()');
  assert.equal(c.run('DEV_WORKSPACE.conflict'),false);assert.equal(c.run('DEV_WORKSPACE.revision'),6);assert.equal(c.run('DEV_WORKSPACE.pending'),null);
  assert.equal(c.run(`DB.db.patients.some(p=>p.id==='synthetic-local')`),true);assert.equal(c.run(`DB.db.patients.some(p=>p.id==='synthetic-remote')`),true);assert.equal(c.run('__queued'),1);
 }
 {
  const c=fixture();c.run(`DB.db.patients[0].name='Local';DEV_WORKSPACE.pending={revision:5,payload:'synthetic-held'};DEV_WORKSPACE.conflict=true;DEV_WORKSPACE.conflictCode='revision_conflict';DEV_WORKSPACE.editing=()=>false;`);
  const latest=JSON.parse(c.run('DEV_WORKSPACE.baseJson'));latest.patients[0].name='Remote';
  c.ctx.fetch=async()=>({ok:true,json:async()=>({revision:6,db:latest})});await c.run('DEV_WORKSPACE.reconcile()');
  assert.equal(c.run('DEV_WORKSPACE.conflict'),true);assert.equal(c.run('DEV_WORKSPACE.revision'),5);assert.equal(c.run('DB.db.patients[0].name'),'Local');assert.ok(c.run('DEV_WORKSPACE.pending'));
 }
 console.log('Development save retry: lost response, concurrent edits, malformed acknowledgements, conservative three-way reconciliation and ID generation passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
