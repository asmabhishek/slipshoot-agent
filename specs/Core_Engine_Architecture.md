# AI Sales Agent — Core Engine Architecture (Inbound and Outbound)

| | |
|---|---|
| **Status** | Draft v0.1 for review. Input to **FND-GOV-2** (target architecture and module map) and **FND-PLT-1 to 10**. |
| **Scope** | The channel-agnostic core engine, the inbound and outbound flows for messaging (WhatsApp first) and the inbound and outbound **voice call** flows (P1/P2, designed for, not built in P0). |
| **Parents** | [Foundation Stories](./Foundation_Stories.md), [Requirements](./AI_Sales_Agent_Requirements.md) (sections 2.3, 5.1, 5.3, 5.4, 9), [Open Questions](./Open_Questions.md) |
| **Assumptions** | Local-first (Foundation Stories 4.2). Modular monolith, Python/FastAPI, PostgreSQL, DB-backed queue behind a queue interface. Voice runs on a specialist platform (requirements 9.1); there is no custom speech or telephony stack. |

---

## 1. Analysis of the foundation stories

### 1.1 What the core engine is

The core engine is the set of stories that every feature inherits. In story terms:

| Capability | Stories |
|---|---|
| Data and API baseline | PLT-1, PLT-2, ENG-7 |
| Inbound path (persist first) | PLT-3, SEC-5 |
| Reliable async execution | PLT-4, PLT-5 |
| State integrity | PLT-6 |
| Outbound path (recheck, then act) | PLT-7, PLT-8, CMP-1, CMP-2 |
| Test double for the first channel | PLT-10 |
| Accountability | SEC-7, SEC-8, OPS-1 (basic) |
| Proof it all fits | PLT-9 (walking skeleton) |
| Agent brain (plugs into the engine) | AI-1, AI-5 (then AI-4, AI-2, AI-3) |

### 1.2 Findings and proposed adjustments

| # | Finding | Impact | Proposal |
|---|---|---|---|
| F1 | **PLT-9 needs a "policy stub", but CMP-1/CMP-2 sit in a later part of the dependency chain** (CMP-2 depends on PLT-5, and PLT-5 is blocked by OQ-B06). | The skeleton could be built with no outbound gate, and the gate retrofitted. | Build the **policy engine port and a default-deny implementation in slice 2** (section 8). Rules arrive later, but no adapter is ever callable without an approval (section 5.3). |
| F2 | **"Outbound adapter is invoked without the policy engine" (ARC-1) is only a test, not a design.** | Tests can miss a path. | Make it structural: adapters accept only an `ApprovedAction` that the policy engine alone can create (section 5.3). ARC-1 then verifies the structure. |
| F3 | **Voice is a real-time exception to "never call providers inline".** In-call tool calls and inbound-call routing need a synchronous answer within a tight latency budget. | PLT-3 and PLT-7 as written do not cover it. | Define a **synchronous fast path** with strict rules (section 6.3): local reads and an idempotent write only, never another provider. |
| F4 | **PLT-10 simulates WhatsApp only.** No story covers a voice contract or a voice simulator. | Voice design is untestable locally, and the voice adapter contract would be guessed. | Add **FND-PLT-11 (proposed)**: voice provider contract and call simulator, sized M, **P1** (section 9). |
| F5 | **PLT-7 lists a voice interface but no call-specific data.** PLT-1 has no `call` table. | Calls would be forced into `message`. | Add `call` and `call_event` to the PLT-1 core tables, and an `outbound_action` table for every intended side effect (section 4). |
| F6 | **"Attempted, delivered, replied, useful response" (section 2) needs one place to live.** | Without it, a send success and a reply get conflated. | `outbound_action` plus status events carry the attempt and delivery lifecycle (section 4.2). |
| F7 | **PLT-5 (scheduler) is blocked by OQ-B06** (follow-up cadence). | Blocks FND-CMP-2 and PLT-9 if treated strictly. | The scheduler is generic due-time rows. Cadence is configuration and is not needed to build the mechanism. Treat as provisionally unblocked. |
| F8 | **Dependency wording.** FND-PLT-1 depends on "ENG-1 (local)"; PLT-8 depends on ENG-7; PLT-3 depends on PLT-1 and PLT-2. | None, but PLT-6 (state machine) should be built before the agent writes any state. | Order in section 8 already respects this. |
| F9 | **Tenant identifier is a provisional default (OQ-A12).** | Retrofitting is costly. | Include `tenant_id` on every core table now, and enforce it in the repository layer. |

---

## 2. Design rules (from requirements section 2.3 and 9.3)

1. **Persist first, act later.** Accept, verify, store, enqueue. No provider call in the ingestion path (exception: section 6.3).
2. **Recheck before acting.** Consent, suppression, hours, frequency, ownership and state are re-evaluated at execution time, never trusted from schedule time.
3. **One lead, many independent facts.** Identity, stage, permission, tasks and commercial reference are separate tracks.
4. **Idempotency everywhere.** Every inbound event and outbound action has a deterministic key.
5. **Real results only.** Nothing is confirmed to the prospect before the provider confirms success.
6. **Side effects only through tools and adapters.** The LLM requests; the backend validates and executes.
7. **Channels are plugins.** A new channel adds an adapter and a normaliser. It does not change the lead model (FR-CAP-1).

---

## 3. Module map and allowed dependencies

Modules expose a public interface (`api.py`) and keep internals private. Imports flow downward only; this is the rule ARC-1 enforces. Each table has exactly one owning module.

```
                      ┌────────────────────────────────────────────┐
  Entry points        │  api (FastAPI routers, webhooks, portal API)│   worker runner, scheduler runner
                      └───────────────┬────────────────────────────┘
                                      ▼
  Orchestration       ┌──────────────────────────────────────────────────────────┐
                      │ conversation_flow  (inbound handling, outbound intents)   │
                      └──┬───────────┬───────────┬──────────────┬────────────────┘
                         ▼           ▼           ▼              ▼
  Domain              agent_runtime  lead_core   contact_policy  handover_tasks
                      (AI-5, tools)  (lead,      (consent,       (tasks, callbacks)
                                      identity,   suppression,
                                      state       policy engine,
                                      machine)    kill switches)
                         │           │           │              │
                         └───────────┴─────┬─────┴──────────────┘
                                           ▼
  Execution           dispatcher ──► channel adapters (whatsapp, voice, email, calendar, …)
                      llm_gateway (AI-1)        knowledge (AI-4)
                                           ▼
  Platform            ingestion │ outbox_queue │ scheduler │ audit │ config_flags │ observability │ persistence
```

| Module | Owns (tables) | May depend on | Notes |
|---|---|---|---|
| `ingestion` | `raw_event`, `quarantine` | `persistence`, `audit`, `outbox_queue`, `config_flags` | Verifies, stores, enqueues. **Cannot import any adapter** (fitness function). |
| `outbox_queue` | `outbox`, `job`, `dead_letter` | `persistence` | Queue interface; DB-backed locally, Azure queue later. |
| `scheduler` | `schedule_entry` | `outbox_queue` | Due-time rows; produces jobs only. |
| `lead_core` | `lead`, `contact`, `contact_identifier`, `lead_stage_history` | `persistence`, `audit` | Identity match and state machine (PLT-6). |
| `contact_policy` | `consent`, `suppression`, `policy_rule`, `policy_decision`, `kill_switch` | `lead_core` (read), `config_flags`, `audit` | Only module that can mint an `ApprovedAction`. Default deny. |
| `conversation_flow` | `conversation`, `message`, `call`, `call_event`, `outbound_action` | `lead_core`, `contact_policy`, `agent_runtime`, `dispatcher`, `handover_tasks` | The orchestrator. Inbound normalised events and outbound intents. |
| `agent_runtime` | `agent_run`, `tool_call` | `llm_gateway`, `knowledge`, tools registered by other modules | No provider-specific code. |
| `handover_tasks` | `task`, `handover` | `lead_core`, `audit` | Callbacks, notifications. |
| `dispatcher` | — | `channel adapters`, `contact_policy` (token type only) | Accepts `ApprovedAction` only. |
| `adapters.*` | — | provider SDKs only | Each has a fake and a simulator or live variant. |

---

## 4. Core data model (additions to PLT-1)

All tables carry `tenant_id`, `created_at`, `updated_at` and a surrogate ID.

### 4.1 Entities

| Table | Purpose | Key columns / constraints |
|---|---|---|
| `raw_event` | Immutable inbound payload | `source`, `external_event_id`, `payload (JSONB)`, `signature_ok`, `received_at`; **unique** `(tenant_id, source, external_event_id)` |
| `quarantine` | Rejected or failed events | `raw_event_id`, `reason`, `replayed_at` |
| `contact` / `contact_identifier` | Person and normalised identifiers | identifier `(type, normalised_value)`; type in phone, email, whatsapp_id, instagram_handle |
| `lead` | One opportunity | `contact_id`, `source`, `campaign`, `ad_id` (acquisition, separate from channel) |
| `conversation` | Thread on one channel | `lead_id`, `channel`, `language`, `window_expires_at` |
| `message` | One text/media message | `conversation_id`, `direction`, `external_message_id` (unique per channel), `status` |
| `call` | One voice call | `conversation_id`, `direction`, `provider`, `provider_call_id` (unique), `status`, `started_at`, `answered_at`, `ended_at`, `end_reason`, `duration_s`, `recording_ref`, `transcript_ref`, `summary` |
| `call_event` | Ordered provider events | `call_id`, `event_type`, `provider_seq`, `occurred_at`; unique `(call_id, event_type, provider_seq)` |
| `consent` / `suppression` | Evidence and opt-outs | evidence, purpose, channel, market, withdrawal |
| `outbound_action` | **Every intended side effect** | see 4.2 |
| `policy_decision` | Result of each policy evaluation | `action_id`, `decision`, `reason_codes`, `rules_version`, `evaluated_at` |
| `task` | Handover and callback work | `lead_id`, `type`, `due_at`, `assignee`, `status` |
| `outbox`, `job`, `dead_letter` | Reliable async work | `idempotency_key`, `attempts`, `next_attempt_at`, `locked_by` |
| `audit_event` | Append-only | who, what, when, why, correlation IDs |

### 4.2 `outbound_action` lifecycle

One row per intended side effect (send message, place call, transfer call, book slot, notify). It is the single record of "attempted → delivered → replied".

```
requested ─► policy_approved ─► dispatching ─► accepted ─► delivered ─► read ─► replied
     │              │                 │             │
     └► policy_denied (terminal)      └► failed (retryable / terminal)     └► failed (provider callback)
                                      └► cancelled (kill switch, opt-out, state changed)
```

Key columns: `type`, `channel`, `lead_id`, `conversation_id`, `idempotency_key` (unique), `payload`, `provider_ref`, `status`, `status_reason`, `requested_by` (agent, scheduler, human), `not_before`, `expires_at`.

"Accepted" means the provider took the request. It is not "delivered", and it is never shown to the prospect as confirmation of anything.

---

## 5. Outbound architecture (all channels)

### 5.1 Flow

```mermaid
sequenceDiagram
    participant T as Trigger (agent / scheduler / human)
    participant CF as conversation_flow
    participant DB as PostgreSQL
    participant W as Worker
    participant P as contact_policy
    participant D as dispatcher
    participant A as Channel adapter
    participant X as Provider or simulator

    T->>CF: request action (typed intent)
    CF->>DB: insert outbound_action(requested) + outbox row (one transaction)
    W->>DB: claim job
    W->>DB: reload lead, consent, state, conversation (fresh)
    W->>P: evaluate(intent, now)
    P->>DB: write policy_decision
    alt denied
        P-->>W: Denied(reason)
        W->>DB: action = policy_denied, create task if needed
    else approved
        P-->>W: ApprovedAction (signed, short-lived, bound to action id)
        W->>D: dispatch(ApprovedAction)
        D->>A: send(idempotency_key)
        A->>X: provider call (timeout, retry, circuit breaker)
        X-->>A: accepted or error
        A-->>D: real result
        D->>DB: action = accepted or failed, audit
    end
    X-->>CF: status webhook later (delivered, read, failed) via ingestion
```

### 5.2 Execution-time checks (always at execution, never at schedule time)

1. Kill switches: global outbound, per channel, per provider (PLT-8).
2. Lead and conversation state: stage, ownership (a human has taken over?), pending handover, stop conditions.
3. Suppression and consent for this channel and purpose (CMP-1).
4. Market and channel rules: hours in the contact's time zone, frequency caps, AI disclosure, template and session-window rules (CMP-2). A missing or unapproved rule means **deny**.
5. Expiry: the action's `not_before` and `expires_at`.
6. Budget limits: token, minute and cost caps (NFR-12).

### 5.3 Making "no outbound without policy" structural

```python
# contact_policy/api.py
@dataclass(frozen=True)
class ApprovedAction:
    action_id: UUID
    decision_id: UUID
    expires_at: datetime
    # constructor is module-private; created only by PolicyEngine.evaluate()

class PolicyEngine(Protocol):
    def evaluate(self, intent: OutboundIntent, now: datetime) -> Approved | Denied: ...

# dispatcher/api.py
class Dispatcher:
    def dispatch(self, approved: ApprovedAction) -> DispatchResult: ...

# adapters/base.py
class ChannelAdapter(Protocol):
    channel: Channel
    def send(self, action: ApprovedAction, payload: ChannelPayload) -> ProviderResult: ...
```

Adapters import `ApprovedAction` as a type only. The dispatcher verifies that the token is unexpired and matches the stored action. ARC-1 then checks two things: only `dispatcher` imports `adapters`, and only `contact_policy` constructs `ApprovedAction`.

### 5.4 Idempotency keys

| Action | Key |
|---|---|
| Send message | `msg:{conversation_id}:{agent_run_id}:{step}` or `msg:{scheduled_entry_id}` |
| Place call | `call:{lead_id}:{attempt_reason}:{attempt_no}` |
| Transfer call | `xfer:{call_id}:{target}` |
| Booking | `book:{lead_id}:{slot}` |

The key is sent to the provider where supported and always enforced by a unique constraint locally. A retried job therefore yields one provider action.

### 5.5 Failure handling

| Failure | Behaviour |
|---|---|
| Provider timeout or 5xx | Retry with back-off, bounded. The action stays `dispatching` until the status is known. Check for the provider reference before retrying a send, to avoid duplicates. |
| Provider hard rejection | `failed` (terminal) with reason. Create a task if a human decision is needed. |
| Circuit open or kill switch on | Action stays `requested`, retried later. Nothing is lost, nothing is sent. |
| Retries exhausted | Dead-letter. Visible and replayable (OPS-3). Replay re-runs the policy check. |
| Late status callback | Handled by the state machine. It cannot move a terminal state backward. |

---

## 6. Inbound architecture

### 6.1 Messaging (WhatsApp, Meta lead ads, Instagram, forms)

```mermaid
sequenceDiagram
    participant S as Source (WhatsApp simulator or live)
    participant I as ingestion (API)
    participant DB as PostgreSQL
    participant W as Worker
    participant CF as conversation_flow
    participant AG as agent_runtime

    S->>I: signed webhook
    I->>I: verify signature, size, schema, replay window
    alt invalid
        I->>DB: quarantine (reason), 4xx/2xx per provider rule
    else valid
        I->>DB: insert raw_event (unique key) + outbox row (one transaction)
        I-->>S: 200 quickly (target under 2 s)
    end
    W->>DB: claim job
    W->>CF: normalise to InboundEvent (message, status, lead form, referral)
    CF->>CF: identity match (phone, email, handle); ambiguous goes to review queue
    CF->>DB: upsert contact, lead (source and campaign kept separate), conversation, message
    CF->>CF: state machine transition (reject stale or out-of-order)
    alt event is a status update
        CF->>DB: update outbound_action and message status
    else event is a prospect message
        CF->>AG: run agent with fresh context
        AG-->>CF: reply intent or tool request or handover
        CF->>CF: create outbound_action (flow 5.1)
    end
```

Rules:

- Duplicate delivery hits the unique key, returns success and does nothing else.
- An inbound message opens only the channel's reply window and does not become blanket permission (FR-CON-4).
- A STOP or opt-out message writes to the suppression list immediately, before the agent runs, and cancels pending outbound actions for that contact.
- The normaliser produces one `InboundEvent` type per channel family, so the rest of the engine is channel-agnostic.

### 6.2 Normalised event types

| Type | Examples |
|---|---|
| `message.received` | WhatsApp text or media reference, email, DM |
| `delivery.status` | sent, delivered, read, failed (messages) |
| `lead.captured` | Meta or Google lead form, website form, click-to-WhatsApp referral |
| `call.inbound` | Incoming call (voice) |
| `call.status` | ringing, answered, no_answer, busy, voicemail, transfer_started, transfer_failed, ended |
| `call.artifact` | Transcript, recording, summary ready |
| `call.tool_request` | In-call tool invocation (synchronous, section 6.3) |
| `opt_out.received` | STOP keyword, "do not call" in call, or portal action |

### 6.3 The synchronous fast path (voice only)

Voice platforms sometimes need an answer while the caller waits: routing an inbound call, and executing a tool during a call. These are the only places where the "persist, then process" flow is replaced by "persist, answer, then process". Rules:

1. Same verification as any webhook (signature, replay window, size).
2. **Persist the raw event first** (one fast write).
3. The handler may do **local reads** (contact lookup, knowledge retrieval, availability read from a local cache) and **one idempotent local write**.
4. It **must not call another external provider**. If a tool needs a provider (for example booking), it returns "I'll confirm that shortly" and enqueues an `outbound_action`. It never claims success.
5. A fixed latency budget applies (proposal: 800 ms p95, hard timeout 2 s). On timeout the handler returns a safe default that the voice script handles ("let me get a colleague").
6. Responses are idempotent by `(call_id, tool_call_id)`.

---

## 7. Voice call architecture (P1/P2: designed for, not built in P0)

### 7.1 Responsibility split

| Concern | Owner |
|---|---|
| Telephony, numbers, SIP, media, speech-to-text, text-to-speech, turn-taking, barge-in | Voice platform (Retell, Vapi or equivalent, chosen after the spike) |
| Call script, knowledge, qualification logic, policy, state, audit, tasks, cost limits | Our core engine |
| Conversation "brain" during the call | Either (a) voice platform runs the LLM with our tools exposed as callbacks, or (b) custom-LLM mode where the platform calls our `agent_runtime` per turn. **Default: (a) with our tool server**, because it avoids owning the latency-critical loop. Decision belongs to the voice spike. |

Our system is the **system of record and policy authority**. The voice platform is an execution adapter with no authority over lead state.

### 7.2 Voice adapter contract (extends PLT-7)

```python
class VoiceAdapter(Protocol):
    def place_call(self, action: ApprovedAction, req: PlaceCallRequest) -> ProviderResult: ...   # outbound
    def transfer_call(self, action: ApprovedAction, req: TransferRequest) -> ProviderResult: ...
    def hangup(self, action: ApprovedAction, call_ref: str) -> ProviderResult: ...
    def verify_webhook(self, headers, body) -> VerifiedEvent: ...                               # inbound
    def parse_event(self, verified: VerifiedEvent) -> InboundEvent: ...
```

Call placement and transfer are outbound actions, so they go through the policy engine. Inbound events go through ingestion.

### 7.3 Outbound call

```mermaid
sequenceDiagram
    participant TR as Trigger (new lead / scheduler / callback task)
    participant CF as conversation_flow
    participant P as contact_policy
    participant V as Voice adapter
    participant VP as Voice platform and telephony
    participant I as ingestion
    participant TS as Tool server (fast path)
    participant H as handover_tasks

    TR->>CF: intent place_call(lead, reason, not_before)
    CF->>CF: outbound_action(requested) + outbox
    Note over CF,P: Worker, at execution time
    CF->>P: evaluate (kill switch, DNC and opt-out, call consent, hours in contact time zone, attempt caps, AI disclosure and recording rules)
    P-->>CF: ApprovedAction or Denied
    CF->>V: place_call (idempotency key, script id, max duration, disclosure)
    V->>VP: create call
    VP-->>I: call.status events (ringing, answered, no_answer, busy, voicemail)
    VP->>TS: tool requests during the call (qualify, lookup, book, transfer, end, opt_out)
    TS-->>VP: real results within budget
    VP-->>I: call.status ended, then call.artifact (transcript, recording where permitted, summary)
    I->>CF: async processing
    CF->>CF: update call, state machine, lead summary, next action
    CF->>H: no answer or voicemail leads to retry task within caps; request for human leads to callback or transfer
```

Rules specific to outbound calls:

- **The recheck happens immediately before dialling.** A scheduled call is re-evaluated at the moment it would be placed. If the contact has since replied on WhatsApp asking for no calls, or a human took over, the call is cancelled.
- The first thing said in the call is the **AI identification and call purpose**, supplied by policy configuration. The script cannot omit it.
- **Recording and transcription** are enabled only when the market rule permits it. The flag is part of the approved action, not set by the script.
- **Mid-call opt-out** ("don't call me again") calls the `opt_out` tool, which writes suppression synchronously and ends the call politely.
- No-answer, busy and voicemail are separate outcomes. Retries are bounded by frequency caps. A voicemail message is left only if policy allows it.
- Maximum call duration and cost are set per call (NFR-12).

### 7.4 Inbound call

```mermaid
sequenceDiagram
    participant C as Caller
    participant VP as Voice platform and telephony
    participant TS as Fast path (call.inbound)
    participant I as ingestion
    participant CF as conversation_flow
    participant H as handover_tasks

    C->>VP: dials business number
    VP->>TS: call.inbound (caller id, called number, provider_call_id)
    TS->>TS: verify, persist raw_event, local contact lookup
    TS-->>VP: routing answer (known or unknown caller, language hint, script id) within budget
    VP->>C: AI answers with identification
    VP-->>I: call.status and tool requests as in 7.3
    alt caller asks for a person
        VP->>TS: tool transfer(request)
        TS->>H: check human availability
        alt someone is available
            TS-->>VP: transfer target
        else nobody is available
            TS-->>VP: callback_offered
            H->>H: assigned callback task with due time (FR-HAND-3)
        end
    end
    VP-->>I: call.status ended and call.artifact
    I->>CF: lead upserted, call summary written, next action
```

Rules specific to inbound calls:

- **Missed or abandoned call** (no answer, hang-up before conversation, outside hours): creates a **callback lead and callback task**, not a completed conversation (FR-CAP-6).
- **Withheld or unknown caller ID**: creates an anonymous lead and does not merge by guesswork (FR-ID-2). The agent asks for a callback number.
- **Identity match** uses the normalised caller number. A match is a hint, and ambiguous matches go to review.
- **Calling us back is not blanket permission.** An inbound call opens an interaction for that call only; follow-up outbound still goes through the policy engine.
- Inbound capture can be enabled independently of outbound calling (FR-CH-7).

### 7.5 Call lifecycle and state

```
inbound:   ringing ─► answered ─► (transferred | ended)
                  └─► missed (no answer / abandoned) ─► callback_task
outbound:  requested ─► dialling ─► (answered ─► ended | no_answer | busy | voicemail | failed)
```

Out-of-order provider events are resolved by `provider_seq` and `occurred_at`. A late `ringing` cannot reopen an ended call. Calls are linked to `conversation`, so one lead sees WhatsApp messages and calls in a single timeline, while channel-specific state (message windows, call attempts) stays separate.

### 7.6 Voice data handling

| Item | Rule |
|---|---|
| Recordings | Object storage, only where market rules permit; retention per the data matrix (GOV-4); access audited. |
| Transcripts | Treated as personal data. Redacted before use in logs, evaluations and third-party tooling (SEC-8). |
| Summary | Written to the lead timeline and marked AI-generated. |
| Local development | Synthetic or recorded-test audio only. No real calls until OQ-B01 and the voice spike are done. |

### 7.7 Voice tech stack options

These are **candidates for the voice spike**, not a final choice. Capabilities, pricing, Hindi quality and data terms change and must be confirmed with each vendor. Each option sits behind the `VoiceAdapter` contract (7.2), so the choice does not change the core engine.

| Option | Role | Integration shape with our engine | To verify in the spike |
|---|---|---|---|
| **Vapi** | Voice-agent orchestration platform. Typically you choose the speech-to-text, LLM and text-to-speech providers and the telephony provider. | Server webhooks for call events, assistant and tool requests answered by our fast path (6.3), outbound call API, transfer support, optional custom-LLM endpoint. | Hindi and English quality, latency, inbound routing hook, SIP and number options in the target market, recording and data-retention controls, cost per minute. |
| **Retell AI** | Voice-agent platform with its own agent and conversation-flow tooling. | Webhooks for call lifecycle, function calls to our tool server, outbound call API, optional custom-LLM over a socket, transfer support. | Same checklist as Vapi, plus inbound-call dynamic configuration and Hindi voices. |
| **Telephony / SIP provider** (candidates: Twilio, Telnyx, Plivo, or a local provider such as Exotel, depending on the launch market) | Numbers, PSTN connectivity, caller ID, SIP trunk into the voice platform. | Not called by our code directly when the voice platform owns the call. It is chosen for number availability and compliance in the market. | Number availability and caller-ID rules, DND-registry and regulatory requirements, call quality, cost. |

Notes:

- **"Recall"** was taken to mean **Retell AI**. If you meant Recall.ai, note that it is a meeting-bot service (bots that join video meetings and capture audio and transcripts), not a phone-calling platform. It could suit meeting recording later, but it does not replace the options above. Tell me if you want it listed.
- **Decision rule:** shortlist two platforms, run the same scripted scenarios on both (inbound, outbound, no-answer, transfer, mid-call opt-out, tool call under latency) in Hindi and English, then compare quality, latency, controls and cost.
- **No lock-in:** a platform-specific part is limited to `adapters/voice/<vendor>/` (webhook parsing, signature check, API calls). Scripts, policy, tools and state stay in the core engine.
- **Locally:** the call simulator (FND-PLT-11, proposed) stands in for the platform. No vendor account is needed until the spike.

---

## 8. Build order for the core engine (vertical slices)

Each slice is demonstrable and keeps the system deployable. Story IDs refer to [Foundation Stories](./Foundation_Stories.md).

| Slice | Deliverable | Stories | Demo |
|---|---|---|---|
| **0** | Repo skeleton, typed config, one-command local stack, import-boundary checks | ENG-1, ENG-6, ENG-7, ENG-2 (local), ARC-1 (import rules only) | `make up` starts DB and API; boundary violation fails locally. |
| **1** | Schema, API baseline, audit, redacting logger, correlation IDs | PLT-1, PLT-2, SEC-7, SEC-8 (redaction), OPS-1 (basic) | Migrations apply; request has a correlation ID; audit row is append-only. |
| **2** | Ingestion, outbox, workers, DLQ and replay, **policy port with default-deny** | PLT-3, SEC-5, PLT-4, CMP-1 (suppression minimum), CMP-2 (port + deny-all) | Duplicate webhook yields one stored event; killed worker resumes; outbound denied by default. |
| **3** | State machine, identity match, kill switches | PLT-6, PLT-8, FR-ID-1/2 | Out-of-order events cannot reopen an opted-out lead. |
| **4** | Adapter framework, dispatcher with `ApprovedAction`, WhatsApp simulator, contract tests | PLT-7, PLT-10 | Fake and simulator pass the same contract suite; adapter unreachable without approval. |
| **5** | Scheduler, real policy rules (hours, caps, windows) with configuration | PLT-5, CMP-2 (rules) | Follow-up re-evaluated at execution; restart does not cause a burst. |
| **6** | **Walking skeleton**: simulator webhook to stored, queued, policy checked, fake or Foundry reply, status callbacks, portal view | PLT-9, AI-1, AI-5 (minimal) | PLT-9 acceptance criteria shown live. |
| **7** (P1) | Voice contract, call simulator, call tables, fast path, voice adapter on fakes | PLT-11 (proposed), PLT-7 voice | Simulated inbound, outbound, missed and transferred calls pass the same engine rules. |

The agent, knowledge and evaluation stories (AI-2 to AI-4, SEC-11, AI-3) plug into slice 6 and continue in parallel.

---

## 9. Proposed new or adjusted stories (for the requirements-steward to record)

| ID | Proposal | Reason |
|---|---|---|
| **FND-PLT-11** (new, M, P1) | **Voice provider contract and call simulator.** Simulates inbound call, outbound call, answered, no-answer, busy, voicemail, transfer success and failure, tool requests with latency and timeout injection, duplicate and out-of-order call events, and artifact delivery. Shares a contract-test suite with the live voice adapter. Cannot run in production. | Finding F4. |
| **FND-PLT-12** (new, S) | **Outbound action ledger and `ApprovedAction` token.** `outbound_action` table, lifecycle, idempotency, token minting and verification. | Findings F2 and F6. Can be folded into PLT-7 if preferred. |
| **FND-PLT-1** (adjust) | Add `call`, `call_event`, `outbound_action`, `policy_decision` to the core table list. | Finding F5. |
| **FND-PLT-3** (adjust) | Add the synchronous fast-path rule for voice (section 6.3). | Finding F3. |
| **FND-ARC-1** (adjust) | Add fitness checks: only `dispatcher` imports `adapters`; only `contact_policy` creates `ApprovedAction`; fast-path handlers import no adapter. | Findings F2 and F3. |

## 10. Decisions and questions this design raises

| Item | Why it matters | Provisional default |
|---|---|---|
| Voice platform (Vapi, Retell AI, other) and telephony provider (Twilio, Telnyx, Plivo, local; number availability in market), see 7.7 | Affects the adapter contract, latency budget and tool callback shape | Spike in P1. Keep the contract provider-neutral. |
| Brain placement for voice: platform-run LLM with our tool server (a) or per-turn custom LLM (b) | Latency versus control | (a) |
| Calling rules per market (hours, DND registry, AI disclosure, recording consent) — **OQ-B01** | Voice is disabled until approved | Default-deny |
| Callback commitment time and human coverage — **OQ-B10** | Needed for the "nobody available" transfer path | Callback task with due time |
| Fast-path latency budget (800 ms p95, 2 s hard) | Voice naturalness | Confirm in the voice spike |
| Hindi and English call quality — **OQ-B16** | Voice enablement gate | Evaluate in the spike |

---

## 11. Quality attributes and how they are met

| Attribute | Mechanism |
|---|---|
| No lost leads | Raw event stored before any other action; outbox in the same transaction; DLQ and replay. |
| No duplicates | Unique keys on events, messages, calls and actions; idempotent handlers. |
| No unauthorised contact | `ApprovedAction` token, default-deny policy, kill switches, suppression honoured at execution. |
| Safe under reordering | State machine with transition history and reason codes; call events ordered by sequence. |
| Replaceable vendors | Adapter interface, contract tests, simulators. |
| Diagnosable | Correlation by lead, conversation, call and action IDs through logs and traces. |
| Cost bounded | Per-conversation token limits, per-call duration and cost caps, spend alerts. |
