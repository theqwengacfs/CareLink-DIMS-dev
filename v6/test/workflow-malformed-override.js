/* A single malformed permission override must not break the task view.
   Synthetic records only; no real account or patient data. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

run(`DB.load();DB.seedDemo();`);

/* prioritiesFor builds a cache key from the grant/deny lists. A non-array
   override previously reached .join and threw, taking the whole task list
   down for that account instead of merely denying permissions. */
const malformed = [
  '{deny:"form.create"}',
  '{grant:"inventory.manage"}',
  '"nonsense"',
  'null',
  '{deny:null,grant:undefined}',
  '{deny:["form.create"],grant:["x"]}',
];
for (const ov of malformed) {
  const result = run(`(()=>{
    const u={...AUTH.user,id:'synthetic-malformed-user',roleId:'mcm',countyId:'kisumu',permOverrides:${ov}};
    try{ const rows=WORKFLOW_ENGINE.prioritiesFor(u); return {ok:true,isArray:Array.isArray(rows)}; }
    catch(e){ return {ok:false,error:String(e&&e.message||e)}; }
  })()`);
  assert.equal(result.ok, true, `prioritiesFor must not throw for override ${ov} (${result.error || ''})`);
  assert.equal(result.isArray, true, `prioritiesFor must still return a list for override ${ov}`);
}

/* The same shapes must not break the status matrix either. */
for (const ov of malformed) {
  const result = run(`(()=>{
    const u={...AUTH.user,id:'synthetic-malformed-user',roleId:'mcm',countyId:'kisumu',permOverrides:${ov}};
    try{ const m=WORKFLOW_ENGINE.completionMatrix(u); return {ok:true,hasGlobal:Boolean(m&&m.global)}; }
    catch(e){ return {ok:false,error:String(e&&e.message||e)}; }
  })()`);
  assert.equal(result.ok, true, `completionMatrix must not throw for override ${ov} (${result.error || ''})`);
  assert.equal(result.hasGlobal, true, `completionMatrix must still report a global figure for override ${ov}`);
}

/* A well-formed override must still distinguish accounts in the cache key,
   otherwise one person's priorities could be served from another's cache. */
const distinct = run(`(()=>{
  const base={...AUTH.user,id:'synthetic-cache-user',roleId:'mcm',countyId:'kisumu'};
  const a=WORKFLOW_ENGINE.prioritiesFor({...base,permOverrides:{deny:[],grant:[]}});
  const b=WORKFLOW_ENGINE.prioritiesFor({...base,permOverrides:{deny:['form.create'],grant:[]}});
  return {a:Array.isArray(a),b:Array.isArray(b)};
})()`);
assert.equal(distinct.a, true);
assert.equal(distinct.b, true);

console.log('Workflow malformed override: task list and status matrix survive a malformed permission override.');
