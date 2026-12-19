# CareLink local AI companion boundary

**Status:** implemented as an opt-in, default-off local integration boundary. It
is not a hosted-AI activation, a Vercel integration, a clinical decision tool,
or a release approval.

## Why it exists

A CareLink page hosted over HTTPS cannot safely use `http://localhost:11434` on
one person's PC as an AI service for everyone:

- each browser resolves `localhost` to its own device;
- a hosted HTTPS page can be blocked from calling HTTP loopback as mixed
  content; and
- CORS does not make a PC service reachable, authenticated, or authorised.

The supported technical direction is therefore a **per-device loopback
companion**. It is useful only when the same authorised device opens CareLink
from local HTTP (`http://127.0.0.1` or `http://localhost`). The existing hosted
CareLink API remains fail-closed for `/api/ai/probe` and `/api/ai/chat`.

## What the companion does

`v6/local_ai_companion.py`:

1. binds only to `127.0.0.1:11435` — never `0.0.0.0`;
2. accepts only exact local HTTP browser origins, initially the bundled
   `server.py` origins on port 8000;
3. relays only to an Ollama URL that is itself loopback-only;
4. requires `CARELINK_OLLAMA_MODEL` at process start, so no browser, role, or
   request can select a model or provider;
5. accepts only the `carelink-local-ai-v1` protocol and two actions:
   non-record CareLink guidance and explicitly non-sensitive wording review;
6. has the browser refuse any name/code matching an authorised CareLink record,
   and has both browser and companion reject identifiers, contacts, clinical
   detail, medication, diagnosis, obvious financial/personnel values, and
   unsafe model replies;
7. does not read the CareLink database, transmit CareLink records, write a
   CareLink record, keep a prompt/reply log, or expose an internet research
   tool.

The browser applies the same constraints before it sends a request. It sends
only stable role, county, area, and workspace scope IDs; those labels are not a
server permission grant and no record data is provided to the model. Patient
and clinical workflow questions remain in the deterministic RBAC-aware CareLink
layer and are never local-model prompts.

## Safe wording-review flow

The paper-form action still runs required-field and skip-logic validation in the
browser. It **does not submit a form field to a model**. A separate dialogue can
review a short wording draft only after the caregiver confirms that it has no
patient, clinical, contact, identifier, or other restricted content. The result
is advisory only: it cannot change, save, submit, verify, approve, diagnose,
prescribe, publish, discharge, or make a payment decision.

When the companion is not available — including on the hosted HTTPS app — the
private deterministic wording check still runs and no text leaves the browser.

## Local, explicit start (not a hosted deployment)

Choose and document an approved Ollama model first, then run on the same device
as local CareLink:

```sh
cd v6
CARELINK_OLLAMA_MODEL=approved-local-model python3 local_ai_companion.py
```

If local CareLink is deliberately served from a different local port, allow its
exact origin rather than using a wildcard:

```sh
CARELINK_AI_ALLOWED_ORIGINS=http://127.0.0.1:5173 \
CARELINK_OLLAMA_MODEL=approved-local-model \
python3 local_ai_companion.py
```

Do not put this process behind a tunnel, public firewall rule, reverse proxy,
Vercel route, or LAN address. Do not change browser CORS settings to make hosted
CareLink call it.

## Approval decisions still required

This technical containment does not settle governance. Before enabling the
companion for operational use, the data-impact and release review must approve:

1. the exact Ollama model and device-management standard;
2. permitted and prohibited data classes, including any wording-review policy;
3. whether model output may be used for CareLink-bounded research and which
   approved sources must verify it (the companion itself has no web research);
4. retention, audit, incident, support, and deletion treatment; and
5. eligibility for the currently excluded external roles:
   `ccc.clinician` and `gov.partner`.

Those two roles intentionally do **not** receive `ai.use` in the current role
catalogue. All existing roles that already have `ai.use` retain the current
CareLink dock and deterministic assistance. No patient/restricted data is sent
to the companion in either case.
