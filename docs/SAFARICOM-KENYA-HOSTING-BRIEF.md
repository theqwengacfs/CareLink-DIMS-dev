# CareLink DIMS — Kenya hosting requirements and Safaricom quotation brief

**Purpose:** starting requirements for Safaricom Cloud/hosting to quote a Kenya-resident deployment. This is a planning brief, not a production sizing certification or a commitment to a particular Safaricom product.

**Current application:** CareLink DIMS is a multi-workspace health and foundation information system for LOMAMO Foundation Kenya, intended for Kisumu and Homa Bay operations. It handles patient/care records and workflows as well as staff, finance, inventory, reporting and audit information. It is a web application with a Node.js API, a PWA install experience and a Capacitor Android wrapper.

## Executive recommendation

1. **Primary channel:** responsive web application/PWA for office desktops and managed Android tablets/phones. It is the most mature shared client and does not require separate databases for web and Android.
2. **Android:** quote the same backend for a managed Android client as a follow-on channel. The repository's Android build currently wraps/loads the hosted site; it is not a separately implemented native clinical application. Do not promise full offline clinical access: online sign-in and shared-data operations currently require the host. The cached offline shell is not offline clinical data access.
3. **Compute choice:** use Linux virtual machines (or equivalent virtual compute) in a Safaricom facility/region physically in Kenya. A VPS is also a VM in many provider catalogues; the important questions are tenancy, guaranteed CPU/RAM, disk performance, network isolation, support and availability—not the product label. For a low-cost pilot, ask Safaricom to price shared versus reserved/dedicated vCPU; pay for dedicated capacity only if performance testing or the service target requires it.
4. **Database:** the hosted code currently uses Redis/KV as its single online source of truth behind Vercel Functions. That is a provider-specific design, not a PostgreSQL deployment. A Kenya move is an engineering migration, not just copying the repository onto a server. Recommended target: PostgreSQL for durable structured records, with encrypted object storage for uploaded files, and a tested migration/reconciliation process. Do not point the current app at an empty database or cut over live records before migration and verification are complete.
5. **Initial sizing below is a quote baseline only.** Actual patient counts, attachments, concurrent users, retention and current live database size must be measured from an authorised source before final procurement. Repository test fixtures are synthetic and are not evidence of live volumes.

## Safaricom virtual-server packages — screenshot evidence supplied by the user

The user supplied screenshots of `business.safaricom.co.ke/products/virtualservers` on 16 December 2026. They show these advertised monthly packages and state that Safaricom Cloud keeps data in-country in its own data centres:

| Advertised plan | vCPU | RAM | Network shown | Advertised monthly price |
|---|---:|---:|---:|---:|
| Mini | 2 | 8 GB | 10 Mbps | KES 7,840 |
| Small | 4 | 16 GB | 15 Mbps | KES 13,680 |
| Medium | 8 | 32 GB | 20 Mbps | KES 24,624 |
| Large | 16 | 64 GB | 50 Mbps | KES 49,248 |
| Custom | Not shown | Not shown | Not shown | Quote required |

These are **the figures visible in the supplied screenshots**, not a live re-check of the page or a written Safaricom quotation. The screenshots do not show included disk capacity, whether listed CPU is dedicated/shared, tax treatment, backups, storage/IOPS, SLA, or whether transfer speed is guaranteed throughput. Confirm all of those before purchase.

### Cost-conscious starting choices

The original oversized HA proposal was not cost-effective as an unmeasured starting point. Based on the displayed price card, ask Safaricom to quote these actual options:

| Option | Approximate VM charge/month from screenshot | Design/trade-off |
|---|---:|---|
| **One Mini VM** | **KES 7,840** | Cheapest test/pilot candidate: one VM runs the web/API and PostgreSQL, with the database bound to localhost/private interface. Lowest separation and a single point of failure. Only choose if a deployment benchmark confirms 2 vCPU/8 GB is enough. |
| **One Small VM** | **KES 13,680** | More resource headroom on one machine (4 vCPU/16 GB), still one failure point. Compared with two Minis, it is KES 2,000/month less for the same advertised total vCPU/RAM, but does not separate app and database across VMs. |
| **Two Mini VMs** | **KES 15,680** | Separate app/API and database hosts (2 vCPU/8 GB each). Adds isolation, but costs KES 2,000/month more than one Small and still has no HA for either component. Confirm Safaricom permits this combination and that network/storage are priced per VM. |
| **One Medium VM** | **KES 24,624** | Only consider if measured load or memory needs justify it; not the default starting point. |

**My budget-first recommendation:** request a Mini and Small quote with all storage/network/backup add-ons itemised. Use one Mini only for a non-critical test or a tightly controlled pilot after performance and recovery tests. For a real operational pilot, compare one Small against two Minis: choose the Small if the measured workload fits and the organisation accepts the single-host outage risk; choose two Minis if app/database isolation is worth the extra KES 2,000/month. None of these configurations is high availability.

Safaricom’s virtual-server page can price compute, but the total bill cannot be established from these screenshots. Request separate monthly costs for OS/licensing, disk (capacity, IOPS and snapshots), private networking, public IP, bandwidth/egress, backup retention, monitoring, support, security add-ons and taxes. Keep uploads/object storage deferred until the private-file workflow is implemented. Size backup capacity from actual database size and retention—not an arbitrary 2 TB allowance—and test restores before any patient data is used.

Before using a single-VM design for operational patient care, the organisation must explicitly accept its downtime/data-loss risk, agree RTO/RPO, verify encrypted off-host backups with a restore drill, and approve the privacy/security design. The package prices are not a substitute for those controls. Live database size, attachment volume, user concurrency and growth remain unknown; expand only after authorised measurement and load testing.

## Data protection and residency — conditions to confirm in writing

The requirement is that production data and the services that can expose it remain in Kenya. Please confirm the physical region/site for each component, not only the billing entity or control panel:

- Application/API VMs or containers, PostgreSQL, object/file storage and replicas.
- Primary backups, snapshots, disaster-recovery copies, logs, monitoring/alert data and support exports.
- Encryption key management and key backups. Prefer customer-controlled keys or a Kenya-hosted KMS/HSM option; specify who can administer keys.
- DNS, CDN/WAF, load balancer, email/SMS gateways, crash reporting and remote support tooling. If any of these process identifiers or request metadata outside Kenya, identify exactly what is sent and where.
- Safaricom staff/support access, subprocessors, incident notification, deletion/retention and data export on contract exit.
- Data-centre availability zones, power/network resilience, physical security, certifications, uptime SLA and incident-response SLA.

Ask Safaricom to state contractual data-location commitments and list all subprocessors. Do not treat a Kenyan sales contact, local IP address, or Kenyan billing address as proof that backups, logs, support access or managed services are Kenya-resident. Complete the organisation's privacy/security assessment and any required regulatory review before production health data is loaded.

## Application changes and migration work to scope

The current online deployment uses Vercel serverless functions and Vercel/Upstash-compatible Redis KV. The API code expects that KV-backed shared state and performs atomic compare-and-swap writes. Vercel's deployment configuration, environment variables, sessions, domain routing and provider bindings are not replaced merely by hosting the source repository in Kenya.

A realistic migration work package should include:

1. Deploy the frontend and Node.js API in the Kenyan environment; add TLS, health checks, secrets management and deployment/rollback procedures.
2. Design and implement the PostgreSQL schema and a supported repository/data-access layer. Preserve existing account, role/scope, device/session, audit, integrity and workflow protections. Do not assume a JSON-to-table conversion is automatically safe.
3. Build an authorised, encrypted, auditable migration/export process for the current shared state and any held device work. Inventory, backup and reconcile before/after record counts and hashes; rehearse on a non-production copy; obtain owner sign-off. Preserve the current service until cutover is accepted.
4. Move document/file workflows to private encrypted object storage with server-enforced authorisation, malware scanning and retention rules. Current document rows are not evidence that secure private file storage and sharing are complete.
5. Add database backups, point-in-time recovery, restore drills, central security/audit monitoring, vulnerability patching, rate limiting and incident response.
6. Conduct privacy, clinical safety, access-control, concurrency, performance, penetration and physical-device acceptance testing using synthetic data first. Confirm that the intended production release and records—not a test or preview environment—are being migrated.
7. Decide separately whether to keep source code on GitHub or mirror the repository to a Kenyan-hosted Git service. The source code repository is distinct from the patient database; a requirement that *all code hosting* be physically in Kenya needs an explicit source-control/mirror arrangement. Never store patient data, secrets or signing keys in Git.

**Important:** the repository's standalone HTML/PWA/offline material and Android packaging do not make an offline clinical system. Offline sign-in and encrypted, policy-controlled offline clinical data are not approved/implemented as a complete production capability. Keep online authorization and server-side scope enforcement authoritative.

## Web vs Android recommendation

| Channel | Recommendation | Notes |
|---|---|---|
| Web/PWA | **Phase 1 / primary** | Responsive staff access from desktop and managed mobile browser; one backend and one release path. Use HTTPS and managed devices. |
| Android wrapper | **Phase 2 / quote as included client channel** | Can use the same Kenyan web/API host. Validate Android app-link/domain configuration, signing-key custody, managed distribution, camera/notification needs and device support. A wrapper does not provide native offline capability. |
| Full native Android | **Not required for initial hosting quote** | Separate native implementation and parity testing would add cost and clinical risk without changing the hosting architecture. Reconsider only where there are specific device features or reliable offline requirements. |

## Questions to send Safaricom

1. Which Safaricom Cloud products have a **physical Kenya region** for compute, managed PostgreSQL, block storage, object storage, backups, KMS/HSM, load balancing and WAF? Please identify any product that is only available outside Kenya.
2. For the Mini, Small and two-Mini choices above, provide itemised one-time setup, monthly recurring and annual costs in KES, including VAT/taxes, bandwidth/egress, public IP, disk, backup, monitoring and support. Identify any minimum commitment and overage rates.
3. For VPS versus VM, what are the CPU-sharing/oversubscription rules, guaranteed RAM, disk IOPS/throughput, noisy-neighbour controls, hypervisor isolation, maintenance windows and SLA? Is a VM with reserved vCPU available?
4. Can you provide managed PostgreSQL in Kenya with HA, point-in-time recovery and private networking? If not, what OS/database support and DBA/incident-response options are available for customer-managed PostgreSQL VMs?
5. Can backups and disaster-recovery copies remain within Kenya? What RPO/RTO can be contracted, and can we perform and witness restore/failover drills?
6. What are the available security controls: private subnets, VPN, firewall rules, MFA for administrators, audit logs, vulnerability scanning, WAF/DDoS, encryption at rest/in transit and customer-controlled encryption keys?
7. Where are DNS, CDN/WAF request logs, observability data and technical-support access handled? Can these be configured to avoid non-Kenyan processing of personal/health data?
8. Can Safaricom provide a migration/solution-architecture engagement and a non-production environment for safe rehearsals before production cutover?

## Quote comparison worksheet

Have Safaricom fill the values; don't compare only the VM headline price.

| Cost/feature | Pilot | Production | Notes/assumptions |
|---|---:|---:|---|
| Compute (VMs/containers) |  |  | Include vCPU, RAM, hours, reservation and HA |
| Managed PostgreSQL or DB VMs |  |  | Include licence/support, standby and backups |
| Encrypted SSD/block storage |  |  | Show usable GB, IOPS and expansion |
| Object storage |  |  | Include requests, retrieval and egress |
| Backup/PITR/DR |  |  | State retention, location, RPO and RTO |
| Network/IP/load balancer/WAF |  |  | Include traffic/egress allowance and overage |
| KMS/HSM and security monitoring |  |  | Include key custody and audit-log retention |
| Managed support / migration |  |  | One-time and recurring charges |
| **Total** |  |  | **KES/month and KES/year, tax treatment stated** |

## What we still need to size accurately

Before signing a production capacity quote, an authorised team should collect without placing patient data in this public repository:

- Current live database size, largest record/collection, attachment count and total attachment bytes.
- Active staff/device count, concurrent peak users, read/write rates and busiest reporting periods.
- Annual data/attachment growth, applicable record-retention requirements and whether old records are archived online or offline.
- Target uptime, acceptable downtime, Recovery Point Objective (RPO) and Recovery Time Objective (RTO).
- Network quality at Kisumu/Homa Bay sites and whether local connectivity resilience is needed.

Then validate the chosen configuration with a load test representative of authorised workflows, a restore drill and a monitored pilot. Synthetic repository benchmarks are useful for finding software bottlenecks, but they do not substitute for a private production-volume assessment.
