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
     "  settled(){ return this.state==='connected' && this.noOutstandingWork(); },",
     "  settled(){ return true; },", NEW,
     'an unsaved change removes the settled state'),

    ('sign-out forgets to save what is pending', SYNC,
     "        try{ await this.push({resumeSave:true}); }catch(_e){}\n      }\n    })();",
     "        try{ void 0; }catch(_e){}\n      }\n    })();", NEW,
     'sign-out sends the outstanding change before it leaves'),

    ('sign-out forgets to confirm the held box by receipt', SYNC,
     "        try{ await this.attemptOutbox(actor); }catch(_e){}",
     "        try{ void 0; }catch(_e){}", NEW,
     'the receipt confirms the work that did land'),

    # `out.ok` is downstream of settled(); changing that one assignment cannot
    # change what the console claims, because the claim is gated earlier. The
    # held-box refusal is guarded by the suite's own 4a2 block instead of by a
    # mutation that would never make anything fail.
    # The review flag is now cleared inside the branches that establish the save,
    # not once from `out.ok`, so reverting that single line changes no decision.
    # The flag is still guarded by the suite's own checks (the journey, the
    # expiry and the resume) rather than by a mutation that cannot fail.
    ('sign-in stops checking its own box before deciding', SYNC,
     "      if(!wasResume && this.heldOutbox()>0){",
     "      if(false){", NEW,
     'signing in then checks that box before it decides anything'),

    ('the tick stops reconciling a leftover box', SYNC,
     "      if(this.heldOutbox()>0 && this.reconcileDue() && this.boxBelongsToCurrentAccount()){",
     "      if(false){", NEW,
     'the next tick asks the shared source about it'),

    # Two guards stand between another account and this one's held work: the
    # ownership test in the pending-action lookup and the one in the recovery
    # itself. Reverting one alone changes nothing, which is the point; reverting
    # both must be caught.
    ('any account may be sent after any held box', SYNC,
     ("    if(!who || !whoId || !box.username || String(box.username).toLowerCase()!==String(who).toLowerCase() ||\n       (actor && String(actor).toLowerCase()!==String(who).toLowerCase()) || (box.ownerId && box.ownerId!==whoId))",
      "       String(box.username).toLowerCase()!==String(this._acting.username||'').toLowerCase() ||\n       (box.ownerId && box.ownerId!==this._acting.id)) return null;"),
     ("    if(false && (!who || !whoId || !box.username || String(box.username).toLowerCase()!==String(who).toLowerCase() ||\n       (actor && String(actor).toLowerCase()!==String(who).toLowerCase()) || (box.ownerId && box.ownerId!==whoId)))",
      "       String(box.username).toLowerCase()!==String(this._acting.username||'').toLowerCase() ||\n       (box.ownerId && box.ownerId!==this._acting.id)) return null;"),
     NEW,
     "another account is not sent after this one's held work"),

    ('the sign-out button leaves without saving', APP,
     "    const settled=await settleThenLeave();\n    if(!settled.ok){\n      if(settled.reason==='form_open') return toast('Finish the open form',settled.message,'warn');\n      unsavedSignOutPanel(settled); return;\n    }\n    await completeSignOut();",
     "    await completeSignOut();", NEW,
     'the panel says the outcome is unconfirmed and offers no unsafe override'),

    ('an inactivity sign-out stops saving first', APP,
     "    if(reason==='inactivity' && AUTH.online && typeof SYNC!=='undefined'){",
     "    if(false){", NEW,
     'an inactivity sign-out saves the session before ending it'),

    ('the live chip stops reporting a settled session', LIVE,
     "    if(typeof SYNC!=='undefined' && typeof SYNC.settled==='function' && SYNC.settled()) return 'Live · all saved';",
     "    if(false) return 'Live · all saved';", NEW,
     'the live chip says the same thing'),

    ('a page-only browser never says the work was saved', SYNC,
     "      : this.settled() ? 'Online · saved (no device copy)' : 'Session-only saving';",
     "      : 'Session-only saving';", ONLY,
     'the exact receipt clears the held copy and the chip reports the lack of a device copy'),
    # storage_unreadable had no assertion at all: the reason appears once in the
    # source and no test ever produced it, so collapsing an unreadable box into
    # "there are changes" passed everything. Both halves are now controlled.
    ('an unreadable box is folded into ordinary pending work', SYNC,
     "const storageUncertain=(readStatus!=='absent' && readStatus!=='nopersist') || this._outboxStorageFailed || this._outboxBlocked;",
     "const storageUncertain=false;", NEW,
     'signing out refuses to call it saved'),
    ('a save is claimed over a box that could not be read', SYNC,
     "out.ok = !out.pending && !out.held && !out.unconfirmed && !storageUncertain && !busy && !externalAction && !formPending && !this.transitionReviewPending();",
     "out.ok = !out.pending && !out.held && !out.unconfirmed && !busy && !externalAction && !formPending && !this.transitionReviewPending();", NEW,
     'signing out refuses to call it saved'),

    # The form refusal is doubled - an early return and the reason chain both
    # stop it - so only removing both is observable. This control removes both,
    # which is the shortest edit that can actually lose the protection.
    ('nothing refuses a sign-out over an open form', SYNC,
     "    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){\n      out.ok=false; out.reason='form_open'; out.message='An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'; return out;\n    }\n",
     "", NEW,
     'an open form stops the sign-out claiming the work is saved'),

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
