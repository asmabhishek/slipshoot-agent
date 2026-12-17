# AI Sales Agent: scalable service proposal

**Recommendation:** Prove one complete sales journey before adding channels. Scale only when the team can explain, for any enquiry, what happened, whether contact was permitted, who owns the next action and whether the result reached the business record.

This rewrites the [original scalable proposal](./AI_Sales_Agent_Scalable_Technical_Proposal.pdf) against the [business requirements](./AI_Sales_Agent.md). It proposes operating rules and acceptance tests, not a technology stack, vendor commitment, legal opinion or fixed-price quote. The original two-product cleaning business is a useful pilot; its country, language pair and ERP are not prerequisites for other deployments.

## 1. One sales journey, several independent facts

Do not compress the entire journey into a single "lead status." A qualified prospect may also have an appointment, a pending quote and a request not to receive marketing calls. Losing any one of these facts can produce a bad next action.

| Track | Record and use |
|---|---|
| Identity and acquisition | Keep the external enquiry reference, contact, account, product interest, campaign and receipt time. Repeated delivery of one submission is not a second enquiry. A shared switchboard alone is not proof two contacts are one person. Route uncertain matches for review. |
| Sales progression | Captured, attempted, reached, qualifying, qualified or disqualified; then meeting offered, booked or declined, attended or no-show, quote issued, negotiating, won or lost as applicable. Preserve reasons. A buyer can skip a demo; a missed call is not a loss. |
| Contact authority | Track evidence, purpose, channel, market, timestamps and withdrawals. Receiving an enquiry is not blanket permission for future marketing. |
| Work and ownership | For each open item record responsible person/team, due time, last result and next step. Distinguish automated work, human-owned work, completed work and work blocked pending review. |
| Commercial outcomes | Link the booking, quote, order and value to business references. A prospect's stated intention and a salesperson's confirmed outcome are separate events. |

**Order of operations:** capture the enquiry and its source before attempting external work; resolve identity and permissions; choose the next action; execute it; record the actual outcome. Recheck eligibility just before calling or sending. If a reply and a scheduled follow-up cross, process the new context before allowing another attempt.

## 2. Channel readiness, not just connectivity

| Route | Evidence required before enabling it |
|---|---|
| Meta / Instagram and Google lead forms | Account permissions and test submissions from the actual forms. Verify attribution, duplicate delivery and missing contact details. Test Instagram direct messages separately if in scope. |
| Website | Valid and incomplete submissions, spam handling, evidence of the notice shown and preservation of product selection. |
| Email and WhatsApp | Correct threading, replies and delivery failures. Validate channel permissions, relevant templates and messaging windows. Handle email attachments safely. |
| Phone | Test a real inbound call, outbound call, missed call and transfer using the intended market and numbers. Listen for comprehension, latency, interruptions, pronunciation and recovery in each supported language. Verify what happens when nobody answers a transfer. |
| Existing records | Map identifiers, ownership, commercial history, permissions and suppression lists. Review a sample import before authorizing any reactivation. |

Enable inbound capture separately from outbound campaigns. A channel can be ready to receive leads while its outbound permissions or local calling arrangements are unresolved.

## 3. Agent decisions and business controls

- **Knowledge:** A named product owner approves each source, claim, price guideline, market, language and effective version. Test answers against that material; record the supporting reference for review. Retire outdated evidence. A translated claim must not acquire a broader meaning than its approved source.
- **Qualification and priority:** Sales defines the minimum discovery fields per product and what makes a lead qualified. Score fit, need, urgency, authority, scale and engagement only where evidence exists. Show reasons and missing information. A high score can prioritize human attention; it cannot override contact restrictions.
- **Commercial limits:** Explain approved terms. Escalate unsupported certification, performance or savings claims, complaints, repeated misunderstandings, discretionary discounts and contractual commitments. Make a requested human transfer immediate; do not try to sell through it.
- **Booking:** Check live availability for the right person, meeting type and time zone. Confirm only after the appointment exists. If the calendar times out after submission, check for the booking before retrying. Record attendance separately from booking.
- **Follow-up:** Maintain the purpose, due time, permitted routes, maximum attempts and stop conditions for each sequence. Recheck opt-out, reply, disqualification, booking and human ownership on execution. A post-quote sequence needs an issued quote reference; a draft quote must not trigger it.
- **Handover:** Pass the reason, prospect's actual question, relevant history, product, promises and recommended action. Assign a recipient and track acknowledgement. Resume automated activity only under an agreed ownership rule.

## 4. Business systems: decide who can change each fact

PACT is the original customer's incumbent ERP, not a verified integration or a default CRM. For any incumbent, obtain the exact product/version, entitlements, documentation, vendor contact and safe test access. Prove the required reads and writes with representative records before promising a live connection.

| Record | Proposed authority | Boundary |
|---|---|---|
| Lead journey, permissions, qualification, conversations, tasks, attribution | Sales workspace or existing CRM if suitable | Give sales one operational view. Apply the latest suppression even when a stale import says contact is allowed. |
| Slot availability and confirmed appointment | Sales calendar | Reflect the authoritative booking, cancellation or reschedule in the sales record. |
| Approved claims and sales guidance | Business content owner | Approval is explicit; a sales note or customer assertion does not become product evidence. |
| Catalogue, stock, issued quotation, order, financial value | Designated commercial system, often ERP | Record references and last confirmed state. Do not let an agent summary overwrite a price, order or accounting result. |

Prefer a supported direct exchange where coverage is proven. Where access is partial, use authorized read-only access or controlled export/import with agreed freshness. Never rely on undocumented writes. If the incumbent cannot manage conversations and follow-ups, maintain those in a separate sales workspace and exchange only agreed records. Define matching keys, conflict owner, update direction and tolerated delay for each exchange.

For each synchronization show last success, pending and rejected records, reason, owner and recovery action. Reconcile counts **and individual references**: two systems can have equal totals but disagree on which quote belongs to which lead.

## 5. Growth and failure handling

Start with one operating workflow and shared contact rules. Separate responsibilities for capture, outreach, booking, scheduling, reporting and commercial reconciliation so a failure in one does not erase another's work. Add capacity or operational separation when sustained delay, failures or cost justify it, not just because volume might grow.

| Condition | Required behaviour and evidence |
|---|---|
| Campaign burst or provider outage | Preserve accepted enquiries; display pending work and its age. Recover without losing leads or releasing an unsafe burst of late calls. |
| Duplicate, delayed or out-of-order events | Recognize the original action and retain history. A late "call attempted" must not reopen an opted-out lead or undo a confirmed booking. |
| Temporary versus permanent failure | Retry temporary failures with increasing delay and a limit. Route invalid addresses, revoked permissions and exhausted retries to review. Verify uncertain outcomes before repeating an external action. |
| Restart during a long cadence | Recover due work and ownership. Recheck current policy rather than blindly executing yesterday's schedule. |
| Growing history or additional markets | Keep records searchable and exportable under retention rules; maintain product/market-specific policies. Independent businesses sharing a service would need access isolation; a multi-customer service is not assumed. |
| Operating pressure | Monitor capture delay, oldest eligible pending action, delivery failures, failed transfers, booking conflicts, sync lag and cost per outcome. Assign alerts to people with documented recovery steps. Test restore, not just backup creation. |

Discovery must set current and twelve-month volumes, peak arrival rate, inbound/outbound mix, concurrent conversations, hours of coverage, acceptable delays and recovery targets. The source supplies no binding throughput, availability or response-time promise.

## 6. Privacy, security and exit rights

Market readiness requires review of applicable outreach, AI identification, caller identity, permitted hours, frequency, opt-out, recording and transcription rules. Verify these for the recipient and communication purpose with the appropriate business/legal owner. If approval is missing, keep the affected activity disabled; do not infer permission from a language, phone prefix or stored lead.

Restrict access by role, protect stored and transmitted data and credentials, audit sensitive access, separate test and live information and use redacted examples for evaluation. Agree retention and deletion rules for leads, audio, transcripts, summaries, evidence and backups. Verify supplier processing locations, subprocessors, cross-border transfers, retention and deletion capability before enablement.

Test an exit: export representative leads with history and source identifiers, approved content and workflow definitions in documented formats. Contractually establish ownership and access to custom materials, integration work, dashboards and supplier-held recordings or logs; do not assume vendor portability.

## 7. Measures and unit economics

Agree on formulas, time windows and sources before launch. The following definitions are proposed for validation:

| Measure | Counting rule |
|---|---|
| Reach and qualification | Distinct leads reached / distinct leads attempted; qualified leads / captured leads in a named intake cohort by a stated cutoff. Show unreachable and still-open leads. |
| Bookings and attendance | Count unique confirmed appointments by type. Show cancellations and reschedules separately. For show rate, use appointments due in the period, with an explicit cancellation rule. |
| Follow-up and quality | Show pending and overdue actions by owner; review escalations, unsupported answers, incorrect claims, repeat contact and failed booking attempts. A justified escalation is not a quality failure. |
| Pipeline and revenue | Show issued quotations, stage and outcome. Match confirmed orders and revenue to leads and campaigns using agreed rules; disclose unmatched or ambiguous orders. Show cost per lead by campaign only if spend is available. |
| Operating cost | Divide agreed pilot costs by distinct reached leads, qualified leads and confirmed demos respectively. Report call minutes, answer rate, duration, message mix and takeover effort alongside the totals. A zero denominator means "not available," not zero cost. |

## 8. Delivery and commercial assumptions

The proposal's timing is an **illustrative sequence**, not a commitment. Permissions, representative product evidence, a working sales calendar, local voice access, human coverage and commercial-system access determine the critical path.

| Phase | Original planning window | Evidence needed to exit |
|---|---|---|
| Discovery | 3-5 working days | Owners, source access, market policy, catalogue, volumes, calendar and commercial-system feasibility documented; blockers visible. |
| Demonstration | Week 1 | One source, one supported voice language (English in the example), two products, real available test slot, approved price response and salesperson summary. |
| Lead operations pilot | Weeks 2-3 | Enabled ad/web sources, deduplication, working lead view, permitted message follow-up and owned handover. |
| Production integration pilot | Weeks 4-6 | Inbound/missed calls, market-specific voice/language tests, commercial sync pilot, monitoring, security checks and user acceptance. |
| Controlled rollout | Weeks 7-10+ | Old lead and quote workflows, attribution checks, burst and recovery tests, operating procedures and gradual workload increases. |

**Cost context:** The original's one-time planning bands are 1.5-3 lakh for a proof of concept, 5-10 lakh for a production MVP and 10-20 lakh or more for full rollout (one lakh = 100,000). These are scope bands, not amounts to add together. Its initial monthly infrastructure/monitoring allowance is 5,000-30,000+, within a broader moderate-volume operating estimate of 25,000-1.5 lakh+ per month, excluding substantial support retainers and one-off changes. Confirm currency and scope before using these figures; they are not current supplier rates or a generic-market budget.

For a new rollout, price setup and migration separately from recurring service, phone number rental, connected and transferred minutes, recording, outbound templates/messages, processing, storage, monitoring and support coverage. Model low, expected and peak usage with pilot data. Set spending alerts and call-duration limits; evaluate cost per successful next step, not lead count alone.

## 9. Acceptance evidence before launch

| Exercise | Pass condition |
|---|---|
| Original live sales scenario | Submit a representative enquiry, qualify it, raise a price objection and book a product demo. Prospect gets the correct confirmation; salesperson sees one booking, discovery summary and next action. |
| Unsupported market approval; explicit request for a human | No invented claim. Correct team receives the question and context; automated prospecting pauses even if live transfer fails. |
| Repeat a submission during a channel outage | One enquiry and one eligible outreach sequence remain; the work is visible, recoverable and not silently lost. Repeat for every enabled source. |
| Reply, withdraw permission or book just before a follow-up | No obsolete attempt is sent. The record distinguishes a reply needing action from permanent suppression or an appointment reminder. Test disqualification and manual takeover too. |
| Two people request the last slot; calendar returns an uncertain result | At most one confirmed appointment for that slot; no false confirmation or duplicate on retry. |
| Retry a rejected quote update, then follow up | Correct quote is linked once; correction and recovery are auditable. "Ready to order" alerts sales but does not increment confirmed revenue. |
| Reconcile a reporting cohort | Counts can be traced to individual records; ambiguous orders are visible. Both products have the agreed discovery fields or explicit gaps. |
| Exercise production controls | Representative language and transfer tests pass; access, retention, export, backup restoration, incident response, burst handling and recovery meet the targets agreed in discovery. |

## 10. Decisions still needed

**Pilot direction after review:** Start with one handicraft business, not a shared service for multiple companies. Test Hindi and English. WhatsApp, Instagram, Google Ads and Meta Ads are candidate sources, not four approved integrations. Choose one permitted route for the first demonstration and expand after proving capture, a useful first response and context-aware follow-up after information is sent. The original demonstration and schedule in sections 8-9 are reference scenarios, not a promise to deploy voice or demo booking first for handicrafts.

For the pilot, verify that an individual shopper can get an answer without supplying business-only fields; a business buyer can record entity details; and a reply suppresses the pending information follow-up. For ad-to-messaging journeys, keep acquisition source distinct from conversation channel. To evaluate faster first contact, compare receipt-to-first-useful-response times before and during the pilot by channel and staffed hours; show the number still unanswered alongside the median and slowest tenth. Baseline, target and final sales outcome are undecided.

Still needed: market, first route and product examples, approved catalogue and prices, language review owners, minimum contact fields, follow-up interval and limit, escalation owner, commercial record authority, volume, spending ceiling and support hours. Capture unresolved dependencies as gates: they should restrict the affected feature, not silently change the product promise.

**Source cross-check:** Proposal pp. 1-5 inform the service boundaries and growth rules; pp. 6-7 inform lifecycle, channels, knowledge and record ownership; pp. 8-9 inform rollout, economics, privacy and portability; pp. 10-11 inform failure tests, launch gates and discovery decisions. Named implementation technologies are deliberately omitted. The business brief remains the authority on the requested outcome if a proposal recommendation has not been accepted.
