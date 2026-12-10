# Pre-production handoff — first three work areas

This is a living handoff for the user's policy, infrastructure, access and acceptance decisions. It is **not** a completion certificate or approval to deploy. The user clarified that engineering should be completed on the assistant's side before items are considered complete there; genuinely user-dependent matters should remain recorded for pre-production checks. Do not label unimplemented engineering as completed simply because a decision is outstanding. Preserve records, accounts, pending work and legacy files/routes.

## Engineering status at this update

1. **Synchronization:** still incomplete. An uncommitted opt-in hosted batch receipt can atomically retain indexed outcomes bound to the authenticated account and device, but the existing browser does not use it and has no confidential durable outbox. It is not a per-operation journal, backup or complete recovery protocol. Safe reconciliation for uncertain, partial and concurrent writes, legacy ownership and device transitions remains incomplete; isolated prototypes and client pauses do not close these gaps. See [sync recovery increment](SYNC-RECOVERY-AUDIT-INCREMENT.md).
2. **Clinical integrity:** still incomplete. Scoped source reading and reviewer follow-up flags do not establish complete authorization, trustworthy provenance, corrections or a review of historical records. SOAP entry and home-visit shortcuts remain paused where previously specified.
3. **Documents:** still incomplete. Legacy standalone file access lacks per-document authorization and scanning. Private storage, sharing, migration/recovery and the broader document workflows are not implemented end to end.

## Decisions and acceptance to carry forward

| Area | User / authorized representative action | Why it matters and current status |
|---|---|---|
| Synchronization / offline | Select and authorize a managed-device identity/compliance system and a trusted expiry/time approach for any offline access. | The existing policy calls for managed devices and no more than 24 hours since online authorization. Browser storage or a device label is not proof. **Not selected or verified.** |
| Synchronization | Approve account/device recovery, legacy pending-work ownership, conflict handling, retention and lost-device procedures; arrange representative two-client and device acceptance. | Pending work must not be silently replayed, reassigned or deleted. Engineering and tests remain necessary independently of these decisions. **Not approved or tested.** |
| Clinical | Authorize private access to the relevant real accounts and historical records, and arrange qualified clinical/privacy review and correction governance. | Review SOAP, visits, vitals, anthropometry, meetings and apparent drafts without placing private content in this public repository. Existing synthetic tests do not constitute this review. **Not performed.** |
| Clinical | Confirm the role/capability and scope policy, including sensitive notes, conditions, authorship and correction authority. | No assistant should infer permissions or historical authorship. Real-account and schema validation also remain to be implemented and tested where applicable. **Not confirmed.** |
| Documents | Select/authorize private storage and malware scanning, including supplier, budget, operational access and security review. | Do not claim either service exists or is approved. User permission to use necessary infrastructure does not itself establish a configured provider, contractual terms or scanner. **Not provisioned or verified.** |
| Documents | Approve recipients, departments/teams, personal library permissions, retention, audit, incident handling and migration/recovery policy; arrange camera/scanner and real-device acceptance. | Legacy routes/files must remain preserved; their broad standalone access and lack of scanning are not resolved by a policy decision alone. **Not approved or tested.** |
| Release | Approve the production rollout only after appropriate independent security, clinical, privacy and operational review and a verified recovery plan. | The repository is public. Use authorized private channels for real data and evidence. Device tests, authorized-workbook privacy comparison, and independent reviews have not been completed. |

These entries describe currently known needs, not an exhaustive policy specification. Do not request credentials in chat. Existing records and uncommitted changes must not be erased to expedite acceptance.
