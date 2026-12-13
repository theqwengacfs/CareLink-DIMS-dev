/* ============================================================================
   no-conflict-markers.js

   Two shipped bundles were committed with Git conflict markers still in them.

   `public/carelink-v6.html` and `v6/LOMAMO-CareLink-DIMS-v6.0.html` are
   generated artefacts that are also committed, because people download them
   directly and the offline kit carries one. On main they contained:

       window.LOGO = "data:image/png;base64,...";
       <<<<<<< HEAD
       window.BUILD_STAMP = "2026-12-13 07:21";
       =======
       window.BUILD_STAMP = "2026-12-13 07:12";
       >>>>>>> ce7c853798780b9973a5ca7fd128248d58c95115
       </script>

   That is inside a <script> block, so it is not cosmetic: `<<<<<<< HEAD` is a
   JavaScript syntax error, and every statement after it in that block dies with
   it. The 6 occurrences across the two files broke the embedded-asset block and
   the build-stamp block.

   Production did not show it, and that is the reason this went unnoticed.
   `npm run prebuild` regenerates both files before the Vercel build, so the
   deployed site is built from `v6/src` and never serves the committed copy. The
   damage was limited to the artefacts a person downloads: the standalone
   `LOMAMO-CareLink-DIMS-v6.0.html`, the offline kit, and anyone who fetches the
   file from the repository. "It works on the deployment" is not the same claim
   as "the artefact is valid", and the two had quietly diverged.

   The check is deliberately dumb and runs over every file that can be served or
   downloaded as HTML, whether committed or regenerated. It fails on a marker in
   any of them, and it also asserts the two bundles agree on the build stamp, so
   a half-merged pair cannot pass by having one side clean.
   ============================================================================ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
let passed = 0, failed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { failed += 1; console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

/* Every file a person can receive as HTML.

   The first four are tracked in this repository. The two `offline-kit` paths were
   listed when this suite was written and were never in the repository at all -
   `git log --all` shows no commit that ever contained them. A missing file was
   reported as a failure, which would have blocked the gate for a file that does
   not exist. They are kept here as optional: checked if present, silently skipped
   if not, because a kit may be assembled outside this tree. What must never happen
   is a file that exists and is broken going unchecked. */
const REQUIRED = [
  'public/carelink-v6.html',
  'v6/LOMAMO-CareLink-DIMS-v6.0.html',
  'index.html',
  'public/index.html',
];
const IF_PRESENT = [
  'v6/offline-kit/LOMAMO-CareLink-DIMS-v6.0.html',
  'v6/offline-kit/lovable/index.html',
];

const MARKERS = [
  { label: '<<<<<<< (ours)', re: /^<{7}(\s|$)/m },
  { label: '>>>>>>> (theirs)', re: /^>{7}(\s|$)/m },
  { label: '======= (divider)', re: /^={7}$/m },
  { label: '||||||| (base)', re: /^\|{7}(\s|$)/m },
];

console.log('\nNo served or downloadable file carries a merge conflict\n');

for (const rel of REQUIRED) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) { ok(`${rel} exists`, false, 'a tracked file is missing entirely'); continue; }
  const text = fs.readFileSync(abs, 'utf8');
  const found = MARKERS.filter(m => m.re.test(text)).map(m => m.label);
  ok(`${rel} is free of conflict markers`, found.length === 0,
    found.length ? `found ${found.join(', ')}` : '');
}

for (const rel of IF_PRESENT) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) { console.log(`  --  ${rel} not present in this tree, skipped`); continue; }
  const text = fs.readFileSync(abs, 'utf8');
  const found = MARKERS.filter(m => m.re.test(text)).map(m => m.label);
  ok(`${rel} is free of conflict markers`, found.length === 0,
    found.length ? `found ${found.join(', ')}` : '');
}

console.log('\nA conflict marker is not merely untidy where it lands in script\n');

/* The reason this matters is the syntax error, so that is asserted directly
   rather than inferred from the text scan above. */
{
  const bundles = ['public/carelink-v6.html', 'v6/LOMAMO-CareLink-DIMS-v6.0.html'];
  for (const rel of bundles) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    /* Every <script> block with markers is a block the browser will discard. */
    const blocks = text.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
    const broken = blocks.filter(b => /^<{7}(\s|$)/m.test(b));
    ok(`${rel} has no <script> block containing a marker`, broken.length === 0,
      `${broken.length} script block(s) would throw a SyntaxError`);
  }
}

console.log('\nThe two generated bundles are the same release\n');

/* If one half of a merge is regenerated and the other is not, the pair disagrees
   about which build it is while both look plausible. */
{
  const read = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return null;
    const m = fs.readFileSync(abs, 'utf8').match(/BUILD_STAMP\s*=\s*"([^"]+)"/);
    return m ? m[1] : null;
  };
  const a = read('public/carelink-v6.html');
  const b = read('v6/LOMAMO-CareLink-DIMS-v6.0.html');
  ok('both bundles carry a build stamp', Boolean(a) && Boolean(b), `public=${a} standalone=${b}`);
  if (a && b) {
    ok('both bundles carry the same build stamp', a === b, `public=${a} standalone=${b}`);
  }
}

console.log(`\n${passed}/${passed + failed} conflict-marker checks passed\n`);
process.exit(failed ? 1 : 0);
