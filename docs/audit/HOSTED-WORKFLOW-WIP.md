# Hosted referral and report work in progress

The local development workspace is not served by Vercel and its file-backed database is not the hosted database. Neither a branch push nor a merge alone makes its referral/report workflows or 4,444 patients available online.

`api/workspace-flows.mjs` is preliminary server-command work. The route is available only when **both** the isolated synthetic trial namespace and the explicit experimental flag are enabled. In the normal hosted namespace it returns 404 and does not write or read any workflow records. The code has no application UI and is not an alternative deployment or a completed feature.

Before hosted activation: implement and test normal application UI, full patient lookup beyond the preliminary 200-record limit, authoritative facility/account grants and revocation, account and patient access scoping, report sharing permissions, failure/unknown-outcome retries, data-size/storage limits, concurrent edits, migration or safe coexistence for retained historical records, and deployment/rollback and account-preservation checks. The current tests are synthetic unit checks, not a clinical or privacy review, or hosted end-to-end verification.

The current branch also pauses legacy workflows including pharmacy/TB operations and withholds some existing records. Deploying it would change existing capabilities even if it does not erase records. Do not represent that as preserving service continuity. Before merging, establish which existing workflows and pending work must remain available and a safe deployment and recovery path. Do not run production reset, import or test writes to inspect this.
