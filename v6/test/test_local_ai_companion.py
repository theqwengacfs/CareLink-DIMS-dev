"""Synthetic unit checks for the loopback-only CareLink AI companion."""
from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

MODULE_PATH = Path(__file__).resolve().parents[1] / "local_ai_companion.py"
SPEC = importlib.util.spec_from_file_location("carelink_local_ai_companion", MODULE_PATH)
COMPANION = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(COMPANION)


class SyntheticOllama(BaseHTTPRequestHandler):
    requests: list[dict] = []

    def log_message(self, _format, *_args):
        pass

    def _json(self, body):
        payload = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):  # noqa: N802
        self._json({"models": [{"name": "synthetic-approved"}]})

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        self.__class__.requests.append(json.loads(self.rfile.read(length).decode("utf-8")))
        self._json({"response": "Use the authorised CareLink verification procedure and verify the source document."})


def start(server):
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return thread


class LocalAiCompanionBoundaryTest(unittest.TestCase):
    def handler(self):
        return object.__new__(COMPANION.CareLinkCompanion)

    @staticmethod
    def scope():
        return {
            "roleId": "caregiver",
            "roleName": "Supporting Caregiver",
            "countyId": "kisumu",
            "countyName": "Synthetic County",
            "areaIds": ["synthetic-area"],
            "areaNames": ["Synthetic Area"],
            "profile": "field",
            "profileTitle": "CareLink Assistant",
        }

    def request(self, content="Explain the CareLink form verification procedure."):
        return {
            "protocol": COMPANION.PROTOCOL,
            "action": "carelink_help",
            "scope": self.scope(),
            "content": content,
        }

    def test_only_minimal_scope_and_non_record_content_are_accepted(self):
        action, scope, content = self.handler()._validated_request(self.request())
        self.assertEqual(action, "carelink_help")
        self.assertEqual(scope, {
            "roleId": "caregiver",
            "countyId": "kisumu",
            "areaIds": ["synthetic-area"],
            "profile": "field",
        })
        self.assertEqual(content, "Explain the CareLink form verification procedure.")

    def test_restricted_content_is_refused_without_echoing_it(self):
        with self.assertRaises(COMPANION.RequestRefusal) as trapped:
            self.handler()._validated_request(self.request("The patient is taking medication."))
        self.assertEqual(trapped.exception.code, "restricted_content_refused")

    def test_browser_cannot_smuggle_extra_record_fields_to_companion(self):
        request = self.request()
        request["patientName"] = "Synthetic private value"
        with self.assertRaises(COMPANION.RequestRefusal) as trapped:
            self.handler()._validated_request(request)
        self.assertEqual(trapped.exception.code, "unexpected_request_fields")

    def test_model_url_must_remain_loopback(self):
        with patch.dict(os.environ, {"CARELINK_OLLAMA_URL": "https://example.invalid"}, clear=False):
            with contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    COMPANION.ollama_base_url()

    def test_model_is_explicitly_required_at_process_start(self):
        with patch.dict(os.environ, {"CARELINK_OLLAMA_MODEL": ""}, clear=False):
            with contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    COMPANION.configured_model()

    def test_allowed_browser_origins_are_exact_local_http_origins(self):
        with patch.dict(os.environ, {"CARELINK_AI_ALLOWED_ORIGINS": "http://127.0.0.1:5173,http://localhost:8000"}, clear=False):
            self.assertEqual(COMPANION.allowed_origins(), frozenset({"http://127.0.0.1:5173", "http://localhost:8000"}))
        with patch.dict(os.environ, {"CARELINK_AI_ALLOWED_ORIGINS": "https://carelink.example"}, clear=False):
            with contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    COMPANION.allowed_origins()

    def test_companion_is_pinned_to_ipv4_loopback_and_protocol(self):
        self.assertEqual(COMPANION.LOOPBACK_HOST, "127.0.0.1")
        self.assertEqual(COMPANION.DEFAULT_PORT, 11435)
        wrong = self.request()
        wrong["protocol"] = "other-protocol"
        with self.assertRaises(COMPANION.RequestRefusal) as trapped:
            self.handler()._validated_request(wrong)
        self.assertEqual(trapped.exception.code, "protocol_required")

    def test_loopback_http_flow_uses_exact_origin_and_fixed_model(self):
        SyntheticOllama.requests = []
        ollama = HTTPServer(("127.0.0.1", 0), SyntheticOllama)
        companion = ThreadingHTTPServer(("127.0.0.1", 0), COMPANION.CareLinkCompanion)
        original = (COMPANION.CareLinkCompanion.origins, COMPANION.CareLinkCompanion.ollama_url, COMPANION.CareLinkCompanion.model)
        COMPANION.CareLinkCompanion.origins = frozenset({"http://127.0.0.1:8000"})
        COMPANION.CareLinkCompanion.ollama_url = f"http://127.0.0.1:{ollama.server_port}"
        COMPANION.CareLinkCompanion.model = "synthetic-approved"
        ollama_thread = start(ollama)
        companion_thread = start(companion)
        try:
            origin = "http://127.0.0.1:8000"
            health = Request(f"http://127.0.0.1:{companion.server_port}/v1/health", headers={"Origin": origin})
            with urlopen(health, timeout=3) as response:  # nosec B310: test loopback only
                body = json.loads(response.read().decode("utf-8"))
                self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), origin)
            self.assertTrue(body["ok"])
            self.assertEqual(body["model"], "synthetic-approved")
            payload = json.dumps(self.request()).encode("utf-8")
            request = Request(
                f"http://127.0.0.1:{companion.server_port}/v1/respond",
                data=payload,
                headers={"Origin": origin, "Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(request, timeout=3) as response:  # nosec B310: test loopback only
                answer = json.loads(response.read().decode("utf-8"))
            self.assertTrue(answer["ok"])
            self.assertEqual(answer["model"], "synthetic-approved")
            self.assertEqual(len(SyntheticOllama.requests), 1)
            forwarded = SyntheticOllama.requests[0]
            self.assertEqual(forwarded["model"], "synthetic-approved")
            self.assertNotIn("Synthetic private value", forwarded["prompt"])
            rejected = Request(f"http://127.0.0.1:{companion.server_port}/v1/health", headers={"Origin": "http://localhost:8000"})
            with self.assertRaises(HTTPError) as trapped:
                urlopen(rejected, timeout=3)  # nosec B310: test loopback only
            self.assertEqual(trapped.exception.code, 403)
        finally:
            companion.shutdown(); companion.server_close(); companion_thread.join(timeout=3)
            ollama.shutdown(); ollama.server_close(); ollama_thread.join(timeout=3)
            (COMPANION.CareLinkCompanion.origins,
             COMPANION.CareLinkCompanion.ollama_url,
             COMPANION.CareLinkCompanion.model) = original


if __name__ == "__main__":
    unittest.main()
