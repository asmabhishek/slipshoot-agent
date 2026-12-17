# AI Sales Agent — Open Questions

| | |
|---|---|
| **Status** | Partly answered (2026-12-14). Current focus is **local development only**. Most cloud and security questions are deferred until local development succeeds. |
| **Related** | [Requirements](./AI_Sales_Agent_Requirements.md) · [Foundation stories](./Foundation_Stories.md) |
| **Owner of answers** | Business owner (with security, compliance and sales owners where indicated) |

## ⚠️ Resolution protocol — read before answering

**Once a question is resolved, the requirement document MUST be updated.** An answer that lives only in this file or in chat is not a decision.

When a question is answered:

1. **Record it here:** set Status to `Resolved` (or `Defaulted` if the recommended default was accepted), fill **Answer / decision**, and add the date and who decided.
2. **Update the requirements document** [AI_Sales_Agent_Requirements.md](./AI_Sales_Agent_Requirements.md) in every section listed under **Update on resolution**: change wording, requirement phase/priority, the stack table, acceptance criteria and section 14 as needed. Add an entry to its Document history.
3. **Update the [Foundation stories](./Foundation_Stories.md):** remove the question from each story's *Blocked by*, adjust acceptance criteria, size or dependencies, and change the wave plan if needed.
4. **Cascade:** if the answer contradicts or enables other questions, update those rows too.
5. **Do not invent answers.** If an answer is ambiguous, partial or conflicts with an existing requirement, ask a follow-up instead of guessing.

The agent **`requirements-steward`** and the skill **`resolve-open-questions`** perform steps 1–5. See [`.github/agents/requirements-steward.agent.md`](../.github/agents/requirements-steward.agent.md) and [`.github/skills/resolve-open-questions/SKILL.md`](../.github/skills/resolve-open-questions/SKILL.md). To use them, give the agent the question IDs and your answers, for example: *"OQ-A01: AWS, Mumbai region; OQ-A02: Google Workspace SSO."*

**Status values:** `Open` · `Resolved` · `Defaulted` (recommended default accepted) · `Deferred` (explicitly postponed; state until when) · `Superseded`.

## How to answer

- Answer in the **Answer / decision** column, or tell the agent in chat by question ID.
- "Use the default" is a valid answer; the agent records it as `Defaulted`.
- The **Blocks** column uses short story IDs: `ENG-4` means `FND-ENG-4` in the Foundation stories.
- "Don't know yet" is also valid; say who will find out and by when. The affected stories stay blocked or proceed on the default, as noted.

## Current phase: local development (decided 2026-12-14)

- **Scope:** local development only. Azure environments, live WhatsApp and production controls come after local development succeeds.
- **Decided:** Azure is the cloud (OQ-A01). The agent runs on Azure AI Foundry (OQ-A08). WhatsApp is the first channel (OQ-B03). Locally, a **WhatsApp simulator** triggers and completes transactions, including Meta click-to-WhatsApp referral data. Live endpoints are used only in production (OQ-A09). Languages are Hindi and English only (OQ-B16). There are no cloud environments yet (OQ-A06).
- **Deferred questions:** the business owner will answer these after local development succeeds. Until then, local work uses each question's **recommended default as a provisional assumption**, recorded as `Provisional` in the Foundation stories. Each assumption must be confirmed or changed when the question is answered. A provisional default is not a decision and must not be presented as one.
- **Local data rule:** only synthetic or redacted data is used locally, including in calls to Azure AI Foundry (existing NFR-7 and FND-SEC-8). This lets the personal-data policy (OQ-A18) wait.

## Priority order (re-established 2026-12-14)

| Tier | Questions | Why |
|---|---|---|
| **Now — local development** | OQ-B09, B05, B04, B02, B17 | Sample catalogue content, minimum fields, outcome, prospect segment and a Hindi/Hinglish reviewer shape the local agent, knowledge store and evaluation sets. Defaults can be used until these are answered. |
| **Before outbound behaviour is finalised** | OQ-B06, B07, B10, B01 | Follow-up cadence, scoring, human coverage and market rules. Locally the policy engine is default-deny, and the simulator sends nothing real. |
| **Deferred — answer after local success** | OQ-A02, A03, A04, A05, A07, A10, A11, A12, A13, A14, A15, A16, A17, A18 | Azure setup, identity, security targets, CI, recovery, n8n, retention, tenancy, roles, domains, observability, LLM data policy and assurance. |
| **Before production / go-live** | OQ-A09 (live WhatsApp), B08, B11, B12, B13, B15 | Live channel, commercial system, measurement baseline, volumes, budget and recording policy. |

## Part A — Architecture, security and operations (foundation)

| ID | Question | Recommended default | Blocks | Update on resolution | Status | Answer / decision |
|---|---|---|---|---|---|---|
| OQ-A01 | **Cloud provider, account ownership and region.** Is there an existing cloud agreement or preference? Who owns the accounts (business, not supplier)? Must data stay in a particular country or region? | Choose one major cloud with a region meeting the data-residency answer; accounts owned by the business; separate account/project per environment. | — (remaining blocks moved to OQ-A17) | Req §9.1 (hosting, queue), §9.4, NFR-8/9, §14 | Resolved | **Azure** for hosting and most infrastructure (business owner, 2026-12-14). Region, subscription ownership, environments and residency are moved to OQ-A17. |
| OQ-A02 | **Identity provider and sign-in.** Which identity system do staff use (Google Workspace, Microsoft Entra, other, none)? Is MFA mandatory? | Use the existing provider via OIDC; MFA mandatory for admin, compliance and manager roles. | SEC-1, SEC-2 | Req §9.1 (portal auth), FR-ADM-2, NFR-7 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A03 | **Security and compliance targets.** Which data-protection laws and frameworks apply (e.g., regional privacy law, ISO 27001/SOC 2 expectations from customers or partners)? Accept OWASP ASVS Level 2 as the application baseline? | ASVS L2 and OWASP LLM Top 10 as checklists; no formal certification at launch. | GOV-3, SEC-6 | Req NFR-7/8, §9, Foundation §3 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A04 | **Security owner and incident contact.** Who approves security risk exceptions, receives alerts and leads an incident? Is there out-of-hours coverage? | One named security owner and one deputy; business-hours coverage for pilot with documented escalation. | GOV-3, GOV-5, SEC-10, OPS-2 | Req §3 roles, NFR-6/10, Foundation GOV-5 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A05 | **Source control, CI/CD platform and team.** Which repository host and CI system? How many developers, and which languages are they comfortable with? Any restrictions on local development (e.g., Windows)? | Hosted Git platform with its built-in CI; protected main branch; stack per Req §9 if the team can support Python and TypeScript. | GOV-1, ENG-1, ENG-2, ENG-3, ENG-5, ENG-6 | Req §9.1 (testing, hosting), NFR-14 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. Local development is the current focus. |
| OQ-A06 | **Environments and budget for them.** Which environments (dev, staging, production) and what monthly infrastructure ceiling? | Dev, staging and production; staging scaled down; ceiling set in OQ-B13. | — (moved to OQ-A17) | Req §8, §9.1, NFR-12 | Resolved | **Local development only** for now (business owner, 2026-12-14). Azure environments (dev, staging, production) are decided after local development succeeds; see OQ-A17. |
| OQ-A07 | **Availability and recovery targets.** Acceptable data loss (RPO), recovery time (RTO), downtime, and support hours? | RPO ≤ 15 minutes via point-in-time recovery; RTO ≤ 4 hours; business-hours support for the pilot. | SEC-10, SEC-12, OPS-2, OPS-4 | Req NFR-4, NFR-6, §8.4 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A08 | **LLM provider policy.** Which providers are approved? Is vendor training on your data prohibited? May personal data (names, phone numbers, message text) be sent to the model, and from which region? | Approved providers with no-training and minimal-retention terms; mask direct identifiers where not needed for the answer; region follows OQ-A01. | — (data policy moved to OQ-A18) | Req §9.1 (LLM layer), NFR-8, FR-AGT-4 | Resolved | The agent and its models are hosted on **Azure AI Foundry**, behind the provider-neutral LLM gateway (business owner, 2026-12-14). Model choice, personal-data handling, no-training/retention terms and region are moved to OQ-A18. |
| OQ-A09 | **WhatsApp setup.** Is the business account verified? Direct Cloud API or an approved BSP? Which phone number will be used, and is it already in use on the WhatsApp app? | Direct Cloud API if verification is complete; otherwise a BSP. Use a dedicated number. | PLT-7, SEC-5, CMP-3 (live adapter only; simulator unblocked) | Req FR-CH-1, §9.1 (WhatsApp), §9.4 | Deferred | **Interim decision:** locally, a **WhatsApp simulator** triggers and completes transactions, including Meta click-to-WhatsApp referral data. Endpoints switch to the live WhatsApp Business Platform for production (business owner, 2026-12-14). Account verification, direct Cloud API or BSP, and the phone number are deferred until production preparation. |
| OQ-A10 | **n8n hosting and governance.** Self-hosted or managed? Who may create or change workflows, and how are they reviewed and versioned? | Self-hosted in the private network if team can operate it; workflows exported to version control; no direct database writes. | ENG-4, SEC-9, OPS-2 | Req §9.1 (workflow), FR-ADM-1 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A11 | **Data classification and retention.** How long may each data type be kept (messages, transcripts, recordings, consent evidence, audit logs, backups)? How are deletion requests handled and by whom? | Keep conversation content only as long as needed for sales (e.g., 12 months from last activity, to be confirmed); consent evidence and audit logs longer; no recordings until approved. | GOV-4, SEC-4, SEC-7, SEC-8, SEC-12, CMP-4 | Req NFR-8/9, FR-CON-1, §10 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A12 | **Tenancy.** Design a business/tenant identifier into the data model from day one, even though a single business launches first? | Yes — cheap now, costly to add later; no multi-tenant features yet. | GOV-2, PLT-1, SEC-2 | Req §2.2, §9.5, NFR-5 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. Provisional: tenant identifier included in the local schema. |
| OQ-A13 | **Independent assurance.** Is a penetration test or external security review expected before go-live? Budget and timing? | Yes, scoped to the foundation and first channel before real customer traffic. | SEC-13, ARC-3 | Req §12 (A10), §13 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A14 | **Users and roles.** Who will use the portal, how many, and what must each role see (especially customer personal data and conversation content)? | Roles per Req §3; sales sees conversations for assigned leads; managers see aggregated data; compliance sees consent and audit. | SEC-2 | Req §3, FR-ADM-2 | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A15 | **Domains and email.** Which domain and subdomains will be used for the portal, webhooks and email? Who controls DNS? Is a sending domain available for SPF/DKIM/DMARC? | Dedicated subdomains per purpose; DNS controlled by the business. | ENG-4, PLT-7, SEC-5 | Req FR-CH-4, §9.1 (email, hosting) | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A16 | **Observability and conversation content.** May conversation content be sent to third-party logging, monitoring or LLM-tracing tools? | No message content or direct identifiers in third-party tooling; content only in the primary database and the approved LLM provider. | SEC-8, CMP-3, AI-1, OPS-1 | Req NFR-7/10, §9.1 (observability) | Deferred | Deferred until local development succeeds (business owner, 2026-12-14). Local work uses the recommended default provisionally. |
| OQ-A17 | **Azure region, subscription ownership, environments and data residency.** Which Azure region(s)? Who owns the subscriptions? Which environments (dev, staging, production) and with what isolation? Must data stay in a particular country? | Business-owned subscriptions; a separate subscription or resource group per environment; dev, staging and production with staging scaled down; region chosen to meet residency rules. | ENG-4, ENG-5, GOV-4, PLT-4 (Azure queue), SEC-3, SEC-4, SEC-9, CMP-3, OPS-5 | Req §9.1 (hosting, queue, secrets), §9.4, §8.5, NFR-8/9 | Deferred | Raised 2026-12-14 from OQ-A01 and OQ-A06. Deferred until local development succeeds. |
| OQ-A18 | **Azure AI Foundry model and data policy.** Which models (dialogue, classification, embeddings)? May personal data (names, phone numbers, message text) be sent to the model? From which region, and under what no-training and retention terms? | Models deployed in the OQ-A17 region with no-training and minimal-retention terms; direct identifiers masked where not needed for the answer. Locally, only synthetic or redacted data. | SEC-11, CMP-3, AI-1 | Req §9.1 (LLM layer), NFR-8, FR-AGT-4 | Deferred | Raised 2026-12-14 from OQ-A08. Deferred until local development succeeds; local work uses synthetic data only. |
## Part B — Business and pilot decisions

These carry over from Requirements section 14 (the number matches: item 1 is OQ-B01, and so on).

| ID | Question | Recommended default | Blocks | Update on resolution | Status | Answer / decision |
|---|---|---|---|---|---|---|
| OQ-B01 | **Launch market(s)** and the applicable rules for messaging (and later calling). Who signs them off? | Name the market and a compliance owner; keep outbound disabled until approved. | CMP-1, CMP-2 | Req §2.2, FR-CON-*, NFR-8, §14 | Open | |
| OQ-B02 | **Who are the prospects?** Does "decors" mean decorators, decor retailers, or home-decor shoppers? | Support individual and business buyers; confirm which segment to prioritise. | Feature stories | Req §3, §4, §8.1 | Open | |
| OQ-B03 | **First channel** to prove the journey. | WhatsApp, including click-to-WhatsApp leads from Meta ads. | — | Req §8.1, FR-CH-*, §9.1 | Resolved | **WhatsApp**, including Meta click-to-WhatsApp referral data. Uses the simulator during local development and live endpoints in production (business owner, 2026-12-14). |
| OQ-B04 | **Primary outcome** of a successful conversation. | Buying enquiry handed to sales with context; booking optional. | Feature stories | Req §8.1, FR-FU-2, FR-HAND-*, FR-BOOK-* | Open | |
| OQ-B05 | **Minimum mandatory fields** before the agent can continue. | Query + name + one contact method (phone or email). | Feature stories | Req FR-QUAL-1, §8.1 | Open | |
| OQ-B06 | **Follow-up rules:** interval, attempts, quiet hours, owner of unanswered handovers. | Same-day check, then at most 2–3 further attempts in about a week; business-hours only. | PLT-5, CMP-2 | Req FR-FU-*, FR-HAND-3, §14 | Open | |
| OQ-B07 | **Hot / warm / cold rules.** | Defer scoring to P1; use a simple sales-approved rule set first. | Feature stories | Req FR-SCORE-* | Open | |
| OQ-B08 | **Commercial and catalogue system of record** (products, stock, orders, payments). | Identify the system; platform stores references only. | PLT-7 | Req §7, FR-INT-*, §10 | Open | |
| OQ-B09 | **Catalogue, prices and policies:** owner, format, update process. | One named content owner; versioned documents (including images and variants). | AI-4 | Req FR-KB-*, FR-ADM-3, §5.6 | Open | |
| OQ-B10 | **Human coverage and escalation owners** (hours, names, rota). | Defined rota with a callback commitment time. | Feature stories | Req FR-HAND-*, §3 | Open | |
| OQ-B11 | **Success target and baseline** for faster first contact. | Measure current first-response time by source in discovery, then set the target. | — | Req §2.1, FR-RPT-2, §11 | Open | |
| OQ-B12 | **Volumes:** current, 12-month, peak per hour; inbound/outbound mix. | Capture in discovery; use for sizing, load tests and cost. | OPS-4 | Req NFR-4, §8.4, §11 | Open | |
| OQ-B13 | **Budget:** one-time, monthly ceiling, support level. | Provide ceilings; original proposal figures are reference only. | OPS-5 | Req §8.4, NFR-12 | Open | |
| OQ-B14 | **Hosting region and data residency.** | Superseded by OQ-A01 (answer there). | — | — | Superseded | See OQ-A01 |
| OQ-B15 | **Recording and transcription policy**, and retention. | No recording until approved; text transcripts per retention matrix. | GOV-4, CMP-4 | Req FR-CH-6, NFR-8, §5.4 | Open | |
| OQ-B16 | **Languages beyond Hindi and English** (e.g., Arabic), and who reviews quality. | Add after the pilot; name a native-speaking reviewer for Hindi/Hinglish now. | — (reviewer moved to OQ-B17) | Req FR-AGT-1, NFR-11, §14 | Resolved | **Hindi and English only** for now; other languages are added later (business owner, 2026-12-14). Naming a native-speaking reviewer is moved to OQ-B17. |
| OQ-B17 | **Native-speaking Hindi/Hinglish reviewer.** Who reviews Hindi and Hinglish quality and approves the evaluation golden sets? | Name one reviewer before the evaluation thresholds are agreed. | AI-3 | Req §9.4, NFR-13, §13 | Open | Raised 2026-12-14 from OQ-B16. |
## Change log

| Date | Change | By |
|---|---|---|
| 2026-12-11 | Created; 16 foundation questions (Part A) and 16 business questions (Part B, from Requirements §14). | Draft |
| 2026-12-14 | Resolved OQ-A01 (Azure), OQ-A06 (local development only), OQ-A08 (Azure AI Foundry), OQ-B03 (WhatsApp, simulated locally) and OQ-B16 (Hindi and English only). OQ-A09 deferred with an interim simulator decision. Deferred OQ-A02–A05, A07, A10–A16 until local development succeeds; recommended defaults are used provisionally. Raised OQ-A17, OQ-A18 and OQ-B17. Re-established the priority order for local development. | Business owner (answers); requirements-steward (edits) |
