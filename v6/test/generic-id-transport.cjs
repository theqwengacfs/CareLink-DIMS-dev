/* Synthetic browser transport checks for random operation identifiers. */
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const {makeCtx}=require('./dom');
async function request(crypto){
 const c=makeCtx(crypto?{crypto}:{});
 c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic',roleId:'chief'};
 SYNC.sessionToken='synthetic-token'; SYNC.rev=4; SYNC.rebase();
 DB.db.calendarEvents.push({id:'synthetic-event',title:'SYNTHETIC_PRIVATE'});
 globalThis.__writes=[]; SYNC._json=async (url,opts)=>{
  __writes.push(JSON.parse(opts.body)); return {ok:true,status:200,body:{rev:5,merged:0,rejected:[]}};
 };`);
 await c.run('SYNC.push()');assert.equal(c.run('__writes.length'),1);
 return JSON.parse(c.run('JSON.stringify(__writes[0])'));
}
(async()=>{
 const first=await request(webcrypto),second=await request(webcrypto),noCrypto=await request(null);
 assert.match(first.opId,/^op-[a-f0-9]{32}$/);assert.notEqual(first.opId,second.opId);
 assert.ok(!first.opId.includes('SYNTHETIC'));assert.ok(!Object.hasOwn(noCrypto,'opId'));
 assert.equal(noCrypto.patches.length,1);
 console.log('Generic browser transport: fresh random content-free IDs and no invalid empty ID without secure randomness.');
})().catch(e=>{console.error(e);process.exitCode=1});
