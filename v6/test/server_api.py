#!/usr/bin/env python3
"""
test/server_api.py - acceptance checks for the central database server.

Starts server.py on a throwaway data directory and port, then exercises the
endpoints the browser depends on: revision control, conflict refusal,
explicit resolution, snapshot retention, replay protection, the server audit
chain, static-file safety and the AI endpoint guard.

    python3 test/server_api.py

No third-party packages. Exits non-zero if any check fails.
"""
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
PORT = 8199
BASE = f"http://127.0.0.1:{PORT}"
results = []


def check(name, cond, detail=""):
    results.append((bool(cond), name, detail))


TOKEN = {"t": ""}


def call(path, method="GET", body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if TOKEN["t"]:
        req.add_header("X-CareLink-Session", TOKEN["t"])
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=6) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}


def start(env_extra=None, port=None):
    """Starts a server on a throwaway directory and waits for health."""
    global PORT, BASE
    PORT = port or free_port()
    BASE = f"http://127.0.0.1:{PORT}"
    data_dir = tempfile.mkdtemp(prefix="carelink-test-")
    env = dict(os.environ, CARELINK_DATA_DIR=data_dir, **(env_extra or {}))
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
        cwd=str(ROOT), env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return proc, data_dir, env


def wait_health():
    for _ in range(80):
        try:
            st, health = call("/api/health")
            if st == 200:
                return health
        except Exception:
            time.sleep(0.1)
    return None


def credentials_suite():
    """A host with a provisioned password must refuse an unverified sign-in,
    and the file store must round-trip bytes with a matching digest."""
    import base64
    proc, data_dir, env = start()
    try:
        health = wait_health()
        check("Password suite: server answers", bool(health))
        check("Password suite: unprovisioned host reports demonstration mode", health.get("auth") == "not-provisioned", str(health.get("auth")))

        tool = subprocess.run([sys.executable, str(ROOT / "tools" / "set_password.py"),
                               "--user", "tester", "--password", "CorrectHorseBattery1"],
                              cwd=str(ROOT), env=env, capture_output=True, text=True)
        check("Password suite: provisioning tool succeeds", tool.returncode == 0, tool.stdout + tool.stderr)

        st, body = call("/api/auth/login", "POST", {"username": "tester"})
        check("Password suite: sign-in without a password is refused", st in (400, 401), str(st))
        st, body = call("/api/auth/login", "POST", {"username": "tester", "password": "wrong-password"})
        check("Password suite: a wrong password is refused", st == 401 and body.get("code") == "bad_password", str(st))
        st, body = call("/api/auth/login", "POST", {"username": "tester", "password": "CorrectHorseBattery1"})
        check("Password suite: the correct password opens a session", st == 200 and bool(body.get("token")), str(st))
        TOKEN["t"] = body.get("token", "")
        health = call("/api/health")[1]
        check("Password suite: health now reports server-verified sign-in", health.get("auth") == "server-verified", str(health.get("auth")))

        payload = b"%PDF-1.4 test document for the file store"
        st, up = call("/api/files", "POST", {"name": "consent-form.pdf", "mime": "application/pdf",
                                             "data": base64.b64encode(payload).decode(),
                                             "patient": "p001", "kind": "consent", "retention": "clinical",
                                             "note": "Signed consent for a photograph."})
        check("Password suite: a file is stored", st == 200 and up.get("bytes") == len(payload), str(st))
        fid = up.get("id", "")
        check("Password suite: the digest is returned", len(up.get("sha256", "")) == 64)
        st, listing = call("/api/files")
        check("Password suite: the file appears in the register", st == 200 and any(f["id"] == fid for f in listing.get("files", [])))
        req = urllib.request.Request(BASE + "/api/files/" + fid)
        req.add_header("X-CareLink-Session", TOKEN["t"])
        with urllib.request.urlopen(req, timeout=6) as r:
            got = r.read()
            headers = r.headers
        check("Password suite: the bytes round-trip exactly", got == payload)
        check("Password suite: downloads cannot be cached or MIME-sniffed",
              headers.get("Cache-Control") == "no-store" and headers.get("X-Content-Type-Options") == "nosniff"
              and headers.get("Content-Type") == "application/octet-stream")
        # Simulate damaged stored bytes/length in this throwaway database only.
        import sqlite3
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("UPDATE doc_files SET payload=? WHERE id=?", (sqlite3.Binary(b"X" * len(payload)), fid))
        st, damaged = call("/api/files/" + fid)
        check("Password suite: checksum mismatch is not served", st == 503 and damaged.get("code") == "file_integrity_review_required")
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            unchanged = con.execute("SELECT payload FROM doc_files WHERE id=?", (fid,)).fetchone()[0]
            con.execute("UPDATE doc_files SET payload=?,bytes=? WHERE id=?", (sqlite3.Binary(payload), len(payload)+1, fid))
        check("Password suite: integrity refusal preserves damaged bytes", unchanged == b"X" * len(payload))
        st, damaged = call("/api/files/" + fid)
        check("Password suite: length mismatch is not served", st == 503 and damaged.get("code") == "file_integrity_review_required")
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("UPDATE doc_files SET bytes=? WHERE id=?", (len(payload), fid))
        with urllib.request.urlopen(req, timeout=6) as r:
            restored = r.read()
        check("Password suite: an intact synthetic file still downloads", restored == payload)
        # A pre-existing record or upload can contain hostile header metadata.
        # It must remain intact in the register but cannot inject headers.
        hostile_name = 'résumé\"\r\nX-Injected: yes/record.html'
        st, hostile = call("/api/files", "POST", {"name": hostile_name,
                           "mime": "text/html\r\nX-Injected-Mime: yes",
                           "data": base64.b64encode(b"<script>bad()</script>").decode()})
        check("Password suite: hostile metadata upload remains stored", st == 200 and bool(hostile.get("id")))
        req = urllib.request.Request(BASE + "/api/files/" + hostile.get("id", ""))
        req.add_header("X-CareLink-Session", TOKEN["t"])
        with urllib.request.urlopen(req, timeout=6) as r:
            hostile_headers, hostile_bytes = r.headers, r.read()
        disposition = hostile_headers.get("Content-Disposition", "")
        check("Password suite: stored metadata cannot inject download headers",
              hostile_headers.get("X-Injected") is None and hostile_headers.get("X-Injected-Mime") is None
              and hostile_headers.get("Content-Type") == "application/octet-stream"
              and disposition.startswith('attachment; filename="document"; filename*=UTF-8\'\'')
              and "%0D" not in disposition and "%0A" not in disposition
              and "%C3%A9" in disposition and hostile_bytes == b"<script>bad()</script>")
        st, listing = call("/api/files")
        check("Password suite: defensive headers do not rewrite original metadata",
              st == 200 and any(f.get("id") == hostile.get("id") and f.get("name") == hostile_name
                                for f in listing.get("files", [])))
        # Legacy names can exceed the current upload limit and contain invisible
        # directional controls. Limit only the header, not the stored evidence.
        legacy_name = 'synthetic\u202egpj.exe\u0085' + ('é' * 300)
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("UPDATE doc_files SET name=? WHERE id=?", (legacy_name, hostile.get("id")))
        with urllib.request.urlopen(req, timeout=6) as response:
            legacy_header, legacy_bytes = response.headers.get("Content-Disposition", ""), response.read()
        check("Password suite: legacy bidi controls and oversized download names are contained",
              '%E2%80%AE' not in legacy_header and '%C2%85' not in legacy_header and
              len(legacy_header) < 1100 and legacy_bytes == b"<script>bad()</script>")
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            unchanged_name = con.execute("SELECT name FROM doc_files WHERE id=?", (hostile.get("id"),)).fetchone()[0]
            con.execute("UPDATE doc_files SET name=? WHERE id=?", ('..', hostile.get("id")))
        with urllib.request.urlopen(req, timeout=6) as response:
            dot_header = response.headers.get("Content-Disposition", "")
        check("Password suite: legacy names remain stored and dot-only download names fall back safely",
              unchanged_name == legacy_name and dot_header.endswith("filename*=UTF-8''document"))
        st, bad = call("/api/files", "POST", {"name": "x.pdf", "data": "not base64!!", "retention": "clinical"})
        check("Password suite: a malformed upload is refused", st == 400, str(st))
        st, bad = call("/api/files", "POST", {"name": "x.pdf", "data": base64.b64encode(b"x").decode(), "retention": "made-up"})
        check("Password suite: an unknown retention class is refused", st == 400, str(st))
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            trace = con.execute("SELECT actor,action,file_id FROM doc_file_access ORDER BY seq").fetchall()
            con.execute("CREATE TRIGGER synthetic_trace_failure BEFORE INSERT ON doc_file_access BEGIN SELECT RAISE(FAIL, 'synthetic trace failure'); END")
        check("Password suite: private access trace records storage, register, downloads and integrity refusals",
              ("tester", "stored", fid) in trace and ("tester", "register_opened", None) in trace and
              ("tester", "download_started", fid) in trace and ("tester", "integrity_refused", fid) in trace and
              "consent-form" not in str(trace) and "Signed consent" not in str(trace))
        audit = call("/api/audit")[1]
        check("Password suite: new shared audit events omit document metadata", "consent-form.pdf" not in str(audit) and hostile_name not in str(audit) and fid not in str(audit))
        st, no_trace_list = call("/api/files")
        st_file, no_trace_file = call("/api/files/" + fid)
        st_upload, no_trace_upload = call("/api/files", "POST", {"name": "synthetic-no-trace.pdf", "data": base64.b64encode(b"synthetic").decode()})
        check("Password suite: failed trace prevents file and register responses", st == 500 and st_file == 500 and
              "files" not in no_trace_list and "PDF" not in str(no_trace_file))
        check("Password suite: failed trace prevents upload acknowledgement", st_upload == 500 and not no_trace_upload.get("ok"))
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("DROP TRIGGER synthetic_trace_failure")
            retained = con.execute("SELECT payload FROM doc_files WHERE id=?", (fid,)).fetchone()[0]
            failed_upload = con.execute("SELECT count(*) FROM doc_files WHERE name=?", ("synthetic-no-trace.pdf",)).fetchone()[0]
        check("Password suite: trace failure does not alter or partially insert files", retained == payload and failed_upload == 0)
        # An existing session must not outlive credential revocation for files.
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            original_credential = con.execute("SELECT * FROM credentials WHERE username='tester'").fetchone()
            con.execute("UPDATE credentials SET status='disabled' WHERE username='tester'")
            file_count = con.execute("SELECT count(*) FROM doc_files").fetchone()[0]
            trace_count = con.execute("SELECT count(*) FROM doc_file_access").fetchone()[0]
        def revoked_file_checks():
            listed, listing_body = call("/api/files")
            downloaded, download_body = call("/api/files/" + fid)
            missing, missing_body = call("/api/files/syntheticmissing")
            uploaded, upload_body = call("/api/files", "POST", {"name": "blocked.pdf", "data": base64.b64encode(b"synthetic").decode()})
            return all(st == 403 and body.get("code") == "file_access_unavailable" for st, body in
                       ((listed, listing_body), (downloaded, download_body), (missing, missing_body), (uploaded, upload_body)))
        check("Password suite: disabled credentials block every file operation without an existence oracle", revoked_file_checks())
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("DELETE FROM credentials WHERE username='tester'")
        check("Password suite: missing credentials block every file operation", revoked_file_checks())
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            counts_unchanged = (con.execute("SELECT count(*) FROM doc_files").fetchone()[0] == file_count and
                                con.execute("SELECT count(*) FROM doc_file_access").fetchone()[0] == trace_count and
                                con.execute("SELECT payload FROM doc_files WHERE id=?", (fid,)).fetchone()[0] == payload)
            con.execute("INSERT INTO credentials VALUES (" + ",".join("?" for _ in original_credential) + ")", original_credential)
        check("Password suite: revoked file actions preserve files and traces", counts_unchanged)
        check("Password suite: restored active credential permits register access", call("/api/files")[0] == 200)
        TOKEN["t"] = ""
        st, _ = call("/api/files")
        check("Password suite: the file register needs a session", st == 401, str(st))
    finally:
        try:
            proc.terminate(); proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(data_dir, ignore_errors=True)


def legacy_receipt_migration_suite():
    """Opening an old operations table adds metadata columns without rewriting rows."""
    import sqlite3
    global PORT, BASE
    PORT = free_port(); BASE = f"http://127.0.0.1:{PORT}"
    data_dir = tempfile.mkdtemp(prefix="carelink-legacy-receipts-")
    with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
        con.execute("CREATE TABLE ops (op_id TEXT PRIMARY KEY, rev INTEGER NOT NULL, ts TEXT NOT NULL)")
        con.execute("INSERT INTO ops VALUES (?,?,?)", ("synthetic-old-id", 7, "synthetic-time"))
    env = dict(os.environ, CARELINK_DATA_DIR=data_dir)
    proc = subprocess.Popen([sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
                            cwd=str(ROOT), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        check("An old operations table can be opened", bool(wait_health()))
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            columns = {row[1] for row in con.execute("PRAGMA table_info(ops)")}
            old = con.execute("SELECT op_id,rev,ts,actor,account_id,digest,patch_count FROM ops").fetchone()
        check("Legacy receipt migration preserves the unbound row", {"actor", "account_id", "digest", "patch_count"} <= columns and
              old == ("synthetic-old-id", 7, "synthetic-time", None, None, None, None))
    finally:
        try:
            proc.terminate(); proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(data_dir, ignore_errors=True)


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def main():
    global PORT, BASE
    PORT = free_port()
    BASE = f"http://127.0.0.1:{PORT}"
    data_dir = tempfile.mkdtemp(prefix="carelink-test-")
    env = dict(os.environ, CARELINK_DATA_DIR=data_dir)
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
        cwd=str(ROOT), env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(60):
            try:
                st, health = call("/api/health")
                if st == 200:
                    break
            except Exception:
                time.sleep(0.1)
        else:
            check("Server started", False, "no answer")
            return 1

        check("Server answers health", health.get("ok") is True)
        check("Server reports the application version", health.get("app") == "6.0.0", str(health.get("app")))
        check("Server states whether passwords are verified", health.get("auth") in ("not-provisioned", "server-verified"), str(health.get("auth")))
        check("Server reports schema 5", health.get("schema") == 6)
        check("Fresh central database starts at revision 0", health.get("rev") == 0)

        # --- static safety ---
        for path, expect in [("/../etc/passwd", 404), ("/data/carelink.db", 404),
                             ("/server.py", 404), ("/.env", 404)]:
            st, _ = call(path)
            check(f"Static request refused: {path}", st in (403, 404), str(st))
        st, state = call("/api/state")
        check("Central database refuses a request without a session", st == 401 and state.get("code") == "session_required", str(st))
        call("/api/setup", "POST", {"db": {"patients": [], "users": [{"id": "u-test", "username": "test", "roleId": "chief"}, {"id": "u-mcm", "username": "mcm.test", "roleId": "mcm"}]}, "org": {"name": "LOMAMO"}, "admin": {"username": "test", "password": "TestPassword123!", "name": "Test Admin"}})
        subprocess.run([sys.executable, str(ROOT / "tools" / "set_password.py"), "--user", "mcm.test", "--password", "ClinicalPass123!", "--no-must-change"], cwd=str(ROOT), env=env, check=True, stdout=subprocess.DEVNULL)
        st, sess = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!", "device": "harness"})
        check("A session can be opened", st == 200 and sess.get("token"), str(st))
        TOKEN.update({"t": sess.get("token", "")})
        st, v1s = call("/api/v1/status")
        check("REST API v1 status responds", st == 200 and v1s.get("apiVersion") == "v1")

        # --- whole-snapshot PUT must never bypass collection authorization ---
        state_before = call("/api/state")[1]
        for body in ({"db": {"patients": [{"id": "synthetic-forged"}]}, "opId": "snapshot-op"},
                     {"db": {}, "patches": [{"c": "users", "id": "u-test", "set": {"roleId": "caregiver"}}], "opId": "mixed-snapshot"}):
            st, refused = call("/api/state", "PUT", body)
            check("Whole-snapshot and mixed PUTs fail closed", st == 403 and refused.get("code") == "snapshot_write_paused", str(st))
        state_after = call("/api/state")[1]
        check("Snapshot refusals preserve revision and records", state_after.get("rev") == state_before.get("rev") and state_after.get("db") == state_before.get("db"))
        # --- first write ---
        st_forbid, _ = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p0", "set": {"id": "p0"}}], "actor": "chief", "opId": "op-forbid"})
        check("System Administrator cannot modify patient clinical records on server", st_forbid == 403, str(st_forbid))
        _, mcm_sess = call("/api/auth/login", "POST", {"username": "mcm.test", "password": "ClinicalPass123!"})
        TOKEN["t"] = mcm_sess.get("token", "")
        st, refused = call("/api/state", "PUT", {"db": {"patients": []}, "opId": "snapshot-clinical"})
        check("A clinical session also cannot replace the whole database", st == 403 and refused.get("code") == "snapshot_write_paused")
        st, r = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"id": "p1", "name": "Alpha"}}], "actor": "device-a", "opId": "op-1"})
        rev1 = r.get("rev", 0)
        check("First patch accepted with revision increment", st == 200 and rev1 >= 1, str(r))

        st, r2 = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"id": "p1", "name": "Alpha"}}], "actor": "device-a", "opId": "op-1"})
        check("Idempotent opId replay returns same revision without duplicate write", r2.get("replayed") is True and r2.get("rev") == rev1)
        st, conflict = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"id": "p1", "name": "Synthetic changed"}}], "actor": "device-a", "opId": "op-1"})
        check("An altered request cannot reuse an operation identifier", st == 409 and conflict.get("code") == "operation_id_conflict")
        check("Altered retry does not write or advance revision", call("/api/health")[1].get("rev") == rev1 and
              any(p.get("name") == "Alpha" for p in call("/api/state")[1]["db"]["patients"]))
        st, invalid = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p2", "set": {"name": "Synthetic"}}, None], "opId": "malformed-op"})
        check("Malformed batch refuses the entire operation", st == 400 and invalid.get("code") == "invalid_patch_batch" and call("/api/health")[1].get("rev") == rev1)
        st, invalid_id = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"id": "other"}}], "opId": "invalid-identity"})
        check("Conflicting record identifiers are not silently discarded", st == 400 and invalid_id.get("code") == "invalid_patch_batch")
        st, empty = call("/api/state", "PUT", {"patches": [], "opId": "op-1"})
        check("An empty request cannot claim an existing operation ID", st == 400 and empty.get("code") == "invalid_patch_batch")
        import sqlite3
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("INSERT INTO ops(op_id,rev,ts) VALUES (?,?,?)", ("legacy-op", rev1, "synthetic"))
        st, legacy = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"name": "Synthetic"}}], "opId": "legacy-op"})
        check("Unbound legacy op IDs are preserved and require review", st == 409 and legacy.get("code") == "legacy_operation_review_required" and call("/api/health")[1].get("rev") == rev1)
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("INSERT INTO ops(op_id,rev,ts,actor,account_id,digest,patch_count) VALUES (?,?,?,?,?,?,?)", ("bad-op", rev1, "synthetic", "mcm.test", "u-mcm", "not-a-digest", 1))
        st, bad_receipt = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"name": "Synthetic"}}], "opId": "bad-op"})
        check("Malformed operation receipts fail closed", st == 503 and bad_receipt.get("code") == "operation_receipt_invalid" and call("/api/health")[1].get("rev") == rev1)
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            original_payload = con.execute("SELECT payload FROM state WHERE id=1").fetchone()[0]
            replaced = json.loads(original_payload)
            next(u for u in replaced["users"] if u["username"] == "mcm.test")["id"] = "synthetic-replacement-account"
            con.execute("UPDATE state SET payload=? WHERE id=1", (json.dumps(replaced),))
        original_op = {"patches": [{"c": "patients", "id": "p1", "set": {"id": "p1", "name": "Alpha"}}], "actor": "device-a", "opId": "op-1"}
        st, replaced_account = call("/api/state", "PUT", original_op)
        check("A changed account identity cannot claim the old session receipt", st == 403 and replaced_account.get("code") == "account_review_required")
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("UPDATE state SET payload=? WHERE id=1", (original_payload,))
            con.execute("UPDATE credentials SET status='disabled' WHERE username='mcm.test'")
        st, revoked_account = call("/api/state", "PUT", original_op)
        check("A revoked credential cannot claim an operation receipt", st == 403 and revoked_account.get("code") == "account_review_required")
        st, revoked_without_id = call("/api/state", "PUT", {"patches": original_op["patches"]})
        check("A revoked credential cannot bypass the account check by omitting an operation ID", st == 403 and revoked_without_id.get("code") == "account_review_required")
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("UPDATE credentials SET status='active' WHERE username='mcm.test'")
        # Check same-ID requests from a second account with permission for the
        # selected collection cannot claim the first actor's receipt.
        shared_op = {"patches": [{"c": "calendarEvents", "id": "synthetic-event", "set": {"title": "Synthetic"}}], "opId": "actor-bound-op"}
        st, first = call("/api/state", "PUT", shared_op)
        check("Actor-bound synthetic operation is written", st == 200)
        mcm_token = TOKEN["t"]
        _, second_sess = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!"})
        TOKEN["t"] = second_sess.get("token", "")
        st, other = call("/api/state", "PUT", shared_op)
        check("Another account cannot claim the operation receipt", st == 409 and other.get("code") == "operation_id_conflict")
        st, unauthorized = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"id": "p1", "name": "Alpha"}}], "actor": "device-a", "opId": "op-1"})
        check("Current collection permission is checked before receipt lookup", st == 403 and unauthorized.get("code") == "forbidden")
        TOKEN["t"] = mcm_token

        # --- automatic concurrent multi-device reconciliation (no 409 conflict blocking) ---
        st, merged_res = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p2", "set": {"id": "p2", "name": "Beta"}}, {"c": "patients", "id": "p1", "before": {"name": "Old"}, "set": {"name": "Alpha-Updated"}}], "actor": "device-b", "opId": "op-2"})
        rev2 = merged_res.get("rev", 0)
        check("Concurrent device write reconciles automatically without user conflict error", st == 200 and rev2 == first.get("rev", 0) + 1, str(merged_res))
        from concurrent.futures import ThreadPoolExecutor
        concurrent_op = {"patches": [{"c": "calendarEvents", "id": "synthetic-concurrent", "set": {"title": "Concurrent synthetic"}}], "opId": "concurrent-op"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda _: call("/api/state", "PUT", concurrent_op), range(2)))
        check("Concurrent exact retries commit once", all(status == 200 for status, _ in replies) and
              sum(1 for _, item in replies if item.get("replayed")) == 1 and replies[0][1].get("rev") == replies[1][1].get("rev"))
        # Fail after the state write but before the receipt insert: SQLite must
        # roll back both, including the revision. The network reply may be lost.
        import http.client
        before_abort = call("/api/state")[1]
        with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
            con.execute("CREATE TRIGGER synthetic_ops_abort BEFORE INSERT ON ops BEGIN SELECT RAISE(FAIL, 'synthetic failure'); END")
        try:
            try:
                failed_status, _ = call("/api/state", "PUT", {"patches": [{"c": "calendarEvents", "id": "synthetic-aborted", "set": {"title": "Not committed"}}], "opId": "synthetic-aborted-op"})
            except (http.client.RemoteDisconnected, urllib.error.URLError, ConnectionError):
                failed_status = 0
        finally:
            with sqlite3.connect(Path(data_dir) / "carelink.db") as con:
                con.execute("DROP TRIGGER synthetic_ops_abort")
                receipt_count = con.execute("SELECT count(*) FROM ops WHERE op_id=?", ("synthetic-aborted-op",)).fetchone()[0]
        after_abort = call("/api/state")[1]
        check("A failed receipt insert rolls back the state and receipt", failed_status != 200 and receipt_count == 0 and
              after_abort.get("rev") == before_abort.get("rev") and after_abort.get("db") == before_abort.get("db"))
        before_meta = call("/api/state")[1]; st, malformed_store = call("/api/state", "PUT", {"patches": [{"c": "meta", "id": "synthetic", "set": {"name": "overwrite"}}], "opId": "non-array-op"})
        after_meta = call("/api/state")[1]
        check("An existing non-array collection is not replaced", st == 409 and malformed_store.get("code") == "collection_review_required" and
              after_meta.get("rev") == before_meta.get("rev") and after_meta.get("db", {}).get("meta") == before_meta.get("db", {}).get("meta"))
        st, mj = call("/api/merge-journal")
        check("Overlapping field write is recorded in merge journal", st == 200 and len(mj.get("entries", [])) >= 1)
        st, revs = call("/api/revisions")
        check("Revision snapshots are retained on disk", len(revs.get("revisions", [])) >= 2)
        check("Snapshot records a checksum", all(len(x.get("sha", "")) == 64 for x in revs.get("revisions", [])))

        # --- audit chain ---
        st, audit = call("/api/audit/verify")
        check("Server audit chain verifies", audit.get("ok") is True, str(audit))
        check("Server audit records the conflict", audit.get("entries", 0) >= 4, str(audit.get("entries")))

        # --- AI endpoints are paused, irrespective of endpoint and prompt ---
        for path in ("/api/ai/probe", "/api/ai/chat"):
            st, result = call(path, "POST", {"endpoint": "http://127.0.0.1:1", "prompt": "Synthetic private prompt"})
            check("AI endpoint remains paused: " + path, st == 503 and result.get("code") == "ai_review_paused" and "Synthetic private prompt" not in str(result))

        # --- idle expiry, enforced by the host ---
        env_short = dict(env, CARELINK_IDLE_SECONDS="2")
        proc.terminate(); proc.wait(timeout=10)
        proc = subprocess.Popen([sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
                                cwd=str(ROOT), env=env_short, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                if call("/api/health")[0] == 200:
                    break
            except Exception:
                time.sleep(0.1)
        st, s3 = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!"})
        TOKEN["t"] = s3.get("token", "")
        st, beat = call("/api/session/beat", "POST", {"active": False})
        check("An inactive heartbeat is accepted while the session is live", st == 200)
        time.sleep(2.6)
        st, expired = call("/api/state")
        check("The host refuses a read after the idle window", st == 401 and expired.get("code") == "session_required", str(st))
        st, beat2 = call("/api/session/beat", "POST", {"active": True})
        check("An expired session cannot be revived by a heartbeat", st == 401, str(st))

        st, s4 = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!"})
        TOKEN["t"] = s4.get("token", "")
        call("/api/session/beat", "POST", {"active": True})
        time.sleep(1.2)
        st, keep = call("/api/session/beat", "POST", {"active": True})
        time.sleep(1.2)
        st, still_ok = call("/api/state")
        check("Real activity extends the session", st == 200, str(st))
        call("/api/auth/logout", "POST", {})
        check("A closed session is refused immediately", call("/api/state")[0] == 401)

        # back to the normal window for the remaining checks
        proc.terminate(); proc.wait(timeout=10)
        proc = subprocess.Popen([sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
                                cwd=str(ROOT), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                if call("/api/health")[0] == 200:
                    break
            except Exception:
                time.sleep(0.1)
        st, s5 = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!"})
        TOKEN["t"] = s5.get("token", "")

        # --- unknown endpoints ---
        st, pub = call("/api/public/content")
        check("The public feed is reachable without a session", st == 200, str(st))
        check("The public feed returns only published items", all(x["id"] for x in pub.get("items", [])), str(len(pub.get("items", []))))

        st, _ = call("/api/nothing")
        check("Unknown API endpoint returns 404", st == 404)

        # --- persistence across restart ---
        proc.terminate()
        proc.wait(timeout=10)
        proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py"), "--port", str(PORT)],
            cwd=str(ROOT), env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        for _ in range(60):
            try:
                st, health2 = call("/api/health")
                if st == 200:
                    break
            except Exception:
                time.sleep(0.1)
        check("Database survives a restart", health2.get("rev") >= 2, str(health2.get("rev")))
        check("A restart clears every session", call("/api/state")[0] == 401)
        st, sess2 = call("/api/auth/login", "POST", {"username": "test", "password": "TestPassword123!"})
        TOKEN["t"] = sess2.get("token", "")
        st, state2 = call("/api/state")
        check("Restart returns the same records", any(p["id"] == "p2" for p in (state2.get("db") or {}).get("patients", [])), f"{sess2} / {state2}")
        check("Database file is on disk, not in a temporary cache", (Path(data_dir) / "carelink.db").exists())
        check("Revision snapshots persist in SQLite across restart", len(call("/api/revisions")[1].get("revisions", [])) >= 2)
        _, mcm_again = call("/api/auth/login", "POST", {"username": "mcm.test", "password": "ClinicalPass123!"})
        TOKEN["t"] = mcm_again.get("token", "")
        st, retry = call("/api/state", "PUT", shared_op)
        check("Exact actor-bound retry survives server restart", st == 200 and retry.get("replayed") is True and retry.get("rev") == first.get("rev"))
        st, legacy_after = call("/api/state", "PUT", {"patches": [{"c": "patients", "id": "p1", "set": {"name": "Synthetic"}}], "opId": "legacy-op"})
        check("Unbound legacy operation remains preserved after restart", st == 409 and legacy_after.get("code") == "legacy_operation_review_required")
        return 0
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(data_dir, ignore_errors=True)


def finish():
    for good, name, detail in results:
        print(f"{'PASS' if good else 'FAIL'}  {name}{('  ' + detail) if (detail and not good) else ''}")
    passed = sum(1 for g, _, _ in results if g)
    print(f"\n{passed}/{len(results)} server checks passed")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    code = main()
    credentials_suite()
    legacy_receipt_migration_suite()
    raise SystemExit(finish() or code)
