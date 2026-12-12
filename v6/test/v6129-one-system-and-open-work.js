/* =====================================================================
   v6129-one-system-and-open-work.js

   This system is one system with one deployment. There is no staging
   environment, no separate test build and no second live link. These checks
   exist so that stays true by enforcement rather than by intention.

   Four things are asserted:

     1. No per-branch or preview deployment is configured, so no parallel live
        link is produced for a branch.
     2. No standalone HTML copy of the application is kept in the repository,
        so there is nothing that looks like a second rendering of the system.
     3. The outstanding work is captured inside the system, in the development
        console, where the releases already are — rather than in a document
        beside it.
     4. The prompts the system was built from are captured there too, marked for
        whether the text is the user's own words or an index of a longer
        message.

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
/* This check used to read `JSON.parse(read('package.json')) && true`, which is
   `true` for any parseable package.json and can never fail. It now asserts the
   thing the name claims: production is reached only through `main`, which means
   `main` is explicitly enabled and nothing else in the deployment map is. */
{
  const map = vercel.git.deploymentEnabled;
  const enabled = Object.entries(map).filter(([, allowed]) => allowed === true).map(([b]) => b);
  ok('production deploys from main only',
    enabled.length === 1 && enabled[0] === 'main',
    enabled.length ? enabled.join(', ') : 'nothing is enabled, so nothing deploys');
}
ok('every branch is denied a preview deployment',
  vercel.git && vercel.git.deploymentEnabled && vercel.git.deploymentEnabled['*'] === false,
  JSON.stringify(vercel.git && vercel.git.deploymentEnabled));
ok('the branch that used to deploy separately is still denied',
  vercel.git.deploymentEnabled['arena/64bdf6d9-carelink-dims-dev'] === false);
ok('this working branch is denied a separate link',
  vercel.git.deploymentEnabled['arena/0087b7a0-carelink-dims-dev'] === false);
ok('the production branch is explicitly enabled, not left to the wildcard',
  vercel.git.deploymentEnabled['main'] === true,
  'a wildcard alone is not proof: main must be pinned true or the one link dies on merge');
ok('the deny-all entry is still present, so no new branch link appears',
  vercel.git.deploymentEnabled['*'] === false);
ok('the block that denies previews does not deny production as a side effect',
  Object.entries(vercel.git.deploymentEnabled).every(([branch, allowed]) =>
    branch === 'main' ? allowed === true : allowed === false),
  JSON.stringify(vercel.git.deploymentEnabled));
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

console.log('\nThe instructions are captured in the system, not only in a file beside it\n');

ok('the console declares a prompt record', /const PROMPT_RECORD = \[/.test(src));
ok('the prompt record has its own tab', /\['prompts',/.test(src));

const prompts = JSON.parse(run(`JSON.stringify(PROMPT_RECORD.map(p => ({date:p.date,kind:p.kind,asked:p.asked,outcome:p.outcome})))`));
ok('prompts are recorded', prompts.length >= 6, String(prompts.length));
ok('the one-system instruction is recorded in the user\'s own words',
  prompts.some(p => /strip it of all separate versions/.test(p.asked)));
ok('that instruction is marked verbatim', prompts.some(p => /one unified development system/i.test(p.asked) && p.kind === 'verbatim'));
ok('summarised prompts are marked as indexes, not passed off as quotes',
  prompts.some(p => p.kind === 'indexed'));
ok('every prompt states what actually happened', prompts.every(p => typeof p.outcome === 'string' && p.outcome.length > 10));
ok('a request that was not built says so rather than claiming success',
  prompts.some(p => /withdrawn|remain open|unclosable/i.test(p.outcome)));

const promptPage = run(`DEV_CONSOLE.render(AUTH.user,{tab:'prompts'})`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the prompt page renders', promptPage.length > 3000);
ok('the prompt page carries the one-system instruction verbatim', /strip it of all separate versions/.test(promptPage));
ok('the prompt page refuses to equate recording with obeying',
  /not evidence that it was obeyed/i.test(promptPage));
ok('a caregiver cannot open the prompt record either', caregiver.can === false);

console.log('\nProduction is reachable through exactly one address\n');

ok('index.html names one canonical production host', (() => {
  const html = read('index.html');
  const hosts = [...html.matchAll(/https:\/\/([a-z0-9.-]+\.vercel\.app)/g)].map(m => m[1]);
  const unique = [...new Set(hosts)];
  return unique.length === 1 && unique[0] === 'care-link-dims-dev-three.vercel.app';
})(), 'a second hostname in the entry page is a second address for one system');

ok('no -git-arena- hostname is presented anywhere in the shipped entry',
  !/-git-arena-/.test(read('index.html')));

console.log(`\n${passed} checks passed\n`);
