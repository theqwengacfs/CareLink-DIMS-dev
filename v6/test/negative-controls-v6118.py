#!/usr/bin/env python3
"""Reverted negative controls for v6.11.8.

Each case puts back the *old* behaviour for one line, runs the suite that is
supposed to catch it, and requires that the suite fails. A check that cannot
fail is not evidence.
"""
import io, os, shutil, subprocess, sys, tempfile

REPO = '/home/user/CareLink-DIMS-dev'
SYNC = REPO + '/v6/src/sync6.js'
APP = REPO + '/v6/src/app.js'
LIVE = REPO + '/v6/src/live.js'
NEW = 'v6/test/session-save-and-signout.js'
ONLY = 'v6/test/session-only-signin.js'

CASES = [
    ('settled() lies: everything counts as settled', SYNC,
     "  settled(){\n", "  settled(){ return true;\n", NEW,
     'an unsaved change removes the settled state'),

    ('sign-out forgets to save what is pending', SYNC,
     "      if(this.patches().length || (typeof APPX!=='undefined' && APPX.dirty)){\n        try{ await this.push({resumeSave:true}); }catch(_e){}",
     "      if(false){\n        try{ await this.push({resumeSave:true}); }catch(_e){}", NEW,
     'sign-out sends the outstanding change before it leaves'),

    ('sign-out forgets to confirm the held box by receipt', SYNC,
     "        try{ await this.attemptOutbox(actor); }catch(_e){}",
     "        try{ void 0; }catch(_e){}", NEW,
     'the receipt confirms the work that did land'),

    ('sign-out claims saved while work is held', SYNC,
     "    out.ok = !out.pending && !out.held && !out.unconfirmed;",
     "    out.ok = !out.pending;", NEW,
     'an unconfirmable change is reported as unsaved, not as saved'),

    ('a confirmed receipt leaves the review flag open', SYNC,
     "      this.clearTransitionReview();\n      /* Connected, not merely \"ok\"",
     "      /* Connected, not merely \"ok\"", NEW,
     'and the held box is emptied, so the next session is clean'),

    ('sign-in stops checking its own box before deciding', SYNC,
     "      if(!wasResume && this.heldOutbox()>0){",
     "      if(false){", NEW,
     'signing in then checks that box before it decides anything'),

    ('the tick stops reconciling a leftover box', SYNC,
     "      if(this.heldOutbox()>0 && this.reconcileDue() && this.boxBelongsToCurrentAccount()){",
     "      if(false){", NEW,
     'the next tick asks the shared source about it'),

    # Two guards stand between another account and this one's held work - the
    # tick's ownership test and the receipt lookup's own check. Reverting one
    # at a time changes nothing, which is the point; reverting both must be
    # caught.
    ('any account may be sent after any held box', SYNC,
     ("    const ownedByCurrentUser = Boolean(currentUser && box.username && box.username === currentUser);",
      "    return String(box.username).toLowerCase()===String(who).toLowerCase();"),
     ("    const ownedByCurrentUser = true;",
      "    return true;"), NEW,
     "another account is never sent after this one's held work"),

    ('the sign-out button leaves without saving', APP,
     "    const settled=await settleThenLeave();\n    if(!settled.ok){ unsavedSignOutPanel(settled); return; }\n    await completeSignOut();",
     "    await completeSignOut();", NEW,
     'the panel names the unsaved work'),

    ('an inactivity sign-out stops saving first', APP,
     "    if(reason==='inactivity' && AUTH.online && typeof SYNC!=='undefined' && typeof SYNC.settleBeforeLeaving==='function'){",
     "    if(false){", NEW,
     'an inactivity sign-out saves the session before ending it'),

    ('leaving anyway is not recorded', APP,
     "action:'auth.logout_unsaved'", "action:'auth.logout'", NEW,
     'leaving deliberately is recorded'),

    ('the live chip stops reporting a settled session', LIVE,
     "    if(typeof SYNC!=='undefined' && typeof SYNC.settled==='function' && SYNC.settled()) return 'Live · all saved';",
     "    if(false) return 'Live · all saved';", NEW,
     'the live chip says the same thing'),

    ('a page-only browser never says the work was saved', SYNC,
     "      : this.settled() ? 'Saved · this page only' : 'Session-only saving';",
     "      : 'Session-only saving';", ONLY,
     'the chip says the work is saved'),
]


def run(rel):
    p = subprocess.run(['node', rel], cwd=REPO, capture_output=True, text=True)
    return p.returncode, (p.stdout or '') + (p.stderr or '')


failures = []
for name, path, old, new, suite, expect in CASES:
    olds = old if isinstance(old, tuple) else (old,)
    news = new if isinstance(new, tuple) else (new,)
    src = io.open(path, encoding='utf-8').read()
    bad = [(o, src.count(o)) for o in olds if src.count(o) != 1]
    if bad:
        failures.append(f'{name}: anchor found {bad}')
        continue
    for o, n in zip(olds, news):
        src = src.replace(o, n, 1)
    backup = tempfile.mktemp()
    shutil.copyfile(path, backup)
    try:
        io.open(path, 'w', encoding='utf-8').write(src)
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
