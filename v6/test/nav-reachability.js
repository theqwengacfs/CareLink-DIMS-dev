/* A destination the menu offers must be one the role can actually open.

   navModel() decides what to show and contentFor() decides what it will render,
   and they are written separately: one asks `RBAC.has`, the other `RBAC.assert`
   or a role check, with deniedPanel() as the fallback. A drift between them
   gives a person a link that answers "You do not have permission" — correct in
   refusing, but the menu promised otherwise, and repeated across a role it
   reads as a broken console rather than a boundary.

   nav-baseline.js pins which destinations a role is offered. This pins that
   every one of them opens. Together they cover both halves: no silent loss, and
   no dead promise.

   This is a live measurement, not a baseline. There is no reviewed list to
   update and nothing to regenerate: either the panel a person can reach renders
   or it refuses. */
const { makeCtx } = require('./dom.js');

/* This is a routing/UI check, not a 4,000-patient benchmark. A local HTTP/file
   context would make DB.load() seed the full synthetic register before the test
   replaces it, multiplying the cost of thousands of independent view renders.
   Boot as a hosted empty fixture and seed the authoritative roster with zero
   patients; the separately registered synthetic and populated-workspace suites
   cover those data volumes. */
const { run } = makeCtx({location:{hash:'',protocol:'https:',origin:'https://nav.test',host:'nav.test',hostname:'nav.test'}});
run('DB.load(); DB.seedOfficial({patients:0});');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

const roleIds = run('ROLES.map(r=>r.id)').slice().sort();
ok(roleIds.length > 30, 'the role catalogue loaded', `only ${roleIds.length} roles`);

/* Only the refusal panel counts. Matching loose words was wrong and produced
   twenty false positives on the first run: a real audit page contains the
   sentence "Cross-county and cross-ministry-area access is denied by default",
   and the auditor console has a tile labelled "Denied access events". The
   refusal panel says "Your role does not hold <capability>" and nothing else
   does, so that sentence is the marker. */
const REFUSAL = 'Your role does not hold';
const refused = (html) => typeof html === 'string' && html.includes(REFUSAL);

let measured = 0;
const problems = [];
const unexplained = [];

for (const roleId of roleIds) {
  const userId = run(`(function(){
      var u=(DB.db.users||[]).find(function(x){return x.roleId===${JSON.stringify(roleId)} && x.status==='active';});
      return u ? u.id : null;
    })()`);
  if (!userId) { unexplained.push(roleId); continue; }

  const offered = run(`(function(){
      var u=DB.db.users.find(function(x){return x.id===${JSON.stringify(userId)};});
      AUTH.user=u;
      var out=[], groups=navModel(u);
      (groups||[]).forEach(function(g){ (g.items||[]).forEach(function(it){ if(it.show) out.push(it.id); }); });
      return out;
    })()`);
  ok(offered.length > 0, `${roleId}: the menu offers at least one destination`,
    'a role with no destinations cannot sign in usefully');

  for (const view of offered) {
    measured++;
    const state = run(`(function(){
        try{
          var h=contentFor(${JSON.stringify(view)},{},AUTH.user,{});
          return (typeof h==='string' && h.indexOf(${JSON.stringify('Your role does not hold')}) !== -1)
            ? 'refused' : 'ok';
        }catch(e){ return 'error: '+String(e && e.message).slice(0,80); }
      })()`);
    if (state !== 'ok') problems.push(`${roleId} -> ${view} : ${state}`);
  }
}

ok(unexplained.length === 0, 'every role has a signed-in account to measure',
  `no active account for: ${unexplained.join(', ')} — create one or measure the role directly`);

ok(measured > 800, 'the measurement actually covered the navigation',
  `only ${measured} destination/role pairs reached`);

ok(problems.length === 0,
  'every destination a role is offered opens for that role',
  problems.slice(0, 20).join('; ') + (problems.length > 20 ? `; +${problems.length - 20} more` : ''));

console.log(`\n${checks - failed}/${checks} navigation reachability checks passed`);
console.log(`${measured} destination/role pairs measured across ${roleIds.length} roles`);
process.exit(failed ? 1 : 0);
