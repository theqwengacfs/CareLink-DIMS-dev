/* Every icon a screen asks for has to exist.

   ic(name) resolves through `ICONS[name] || ICONS.info`, so a name that was
   never defined does not break the page — it quietly draws the "info" dot.
   Nothing fails, no console warning, and the wrong picture sits in front of a
   clinician until somebody notices by eye. Seven names were in that state:
   the arrow on "View record", the pencil on "Message Drafts", the globe on
   "Open Partnership Analytics", the play glyph on "Run test", the printer in
   the print guidance, the laptop on the sign-in panel, and the second spelling
   of "arrowright" in the statutory register.

   The check reads the registry as the page builds it and compares it with the
   names written into the source, so an icon added to a new screen cannot rely
   on the fallback without somebody seeing it here. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'src');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

const { makeCtx } = require('./dom.js');
const { run } = makeCtx();
const defined = new Set(run('Object.keys(ICONS)'));

ok(defined.size > 90, 'the icon registry loaded', `only ${defined.size} icons`);
ok(defined.has('info'), 'the fallback glyph itself exists, so the fallback cannot be undefined');

/* Only shipping modules are read: a name in orphaned source is not painted. */
const shipped = new Set(require('./modules.js'));
const used = new Map();
for (const file of [...shipped].filter(f => f.endsWith('.js'))) {
  const lines = fs.readFileSync(path.join(src, file), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const re = /\bic\(\s*['"]([A-Za-z0-9_-]+)['"]/g;
    let m;
    while ((m = re.exec(line))) {
      const list = used.get(m[1]) || [];
      if (list.length < 3) list.push(`${file}:${i + 1}`);
      used.set(m[1], list);
    }
  });
}
ok(used.size > 50, 'the source actually requests icons', `only ${used.size} names found`);

const missing = [...used.keys()].filter(n => !defined.has(n)).sort();
ok(missing.length === 0, 'every requested icon is defined',
  missing.map(n => `${n} (${used.get(n).join(', ')})`).join('; '));

/* Both spellings must draw the same arrow, or the two call sites disagree
   about the picture while both looking correct in source. */
if (defined.has('arrow-right') && defined.has('arrowright')) {
  const a = run(`ICONS['arrow-right']`), b = run('ICONS.arrowright');
  ok(a === b, 'the two spellings of the same arrow draw the same glyph');
}

/* The fallback is still legitimate for a name that is genuinely unknown at
   runtime, so it stays — but it must never be the reason a screen renders. */
ok(run(`ic('__definitely_not_an_icon__').includes(ICONS.info)`),
  'an unknown name still falls back rather than throwing');

console.log(`\n${checks - failed}/${checks} icon registry checks passed`);
process.exit(failed ? 1 : 0);
