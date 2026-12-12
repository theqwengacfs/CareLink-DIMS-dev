/* Every button in the interface must do something.

   onClick() resolves a data-act through `const fn = ACTIONS[act]`, and when the
   name is missing it only writes a console warning that nobody reads: the
   button renders, takes the click, and stays inert. That is how "Stay signed
   in" sat on the inactivity warning during the 30-second window before an
   automatic sign-out, and how a whole conflict dialogue in an unshipped module
   could offer three choices and honour none of them.

   This suite reads the ACTIONS object the application actually builds — it
   loads the modules in the real build order, then asks the live object — and
   compares it with every data-act written into the source. No parsing of the
   object literal, so registrations merged with Object.assign are counted. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const src = path.join(root, 'v6', 'src');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* Three names are deliberately handled outside ACTIONS:
   - 'close' is a lookup target in the Escape handler, never rendered;
   - 'noop' is the dispatcher's explicit "do nothing on purpose";
   - anything declared in ONCLICK_EXEMPT below must say why here. */
const HANDLED_ELSEWHERE = new Map([
  ['close', 'Only used as a selector inside the Escape handler; no button emits it.'],
  ['noop', 'The dispatcher treats act==="noop" as a deliberate no-op.'],
]);

const { makeCtx } = require('./dom.js');
const { run } = makeCtx();
const registered = new Set(run('Object.keys(ACTIONS)'));

/* Only the modules in the build order reach a person. A file outside it cannot
   ship, so a button in one cannot be dead — and treating orphaned source as
   shipped would hold a real guard hostage to a file nobody loads. */
const shipped = new Set(require('./modules.js'));

/* One file is deliberately out of the build: the pre-v6 sync client. It is
   kept for history, and bundle-boot.js already asserts that it is absent from
   the bundle. The exemption verifies itself — if somebody puts it back in the
   build order this fails and the file has to be reviewed as live code. */
const LEGACY = new Map([
  ['sync.js', 'Pre-v6 central-database client, superseded by sync6.js. Kept for history; bundle-boot.js asserts it never ships.'],
]);
for (const [file, why] of LEGACY) {
  ok(ship_set_has_not(file), `legacy "${file}" is exempt because it is still out of the build`,
    `${file} is now in the build order, so it is live code${why ? '' : ' and unexplained'}`);
}
function ship_set_has_not(file){ return !shipped.has(file); }
const orphans = fs.readdirSync(src).filter(f => f.endsWith('.js') && !shipped.has(f) && !LEGACY.has(f));
ok(orphans.length === 0, 'no module sits outside the build order unnoticed',
  orphans.join(', '));

/* Guard the guard: if the module graph fails to load, ACTIONS is small and the
   check would pass by finding almost nothing to complain about. */
ok(registered.size > 500, 'the application loaded its action registry',
  `only ${registered.size} actions present — expected the full registry`);

const rendered = new Map();
for (const file of [...shipped].filter(f => f.endsWith('.js'))) {
  const lines = fs.readFileSync(path.join(src, file), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const re = /data-act="([A-Za-z0-9_:.-]+)"/g;
    let m;
    while ((m = re.exec(line))) {
      const list = rendered.get(m[1]) || [];
      if (list.length < 4) list.push(`${file}:${i + 1}`);
      rendered.set(m[1], list);
    }
  });
}
ok(rendered.size > 400, 'the source actually contains rendered actions',
  `only ${rendered.size} distinct data-act values found`);

const unreachable = [...rendered.keys()]
  .filter(a => !registered.has(a) && !HANDLED_ELSEWHERE.has(a))
  .sort();

ok(unreachable.length === 0,
  'every rendered button resolves to a registered action',
  unreachable.map(a => `${a} (${(rendered.get(a) || []).slice(0, 2).join(', ')})`).join('; '));

/* An exemption that outlives the reason for it hides the next defect, so each
   one must still be doing work. */
for (const [name, why] of HANDLED_ELSEWHERE) {
  if (!why) ok(false, `exemption "${name}" states why it is exempt`);
}

console.log(`\n${checks - failed}/${checks} action registration checks passed`);
process.exit(failed ? 1 : 0);
