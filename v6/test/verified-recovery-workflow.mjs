/* Shared password recovery is a server-owned four-office approval flow.
   The browser may submit a request and render queue metadata, but it cannot
   mint votes, fabricate a target, or redeem a locally-created code. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fx = await clinicalFixture({ extraAccounts: [
  { id:'fx-program-admin', username:'synthetic-programadmin.localtest', roleId:'program.admin', countyId:'kisumu', areaIds:[] },
  { id:'fx-program-assistant', username:'synthetic-programassistant.localtest', roleId:'program.assistant', countyId:'kisumu', areaIds:[] },
  { id:'fx-homabay-admin', username:'synthetic-homabay-admin.localtest', roleId:'countyadmin', countyId:'homabay', areaIds:[] },
] });
const offices = [
  ['director','synthetic-director.localtest'],
  ['chief','chief'],
  ['program.admin','synthetic-programadmin.localtest'],
  ['program.assistant','synthetic-programassistant.localtest'],
];
const hash = value => crypto.createHash('sha256').update(String(value).trim().toUpperCase()).digest('hex');
const target = 'caregiver.nairobird';
const oldPassword = fx.passwords[target];
const newPassword = 'Recovery#New2034!Safe8';

const submitted = await fx.call('auth/forgot', { method:'POST', body:{ username:target, identifier:target, countyId:'homabay' } });
assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
assert.match(submitted.body.reference, /^REC-[A-F0-9]{24}$/);

const queue = await fx.call('credentials/recovery-queue', { token:fx.tokens.chief });
assert.equal(queue.status, 200, JSON.stringify(queue.body));
const request = queue.body.requests.find(row => row.reference === submitted.body.reference);
assert.ok(request, 'the server resolves the request to the existing account');
assert.equal(request.username, target);
assert.equal(request.countyId, 'kisumu', 'county comes from the server directory, not the public form');
assert.equal(request.approvedCount, 0);
assert.equal(JSON.stringify(queue.body).includes('codeDigest'), false);

const deniedQueue = await fx.call('credentials/recovery-queue', { token:fx.tokens['caregiver.nairobird'] });
assert.equal(deniedQueue.status, 403, 'ordinary users cannot enumerate the recovery queue');
const countyOnlyVote = await fx.call('credentials/recovery-vote', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:request.reference, decision:'approve' } });
assert.equal(countyOnlyVote.status, 403, 'a county administrator is not one of the four approval offices');

const prematureIssue = await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:request.reference, password:fx.passwords['kisumu.admin'] } });
assert.equal(prematureIssue.status, 409, 'a recovery code cannot be issued before approvals');

for (const [office, username] of offices.slice(0, 3)) {
  const vote = await fx.call('credentials/recovery-vote', { method:'POST', token:fx.tokens[username], body:{ reference:request.reference, decision:'approve' } });
  assert.equal(vote.status, 200, `${office} approval: ${JSON.stringify(vote.body)}`);
  assert.equal(vote.body.status, 'voting');
  assert.equal(vote.body.approvedCount, offices.slice(0, offices.indexOf(offices.find(x=>x[0]===office))+1).length);
}
const duplicateOffice = await fx.call('credentials/recovery-vote', { method:'POST', token:fx.tokens['synthetic-director.localtest'], body:{ reference:request.reference, decision:'approve' } });
assert.equal(duplicateOffice.status, 409, 'an office may not cast a second vote');
const prematureConfirm = await fx.call('credentials/recovery-confirm', { method:'POST', token:fx.tokens.chief, body:{ reference:request.reference, password:fx.passwords.chief } });
assert.equal(prematureConfirm.status, 409, 'the Chief cannot confirm a partial quorum');

const finalVote = await fx.call('credentials/recovery-vote', { method:'POST', token:fx.tokens[offices[3][1]], body:{ reference:request.reference, decision:'approve' } });
assert.equal(finalVote.status, 200, JSON.stringify(finalVote.body));
assert.equal(finalVote.body.status, 'awaiting_chief_confirmation');
assert.equal(finalVote.body.approvedCount, 4);
const unreauthenticatedConfirm = await fx.call('credentials/recovery-confirm', { method:'POST', token:fx.tokens.chief, body:{ reference:request.reference, password:'wrong-private-password' } });
assert.equal(unreauthenticatedConfirm.status, 403, 'the final officer must re-enter their private password');
const confirmed = await fx.call('credentials/recovery-confirm', { method:'POST', token:fx.tokens.chief, body:{ reference:request.reference, password:fx.passwords.chief } });
assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
assert.equal(confirmed.body.status, 'approved_for_issuance');

const wrongCountyIssuer = await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['synthetic-homabay-admin.localtest'], body:{ reference:request.reference, password:fx.passwords['synthetic-homabay-admin.localtest'] } });
assert.equal(wrongCountyIssuer.status, 403, 'a county administrator cannot issue outside their county');
const issuerWrongPassword = await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:request.reference, password:'wrong-private-password' } });
assert.equal(issuerWrongPassword.status, 403, 'the reset issuer must re-enter their private password');

const issued = await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:request.reference, password:fx.passwords['kisumu.admin'] } });
assert.equal(issued.status, 200, JSON.stringify(issued.body));
assert.match(issued.body.code, /^EMG-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
assert.equal(issued.body.username, target);
assert.ok(Date.parse(issued.body.expiresAt) > Date.now());
const stored = fx.state();
const codeRecord = stored.emergencies.find(row => row.requestId === request.reference);
assert.ok(codeRecord);
assert.equal(codeRecord.codeDigest, hash(issued.body.code));
assert.equal(JSON.stringify(stored).includes(issued.body.code), false, 'the raw reset code is never persisted');
assert.equal(JSON.stringify(stored.db).includes('targetCredentialVersion'), false, 'credential-version bindings stay out of the client database projection');
assert.equal(JSON.stringify(stored.db).includes('targetUserId'), false, 'target user IDs stay out of the client database projection');
assert.equal((await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:request.reference, password:fx.passwords['kisumu.admin'] } })).status, 409,
  'the one-time issuer cannot obtain a second copy of the code');

const forged = await fx.call('auth/emergency', { method:'POST', body:{ username:target, code:'EMG-FORGED-ADMIN-SECRET', password:newPassword } });
assert.equal(forged.status, 400, 'a guessed or locally-created code is rejected');
assert.equal(JSON.stringify(fx.state().creds[target]), JSON.stringify(stored.creds[target]), 'a forged code changes no credential');

const beforeSnapshot = await fx.call('state', { token:fx.tokens['kisumu.admin'] });
assert.equal(JSON.stringify(beforeSnapshot.body).includes(issued.body.code), false, 'the issuer cannot retrieve the code from a state snapshot');
const redeemed = await fx.call('auth/emergency', { method:'POST', body:{ username:target, code:issued.body.code, password:newPassword } });
assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
const after = fx.state();
assert.equal(after.creds[target].digest === stored.creds[target].digest, false);
assert.notEqual(after.creds[target].sessionEpoch, stored.creds[target].sessionEpoch, 'reset rotates the session epoch');
assert.ok(after.emergencies.find(row => row.requestId === request.reference).usedAt);
assert.equal(after.recoveryCeremonies.find(row => row.requestId === request.reference).status, 'redeemed');
const oldSession = await fx.call('state', { token:fx.tokens[target] });
assert.equal(oldSession.status, 401, 'all pre-reset sessions are invalidated');
const oldLogin = await fx.call('auth/login', { method:'POST', body:{ username:target, password:oldPassword } });
assert.equal(oldLogin.status, 401);
const newLogin = await fx.call('auth/login', { method:'POST', body:{ username:target, password:newPassword } });
assert.equal(newLogin.status, 200, JSON.stringify(newLogin.body));
const replay = await fx.call('auth/emergency', { method:'POST', body:{ username:target, code:issued.body.code, password:'Another#New2035!Safe9' } });
assert.equal(replay.status, 400, 'a redeemed recovery code is single-use');

const second = await fx.call('auth/forgot', { method:'POST', body:{ username:'coord.nairobird', countyId:'kisumu' } });
assert.equal(second.status, 200);
const denial = await fx.call('credentials/recovery-vote', { method:'POST', token:fx.tokens['synthetic-director.localtest'], body:{ reference:second.body.reference, decision:'deny' } });
assert.equal(denial.status, 200);
assert.equal(denial.body.status, 'rejected');
assert.equal((await fx.call('credentials/emergency', { method:'POST', token:fx.tokens['kisumu.admin'], body:{ reference:second.body.reference, password:fx.passwords['kisumu.admin'] } })).status, 409,
  'a denied request cannot be issued');

const forgedPatch = await fx.call('state', { method:'PUT', token:fx.tokens['kisumu.admin'], body:{ patches:[{c:'recoveryRequests',id:request.reference,set:{status:'approved'}}] } });
assert.equal(forgedPatch.body.rejected[0].reason, 'server_state_not_client_owned', 'generic patches cannot decide recovery requests');

/* A pending recovery is cancelled only after a valid credential mutation; a
   rejected password change leaves the approval ceremony untouched. */
const changeTarget='coord.nairobird';
const changeRequest=await fx.call('auth/forgot',{method:'POST',body:{username:changeTarget}});
const changeVote=await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens['synthetic-director.localtest'],
  body:{reference:changeRequest.body.reference,decision:'approve'}});
assert.equal(changeVote.status,200);
const invalidChange=await fx.call('auth/change-password',{method:'POST',token:fx.tokens[changeTarget],
  body:{current:'wrong-current-password',password:'Recovery#Changed2038!Safe9'}});
assert.equal(invalidChange.status,400);
assert.equal(fx.state().recoveryCeremonies.find(row=>row.requestId===changeRequest.body.reference).status,'voting',
  'a rejected credential change cannot cancel a legitimate ceremony');
const changedPassword='Recovery#Changed2038!Safe9';
const changed=await fx.call('auth/change-password',{method:'POST',token:fx.tokens[changeTarget],
  body:{current:fx.passwords[changeTarget],password:changedPassword}});
assert.equal(changed.status,200,JSON.stringify(changed.body));
let cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===changeRequest.body.reference).status,'cancelled');
assert.equal(cancellationState.recoveryRequests.find(row=>row.reference===changeRequest.body.reference).status,'cancelled');

/* An office approver changing a credential cancels ceremonies whose vote was
   bound to the old credential version; the earlier vote cannot linger. */
const directorChangeTarget='synthetic-assistant.localtest';
const directorChangeRequest=await fx.call('auth/forgot',{method:'POST',body:{username:directorChangeTarget}});
assert.equal((await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens['synthetic-director.localtest'],
  body:{reference:directorChangeRequest.body.reference,decision:'approve'}})).status,200);
const directorPrivate='Director#Credential2040!Safe9';
const directorChange=await fx.call('auth/change-password',{method:'POST',token:fx.tokens['synthetic-director.localtest'],
  body:{current:fx.passwords['synthetic-director.localtest'],password:directorPrivate}});
assert.equal(directorChange.status,200,JSON.stringify(directorChange.body));
fx.passwords['synthetic-director.localtest']=directorPrivate;
cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===directorChangeRequest.body.reference).status,'cancelled',
  'changing an office credential cancels recovery ceremonies that relied on its vote');
assert.equal(cancellationState.recoveryRequests.find(row=>row.reference===directorChangeRequest.body.reference).status,'cancelled');

/* Password revocation cancels a different open ceremony before the account is
   disabled and invalidates its old credential. */
const revokeTarget='mcm.kisumu';
const revokeRequest=await fx.call('auth/forgot',{method:'POST',body:{username:revokeTarget}});
assert.equal((await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens['synthetic-director.localtest'],
  body:{reference:revokeRequest.body.reference,decision:'approve'}})).status,200);
const revoked=await fx.call('admin/staff-accounts/revoke',{method:'POST',token:fx.tokens.chief,
  body:{username:revokeTarget,password:fx.passwords.chief}});
assert.equal(revoked.status,200,JSON.stringify(revoked.body));
cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===revokeRequest.body.reference).status,'cancelled');
assert.ok(cancellationState.creds[revokeTarget].revokedAt);

/* Chief confirmation also depends on the Chief credential version. Changing
   that credential cancels the approved request rather than leaving it stuck. */
const chiefChangeTarget='caregiver.nairobird';
const chiefChangeRequest=await fx.call('auth/forgot',{method:'POST',body:{username:chiefChangeTarget}});
for(const [,username] of offices){
  const vote=await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens[username],
    body:{reference:chiefChangeRequest.body.reference,decision:'approve'}});
  assert.equal(vote.status,200,JSON.stringify(vote.body));
}
const chiefConfirmed=await fx.call('credentials/recovery-confirm',{method:'POST',token:fx.tokens.chief,
  body:{reference:chiefChangeRequest.body.reference,password:fx.passwords.chief}});
assert.equal(chiefConfirmed.status,200,JSON.stringify(chiefConfirmed.body));
const chiefPrivate='Chief#Credential2041!Safe9';
const chiefChanged=await fx.call('auth/change-password',{method:'POST',token:fx.tokens.chief,
  body:{current:fx.passwords.chief,password:chiefPrivate}});
assert.equal(chiefChanged.status,200,JSON.stringify(chiefChanged.body));
fx.passwords.chief=chiefPrivate;
cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===chiefChangeRequest.body.reference).status,'cancelled',
  'changing the Chief credential cancels the dependent confirmation');
assert.equal(cancellationState.recoveryRequests.find(row=>row.reference===chiefChangeRequest.body.reference).status,'cancelled');

/* An issuer credential change revokes a code already handed off, and cancels
   the request so a later redemption cannot use the stale issuer proof. */
const issuerChangeTarget='synthetic-finance.localtest';
const issuerChangeRequest=await fx.call('auth/forgot',{method:'POST',body:{username:issuerChangeTarget}});
for(const [,username] of offices){
  const vote=await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens[username],
    body:{reference:issuerChangeRequest.body.reference,decision:'approve'}});
  assert.equal(vote.status,200,JSON.stringify(vote.body));
}
const issuerConfirmed=await fx.call('credentials/recovery-confirm',{method:'POST',token:fx.tokens.chief,
  body:{reference:issuerChangeRequest.body.reference,password:fx.passwords.chief}});
assert.equal(issuerConfirmed.status,200,JSON.stringify(issuerConfirmed.body));
const issuerIssue=await fx.call('credentials/emergency',{method:'POST',token:fx.tokens['kisumu.admin'],
  body:{reference:issuerChangeRequest.body.reference,password:fx.passwords['kisumu.admin']}});
assert.equal(issuerIssue.status,200,JSON.stringify(issuerIssue.body));
const issuerPrivate='County#Credential2042!Safe9';
const issuerChanged=await fx.call('auth/change-password',{method:'POST',token:fx.tokens['kisumu.admin'],
  body:{current:fx.passwords['kisumu.admin'],password:issuerPrivate}});
assert.equal(issuerChanged.status,200,JSON.stringify(issuerChanged.body));
fx.passwords['kisumu.admin']=issuerPrivate;
cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===issuerChangeRequest.body.reference).status,'cancelled');
assert.equal(cancellationState.recoveryRequests.find(row=>row.reference===issuerChangeRequest.body.reference).status,'cancelled');
const issuerCodeRecord=cancellationState.emergencies.find(row=>row.requestId===issuerChangeRequest.body.reference);
assert.ok(issuerCodeRecord.revokedAt,'an issuer credential change revokes the one-time code');
const targetCredentialBeforeIssuerCode=JSON.stringify(cancellationState.creds[issuerChangeTarget]);
const staleIssuerRedeem=await fx.call('auth/emergency',{method:'POST',body:{username:issuerChangeTarget,code:issuerIssue.body.code,
  password:'Stale#IssuerRecovery2043!'}});
assert.equal(staleIssuerRedeem.status,400);
assert.equal(JSON.stringify(fx.state().creds[issuerChangeTarget]),targetCredentialBeforeIssuerCode,
  'a code associated with a changed issuer cannot replace the target password');

/* A hierarchy rebuild cancels every outstanding ceremony before replacing
   non-Chief credentials and clearing the one-time-code registers. */
const rebuildTarget='synthetic-finance.localtest';
const rebuildRequest=await fx.call('auth/forgot',{method:'POST',body:{username:rebuildTarget}});
assert.equal((await fx.call('credentials/recovery-vote',{method:'POST',token:fx.tokens['synthetic-director.localtest'],
  body:{reference:rebuildRequest.body.reference,decision:'approve'}})).status,200);
const rebuilt=await fx.call('admin/reactivate',{method:'POST',token:fx.tokens.chief,
  body:{confirm:'REBUILD',password:fx.passwords.chief}});
assert.equal(rebuilt.status,200,JSON.stringify(rebuilt.body));
cancellationState=fx.state();
assert.equal(cancellationState.recoveryCeremonies.find(row=>row.requestId===rebuildRequest.body.reference).status,'cancelled');
assert.equal(cancellationState.recoveryRequests.find(row=>row.reference===rebuildRequest.body.reference).status,'cancelled');

console.log('verified-recovery-workflow: four independent office votes, reauthenticated Chief confirmation, county-scoped one-time reset, cancellation on credential change/revocation/rebuild, and session revocation passed');
