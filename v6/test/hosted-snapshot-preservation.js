/* Synthetic legacy snapshot preservation when a large hosted view is saved. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx({location:{protocol:'https:',hostname:'carelink.test',hash:''}});
run(`DB.db=DB.blank();SYNC.sessionToken='synthetic-session';
 DB.db.patients=Array.from({length:501},(_,i)=>({id:'synthetic-'+i}));
 localStorage.setItem(DB.KEY,'SYNTHETIC_LEGACY_HELD_CONTENT');`);
run('DB.persistState()');
assert.equal(run('localStorage.getItem(DB.KEY)'),'SYNTHETIC_LEGACY_HELD_CONTENT',
 'large hosted saves must neither delete nor overwrite retained legacy data');
run('DB.db.patients.push({id:"synthetic-new"});DB.persistState()');
assert.equal(run('localStorage.getItem(DB.KEY)'),'SYNTHETIC_LEGACY_HELD_CONTENT');
run('localStorage.removeItem(DB.KEY);DB.persistState()');
assert.equal(run('localStorage.getItem(DB.KEY)'),null,'a large hosted view must not be serialized');
// Preserve existing behavior of ordinary small/standalone saves. This does not
// establish confidentiality, safe ownership or durability of those snapshots.
run('DB.db.patients=[];DB.db.meta.syntheticValue="SYNTHETIC_LOCAL_SAVE";DB.persistState()');
assert.match(run('localStorage.getItem(DB.KEY)'),/SYNTHETIC_LOCAL_SAVE/);
console.log('Large hosted snapshot persistence: existing legacy storage is retained and large views are not serialized.');
