/* Recovery tokens are server-owned. This suite reproduces the former county
   admin code-forgery path and checks one-time onboarding, privacy projections,
   legacy-code invalidation and rejection of unverified shared EMG issuance. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const fx=await clinicalFixture();
const token=fx.tokens['kisumu.admin'];
const hash=value=>crypto.createHash('sha256').update(String(value).trim().toUpperCase()).digest('hex');

const request=await fx.call('public/account-request',{method:'POST',body:{
  name:'Synthetic Recovery Applicant',jobTitle:'Supporting Caregiver',departmentId:'ministry',countyId:'kisumu',phone:'0700100000',
}});
assert.equal(request.status,200,JSON.stringify(request.body));
const issue=await fx.call('credentials/activation',{method:'POST',token,body:{
  requestId:request.body.ref,username:'synthetic.activation',roleId:'caregiver',
}});
assert.equal(issue.status,200,JSON.stringify(issue.body));
assert.match(issue.body.code,/^ACT-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
assert.equal(issue.body.username,'synthetic.activation');
assert.ok(Date.parse(issue.body.expiresAt)>Date.now());

let stored=fx.state();
assert.equal(stored.db.users.find(u=>u.username==='synthetic.activation').status,'pending_activation');
assert.equal(stored.db.users.find(u=>u.username==='synthetic.activation').active,false);
assert.equal(stored.db.accountRequests.find(r=>r.id===request.body.ref).status,'approved');
assert.equal(stored.db.accountRequests.find(r=>r.id===request.body.ref).activationCode,undefined);
assert.equal(stored.db.accountRequests.find(r=>r.id===request.body.ref).code,undefined);
assert.equal(stored.activations.length,1);
assert.equal(stored.activations[0].code,undefined,'the server does not persist a redeemable plaintext code');
assert.equal(stored.activations[0].codeDigest,hash(issue.body.code));
assert.equal(JSON.stringify(stored).includes(issue.body.code),false,'the one-time code is absent from stored KV state');

for(const collection of ['pendingActivations','emergencyCodes']){
  const forged='EMG-FORGED-ADMIN-SECRET';
  const patch=await fx.call('state',{method:'PUT',token,body:{patches:[{c:collection,id:'forged-'+collection,set:{
    id:'forged-'+collection,username:'caregiver.nairobird',code:forged,expiresAt:'2099-01-01T00:00:00.000Z',used:false,
  }}]}});
  assert.equal(patch.status,200,JSON.stringify(patch.body));
  assert.equal(patch.body.rejected[0].reason,'server_state_not_client_owned');
  assert.equal((fx.state().db[collection]||[]).some(row=>row?.id==='forged-'+collection),false);
}

for(const who of ['chief','kisumu.admin','caregiver.nairobird']){
  const snap=await fx.call('state',{token:fx.tokens[who]});
  assert.equal(Object.hasOwn(snap.body.db||{},'pendingActivations'),false,who+' cannot read the legacy activation list');
  assert.equal(Object.hasOwn(snap.body.db||{},'emergencyCodes'),false,who+' cannot read the legacy emergency list');
  assert.equal(JSON.stringify(snap.body).includes(issue.body.code),false,who+' does not receive the one-time code on later reads');
  assert.equal((await fx.call('state/collection?name=pendingActivations',{token:fx.tokens[who]})).status,404);
  assert.equal((await fx.call('state/collection?name=emergencyCodes',{token:fx.tokens[who]})).status,404);
}

/* Even stale snapshots and deltas from the old browser issuer cannot reveal a
   code to the account reviewers. Queue metadata is retained, secrets are not. */
const baseRev=Number(fx.state().rev)||0;
fx.change(s=>{
  s.db.pendingActivations=[{id:'legacy-act',username:'synthetic.activation',code:'ACT-LEGACY-PLAINTEXT'}];
  s.db.emergencyCodes=[{id:'legacy-emg',username:'caregiver.nairobird',code:'EMG-LEGACY-PLAINTEXT'}];
  s.db.accountRequests=[...(s.db.accountRequests||[]),{id:'legacy-queue',username:'synthetic.activation',status:'open',activationCode:'ACT-QUEUE-SECRET'}];
  s.db.recoveryRequests=[
    {id:'own-recovery-queue',username:'caregiver.nairobird',countyId:'kisumu',status:'open',code:'OWN-RECOVERY-SECRET'},
    {id:'foreign-recovery-queue',username:'synthetic.activation',countyId:'kisumu',status:'open',code:'FOREIGN-RECOVERY-SECRET'},
  ];
  s.rev=baseRev+1;
  s.deltas=[{rev:s.rev,patches:[
    {c:'pendingActivations',id:'legacy-act',set:{code:'ACT-DELTA-SECRET'}},
    {c:'emergencyCodes',id:'legacy-emg',set:{code:'EMG-DELTA-SECRET'}},
    {c:'accountRequests',id:'legacy-queue',set:{activationCode:'ACT-QUEUE-DELTA-SECRET',code:'EMG-QUEUE-DELTA-SECRET'}},
    {c:'recoveryRequests',id:'own-recovery-queue',set:{id:'own-recovery-queue',username:'caregiver.nairobird',code:'OWN-RECOVERY-DELTA-SECRET',password:'OWN-RECOVERY-PASSWORD'}},
    {c:'recoveryRequests',id:'foreign-recovery-queue',set:{id:'foreign-recovery-queue',username:'synthetic.activation',code:'FOREIGN-RECOVERY-DELTA-SECRET'}},
  ]}];
});
const legacyRead=await fx.call(`state?since=${baseRev}`,{token});
const legacyText=JSON.stringify(legacyRead.body);
for(const secret of ['ACT-LEGACY-PLAINTEXT','EMG-LEGACY-PLAINTEXT','ACT-QUEUE-SECRET','ACT-DELTA-SECRET','EMG-DELTA-SECRET','ACT-QUEUE-DELTA-SECRET','EMG-QUEUE-DELTA-SECRET','OWN-RECOVERY-SECRET','FOREIGN-RECOVERY-SECRET','OWN-RECOVERY-DELTA-SECRET','FOREIGN-RECOVERY-DELTA-SECRET','OWN-RECOVERY-PASSWORD'])
  assert.equal(legacyText.includes(secret),false,'legacy recovery secret must be withheld: '+secret);
assert.equal((legacyRead.body.db?.accountRequests||[]).some(row=>row.id==='legacy-queue'&&row.activationCode),false);
const caregiverDelta=await fx.call(`state?since=${baseRev}`,{token:fx.tokens['caregiver.nairobird']});
const caregiverPatches=caregiverDelta.body.patches||[];
assert.ok(caregiverPatches.some(p=>p.c==='recoveryRequests'&&p.id==='own-recovery-queue'),'a user may receive their own recovery-request status');
assert.equal(caregiverPatches.some(p=>p.c==='recoveryRequests'&&p.id==='foreign-recovery-queue'),false,'a user must not receive another account\'s recovery request');
assert.equal(JSON.stringify(caregiverDelta.body).includes('OWN-RECOVERY-DELTA-SECRET'),false,'own recovery deltas are redacted too');
assert.equal(JSON.stringify(caregiverDelta.body).includes('FOREIGN-RECOVERY-DELTA-SECRET'),false,'foreign recovery secrets are not revealed');

/* A forged legacy plaintext row is not accepted. The real token is single use,
   binds to one server directory identity, and does not change another account. */
const forgedActivation=await fx.call('public/activate',{method:'POST',body:{
  username:'synthetic.activation',code:'ACT-LEGACY-PLAINTEXT',password:'Applicant#Private2036!Safe',
}});
assert.equal(forgedActivation.status,400);
const privatePassword='Applicant#Private2036!Safe';
const activated=await fx.call('public/activate',{method:'POST',body:{username:issue.body.username,code:issue.body.code,password:privatePassword}});
assert.equal(activated.status,200,JSON.stringify(activated.body));
stored=fx.state();
assert.equal(stored.creds['synthetic.activation'].privateSetAt!=null,true);
assert.equal(stored.creds['synthetic.activation'].roleId,'caregiver');
assert.equal(stored.db.users.find(u=>u.username==='synthetic.activation').status,'active');
assert.ok(stored.activations.find(a=>a.username==='synthetic.activation').usedAt);
const activatedCredential=JSON.stringify(stored.creds['synthetic.activation']);
const replay=await fx.call('public/activate',{method:'POST',body:{username:issue.body.username,code:issue.body.code,password:'Another#Private2037!Safe'}});
assert.equal(replay.status,400,'a code cannot be redeemed a second time');
assert.equal(JSON.stringify(fx.state().creds['synthetic.activation']),activatedCredential,'replay cannot replace the newly chosen password');

/* Existing credentials change only through the server-owned approval flow.
   A caller without an approved request cannot obtain a code, and a forged code
   cannot replace a private credential. */
const beforeEmergency=JSON.stringify(fx.state().creds['caregiver.nairobird']);
const issueEmergency=await fx.call('credentials/emergency',{method:'POST',token,body:{username:'caregiver.nairobird'}});
assert.equal(issueEmergency.status,400);
assert.equal(issueEmergency.body.code,'recovery_reference_invalid');
const redeemEmergency=await fx.call('auth/emergency',{method:'POST',body:{
  username:'caregiver.nairobird',code:'EMG-FORGED-ADMIN-SECRET',password:'Forged#Replacement2038!Safe',
}});
assert.equal(redeemEmergency.status,400);
assert.equal(redeemEmergency.body.code,'recovery_code_invalid');
assert.equal(JSON.stringify(fx.state().creds['caregiver.nairobird']),beforeEmergency,'forged EMG recovery leaves the private credential unchanged');

const homabay=await fx.call('public/account-request',{method:'POST',body:{name:'Synthetic Homa Bay Applicant',jobTitle:'Supporting Caregiver',countyId:'homabay'}});
assert.equal(homabay.status,200);
const crossCounty=await fx.call('credentials/activation',{method:'POST',token,body:{requestId:homabay.body.ref,username:'synthetic.crosscounty',roleId:'caregiver'}});
assert.equal(crossCounty.status,403,'a Kisumu administrator cannot issue a Homa Bay activation');
const adminRole=await fx.call('credentials/activation',{method:'POST',token,body:{username:'synthetic.newcountyadmin',roleId:'countyadmin',countyId:'kisumu'}});
assert.equal(adminRole.status,403,'a county administrator cannot mint another account-administrator role');

console.log('recovery-code-authority: server-issued one-use ACT digests, client-write denial, snapshot/delta redaction, scope checks and rejection of unverified EMG resets passed');
