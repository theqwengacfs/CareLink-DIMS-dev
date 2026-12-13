/* A deployment id in a live-status document goes stale by itself.

   The rule, narrowed until it is true: a document that *claims to be current*
   may name the merge commit, and may discuss a deployment id in prose, but must
   not present a `dpl_…` id as the production deployment serving `main` today.

   Why it must be narrowed. The first draft of this check walked every markdown
   file and reported five more hits — `SYSTEM-AUDIT-ONE-SYSTEM.md` recording the
   deployment a merge produced, `OPEN-ITEMS-AT-v6.11.16.md` recording the
   position at a past version, and so on. Those are **evidence logs**. An
   evidence log that drops the id it observed has destroyed its own receipt, and
   that is a worse defect than a stale number: the whole point of recording what
   was deployed at `b36cb38` is that the id was read at the time. So the rule
   applies to documents carrying a freshness marker ("Last verified:", "Deployed
   through") — the ones a reader takes as today's answer.

   This is also why the check is not a regex sweep with a whitelist. A whitelist
   of files that "may pin ids" would be the list of files somebody remembered;
   the marker is written by the document itself, so a new status doc is covered
   the day it is created.

   Both directions are asserted, because a detector that cannot fire is
   decoration:
     - a freshness doc that pins an id as current  -> must FAIL
     - a freshness doc that discusses ids in prose -> must PASS
     - an evidence log that records an id it read  -> must PASS */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

function docFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) { docFiles(full, out); continue; }
    if (/\.(md|txt)$/i.test(name.name)) out.push(full);
  }
  return out;
}

/* A "freshness document" is one that tells the reader where things stand now. */
export const CURRENCY_MARKER = /Last verified:|Deployed through|\*\*Status:\*\*/;

/* A line is exempt only if it says, on that line, that the id is stale or that
   ids are not pinned. Deliberately narrow: an exemption has to be written down,
   because silence is not an exemption. */
const EXEMPT = /superseded|not pinned|deliberately not|goes stale|belongs to one build|was `dpl_|do not pin/i;

const DPL_ID = /dpl_[A-Za-z0-9]{8,}/;

export function findPinnedDeployments(text) {
  return text.split(/\r?\n/).reduce((hits, line, i) => {
    if (DPL_ID.test(line) && !EXEMPT.test(line)) hits.push({ line: i + 1, text: line.trim() });
    return hits;
  }, []);
}

/* 1. Every freshness document is clean. */
{
  const files = docFiles(path.join(root, 'docs'));
  const currency = files.filter((f) => CURRENCY_MARKER.test(fs.readFileSync(f, 'utf8')));

  ok(files.length > 20, 'the walk found the documents', `found ${files.length}`);
  ok(currency.length >= 2, 'the walk found freshness documents',
    `found ${currency.length}: ${currency.map((f) => path.basename(f)).join(', ')}`);

  const offenders = [];
  for (const f of currency) {
    for (const hit of findPinnedDeployments(fs.readFileSync(f, 'utf8'))) {
      offenders.push(`${path.relative(root, f)}:${hit.line}  ${hit.text.slice(0, 90)}`);
    }
  }
  ok(offenders.length === 0, 'no freshness document presents a deployment id as current',
    `\n  ${offenders.join('\n  ')}`);
}

/* 2. The detector fires on a status line that pins an id. Without this, check 1
      passing means only that the regex is wrong. */
{
  const bad = '| deployment | `dpl_EjQD2kchpoqBYL5Pqf8yA4jkpph8` — READY / PROMOTED |';
  ok(findPinnedDeployments(bad).length === 1,
    'the detector fires on a pinned deployment id');
}

/* 3. The detector stays quiet on a line that marks the id stale. A check that
      fails on valid prose is worse than one that cannot fail. */
{
  const good = [
    '| deployment | the production build for `2f39fd8` — was `dpl_EjQD2k…`, **superseded by any later commit** |',
    'The deployment id is deliberately not pinned.',
    'Read the Vercel dashboard for whichever deployment is PROMOTED.'
  ].join('\n');
  ok(findPinnedDeployments(good).length === 0,
    'the detector does not fire on prose that marks the id stale');
}

/* 4. The exemption has to be on the line. A marker three lines away does not
      rescue a pinned line — otherwise any doc mentioning "superseded" anywhere
      becomes exempt for free. */
{
  const sneaky = 'Some text.\n| deployment | `dpl_EjQD2kchpoqBYL5Pqf8yA4jkpph8` |\nThis is superseded.';
  ok(findPinnedDeployments(sneaky).length === 1,
    'an exemption elsewhere in the file does not excuse a pinned line');
}

/* 5. Evidence logs keep their ids. This is the direction that makes the rule
      safe: a recorded observation must not be deleted to satisfy a check. */
{
  const evidence = fs.readFileSync(
    path.join(root, 'docs/audit/SYSTEM-AUDIT-ONE-SYSTEM.md'), 'utf8');
  const ids = evidence.match(/dpl_[A-Za-z0-9]{8,}/g) || [];
  ok(ids.length > 0, 'an evidence log still records the deployment it observed',
    `found ${ids.length} ids`);

  const currency = CURRENCY_MARKER.test(evidence);
  ok(!currency, 'that evidence log does not claim to be a freshness document',
    'it would otherwise be required to drop its own receipt');
}

/* 6. The durable references survive the removal. Dropping the id must not have
      dropped the things that let a reader identify the build. */
{
  const a4 = fs.readFileSync(path.join(root, 'docs/audit/A4-SMALL-COUNT-DISCLOSURE.md'), 'utf8');
  ok(/2f39fd8/.test(a4), 'the A4 record still names the merge commit');
  ok(/6\.11\.55/.test(a4), 'the A4 record still names the version');
  ok(/goes stale|invalidates any id|not pinned/i.test(a4),
    'the A4 record explains why the id is not pinned');

  const pending = fs.readFileSync(path.join(root, 'docs/PENDING-ON-YOUR-SIDE.md'), 'utf8');
  ok(/2f39fd8/.test(pending), 'the pending list still names the merge commit');
  ok(/goes stale|not pinned/i.test(pending),
    'the pending list explains why the id is not pinned');
}

console.log(`\n${checks - failed}/${checks} docs-pin-commits-not-deployments checks passed`);
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
