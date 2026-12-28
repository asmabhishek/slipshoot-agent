# AI Sales Agent — Foundation Stories (Architecture Compliance and Security)

| | |
|---|---|
| **Status** | Draft v0.2. Current focus is **local development** (see section 4.2). Deferred [open questions](./Open_Questions.md) use recommended defaults as provisional assumptions. |
| **Parent document** | [Consolidated requirements and technical stack](./AI_Sales_Agent_Requirements.md) (sections 2.3, 6, 7, 9) |
| **Purpose** | Build the architectural and security foundation **before** feature stories (capture, qualification, follow-up, handover), so every feature inherits the same guarantees. |
| **Rule** | When an open question is answered, the requirements document **and** this plan must be updated (see [Open_Questions.md](./Open_Questions.md), section "Resolution protocol"). |

## 1. Why a foundation first

The requirements impose properties that are expensive to retrofit: no lost leads, idempotent actions, consent checked before every outbound action, single record authority, audited AI claims, data ownership and portability. These are architecture and security concerns, not features. The plan therefore:

1. **Decides and documents** the architecture, threat model and data rules.
2. **Builds a thin, deployable "walking skeleton"** that exercises every layer end to end with fake providers.
3. **Enforces the architecture automatically** (fitness functions in CI) so it cannot silently erode.
4. **Applies security controls as default behaviour**, not as a late review.
5. Exits through a **Foundation Gate** before feature work is accepted.

## 2. Architecture principles and how each is enforced

Principles come from requirements section 2.3. A principle without an automated or reviewable check is only a hope.

| Principle | Enforced by (story) | Check |
|---|---|---|
| One lead, many independent facts | FND-PLT-1, FND-PLT-6 | Separate tables/tracks for identity, stage, permission, tasks and commercial reference; no single "status" column drives all behaviour. |
| Persist first, act later | FND-PLT-3, FND-ARC-1 | Test fails if ingestion request path calls any external provider. |
| Recheck before acting | FND-CMP-2, FND-PLT-5, FND-ARC-1 | Test fails if any outbound adapter is reachable without passing the policy engine at execution time. |
| Grounded or escalated | FND-AI-4, FND-AI-5 | Answers carry citations; low coverage routes to handover (evaluation set). |
| Confirm only on success | FND-PLT-7, FND-AI-5 | Agent tools return real provider results; contract tests assert no optimistic confirmation. |
| Authority is explicit | FND-GOV-2, FND-PLT-7 | Record-authority table implemented as code/config; adapters cannot write non-owned fields. |
| Start simple, design for growth | FND-GOV-2, FND-ARC-1 | Module boundaries enforced by import rules; stateless API; no cross-module table access. |
| Capture is not conversation | FND-PLT-1 | Distinct events: captured, attempted, delivered, replied, useful response. |

## 3. Security baseline (target controls)

Targets are proposals pending [OQ-A03](./Open_Questions.md), which is deferred until local development succeeds. They apply as provisional defaults. Frameworks are used as checklists, not as certification claims.

| Area | Baseline | Stories |
|---|---|---|
| Application security | OWASP ASVS (proposed **Level 2**), OWASP Top 10 | FND-SEC-1, 2, 5, 6 |
| AI/agent security | OWASP Top 10 for LLM Applications: prompt injection, insecure output handling, excessive agency, sensitive data disclosure, unbounded consumption | FND-SEC-11, FND-AI-1, 5 |
| Identity and access | Built-in staff accounts with encrypted credential transport, slow password hashes, lockout and revocable short sessions **[Decision OQ-A02]**; MFA for privileged roles before production (OQ-A19); deny-by-default RBAC with object-level checks | FND-SEC-1, 2 |
| Data protection | TLS in transit; encryption at rest with managed keys; field-level protection for high-risk PII; minimised logging | FND-SEC-4, 8 |
| Secrets | Managed secret store, rotation, no secrets in code, images or logs | FND-SEC-3, FND-ENG-3 |
| Supply chain | Locked dependencies, vulnerability/SAST/secret/container scanning, SBOM, signed artifacts | FND-ENG-3 |
| Cloud and network | Private data tier, least-privilege IAM, per-environment isolation, edge protection | FND-SEC-9 |
| Audit and detection | Append-only audit, security alerts, incident runbook | FND-SEC-7, 10 |
| Resilience | Tested backup/restore, RPO/RTO targets, DR plan | FND-SEC-12 |
| Assurance | Threat model, vulnerability management, pre-go-live penetration test or independent review | FND-GOV-3, FND-SEC-13 |

## 4. Delivery plan (waves)

Estimates are relative (S ≈ 1–2 days, M ≈ 3–5 days, L ≈ 1–2 weeks for one engineer) and will be refined after answers arrive. Waves can overlap where dependencies allow.

| Wave | Theme | Stories | Exit criteria |
|---|---|---|---|
| **0** | Decide and design | FND-GOV-1 to 5 | Architecture, module map, ADRs, threat model, data classification, Definition of Done agreed. Tier-1 open questions answered. |
| **1** | Build the road | FND-ENG-1 to 7, FND-SEC-3 | Empty app deploys to dev through CI/CD with quality gates, scanning, IaC and secret management. |
| **2** | Platform core | FND-PLT-1 to 8, FND-PLT-10, FND-SEC-5, FND-SEC-7, FND-CMP-1, FND-PLT-9 | **Walking skeleton** running locally (staging once OQ-A17 is decided): signed WhatsApp-simulator webhook → stored → queued → policy check → fake reply → visible in portal; replay, DLQ and kill switch demonstrable. |
| **3** | Secure, compliant, AI-ready | FND-SEC-1, 2, 4, 6, 8, 9, 11, 12; FND-CMP-2 to 5; FND-AI-1 to 5 | Auth/RBAC, encryption, hardened network, policy engine, LLM gateway, evaluation harness and knowledge store working with fakes and sample content. |
| **4** | Operate and prove | FND-OPS-1 to 5, FND-SEC-10, 13, FND-ARC-1 to 3 | Dashboards, alerts, runbooks, load/chaos results, restore test, pen-test findings addressed, **Foundation Gate** passed. |
| **Lead** | Lead management (agreed 2026-12-22) | FND-LEAD-1 to 6, **in that build order** | Leads list and statuses, customer → many leads with review queue, behaviour and hot flag, manual leads with assignment and reminders, channel consent and selection, then new sources one at a time. Starts after Wave 2; LEAD-5 also needs CMP-2. |

Feature stories (WhatsApp pilot, qualification, follow-up, handover, reporting) begin after Wave 2 for non-sensitive work and are **accepted** only after the Foundation Gate. The same applies to the lead-management stories (epic E8).

### 4.1 Dependency overview

```
GOV (decisions) ──► ENG (repo, CI, IaC) ──► PLT (core) ──► Walking skeleton (PLT-9)
        │                    │                   │
        └──► SEC-3,5,7 ◄────┘                   ├──► CMP-1,2 ──► AI-1..5
                                                 └──► SEC-1,2,4,6,8,9,11,12
                                      OPS-1..5, SEC-10,13, ARC-1..3 ──► FOUNDATION GATE
PLT-1,3,6 + SEC-7 ──► LEAD-1 ──► LEAD-2 ──► LEAD-3 ──► LEAD-4 ──► LEAD-5 (+CMP-1,2) ──► LEAD-6 (one source at a time)
```

### 4.2 Local-development phase (current focus, decided 2026-12-14)

Per [OQ-A06](./Open_Questions.md), the current goal is a working system on developer machines. Cloud and production work starts only after this succeeds.

| In scope locally | Local adaptation |
|---|---|
| GOV-1, GOV-2, GOV-3, GOV-5 | ADRs record Azure, Azure AI Foundry and the WhatsApp simulator; region ADR waits for OQ-A17. |
| ENG-1, ENG-2 and ENG-3 (run locally and pre-commit), ENG-6, ENG-7 | CI platform choice deferred (OQ-A05); the same checks run locally. |
| PLT-1 to PLT-10 | DB-backed queue; WhatsApp simulator (PLT-10); walking skeleton runs locally. |
| SEC-5, SEC-7, SEC-8 (log redaction, synthetic data) | Simulator signs webhooks with a local test secret. |
| CMP-1, CMP-2 | Policy engine default-deny; the simulator sends nothing real. |
| AI-1 to AI-5, SEC-11 | Azure AI Foundry or fake LLM; **synthetic or redacted data only** until OQ-A18. |
| OPS-1 (local tracing), OPS-3, ARC-1, ARC-2 | Correlated logs and traces locally; fitness functions run locally. |
| LEAD-1 to LEAD-5 | Built on synthetic customers and the WhatsApp simulator; outbound stays default-deny (CMP-2). LEAD-6 sources follow, each when its adapter passes readiness (FR-CH-8). |

**Deferred until local success:** ENG-4, ENG-5, GOV-4, SEC-1, SEC-2 (beyond local stub roles), SEC-3 (cloud part), SEC-4, SEC-6, SEC-9, SEC-10, SEC-12, SEC-13, CMP-3 to CMP-5, OPS-2, OPS-4, OPS-5, ARC-3.

**Provisional defaults** (from deferred questions; confirm before any Azure deployment): tenant identifier in the schema (OQ-A12); Python + TypeScript stack per requirements section 9 (OQ-A05); ASVS L2 and OWASP LLM Top 10 as checklists (OQ-A03); no message content or direct identifiers in third-party tooling (OQ-A16); roles per requirements section 3 (OQ-A14).

## 5. Stories

Format: **As a** role, **I want** capability, **so that** value. "Blocked by" lists [open questions](./Open_Questions.md) that must be answered (or a default accepted) before the story is ready. "Traces" lists the requirement IDs in [AI_Sales_Agent_Requirements.md](./AI_Sales_Agent_Requirements.md).

### Epic E0 — Governance and decisions

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-GOV-1 | As the engineering team, I want an ADR process with initial decisions recorded, so that architecture choices and deviations are traceable. | ADR template and folder exist; ADRs written for: modular monolith, PostgreSQL + pgvector, outbox + managed queue, n8n role boundary, LLM gateway, auth approach, cloud (Azure, OQ-A01), LLM hosting (Azure AI Foundry, OQ-A08), WhatsApp simulator (OQ-A09 interim) and region (later, OQ-A17); each states context, decision, alternatives, consequences, review trigger. | S | — | OQ-A05 (deferred; provisional default) | 2.3, 9 |
| FND-GOV-2 | As an architect, I want a target architecture and module map, so that boundaries and record authority are explicit. | C4 context and container diagrams; module list with allowed dependencies; record-authority table (requirements section 7) mapped to modules; extraction triggers (section 9.5) documented. | M | GOV-1 | OQ-A12 | 7, 9.2 |
| FND-GOV-3 | As the security owner, I want a threat model and security baseline, so that controls are chosen from identified risks. | Data-flow diagram with trust boundaries (webhooks, portal, LLM, vendors, n8n, admin); STRIDE analysis; AI-specific abuse cases (prompt injection, data exfiltration through tools, cost abuse); ASVS level chosen; prioritised mitigations map to stories; reviewed by security owner. | M | GOV-2 | OQ-A03, OQ-A04 | NFR-7, NFR-8 |
| FND-GOV-4 | As the compliance owner, I want a data classification and retention matrix, so that every data type has a handling rule. | Matrix covers leads, customers and their identities, messages, staff-pasted chats (e.g., LinkedIn), transcripts, recordings, summaries (including rejection summaries and sentiment), consent evidence, audit logs, prompts/outputs, backups; each has class, owner, residency, retention, deletion and access rule; unknown values flagged as open questions. | S | GOV-3 | OQ-A11, OQ-A17, OQ-B15 | NFR-8, NFR-9 |
| FND-GOV-5 | As the team, I want Definition of Ready/Done, risk register and RACI, so that quality and security gates are uniform. | DoD includes tests, security checks, ADR if deviating, observability, docs, migration safety, accessibility check; risk register seeded from requirements section 13; named owners for security, compliance, content, escalation. | S | — | OQ-A04 | 13 |

### Epic E1 — Engineering baseline

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-ENG-1 | As a developer, I want a repository skeleton, so that modules and conventions are consistent from day one. | Layout for backend (modular monolith), web portal, infrastructure, docs; each module has public interface and private internals; formatting, linting, typing configured; README with setup and conventions. | M | GOV-2 | OQ-A05 | NFR-14 |
| FND-ENG-2 | As a developer, I want a CI pipeline with quality gates, so that regressions are blocked automatically. | On every PR: format/lint, type-check, unit and integration tests, migration check, build; coverage threshold agreed; required status checks enforced; protected main branch. | M | ENG-1 | OQ-A05 | NFR-14 |
| FND-ENG-3 | As the security owner, I want supply-chain security in CI, so that vulnerable or tampered code is caught early. | Lockfiles; dependency vulnerability scan; static analysis; secret scanning in CI and pre-commit; container image scan; SBOM generated; images signed; critical findings fail the build; exceptions require recorded approval. | M | ENG-2 | OQ-A05 | NFR-7 |
| FND-ENG-4 | As an operator, I want infrastructure as code, so that environments are reproducible and reviewable. | Code provisions **Azure** network, managed PostgreSQL, container hosting, managed queue, object storage, secret and key management, identities and roles, DNS; per-environment isolation; plan reviewed in PR; no manual portal changes for managed resources. **Starts after local development succeeds** (section 4.2). | L | GOV-1 | OQ-A17, OQ-A10, OQ-A15 | NFR-5, NFR-6 |
| FND-ENG-5 | As a developer, I want CD with environment promotion, so that releases are repeatable and reversible. | Deploy to dev automatically; staging/prod with approval; database migrations run safely (backward compatible, tested rollback or forward-fix plan); smoke tests; one-step rollback. | M | ENG-2, ENG-4 | OQ-A05, OQ-A17 | NFR-14 |
| FND-ENG-6 | As a developer, I want a one-command local environment, so that onboarding is fast and safe. | Local stack with database, DB-backed queue, **WhatsApp simulator** (PLT-10) and fake providers; optional connection to Azure AI Foundry with synthetic data only; redacted or synthetic seed data only; works on the team's operating systems (including Windows); documented in README. | M | ENG-1 | OQ-A05 (deferred; provisional default) | NFR-7 |
| FND-ENG-7 | As an operator, I want typed configuration and feature flags, so that behaviour changes without code edits and secrets stay out of the repo. | Validated settings at startup (fail fast); per-environment config; no secrets in config files; flag system supports per-channel and global switches. | S | ENG-1 | — | FR-ADM-1, FR-ADM-4 |

### Epic E2 — Platform core

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-PLT-1 | As the system, I want a database baseline, so that records are consistent, auditable and portable. | Migration tooling; schema conventions (identifiers, timestamps, soft-delete rules); core tables: raw event, customer and customer identity (phone, email, platform handles including LinkedIn URL), lead (many per customer, with status history), conversation, message, consent, task/job, outbox, audit; separate tracks for identity, stage, permission, tasks, commercial reference; business/tenant identifier included (provisional default, OQ-A12); backups enabled when deployed to Azure. | L | ENG-1 (local); ENG-4 (Azure) | OQ-A12 (deferred; provisional default) | Section 4, NFR-1, NFR-9 |
| FND-PLT-2 | As an integrator, I want a consistent API baseline, so that clients and tests behave predictably. | Versioned REST API; standard error format; request validation; pagination; correlation ID on every request/log; OpenAPI published; health and readiness endpoints. | M | ENG-1 | — | NFR-10 |
| FND-PLT-3 | As the business, I want idempotent, durable ingestion, so that no lead is lost or duplicated. | Endpoint verifies authenticity hook, stores raw event, enforces idempotency key and unique external ID, acknowledges within target time (proposed < 2 s), never calls providers inline; malformed/unauthenticated events are quarantined with reason and replayable. | M | PLT-1, PLT-2 | — | FR-CAP-2–4, FR-CAP-8, NFR-1, NFR-2 |
| FND-PLT-4 | As the system, I want a transactional outbox and worker framework, so that work is reliably queued and retried. | Outbox written in same transaction as state change; publisher behind a queue interface (DB-backed locally; Azure managed queue later); workers with concurrency control, exponential back-off with limits, dead-letter handling and replay command; poison messages isolated. | L | PLT-1 | OQ-A17 (Azure queue only) | NFR-2, NFR-3 |
| FND-PLT-5 | As the business, I want a durable scheduler, so that follow-ups survive restarts and re-evaluate policy at execution. | Due-time rows with safe claiming; recovery after restart without a burst of late contacts (rate-limited catch-up); policy re-evaluated when executed; no schedule-time decisions are trusted. | M | PLT-4 | OQ-B06 | FR-FU-6, FR-FU-4 |
| FND-PLT-6 | As the system, I want a lifecycle state-machine framework, so that stale or out-of-order events cannot corrupt state. | Declarative transitions with reason codes and history; late events cannot reopen opted-out leads or undo confirmed bookings; property tests cover out-of-order sequences. | M | PLT-1 | — | 4.1, A7 |
| FND-PLT-7 | As an integrator, I want a provider adapter framework with contract tests, so that vendors are replaceable and failures contained. | Interfaces for messaging, LLM, calendar, voice, email, business system; fake provider for each; timeouts, retries, circuit breaker, idempotency keys on sends/bookings; contract-test suite; adapters return real results (no optimistic success); non-owned fields cannot be written; the WhatsApp simulator and the live WhatsApp adapter pass the same contract tests. | L | PLT-4 | OQ-A09 (live adapter only), OQ-A15, OQ-B08 | FR-INT-1, NFR-2, NFR-3 |
| FND-PLT-8 | As an operator, I want kill switches, so that automated activity can be stopped instantly. | Global outbound, per-channel and per-provider switches; takes effect without deployment; audited; tested. | S | ENG-7 | — | FR-ADM-4 |
| FND-PLT-9 | As the team, I want a walking skeleton, so that the architecture is proven end to end early. | **Locally first** (in staging once OQ-A17 is decided): signed **WhatsApp simulator** webhook (including a click-to-WhatsApp referral) → stored → queued → worker → identity match → policy stub → agent reply through Azure AI Foundry or a fake LLM → simulator shows delivery/read status → portal view; duplicate delivery produces one lead; provider outage leaves work pending and recoverable; replay and kill switch demonstrated; traces correlate end to end. | L | PLT-3–8, PLT-10, SEC-5, SEC-7, OPS-1 (basic) | — | A1, A5 |
| FND-PLT-10 | As a developer, I want a WhatsApp simulator, so that the full WhatsApp journey can be built and tested locally before live endpoints exist. | Follows the WhatsApp Business Platform contract: signed inbound webhooks (text, media references, click-to-WhatsApp referral data), outbound send API, delivery/read/failed status callbacks, templates and session-window rules. A CLI or simple UI triggers prospect messages and completes transactions. Injects duplicates, out-of-order events, delays and provider errors. Switching to live endpoints needs configuration only. Cannot be enabled in production. Shares the contract-test suite with the live adapter (PLT-7). | M | ENG-1, PLT-2 | — | FR-CH-1, FR-CH-9, A5 |

### Epic E3 — Security

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-SEC-1 | As staff, I want secure sign-in, so that only verified people reach the portal and APIs. | Built-in staff accounts **[Decision OQ-A02]**: username/password encrypted in the browser with a one-time server key and single-use nonce (on top of TLS); salted scrypt hashes; secure HttpOnly SameSite=Strict session cookie; idle and absolute session timeout and revocation; brute-force lockout; admin-created personal accounts only (no shared accounts) with forced change of the temporary password; MFA for privileged roles before production (OQ-A19). Delivered by [PROD-07](./Dev_Production_Rollout_Stories.md). | M | ENG-5 | OQ-A19 (MFA criterion only) | FR-ADM-2, FR-ADM-6 |
| FND-SEC-2 | As the business, I want role-based access, so that people see only what they need. | Roles (admin, sales, manager, content owner, compliance, operator) with permissions as configuration; deny-by-default; object-level checks (e.g., sales sees assigned leads where configured); automated authorization tests per endpoint; privileged actions audited. | M | SEC-1, PLT-1 | OQ-A12, OQ-A14 | FR-ADM-2 |
| FND-SEC-3 | As the security owner, I want managed secrets, so that credentials are never exposed. | All credentials in the secret manager; rotation procedure; runtime retrieval with least-privilege identity; no secrets in code, images, logs or CI output; break-glass process documented. Locally: secrets kept outside the repo (non-committed file or local secret store). | S | ENG-4 | OQ-A17 | NFR-7 |
| FND-SEC-4 | As the business, I want encryption and key management, so that stolen data is unreadable. | TLS 1.2+ everywhere including internal calls where supported; encryption at rest for database, object storage and backups; managed keys with rotation; field-level protection or hashing for high-risk PII lookup keys as decided in the data matrix. | M | ENG-4, GOV-4 | OQ-A17, OQ-A11 | NFR-7 |
| FND-SEC-5 | As the security owner, I want hardened webhook endpoints, so that forged or replayed events are rejected. | Per-provider signature verification; timestamp/nonce replay protection; payload size limits and schema validation; rate limiting; provider IP allow-listing where supported; rejected events logged without sensitive content. The simulator signs webhooks with a local test secret so verification is exercised locally. | M | PLT-3 | OQ-A09 (live only), OQ-A15 | NFR-7, FR-CAP-3 |
| FND-SEC-6 | As a user, I want the web portal and APIs hardened, so that common attacks fail. | Input validation and output encoding; CSRF/CORS policy; security headers and CSP; SSRF protection for any URL fetching; safe file upload handling (type, size, scanning); rate limiting; no sensitive data in URLs; ASVS L2 checklist passed for implemented scope. | M | PLT-2, SEC-1 | OQ-A03 | NFR-7 |
| FND-SEC-7 | As the compliance owner, I want an append-only audit trail, so that actions and data access are accountable. | Records who/what/when/why for state changes, AI decisions, policy decisions, handovers, config and permission changes, and PII access; tamper-evident; not editable through the application; retention per matrix. | M | PLT-1 | OQ-A11 | NFR-7, FR-ADM-5 |
| FND-SEC-8 | As the privacy owner, I want PII protection by default, so that personal data does not leak through logs, tests or screens. | Central log redaction; masking in UI unless role requires; data minimisation in events; tooling to produce redacted test data; no production data outside production; policy on what conversation content may reach third-party tooling. | M | PLT-2, GOV-4 | OQ-A11, OQ-A16 | NFR-7, NFR-8 |
| FND-SEC-9 | As the operator, I want hardened cloud and network configuration, so that the attack surface is minimal. | Database and queue not publicly reachable; least-privilege IAM per workload; separate accounts/projects per environment; egress restricted to known providers where practical; WAF/edge protection; baseline benchmark checks (e.g., CIS) automated. | M | ENG-4 | OQ-A17, OQ-A10 | NFR-7 |
| FND-SEC-10 | As the security owner, I want detection and incident response, so that attacks and breaches are handled quickly. | Alerts for auth anomalies, privilege changes, webhook rejection spikes, unusual data export, secret access; incident runbook with roles, severity, communications and notification duties; tabletop exercise completed. | M | OPS-1, SEC-7 | OQ-A04, OQ-A07 | NFR-8, NFR-10 |
| FND-SEC-11 | As the business, I want the AI agent constrained against abuse, so that it cannot be manipulated into unsafe actions or disclosures. | Prompt-injection defences (untrusted content separated, instructions not overridable by messages); tool allow-list with typed argument validation and per-tool authorization; no secrets in prompts; PII minimisation before model calls per policy; output checks for restricted claims and data leakage; token/minute/cost limits; adversarial evaluation set maps to OWASP LLM Top 10 and runs in CI. | L | AI-1, AI-5 | OQ-A18 | FR-AGT-4, FR-KB-4–6, NFR-13 |
| FND-SEC-12 | As the business, I want tested backup and recovery, so that data survives failures and attacks. | Automated encrypted backups; point-in-time recovery; restore drill executed and timed against RPO/RTO; restore procedure documented; backup retention aligned to deletion rules. | M | PLT-1, ENG-4 | OQ-A07, OQ-A11 | NFR-6 |
| FND-SEC-13 | As the security owner, I want vulnerability management and independent assurance, so that residual risk is known before go-live. | Patch/vulnerability SLAs by severity; scheduled scans; penetration test or independent review of the foundation and first channel; findings tracked to closure or accepted risk. | M | Wave 3 complete | OQ-A13 | NFR-7 |

### Epic E4 — Privacy and compliance foundations

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-CMP-1 | As the compliance owner, I want a central consent and suppression store, so that permissions are evidenced and opt-outs honoured everywhere. | Records evidence, purpose, channel, market, timestamp and withdrawal; single suppression list consulted by every outbound path; opt-out takes effect immediately and is not overridden by imports or scores. | M | PLT-1 | OQ-B01 | FR-CON-1, 2, 5 |
| FND-CMP-2 | As the compliance owner, I want a configurable contact policy engine, so that outbound actions follow market and channel rules. | Rules by market/channel: hours, frequency caps, identification/AI disclosure, template and window rules, recording rules; default-deny when a rule is missing or unapproved; evaluated at execution time; decision and reason logged; unit tests per rule. | L | CMP-1, PLT-5 | OQ-B01, OQ-B06 | FR-CON-3, 4 |
| FND-CMP-3 | As the compliance owner, I want a vendor and sub-processor register with residency settings, so that data location and processing terms are known. | Register records purpose, data shared, location, retention, deletion/export capability, agreement status; deployment honours residency choice; no vendor enabled without register entry and approval; initial entries: Azure (hosting) and Azure AI Foundry (LLM). | S | GOV-4 | OQ-A17, OQ-A18, OQ-A09, OQ-A16 | NFR-8, NFR-9 |
| FND-CMP-4 | As the privacy owner, I want retention, deletion and data-subject request workflows, so that data rights can be honoured. | Retention jobs per matrix; export and erasure of a person's data across tables, object storage, vendor stores and logs; legal-hold support; handling of backups documented; actions audited. | L | GOV-4, SEC-7 | OQ-A11, OQ-B15 | NFR-8 |
| FND-CMP-5 | As the business owner, I want full export and an exit test, so that I retain ownership and can leave a supplier. | Documented schema and export format for leads, history, approved content, prompts and workflow definitions; automated export of a sample dataset; rebuild-from-export rehearsal documented. | M | PLT-1 | — | NFR-9, A11 |

### Epic E5 — AI foundation

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-AI-1 | As the system, I want an LLM gateway, so that models are replaceable, measured and bounded. | Provider-neutral interface with **Azure AI Foundry** as the first provider (OQ-A08) and a fake provider for tests; routing by task; timeouts, retries, fallbacks; token and cost accounting per conversation; hard limits; redacted request/response logging per policy; no provider-specific code outside the gateway; locally only synthetic or redacted data is sent. | M | PLT-7 | OQ-A18, OQ-A16 | NFR-12 |
| FND-AI-2 | As a reviewer, I want prompt and model versioning, so that every conversation can be explained and reproduced. | Versioned prompts and policies; each conversation stores prompt, model and knowledge versions; change history and approval recorded. | S | AI-1 | — | FR-ADM-5 |
| FND-AI-3 | As the team, I want an evaluation harness, so that quality and safety are measured before every change. | Golden sets for Hindi, Hinglish and English (the only pilot languages, OQ-B16); cases for objections, unsupported questions, restricted claims and adversarial prompts; thresholds agreed; runs in CI on prompt, model or knowledge change; results stored. | L | AI-1 | OQ-B17 | NFR-13, A12 |
| FND-AI-4 | As the content owner, I want a knowledge store with versioning and citations, so that answers are grounded and auditable. | Document model with owner, product, market, language, version, status and effective dates; ingestion pipeline; hybrid retrieval; citations returned; retired content excluded; approval workflow stub. | L | PLT-1 | OQ-B09 | FR-KB-1–5 |
| FND-AI-5 | As the business, I want an agent runtime skeleton, so that behaviour is controlled, testable and tool-driven. | State machine plus typed tool interface; pre- and post-model guardrails; side effects only through tools; grounded-or-escalate rule; never states confirmation before real success; works with fake providers. | L | AI-1, AI-4, PLT-6, PLT-7 | — | FR-AGT-4, 7 |

### Epic E6 — Observability and operations

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-OPS-1 | As an operator, I want logs, metrics and traces correlated by lead and conversation, so that issues are diagnosable. | OpenTelemetry-compatible instrumentation across API, workers, scheduler, adapters; structured logs without sensitive data; baseline dashboards (capture delay, queue age, errors, provider latency). | M | PLT-2 | OQ-A16 | NFR-10 |
| FND-OPS-2 | As an on-call person, I want alerts and runbooks, so that failures are acted on quickly. | Alerts for oldest pending action, DLQ growth, webhook failures, provider errors, cost spikes, failed handovers; each alert has an owner and runbook; escalation path defined. | M | OPS-1 | OQ-A04, OQ-A07, OQ-A10 | NFR-10 |
| FND-OPS-3 | As an operator, I want operational tools, so that I can recover without database edits. | View and replay dead-letter items and quarantined events; provider status; kill switches; all actions audited and permission-controlled. | M | PLT-4, SEC-2 | — | NFR-3 |
| FND-OPS-4 | As the team, I want load and failure tests, so that behaviour under stress is known. | Load test of the walking skeleton against targets from discovery; failure tests: provider down, queue backlog, database failover, duplicate storm, late replay; results recorded; no lost leads. | M | PLT-9 | OQ-B12, OQ-A07 | NFR-4–6, A13 |
| FND-OPS-5 | As the business owner, I want cost visibility and alerts, so that usage does not run away. | Per-provider and per-conversation cost views; budget thresholds and alerts; call-duration/token limits configurable. | S | AI-1, OPS-1 | OQ-B13 | NFR-12 |

### Epic E7 — Architecture compliance and quality gates

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-ARC-1 | As the architect, I want automated architecture fitness functions, so that rules are enforced continuously. | CI fails when: modules import across forbidden boundaries; ingestion calls a provider inline; an outbound adapter is invoked without the policy engine; an external write lacks an idempotency key; a migration is destructive without approval; a table is accessed outside its owning module. | M | ENG-2, PLT-3, CMP-2 | — | Section 2.3 |
| FND-ARC-2 | As the team, I want an architecture compliance review process, so that deviations are deliberate. | PR template with architecture/security checklist; ADR required for any deviation; periodic architecture review; exceptions have owner and expiry. | S | GOV-1, GOV-5 | — | NFR-14 |
| FND-ARC-3 | As the business owner, I want a Foundation Gate, so that feature work starts on a proven base. | Checklist passed and demonstrated: walking skeleton; idempotency and duplicate tests; outage recovery; kill switch; policy default-deny; RBAC tests; secrets and scanning clean; restore test; evaluation harness running; threat model mitigations implemented or accepted; pen-test findings dispositioned; runbooks reviewed; open questions blocking features resolved or defaulted. | S | All Wave 0–4 stories | OQ-A13 | All |

### Epic E8 — Lead management (agreed 2026-12-22)

Build in this order. Each story reuses the foundation (state machine, audit, policy engine, adapters) rather than adding its own.

| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |
|---|---|---|---|---|---|---|
| FND-LEAD-1 | As a salesperson, I want one Leads page with statuses and filters, so that I can see who needs attention without switching lists. | One leads list (no separate tables) with tabs Open / Confirmed / Rejected; statuses New, Contacted, Interested, Waiting for customer, Confirmed (order placed), Rejected / lost, Not reachable, Opted out, mapped to the lifecycle per requirements section 4.2; Not reachable appears in Open and Opted out appears only through its status filter; filters for status, source platform, contact channel, date range and assigned salesperson, plus search by name or phone; the agent sets status through a state-machine-validated tool; staff change status in the portal; every change recorded in the append-only history (who or which agent, when, from, to, note) and visible on the lead; leaving Opted out does not lift suppression (CMP-1); staff may set Confirmed, while the agent may do so only from a confirmed commercial record; personal data masked per role (SEC-8). | L | PLT-1, PLT-6, SEC-7, SEC-2 (local stub roles) | OQ-A14 (deferred; provisional default) | FR-LEAD-1–3, 4.2, A15 |
| FND-LEAD-2 | As a salesperson, I want each customer to hold all their leads with reliable identity matching, so that returning customers are recognised and duplicates are controlled. | Customer with many leads and identities (normalised phone, email, WhatsApp, Instagram, LinkedIn URL); exact, name-only or unclear matches between distinct records are suggested in a review queue showing candidates and evidence; no cross-record attach, merge or context sharing until a reviewer confirms the match; same-channel repeat messages continue their existing conversation and active lead; confirmed merges are audited and reversible by a split that restores customers, leads, identities and history; a new message continues the last open lead, or creates a new lead under the same customer when the last lead is Confirmed, Rejected or Opted out; an opted-out lead stays closed and suppression remains until the consent workflow lifts it; tests include shared phone numbers across channels and a late duplicate event. | L | LEAD-1, PLT-3 | — | FR-ID-1–5, A14, OQ-B22 |
| FND-LEAD-3 | As a sales manager, I want rejection summaries, customer behaviour and a hot-lead flag, so that we learn why leads are lost and act on strong buyers. | On Rejected / lost, the agent drafts a conversation summary and customer sentiment (stored with prompt and model versions, AI-2); staff can edit it, edits audited; no mandatory reason pick-list; per-customer counts of enquiries, conversions and price questions, traceable to leads; "price checker" label from a configurable rule, shown with its counts; hot flag when confirmed identities appear on 2+ platforms; sales notified, with notifications capped per configurable limit; the agent keeps talking until a person takes over (FR-HAND-4); hot flag kept separate from the hot/warm/cold score. | M | LEAD-2, AI-2, AI-5 | OQ-B21 (configurable placeholders until answered) | FR-LEAD-4–6, 11 |
| FND-LEAD-4 | As a salesperson, I want to add leads by hand and get assigned follow-ups, so that LinkedIn, personal calls and meetings are not lost. | Staff create a lead with customer details, source (LinkedIn, phone call, meeting, added by hand), LinkedIn profile URL and pasted or summarised chat; the entry goes through identity matching (LEAD-2) and appears in the customer timeline marked as staff-entered; pasted text is stored as untrusted content; no LinkedIn automation or scraping exists (FR-CH-10); a manager assigns and reassigns leads, audited; the assigned salesperson sees a portal reminder when the follow-up date is due and an overdue list; no agent assistance on these chats (OQ-B18) and no browser extension (OQ-B19). | M | LEAD-2, PLT-5, SEC-2 | OQ-A14 (deferred; provisional default) | FR-LEAD-7–9, FR-CH-10, A17 |
| FND-LEAD-5 | As the compliance owner, I want channel choice to follow consent and customer preference, so that customers are contacted only where allowed and in the way they prefer. | Replies go on the inbound channel; agent-started contact (first contact, follow-ups, reminders) uses the preferred channel, else WhatsApp > Phone call > Email > Instagram messages, skipping channels not enabled, not permitted (no consent and no customer-first message) or suppressed; staff can set a preferred channel per customer, audited, which cannot bypass consent or the policy engine; a channel switch happens only after the customer agrees and the agreement is stored as consent evidence (CMP-1); the agent uses same-channel history for continuity but uses cross-channel history (and may mention it) only for identities confirmed by staff, never for records in the review queue; tests per rule. | M | LEAD-2, CMP-1, CMP-2, AI-5 | OQ-B01 (outbound stays default-deny until answered) | FR-CON-6, 7, FR-CH-11, 12, FR-AGT-8, A16 |
| FND-LEAD-6 | As the business, I want new lead sources added one at a time, so that each is proven before the next. | Order: Meta/Instagram ads, Instagram messages, Google Ads, website form, email, spreadsheet import; each through an adapter normalised to the common schema with source platform and contact channel recorded separately; authenticity verified, idempotent, quarantine on failure; identity matching and lead routing (LEAD-2) and channel rules (LEAD-5) apply; appears in the Leads page source filter; enabled only after readiness evidence (FR-CH-8) and in its requirement's phase; spreadsheet import maps identifiers and ownership, applies suppression, is reviewed on a sample and is not treated as a new marketing enquiry (FR-CAP-7). | L (M per source) | LEAD-2, LEAD-5, PLT-7, SEC-5 | OQ-A15 (live endpoints only) | FR-CAP-1, 2, 5, 7, FR-CH-2–5, FR-CH-8 |

## 6. Foundation Gate checklist

- [ ] Replay the [mixed delivery and checkout scenario](../simulator/README.md#delivery-and-handoff-test) against the offline provider and configured chat deployment (`gpt-6-luna`). Verify FR-AGT-4a/4b/4c and FR-AGT-6: preserve the selected quantity, distinguish a name continuation from an address, reject profane or mismatched-PIN addresses, escalate abusive messages calmly, route handover automatically (`Salesperson -> Manager -> Agent`), and reject legacy invalid addresses even on YES.

- [ ] Architecture, module map and ADRs approved (GOV-1, 2)
- [ ] Threat model complete; mitigations traced to stories (GOV-3)
- [ ] CI/CD, scanning, IaC and secrets in place (ENG, SEC-3)
- [ ] Walking skeleton green locally, then in staging (PLT-9)
- [ ] WhatsApp simulator and live adapter pass the same contract tests; live endpoints verified (PLT-10, OQ-A09)
- [ ] Every `Provisional` default confirmed or replaced by an answered question
- [ ] Idempotency, replay, DLQ and kill switch demonstrated (PLT-3–5, PLT-8)
- [ ] Policy engine denies by default; opt-out enforced everywhere (CMP-1, 2)
- [ ] Auth, MFA and RBAC tested (SEC-1, 2)
- [ ] Encryption, network and cloud hardening verified (SEC-4, 9)
- [ ] Audit trail and PII protections verified (SEC-7, 8)
- [ ] Agent constrained; evaluation harness passing thresholds (SEC-11, AI-3)
- [ ] Backup **restore** drill completed (SEC-12)
- [ ] Observability, alerts and runbooks reviewed (OPS)
- [ ] Load and failure tests recorded (OPS-4)
- [ ] Independent review/pen-test findings dispositioned (SEC-13)
- [ ] Architecture fitness functions passing (ARC-1)
- [ ] Requirements document updated for every resolved question (see protocol)

## 7. What follows the gate

Feature epics (see requirements section 5): WhatsApp pilot journey, query-first qualification, information-sent follow-up, human handover, reporting and admin. Lead management (epic E8) follows the same rule. These reuse the foundation rather than recreating ingestion, policy, scheduling, audit or AI controls.

## 8. Assumptions in this plan

- The stack follows requirements section 9. The cloud is **Azure** (OQ-A01) and the agent runs on **Azure AI Foundry** (OQ-A08). Staff sign in with built-in accounts (OQ-A02). Choosing a different queue may change the ENG, SEC and PLT stories.
- Work is **local-first** (section 4.2). Deferred questions use recommended defaults provisionally, and those defaults are confirmed before any Azure deployment.
- Security targets (ASVS L2, MFA for privileged users, pre-go-live independent review) are proposals pending OQ-A03 and OQ-A13.
- Sizes assume a small team and managed services; they are not commitments.
- No legal conclusions are drawn here; market rules require qualified review (OQ-B01).
- **Decision OQ-B20 (product owner, 2026-12-22):** Not reachable appears in Open; Opted out appears only through its status filter; staff or a confirmed commercial record may set Confirmed; a message after Opted out creates a new lead while suppression remains until the consent workflow lifts it (LEAD-1, LEAD-2; requirements sections 4.2, 5.2 and 5.15).
- **Decision OQ-B22 (product owner, 2026-12-22):** exact identity matches between distinct records are suggestions for staff review, not automatic merges. Pending candidates remain separate and share no cross-channel context; repeat messages from the same channel identity continue their existing conversation and active lead (LEAD-2, LEAD-5; requirements section 13).
- LinkedIn is staff-handled only; no LinkedIn integration is built (requirements FR-CH-10).
