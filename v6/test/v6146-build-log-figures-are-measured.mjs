/* Every number in the build record must match what is in the tree.

   THE DEFECT THIS EXISTS FOR. ff54cd6 bumped the version to 6.11.56 across
   fourteen files and updated this table's neighbours, but not
   `v6/docs/BUILD_LOG.md` — so `tools/audit-version.cjs` failed 1 of 23 checks on
   `main`, the version audit doing precisely the job it was written for, and
   nothing acted on the result.

   Checking the version line was the obvious repair, and it is not enough. Two
   other figures in the same table had been stale for much longer, because
   nothing ever looked at them:

     | Artefact    | LOMAMO-CareLink-DIMS-v5.0.html |  wrong by a major version
     | Test suites | 116 test files                 |  288 in the tree

   A record that is right about the one number a script checks, and wrong about
   the others beside it, is worse than no record: it teaches a reader to trust a
   table that is not being maintained. So this counts each figure from the tree.

   The rule follows the standing one: a number a reader can see is wrong teaches
   them to distrust the rest. Counting is the only way to keep them true, because
   a number typed by hand is a number that goes stale silently.

   Both directions are asserted. A check that cannot fail is decoration, so the
   comparison functions are exercised against deliberately wrong input as well as
   the real file. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

let checks = 0, failed = 0;
const ok = (name, cond, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${name}${detail ? ' | ' + detail : ''}`);
};

const buildLog = fs.readFileSync(path.join(root, 'v6/docs/BUILD_LOG.md'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/* --- measurement, shared so the self-tests below exercise the real logic ---- */

export function testFileCount(dir) {
  return fs.readdirSync(dir).filter((n) => /\.(js|mjs|cjs|py)$/.test(n)
    && fs.statSync(path.join(dir, n)).isFile()).length;
}

export function stepCount(script) {
  return script.split('&&').length;
}

/* Pull one table row's first sentence value out of the record. */
export function rowValue(text, label) {
  const m = text.match(new RegExp(`^\\|\\s*${label}\\s*\\|([^\\n]*)`, 'm'));
  return m ? m[1].trim() : null;
}

/* --- 1. the version line ---------------------------------------------------- */
{
  const row = rowValue(buildLog, 'Application');
  ok('the build record names the current version',
    !!row && row.includes(pkg.version), `${row} vs ${pkg.version}`);
}

/* --- 2. the artefact line names a file that exists -------------------------- */
{
  const row = rowValue(buildLog, 'Artefact') || '';
  const named = [...row.matchAll(/`([^`]+\.html)`/g)].map((m) => m[1]);
  ok('the build record names at least one artefact', named.length > 0, row.slice(0, 80));

  const missing = named.filter((f) => !fs.existsSync(path.join(root, f)));
  ok('every artefact the record names exists in the tree',
    missing.length === 0, 'missing: ' + missing.join(', '));

  /* The v5 artefact was named for a version that no longer exists. Rather than
     pinning a filename, assert the record does not point at a major version the
     bundles are not. */
  const declaredMajor = (pkg.version.split('.')[0]);
  const wrongMajor = named.filter((f) => /\-v(\d+)\.0\.html$/.test(f)
    && !f.includes(`-v${declaredMajor}.0.html`));
  ok('the artefact named is the current major version, not an older bundle',
    wrongMajor.length === 0, wrongMajor.join(', '));
}

/* --- 3. the test-suite count matches the tree ------------------------------ */
{
  const row = rowValue(buildLog, 'Test suites') || '';
  const claimed = Number((row.match(/(\d+)\s+test files/) || [])[1]);
  const actual = testFileCount(path.join(root, 'v6/test'));

  ok('the build record states a test-file count', Number.isFinite(claimed), row.slice(0, 80));
  ok('the test-file count matches the tree', claimed === actual,
    `record says ${claimed}, v6/test holds ${actual}`);

  const claimedSteps = Number((row.match(/(\d+)\s+steps/) || [])[1]);
  const actualSteps = stepCount(pkg.scripts['test:all'] || '');
  ok('the build record states a step count', Number.isFinite(claimedSteps), row.slice(0, 80));
  ok('the step count matches test:all', claimedSteps === actualSteps,
    `record says ${claimedSteps}, test:all has ${actualSteps}`);
}

/* --- 4. self-tests: the comparisons above must be able to fail ------------- */
{
  /* A row that claims the wrong count must be detected by the same comparison. */
  const lyingRow = rowValue('| Test suites | 1 test files in `v6/test/` |', 'Test suites');
  const claimed = Number((lyingRow.match(/(\d+)\s+test files/) || [])[1]);
  ok('a record claiming the wrong test count would be caught',
    claimed !== testFileCount(path.join(root, 'v6/test')), String(claimed));

  const lyingSteps = Number(('| Test suites | 3 steps |'.match(/(\d+)\s+steps/) || [])[1]);
  ok('a record claiming the wrong step count would be caught',
    lyingSteps !== stepCount(pkg.scripts['test:all'] || ''), String(lyingSteps));

  ok('rowValue reads a real row and returns null for a missing one',
    rowValue(buildLog, 'Application') !== null && rowValue(buildLog, 'No Such Row') === null);
}

console.log(`\n${checks - failed}/${checks} build-log figures checks passed`);
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
