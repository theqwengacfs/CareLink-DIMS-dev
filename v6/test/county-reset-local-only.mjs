/* County recovery must fail closed in hosted, disconnected and device-only
   contexts. Browser ceremony data may never replace a credential locally. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {makeCtx}=require('./dom');
let passed=0;
function ok(name,condition,detail){assert.ok(condition,name+(detail===undefined?'':` — ${detail}`));passed++;console.log(`  ok  ${name}`);}

function ready(run){
  run(`
    DB.load(); DB.seedDemo();
    AUTH.logout(); AUTH.login('director','LOMAMO2026');
    const __c=GOV6.openCeremony(AUTH.user,'caregiver.nyalenda','Synthetic recovery review').ceremony;
    GOV6.castVote(AUTH.user,__c.id);
    AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026'); GOV6.castVote(AUTH.user,__c.id);
    AUTH.logout(); AUTH.login('program.admin','LOMAMO2026'); GOV6.castVote(AUTH.user,__c.id);
    AUTH.logout(); AUTH.login('program.assistant','LOMAMO2026'); GOV6.castVote(AUTH.user,__c.id);
    AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');
    const __ow=GOV6.adminOverwrite(AUTH.user,__c.id);
    AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');
    globalThis.__cid=__c.id; globalThis.__ow=__ow;
  `);
  return {id:run('globalThis.__cid'),overwrite:run('globalThis.__ow')};
}
const TYPED='TypedOnThisDevice1';

for(const available of [true,false]){
  const {run}=makeCtx();
  const {id,overwrite}=ready(run);
  ok('the local ceremony step is only review metadata',overwrite.ok===true);
  const before=run(`JSON.stringify({user:DB.db.users.find(u=>u.username==='caregiver.nyalenda'),ceremony:DB.db.passwordCeremonies.find(c=>c.id==='${id}')})`);
  run(`SYNC.sessionToken='synthetic-token';SYNC.available=()=>${available};globalThis.__called=false;SYNC._json=async()=>{globalThis.__called=true;throw Error('synthetic unavailable')};`);
  const result=await run(`GOV6.countySetPassword(AUTH.user,'${id}','${TYPED}')`);
  ok('hosted or disconnected browser-local reset is refused',result.ok===false && /browser-local review note has no reset authority/i.test(result.error),result.error);
  ok('the local password, user and ceremony are unchanged',run(`JSON.stringify({user:DB.db.users.find(u=>u.username==='caregiver.nyalenda'),ceremony:DB.db.passwordCeremonies.find(c=>c.id==='${id}')})`)===before);
  ok('no temporary password or code is returned',result.issuedPassword===undefined && result.code===undefined);
  ok('a local review note never calls the server issuance route',run('globalThis.__called')===false);
}

/* A sessionless local browser is not an alternate credential authority. */
{
  const {run}=makeCtx(); const {id}=ready(run);
  run("SYNC.sessionToken='';SYNC.available=()=>false;globalThis.__called=false");
  const before=run("JSON.stringify(DB.db.users.find(u=>u.username==='caregiver.nyalenda'))");
  const result=await run(`GOV6.countySetPassword(AUTH.user,'${id}','${TYPED}')`);
  ok('device-only browser-local recovery note has no reset authority',result.ok===false && /browser-local review note has no reset authority/i.test(result.error),result.error);
  ok('device-only refusal preserves the local credential',run("JSON.stringify(DB.db.users.find(u=>u.username==='caregiver.nyalenda'))")===before);
  ok('device-only recovery makes no network request',run('globalThis.__called')===false);
}

/* A valid governance vote does not authorize a local password overwrite. */
{
  const {run}=makeCtx(); const {id}=ready(run);
  const before=run("JSON.stringify(DB.db.users.find(u=>u.username==='caregiver.nyalenda'))");
  const result=await run(`GOV6.countySetPassword((DB.db.users||[]).find(u=>u.roleId==='caregiver'),'${id}','${TYPED}')`);
  ok('no account role can turn a browser-local note into reset authority',result.ok===false && /browser-local review note has no reset authority/i.test(result.error),result.error);
  ok('unauthorised attempts do not mutate credentials',run("JSON.stringify(DB.db.users.find(u=>u.username==='caregiver.nyalenda'))")===before);
}

console.log(`\n${passed} county-reset fail-closed checks passed\n`);
