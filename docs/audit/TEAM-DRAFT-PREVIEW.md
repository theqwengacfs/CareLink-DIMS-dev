# CareLink development workspace

Run `npm run preview:team` and open the resulting preview on port 4175. It serves the actual built CareLink application with an independently stored development dataset. On first start it generates 4,444 development patient records and provisional role accounts. It does not proxy to the hosted CareLink API.

Use the application's Staff sign-in. For this development workspace only, examples are `chief.admin`, `kisumu.assistant`, `mcm.kisumu`, `kisumu.admin` and `ccc.jootrh`, with provisional password `LOMAMO2026`. The password and local role checks are development conveniences, not a production identity system. All data is available to the development server and to browser developer tools: role filtering in this workspace is not a confidentiality boundary. Use only development data.

The development file is `v6/data/development-workspace.json` (ignored by Git). It is created once and reused on server restart; it is not reset on refresh. Work is shared between browsers using that running server. The Arena live preview and its local file are **not** a permanent deployed database; make an explicit durable hosting/backup decision before relying on it beyond this environment. It is separate from the existing hosted service.

The save badge reports progress. The current development transport sends versioned snapshots; two simultaneous edits to the same base version produce a conflict rather than silently overwriting. On a conflict or failure, changes remain in that tab and are not confirmed saved; do not refresh. Retry works for ordinary failures. Conflict reconciliation and secure multi-user production sync are not implemented. When no local edit or modal is open, another browser's saved changes are periodically fetched.

## What to explore

- **Development roadmap** in the workspace banner captures the 17 tracked request areas and links to the relevant screens. A label identifies areas that still need implementation; role access may vary.
- **Paper forms** use the application's existing form editors and actions. Changes are saved to the development workspace instead of being discarded on refresh.
- **Referral workflow** is accessible in the banner and in the CCC/PSC desk: the MCM permits a referring account, the county administrator authorises it, the referring clinician submits a referral and the MCM approves it for field-role visibility. This is a client-side development implementation using the local development store, not the hosted API workflow or a clinical approval.
- **Department reports** has editable drafts, a named recipient and separate publication snapshots. Later draft edits do not alter a published snapshot. This is a development implementation, not server-enforced private sharing.
- Existing application screens, roles and other available actions remain accessible; previously paused hospital/pharmacy/TB, welfare, location and other workflows are not all restored or completed by this increment. The roadmap distinguishes what is in place from what remains to be implemented. The separate rules lab has not been silently treated as application integration.

The workspace is independent of the hosted deployment and does not create or change hosted accounts or records. It is not an audited clinical/financial service. The user will schedule the full security and protocol audit when the development work is ready for real testing.

## Checks

- `npm run test:team-preview`: server persistence, conflict rejection, restart and no hosted API proxy.
- `npm run test:browser:team-preview`: optional Playwright/Chromium check with `CHROMIUM_PATH` or `RULES_LAB_BROWSER_MODULES`; tests provisional sign-in, persistence, MCM permission, county authorisation, referral submission/approval, report sharing and unchanged publication snapshots using a small generated test fixture.
- Rebuild the application bundles with `node tools/sync-lovable.mjs` and `python3 v6/build.py` after editing `v6/src/`.
