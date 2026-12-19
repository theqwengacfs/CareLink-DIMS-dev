# CareLink remote PC Ollama agent

## Purpose

This is the worldwide CareLink AI path for the approved always-on Windows PC. It uses the existing CareLink/Vercel app and **does not** expose Ollama, the PC, a LAN address, a firewall port, a tunnel, or a browser-configurable model endpoint.

```
signed-in browser -- same-origin HTTPS --> CareLink API / encrypted KV job queue
                                            ^              |
                                            | outbound HTTPS polling only
                                            |              v
                                      approved Windows PC agent --> loopback Ollama
```

The browser never calls `localhost`. On a hosted page, `localhost` would be the viewer's device and HTTPS-to-local HTTP would also be mixed content.

## Safeguards implemented

- Vercel verifies a CareLink signed session, role eligibility, county/area labels, and an explicit `ai.use` capability before it queues any request.
- CCC clinicians and government partners are in the official `ai.use` role catalogue. Their existing own-record/read-only limits are not changed.
- The PC agent makes an **outbound HTTPS** connection and authenticates each call with a short-lived, single-use HMAC request signature.
- The payload is encrypted with X25519 + HKDF-SHA-256 + AES-256-GCM. KV contains an encrypted task/result envelope, non-content job state, and signed non-content audit stamps only.
- A job is owner-bound, expires after 12 minutes, is rate-limited, has a bounded queue (12), has a two-minute recoverable agent lease, and fails closed when the PC is not ready.
- The server, not the browser, limits task type, model eligibility, action, queueing, result ownership, and response safety.
- The agent permits only `qwen2.5-coder:1.5b` or `qwen2.5-coder:3b`, requires a loopback `http://127.0.0.1`/`localhost` Ollama URL, uses one job per poll, checks the selected local model, and pauses below 5 GiB free disk.
- The AI service is advisory only. It cannot write CareLink state or independently approve, prescribe, diagnose, discharge, publish, pay, or claim web/source verification.

## Current data boundary

The remote model service accepts only CareLink-bounded non-record guidance and confirmed non-sensitive wording review. The API independently rejects direct identifiers, patient/clinical/finance/personnel content, prompt attempts to bypass authority, and names/codes present in the current CareLink register.

This is intentional. Authorising a PC as a processor does **not** authorise a browser to choose another person's scope or turn an AI feature into an unrestricted clinical-record export. A later governed record-context release must use server-derived, per-record purpose/scope rules, source provenance, a DPIA/data-impact assessment, retention sign-off, and route-specific tests; it must not be enabled by relaxing browser text checks.

## One-time configuration on the existing Vercel project

Do this only in the existing authoritative project. Do not create a new project, preview deployment, public endpoint, tunnel, or Vercel URL.

1. Generate a fresh X25519 server key and a 32-byte bootstrap secret **on an administrator-controlled machine**. These commands print secrets; store them only in the existing Vercel project's encrypted environment-variable interface and the PC's protected agent configuration file.

   ```powershell
   node -e "const c=require('crypto'); const p=c.generateKeyPairSync('x25519'); console.log(JSON.stringify(p.privateKey.export({format:'jwk'}))); console.log(c.randomBytes(32).toString('base64url'))"
   ```

2. Set these production variables in the **existing** CareLink Vercel project:

   | Variable | Value |
   | --- | --- |
   | `CARELINK_AI_REMOTE_ENABLED` | `v1` |
   | `CARELINK_AI_AGENT_ID` | a unique stable ID, e.g. `carelink-pc-ollama` |
   | `CARELINK_AI_AGENT_BOOTSTRAP_SECRET` | the generated base64url secret |
   | `CARELINK_AI_SERVER_X25519_PRIVATE_JWK` | the generated one-line X25519 private JWK JSON |

   No Ollama URL, Windows IP, reverse proxy address, or model API key belongs in Vercel.

3. On the Windows PC, install Ollama and pull one or both approved models:

   ```powershell
   ollama pull qwen2.5-coder:1.5b
   ollama pull qwen2.5-coder:3b
   ```

   Keep Ollama on its default loopback binding. Do not use `OLLAMA_HOST=0.0.0.0`.

4. Create the protected agent configuration template:

   ```powershell
   node v6/remote_ai_agent.mjs --init-config C:\CareLink\remote-ai-agent.json
   ```

   Edit the template with the existing production API endpoint (ending `/api`), the exact Vercel agent ID/bootstrap secret, and one approved model. The first normal start creates the X25519 private key next to that file; do not copy it elsewhere or commit either file.

5. Start the agent:

   ```powershell
   node v6/remote_ai_agent.mjs --config C:\CareLink\remote-ai-agent.json
   ```

   For an always-on Windows installation, run it as a dedicated least-privilege scheduled task after Ollama starts. Do not run it under a shared administrator account. Review Windows file ACLs for the configuration and `.x25519.json` key file.

## Capacity and failure behaviour

The identified i5-10210U / 16 GB RAM / Intel UHD PC is a CPU-only single-worker host. Use one model request at a time. Choose the 1.5B model for routine wording/policy assistance; use 3B only where its latency is acceptable. Keep at least 5 GiB free (the agent will pause below that). The 12-job server queue and 12-minute job expiry prevent an outage from turning into an unbounded backlog.

If the PC, Ollama, network, key registration, queue, or model is unavailable, the hosted UI receives an explicit failure and keeps deterministic CareLink guidance. No AI request can update a record.

## Retention, audit, incident, and deletion operations

- Encrypted job envelopes have a fixed 12-minute TTL. They are automatically removed by KV expiry.
- The only persisted AI metadata is job state, expiry, model tag, owner HMAC, public-key fingerprint, and server-HMAC audit stamps. Prompts and model replies are never written in clear text or to local agent logs.
- The PC agent deliberately has no CareLink database credentials and cannot perform bulk retention/deletion of CareLink records.
- Incident response is to stop the Windows scheduled task, revoke/replace the bootstrap secret and server X25519 key in the existing Vercel project, then restart with a newly generated PC agent key. Queued envelopes expire without decryption after 12 minutes.
- A governed operational retention/deletion endpoint for AI metadata can be added only with the required Chief/auditor approval record and durable audit-retention policy. Do not substitute shell deletion, Redis console commands, or model logs for that controlled workflow.

## Synthetic verification

Run:

```bash
node v6/test/remote-ai-transport.mjs
node v6/test/remote-ai-api.mjs
npm run test:ai-local-companion
```

These tests use synthetic fake keys, a synthetic CareLink KV fixture, and no real Ollama/API connection.
