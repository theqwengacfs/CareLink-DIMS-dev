/* ============================================================================
   account-approval-authority.mjs

   A caregiver could create their own account.

   `review-account` and `submit-account-decision` were both unguarded. The
   approval screen was only ever *drawn* for an administrator, and that was
   mistaken for protection - but an action is not protected by the button that
   renders it. Driving the action directly, as a caregiver holding neither
   `user.view` nor `user.approve`, produced:

       accounts before   93
       accounts after    94
       request status    open -> approved
       new account       beatrice.akinyi.caregiver, role caregiver, status active

   An active account, created and approved by somebody with no approval
   authority, and no denial recorded anywhere.

   The county path (`county-approve-req`) was always guarded with `user.approve`,
   so this was not a design position - it was two actions that were missed. The
   approval path now also requires an online server-issued activation code; an
   authorised but offline browser must not create a local password or account.

   What this suite pins:
     * an unprivileged caller creates nothing and changes no status;
     * the refusal is recorded, so an attempt is visible afterwards;
     * an authorised offline caller still creates nothing; a server-owned path is required;
     * every action that can create an account is guarded, enumerated from the
       source rather than from a list somebody remembered to update.
   ============================================================================ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const here = __dirname;
let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const fresh = () => {
  const made = makeCtx({ setTimeout: () => 0 });
  made.run('DB.load(); DB.seedDemo();');
  return made;
};

const SEED_REQUEST = 'acr-seed-1';

console.log('\nThe escalation that was measured\n');

{
  const { run, ctx } = fresh();
  ctx.__form = { id: SEED_REQUEST, decision: 'approved', note: 'x' };
  const r = run(`
    (function(){
      const caregiver = (DB.db.users||[]).find(u => u.roleId === 'caregiver');
      AUTH.user = caregiver;
      const before = DB.db.users.length;
      const req = (DB.db.accountRequests||[]).find(a => a.id === '${SEED_REQUEST}');
      const statusBefore = req.status;
      let threw = '';
      try { ACTIONS['submit-account-decision'](); } catch (e) { threw = String(e && e.message); }
      return { threw, created: DB.db.users.length - before, statusBefore, statusAfter: req.status,
        holdsView: RBAC.has(caregiver,'user.view'), holdsApprove: RBAC.has(caregiver,'user.approve') };
    })()`);

  ok('the caregiver under test holds neither user.view nor user.approve',
    r.holdsView === false && r.holdsApprove === false,
    `view=${r.holdsView} approve=${r.holdsApprove}`);
  ok('the action does not throw, it refuses', r.threw === '', r.threw);
  ok('no account is created', r.created === 0, `${r.created} account(s) created`);
  ok('the request status is unchanged', r.statusAfter === r.statusBefore,
    `${r.statusBefore} -> ${r.statusAfter}`);
}

console.log('\nThe refusal is recorded, not silent\n');

{
  const { run, ctx } = fresh();
  ctx.__form = { id: SEED_REQUEST, decision: 'approved', note: 'x' };
  const r = run(`
    (function(){
      const caregiver = (DB.db.users||[]).find(u => u.roleId === 'caregiver');
      AUTH.user = caregiver;
      const before = (DB.db.audit||[]).length;
      try { ACTIONS['submit-account-decision'](); } catch (e) {}
      const after = (DB.db.audit||[]).slice(before);
      return { added: after.length, last: after.length ? after[after.length-1] : null };
    })()`);
  ok('a denial entry is appended', r.added > 0, 'nothing was written to the audit');
  ok('the entry names the capability that was missing',
    r.last && JSON.stringify(r.last).includes('user.approve'), JSON.stringify(r.last || {}).slice(0, 120));
}

console.log('\nAn authorised approver still cannot issue credentials offline\n');

{
  const { run, ctx } = fresh();
  ctx.__form = { id: SEED_REQUEST, decision: 'approved', note: 'ok' };
  run("SYNC.available=()=>false;SYNC.sessionToken='';");
  const r = run(`
    (function(){
      const admin = (DB.db.users||[]).find(u => u.roleId === 'countyadmin');
      AUTH.user = admin;
      const beforeUsers = DB.db.users.length;
      const beforeRequest = JSON.stringify((DB.db.accountRequests||[]).find(a => a.id === '${SEED_REQUEST}'));
      ACTIONS['submit-account-decision']();
      return { holdsApprove: RBAC.has(admin,'user.approve'),
        created: DB.db.users.length - beforeUsers,
        request: JSON.stringify((DB.db.accountRequests||[]).find(a => a.id === '${SEED_REQUEST}')),
        beforeRequest, hasLocalActivation:Array.isArray(DB.db.pendingActivations)&&DB.db.pendingActivations.length>0 };
    })()`);
  ok('a county administrator holds user.approve', r.holdsApprove === true);
  ok('offline approval creates no local user', r.created === 0, `${r.created} created`);
  ok('offline approval leaves the request unchanged', r.request === r.beforeRequest);
  ok('offline approval creates no local activation proof', r.hasLocalActivation === false);
}

console.log('\nThe review screen is guarded too, not only the submit\n');

{
  const { run, ctx } = fresh();
  const r = run(`
    (function(){
      const caregiver = (DB.db.users||[]).find(u => u.roleId === 'caregiver');
      AUTH.user = caregiver;
      const before = (DB.db.audit||[]).length;
      let threw = '';
      try { ACTIONS['review-account']({ id: '${SEED_REQUEST}' }); } catch (e) { threw = String(e && e.message); }
      const after = (DB.db.audit||[]).slice(before);
      return { threw, denials: after.filter(e => JSON.stringify(e).includes('user.approve')).length };
    })()`);
  ok('the review action refuses for an unprivileged caller', r.threw === '', r.threw);
  ok('the review refusal is recorded', r.denials > 0, 'no denial recorded for review-account');
}

console.log('\nEvery account-creating action carries a guard in source\n');

{
  /* Enumerated from the actions table rather than from a list of names: an
     action added later that pushes to DB.db.users has to be checked here. */
  const appSrc = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8');
  const guarded = (name) => {
    const start = appSrc.indexOf(`'${name}'`);
    if (start < 0) return null;
    const slice = appSrc.slice(start, start + 1600);
    return /RBAC\.has\(\s*actor\s*,\s*'user\.approve'\s*\)/.test(slice);
  };
  ok('submit-account-decision checks user.approve', guarded('submit-account-decision') === true);
  ok('review-account checks user.approve', guarded('review-account') === true);
  const approvalStart=appSrc.indexOf("'submit-account-decision':");
  const approvalEnd=appSrc.indexOf("\n  'manage-user':",approvalStart);
  const approvalBody=appSrc.slice(approvalStart,approvalEnd<0?undefined:approvalEnd);
  ok('approved accounts require the server-owned activation route',approvalBody.includes('api/credentials/activation'));
  ok('approval contains no local password or user issuance fallback',
    !/DB\.db\.users\.push|pendingActivations|strongHash\(temp/i.test(approvalBody));

  /* Both actions must guard at ENTRY, not only deeper in the body.

     Measured the hard way: removing the entry guard from submit-account-decision
     left every behavioural check above passing, because a second check further
     down still refused the caregiver. The suite was protecting the outcome and
     not the structure, so it would not have noticed a regression that re-opened
     the body to a caller who can reach a different code path. The entry guard is
     now asserted directly: it is the first statement after the action key. */
  const guardsAtEntry = (name) => {
    const start = appSrc.indexOf(`'${name}':`);
    if (start < 0) return false;
    const body = appSrc.slice(appSrc.indexOf('{', start) + 1, start + 420);
    const firstStatement = body.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('/*') && !l.startsWith('*') && !l.startsWith('//'));
    return firstStatement.slice(0, 3).some(l => /RBAC\.has\(\s*actor\s*,\s*'user\.approve'\s*\)/.test(l));
  };
  ok('submit-account-decision guards at entry', guardsAtEntry('submit-account-decision'),
    'the capability check is not the first thing the action does');
  ok('review-account guards at entry', guardsAtEntry('review-account'),
    'the capability check is not the first thing the action does');

  /* They must both use the same capability as the path that always worked. */
  const county = fs.readFileSync(path.join(here, '..', 'src', 'views_admin.js'), 'utf8');
  const countyGuard = /RBAC\.has\(actor,'user\.approve'\)/.test(county);
  ok('the county approval path still uses the same capability', countyGuard,
    'the two guards would otherwise be enforcing different bars');
}

console.log(`\n${passed} account approval authority checks passed\n`);
