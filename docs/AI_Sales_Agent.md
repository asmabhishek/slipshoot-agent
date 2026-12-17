# AI Sales Agent: business requirements

**Purpose:** Turn an enquiry into a useful sales conversation and a clear next action. A prospect should not have to repeat their needs when switching channels or speaking to a salesperson. The sales team should know who needs attention, why, and what was promised.

This is a requirements draft based on the [original business brief](./AI_Sales_Agent.pdf). The [companion proposal](./AI_Sales_Agent_Scalable_Technical_Proposal.md) describes how to operate and verify the service. In this document, **requested** means the brief asks for it; **proposed** means a clarification for review. A requested capability is not necessarily a first-release commitment.

## 1. Product boundary

The customer wants a managed sales operation, not a chatbot that waits for questions. It must capture inbound demand, initiate permitted outreach, qualify prospects, explain products within approved limits, arrange appointments, keep track of unanswered enquiries and involve a person when needed. A salesperson attends the demonstration, makes commercial decisions and acts on buying signals. Following up on a quotation does **not** imply authority to issue it, change its price or accept an order.

| Reusable requirement | Original deployment example | Decision for another deployment |
|---|---|---|
| An approved catalogue with product-specific discovery and demo types | Start with Product 01 and Product 02; later add cleaning equipment, janitorial and sustainable cleaning products | Which offerings, evidence and demo procedures are ready? |
| Natural, professional conversations in supported languages | English requested; Arabic desirable and listed in the target capabilities | Which languages and dialects can the team support, including human takeover? |
| Apply rules for the business, recipient and channel | UAE telephony, local approvals and compliant data handling | Which markets are enabled, and who signs off their rules? |
| Record sales activity and reconcile commercial outcomes | The business uses PACT ERP and asks about direct integration or an alternative CRM | Which system owns each record and what access is actually available? |

Generic means these choices can change without rewriting the sales journey. It does not mean every market, channel or language is available on day one.

## 2. Capture and first contact

| Requested source | What the agent needs to distinguish |
|---|---|
| Instagram / Meta advertising and Google Ads | Capture the submitted enquiry and its source or campaign when available. A submitted ad form is not an Instagram direct-message conversation. |
| Website enquiries and forms | Preserve the question, selected product, contact details and any permissions supplied with the form. |
| Incoming email and WhatsApp | Preserve the conversation context. Distinguish a new enquiry from a reply to an existing follow-up. |
| Incoming phone enquiries and missed calls | Handle an answered inbound call; treat a missed call as a potential callback, not as a completed conversation. |
| Existing customer and lead database | Identify the existing relationship, prior activity, owner and contact restrictions before reactivation. An imported record is not a new marketing enquiry. |

**Requested:** Capture promptly and, where appropriate, reach out quickly by phone, WhatsApp or email. Outbound calls should sound natural and professional. **Proposed acceptance rule:** measure time from receipt to capture separately from time to first *permitted* attempt. If outreach cannot proceed, keep the enquiry and show the reason. Do not equate capture, an attempted call, a delivered message and a conversation.

## 3. Understand the prospect, then qualify

Ask questions that affect fit or the next action. Use information already provided. The cleaning scenario below is the original discovery guide, not a questionnaire every industry must adopt.

| Discovery area | Original information to collect | Sales use |
|---|---|---|
| Account and operating scale | Company name; type of business, such as hotel, restaurant, commercial kitchen or facility manager; number of outlets or locations | Identify the account and size the use case without assuming purchasing power. |
| Current process and need | Current cleaning method, chemicals used, main problem or requirement | Explain the relevant product rather than reciting the catalogue. |
| Product fit and demand | Interest in Product 01, Product 02 or both; approximate requirement or machine count | Route the enquiry to the right specialist and demo. An estimate is not an order quantity. |
| Buying process | Decision-maker or approval route and expected purchase timeline | Distinguish an urgent buyer from someone gathering information for management. |

**Proposed:** Record what the prospect actually said, including "unknown" or "prefers not to answer." A missing answer is not a disqualification. Store qualification outcome, reason, next action and owner. Keep hot/warm/cold priority separate from stage: a hot lead may still be waiting for approval. Sales must approve the criteria before these labels drive outreach.

## 4. Explain, handle objections and know when to stop

Use only current, company-approved brochures, specifications, FAQs, pricing guidance and sales material. Apply claims to the correct product and market. The original asks "Is it approved in the UAE?"; the reusable question is "What evidence covers this product for this use in this market?"

| Prospect situation | Expected behaviour |
|---|---|
| Price is high; current method already works | Clarify the comparison and explain approved differences. Do not invent savings or offer an unauthorized discount. |
| Management must decide | Offer approved material or a meeting with the decision-maker; agree on a useful next contact rather than treating this as a rejection. |
| Asks how the technology works, or about safety or certification | Answer within the evidence. If it does not cover the question, say what needs confirmation and hand the exact question to a person. Absence of evidence is not evidence of approval or rejection. |
| Wants a demonstration or a salesperson | Move to booking or handover; do not make a willing prospect finish a scripted pitch. |

## 5. Book a real appointment

Support product-specific demonstrations, customer meetings, site visits and online meetings. Check the responsible team's calendar, agree on the type, time, time zone and location or meeting link, then confirm and send reminders through an appropriate channel. Sales needs the booking and a summary of the need, product, decision process and promises already made.

**Proposed acceptance rule:** An offered slot is not a booking. If the slot is taken before confirmation, offer alternatives. If the booking succeeds but the confirmation message fails, keep the appointment, flag the delivery failure and do not create a second booking. A reschedule or cancellation must retire obsolete reminders.

## 6. Follow-up is a core workflow

The brief treats this as a priority, not an optional notification feature. A predefined schedule should tell the agent *why* another contact is useful. The actual intervals, maximum attempts and channel sequence remain business decisions.

| Trigger | Purpose of next action | Exit or change of course |
|---|---|---|
| New enquiry, no answer | Retry through an appropriate permitted channel | A reply ends the no-answer sequence; pick up the conversation. |
| Information requested | Check whether the material answered the question | Resolve the need, offer a meeting or pass the open question to sales. |
| Old lead | Re-establish relevance only where contact is permitted | Suppress ineligible records; retire the sequence after its agreed limit. |
| Demo attended, no purchase | Learn what is blocking a decision | Record the blocker, arrange a next step or close the opportunity. |
| Quotation issued (requested as a later capability) | Determine the prospect's position on the actual quote | Record **interested, negotiating, not interested, waiting for approval, ready for meeting/demo, or ready to order**. Alert sales for negotiation or order readiness; do not mark a sale from intent alone. |

**Proposed control:** Before each attempt recheck replies, preferences, opt-outs, ownership, bookings and whether the opportunity is still active. A booking ends prospecting reminders but may start appointment reminders where permitted. An opt-out is not a request to try another channel. Manual handover pauses conflicting automation.

## 7. Human ownership and business records

**Requested:** Immediately transfer or escalate when the prospect asks for a salesperson or the answer is outside approved knowledge. Alert the team when someone is ready to buy. **Proposed:** If nobody can take a live transfer, explain that accurately, create an assigned callback with a due time, and make overdue callbacks visible. Creating a task is not evidence a salesperson has responded.

Keep the lead, source, conversations and call summaries, qualification answers, appointments, follow-ups and sales status accessible to the business. Associate activities with the right contact and opportunity; a second enquiry from an existing customer is not necessarily a duplicate sale. Record audio or produce transcripts only where permitted. The business requests ownership and continued access to customer data, workflows and business knowledge, including when a supplier relationship ends.

## 8. Reporting that sales can act on

| Requested view | Interpretation to agree before launch |
|---|---|
| New leads and source; contacted and qualified leads; completed calls | Show distinct leads alongside activity counts. Agree what constitutes contact and a completed call. |
| Appointments and demos booked; quotations issued | A demo may be an appointment subtype. Do not add the two totals blindly. Count issued quotes from the designated commercial record. |
| Follow-ups pending; hot/warm/cold leads | Show due and overdue work by owner, with the reason for priority. |
| Conversion rate; sales generated from leads | Name the transition, cohort and observation period. Count a sale using confirmed business records; show unmatched outcomes rather than guessing attribution. |

## 9. Demonstration and supplier response

The requested buying test is a **live walkthrough of the business's own scenario**: an ad enquiry arrives; the agent calls, discovers the need, handles a price objection from approved material, offers the right product demo, books an available slot and sends confirmation. The salesperson can see what the prospect said and what to do next. Continue the journey with a reminder, salesperson-led demo, issued quotation, follow-up and a ready-to-buy alert as those capabilities become available.

For procurement, request a feasibility statement, supported channels and integration limitations, local calling and transfer capabilities, security and compliance arrangements, implementation schedule, references for comparable work and earliest live-demo availability. Separate setup, recurring platform charges, call and message usage, ongoing support and other third-party costs. Architecture and supplier selection are deferred here, not removed from the eventual procurement decision.

## 10. First pilot: handicraft enquiries

After review, the business selected **one business first, with a design reusable elsewhere**. The cleaning-equipment examples above preserve the source brief; they are not the pilot catalogue.

| Pilot input | Requirement or open detail |
|---|---|
| Offering and audience | Handicraft items. The audience was described as homemakers, shoppers and "decors"; confirm whether the last term means decorators, decor retailers or people buying home decor. Support both individual and business enquiries. |
| Languages and sources | Hindi and English. Candidate sources are WhatsApp, Instagram, Google Ads and Meta Ads; more may follow. Distinguish an Instagram message from a Meta ad enquiry that opens WhatsApp. Capture the originating campaign when known, not just the inbox where the message lands. |
| Minimum discovery | Understand the sales query first, then identify the person or entity and relevant contact details such as phone or email. Do not require a company, both contact methods or a cleaning-specific qualification answer to respond. Exact mandatory fields and priority thresholds remain open. |
| First follow-up | Prioritize prospects who were sent information. Preserve what was sent and the open question so the next message is useful. Timing, attempt limit and human owner have not yet been set. |
| Candidate success measure | Faster first contact is the leading idea, not a committed target. Proposed: measure receipt to the first useful, permitted response, not an automatic receipt. Establish a baseline by source before setting a target. |

**Proposed pilot walkthrough:** A shopper asks about a handicraft item in Hindi on WhatsApp after seeing an ad. The agent identifies the item and question, answers from approved catalogue material, and records the relevant contact and what it sent. If permitted, it follows up on that information. Run the same journey in English. A call or meeting can be offered when useful; whether the main outcome should be a booking, a buying enquiry handed to sales or something else is still open. No launch market is inferred from language.

## 11. Source cross-check

| Original brief | Coverage in this draft |
|---|---|
| pp. 1-2: sources, voice, discovery, approved knowledge, objections and appointments | Sections 1-5; both initial products and the original discovery examples retained. |
| pp. 3-4: recurring and quotation follow-up, escalation, ERP, example journey and dashboard | Sections 5-9; quotation status distinguished from confirmed revenue. |
| pp. 4-6: expansion, channels, languages, recording, ownership and supplier/demo request | Sections 1-2 and 7-9; regional and incumbent-system needs retained as deployment inputs. |
