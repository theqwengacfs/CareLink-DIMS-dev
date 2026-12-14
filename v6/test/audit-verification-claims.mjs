/* The audit panel must not claim more than the check it reports.

   "Audit chain verification" told a reader: "Each entry's hash covers the
   previous entry's hash, so inserting, editing or deleting an entry breaks the
   chain at that point." The first half is true. The second is not, and it was
   tested rather than argued:

     - editing one entry with no hash repair        -> caught (broken: [3])
     - editing one entry and re-linking everything  -> ok:true, broken:[]
     - deleting the newest entry                    -> ok:true, 4 entries (was 5)

   A chain of FNV-1a links, verified from the log it is stored in, cannot detect
   truncation and cannot resist anyone who rewrites the links. That is a property
   of the check, not a defect to fix here: the hosted source signs its own
   entries with SHA-256 and verifies those. What must not happen is the browser
   check being described as something stronger than it is — in a system whose
   landing page says "SHA-256 tamper-evident audit", that sentence is load-bearing
   for whether anyone trusts the result.

   So both halves are pinned: what the verification actually detects, and that
   the panel says only that. */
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

function freshLog(n) {
  const { run } = makeCtx();
  run('DB.load(false)');
  run(`(function(){
      for (var i=0;i<${n};i++) AUDIT.append({actor:'a',action:'t.'+i,entity:'e',entityId:'1',detail:'d'+i});
    })()`);
  // The real hash function, reached rather than re-derived.
  //
  // This used to re-type the field list, which meant it silently disagreed with
  // the product the moment the scheme changed: in v6.11.69 the hash began to
  // cover before/after/meta, this helper did not, and the "a re-linked forged log
  // verifies" case failed against a log that was in fact correctly re-sealed. The
  // fault was in the helper, not the product - so it now calls the same function
  // the writer and verifier call, and cannot fall behind again.
  run(`globalThis.__calc = function(e){ return fnv1a(auditCanonical(e)); }`);
  return run;
}

/* 1. An untouched log verifies. Without this every later result is meaningless. */
{
  const run = freshLog(5);
  const v = run('AUDIT.verify()');
  ok(v.ok === true && v.entries === 5, 'an untouched log verifies',
    JSON.stringify(v));
}

/* 2. Editing an entry without repairing its hash is caught. */
{
  const run = freshLog(5);
  run(`DB.db.audit[2].detail='FORGED'`);
  const v = run('AUDIT.verify()');
  ok(v.ok === false && v.broken.includes(3), 'an edited entry is caught',
    JSON.stringify(v));
}

/* 3. Deleting the newest entry is NOT caught by a chain check. Pinned because
      the panel used to say it was, and a future reader may be tempted to
      "fix" this by asserting the opposite. */
{
  const run = freshLog(5);
  run(`DB.db.audit.pop()`);
  const v = run('AUDIT.verify()');
  ok(v.ok === true, 'a truncated log still verifies — the check cannot detect removal',
    JSON.stringify(v));
  ok(v.entries === 4, 'and it reports fewer entries than were written', JSON.stringify(v));
}

/* 4. Re-linking after an edit is not caught either. Same reason, and this is
      the one that matters: the log and its check live in the same place. */
{
  const run = freshLog(6);
  run(`(function(){
      var log=DB.db.audit, i=2;
      log[i].detail='FORGED';
      log[i].hash=__calc(log[i]);
      for(var j=i+1;j<log.length;j++){ log[j].prevHash=log[j-1].hash; log[j].hash=__calc(log[j]); }
    })()`);
  const v = run('AUDIT.verify()');
  ok(v.ok === true, 'a re-linked forged log verifies — the check cannot resist rewriting',
    JSON.stringify(v));
}

/* 5. The panel's words must match 3 and 4. */
{
  const src = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8');
  const start = src.indexOf("'verify-chain':");
  ok(start > 0, 'the verification panel exists');
  const body = src.slice(start, start + 2600);

  ok(/performed in this browser/.test(body),
    'the panel says the check runs in the browser, not at the shared source');
  ok(/cannot prove that entries were not removed/.test(body),
    'the panel does not claim deletion is detected');
  ok(/re-link/i.test(body),
    'the panel admits the links can be rewritten');
  ok(/only its verification counts/.test(body),
    'the panel names the shared source as the authority');

  /* The specific false sentence, in case somebody restores it. */
  ok(!/inserting, editing or deleting an entry breaks the chain/.test(body),
    'the old claim — that deleting breaks the chain — is gone');
}

console.log(`\n${checks - failed}/${checks} audit verification claim checks passed`);
process.exit(failed ? 1 : 0);
