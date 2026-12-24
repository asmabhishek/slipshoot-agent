# Handover flow: requirement and gap report

**Date:** 23 Dec 2026 · **Scope:** WhatsApp → Meta ad → agent follow-up → salesperson takeover → agent resume
**Related requirements:** FR-CAP-5, FR-CH-2, FR-AGT-2, FR-AGT-7, FR-AGT-8, FR-FU-4, FR-HAND-1 to FR-HAND-5, FR-LEAD-6, FR-LEAD-8 ([requirements](./AI_Sales_Agent_Requirements.md))

## 1. The scenario, written as a requirement

A customer writes on WhatsApp and the agent answers. The same customer then clicks a Meta click-to-WhatsApp ad. The agent continues the same chat and follows up. When the lead becomes hot, it is handed to a salesperson. The salesperson owns the chat, and the agent stops. If the salesperson goes offline while the lead is still open and the customer writes again, the agent resumes **in the same chat**. It continues from everything said so far, including what the salesperson said or promised.

### 1.1 Conversation ownership (proposed rule for FR-HAND-4)

Each open conversation has exactly one owner at a time:

| State | Who replies | Entered when | Left when |
|---|---|---|---|
| **Agent** | Agent | New chat; staff released; resume rule fired | Handover is requested or staff takes over |
| **Handover requested** | Agent only acknowledges and answers factual questions. It does not sell, quote or confirm. | Customer asks for a person; hot or buying signal; high-value order; staff flags the lead | Staff takes over, or the request is not picked up within *T-pickup* |
| **Staff** | Salesperson only. The agent is silent and drafts nothing to the customer. | Salesperson clicks **Take over** or sends a message | Staff clicks **Hand back**, closes the lead, or the resume rule fires |
| **Agent (resumed)** | Agent, with a short note to the customer that it is continuing | Staff is away for *T-idle* while the customer is waiting | Staff returns and replies (back to **Staff**) |

Rules that apply in every state:

- One chat per customer and channel. Resume never starts a new conversation.
- Cart reminders and other automated follow-ups pause while the state is **Handover requested** or **Staff** (FR-HAND-3, FR-FU-4).
- The agent's context includes the recent transcript, including staff messages, and a handover note. The agent may repeat a staff promise, such as a discount, only if it is recorded as a structured commitment. It never invents one.
- Every ownership change is audited and shown in the lead's history and the salesperson's **While you were away** view.

## 2. How the test was run

- Isolated database (`backend\data\e2e-flow.db`). WhatsApp simulator on port 4174, backend on 8000 and portal on 3100. Fake (rule-based) model, so the run is repeatable. The scenario was **not** run against the Azure model. The code passes the same limited `UnderstandRequest` input to both providers (see G5), but how Azure behaves with that input is unverified.
- Customer *Meera Kapoor* (`919811122233`); Manager *Satinder*; Salesperson *Riya*.
- Driver script: `e2e_flow.py` in the session folder (not committed).

| # | Step | Result |
|---|---|---|
| 1 | Organic WhatsApp: "Hi, show me your products", then asks a price | ✅ One lead and one chat were created; the agent introduced itself and showed the catalogue |
| 2 | Same phone via Meta ad (`referral.source_id=120210000000555`): "Saw your Instagram ad – I want 2 cushion cover sets 50x50" | ✅ The same lead and chat continued, and the cart was filled. ⚠️ The lead now shows **"Came from whatsapp (ad)"**, although the first touch was organic (G9) |
| 3 | Agent follow-up | ✅ Four cart reminders were scheduled (2 h, 2 d, 5 d, 7 d) |
| 4 | Customer: "Can someone call me? I want a bulk order for my cafe" | ✅ A handover task was created, and the agent replied "I've asked a member of our team to contact you here on WhatsApp shortly." |
| 5 | Manager assigns to Riya | ✅ The audited `lead.assign` returned 200 |
| 6 | Riya's dashboard | ✅ The lead appears in **Do this next** with "Customer asked to speak to a person" and the inquiry text; the activity view shows 4 customer messages, 4 agent replies and a request for a person |
| 7 | Riya takes over, replies or pauses the agent | ❌ `POST /conversations/1/messages`, `/leads/1/takeover` and `/conversations/1/pause` all return **404**. The portal has no reply box, only **Mark done** |
| 8 | Customer writes during handover: "how long will delivery take for 25 sets?" | ❌ **The agent answered and kept selling:** "...To place the order, may I have your name?" |
| 9 | Riya is offline; customer: "Hello? Is anyone there? I want to confirm the order" | ⚠️ The agent replied in the same chat, but asked **"Which size would you like?"** although 50x50 was already in the cart. It also ignored the 25-set bulk request |
| 10 | Follow-ups after handover and assignment | ❌ **4 cart reminders are still pending** for a lead that Riya owns |
| 11 | Audit trail | ⚠️ Only `lead.assign` was recorded. The handover request does not appear in the audit trail or status history |

## 3. Gaps

| ID | Gap | Evidence | Requirement | Severity |
|---|---|---|---|---|
| **G1** | **The salesperson cannot message the customer from the portal.** There is no send API and no reply box, so the "take it over" part of the flow cannot happen in the system. | Step 7: 404; the portal has no composer | FR-HAND-4 | Critical |
| **G2** | **There is no conversation owner or agent pause.** The agent answers every inbound message, even with an open handover and an assigned salesperson. It sells through a requested transfer. The `handover` step is overwritten on the next turn. | Step 8 | FR-HAND-1, FR-HAND-3, FR-HAND-4 | Critical |
| **G3** | **Automated reminders are not paused by handover or ownership.** A reminder is skipped only if the customer replied after it was planned. The next agent turn after a handover schedules a new set. | Step 10: 4 pending; `_followup_skip_reason` in `conversation_flow/flow.py` | FR-HAND-3, FR-FU-4 | High |
| **G4** | **There is no presence, "logged off" state or resume rule.** The system cannot tell whether Riya is away, so there is no defined moment for the agent to return. Today the agent never stopped, so it "resumes" only by accident. | No presence model; local personas are a header switch | FR-HAND-4 ("agreed ownership rule") | High |
| **G5** | **The agent has no conversational memory.** The model receives only the current message, the field it expects and the last language (`UnderstandRequest`). Continuity comes from structured state such as cart, step and focus product. It cannot use earlier wording, bulk quantities, objections or anything a salesperson said. | With the fake model, step 9 asked the size again and ignored "25 sets". The input limit is in `llm_gateway/contract.py` and applies to every provider; Azure behavior was not tested. | FR-AGT-2 (do not re-ask), FR-AGT-8 | High |
| **G6** | **The handover has no context pack.** The task holds only a reason string. It has no customer question, product interest, cart, information sent, promises or recommended action. | Step 4 task: `{"reason": "Customer asked to speak to a person"}` | FR-HAND-2 | Medium |
| **G7** | **Handover tasks have no owner, due time, acknowledgement or overdue state.** **Mark done** closes the task, but it does not change who replies. | Task schema: `id, kind, reason, created_at` | FR-HAND-3 | Medium |
| **G8** | **There is no alert on handover, assignment or buying intent.** The salesperson finds out only if they open the dashboard. Signals such as "bulk order for my cafe" and "I want to confirm the order" do not raise a buying-intent alert. | Steps 4, 5 and 9 | FR-HAND-3, FR-HAND-5 | Medium |
| **G9** | **Ad attribution is overwritten and the touchpoint is lost.** A later ad click fills an empty source, so an organic lead is relabelled "(ad)". Later ad clicks are dropped. The ad and campaign IDs are not shown in the portal. The chat does not mark which message came from the ad, so neither the agent nor the salesperson can see it. | Step 2: lead `source_detail: "ad"`; `upsert_whatsapp_lead` only sets source when it is null | FR-CAP-5 | Medium |
| **G10** | **There is no hot flag.** The multi-platform hot flag and a "hot" marker are absent from the lead model and UI. An ad click and a WhatsApp chat are the same platform, so FR-LEAD-6 would not fire here anyway. A salesperson also has no way to mark a lead hot. | Lead detail has no hot field | FR-LEAD-6, FR-HAND-5 | Medium |
| **G11** | **There is no separate Meta intake.** Only the WhatsApp adapter exists. A Meta Lead Ads form, Messenger or Instagram DM cannot be received or simulated. If it could, current identity rules would create a separate customer and lead and queue an identity review. They would share no context until staff confirms. | `adapters/` contains only `whatsapp.py` | FR-CH-2, FR-ID-1, FR-AGT-8 | Medium (P0 in plan) |
| **G12** | **The agent makes a promise the system cannot keep.** "A member of our team will contact you here on WhatsApp" cannot happen in the system (G1). The promise also has no due time. | Step 4 reply | FR-AGT-7 | Medium |
| **G13** | **The salesperson cannot ask for a hot lead they spot.** Self-claim was removed by decision, so the salesperson must ask a manager outside the system. | The workday shows the lead under Approaching with no action | FR-LEAD-8 (workflow) | Low |
| **G14** | **Handover and ownership changes are not audited or shown in history.** | Step 11 | Audit, FR-HAND-3 | Low |

### What already works

- Messages from the same phone, including ad clicks, continue **one lead and one chat** with cart, step and language intact.
- The "ask for a person" path creates a handover task, prioritises it in the salesperson's **Do this next**, and shows the original inquiry.
- Manager assignment is audited and moves the lead into the salesperson's scope immediately. The salesperson can read the full transcript.

## 4. Proposed build order

| Phase | Delivers | Closes |
|---|---|---|
| **1. Ownership and staff replies** | Add `conversation.owner` (`agent`, `handover_requested` or `staff`) and `owner_user`. Add **Take over**, **Send** and **Hand back** APIs and portal controls. Staff sends go through the same policy engine, including the 24-hour window and template outside it. The agent stays silent while staff owns the chat. A handover pauses reminders. Ownership changes are audited and shown in the digest. | G1, G2, G3, G12, G14 |
| **2. Resume rule** | Add a portal heartbeat for presence. If staff owns the chat, the customer is waiting and staff is away for *T-idle* or offline, the agent resumes in the same chat with a short holding line. When staff returns, ownership goes back to them. | G4 |
| **3. Conversation memory** | Pass the last *N* turns (customer, agent and staff), the handover note and recorded commitments to the model. Add a commitments table for staff discounts, call-back times and bulk quantities. The agent may only restate these. Add golden tests for "do not re-ask" and "continue after staff". | G5 |
| **4. Handover context pack, SLA and alerts** | Add a context-pack panel: reason, question, cart, information sent, promises and recommended action. The task gets an assignee, due time, acknowledgement and overdue state. Send in-portal alerts on handover, assignment and buying intent, capped by OQ-B21. | G6, G7, G8 |
| **5. Attribution and hot** | Add a `lead_touch` table with one row per ad click or source, plus first and last touch. Show ad and campaign in the portal and mark the ad message in the chat. Add hot and buying-intent flags. Add **Request this lead** for salespeople, with manager approval. | G9, G10, G13 |
| **6. Meta intake** | Add a Meta Lead Ads, Messenger or Instagram adapter and simulator, with the identity-review path. | G11 |

## 5. Decisions needed before building

1. **During *Handover requested*, what should the agent do?** Options are to stay silent, send a holding reply only, or keep answering factual questions without selling. The recommended option is a holding reply plus factual answers.
2. **What should *T-pickup* and *T-idle* be?** A suggestion is 15 minutes in business hours. Outside hours, the agent could resume immediately with a "team will reply from 9 am" line.
3. **What counts as "logged off"?** Options are an explicit **Go offline** toggle, no portal heartbeat, or both.
4. **Should the agent repeat staff promises, such as "15% off above 20 sets"?** It should only repeat them when they are recorded as a structured commitment.
5. **Should a salesperson be able to *request* a lead and get manager approval,** or should assignment remain manager-only?
6. **Which Meta intake comes first:** Lead Ads forms or Instagram DM?

## 6. Re-test after the ownership build (23 Dec 2026, Azure model)

The decisions in section 5 were settled as follows:

- The agent holds and answers facts while a person is requested.
- Each salesperson has working hours and a manual meeting status.
- The agent covers during a meeting or outside hours, or after 15 minutes without a reply.
- The chat returns automatically when the salesperson is available.
- The last 10 turns go to the model.

**How the test was run:**

- A real backend, the simulator and the **Azure OpenAI** model were used, on an isolated DB.
- The pickup and idle timers were set to 1 minute for the run.
- Customer *Meera Kapoor* (`919822233355`); manager *Satinder*; salesperson *Riya*.
- Driver script: `e2e_handover.py` in the session folder.

| # | Step | Result |
|---|---|---|
| 1–2 | WhatsApp enquiry, then a Meta ad click from the same phone | ✅ One lead and one chat; 2 sets were added to the cart |
| 3 | "Can a real person talk to me about bulk price?" | ✅ The agent replied "I've asked a member of our team…". The owner became **waiting for a person** and reminders were stopped |
| 4 | Customer asked about delivery to Pune while waiting | ✅ The agent gave the factual answer plus "A member of our team will reply here shortly". It did not push the order |
| 5 | Manager assigns the lead to Riya | ✅ It shows on Riya's My Day as "Customer asked to speak to a person" |
| 6 | Riya clicks **Take over** and replies from the portal | ✅ The owner is Riya. Her message was delivered and is labelled "Riya (salesperson)" |
| 7 | Customer replies to Riya | ✅ **The agent stayed silent** |
| 8 | Riya did not answer within the idle window | ✅ The agent stepped in with "Riya hasn't been able to reply yet… I can see your conversation so far". ❌ The content was wrong (H2) |
| 9 | Riya replies, then sets **Meeting 30 min**; customer asks about gift wrapping, then "what discount did Riya offer?" | ✅ The meeting notice was sent **once**. ❌ Both answers were "Sorry, I didn't quite get that" (H1) |
| 10 | Riya ends the meeting; customer writes | ✅ The chat went back to Riya and the agent stayed silent |
| 11 | Riya's office hours end and she has not handed back; customer wants to confirm 25 sets | ✅ "Riya is away until tomorrow 10:00. I'm the AI assistant…". ❌ It could not help: "didn't get that", and then "at most 18 more" (H1, H3) |
| 12 | Riya is back (customer writes and the agent stays silent ✅). She clicks **Hand back** | ✅ The agent answered the waiting message. ❌ It took "Good morning! Any update?" as the customer's **name** (H4, now fixed) |
| 13 | Audit | ✅ Recorded `lead.assign`, `conversation.takeover`, `conversation.cover` (idle, meeting, off_hours), `presence.change` and `conversation.handback` |

### 6.1 Status of the original gaps

| Gap | Status |
|---|---|
| G1 Staff cannot message | ✅ Fixed: **Take over**, reply box and **Hand back** in the lead panel. Sends go through the same delivery and policy path |
| G2 No owner, agent keeps selling | ✅ Fixed: the owner is agent, waiting, staff or covering. The agent is silent while staff owns the chat |
| G3 Reminders not paused | ✅ Fixed: no cart reminders while a person owns or is awaited, and open reminders are cancelled on takeover |
| G4 No presence or resume rule | ✅ Fixed: working hours and meetings (topbar control), a 15-minute idle rule and automatic return. There is no browser heartbeat, by choice |
| G5 No memory | ⚠️ Partly fixed: the model now receives the last 10 turns, including the salesperson's. Replies are still templates, so the agent cannot use that context in what it says (H1) |
| G12 Promise the system cannot keep | ✅ Fixed: staff can now reply. If nobody picks up within 15 minutes, the agent tells the customer and continues selling |
| G14 Not audited | ✅ Fixed: audit entries for takeover, cover, handback and presence. My Day counts salesperson replies |

G6–G11 and G13 are unchanged.

### 6.2 New gaps found

| ID | Gap | Evidence | Severity |
|---|---|---|---|
| **H1** | **While covering, the agent cannot answer free-form questions.** The model only classifies the message. The reply comes from fixed templates, so it cannot use the conversation. "What discount did Riya offer?", "gift wrapping?" and "I want to confirm 25 sets, what next?" all got "Sorry, I didn't quite get that". | Steps 9 and 11 | Critical for cover quality |
| **H2** | **Terms agreed by the salesperson are not in the system.** Riya offered 25 sets at 15% off in chat. The cart still holds 2 sets at list price, so when asked for the final amount the agent quoted **₹1,998**, which contradicts her. If the customer says "yes", the agent could confirm the wrong order. | Step 8 | High (wrong price risk) |
| **H3** | **Bulk quantities are capped at 20 per line.** "Add 25 teal sets" got "at most 18 more". Bulk orders are exactly the case that needed a salesperson. | Step 11 | Medium |
| **H4** | **A question was saved as the customer's name** when the agent was waiting for a name. | Step 12 | ✅ Fixed: names with ?/!, digits or more than 5 words are rejected (test added) |
| **H5** | **Every cover reply ends with "To place the order, may I have your name?"** It keeps pushing the checkout while the customer is negotiating with a person. This follows from the "full selling power while covering" default. | Steps 8, 9 and 11 | Medium |
| **H6** | **After hand back, an assigned open lead drops off Riya's My Day** because nothing is pending. She has no "my open leads" list there. | Step 13c | Low |

## 7. Cover behaviour decisions and re-test (23 Dec 2026, Azure model)

These decisions were made on H1–H3 and H5:

| Topic | Decision | What was built |
|---|---|---|
| Free-form questions (H1) | **Defer** | When the agent is covering, holding, or a deal exists, a message with no approved answer gets "I've noted this for Riya (back at …), who will confirm it with you here". The question is put on Riya's My Day ("Customer asked: …"). Plain agent chats keep the "didn't get that" fallback |
| Agreed terms (H2) | **Salesperson records the deal**, plus: if Riya offered a discount in chat, the agent may repeat it | The lead panel has a **Record deal** editor (items, quantity, discount up to 50%, note) via `PUT /local/conversations/{id}/deal`, which is audited (`order.deal`). The agent quotes and confirms only these terms ("Discount agreed with Riya (15%)"). Any change the customer asks for (add, remove, cancel, "make it 30") goes to a person. If Riya wrote a discount in chat (a % figure, "discount", "₹N off") since the customer's last confirmed order but did not record it, the agent quotes her message word for word ("Riya wrote to you earlier: "…". Riya will confirm the final amount"). It works out no price from that message and asks Riya to record the deal. Until she does, the order is never confirmed by the agent, even after hand-back |
| Selling while covering (H5) | **Keep warm** (negotiated orders only) | While covering, the agent answers questions and collects the name and address, without pushing checkout on every reply. An ordinary order (no deal, no chat offer) is confirmed as usual. A **negotiated** order (recorded deal or chat offer) is not: a YES becomes "I've told Riya you'd like to go ahead" plus a to-do "Customer said YES… please confirm" |
| Bulk (H3) | **Route to a person** | Above 20 per line: "… is a bulk order, so I've asked a member of our team to help you…", plus a My Day task |

**Re-test**: the same scenario, with Riya recording 25 × 50x50 cushion sets at 15% (₹21,229), plus a second customer asking for 40 vases.

| Step | Result |
|---|---|
| Idle cover, "share the final amount?" | ✅ The agent quoted Riya's deal: subtotal ₹24,975, discount −₹3,746, total **₹21,229** |
| Meeting, "can you do gift wrapping?" | ✅ It was deferred to Riya (back at 21:47) and the task was put on her My Day |
| Meeting, "what was the discount Riya offered?" | ❌ in run 2: the model read "Riya" as the customer's name. ✅ Fixed: the covering or deal salesperson's name is never saved as the customer's (test added) |
| After hours, "add 25 teal sets" | ✅ "This order is at the price Riya agreed with you, so I can't change it myself…" |
| After hours, name and address, then "Yes, confirm it" | ✅ It showed the summary at deal terms and "Riya will confirm". On YES, Riya was told and **no order was placed** |
| After handback, "Good morning! Any update?" | ✅ It shows the order and asks for YES. Fixed in this round: it used to reply "What are you looking for?" |
| After handback, "Yes please confirm my order" | ✅ **ORD-00004 confirmed at ₹21,229 with a 15% discount by Riya**. Fixed: "confirm my order" used to be read as "view cart" |
| New customer: "40 small vases 20cm" | ✅ Routed as a bulk order, owner set to waiting for a person |

### 7.1 Remaining gaps

| ID | Gap | Severity |
|---|---|---|
| H6 | After handback, an assigned open lead drops off Riya's My Day | Low |
| H7 | Model variability: "I want to confirm the order… what do I do next?" was once classified as *decline*. The reply was still sensible (it asked for the address) | Low |
| H8 | Tasks dedupe per lead and kind, so while one handover task is open, a later deferred question does not change its text. Riya sees the first reason only and must read the chat for the rest | Low |
| H9 | Chat offers are detected by keywords (a % figure, "discount", "₹N off") and quoted as written, not understood. A message like "I'll do something on price" is missed, and the agent cannot tell which items an offer covers. Recording the deal remains the reliable path | Low |
| H10 | Covering with chat offers and ordinary-order confirmation were tested with the rule-based model only, not re-run on Azure | To verify |
