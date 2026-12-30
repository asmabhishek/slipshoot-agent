# AI Sales Agent — Consolidated Requirements and Technical Stack

| | |
|---|---|
| **Status** | Draft v0.1 for review |
| **Sources** | [Business requirements](../docs/AI_Sales_Agent.md) and [Scalable service proposal](../docs/AI_Sales_Agent_Scalable_Technical_Proposal.md), which rewrite the original PDFs ([brief](../docs/AI_Sales_Agent.pdf), [proposal](../docs/AI_Sales_Agent_Scalable_Technical_Proposal.pdf)) |
| **Pilot** | One handicraft business; Hindi and English; WhatsApp first (simulated during local development), then Instagram, Google Ads and Meta Ads |
| **Current focus** | Local development only. Hosting is on Azure, and the agent runs on Azure AI Foundry (see section 8.5). |
| **Design intent** | Reusable for other businesses, products, languages, markets and business systems without redesigning the sales journey |

## 1. Purpose and how to read this document

Turn every enquiry into a useful sales conversation and a clear next action. A prospect should not repeat themselves when changing channel or speaking to a person. The sales team should always know who needs attention, why, and what was promised.

The two source documents are treated as **one requirement**: the business brief says *what* is wanted; the service proposal says *how it must behave under real conditions* (duplicates, outages, consent, ownership, scale). This document merges them, applies the pilot decisions, and adds the technology stack (section 9).

**Conventions**

- **MUST / SHOULD / MAY** have their usual meanings.
- **Phase:** **P0** = pilot (first release), **P1** = next, **P2** = later. A requirement without a phase is cross-cutting and applies from P0.
- **[Brief]** = requested in the original business brief. **[Proposal]** = added by the service proposal. **[Pilot]** = decided after review for the handicraft pilot. **[New]** = added by this consolidation. **[Decision OQ-xxx]** = answer to an open question. **[Decision 2026-12-22]** = lead-management requirements agreed with the product owner on that date. Untagged items combine several of these.
- IDs (`FR-…`, `NFR-…`) are stable references for planning and tests.
- Things not yet decided are listed in section 14 with a recommended default. They restrict the affected feature; they do not silently change the product promise.

## 2. Goals, non-goals and principles

### 2.1 Goals

1. Capture every enquiry from every enabled source without loss. **[Brief]**
2. Respond quickly with a useful, permitted first reply — the pilot's leading success idea is **faster first contact**. **[Pilot]**
3. Understand the enquiry, record who the prospect is and how to reach them. **[Pilot]**
4. Answer product questions only from approved material; hand over what it cannot answer. **[Brief]**
5. Follow up automatically and sensibly, starting with prospects who were **sent information**. **[Brief, Pilot]**
6. Give sales one record of every lead's history, owner and next action, and give management reliable reporting. **[Brief]**
7. Let the business keep ownership of its customer data, workflows and knowledge base. **[Brief]**

### 2.2 Non-goals (for now)

- Not a general chatbot; it is a sales operation with defined outcomes.
- Not authorised to issue quotations, set or change prices, grant discounts, accept orders or make contractual commitments. **[Brief, Proposal]**
- Not a multi-customer (multi-tenant) service at launch; design must not prevent it later. **[Pilot]**
- No custom speech/telephony stack and no custom-trained language model. **[Proposal]**
- No launch market or legal position is inferred from language, phone prefix or lead origin.

### 2.3 Design principles

1. **One lead, many independent facts.** Identity, sales stage, contact permission, ownership/tasks and commercial outcome are tracked separately — never compressed into one "status".
2. **Persist first, act later.** Accept and store the event, then process contact attempts asynchronously.
3. **Recheck before acting.** Re-evaluate consent, replies, ownership and state immediately before every outbound action.
4. **Grounded or escalated.** Every product/regulatory/commercial answer cites approved material or is handed to a person.
5. **Confirm only on success.** Never tell a prospect something happened (booking, handover, order) until the system of record confirms it.
6. **Authority is explicit.** Each fact has exactly one system that may change it.
7. **Start simple, design for growth.** Modular monolith + managed services; split only when measured need justifies it.
8. **Capture is not conversation.** Distinguish captured, attempted, delivered, replied and useful-response events.

## 3. Users and roles

| Role | Needs |
|---|---|
| **Prospect** (individual shopper/home buyer, decorator or decor retailer — *to be confirmed*) | Fast, correct, language-appropriate answers; control over how/if they are contacted; no repetition. |
| **Sales representative** | Qualified context, alerts for buying signals, assigned callbacks, ability to take over any conversation. Adds leads by hand for staff-handled channels (LinkedIn, personal calls, meetings), changes lead status and receives follow-up reminders. **[Decision 2026-12-22]** |
| **Sales manager** | Pipeline, response times, follow-up backlog by owner, conversion and attribution. Assigns leads to salespeople. **[Decision 2026-12-22]** |
| **Content owner (product/claims)** | Approves catalogue, claims, price guidance; controls versions. |
| **Compliance/privacy owner** | Defines contact rules per market and channel; reviews recording/retention; handles opt-outs and data requests. |
| **Administrator/operator** | Configures channels, cadences, scoring rules and users; monitors failures and spend. |
| **Business owner** | Data ownership, exit rights, budget and results. |

## 4. Domain model (business view)

| Entity | Meaning and key rules |
|---|---|
| **Customer (Contact / Account)** | The person and (optionally) the organisation. **One customer has many leads (enquiries).** The customer holds its identities: phone, email and platform handles (WhatsApp, Instagram, LinkedIn profile URL), plus a preferred channel that staff may set. Exact matches between distinct records, and name-only or unclear matches, are suggested for staff review; they do not merge or share cross-channel context until staff confirms. Repeat messages from the same channel identity continue that channel's existing conversation and active lead, without linking other records (FR-ID-1 to FR-ID-3). **[Decision OQ-B22]** Behaviour measures (enquiries, conversions, "price checker" label, multi-platform "hot" flag) are kept per customer (FR-LEAD-5, FR-LEAD-6). |
| **Lead (enquiry)** | One enquiry by a customer, with source platform, campaign, contact channel, receipt time, raw payload, external reference, lead status, assigned salesperson and follow-up date. Repeated delivery of the same event is **not** a new lead. A new message continues the customer's last lead while it is open; if the last lead is Confirmed, Rejected or Opted out, a new lead is created under the same customer and the closed lead stays closed. An Opted-out lead's suppression remains active until the consent workflow lifts it (FR-ID-5). **[Decision OQ-B20]** |
| **Opportunity** | A potential sale for one contact/account and offering. A second enquiry from an existing customer is not automatically a duplicate opportunity. |
| **Conversation / Message / Call** | Channel-level interaction history with direction, language, timestamps, delivery status, and summary. Conversation channel is separate from acquisition source. |
| **Qualification** | Structured answers and the exact status of each field (provided, unknown, declined, not asked), plus outcome, reasons and next step. |
| **Score / Priority** | Hot/warm/cold with recorded reasons; separate from stage. |
| **Consent / Contact permission** | Evidence, purpose, channel, market, timestamp, withdrawal; central suppression list. |
| **Task / Follow-up** | Purpose, owner, due time, permitted routes, attempt count and limit, stop conditions, last result. |
| **Appointment** | Type, owner, time zone, location/link, status (offered, booked, rescheduled, cancelled, attended, no-show). |
| **Information sent** | Catalogue items/documents/answers actually shared, with source references. *Pilot-critical*: drives the follow-up. |
| **Quotation / Order reference** | Reference and last confirmed state from the commercial system — not authored by the agent. |
| **Knowledge document** | Approved content with owner, market, language, effective dates, version and status. |
| **Handover** | Reason, the prospect's actual question, context pack, recipient, acknowledgement and outcome. |
| **Audit event** | Immutable record of who/what changed what, when, and why. |

### 4.1 Lifecycle (stage track)

Captured → de-duplicated → contact policy checked → contact queued → attempted → reached / not reached → qualifying → qualified / disqualified → (information sent) → meeting/demo offered → booked / declined → attended / no-show → quotation requested/issued → negotiating → won / lost. **[Proposal]**

- Stages may be skipped (a buyer can purchase without a demo); a missed call is not a loss. At every stage the system MUST allow human ownership, opt-out, next action, reason codes and a complete activity history.
- Stage transitions MUST be validated by a state machine so late or out-of-order events cannot regress or reopen a lead (for example, a late "attempted" event must not reopen an opted-out lead or undo a booking).

### 4.2 Lead status (sales working status) **[Decision OQ-B20; 2026-12-22]**

Sales staff work with one **lead status** per lead. It is a working view over the separate tracks in section 4.1 and principle 2.3.1; it does not replace them. The consent track stays authoritative for contact permission, and the commercial record stays authoritative for orders and revenue (section 7).

| Lead status | Lifecycle stages (4.1) and other tracks | Leads list tab |
|---|---|---|
| **New** | Captured → de-duplicated → contact policy checked → contact queued | Open |
| **Contacted** | Attempted / reached; no clear interest yet | Open |
| **Interested** | Qualifying, qualified, meeting/demo offered or booked, quotation requested/issued, negotiating | Open |
| **Waiting for customer** | Information sent or question asked; waiting for the customer's reply (follow-up cadence may run, section 5.9) | Open |
| **Confirmed (order placed)** | Won | Confirmed |
| **Rejected / lost** | Disqualified, declined or lost | Rejected |
| **Not reachable** | Not reached after the permitted attempts (a missed call alone is not a loss) | Open |
| **Opted out** | Consent track: opt-out recorded (FR-CON-2) | Status filter only (no tab) |

- The agent sets the status automatically through a state-machine-validated tool; staff can change it in the portal. Every change is kept in the lead's history (FR-LEAD-3). Staff may set **Confirmed (order placed)**; the agent may set it only when the commercial record confirms an order, never from customer intent alone.
- Changing the status away from **Opted out** does not lift the suppression; only the consent workflow can (FR-CON-2, FR-CON-5).
- A closed lead (Confirmed, Rejected or Opted out) is never reopened automatically; a new message creates a new lead under the same customer. For Opted out, suppression remains active until the consent workflow lifts it (FR-ID-5).

## 5. Functional requirements

### 5.1 Lead capture and ingestion

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-CAP-1 | The system MUST capture leads from enabled sources: WhatsApp, Instagram, Google Ads, Meta Ads **[Pilot]**; website forms, email, inbound/missed calls and the existing customer/lead database, including spreadsheet import **[Brief]**; and leads that staff add by hand, including LinkedIn, personal phone calls and meetings (FR-LEAD-7) **[Decision 2026-12-22]**. Sources not yet enabled MUST be addable without changing the lead model. After WhatsApp, sources are added one at a time in this order: Meta/Instagram ads, Instagram messages, Google Ads, website form, email, spreadsheet import (each in its own phase below). **[Decision 2026-12-22]** | P0 for pilot sources and manual entry; P1/P2 others | foundational | integration, data | — | — | 1 |
| FR-CAP-2 | Each source MUST be normalised into a common lead schema retaining the original payload, source, campaign/ad identifiers when available, and receipt time. | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-3 | Ingestion endpoints MUST validate authenticity (signature/secret), persist the event, return quickly, and defer processing to asynchronous jobs. A downstream provider outage MUST NOT lose a lead. | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-4 | Each external event MUST have an idempotency key; unique constraints MUST prevent duplicate leads and repeated outreach sequences from repeated delivery. | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-5 | Acquisition source/campaign MUST be recorded separately from the conversation channel (e.g., a Meta ad that opens WhatsApp). | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-6 | A missed call MUST create a callback lead, not a completed conversation. | P1 | foundational | integration, data | — | — | 1 |
| FR-CAP-7 | Existing-database import MUST map identifiers and ownership, apply suppression lists, and be reviewed on a sample before any reactivation outreach. An imported record is not a new marketing enquiry. | P2 | foundational | integration, data | — | — | 1 |
| FR-CAP-8 | Failed, malformed or unauthenticated inbound events MUST be quarantined with a reason and be replayable. | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-9 | Inbound channel events MUST be processed only for channels the company owns: for WhatsApp, the business phone number id (and, when configured, the WhatsApp Business Account id) of each change MUST be on the company allowlist. Events for any other number MUST NOT create leads, be enqueued or be answered; they are quarantined as `unowned_channel` without storing the body, and audited. The agent replies only from the company's own number. **[Decision 2026-12-28]** | P0 | foundational | integration, data | — | — | 1 |
| FR-CAP-10 | Outside local development, the WhatsApp webhook MUST authenticate the sender with mutual TLS in addition to the payload signature: the client certificate must chain to the configured Meta CA and carry the Meta webhook common name; requests without a valid certificate are rejected and quarantined. **[Decision 2026-12-28]** | P0 | foundational | integration, data | — | — | 1 |

### 5.2 Identity resolution and de-duplication

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-ID-1 | The system MUST identify candidate matches between distinct records by normalised phone number, email and platform handle (WhatsApp, Instagram, LinkedIn profile URL) using documented rules. Exact matches MUST be suggested for staff review and MUST NOT attach automatically. A lead attaches to an existing customer only after staff confirms the match. Repeat inbound messages from the same channel identity MUST continue its existing conversation and active lead; this does not link it to other records. **[Decision OQ-B22]** | P0 | foundational | data | — | — | 1 |
| FR-ID-2 | Name-only, partial or otherwise unclear matches MUST go to a review queue rather than merge automatically. Until a reviewer confirms the match, the records stay separate and share no conversation context (FR-AGT-8). **[Decision OQ-B22]** | P0 | foundational | data | — | — | 1 |
| FR-ID-3 | Every staff-confirmed merge MUST be audited, preserve full history and be reversible (a split restores the original customers, leads and identities). **[Decision OQ-B22]** | P0 | foundational | data | — | — | 1 |
| FR-ID-4 | A customer MUST be able to hold many leads and many identities. Staff MUST see the customer's timeline across all leads and channels, including staff-entered notes and pasted chats (FR-LEAD-7). **[Decision 2026-12-22]** | P0 | foundational | data | — | — | 1 |
| FR-ID-5 | A new message from a known customer MUST continue the customer's last lead if it is open. If the last lead is Confirmed, Rejected or Opted out, the system MUST create a new lead under the same customer; the closed lead stays closed and is never reopened automatically. When the last lead is Opted out, suppression remains active until the consent workflow lifts it. Same-channel messages from an existing channel identity continue that channel's conversation and active lead unless the last lead is Opted out, in which case a new lead is created. **[Decision OQ-B20, OQ-B22]** | P0 | foundational | data | — | — | 1 |

### 5.3 Consent, contact policy and suppression

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-CON-1 | The system MUST record evidence of permission per contact, channel and purpose, with timestamp and source. An enquiry is **not** blanket permission for future marketing. | P0 | foundational | data, security | — | — | 1 |
| FR-CON-2 | A central opt-out / do-not-contact list MUST be enforced across all channels and future campaigns. An opt-out is not a request to try another channel. | P0 | foundational | data, security | — | — | 1 |
| FR-CON-3 | A policy engine MUST evaluate, per market and channel, permitted hours, frequency caps, required identification/AI disclosure, template/messaging-window rules, and recording rules **before every outbound action**. If a rule is missing or unapproved, the affected activity MUST remain disabled. | P0 | foundational | data, security | — | — | 1 |
| FR-CON-4 | Replying to an inbound message opens only the channel-specific interaction window that the platform allows; the system MUST NOT treat it as broader permission. | P0 | foundational | data, security | — | — | 1 |
| FR-CON-5 | Contact restrictions MUST override scores, imports and any stale record claiming contact is allowed. | P0 | foundational | data, security | — | — | 1 |
| FR-CON-6 | The agent and staff tools MUST contact a customer only on a channel where the customer gave consent/opt-in or wrote first (within that platform's rules, FR-CON-4), per WhatsApp rules and the applicable privacy law (e.g., DPDP; market confirmation in OQ-B01). **[Decision 2026-12-22]** | P0 | foundational | data, security | — | — | 1 |
| FR-CON-7 | Moving a conversation to another channel MUST happen only after the customer agrees (e.g., "Shall I send the details on WhatsApp?"). The agreement MUST be recorded as consent evidence for that channel (FR-CON-1). **[Decision 2026-12-22]** | P0 | foundational | data, security | — | — | 1 |

### 5.4 Channels

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-CH-1 | **WhatsApp:** receive and send messages; handle templates, opt-in, session windows, delivery/read status and failures; thread replies to the existing conversation. During local development, a **WhatsApp simulator** behind the same adapter interface triggers and completes transactions, including Meta click-to-WhatsApp referral data. Production switches to live endpoints through configuration, with no core code change. **[Decision OQ-B03, OQ-A09 interim]** | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-9 | The WhatsApp simulator MUST follow the live WhatsApp Business Platform contract: signed webhooks, message and status events, templates, session windows and errors. It MUST support duplicate, out-of-order and failure injection, MUST NOT be reachable in production, and MUST be checked against the live contract before go-live. **[Decision OQ-A09 interim]** | P0 (local) | feature | integration, messaging | — | — | 1 |
| FR-CH-2 | **Meta / Instagram:** capture lead-ad submissions (including click-to-WhatsApp referral data) and, separately and if eligible, Instagram direct messages. | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-3 | **Google Ads:** capture lead-form submissions with authenticated delivery and campaign attribution. | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-4 | **Email:** inbound parsing and outbound sending with threading, bounce handling, original-message references and safe attachment handling. | P1 | feature | integration, messaging | — | — | 1 |
| FR-CH-5 | **Website:** authenticated server-side form ingestion with spam protection and consent/notice evidence. | P1 | feature | integration, messaging | — | — | 1 |
| FR-CH-6 | **Voice (outbound and inbound):** natural, professional AI calls that contact new leads quickly; inbound call handling; transfer to a person; recording/transcription only where legally permitted; summary written to the lead. | P1/P2 (Hindi and English quality validated before enablement) | feature | integration, messaging | — | — | 1 |
| FR-CH-7 | Inbound capture MUST be enable-able independently of outbound campaigns for every channel. | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-8 | Each channel MUST be enabled only after documented readiness evidence (test submissions, attribution, duplicate delivery, failure handling). | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-10 | **LinkedIn, personal calls and meetings are staff-handled channels.** The system MUST NOT automate LinkedIn (ordinary apps have no messaging API, and automating an account breaks LinkedIn's terms). Staff add these leads by hand with the LinkedIn profile URL and paste or summarise the chat (FR-LEAD-7). Agent help on these chats is not in the first version (OQ-B18); a browser extension to capture LinkedIn chats needs a terms review first (OQ-B19). **[Decision 2026-12-22]** | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-11 | **Channel selection.** A reply MUST go on the channel the customer's message came from. Agent-started contact (first contact, follow-ups, reminders) MUST use the customer's preferred channel; if none is set, the first permitted channel in this order: **WhatsApp > Phone call > Email > Instagram messages**. Channels that are not enabled, not permitted (FR-CON-6) or suppressed are skipped. **[Decision 2026-12-22]** | P0 | feature | integration, messaging | — | — | 1 |
| FR-CH-12 | Staff MUST be able to set a preferred channel per customer that overrides the automatic choice in FR-CH-11. The override MUST NOT bypass consent, opt-out or the policy engine, and changes are audited. **[Decision 2026-12-22]** | P0 | feature | integration, messaging | — | — | 1 |

### 5.5 Conversation behaviour

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-AGT-1 | The agent MUST converse in **Hindi** (Devanagari and romanised/"Hinglish" text) and **English**, detect language per message, reply in the prospect's language, and switch when they do. The pilot supports **only Hindi and English** **[Decision OQ-B16]**. Other languages (e.g., Arabic in the original brief) will be added later as configuration, not rewrites. **[Pilot, Brief]** | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-2 | The agent MUST first understand the prospect's query/need, then identify the person or entity and contact details. It MUST use information already provided and not re-ask. **[Pilot]** | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-3 | The agent MUST be transparent that it is an AI where policy requires, and MUST identify the business. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-4 | Conversations MUST be driven by an explicit state machine with tools (look up catalogue, record fields, schedule follow-up, book, hand over); the model MUST NOT perform side effects outside defined tools. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-5 | Tone MUST be natural and professional, concise for messaging, and adapt to individual versus business buyers. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-4a | Preserve product, quantity and open choices alongside delivery questions. Use customer-facing names, catalogue estimates and calculated cart charges. Retain destination and deadline; offer a human check rather than promising expedited delivery or repeatedly prompting for checkout. Acceptance requests handover, not order confirmation. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-4b | Support consecutive name fragments. Never use explanations, questions, profanity or a PIN alone as an address. Require a plausible address with a recognised postal marker, valid six-digit Indian PIN (matching any named major city's India Post prefix) and name before requesting confirmation; recheck old drafts before acting on an explicit YES. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-4c | Automatic handover routing MUST follow the hierarchy: available salesperson first (keeping existing assignee when available, else least-loaded available salesperson), then available manager if no salesperson is available, and finally remain with / return to the AI agent if neither is available. When an assigned salesperson becomes unavailable, escalate to an available manager before the AI agent covers. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-6 | Repeated misunderstanding, a sensitive complaint or abusive content MUST trigger escalation. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-7 | The agent MUST NOT claim a booking, handover or follow-up that the system has not confirmed. | P0 | feature | ai, messaging | — | — | 1 |
| FR-AGT-8 | The agent MUST use the customer's same-channel conversation history for continuity. It MUST use cross-channel history as context and MAY mention it (e.g., "I see your query came from Instagram; as you prefer WhatsApp, we can continue here.") only after staff confirms the identity link; never for matches still in the review queue (privacy). **[Decision OQ-B22]** | P0 | feature | ai, messaging | — | — | 1 |

### 5.6 Knowledge and objection handling

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-KB-1 | The agent MUST answer from a curated, approved knowledge base (catalogue, product details, FAQs, pricing guidance, policies, sales material); no custom model training initially. **[Brief, Proposal]** | P0 | feature | ai, data | — | — | 1 |
| FR-KB-2 | Each document MUST carry owner, product, market, language, effective date, version and status; retired content MUST stop being used. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-3 | Each answer MUST record the source references used. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-4 | If source coverage or confidence is insufficient, the agent MUST say it will be confirmed by a person and create a handover task rather than guess. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-5 | Claims about certification/approval, performance, savings, safety, material or origin MUST require an approved source for the relevant product and market. A translation MUST NOT broaden the claim. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-6 | Prices, discounts, final quotes and commitments MUST follow deterministic rules or salesperson approval; unauthorised discounts MUST NOT be offered. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-7 | The system MUST support approved response patterns for common objections: price too high, already satisfied with current supplier/method, need to consult someone else, requests for proof or approval evidence, how it works, request for a demo/sample/visit. Objections about price/evidence MUST use approved material. | P0 | feature | ai, data | — | — | 1 |
| FR-KB-8 | The agent MUST move a willing prospect to booking or handover instead of forcing a script. | P0 | feature | ai, data | — | — | 1 |

### 5.7 Qualification and prioritisation

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-QUAL-1 | Qualification MUST be a structured, configurable schema **per offering**. Pilot minimum: the sales query and the person/entity with relevant contact details (phone, email). It MUST NOT require company, both contact methods or cleaning-specific fields to respond. **[Pilot]** | P0 | feature | ai | — | — | 1 |
| FR-QUAL-2 | Business-buyer fields MUST be supported (entity name/type, locations, quantity, decision-maker, timeline, current supplier/method, main need). Original cleaning-industry fields (outlets, current cleaning method, chemicals, Product 01/02 interest, machine count) are preserved as a configuration example for the original business. **[Brief]** | P1 | feature | ai | — | — | 1 |
| FR-QUAL-3 | Each field MUST store what was actually said and a status (provided, unknown, declined, not asked). A missing answer MUST NOT disqualify a lead. | P0 | feature | ai | — | — | 1 |
| FR-QUAL-4 | Qualification outcome (qualified/disqualified/needs more), reason, next action and owner MUST be stored. | P0 | feature | ai | — | — | 1 |
| FR-SCORE-1 | Hot/warm/cold priority MUST be computed from configurable rules (fit, need, urgency, decision authority, scale, engagement) using only available evidence, with recorded reasons and missing information. Sales approves the rules before they drive outreach. | P1 | feature | ai | — | — | 1 |
| FR-SCORE-2 | Priority MUST be independent of stage and MUST NOT override contact restrictions. | P1 | feature | ai | — | — | 1 |

### 5.8 Booking and appointments

> Handicraft pilot may not need booking at all. This capability is part of the original brief and the reusable design; it is built when the pilot (or a later business) needs it.

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-BOOK-1 | Support appointment types: product demonstration, customer meeting, site/shop visit, online meeting (configurable per offering). | P1 | feature | integration | — | — | 1 |
| FR-BOOK-2 | Check live availability for the correct person/team, type and time zone through the calendar integration. | P1 | feature | integration | — | — | 1 |
| FR-BOOK-3 | An offered slot is not a booking. Confirm to the prospect only after the calendar API succeeds; handle slot-taken conflicts by offering alternatives; if a timeout is uncertain, check for the booking before retrying; never create duplicates. | P1 | feature | integration | — | — | 1 |
| FR-BOOK-4 | Send confirmation and reminders through a permitted channel; a failed confirmation MUST keep the appointment, flag the delivery failure and not rebook. | P1 | feature | integration | — | — | 1 |
| FR-BOOK-5 | Rescheduling/cancellation MUST retire obsolete reminders; attendance and no-show are recorded separately from the booking. | P1 | feature | integration | — | — | 1 |
| FR-BOOK-6 | The salesperson MUST receive the booking with a summary of need, product, decision process and promises made. | P1 | feature | integration | — | — | 1 |

### 5.9 Follow-up

> Follow-up is the most important workflow in the brief. **[Brief]**

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-FU-1 | A configurable cadence engine MUST define for each sequence: trigger, purpose, permitted channels, interval, max attempts, quiet hours and stop conditions. | P0 | feature | messaging, workflow | — | — | 1 |
| FR-FU-2 | **Pilot sequence — information sent:** after the agent or a person sends information, check whether it answered the question; then resolve, offer a next step (e.g., enquiry to sales, meeting) or hand over the open question. Preserve what was sent and the open question so the message is useful. **[Pilot]** | P0 | feature | messaging, workflow | — | — | 1 |
| FR-FU-3 | Supported triggers over time: new enquiry with no answer; information requested/sent; old lead; demo attended without purchase; quotation issued. **[Brief]** | P0 (information sent, new/no answer); P1+ others | feature | messaging, workflow | — | — | 1 |
| FR-FU-4 | Before each attempt, the system MUST re-check replies, opt-out, disqualification, booking, ownership, channel policy and whether the opportunity is still active. A reply, opt-out, booking, disqualification or human takeover MUST stop or change the sequence as configured. | P0 | feature | messaging, workflow | — | — | 1 |
| FR-FU-5 | A booking ends prospecting reminders but MAY start appointment reminders where permitted. Manual handover MUST pause conflicting automation. | P1 | feature | messaging, workflow | — | — | 1 |
| FR-FU-6 | Scheduled work MUST be persisted (due time, owner, status) and survive restarts; after an outage, due work MUST be recovered with current policy re-evaluated, without releasing an unsafe burst of late contacts. | P0 | feature | messaging, workflow | — | — | 1 |
| FR-FU-7 | The actual intervals and attempt limits are business inputs (section 14), not hard-coded. Channel order follows FR-CH-11 and FR-CH-12 **[Decision 2026-12-22]**. | P0 | feature | messaging, workflow | — | — | 1 |

### 5.10 Quotation follow-up

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-QT-1 | Follow up only on quotations with an **issued** quote reference from the commercial system; a draft MUST NOT trigger it. | P2 | feature | messaging, workflow | — | — | 1 |
| FR-QT-2 | Classify the prospect's position: interested, negotiating, not interested, waiting for approval, ready for meeting/demo, ready to order. | P2 | feature | messaging, workflow | — | — | 1 |
| FR-QT-3 | Alert sales on negotiation or order readiness. Customer intent MUST NOT be recorded as confirmed revenue. | P2 | feature | messaging, workflow | — | — | 1 |

### 5.11 Human handover

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-HAND-1 | Escalate **immediately** when the prospect asks for a person, asks something outside approved knowledge, raises a sensitive complaint, requests negotiation outside limits, or after repeated misunderstanding. A requested transfer is honoured; the agent does not sell through it. | P0 | feature | workflow, ui | — | — | 1 |
| FR-HAND-2 | The handover MUST carry a context pack: reason, the prospect's actual question, conversation history, product interest, information sent, promises made and a recommended action. | P0 | feature | workflow, ui | — | — | 1 |
| FR-HAND-3 | Handover MUST notify the assigned owner/team, track acknowledgement, and pause conflicting AI follow-up. If nobody is available (including live voice transfer), explain honestly, create an assigned callback with a due time, and surface overdue items. | P0 | feature | workflow, ui | — | — | 1 |
| FR-HAND-4 | Salespeople MUST be able to take over any conversation at any time; automation resumes only under an agreed ownership rule. | P0 | feature | workflow, ui | — | — | 1 |
| FR-HAND-5 | Alert sales when a prospect shows buying intent (ready to buy). | P0 | feature | workflow, ui | — | — | 1 |

### 5.12 Business-system integration (CRM / ERP / commerce)

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-INT-1 | Integration MUST go through an adapter boundary so any incumbent system (the original business's PACT ERP, another CRM or commerce platform) can be connected without coupling every workflow to it. | P0 (boundary); P1+ (connectors) | feature | integration | — | — | 1 |
| FR-INT-2 | Authority per record MUST be explicit (section 7); no two independently editable copies of the same commercial fact without a conflict rule. | P0 | feature | integration | — | — | 1 |
| FR-INT-3 | Integration route preference: supported API/webhooks → authorised read-only data access → controlled scheduled export/import. Undocumented writes MUST NOT be used. | P1 | feature | integration | — | — | 1 |
| FR-INT-4 | If the incumbent cannot manage leads, conversations and follow-ups, the sales platform owns those and exchanges only agreed records. | P0 | feature | integration | — | — | 1 |
| FR-INT-5 | Each exchange MUST define matching keys, direction, conflict owner and tolerated delay; store external IDs; expose sync status (last success, pending, rejected, reason, owner, recovery action). | P1 | feature | integration | — | — | 1 |
| FR-INT-6 | Reconciliation MUST compare individual references, not just totals. Agent output MUST NOT overwrite prices, orders or accounting results. | P1 | feature | integration | — | — | 1 |
| FR-INT-7 | The original business's PACT dependency MUST be verified before commitment: exact vendor/product/version, API documentation, data model, entitlements and sandbox access. | P1 (for that business) | feature | integration | — | — | 1 |

### 5.13 Dashboard and reporting

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-RPT-1 | Provide role-based dashboards with the requested measures: new leads, source/campaign, leads contacted, leads qualified, calls completed, appointments booked, demonstrations booked, quotations issued, follow-ups pending, hot/warm/cold, conversion rate, sales generated from leads. **[Brief]** | P0 (those applicable to enabled features); remainder as features ship | feature | ui, observability | — | — | 1 |
| FR-RPT-2 | Add pilot measures: **receipt-to-first-useful-response time** (by channel and staffed hours), number still unanswered, median and slowest tenth, information-sent follow-up outcomes. **[Pilot]** | P0 | feature | ui, observability | — | — | 1 |
| FR-RPT-3 | Operational views: pending/overdue work by owner, failed events, sync status, AI quality (escalation rate, unsupported-answer rate), and cost per outcome. | P0/P1 | feature | ui, observability | — | — | 1 |
| FR-RPT-4 | Every metric MUST have a documented formula, cohort and time window (section 11). Every count MUST be traceable to individual records. Unmatched or ambiguous attribution MUST be shown, not hidden. | P0 | feature | ui, observability | — | — | 1 |
| FR-RPT-5 | Data MUST be exportable in documented formats. | P0 | feature | ui, observability | — | — | 1 |

### 5.14 Administration

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-ADM-1 | Admin UI/config for channels, templates, cadences, scoring rules, qualification schema, escalation owners, business hours, languages and spend limits. | P0 (config files acceptable) → P1 (UI) | feature | config, ui | — | — | 1 |
| FR-ADM-2 | Role-based access (admin, sales, manager, content owner, compliance); sensitive data access audited. Staff authenticate with **built-in staff accounts** (FR-ADM-6) **[Decision OQ-A02]**. | P0 | feature | config, ui | — | — | 1 |
| FR-ADM-3 | Knowledge management with approval workflow, versioning and retirement. | P0 (basic) | feature | config, ui | — | — | 1 |
| FR-ADM-4 | A kill switch per channel and for all outbound AI activity. | P0 | feature | config, ui | — | — | 1 |
| FR-ADM-5 | Prompt, model and policy versions MUST be tracked and linked to conversations. | P0 | feature | config, ui | — | — | 1 |
| FR-ADM-6 | **Built-in staff accounts [Decision OQ-A02]:** staff MUST sign in with a username and password in every environment; the browser MUST encrypt the credentials with a one-time server public key bound to a single-use nonce, so only ciphertext reaches the login API (in addition to HTTPS); passwords MUST be stored only as salted slow hashes; sessions MUST use an HttpOnly, SameSite=Strict cookie with idle and absolute timeouts and server-side revocation; repeated failures MUST lock the account temporarily. Admins create accounts with a one-time temporary password that must be changed at first sign-in; admins reset any password and managers reset sales passwords. MFA is deferred to OQ-A19. See [PROD-07](./Dev_Production_Rollout_Stories.md). | P0 | feature | config, ui | — | — | 1 |
| FR-ADM-7 | **Staff profile:** each account MUST hold full name, display name (the staff handle used for lead assignment and handover), email, phone, role, active flag, timezone, preferred language, photo, designation and working hours. Staff edit their own contact and preference fields; only admins change role, designation and active flag. Disabled accounts cannot sign in and are never chosen by handover routing (FR-AGT-4c). | P0 | feature | config, ui | — | — | 1 |

### 5.15 Lead management **[Decision 2026-12-22]**

> Build order: lead status and list → customer with many leads and identity matching → rejection summary, behaviour and hot flag → manual leads, assignment and reminders → channel consent and selection → new sources one by one. See [Foundation stories](./Foundation_Stories.md) epic E8.

| ID | Requirement | Phase | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| FR-LEAD-1 | The portal MUST show **one leads list** (no separate tables) with tabs **Open / Confirmed / Rejected** and filters for status, source platform, contact channel, date range and assigned salesperson, plus search by name or phone. | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-2 | Each lead MUST have one of these statuses: **New, Contacted, Interested, Waiting for customer, Confirmed (order placed), Rejected / lost, Not reachable, Opted out**, mapped to the lifecycle as in section 4.2. | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-3 | The agent MUST set the status automatically; sales staff MUST be able to change it in the portal. Every change MUST be kept in the lead's history (who or which agent, when, from, to, note). Staff may set **Confirmed (order placed)**; the agent may set it only when the commercial record confirms an order, never from customer intent alone (section 2.2, FR-QT-3). **[Decision OQ-B20]** | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-4 | When a lead becomes **Rejected / lost**, the system MUST store a summary of the conversation and the customer's sentiment, drafted by the agent and editable by staff (edits audited), instead of a mandatory reason pick-list. | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-5 | **Customer behaviour:** the system MUST count each customer's enquiries (leads), conversions (Confirmed leads) and price questions, and MUST label a customer **"price checker"** when they often ask prices but rarely buy, using a configurable rule (thresholds in OQ-B21). Counts MUST trace to individual leads. The measures are used to track trust in products. | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-6 | **Multi-platform hot flag:** a customer seen on two or more platforms (confirmed identities only, FR-ID-1/2) MUST be flagged **hot** and sales MUST be notified (FR-HAND-5). Notifications MUST be capped to avoid flooding (cap in OQ-B21). The agent keeps the conversation going until a person takes over (FR-HAND-4). This flag is separate from the hot/warm/cold score (FR-SCORE-1, OQ-B07). | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-7 | **Manual leads:** staff MUST be able to add a lead by hand in the portal (e.g., LinkedIn, personal call, meeting), with the customer's details, the LinkedIn profile URL where relevant, and the chat pasted or summarised. The entry MUST go through identity matching (FR-ID-1/2) and appear in the customer's timeline, marked as staff-entered. | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-8 | A **manager MUST be able to assign** (and reassign) leads to salespeople; assignments are audited and drive the "assigned salesperson" filter and access (FR-ADM-2). | P0 | feature | data, ui | — | — | 1 |
| FR-LEAD-9 | The portal MUST **remind the assigned salesperson** when a lead's follow-up date is due and show overdue follow-ups. These staff reminders are separate from the automated cadence (section 5.9). | P0 | feature | data, ui | — | — | 1 |

## 6. Non-functional requirements

| ID | Title | Requirement | Type | Area | Stack | Depends on | Version |
|---|---|---|---|---|---|---|---|
| NFR-1 | **Durability** | An accepted lead event is stored before any external action; no lead is lost if an AI, messaging, voice, calendar or business-system provider is down. | non-functional | data, infra | — | — | 1 |
| NFR-2 | **Idempotency** | All ingestion, sending, booking and sync operations are safe to retry; uncertain outcomes are verified before repeating external actions. | non-functional | api, integration | — | — | 1 |
| NFR-3 | **Resilience** | Timeouts, retries with exponential back-off and limits, dead-letter handling, replay tooling and operational alerts for every external dependency. | non-functional | infra, integration | — | — | 1 |
| NFR-4 | **Performance** | Targets are set in discovery (current/12-month volume, peak arrival rate, concurrency, acceptable delay). The source documents supply no binding throughput, availability or response-time figures. *Proposed starting targets for validation:* ingestion acknowledgement < 2 s; first automated response within minutes of receipt during agreed hours. | non-functional | infra | — | — | 1 |
| NFR-5 | **Scalability** | Stateless API instances; independently scalable workers; module boundaries that allow later extraction; scale on measured delay, failure or cost — not hypothetical volume. | non-functional | infra | — | — | 1 |
| NFR-6 | **Availability and recovery** | Targets agreed from business impact; backups with **tested restore**; documented runbooks. Multi-zone and disaster-recovery commitments only when justified. | non-functional | infra | — | — | 1 |
| NFR-7 | **Security** | Encryption in transit and at rest; secret management; least privilege; role-based access; audit logs; webhook signature verification; input sanitisation; rate limiting; separate dev/test/prod with redacted test data. Staff credentials: browser-side encryption of the login payload on top of TLS, salted scrypt password hashes, no credential or session token in logs, account lockout, HttpOnly session cookies **[Decision OQ-A02]**; MFA for privileged roles before production (OQ-A19). | non-functional | security, secrets | — | — | 1 |
| NFR-8 | **Privacy and compliance** | Market-specific rules reviewed by a named owner before outbound activity: consent, opt-out, caller/AI identification, permitted hours, frequency, recording/transcription, retention, deletion, cross-border transfer. Not legal advice; obtain local counsel and vendor confirmations. | non-functional | security, data | — | — | 1 |
| NFR-9 | **Data ownership and portability** | Customer/lead records live in a database controlled by the business; exportable with history and source IDs. The business owns prompts, approved content, workflow definitions, integration code and dashboard source. Contracts clarify access to recordings, transcripts, logs and vendor-held data. An **exit test** (export, rebuild elsewhere) is part of acceptance. | non-functional | data | — | — | 1 |
| NFR-10 | **Observability** | Correlation IDs (lead/conversation) across APIs, workflows, queue workers, calls and syncs; structured logs, metrics and traces; alerting on capture delay, oldest eligible pending action, delivery failures, failed transfers, booking conflicts, sync lag. | non-functional | observability | — | — | 1 |
| NFR-11 | **Localisation** | Hindi (Devanagari + romanised) and English UI/messages for the prospect; time zones and number formats configurable per market; currency per market. | non-functional | ui, messaging | — | — | 1 |
| NFR-12 | **Cost control** | Per-channel and per-conversation spend visibility, budget alerts, call-duration limits, model routing; cost per outcome reported. | non-functional | observability, ai | — | — | 1 |
| NFR-13 | **AI quality** | Evaluation sets (Hindi, Hinglish, English; objections; unsupported questions; adversarial prompts) run before every prompt/model/knowledge change; unsupported-claim rate and escalation correctness tracked. | non-functional | ai | — | — | 1 |
| NFR-14 | **Maintainability** | Modular code, automated tests, migrations discipline, documentation of integration contracts, infrastructure as code. | non-functional | config | — | — | 1 |
| NFR-15 | **Accessibility and usability** | Internal portal usable on desktop and mobile browsers; clear display of the reason behind every automated action. | non-functional | ui | — | — | 1 |

## 7. Record authority (single source of truth)

| Record | Authority | Boundary |
|---|---|---|
| Lead journey, permissions, qualification, conversations, information sent, tasks, attribution | **Sales platform** (or an existing CRM if adequate) | One operational view for sales. Latest suppression always wins over stale imports. |
| Slot availability and confirmed appointments | **Sales calendar** | Reflect cancellations/reschedules back into the sales record. |
| Approved claims, catalogue content and sales guidance | **Business content owner** (via the platform's knowledge store) | Approval is explicit; a customer or salesperson assertion is not product evidence. |
| Product master, stock, issued quotation, order, financial value | **Designated commercial system** (ERP / commerce / accounting) | Platform stores references and last confirmed state only. Agent summaries never overwrite commercial facts. |

## 8. Pilot scope and phasing

### 8.1 P0 — Handicraft pilot (first release)

**In scope:** one business; Hindi and English only **[Decision OQ-B16]**; first route **WhatsApp**, including Meta click-to-WhatsApp leads **[Decision OQ-B03]** (simulated during local development, live in production), then sources added one at a time once the first route is proven: Meta/Instagram ads, Instagram messages, Google Ads (website form, email and spreadsheet import follow in their own phases) **[Decision 2026-12-22]**; common lead schema; idempotent ingestion; identity matching with customer → many leads and a duplicate review queue; lead management (leads list and statuses, rejection summary, customer behaviour, hot flag, manual leads including LinkedIn, manager assignment, follow-up reminders, section 5.15); consent/opt-out, channel selection and policy engine; approved catalogue knowledge base; query-first qualification; information-sent follow-up cadence; human handover with context pack; operations dashboard with response-time measures; admin configuration; audit.

**Out of scope for P0 (designed for, not built):** voice calls, calendar booking, quotation follow-up, ERP/CRM sync, old-lead reactivation, multi-tenant operation, revenue attribution beyond what the chosen commercial record supports, any LinkedIn automation (FR-CH-10), agent assistance on staff-handled chats (OQ-B18) and a LinkedIn capture browser extension (OQ-B19).

**Pilot walkthrough:** A shopper asks about a handicraft item in Hindi on WhatsApp after seeing an ad → the agent identifies the item and question, answers from approved catalogue material, records name/contact and what it sent → if no reply, follows up per cadence → on reply, opt-out or handover the sequence stops/changes → the same journey is repeated in English → a person receives a complete handover when needed.

### 8.2 P1 — Lead operations expansion

Remaining ad/web/email sources; scoring; admin UI; calendar booking and reminders if relevant; business-system adapter pilot; inbound/missed-call capture; voice proof of concept; richer reporting.

### 8.3 P2 — Production hardening and breadth

Voice in production (Hindi/English validated; other languages as needed); quotation follow-up; old-lead reactivation; revenue attribution; deeper ERP/CRM sync; load and recovery testing at target volumes; multi-entity or multi-tenant if required.

### 8.4 Indicative sequence (from the proposal; not a commitment)

| Phase | Original window | Evidence to exit |
|---|---|---|
| Discovery | 3–5 working days | Owners, source access, market rules, catalogue, volumes, calendar and commercial-system feasibility documented; blockers visible. |
| Demonstration | Week 1 | One source, supported language(s), approved answers, salesperson-visible summary. |
| Lead operations pilot | Weeks 2–3 | Enabled sources, de-duplication, working lead view, permitted follow-up, owned handover. |
| Production integration | Weeks 4–6 | Remaining channels as needed, language tests, commercial sync pilot, monitoring, security checks, user acceptance. |
| Controlled rollout | Weeks 7–10+ | Reporting/attribution checks, burst and recovery tests, procedures, gradual workload increase. |

Critical path: platform permissions and business-account verification (WhatsApp/Meta/Google), approved catalogue and price guidance, language review capacity, human escalation ownership, and (when relevant) calendar, telephony and commercial-system access.

### 8.5 Current delivery focus — local development **[Decision OQ-A06]**

- Work currently targets **local development only**. Azure environments, live channel endpoints and production controls are set up only after the local build succeeds (OQ-A17).
- WhatsApp traffic comes from the **simulator** (FR-CH-9). No real customer messages are sent or received.
- The agent calls models on **Azure AI Foundry** **[Decision OQ-A08]** using **synthetic or redacted data only** (NFR-7), until OQ-A18 decides the personal-data policy.
- Unanswered foundation questions (security targets, CI, recovery, n8n, retention, tenancy, roles, domains, observability, assurance) are **deferred**. Local work uses their recommended defaults as **provisional assumptions**. These assumptions must be confirmed or changed before any cloud or production deployment. Staff identity is decided: built-in staff accounts **[Decision OQ-A02]**.

## 9. Technology stack

> **Status:** recommended defaults, to be confirmed by the spikes in section 9.4. Vendor capabilities, availability, pricing and policies change; confirm directly with vendors before contracting. Each choice sits behind an internal interface so it can be replaced.

### 9.1 Stack summary

| Layer | Recommendation | Why / scale path |
|---|---|---|
| **Architecture** | API-first **modular monolith** + asynchronous workers + event/outbox pattern | Fast to ship and operate; clear module boundaries; extract services only on measured need. No Kubernetes or microservices at launch. |
| **Backend language/framework** | **Python 3.12+ with FastAPI**, Pydantic models, SQLAlchemy 2.x with Alembic migrations | Strong AI/NLP ecosystem, async I/O, typed contracts, auto-generated API docs. |
| **Database** | **Managed PostgreSQL** (JSONB for raw payloads, strict relational core, row-level audit) | Transactional integrity, reporting, flexibility; read replicas/partitioning/archival only when metrics demand. |
| **Semantic retrieval** | **pgvector** in the same Postgres + Postgres full-text search (hybrid), multilingual embeddings | One datastore initially; move to a dedicated vector store only if scale or latency requires. |
| **Async jobs & scheduling** | **Transactional outbox in Postgres** publishing to an **Azure managed queue** **[Decision OQ-A01]** (candidate: Azure Service Bus, confirmed when Azure environments are set up, OQ-A17). Local development uses the DB-backed worker queue behind the same interface. Follow-up timers stored as due-time rows in the database | Decouples capture from outreach; absorbs bursts; durable scheduled work that survives restarts. A DB-backed worker queue is an acceptable pilot simplification behind the same interface. |
| **Workflow automation** | **n8n** (self-hosted or managed, per governance) for integration glue, notifications and back-office processes | Fast integration delivery. **Not** the system of record; hot-path logic (ingestion, policy, agent, scheduling) lives in the backend. |
| **LLM layer** | Provider-agnostic **LLM gateway** with **Azure AI Foundry** as the hosting platform for the agent and its models **[Decision OQ-A08]**. Model choice and the personal-data policy are pending OQ-A18. (Hosted LLM APIs; tool/function calling and structured output; model routing by task; prompt/version registry) | Avoid lock-in; use smaller models for classification/language detection and stronger models for dialogue; evaluate **Hindi/Hinglish** quality explicitly. |
| **Knowledge pipeline** | Object storage for source files → document parsing → chunking with metadata (product/market/language/version) → embeddings → retrieval with citations | Grounded answers with auditable sources; retrieval tests; no custom model training initially. |
| **Agent runtime** | Single primary agent with explicit **state machine** and tools; deterministic **policy/guardrail layer** before and after model calls | Safe, testable, auditable. Specialist agents only if measured complexity warrants. |
| **WhatsApp** | **WhatsApp Business Platform (Cloud API)**, directly or via an approved BSP (decided before production, OQ-A09). **Local: WhatsApp simulator** behind the same adapter **[Decision OQ-B03, OQ-A09 interim]** | Official channel; templates, opt-in, session windows. The simulator allows end-to-end work before account verification. |
| **Meta / Instagram** | **Meta Graph API / Lead Ads webhooks**, click-to-WhatsApp referral data, Instagram Messaging API where eligible | Official ingestion; app review and business verification are critical-path. |
| **Google Ads** | Google Ads **lead-form webhook** (or supported API route) | Authenticated delivery with campaign attribution. |
| **LinkedIn** | **No integration.** Staff enter leads and chats by hand in the portal **[Decision 2026-12-22]** | LinkedIn offers no messaging API for ordinary apps, and automating an account breaks its terms (FR-CH-10). |
| **Email** (P1) | Email provider API/webhooks (Gmail/Microsoft 365 or a transactional provider); IMAP only where appropriate | Threading, bounce handling, safe attachment handling. |
| **Voice** (P1/P2) | Specialist voice-agent platform (candidates: **Vapi, Retell AI** or equivalents; see [Core engine architecture](./Core_Engine_Architecture.md) section 7.7) + market-appropriate telephony/SIP provider (candidates: Twilio, Telnyx, Plivo or a local provider such as Exotel, depending on the market) | Specialist low-latency speech stack; select after a proof of concept covering Hindi/English quality, number availability, transfer, recording, data processing and cost. No custom real-time voice stack. |
| **Calendar** (P1) | **Google Calendar API or Microsoft Graph** with transactional booking logic | Live availability; avoid double-booking. |
| **Dashboard / portal** | **Next.js + React + TypeScript**, role-based, sign-in with **built-in staff accounts** (encrypted username/password login, HttpOnly session cookie) **[Decision OQ-A02]** | Internal portal for pipeline, conversations, handover queue, follow-ups, reporting, admin, staff accounts and profiles. |
| **Reporting** | SQL views/materialised views over Postgres, with documented metric definitions; warehouse later | Reconciles to underlying records; avoid premature BI infrastructure. |
| **Hosting** | **Azure** **[Decision OQ-A01]**: **Docker** containers on Azure managed container hosting in an approved region (OQ-A17); infrastructure as code (e.g., Terraform); CI/CD pipeline. **Local:** Docker-based development environment (section 8.5). | Portable and low-ops. Region, subscriptions and environments are decided after local development succeeds. |
| **Secrets & security** | Azure secret and key management (candidate: Azure Key Vault); locally, a non-committed secrets file or local secret store; TLS everywhere; webhook signature verification; WAF/rate limiting at the edge | Credential protection and abuse resistance. |
| **Observability** | **OpenTelemetry**-compatible logs/metrics/traces; error tracking; LLM/conversation tracing; alerting | End-to-end correlation by lead and conversation ID. |
| **Testing** | pytest (unit/integration), contract tests per integration, Playwright (UI), load tests (e.g., k6/Locust), **AI evaluation harness** with golden Hindi/Hinglish/English sets | Quality gates for prompts, models and knowledge changes. |

### 9.2 Logical architecture

```
Lead sources: WhatsApp / Instagram / Meta Ads / Google Ads / Web / Email / Phone / Existing data (spreadsheet) / Staff-entered (LinkedIn, calls, meetings)
        │  Official webhooks, APIs, provider events, controlled imports or portal entry
        ▼
Ingestion API (FastAPI)  → verify signature → persist raw event → idempotency check → return fast
        │  transactional outbox → managed queue
        ▼
Workers: normalise → identity match (customer → leads) → consent/source record → policy check → next action
        ▼
Sales core (modular monolith)
  ├─ Lead lifecycle / state machine      ├─ Qualification & scoring
  ├─ Consent & contact policy engine     ├─ Knowledge & retrieval (pgvector)
  ├─ Agent runtime + LLM gateway         ├─ Follow-up scheduler
  ├─ Booking tools (P1)                  └─ Handover & task management
        ▼
Execution adapters: WhatsApp · email · voice platform · calendar · notifications · business-system adapter
        │  outcomes/webhooks written back (idempotent)
        ▼
PostgreSQL (system of record, audit) + object storage (documents, recordings where permitted)
        ▼
Next.js portal: conversations · handover queue · follow-ups · KPIs · admin · knowledge management
        ▲
n8n: notifications, integration glue, non-critical scheduled processes
```

### 9.3 Key technical patterns

1. **Persist-then-process:** accept the event, write it, enqueue work; never call external providers in the ingestion request path.
2. **Idempotency everywhere:** per-source event keys, unique external IDs, request IDs on outbound sends and bookings.
3. **State machine + validated transitions:** reject out-of-order or stale events; keep reason codes.
4. **Policy engine before every outbound action:** consent, quiet hours, frequency, window rules, ownership, stop conditions — evaluated at execution time, not schedule time.
5. **Tool-only side effects:** the LLM requests actions via typed tools; the backend validates and executes them and returns the real result.
6. **Grounded generation:** retrieval → answer with citations → verification step for restricted claim types → escalate on low coverage.
7. **Dead-letter and replay:** failed jobs and quarantined events are visible and replayable by operators.
8. **Provider adapters:** every external vendor (LLM, voice, messaging, calendar, ERP/CRM) sits behind a replaceable interface with contract tests.
9. **Prompt and model versioning:** each conversation records prompt, model and knowledge versions for audit and regression analysis.
10. **Cost guardrails:** per-conversation token/minute limits, spend alerts, model routing.

### 9.4 Early spikes (validate before committing)

| Spike | Question to answer |
|---|---|
| WhatsApp & Meta setup (before production) | Is the business account verified? Which templates, opt-in and session-window rules apply? Do click-to-WhatsApp referrals expose campaign data? Direct Cloud API or BSP? Does the simulator match the live contract? |
| Hindi / Hinglish quality | Do the Azure AI Foundry models handle Devanagari, romanised Hindi and code-mixing on real handicraft enquiries and objections? Is an evaluation set agreed with a native-speaking reviewer? |
| Knowledge grounding | Can the catalogue be parsed and retrieved reliably (images, variants, materials, dimensions, prices)? How are out-of-stock/custom-order questions handled? |
| Commercial-system access | What system holds products, stock, orders and payments? Is there an API/export route? |
| Policy and market rules | Which market(s) and rules apply to messaging and (later) calling? Who approves? |
| Voice (P1/P2) | Hindi/English naturalness, latency, number availability, transfer, recording and data handling, cost per minute. |
| Hosting region | Cloud chosen: Azure **[Decision OQ-A01]**. Choose the Azure region and subscription layout after reviewing residency, vendor contracts, data transfer and deletion requirements (OQ-A17). |

### 9.5 When to evolve the stack

| Signal | Change |
|---|---|
| Sustained queue delay or provider contention | Separate workers per provider/channel; scale workers independently. |
| High-volume scheduling | Dedicated scheduler/queue service. |
| Heavy reporting load | Read replica, then partitioning/archival, then warehouse. |
| Retrieval latency or scale limits | Dedicated vector store. |
| Multi-entity or multi-customer operation | Tenant isolation and region-specific deployments. |
| Reliability needs from business impact | SLOs, multi-zone deployment, DR targets. |
| Proven need for independent scaling or team ownership | Extract a module into a service. |

## 10. Business-system and data requirements

- Retain the original option set for incumbent systems (including PACT ERP): official API/webhooks; authorised read-only integration; scheduled export/import; or a separate sales CRM layer. The route is chosen **after** the exact product, version and entitlements are verified. **[Brief, Proposal]**
- Data MUST be exportable, and the business MUST be able to continue operating (or migrate) if the supplier relationship ends. Retention rules MUST cover leads, transcripts, recordings, summaries, evidence and backups.
- Test and production data are separated; redacted samples are used for evaluation.

## 11. Metric definitions (to confirm before launch)

| Measure | Rule |
|---|---|
| New leads | Distinct de-duplicated leads in period, by source and campaign. |
| First-response time | Receipt → first **useful, permitted** response (not an auto-acknowledgement). Report median and slowest tenth by channel/hours, with count unanswered. |
| Contacted / reached | Distinct leads with an attempt / distinct leads with a two-way reply or answered call. |
| Qualified | Qualified leads ÷ captured leads in a named intake cohort by a stated cutoff; show open and unreachable. |
| Appointments / demos | Unique confirmed appointments by type; cancellations/reschedules separate; show rate uses appointments due, with an explicit cancellation rule. Do not add demos and appointments without removing overlap. |
| Follow-ups | Pending and overdue by owner, with trigger and purpose. |
| Quality | Escalation rate, unsupported-answer rate, incorrect-claim reviews, repeat-contact rate, failed bookings. A justified escalation is not a failure. |
| Conversion / revenue | Named transition, cohort and window; orders/revenue matched by documented rules; unmatched shown. Revenue counted only from confirmed commercial records. |
| Cost | Pilot cost ÷ distinct reached / qualified / confirmed-demo leads; show call minutes, answer rate, message mix and takeover effort. Zero denominator = "not available". |
| Customer behaviour | Per customer: enquiries = leads; conversions = leads with status Confirmed; price questions = leads where a price was asked. "Price checker" and the hot-lead notification cap use configurable thresholds (OQ-B21). Every count traces to individual leads. **[Decision 2026-12-22]** |

## 12. Acceptance criteria

| # | Exercise | Pass condition |
|---|---|---|
| A1 | **Pilot scenario (Hindi)** — enquiry via the first route | Lead captured once; query understood; answer from approved catalogue with citation; contact details recorded; information-sent follow-up created. |
| A2 | Same scenario in **English** and in **Hinglish** | Same outcome; reply language matches the prospect. |
| A3 | Individual shopper vs business buyer | A shopper gets answers without business-only fields; business details are captured when offered. |
| A4 | Unsupported question; explicit request for a person | No invented claim; correct owner receives question and context; AI follow-up pauses even if live transfer fails. |
| A5 | Duplicate delivery and provider outage | One lead and one eligible outreach sequence; work visible, recoverable, not silently lost. Repeated per enabled source. |
| A6 | Reply / opt-out / handover just before a scheduled follow-up | No obsolete attempt; opt-out is permanent suppression; reply is routed for action. |
| A7 | Out-of-order late event | Does not reopen an opted-out lead or undo a confirmed state. |
| A8 | Policy gaps | With a missing or unapproved rule, the affected outbound activity stays disabled. |
| A9 | Reporting reconciliation | Dashboard counts trace to individual records; metrics match documented formulas; unmatched attribution visible. |
| A10 | Security and operations | Role-based access, audit, secret handling, retention, backup **restore**, incident procedure, kill switch and alerting tested. |
| A11 | Exit test | Representative leads with history, approved content and workflow definitions exported in documented formats. |
| A12 | AI evaluation | Golden Hindi/Hinglish/English sets (including objections and adversarial prompts) pass agreed thresholds before release. |
| A13 | Load and failure | Expected growth and burst traffic tested against targets agreed in discovery. |
| A14 | Identity and returning customers | Exact phone/email/handle match attaches to the existing customer; a name-only match goes to review and shares no context; a merge can be undone with history intact; a message after Confirmed, Rejected or Opted out creates a new lead under the same customer and leaves the closed lead closed; an opted-out lead remains suppressed until the consent workflow lifts suppression. |
| A15 | Leads list and status | Tabs and every filter (status, source platform, contact channel, date range, assigned salesperson, name/phone search) return the right leads; Not reachable appears in Open, while Opted out appears only via its status filter; agent and staff status changes appear in history; only staff or a confirmed commercial record can set Confirmed; an opted-out customer's later message creates a new lead without lifting suppression; a rejected lead has an editable summary and sentiment. |
| A16 | Channel selection | Replies go on the inbound channel; agent-started contact uses the preferred channel, else WhatsApp > Phone call > Email > Instagram messages, skipping non-permitted channels; a channel switch happens only after the customer agrees. |
| A17 | Staff-handled LinkedIn lead | Staff add a lead with a LinkedIn URL and pasted chat; it matches the right customer and shows in the timeline; a manager assigns it; the salesperson is reminded on the follow-up date; no LinkedIn automation exists. |
| *P1+* | Booking, voice, quotation, ERP | Slot conflict yields at most one confirmed booking and no false confirmation; real call/transfer tests in the target market; "ready to order" alerts sales without counting revenue; sync is auditable, recoverable and duplicate-free. |

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Meta/WhatsApp/Google verification or policy delays | Start account verification and app review immediately; use test accounts; choose one first route. |
| Weak Hindi/Hinglish quality | Evaluation set with native reviewer (OQ-B17); model comparison; human handover always available. |
| WhatsApp simulator differs from live platform behaviour | Build the simulator from the official contract; contract tests shared by simulator and live adapter; verify against live endpoints before production (FR-CH-9). |
| Provisional defaults used during local development become permanent without review | Record each one as `Provisional` in the Foundation stories; confirm or change it before any Azure deployment (section 8.5). |
| Agent invents claims, prices or discounts | Approved-source retrieval, deterministic commercial rules, verification step, evaluation set, escalate on uncertainty. |
| Follow-ups annoy customers or breach rules | Policy engine, frequency caps, stop conditions, central opt-out, manual kill switch. |
| Duplicate or out-of-order events | Idempotency keys, state machine, reconciliation jobs. |
| Incumbent system has limited/no API | Early integration spike; export/middleware fallback; sales platform owns lead workflow. |
| Voice/telephony unavailable or costly in market | Defer voice; test real calls before vendor selection. |
| Cost growth | Usage limits, alerts, outcome-based metrics, controlled rollout. |
| Misleading revenue attribution | Define rules; match orders to lead IDs; show unmatched. |
| Vendor lock-in or data inaccessibility | Adapter interfaces; contractual export/ownership; exit test. |
| Over-engineering for assumed scale | Modular monolith; scale-on-evidence triggers (section 9.5). |
| LinkedIn account restriction if chats are automated | No LinkedIn automation (FR-CH-10); browser extension only after a terms review (OQ-B19). |
| Hot-lead notifications flood sales | Notification cap (FR-LEAD-6, OQ-B21). |
| Another person's history shown through a wrong match | All candidate matches, including exact identifiers, require staff review; pending matches remain separate and share no context (FR-ID-1, FR-ID-2, FR-AGT-8). |
| Stolen staff password used to reach customer data (no MFA yet) | **Accepted risk for `dev`** (owner: business owner, 2026-12-28): password-only sign-in with lockout, slow hashes, short sessions and audit. MFA for Admin and Manager must be decided before production (OQ-A19). |

## 14. Open decisions (with recommended defaults)

> **Tracked in [Open_Questions.md](./Open_Questions.md)** (items below include OQ-B01 to OQ-B16 and later decisions; foundation, architecture and security questions are OQ-A01 to OQ-A18). **When a question is resolved, this document MUST be updated** in the sections listed against that question, and the [Foundation stories](./Foundation_Stories.md) updated to match. The `requirements-steward` agent and `resolve-open-questions` skill (in `.github/`) automate this.

| # | Decision | Recommended default |
|---|---|---|
| 1 | Launch market(s) and applicable rules; who signs them off | Name market and a compliance owner before outbound is enabled. |
| 2 | Who the prospects are ("decors"): decorators, decor retailers or home-decor shoppers | Support individual and business buyers; confirm priority segment. |
| 3 | **First channel** | ✅ **Resolved — [OQ-B03](./Open_Questions.md):** WhatsApp, including click-to-WhatsApp from Meta ads; simulated locally, live in production. |
| 4 | Primary outcome of the journey | Buying enquiry handed to sales with context; booking optional. Confirm. |
| 5 | Minimum mandatory fields | Query + name + one contact method (phone or email). |
| 6 | Follow-up interval, attempt limit, quiet hours, owner of unanswered handovers | e.g., first check same day, then at most 2–3 more attempts over ~1 week; confirm. |
| 7 | Priority (hot/warm/cold) rules | Defer scoring to P1; start with simple rules signed off by sales. |
| 8 | Commercial/catalogue system of record | Identify; platform keeps references only. |
| 9 | Catalogue, prices and policies: owner, format, update process | One named content owner; versioned documents. |
| 10 | Human coverage hours and escalation owners | Define rota; callback within agreed time. |
| 11 | Success target and baseline | Measure baseline first-response time by source during discovery; set target afterwards. |
| 12 | Volumes (current, 12-month, peak) | Capture in discovery; use for sizing and cost. |
| 13 | Budget: one-time, monthly ceiling, support level | Provide ceilings; cost model per section 11. Original proposal figures (in lakh, for the cleaning business with voice and ERP scope) are reference only, not a quote for this pilot. |
| 14 | Hosting region and data residency | Cloud ✅ **resolved — [OQ-A01](./Open_Questions.md): Azure**. Region and residency are deferred until local development succeeds ([OQ-A17](./Open_Questions.md)). |
| 15 | Recording/transcription policy and retention | No recording until approved. |
| 16 | Language scope beyond Hindi/English | ✅ **Resolved — [OQ-B16](./Open_Questions.md):** Hindi and English only for now; other languages (e.g., Arabic) later. The reviewer is still to be named ([OQ-B17](./Open_Questions.md)). |
| 17 | Customer identity matching | ✅ **Resolved — [OQ-B22](./Open_Questions.md):** exact matches between distinct records require staff review; repeat messages from the same channel identity continue that conversation and active lead. No cross-channel context before confirmation. |
| 18 | Lead status edge cases | ✅ **Defaulted — [OQ-B20](./Open_Questions.md):** Not reachable is in Open; Opted out appears only by status filter; staff or a confirmed commercial record may set Confirmed; a new message after Opted out creates a new lead while suppression remains until the consent workflow lifts it. |
| 19 | Staff identity and sign-in | ✅ **Resolved — [OQ-A02](./Open_Questions.md):** built-in staff accounts with encrypted username/password login and full profiles (FR-ADM-6, FR-ADM-7); Entra ID only for the Foundry agent's managed identity. MFA deferred ([OQ-A19](./Open_Questions.md)). |

## 15. Traceability to sources

| Source area | Where covered here |
|---|---|
| Brief — lead sources | 5.1, 5.4, 8.1 |
| Brief — call, qualify, explain, objections | 5.4 (voice), 5.5, 5.6, 5.7 |
| Brief — appointments and demos | 5.8 |
| Brief — automatic and quotation follow-up | 5.9, 5.10 |
| Brief — human handover | 5.11 |
| Brief — CRM/ERP (PACT) | 5.12, 7, 10 |
| Brief — dashboard | 5.13, 11 |
| Brief — products, expansion, ownership, UAE-compliant operation, demo and supplier questions | 2.3, 5.6, 5.7, NFR-8/9, 8, 14 (UAE/PACT treated as one deployment's inputs) |
| Proposal — scale principle, architecture, data flow | 2.3, 6, 9 |
| Proposal — lifecycle, channel readiness | 4.1, 5.1–5.4 |
| Proposal — agent design and safety controls | 5.5–5.11, 9.3 |
| Proposal — ERP/CRM architecture and ownership | 5.12, 7, 10 |
| Proposal — dashboard/measures/unit economics | 5.13, 11 |
| Proposal — roadmap, budget, risks, go-live checklist, decisions | 8, 13, 12, 14 |
| Pilot decisions (handicraft, Hindi/English, sources, query-first discovery, information-sent follow-up, faster first contact) | 1, 5.1, 5.5, 5.7, 5.9, 5.13, 8.1, 12 |
| Lead-management decisions 2026-12-22 (status and list, customer → many leads, identity, channel and consent, LinkedIn and staff-handled channels) | 3, 4, 4.2, 5.1–5.5, 5.9, 5.15, 8.1, 9.1, 9.2, 11, 12, 13 |

## 16. Glossary

- **BSP** — Business Solution Provider for WhatsApp.
- **Idempotency** — repeating an operation produces the same effect as doing it once.
- **Outbox pattern** — events are written to the database in the same transaction as the state change, then published reliably to a queue.
- **RAG** — retrieval-augmented generation: answering from retrieved approved documents.
- **Hinglish** — Hindi written in Latin script, often mixed with English.
- **Lakh** — 100,000 (used in the original budget bands).

## 17. Related documents

- [Foundation stories](./Foundation_Stories.md) — architecture-compliance and security foundation plan to complete before feature work.
- [Open questions](./Open_Questions.md) — decisions awaiting answers; resolving one requires updating this document.

## 18. Document history

| Date | Change | Questions resolved | Sections changed |
|---|---|---|---|
| 2026-12-11 | v0.1 — consolidated requirements and technical stack from both source documents plus pilot decisions. | — | All |
| 2026-12-11 | Added links to foundation stories and open questions; added update rule to section 14. | — | 14, 17, 18 |
| 2026-12-14 | Local-development focus; Azure and Azure AI Foundry chosen; WhatsApp first channel with local simulator (new FR-CH-9); Hindi/English only; deferred foundation questions use provisional defaults. | OQ-A01, A06, A08, B03, B16 (A09 interim) | Header, 5.4, 5.5, 8.1, 8.5 (new), 9.1, 9.4, 13, 14, 18 |
| 2026-12-22 | Lead management agreed with the product owner: customer → many leads; lead status mapped to the lifecycle (new 4.2); exact-match auto-merge, name-only to review, reversible merges (FR-ID-1–3 revised, FR-ID-3 now P0; new FR-ID-4, 5); consent and channel switch (new FR-CON-6, 7); LinkedIn staff-handled, channel selection and preferred-channel override (new FR-CH-10–12); cross-channel context for confirmed identities (new FR-AGT-8); new section 5.15 (FR-LEAD-1–9: list and filters, statuses, history, rejection summary and sentiment, price checker, multi-platform hot flag, manual leads, assignment, reminders); source order; accepted risk for shared phone numbers; new acceptance A14–A17. Raised OQ-B18 to B21. | — (new OQ-B18–B21 raised) | 1, 3, 4, 4.2 (new), 5.1–5.5, 5.9, 5.15 (new), 8.1, 9.1, 9.2, 11, 12, 13, 14, 15, 18 |
| 2026-12-22 | Resolved customer identity matching: exact identifiers between distinct records are candidates for staff review, not automatic merges; same-channel messages continue their existing conversation and active lead, while pending candidates share no cross-channel context. | OQ-B22 | 4, 5.2, 5.5, 13, 14, 18 |
| 2026-12-22 | Defaulted lead-status edge cases: tab/filter placement, authority for Confirmed status, and new-lead behavior after an opted-out customer writes again without lifting suppression. | OQ-B20 | 4, 4.2, 5.2, 5.15, 12, 14, 18 |
| 2026-12-28 | Staff identity: built-in staff accounts replace an external identity provider for staff sign-in (new FR-ADM-6, FR-ADM-7); browser-encrypted credentials, scrypt hashes, session cookies; MFA deferred with an accepted risk for `dev` (OQ-A19 raised). | OQ-A02 | 5.14, 6 (NFR-7), 8.5, 9.1, 13, 14, 18 |
| 2026-12-28 | Inbound channel trust: events are processed only for company-owned WhatsApp numbers (new FR-CAP-9) and the webhook requires Meta's mutual-TLS client certificate outside local development (new FR-CAP-10). | — | 5.1, 18 |
