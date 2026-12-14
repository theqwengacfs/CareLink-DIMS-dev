/* What a user downloads is `public/carelink-v6.html`, and it is not built from
   anything the unit suites load. It is a plain concatenation of v6/src/*.js in
   the order tools/sync-lovable.mjs declares, and Vercel rebuilds it during
   `prebuild` on every deploy. Two separate failures follow from that:

     1. A commit that edits v6/src but does not re-run the builder leaves the
        committed bundle behind the source. Vercel would still serve the fresh
        one, but the repository, GitHub Pages and any artefact cut from the
        commit would all ship the old code - and nothing noticed.

     2. Worse, the *diagnosis* is easy to get wrong. The bundle cannot contain
        server-only strings such as `care_note_immutable` or
        `pdca_discussion_not_reviewed`; those live in api/index.js and travel
        over the wire. Grepping the built file for them returns zero whether it
        is fresh or a year old, so a zero result proves nothing either way.
        That exact grep was read as evidence of a stale deploy, and it took a
        full rebuild-and-diff to disprove. A check that answers the real
        question - is the committed file what the source produces - is worth
        having, because the wrong question is so convincing.

   The comparison runs the real builder, with fs.writeFileSync replaced by a
   capture, so nothing on disk is touched and no committed file is trusted:
   both sides of the diff come from source. The build timestamp is the only
   difference a rebuild is allowed to produce. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCareLinkBundle } from '../../tools/sync-lovable.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let checks = 0;
const ok = (name, cond, detail) => {
  checks++;
  if (!cond) throw new Error(name + (detail ? ` — ${detail}` : ''));
  console.log('  ok  ' + name);
};

const ARTEFACTS = [
  'public/carelink-v6.html',
  'v6/LOMAMO-CareLink-DIMS-v6.0.html',
  'api/official-structure.mjs',
];

/* The stamp is the time of the build, so it cannot be part of the comparison.
   It is normalised in both a script assignment and the closing HTML comment,
   and `stampSeen` records that there was something to normalise - otherwise a
   refactor that removed the stamp entirely would silently make this test pass
   by comparing two identical strings. */
let stampSeen = false;
const normalise = (text) =>
  String(text)
    .replace(/BUILD_STAMP = "[^"]*"/, () => { stampSeen = true; return 'BUILD_STAMP = ""'; })
    .replace(/<!-- Build [^>]*-->/, () => { stampSeen = true; return '<!-- Build -->'; });

function capturedBuild() {
  const realWrite = fs.writeFileSync;
  const written = new Map();
  /* Capture only. Delegating to the real writer here would restamp the two
     committed artefacts every time the suite ran, so a clean tree would go
     dirty just from running tests - and the comparison would then be against
     the file the test itself had just rewritten. */
  fs.writeFileSync = (target, data) => {
    written.set(path.resolve(String(target)), String(data));
  };
  try {
    const result = buildCareLinkBundle();
    return { written, result };
  } finally {
    fs.writeFileSync = realWrite;
  }
}

/* Byte-for-byte equality after normalising the stamp, reported at the first
   line that actually differs - "the file is 6 MB and it differs" is not an
   answer anybody can act on. */
function firstDifference(label, committed, generated) {
  if (normalise(committed) === normalise(generated)) return null;
  const a = normalise(committed).split('\n');
  const b = normalise(generated).split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return `${label}: line ${i + 1}\n      committed: ${JSON.stringify((a[i] ?? '<absent>').slice(0, 160))}\n      generated: ${JSON.stringify((b[i] ?? '<absent>').slice(0, 160))}`;
    }
  }
  return `${label}: differs only in length`;
}

console.log('built bundle matches the source it is built from');

const { written, result } = capturedBuild();

ok('the builder reports the artefact it produced', !!result && result.bytes > 0, JSON.stringify(result));

/* Without this, a rename or a moved output path would make every check below
   compare two files that are no longer the shipped one. */
for (const rel of ARTEFACTS) {
  ok(`the builder writes ${rel}`, written.has(path.resolve(ROOT, rel)),
    `wrote: ${[...written.keys()].map((p) => path.relative(ROOT, p)).join(', ') || '(nothing)'}`);
}

/* The check this file exists for. Only the timestamp may differ. */
for (const rel of ARTEFACTS) {
  const abs = path.resolve(ROOT, rel);
  const generated = written.get(abs);
  if (!generated) continue;
  const committed = fs.readFileSync(abs, 'utf8');
  const diff = firstDifference(rel, committed, generated);
  ok(`${rel} is what the current source produces`, diff === null,
    diff ? `${diff}\n      Rebuild with: node tools/sync-lovable.mjs` : '');
}

ok('the build stamp was actually present to normalise', stampSeen);

/* A version bump that misses the bundle is invisible to every other suite: the
   source constant is right, the address bar reads right in dev, and the
   deployed file says the old number. */
const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const bundle = written.get(path.resolve(ROOT, 'public/carelink-v6.html')) || '';
ok(`the served bundle carries the package version (${pkgVersion})`,
  bundle.includes(pkgVersion), 'bumped package.json without rebuilding the bundle');

/* Guard against the comparison passing over an empty build. */
ok('the generated bundle is not truncated', bundle.length > 5_000_000,
  `${bundle.length} bytes`);

/* And the mirror of the mistake described at the top: these are refused by the
   server, so their absence from the client bundle is correct and must not be
   "fixed" by copying them in. */
const SERVER_ONLY_CODES = [
  'care_note_immutable',
  'pdca_discussion_not_reviewed',
  'care_incident_closure_denied',
  'work_plan_owner_denied',
  'meeting_manager_required',
];
const apiSource = fs.readFileSync(path.join(ROOT, 'api', 'index.js'), 'utf8');
for (const code of SERVER_ONLY_CODES) {
  ok(`${code} is enforced in api/index.js`, apiSource.includes(code),
    'the rule this code belongs to is no longer in the server');
}

console.log(`\n${checks} checks passed`);
