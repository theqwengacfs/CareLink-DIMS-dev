#!/usr/bin/env python3
"""CareLink local AI companion (opt-in, loopback-only).

This process is deliberately separate from the hosted CareLink API. It binds
only to 127.0.0.1:11435 and relays a *small, non-record* CareLink guidance or
wording request to a locally running Ollama instance on the same computer.
It does not read CareLink's database, accepts no model URL/model name from the
browser, does not retain prompts or replies, and must never be exposed through
a firewall, reverse proxy, tunnel, Vercel, or a public network address.

Run only after choosing an approved locally installed model:

  CARELINK_OLLAMA_MODEL=approved-model python3 local_ai_companion.py

CareLink itself must be opened from an allowed local HTTP origin (the default
is the bundled LAN host at http://127.0.0.1:8000 or http://localhost:8000).
For another local development port, set an exact, comma-separated allow-list:

  CARELINK_AI_ALLOWED_ORIGINS=http://127.0.0.1:5173 \
  CARELINK_OLLAMA_MODEL=approved-model python3 local_ai_companion.py

This is not a CORS workaround for a hosted HTTPS application. Hosted CareLink
never calls this process; localhost in a remote user's browser is that user's
own device, not the office PC.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

PROTOCOL = "carelink-local-ai-v1"
LOOPBACK_HOST = "127.0.0.1"
DEFAULT_PORT = 11435
MAX_BODY_BYTES = 24_000
MAX_CONTENT_CHARS = 3_200
MAX_REPLY_CHARS = 6_000
DEFAULT_ALLOWED_ORIGINS = frozenset({"http://127.0.0.1:8000", "http://localhost:8000"})
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$")
RESTRICTED_RE = re.compile(
    r"\b(?:\+?254|0)7\d{8}\b|"
    r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|"
    r"\b(?:national id|id number|card number|nhif number|sha number)\b|"
    r"\b(?:kes|usd|eur)\s?[\d,.]+\b|"
    r"\b(?:hiv|tuberculosis|\btb\b|malaria|cancer|pregnan(?:t|cy)|"
    r"medication|prescription|dosage|diagnosis)\b|"
    r"\b(?:patient|beneficiary|client|household|child)\s+(?:named|called|is|was)\b|"
    r"\b(?:employee|staff member)\s+(?:named|called|is|was)\b",
    re.IGNORECASE,
)


def fail(message: str) -> None:
    print(f"CareLink local AI companion: {message}", file=sys.stderr)
    raise SystemExit(2)


def allowed_origins() -> frozenset[str]:
    raw = os.environ.get("CARELINK_AI_ALLOWED_ORIGINS", "").strip()
    if not raw:
        return DEFAULT_ALLOWED_ORIGINS
    origins = set()
    for origin in raw.split(","):
        origin = origin.strip().rstrip("/")
        parsed = urlparse(origin)
        try:
            port = parsed.port
        except ValueError:
            port = None
        if (parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost"}
                or not port or parsed.path not in {"", "/"}
                or parsed.params or parsed.query or parsed.fragment):
            fail("CARELINK_AI_ALLOWED_ORIGINS must contain exact local HTTP origins with explicit ports.")
        origins.add(origin)
    if not origins:
        fail("CARELINK_AI_ALLOWED_ORIGINS did not contain an allowed origin.")
    return frozenset(origins)


def ollama_base_url() -> str:
    value = os.environ.get("CARELINK_OLLAMA_URL", "http://127.0.0.1:11434").strip().rstrip("/")
    parsed = urlparse(value)
    try:
        _port = parsed.port
    except ValueError:
        _port = None
        parsed = None
    if (not parsed or parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost"}
            or parsed.path not in {"", "/"} or parsed.params or parsed.query or parsed.fragment):
        fail("CARELINK_OLLAMA_URL must be a plain HTTP loopback origin; remote URLs are refused.")
    return value


def configured_model() -> str:
    model = os.environ.get("CARELINK_OLLAMA_MODEL", "").strip()
    if not MODEL_RE.fullmatch(model):
        fail("CARELINK_OLLAMA_MODEL is required and must be a simple approved local model tag.")
    return model


def read_json_response(request: Request, timeout: float = 15.0) -> dict[str, Any]:
    with urlopen(request, timeout=timeout) as response:  # nosec B310: URL is fixed validated loopback
        raw = response.read(MAX_BODY_BYTES * 4 + 1)
    if len(raw) > MAX_BODY_BYTES * 4:
        raise ValueError("Ollama response exceeded the local companion limit.")
    value = json.loads(raw.decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("Ollama returned an invalid response.")
    return value


class CareLinkCompanion(BaseHTTPRequestHandler):
    server_version = "CareLinkLocalAI/1"
    protocol_version = "HTTP/1.1"
    origins: frozenset[str] = DEFAULT_ALLOWED_ORIGINS
    ollama_url = "http://127.0.0.1:11434"
    model = ""

    def log_message(self, _format: str, *_args: object) -> None:
        """Do not write request metadata or model activity to a local log."""

    def _origin(self) -> str:
        return str(self.headers.get("Origin") or "").strip().rstrip("/")

    def _origin_ok(self) -> bool:
        origin = self._origin()
        return not origin or origin in self.origins

    def _json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        origin = self._origin()
        if origin and origin in self.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(payload)

    def _reject_remote(self) -> bool:
        # ThreadingHTTPServer is itself bound to IPv4 loopback. Keep this check
        # as a second line of defence if someone changes that binding later.
        if self.client_address[0] != LOOPBACK_HOST:
            self._json(403, {"ok": False, "code": "loopback_required"})
            return True
        return False

    def _require_origin(self) -> bool:
        if not self._origin_ok():
            self._json(403, {"ok": False, "code": "origin_not_allowed"})
            return False
        return True

    def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler spelling
        if self._reject_remote() or not self._require_origin():
            return
        self._json(200, {"ok": True})

    def do_GET(self) -> None:  # noqa: N802
        if self._reject_remote() or not self._require_origin():
            return
        if self.path != "/v1/health":
            self._json(404, {"ok": False, "code": "not_found"})
            return
        try:
            tags = self._ollama_tags()
        except (HTTPError, URLError, OSError, ValueError):
            self._json(503, {"ok": False, "code": "ollama_unavailable"})
            return
        if self.model not in tags:
            self._json(503, {"ok": False, "code": "approved_model_unavailable"})
            return
        self._json(200, {"ok": True, "protocol": PROTOCOL, "model": self.model, "models": [self.model]})

    def do_POST(self) -> None:  # noqa: N802
        if self._reject_remote() or not self._require_origin():
            return
        if self.path != "/v1/respond":
            self._json(404, {"ok": False, "code": "not_found"})
            return
        try:
            request_body = self._body()
            action, scope, content = self._validated_request(request_body)
            reply = self._generate(action, scope, content)
        except RequestRefusal as refusal:
            self._json(400, {"ok": False, "code": refusal.code})
            return
        except (HTTPError, URLError, OSError, ValueError):
            self._json(503, {"ok": False, "code": "ollama_unavailable"})
            return
        self._json(200, {"ok": True, "model": self.model, "reply": reply})

    def _body(self) -> dict[str, Any]:
        raw_length = self.headers.get("Content-Length", "")
        try:
            length = int(raw_length)
        except ValueError as exc:
            raise RequestRefusal("invalid_request") from exc
        if length < 2 or length > MAX_BODY_BYTES:
            raise RequestRefusal("request_size_invalid")
        raw = self.rfile.read(length)
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RequestRefusal("invalid_request") from exc
        if not isinstance(value, dict):
            raise RequestRefusal("invalid_request")
        return value

    def _validated_request(self, body: dict[str, Any]) -> tuple[str, dict[str, Any], str]:
        if set(body).difference({"protocol", "action", "scope", "content"}):
            raise RequestRefusal("unexpected_request_fields")
        if body.get("protocol") != PROTOCOL:
            raise RequestRefusal("protocol_required")
        action = body.get("action")
        if action not in {"carelink_help", "proofread"}:
            raise RequestRefusal("action_not_allowed")
        content = body.get("content")
        if not isinstance(content, str) or not content.strip() or len(content) > MAX_CONTENT_CHARS:
            raise RequestRefusal("content_invalid")
        if RESTRICTED_RE.search(content):
            raise RequestRefusal("restricted_content_refused")
        raw_scope = body.get("scope")
        if not isinstance(raw_scope, dict):
            raise RequestRefusal("scope_required")
        # Scope can only label the answer. It cannot provide record data, names
        # or a permission grant to the model, and the companion never reads a DB.
        role_id = self._scope_value(raw_scope.get("roleId"), 80)
        county_id = self._scope_value(raw_scope.get("countyId"), 80)
        profile = self._scope_value(raw_scope.get("profile"), 80)
        raw_areas = raw_scope.get("areaIds", [])
        if not isinstance(raw_areas, list) or len(raw_areas) > 30:
            raise RequestRefusal("scope_invalid")
        area_ids = [self._scope_value(item, 80) for item in raw_areas]
        return action, {"roleId": role_id, "countyId": county_id, "areaIds": area_ids, "profile": profile}, content.strip()

    @staticmethod
    def _scope_value(value: Any, limit: int) -> str:
        if not isinstance(value, str):
            raise RequestRefusal("scope_invalid")
        value = value.strip()
        if not value or len(value) > limit or not re.fullmatch(r"[A-Za-z0-9._:-]+", value):
            raise RequestRefusal("scope_invalid")
        return value

    def _ollama_tags(self) -> set[str]:
        request = Request(self.ollama_url + "/api/tags", headers={"Accept": "application/json"}, method="GET")
        value = read_json_response(request, timeout=3.0)
        models = value.get("models")
        if not isinstance(models, list):
            raise ValueError("Ollama model list missing.")
        return {str(item.get("name") or "") for item in models if isinstance(item, dict)}

    def _generate(self, action: str, scope: dict[str, Any], content: str) -> str:
        tags = self._ollama_tags()
        if self.model not in tags:
            raise RequestRefusal("approved_model_unavailable")
        task = "Give concise CareLink operational guidance." if action == "carelink_help" else "Proofread the wording for clarity and grammar only."
        prompt = "\n".join([
            "You are a local CareLink assistant working under a strict safety boundary.",
            "The supplied content is non-record material. Do not infer, request, reveal, or invent patient, clinical, financial, personnel, contact, or identifying information.",
            "Do not diagnose, prescribe, recommend medicine or dosage, approve, authorise, discharge, publish, make payment decisions, or claim live web research.",
            "Do not claim access to CareLink records, policies, or sources that are not included below.",
            "Return concise advisory text only. Never instruct an application to save or alter a record.",
            f"Task: {task}",
            f"Role label: {scope['roleId']}; county label: {scope['countyId']}; area labels: {', '.join(scope['areaIds']) or 'none'}; workspace: {scope['profile']}.",
            "Content follows:",
            content,
        ])
        payload = json.dumps({
            "model": self.model,
            "prompt": prompt,
            "stream": False,
            "options": {"temperature": 0.2, "num_predict": 480},
        }).encode("utf-8")
        request = Request(
            self.ollama_url + "/api/generate",
            data=payload,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        value = read_json_response(request, timeout=90.0)
        reply = value.get("response")
        if not isinstance(reply, str) or not reply.strip():
            raise ValueError("Ollama generated no response.")
        reply = reply.strip()[:MAX_REPLY_CHARS]
        if RESTRICTED_RE.search(reply):
            raise RequestRefusal("unsafe_model_response")
        return reply


class RequestRefusal(Exception):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def main() -> None:
    parser = argparse.ArgumentParser(description="CareLink loopback-only local AI companion")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="loopback port (browser integration expects 11435)")
    args = parser.parse_args()
    if args.port != DEFAULT_PORT:
        fail("the browser integration is pinned to port 11435; do not expose an alternate port.")
    CareLinkCompanion.origins = allowed_origins()
    CareLinkCompanion.ollama_url = ollama_base_url()
    CareLinkCompanion.model = configured_model()
    server = ThreadingHTTPServer((LOOPBACK_HOST, args.port), CareLinkCompanion)
    print(f"CareLink local AI companion listening on http://{LOOPBACK_HOST}:{args.port} for configured local origins.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
