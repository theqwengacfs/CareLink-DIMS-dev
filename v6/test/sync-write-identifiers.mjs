/* A held save must be confirmable rather than resent.

   When a push's response is lost, the browser holds the work and later asks the
   host whether it arrived. That question is answered by identifier, so the
   identifier has to be reproducible from the same patches and revision on every
   attempt — otherwise a save that did arrive can be neither confirmed nor
   safely resent, and the honest fallback is at-least-once delivery of clinical
   work.

   _writeIdFor() builds it from `rev`, the chunk index, and a synchronous
   digest of the chunk body. All four call sites currently agree on a chunk of
   1200. If they drift, the retry computes identifiers for different slices than
   the push sent, no receipt can match, and nothing in the system would report
   it: the work would simply stay held forever. That is what these checks pin. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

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
const { run } = makeCtx();
run('DB.load(false)');
run('SYNC.rev = 41');

const id = (slice, index) => run(`SYNC._writeIdFor(${JSON.stringify(slice)}, ${index})`);
const PATCHES = [
  { c: 'patients', id: 'p-1', f: 'name', v: 'Amina O' },
  { c: 'visits', id: 'v-1', f: 'outcome', v: 'seen' },
];

/* ---- reproducibility ----------------------------------------------------- */

const first = id(PATCHES, 0);
const again = id(PATCHES, 0);
ok(first === again, 'the same chunk and index give the same identifier', `${first} vs ${again}`);
ok(/^op-41-0-[0-9a-f]{16}$/.test(first), 'the identifier is shaped as reported', first);
ok(first.length <= 100, 'it fits the identifier budget', `${first.length} chars`);

/* A different chunk must not collide with it, or two saves could share a receipt. */
const otherIndex = id(PATCHES, 1);
ok(first !== otherIndex, 'a different chunk index gives a different identifier', otherIndex);

const changed = id([{ ...PATCHES[0], v: 'Amina Otieno' }, PATCHES[1]], 0);
ok(first !== changed, 'changing one value gives a different identifier', changed);

const reordered = id([PATCHES[1], PATCHES[0]], 0);
ok(first !== reordered, 'reordering the same patches gives a different identifier', reordered);

/* Moving the revision must change it: the same edit applied to a later revision
   is a different operation, and confirming the earlier one would be wrong. */
run('SYNC.rev = 42');
const nextRev = id(PATCHES, 0);
ok(nextRev !== first, 'the same chunk at a different revision is a different operation', nextRev);
ok(/^op-42-0-/.test(nextRev), 'and the revision is visible in it', nextRev);
/* The prefix carries the revision for a human reader; the digest has to carry
   it too, or two revisions produce the same identifier behind different
   prefixes and a receipt for one can confirm the other. Comparing the digest
   alone is what tests that, and the first version of this check missed it. */
const digestOf = (x) => x.split('-').slice(3).join('-');
ok(digestOf(first) !== digestOf(nextRev),
  'the digest itself — not just the prefix — changes with the revision',
  `${digestOf(first)} vs ${digestOf(nextRev)}`);
run('SYNC.rev = 41');

/* An empty chunk still has an identifier rather than throwing. */
const empty = id([], 0);
ok(/^op-41-0-/.test(empty), 'an empty chunk still produces an identifier', empty);

/* ---- the one thing that must not drift ---------------------------------- */

{
  const src = fs.readFileSync(path.join(here, '..', 'src', 'sync6.js'), 'utf8');
  const sizes = [...src.matchAll(/const chunk\s*=\s*(\d+)/g)].map(m => Number(m[1]));
  ok(sizes.length >= 3, 'the chunk size is declared where the code chunks',
    `${sizes.length} declaration(s) found — has the shape changed?`);
  const distinct = [...new Set(sizes)];
  ok(distinct.length === 1,
    'every chunk size in the sync client is the same number',
    `found ${distinct.join(', ')} — a retry would compute identifiers for different slices than the push sent, and the work would stay held forever with nothing reporting it`);
  ok(distinct[0] === 1200, 'the chunk size is the reviewed value', String(distinct[0]));
}

console.log(`\n${checks - failed}/${checks} sync write identifier checks passed`);
process.exit(failed ? 1 : 0);
