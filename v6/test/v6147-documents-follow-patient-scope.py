#!/usr/bin/env python3
"""
test/v6147-documents-follow-patient-scope.py

The second half of issue #173: a document belongs to a patient, and who may read
it is that patient's scope - not the reader's appetite, and not the uploader.

WHAT WAS WRONG

#173's first half (fixed in #195) established that a session is not an authority:
/api/files and /api/files/<id> required the `patient.list` capability that
COLLECTION_CAPS already declared. That was necessary and it was not sufficient.

`patient.list` means "may open the register". It does not mean "may open every
patient in it". A reader whose role scope is one county holds `patient.list`
legitimately, and before this suite they could list every document in the
installation - including the `patient` column - and download any of them by id.
The register was gated; the records inside it were not.

WHAT IS ASSERTED

Scope itself, in both directions and for each kind of role scope the client's
RBAC.patientVisible() distinguishes:

  county     sees its own county, not another
  areas      sees its areas, not another area
  assigned   sees only requests assigned to them
  global     sees everything
  shared     sees only what an authorised dossier explicitly shared
  delegation sees a handed-over area inside its window, not outside it
  unknown-id an upload against a patient not in the register stays with its
             uploader, so a mistyped id cannot bury a document forever

and the audit: a download that succeeds writes a `file.read` entry naming the
document and the patient, and a download that is refused writes none - because a
chain that records only successes cannot show an attempt.

BOTH DIRECTIONS, ALWAYS. A scope check that refuses everybody passes half of
these checks; a scope check that permits everybody passes the other half. Every
kind of scope is tested for the record it must show *and* the record it must not.

    python3 test/v6147-documents-follow-patient-scope.py
"""
import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402  - the module the routes call, not a copy of its rules

results = []


def check(name, cond, detail=""):
    results.append((bool(cond), name, detail))


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = {"t": ""}


def call(path, method="GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if TOKEN["t"]:
        req.add_header("X-CareLink-Session", TOKEN["t"])
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            raw = r.read()
            try:
                return r.status, json.loads(raw.decode())
            except Exception:
                return r.status, {"_raw": raw}
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}


def login(username, password="ScopeFixture123!"):
    st, body = call("/api/auth/login", "POST", {"username": username, "password": password})
    return body.get("token", "") if st == 200 else ""


def upload(name, patient):
    st, body = call("/api/files", "POST", {
        "name": name, "mime": "application/pdf",
        "data": base64.b64encode(("payload for " + name).encode()).decode(),
        "patient": patient, "kind": "clinical", "retention": "clinical",
        "note": "scope fixture"})
    return st, body.get("id", "")


def download(fid):
    req = urllib.request.Request(BASE + "/api/files/" + fid)
    req.add_header("X-CareLink-Session", TOKEN["t"])
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


# ---------------------------------------------------------------- the fixture
#
# Roles are real: the scope objects below are the shapes v6/src/data.js gives its
# own roles (county/areas) plus the two record rules the client distinguishes
# (assigned/shared) and the global seat that must not be narrowed by geography.
USERS = [
    {"id": "u-admin", "username": "admin", "name": "Admin", "roleId": "chief", "countyId": "kisumu"},
    {"id": "u-county", "username": "county.kisumu", "name": "Kisumu Officer", "roleId": "county_scope", "countyId": "kisumu"},
    {"id": "u-area", "username": "area.nyalenda", "name": "Nyalenda Officer", "roleId": "area_scope",
     "countyId": "kisumu", "areaIds": ["nyalenda"]},
    {"id": "u-assigned", "username": "chw.assigned", "name": "Assigned CHW", "roleId": "assigned_scope",
     "countyId": "kisumu", "areaIds": []},
    {"id": "u-global", "username": "national.reader", "name": "National Reader", "roleId": "global_scope",
     "countyId": "kisumu", "areaIds": []},
    {"id": "u-shared", "username": "intl.reader", "name": "International Seat", "roleId": "shared_scope",
     "countyId": "kisumu", "areaIds": []},
    {"id": "u-relief", "username": "reliever", "name": "Reliever", "roleId": "area_scope",
     "countyId": "kisumu", "areaIds": []},
]

ROLES = [
    {"id": "chief", "name": "Chief", "scope": {"geo": "global", "crossCounty": True},
     "perms": ["patient.list", "patient.view"]},
    {"id": "county_scope", "name": "County", "scope": {"geo": "county", "records": "county"},
     "perms": ["patient.list", "patient.view"]},
    {"id": "area_scope", "name": "Area", "scope": {"geo": "areas", "records": "areas"},
     "perms": ["patient.list", "patient.view"]},
    {"id": "assigned_scope", "name": "Assigned", "scope": {"geo": "areas", "records": "assigned"},
     "perms": ["patient.list", "patient.view"]},
    {"id": "global_scope", "name": "National", "scope": {"geo": "global", "crossCounty": True},
     "perms": ["patient.list", "patient.view"]},
    {"id": "shared_scope", "name": "International", "scope": {"geo": "global", "records": "shared"},
     "perms": ["patient.list", "patient.view"]},
]

# Two counties, two areas inside the first. The ids are ordinary strings so a
# scope rule cannot pass by accident of format.
PATIENTS = [
    {"id": "p-kisumu-a", "name": "Patient A", "countyId": "kisumu", "areaId": "nyalenda"},
    {"id": "p-kisumu-b", "name": "Patient B", "countyId": "kisumu", "areaId": "railways"},
    {"id": "p-siaya-c", "name": "Patient C", "countyId": "siaya", "areaId": "bondo"},
]

REQUESTS = [{"id": "r-1", "patientId": "p-kisumu-a", "assignedTo": "u-assigned", "status": "open"}]

TODAY = time.strftime("%Y-%m-%d")
PAST = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86400 * 30))


def make_delegation(**over):
    base = {"id": "d-1", "absentUsername": "county.kisumu", "absentName": "Kisumu Officer",
            "relieverUsername": "reliever", "relieverName": "Reliever",
            "supervisorUsername": "admin", "supervisorName": "Admin",
            "from": PAST, "to": TODAY, "areas": ["railways"],
            "duties": ["patients.view"],
            "approval": {"at": PAST, "by": "admin"},
            "acceptance": {"at": PAST, "by": "reliever"}}
    base.update(over)
    return base


def server_env(data_dir, delegations=None):
    """The state document, with roles/patients/requests/dossiers written in.

    Written with the server's own /api/setup so the shape is exactly the shape
    the server reads back - a fixture that hand-writes a different shape would
    test the fixture.
    """
    return {"delegations": delegations or []}


def run():
    data_dir = tempfile.mkdtemp(prefix="carelink-scope-")
    port = free_port()
    global PORT, BASE
    PORT, BASE = port, f"http://127.0.0.1:{port}"
    env = dict(os.environ, CARELINK_DATA_DIR=data_dir)
    proc = subprocess.Popen([sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
                            cwd=str(ROOT), env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                if call("/api/health")[0] == 200:
                    break
            except Exception:
                time.sleep(0.1)

        call("/api/setup", "POST", {
            "db": {"patients": PATIENTS, "users": USERS, "roles": ROLES,
                   "requests": REQUESTS,
                   "intlPdcaDossiers": [
                       {"id": "dos-1", "patientId": "p-kisumu-a", "reviewId": "rv-1",
                        "sharedAt": PAST, "authorizedRevisionId": "rev-1"},
                       # A dossier with no authorization grants nothing, and is
                       # here so the suite cannot pass by sharing everything.
                       {"id": "dos-2", "patientId": "p-kisumu-b", "reviewId": "rv-2",
                        "sharedAt": PAST, "authorizedRevisionId": None},
                   ],
                   "careReviewRevisions": [
                       {"id": "rev-1", "patientId": "p-kisumu-a", "reviewId": "rv-1",
                        "event": "authorized"},
                   ],
                   "delegations": [make_delegation()]},
            "org": {"name": "LOMAMO"},
            "admin": {"username": "admin", "password": "ScopeFixture123!", "name": "Admin"}})

        # ---- the fixture itself must be usable, or nothing below means anything
        TOKEN["t"] = login("admin", "ScopeFixture123!")
        check("the admin account signs in", bool(TOKEN["t"]))
        if not TOKEN["t"]:
            return

        st, listing = call("/api/files")
        check("the admin can open the register at all", st == 200, "status " + str(st))

        # /api/setup creates the accounts but only the admin gets a password, so
        # the rest are provisioned with the same tool an operator would use. A
        # fixture that forged sessions instead would not be testing sign-in.
        for u in USERS:
            if u["username"] == "admin":
                continue
            tool = subprocess.run([sys.executable, str(ROOT / "tools" / "set_password.py"),
                                   "--user", u["username"], "--password", "ScopeFixture123!"],
                                  cwd=str(ROOT), env=env, capture_output=True, text=True)
            check("the fixture account %s is provisioned" % u["username"], tool.returncode == 0,
                  (tool.stdout + tool.stderr)[-200:])

        # Cached for the assertions below. Uploaded as the admin, who is global,
        # so the *uploader* is the same account in every case; only the patient
        # differs. That is deliberate: it means a passing check cannot be the
        # uploader accidentally granting themselves access.
        ids = {}
        for name, pid in [("county-a.pdf", "p-kisumu-a"), ("county-b.pdf", "p-kisumu-b"),
                          ("siaya-c.pdf", "p-siaya-c"),
                          ("orphan.pdf", "p-not-in-the-register"),
                          ("shared-doc.pdf", "p-kisumu-a"),
                          ("unshared-doc.pdf", "p-kisumu-b")]:
            st, fid = upload(name, pid)
            ids[name] = fid
            check("upload of %s is stored" % name, st == 200 and bool(fid), "status " + str(st))

        # ---- a name comparison must compare names
        #
        # The client found this at v6.11.58 and the server had the same shape:
        # str(None).lower() is the literal "none", so a delegation whose
        # relieverUsername was never set compared equal to an account whose
        # username happened to be that word. On the client an account called
        # `undefined` was shown two seeded handovers. These assert the server's
        # own helper directly, because the rule is what is being tested.
        check("an unset name never matches another unset name",
              not server._same_name(None, None))
        check("an unset name never matches an empty string",
              not server._same_name(None, "") and not server._same_name("", None))
        check("an unset name never matches a real account called 'none'",
              not server._same_name(None, "none"))
        check("names still match when both are real, ignoring case and padding",
              server._same_name("Caregiver.Nyalenda", " caregiver.nyalenda "))
        check("two different real names do not match",
              not server._same_name("caregiver.nyalenda", "caregiver.railways"))

        # And through the function the route calls, which is the one that decides
        # whether a delegation widens a document's audience.
        check("a handover with no reliever name grants nothing",
              server._delegated_patient_areas(
                  {"delegations": [dict(make_delegation(), relieverUsername=None)]},
                  "", server._civic_day()) is None)
        check("...and does not grant an account called 'none' either",
              server._delegated_patient_areas(
                  {"delegations": [dict(make_delegation(), relieverUsername=None)]},
                  "none", server._civic_day()) is None)

        # ---- each scope: what it must see, and what it must not
        def seen(username, password="ScopeFixture123!"):
            TOKEN["t"] = login(username, password)
            if not TOKEN["t"]:
                return None, None
            st, listing = call("/api/files")
            return st, {f["name"] for f in listing.get("files", [])}

        scope_cases = [
            # (account, must see, must not see, why)
            ("county.kisumu", {"county-a.pdf", "county-b.pdf"},
             {"siaya-c.pdf"}, "a county reader sees its county, not another"),
            ("area.nyalenda", {"county-a.pdf"},
             {"county-b.pdf", "siaya-c.pdf"}, "an area reader sees its area, not a sibling area"),
            ("chw.assigned", {"county-a.pdf"},
             {"county-b.pdf", "siaya-c.pdf"}, "an assigned reader sees only assigned patients"),
            ("national.reader", {"county-a.pdf", "county-b.pdf", "siaya-c.pdf"},
             set(), "a national reader sees every county"),
            ("intl.reader", {"shared-doc.pdf"},
             {"unshared-doc.pdf", "siaya-c.pdf"},
             "an external seat sees only what an authorised dossier shared"),
        ]
        for user, must, mustnot, why in scope_cases:
            st, names = seen(user)
            if names is None:
                check("%s signs in" % user, False)
                continue
            check("%s: the register opens (%s)" % (user, why), st == 200, "status " + str(st))
            missing = must - names
            leaked = mustnot & names
            check("%s: sees what its scope covers" % user, not missing,
                  "missing " + ", ".join(sorted(missing)))
            check("%s: does NOT see what is outside it" % user, not leaked,
                  "leaked " + ", ".join(sorted(leaked)))

        # ---- a document whose patient is not in the register
        # It must stay with its uploader: the admin filed it, so the admin sees it,
        # and nobody else does - but it must not vanish for the person who filed
        # it, or a mistyped id buries a document permanently.
        st, names = seen("admin")
        check("an upload against an unknown patient id stays visible to its uploader",
              "orphan.pdf" in names, "not in " + ", ".join(sorted(names)))
        st, names = seen("county.kisumu")
        check("an upload against an unknown patient id is NOT handed to everyone else",
              "orphan.pdf" not in names, "leaked to a county reader")

        # ---- download by id, which is where #173 started
        TOKEN["t"] = login("county.kisumu")
        check("a county reader downloads a document inside its scope",
              download(ids["county-a.pdf"]) == 200)

        # 404, not 403: a 403 would confirm the document exists and therefore that
        # the patient exists, which is the disclosure the check prevents.
        check("a county reader is refused another county's document",
              download(ids["siaya-c.pdf"]) == 404, "status " + str(download(ids["siaya-c.pdf"])))
        check("...and the refusal is 404, not 403, so it cannot confirm the document exists",
              download(ids["siaya-c.pdf"]) != 403)

        TOKEN["t"] = login("area.nyalenda")
        check("an area reader downloads within its area", download(ids["county-a.pdf"]) == 200)
        check("an area reader is refused a sibling area's document",
              download(ids["county-b.pdf"]) == 404)

        TOKEN["t"] = login("intl.reader")
        check("an external seat downloads what was shared with it",
              download(ids["shared-doc.pdf"]) == 200)
        check("an external seat is refused a dossier with no authorization",
              download(ids["unshared-doc.pdf"]) == 404)

        # ---- a delegation widens exactly its area, and nothing else
        TOKEN["t"] = login("reliever")
        st, names = call("/api/files")
        names = {f["name"] for f in names.get("files", [])}
        check("a reliever sees the handed-over area during the window",
              "county-b.pdf" in names, "saw " + ", ".join(sorted(names)))
        check("a reliever does NOT see an area that was not handed over",
              "siaya-c.pdf" not in names, "leaked siaya")

        # ...and an expired window grants nothing, which is the whole point of a
        # dated handover.
        #
        # This is asserted through the function the route calls, not by rewriting
        # the fixture, and the reason is worth recording: /api/setup REFUSES to
        # touch a configured installation (correctly - it is not a way to rewrite
        # live state), so re-posting a delegation with 2020 dates silently did
        # nothing and the reliever kept the live window. The first version of this
        # check failed for that reason and would have "passed" as a server bug.
        #
        # The live-window case above already proves the delegation is read and
        # honoured. What needs proving separately is the boundary, and that is a
        # property of the rule, so it is exercised directly.
        check("a handover dated in the past is not active today",
              not server._delegation_active(make_delegation(**{"from": "2020-01-01",
                                                               "to": "2020-02-01"}),
                                            server._civic_day()))
        check("a handover starting tomorrow is not active today",
              not server._delegation_active(
                  make_delegation(**{"from": time.strftime("%Y-%m-%d",
                                                           time.localtime(time.time() + 86400 * 2)),
                                     "to": time.strftime("%Y-%m-%d",
                                                         time.localtime(time.time() + 86400 * 9))}),
                  server._civic_day()))
        check("the live handover IS active today",
              server._delegation_active(make_delegation(), server._civic_day()))
        check("a revoked handover is inactive even inside its dates",
              not server._delegation_active(
                  make_delegation(revokedAt=PAST), server._civic_day()))
        check("an unapproved handover is inactive even inside its dates",
              not server._delegation_active(
                  make_delegation(approval={"at": None}), server._civic_day()))
        check("an unaccepted handover is inactive even inside its dates",
              not server._delegation_active(
                  make_delegation(acceptance={"at": None}), server._civic_day()))
        check("a handover grants patients.view only when that duty is named",
              server._delegated_patient_areas({"delegations": [
                  make_delegation(duties=["stock.receive"])]}, "reliever",
                  server._civic_day()) is None)

        # ---- the read audit
        TOKEN["t"] = login("admin")
        before = audit_reads()
        download(ids["county-a.pdf"])
        after = audit_reads()
        check("a successful download writes a read entry to the audit chain",
              after == before + 1, "before %d, after %d" % (before, after))

        # A refused download must write nothing: an audit that records attempts it
        # refused would be an oracle for what exists.
        TOKEN["t"] = login("county.kisumu")
        before = audit_reads()
        download(ids["siaya-c.pdf"])
        after = audit_reads()
        check("a refused download writes no read entry",
              after == before, "before %d, after %d" % (before, after))

        check("the audit entry names the document", audit_names("county-a.pdf"))

        # A read entry must not break the hash chain. The chain links each row to
        # the one before it, so a new action type is a new shape of row; if the
        # linkage were wrong the whole chain would stop verifying and every
        # earlier guarantee in this system would come into question.
        TOKEN["t"] = login("admin", "ScopeFixture123!")
        st, verify = call("/api/audit/verify")
        check("the audit chain still verifies after read entries are written",
              st == 200 and verify.get("ok") is True, str(verify)[:160])

    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(data_dir, ignore_errors=True)


def audit_reads():
    """Count `file.read` entries by asking the server, not the database file.

    Reading the sqlite file directly would test the schema; the point is that the
    entry is reachable through the surface the console uses.

    It RESTORES the caller's session. An earlier version of this file left the
    admin's token in place, so the "refused download" it was measuring was
    downloaded by the admin, who is allowed it - the check failed for a reason
    that had nothing to do with the server. A measuring helper must not change
    what it is measuring.
    """
    keep = TOKEN["t"]
    TOKEN["t"] = login("admin", "ScopeFixture123!")
    try:
        return _count_file_reads()
    finally:
        TOKEN["t"] = keep


def _count_file_reads():
    st, body = call("/api/audit?since=0")
    if st != 200:
        return -1
    rows = body.get("entries") or []
    return sum(1 for r in rows if r.get("action") == "file.read")


def audit_names(needle):
    keep = TOKEN["t"]
    TOKEN["t"] = login("admin", "ScopeFixture123!") or keep
    try:
        st, body = call("/api/audit?since=0")
    finally:
        TOKEN["t"] = keep
    if st != 200:
        return False
    rows = body.get("entries") or []
    return any(r.get("action") == "file.read" and needle in (r.get("detail") or "") for r in rows)


if __name__ == "__main__":
    run()
    failed = 0
    for ok, name, detail in results:
        if not ok:
            failed += 1
            print("FAIL %s%s" % (name, (" | " + detail) if detail else ""))
    print("\n%d/%d document-scope checks passed" % (len(results) - failed, len(results)))
    if failed:
        print("%d FAILED" % failed)
    sys.exit(1 if failed else 0)
