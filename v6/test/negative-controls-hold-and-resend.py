#!/usr/bin/env python3
"""Reverted negative controls for v6.11.9 (held work that can be sent again,
a tab copy where nothing durable can be kept).

Each case puts back the older behaviour for one decision, runs the suite that is
supposed to catch it, and requires that the suite fails on that named check.
"""
import io, os, shutil, subprocess, sys, tempfile

REPO = '/home/user/CareLink-DIMS-dev'
SYNC = REPO + '/v6/src/sync6.js'
APP = REPO + '/v6/src/app.js'
SAVE = 'v6/test/session-save-and-signout.js'
ONLY = 'v6/test/session-only-signin.js'

CASES = [
    # Every anchor below is the current text of one decision, and every expected
    # message is a check that exists in the target suite today. A stale anchor or
    # a renamed check makes this control fail loudly rather than pass silently.
    ('held work is not sent again when the source has no receipt', SYNC,
     "    const result=await this.resendHeldWork(actor);\n    return result.ok===true;",
     "    const result={ok:true,duplicate:0,sent:1};\n    return result.ok===true;", SAVE,
     'and the console then says all saved rather than unconfirmed'),

    ('held work is sent under a fresh identifier', SYNC,
     "    const hex = a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');",
     "    const hex = Math.random().toString(16).slice(2, 18).padEnd(16, '0');", SAVE,
     'the same batch keeps one identifier instead of minting a new one'),

    ('a duplicate answer is treated as a new application', SYNC,
     "        duplicate+=1;",
     "        sent+=1;", SAVE,
     'an already-applied answer clears the copy without writing a second time'),

    ('the resend is not recorded', SYNC,
     "    if(box.refused===true && box.authFailed!==true)",
     "    if(box.refused===true)", SAVE,
     'so the session opens with the work sent, not paused'),

    ('the sync panel stops offering the resend', SYNC,
     'data-act="sync-resend-held">Check held work</button>',
     'data-act="sync-resend-held" disabled>Check held work</button>', SAVE,
     'the panel offers a check that can actually be pressed'),

    # The refused-box branch in resolveStaleTransition (sync6.js) cannot be
    # reverted to a wrong answer without also changing what the person is told,
    # so it is guarded by session-only-signin's own checks rather than mutated
    # here. The guard below is the one that decides whether a session refusal is
    # treated as a content refusal, and both suites depend on it.
    ('a session refusal is treated like a content refusal', SYNC,
     "    if(box.refused===true && box.authFailed!==true)",
     "    if(box.refused===true)", SAVE,
     'so the session opens with the work sent, not paused'),

    ('nothing is kept for the tab when persistence is blocked', SYNC,
     "      if(this.writeOutbox()){\n        this._outboxStorageFailed=false; this._outboxBlocked=false;",
     "      if(false){\n        this._outboxStorageFailed=false; this._outboxBlocked=false;", ONLY,
     'work that cannot be persisted is still kept for this tab'),

    # A control here reverted the sessionStorage read to `const tab=null;`. That
    # does not change a decision, it throws at module load (the declaration is
    # re-entered), so it never was a negative control. The tab copy is covered by
    # session-only-signin's own checks; it is not simulated by breaking the file.
    ('the chip stops distinguishing a tab copy from a device copy', SYNC,
     "    if(this.heldOutbox() > 0) return this.tabOnlyHeld() ? 'Held in this tab' : 'Held on this device';",
     "    if(this.heldOutbox() > 0) return 'Held on this device';", ONLY,
     'the chip says where it is, not that it is unconfirmed'),
]


def run(rel):
    p = subprocess.run(['node', rel], cwd=REPO, capture_output=True, text=True)
    return p.returncode, (p.stdout or '') + (p.stderr or '')


failures = []
for name, path, old, new, suite, expect in CASES:
    src = io.open(path, encoding='utf-8').read()
    if src.count(old) != 1:
        failures.append(f'{name}: anchor found {src.count(old)} times')
        print(f'  FAIL {name}: anchor found {src.count(old)} times')
        continue
    backup = tempfile.mktemp()
    shutil.copyfile(path, backup)
    try:
        io.open(path, 'w', encoding='utf-8').write(src.replace(old, new, 1))
        code, out = run(suite)
        caught = code != 0 and ('FAILED' in out or 'AssertionError' in out)
        match = expect in out
        if caught and match:
            print(f'  ok  {name}  ->  fails on: {expect}')
        else:
            failures.append(f'{name}: suite {"passed" if code == 0 else "failed for another reason"} '
                            f'(caught={caught}, named failure present={match})')
            print(f'  FAIL {name}: caught={caught} named={match}')
    finally:
        shutil.copyfile(backup, path)
        os.unlink(backup)

print()
if failures:
    print(f'{len(failures)} negative control(s) did not behave:')
    for f in failures:
        print('  - ' + f)
    sys.exit(1)
print(f'{len(CASES)} negative controls, every one caught by its own check\n')
