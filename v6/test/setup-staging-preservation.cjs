/* Synthetic commissioning tests: staged requests never replace retained
   device data, including during delayed responses or session changes. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const opts="{seedMode:'empty',chiefUsername:'chief.admin',chiefPassword:'Synthetic#Setup2027'}";
function fixture({hosted=true}={}){
 const c=makeCtx({location:{protocol:'https:',origin:'https://synthetic.test',host:'synthetic.test',hash:''},
  setTimeout:fn=>{if(fn)fn();return 1;},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}}});
 c.run(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-before'}];
  localStorage.setItem(DB.KEY,JSON.stringify({retained:'SYNTHETIC_STORAGE'}));
  AUTH.user=null;AUTH.session=null;AUTH.online=false;AUTH.mustChange=false;APPX.dirty=false;
  SYNC.sessionToken=null;SYNC.available=()=>${hosted};SYNC.queue=()=>{};
  globalThis.__sent=0;SYNC._json=(url,options)=>{__sent++;globalThis.__request=options;return new Promise((resolve,reject)=>{globalThis.__resolve=resolve;globalThis.__reject=reject;});};`);
 return c;
}
(async()=>{
 {
  const c=fixture({hosted:false}),before=c.run('JSON.stringify(DB.db)'),raw=c.run('localStorage.getItem(DB.KEY)');
  await assert.rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/device-only setup is paused/i);
  assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);assert.equal(c.run('__sent'),0);
 }
 {
  const c=fixture();c.run('APPX.dirty=true');const before=c.run('JSON.stringify(DB.db)');
  await assert.rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/pending work/i);
  assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('__sent'),0);
 }
 {
  const c=fixture(),before=c.run('JSON.stringify(DB.db)'),raw=c.run('localStorage.getItem(DB.KEY)');
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  assert.equal(c.run('__sent'),1);assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);
  const body=JSON.parse(c.run('__request.body'));
  assert.deepEqual(body.db.patients,[]);assert.ok(body.db.users.length>0);
  assert.ok(body.db.users.every(u=>!Object.hasOwn(u,'hash')&&!Object.hasOwn(u,'salt')));
  await assert.rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/already pending/i);
  c.run(`DB.db.patients.push({id:'synthetic-during'});APPX.dirty=true;localStorage.setItem(DB.KEY,JSON.stringify({retained:'SYNTHETIC_OTHER_TAB'}));__reject(new Error('synthetic lost response'));`);
  await assert.rejects(pending,/outcome is unconfirmed/i);
  assert.deepEqual(JSON.parse(c.run('JSON.stringify(DB.db.patients.map(p=>p.id))')),['synthetic-before','synthetic-during']);
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),JSON.stringify({retained:'SYNTHETIC_OTHER_TAB'}));assert.equal(c.run('APPX.dirty'),true);
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
  await assert.rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/unconfirmed/i);
  assert.match(c.run('renderOnboarding6()'),/Setup outcome unconfirmed/);
 }
 {
  const c=fixture(),raw=c.run('localStorage.getItem(DB.KEY)');
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  c.run(`AUTH.user={id:'synthetic-new-session'};AUTH.session={token:'synthetic'};AUTH.online=true;SYNC.sessionToken='synthetic-new-token';DB.db.patients.push({id:'synthetic-edit'});APPX.dirty=true;__resolve({ok:true,body:{ok:true,rev:7}});`);
  await assert.rejects(pending,/workspace changed/i);
  assert.equal(c.run('AUTH.user.id'),'synthetic-new-session');assert.equal(c.run('SYNC.sessionToken'),'synthetic-new-token');
  assert.equal(c.run('DB.db.patients[1].id'),'synthetic-edit');assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
 }
 {
  const c=fixture(),before=c.run('JSON.stringify(DB.db)'),raw=c.run('localStorage.getItem(DB.KEY)');
  c.run(`hostProbe=async()=>({setup:true,globallyActivated:false,rev:9});`);
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);c.run(`__resolve({ok:true,body:{ok:true,rev:7}})`);
  const result=await pending;assert.equal(result.cloudVerified,true);assert.equal(result.rev,9);
  assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);
  assert.equal(c.run('AUTH.user'),null);assert.equal(c.run('APPX.dirty'),false);
 }
 {
  const c=fixture(),before=c.run('JSON.stringify(DB.db)'),raw=c.run('localStorage.getItem(DB.KEY)');
  c.run(`hostProbe=async()=>null;`);
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);c.run(`__resolve({ok:true,body:{ok:true,rev:7}})`);
  await assert.rejects(pending,/fresh health read/i);assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
  assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);
  assert.match(c.run('renderOnboarding6()'),/Setup outcome unconfirmed/);
 }
 {
  const c=fixture();await assert.rejects(c.run("PROD_SETUP.completeFourStepHostSetup({seedMode:'empty'})"),/explicit Chief password/i);
  assert.equal(c.run('__sent'),0);
 }
 console.log('Setup staging: retained documents, concurrent edits, sessions and storage survive delayed responses; duplicate/unknown outcomes and device-only setup fail closed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
