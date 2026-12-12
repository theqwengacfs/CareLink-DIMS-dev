# Timing and recognition — review and outstanding decisions

Status: development containment, **not deployed, approved, or a complete monitoring/privacy audit**. Do not treat system records as proof of worker effort, working hours, performance, care quality or misconduct. No real users, patient records or live infrastructure were inspected.

## What was found

- The recognition page calculated proxy scores and displayed rankings and balances; the evaluation page also ranked people and labelled a sign-in interval as requiring follow-up. Patient counts, documentation flags, visits, incomplete data, assignment differences and stale or scoped snapshots cannot validate work quality, accuracy, fairness or speed. Earlier code had already paused awards and redemptions, but still displayed those scores.
- The shared legacy `credits` object and `rewardEvents` array lack a demonstrated approved audience and authoritative reward ledger. They can contain person-linked data. Other staff- or activity-related records may also exist and have not received the same review.
- The current sync client measures the latest request round trip in browser memory (`SYNC.latency`) for its status detail. It is not a form-completion timer. The hosted login endpoint can return per-request server-stage timings and KV call counts only when the login request explicitly uses `?timing=1`; ordinary login responses do not include that timing block. That is a diagnostic, not anonymous by itself: it accompanies an authenticated request, and network, platform or operator logs may still exist. This review does not prove what third-party providers retain.
- Session inactivity and presence, and login/device audit records, have separate security or coordination purposes but may include timestamps or identity. They are not evidence of time worked or performance. Review their access, minimisation, retention and notice separately; they were not removed in this increment.

## Containment in this increment

Recognition and staff-evaluation views withhold scores, rankings and balances, including already cached data shown through those views. Award and redemption actions remain paused. The assistant does not return a coins balance or standing. Authenticated full, paged, packed and login snapshots withhold `credits` and `rewardEvents`; historical deltas omit them, generic updates are rejected, and synthetic reference-master imports preserve those stored collections instead of replacing them. The server marks the history as unavailable, not zero. Records and existing pending work are not intentionally deleted by these guards.

This is not a system-wide block on calculation, use or disclosure: legacy scoring helpers and other source/derived fields remain in the application, and other collections, prior downloads, local caches, backups and downstream reports may still contain activity or reward information. Browser-side hiding is not an access control. The server guard covers only the named collections and listed transports; no claim is made that other pathways, providers or deployed clients are protected. No new staff form-timing telemetry was added.

## Decisions and acceptance before any new timing feature

1. Agree a specific operational need and consider alternatives before collecting data. Consult affected staff and legal/privacy representatives about lawful basis, transparency, meaningful choice where appropriate, accessibility and safeguards against coercion.
2. Define what starts, pauses, resumes, ends and cancels a measurement, including breaks, multiple tabs, offline use, interruptions and clock changes. A duration must never be interpreted as productivity or clinical quality by itself.
3. Specify what is collected, to whom it is visible, aggregation thresholds, retention and deletion, data-subject access/correction, purpose limitations and an independently reviewed prohibition on unsupported employment decisions. Exclude patient field values, identifiers, screenshots and keystrokes. Do not rely on a browser notice alone for authorisation or legal compliance.
4. Use a server-reviewed, minimised design if sharing measurements is approved; isolate security/diagnostic timing from staff assessment. Test opt-in, refusal, withdrawal, scope, audit, retries, accessibility and retention with synthetic records, then carry out independent privacy, security and worker acceptance before deployment. No thresholds or performance scores are approved by this document.
