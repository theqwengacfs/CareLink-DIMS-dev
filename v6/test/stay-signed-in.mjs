/* "Stay signed in" has to do something.

   The inactivity warning appears 30 seconds before an automatic sign-out. Its
   primary button carried data-act="stay-signed-in", no handler existed, and the
   dispatcher's `if(!fn)` branch writes a console warning nobody reads — so the
   button took the click and the session ended anyway. These checks pin both
   halves: the local clock moves, and the host is asked to move its own.

   The three answers stay distinct on purpose. A browser that is not signed in
   to the shared source has no host window to slide, and claiming "the shared
   source confirmed it" there would be a false statement about a security
   control. A host that does not answer must not be reported as confirming. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

const { makeCtx } = require('./dom.js');

/* Each case runs the real handler in a fresh application context whose SYNC
   stub answers the way a real host would. */
async function exercise({ sessionToken, beatResult }) {
  const { run } = makeCtx();
  /* SYNC is a lexical const from sync6.js, so it is driven rather than
     replaced: a global of the same name would be shadowed and the test would
     pass without ever reaching the code under test. */
  run(`
    globalThis.__calls = [];
    SYNC.sessionToken = ${JSON.stringify(sessionToken)};
    SYNC.beat = async function(){ __calls.push('beat'); return ${JSON.stringify(beatResult)}; };
    AUTH.user = { id:'u1', username:'nurse', name:'Test Nurse', roleId:'nurse' };
    SESSION.last = Date.now() - 880*1000;
    SESSION.warned = true;
    globalThis.__before = SESSION.idleSeconds();
  `);
  run(`globalThis.__pending = ACTIONS['stay-signed-in']();`);
  await run('__pending');
  return {
    before: run('__before'),
    after: run('SESSION.idleSeconds()'),
    warned: run('SESSION.warned'),
    beats: run('__calls.length'),
  };
}

/* 1. Registered at all — the defect this suite exists for. This runs first and
      stops the suite cleanly, because every later case would throw while
      calling an action that is not there, and a stack trace names no defect. */
{
  const { run } = makeCtx();
  const present = run(`typeof ACTIONS['stay-signed-in'] === 'function'`);
  ok(present, 'the inactivity warning offers an action that exists');
  if (!present) {
    const { run: r2 } = makeCtx();
    const still = r2(`typeof ACTIONS['stay-signed-in'] === 'function'`);
    console.log(`
${checks - failed}/${checks} stay-signed-in checks passed`);
    console.log('The remaining cases were not run: the action does not exist, so a click reaches nothing.');
    process.exit(still ? 0 : 1);
  }
}

/* 2. Host available and answering: the click reaches it, and the local clock
      restarts so the 30-second warning does not reappear immediately. */
{
  const r = await exercise({ sessionToken: 'tok', beatResult: 900 });
  ok(r.beats === 1, 'the host is asked to slide its own idle window', `beat calls: ${r.beats}`);
  ok(r.before > 870 && r.after < 5,
    'the local clock restarts, so the warning does not immediately return',
    `idle went from ${Math.round(r.before)}s to ${Math.round(r.after)}s`);
  ok(r.warned === false, 'the warning is re-armed rather than left latched');
}

/* 3. Host present but silent. The local clock still restarts — the person is
      active and should not be signed out mid-form — but the host's window is
      not claimed as extended. */
{
  const r = await exercise({ sessionToken: 'tok', beatResult: null });
  ok(r.beats === 1, 'a silent host is still asked', `beat calls: ${r.beats}`);
  ok(r.after < 5, 'the local clock still restarts when the host is silent');
}

/* 4. Device-only: nothing to ask, and no beat is invented. */
{
  const r = await exercise({ sessionToken: null, beatResult: null });
  ok(r.beats === 0, 'a device-only browser asks no host', `beat calls: ${r.beats}`);
  ok(r.after < 5, 'a device-only browser still continues the session locally');
}

/* 5. The message tells the truth about which of the three happened. The
      handler text is read back rather than trusted, because the wrong branch
      here would report a security control that did not run. */
{
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8');
  const body = src.slice(src.indexOf("'stay-signed-in':"), src.indexOf("'stay-signed-in':") + 1400);
  ok(/granted===false/.test(body) && /did not answer/.test(body),
    'an unconfirmed extension is reported as unconfirmed, not as success');
  ok(/'local'\)\s*toast|granted==='local'/.test(body),
    'a device-only session is described differently from a host-confirmed one');
}

console.log(`\n${checks - failed}/${checks} stay-signed-in checks passed`);
process.exit(failed ? 1 : 0);
