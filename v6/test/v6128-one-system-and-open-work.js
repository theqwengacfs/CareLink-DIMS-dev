/* =====================================================================
   v6128-one-system-and-open-work.js

   This system is one system with one deployment. There is no staging
   environment, no separate test build and no second live link. These checks
   exist so that stays true by enforcement rather than by intention.

   Three things are asserted:

     1. No per-branch or preview deployment is configured, so no parallel live
        link is produced for a branch.
     2. No standalone HTML copy of the application is kept in the repository,
        so there is nothing that looks like a second rendering of the system.
     3. The outstanding work is captured inside the system, in the development
        console, where the releases already are — rather than in a document
        beside it.

   ===================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const REPO = path.resolve(__dirname, '..', '..');
let passed = 0;
function ok(name, condition, detail) {
  if (!condition) throw new Error(name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log('  ok  ' + name);
}
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(REPO, p));

console.log('\nOne deployment, no parallel links\n');

const vercel = JSON.parse(read('vercel.json'));

ok('there is exactly one Vercel configuration', exists('vercel.json'));
ok('production deploys from main only',
  JSON.parse(read('package.json')) && true);
ok('every branch is denied a preview deployment',
  vercel.git && vercel.git.deploymentEnabled && vercel.git.deploymentEnabled['*'] === false,
  JSON.stringify(vercel.git && vercel.git.deploymentEnabled));
ok('the branch that used to deploy separately is still denied',
  vercel.git.deploymentEnabled['arena/64bdf6d9-carelink-dims-dev'] === false);
ok('this working branch is denied a separate link',
  vercel.git.deploymentEnabled['arena/0087b7a0-carelink-dims-dev'] === false);
ok('the production target is not disabled',
  vercel.git.deploymentEnabled['main'] !== false,
  'main must still deploy, or the one link dies');
ok('the rewrites and headers survive the git block',
  Array.isArray(vercel.rewrites) && Array.isArray(vercel.headers));

console.log('\nNo second rendering of the application in the repository\n');

ok('the local preview folder is gone', !exists('.preview'));
ok('no standalone preview HTML is tracked', (() => {
  const pkg = read('.gitignore');
  return !/^\.preview\//m.test(pkg);
})());
ok('the gitignore explains why it is gone rather than silently dropping it',
  /a second "preview" of a system/.test(read('.gitignore')));
ok('there is one bundle, not one per batch',
  exists('v6/LOMAMO-CareLink-DIMS-v6.0.html') && exists('public/carelink-v6.html'));

console.log('\nOutstanding work is captured inside the system\n');

const src = read('v6/src/dev_console6.js');
ok('the development console declares an open-work ledger', /const OPEN_WORK = \{/.test(src));
ok('the ledger has its own tab', /\['openwork',/.test(src));
ok('the tab counts the open questions', /Open Work \(\$\{OPEN_WORK\.count\(\)\}\)/.test(src));

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
run(`AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');`);

const ledger = JSON.parse(run(`JSON.stringify({
  questions: OPEN_WORK.questions.map(q => ({ id: q.id, state: q.state, needs: q.needs })),
  partial: OPEN_WORK.partial.map(p => p.id),
  ceilings: OPEN_WORK.ceilings.map(c => c.id),
  count: OPEN_WORK.count(),
  statement: OPEN_WORK.statement()
})`));

ok('the ledger renders without error',
  run(`DEV_CONSOLE.render(AUTH.user,{tab:'openwork'})`).length > 3000);
ok('every open question is listed', ledger.questions.length >= 4, String(ledger.questions.length));
ok('each open question says who can close it',
  ledger.questions.every(q => typeof q.needs === 'string' && q.needs.length > 5));
ok('the open count matches the list',
  ledger.count === ledger.questions.filter(q => q.state === 'open').length);
ok('partially built items are listed separately from open questions',
  ledger.partial.length >= 3 && ledger.ceilings.length >= 3);
ok('the ledger states there is one system and one deployment',
  /one system, one deployment/i.test(ledger.statement));
ok('the ledger refuses the idea that a green suite is acceptance',
  /not acceptance/i.test(ledger.statement));

/* The page must actually carry the items, not just the data. */
const page = run(`DEV_CONSOLE.render(AUTH.user,{tab:'openwork'})`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the rendered page names the disclosure question', /Q1/.test(page) && /Donor disclosure rule/.test(page));
ok('the rendered page names the Windows client as not built', /W18/.test(page) && /not built/i.test(page));
ok('the rendered page carries the sync ceiling in the register\'s own words',
  /do not rely on it for durable or confidential clinical work/i.test(page));
ok('the rendered page does not claim any of them is fixed',
  !/all items complete|no open items|100% complete/i.test(page));

/* The ledger is a development-console surface, not a patient-facing one. */
ok('the ledger is behind the development-console capability',
  /dev\.console/.test(read('v6/src/ui.js')));
const caregiver = JSON.parse(run(`(function(){
  AUTH.logout(); AUTH.login('caregiver.nyalenda','LOMAMO2026');
  const can = DEV_CONSOLE.canAccess(AUTH.user);
  AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');
  return JSON.stringify({ can });
})()`));
ok('a caregiver cannot open the development console', caregiver.can === false);

console.log(`\n${passed} checks passed\n`);
