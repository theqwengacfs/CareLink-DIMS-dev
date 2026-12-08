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
    ('held work is not sent again when the source has no receipt', SYNC,
     "    const resent=await this.resendHeldWork(actor);\n    return resent.ok === true;",
     "    const resent={ok:false};\n    return resent.ok === true;", SAVE,
     'work the shared source has no receipt for is sent again'),

    ('held work is sent under a fresh identifier', SYNC,
     "      const opId=ids[i/chunk] || ids[ids.length-1];",
     "      const opId=this._writeIdFor(slice, i/chunk);", SAVE,
     'and it is sent under the identifier it was first written with'),

    ('a duplicate answer is treated as a new application', SYNC,
     "      if(body.duplicate===true){ duplicate+=1; continue; }",
     "      if(body.duplicate===true){ sent+=1; continue; }", SAVE,
     'a repeat of a write that did land is answered, not applied twice'),

    ('the resend is not recorded', APP,
     "action: r.ok ? 'sync.held_resent' : 'sync.held_resend_failed',",
     "action: r.ok ? 'sync.held_sent' : 'sync.held_resend_failed',", SAVE,
     'and it is recorded in the audit trail'),

    ('the sync panel stops offering the resend', SYNC,
     '<button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-resend-held">Send held work again</button>',
     '', SAVE,
     'and that button says what it does'),

    ('an ended session is recorded as a content refusal', SYNC,
     "      try{ if(url !== 'api/auth/logout') this.holdWork(true, null, true); }catch(_e){}",
     "      try{ if(url !== 'api/auth/logout') this.holdWork(true); }catch(_e){}", SAVE,
     'and the box records that the session ended'),

    ('a session refusal is treated like a content refusal', SYNC,
     "    if(box.refused === true && ownedByCurrentUser && box.authFailed !== true){",
     "    if(box.refused === true && ownedByCurrentUser){", SAVE,
     'signing in sends it and accepts the session'),

    ('nothing is kept for the tab when persistence is blocked', SYNC,
     "      if(this.writeOutbox()){\n        this._outboxStorageFailed=false; this._outboxBlocked=false;",
     "      if(false){\n        this._outboxStorageFailed=false; this._outboxBlocked=false;", ONLY,
     'work that cannot be persisted is still kept for this tab'),

    ('a reload cannot find the tab copy', SYNC,
     "      let tab=null;\n      try{ tab=sessionStorage.getItem(SYNC_OUTBOX_KEY); }catch(_e){ tab=null; }\n      if(tab != null) return this.parseOutbox(tab);",
     "      let tab=null;\n      if(tab != null) return this.parseOutbox(tab);", ONLY,
     'work that cannot be persisted is still kept for this tab'),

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
