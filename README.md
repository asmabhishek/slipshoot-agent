# AI Sales Agent

Local-first build of the AI Sales Agent core engine. Requirements and architecture are in [specs/](./specs/):

- [Requirements](./specs/AI_Sales_Agent_Requirements.md), [Foundation stories](./specs/Foundation_Stories.md), [Open questions](./specs/Open_Questions.md)
- [Core engine architecture (inbound and outbound, voice)](./specs/Core_Engine_Architecture.md)

## Layout

| Folder | Purpose |
|---|---|
| `backend/` | Python modular monolith (FastAPI). Modules and their allowed dependencies are defined in `backend/pyproject.toml` (import-linter contracts). |
| [`simulator/`](./simulator/README.md) | Local channel simulators with a browser UI. WhatsApp Cloud API first (FND-PLT-10); other channels plug in as providers. |
| [`portal/`](./portal/README.md) | Next.js portal (local only, no sign-in yet): My Day for the sales team, leads, identity review, and operations and business profile for the admin. |
| `scripts/` | Windows PowerShell helpers. |
| `specs/`, `docs/` | Requirements, stories, architecture. |

## Setup (Windows)

Prerequisites: Python 3.12 or newer, Node.js 24 or newer (for the simulator), Git. The local database is SQLite for the first slices; PostgreSQL is required before the knowledge store (see architecture doc).

```powershell
scripts\setup.ps1      # creates backend\.venv, installs dependencies, creates/updates backend\.env with random local secrets
scripts\check.ps1      # format, lint, types, import boundaries, tests
scripts\run.ps1        # starts the API on http://127.0.0.1:8000 (GET /health)
scripts\simulator.ps1  # starts the WhatsApp simulator on http://127.0.0.1:4174, wired to the API
scripts\portal.ps1     # starts the portal on http://127.0.0.1:3000 (start the API first; add -Port 3100 if 3000 is taken)
scripts\migrate.ps1    # shows which database changes are applied (add "migrate" to apply pending ones)
scripts\azure-status.ps1  # checks az and azd are installed and signed in, and shows the active subscription
```

## Try the sales agent locally

1. Run `scripts\setup.ps1`, then start `scripts\run.ps1`, `scripts\simulator.ps1` and `scripts\portal.ps1` in three terminals.
2. Open <http://127.0.0.1:4174>, choose **WhatsApp Business**, and click **Verify saved callback**. The webhook URL and test secrets are already filled in from `backend\.env`.
3. Start with `Hi` or ask for the `catalogue` to see a numbered product list. Reply `3` for details about the third item, or `I want 3 and 4` to add both products. You can also ask for a product by name, for example `I want a vase`. The agent asks for any needed sizes, your name and delivery address. After the summary, reply `yes` to confirm the order (pay on delivery). The agent supports English, Hindi (Devanagari) and Hinglish.
4. Open the portal at <http://127.0.0.1:3000> and pick a person under **Viewing as**. As a salesperson (Riya or Karan), **My Day** shows who needs you, which customers are approaching, and what the agent did while you were away. As the admin (Abhishek), **Operations** shows conversations, confirmed orders, queue health, kill switches and the audit trail. The same data is available as JSON under `http://127.0.0.1:8000/local/` (local environment only; see [portal/README.md](./portal/README.md)).

How a message flows: simulator → signed webhook → `ingestion` (verify, store, enqueue) → `worker` → `conversation_flow` → `agent_runtime` (state machine and tools over the `knowledge` catalogue and `orders`) → `contact_policy` (24-hour window, kill switch) → `dispatcher` → WhatsApp adapter → simulator send API.

- The sample catalogue is [backend/catalogue/decor_catalogue.json](./backend/catalogue/decor_catalogue.json): synthetic home-decor products, prices, variants, stock and delivery fees. Replace it with the approved catalogue (OQ-B09) using the same structure.
- The **business profile** is [backend/catalogue/business_profile.json](./backend/catalogue/business_profile.json), edited on the portal's [Business profile page](http://127.0.0.1:3000/profile). It is one profile for every channel (WhatsApp, incoming calls and future providers): identity (name, assistant name, what it sells, examples, about), voice and tone, enabled and default languages, greeting, opening hours, hand over to a person (contact details, an order total above which a person takes over), delivery/returns/payment policy text and per-channel overrides. "Same for all channels" toggles control whether the greeting and tone differ per channel. Saving validates every field and lists all problems, refuses a save based on an older version, keeps earlier versions in `catalogue/profile_history/` (restorable from the page), records an audit entry and takes effect from the next message without a restart. Prices, stock, the YES order confirmation, the AI disclosure (a custom greeting must say "AI") and privacy rules are fixed in code and cannot be changed by the profile.
- **Voice agent.** When `SALESAGENT_FOUNDRY_PROJECT_ENDPOINT` is set, every save also publishes a new version of a Microsoft Foundry voice agent (`SALESAGENT_VOICE_AGENT_NAME`, default `griha-sajja-voice`, model `gpt-realtime-2.1`) built from the profile and catalogue, with the fixed rules first. The page shows "Warming up the voice agent…" until Foundry reports the version active, then "ready" with its version, or the error with a retry button; calls keep using the previous version meanwhile. The app only updates an agent it created itself (metadata `managed_by: salesagent`). It signs in with `SALESAGENT_VOICE_AGENT_AUTH` (`entra`, or `azure_cli` locally) and needs the Azure AI User role on the project.
- **My Day and roles.** Four stand-in users are fixed in [local_users.py](./backend/src/salesagent/api/local_users.py): an admin, a manager and two salespeople. The backend applies the role on every `/local` call (header `X-Local-User`), and actions are recorded under that user. A salesperson sees their own leads and open leads nobody has yet; only a manager or admin assigns leads (FR-LEAD-8), and they see everything. This is impersonation for local use, not security: anyone can switch user, and a call without the header has admin rights.
- **Leads.** The portal's [Leads page](http://127.0.0.1:3000/leads) lists every lead with a status: New, Contacted, Interested, Waiting for customer, Confirmed (order placed), Rejected / lost, Not reachable or Opted out. The agent moves a lead forward as the chat goes: a reply makes it Contacted, a product question or cart makes it Interested, a sent reminder makes it Waiting, a placed order makes it Confirmed and STOP makes it Opted out. Staff can change any status with a note and assign a salesperson. Each change is kept in the lead's history and the audit trail. A customer can have multiple leads; repeat messages on the same channel continue its active conversation, while a message after a closed lead creates a new lead under that customer. Exact identity matches between distinct records appear in [identity review](http://127.0.0.1:3000/leads/review); they do not merge or share cross-channel context until staff confirms. Merges are auditable and reversible. Setting "Opted out" by hand does not record consent; only the customer's STOP does. Leads created before this change start as New.
- The agent uses a rule-based stand-in for the model by default (`SALESAGENT_LLM_PROVIDER=fake`). The model only classifies messages; the agent runtime decides every action and writes replies from catalogue facts. See below to switch to Azure OpenAI.
- The agent only replies to customer messages. It never contacts anyone first, takes payment, or confirms an order before the customer has seen the summary and said yes.

## Use Azure OpenAI (text and voice)

Settings live in `backend\.env` (created by `scripts\setup.ps1`; the key is left blank for you):

| Setting | Purpose |
|---|---|
| `SALESAGENT_LLM_PROVIDER` | `fake` (default, offline) or `azure_foundry`. |
| `SALESAGENT_AZURE_OPENAI_ENDPOINT` | Resource URL, `https://<resource>.openai.azure.com/` (https and Azure hosts only). |
| `SALESAGENT_AZURE_OPENAI_API_KEY` | Only required for `api_key`. Never commit it; `.env` is git-ignored. |
| `SALESAGENT_AZURE_OPENAI_AUTH` | `api_key` (default), `entra` (default Azure credential chain, including managed identity), or `azure_cli` (only the `az login` identity for local development). For keyless access, grant the selected identity **Cognitive Services OpenAI User** on the resource. |
| `SALESAGENT_AZURE_OPENAI_CHAT_DEPLOYMENT` | Chat deployment name, `gpt-6-luna`. This does not change the realtime voice deployment. |
| `SALESAGENT_AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT`, `..._SPEECH_DEPLOYMENT`, `..._SPEECH_VOICE` | Optional, for voice: a speech-to-text deployment, a text-to-speech deployment and its voice. |
| `SALESAGENT_AZURE_OPENAI_REASONING_EFFORT` | Optional tuning for reasoning models; unset by default. |

After configuring authentication, set `SALESAGENT_LLM_PROVIDER=azure_foundry`, run `scripts\check-azure.ps1` to test the connection, then restart `scripts\run.ps1`.

- **Text:** uses the [v1 chat completions API](https://learn.microsoft.com/azure/foundry/openai/api-version-lifecycle) with strict structured output. The model receives the message, recent chat text (which can contain personal details), expected field and language context. It can extract a purchase and a delivery request together. The runtime handles plain yes/no answers and numbered choices locally, calculates shipping and controls confirmation. If Azure is throttled or down, the message stays queued and is retried with backoff.
- **Delivery and checkout:** product estimates are not courier promises. A deadline pauses checkout reminders. YES to a faster-delivery check requests a person; NO resumes standard checkout. Only a separate YES after a valid summary can place the order. Street and PIN checks are structural, not postal verification. See the [WhatsApp walkthrough](./simulator/README.md#delivery-and-handoff-test).
- **Voice:** uses the [audio transcriptions and speech operations](https://learn.microsoft.com/azure/foundry/openai/reference) of the deployments above. `POST /local/voice/turn?phone=<number>` with raw audio (for example `Content-Type: audio/wav`, plus the `X-Local-Admin: 1` header every `/local` POST needs) transcribes it, runs the same agent as chat, rewords the reply for speaking (no product codes, `₹` or list numbers) and returns the transcript, the reply text and the reply as base64 audio. A telephony provider for real calls is a separate, later step.

## Abandoned-cart follow-ups, consent and templates

When a customer leaves an order unfinished, the agent can send reminders. This is proactive contact, so it is **off by default** and every reminder is re-checked at the moment it would be sent.

| Setting (`backend\.env`) | Meaning |
|---|---|
| `SALESAGENT_FOLLOWUP_ENABLED` | Master switch for reminders. |
| `SALESAGENT_CONTACT_RULES_APPROVED_BY` | Name of the person who approved the contact rules. **Reminders stay off while this is blank.** The example file ships with a "local development (self-approved)" value; replace it with your compliance owner's name once they have signed off (OQ-B01). |
| `SALESAGENT_FOLLOWUP_DELAYS_MINUTES` | Minutes after the customer's last message, for example `[120, 2880, 7200, 10080]`: a same-day check, then a few attempts over about a week (OQ-B06). Up to 5. |
| `SALESAGENT_CONTACT_HOURS_START` / `_END` | Reminders only go out in these local hours (default 09:00-21:00, `SALESAGENT_DEFAULT_TIMEZONE`). A reminder due at night waits for the morning. |
| `SALESAGENT_CONTACT_MAX_FOLLOWUPS_PER_DAY` | Daily cap per customer, counted on messages actually sent. |

For a quick local demo use `[1, 3]` with contact hours `0` to `24`.

- **How it works.** After each customer message the agent plans the reminders for that cart. A customer message replaces the plan; a confirmed order, a handover or STOP cancels it. A due reminder is handed to the normal job queue (so retries, dead letters, replay and the portal all apply) and the policy engine decides again: kill switches, approved rules, opt-out, contact hours, the daily cap and the 24-hour window. Work found long after it was due (for example after an outage, `SALESAGENT_FOLLOWUP_MAX_LATE_MINUTES`, default 6 hours) is dropped rather than sent late, and a backlog is released at a limited rate.
- **Outside the 24-hour window** WhatsApp allows only an approved template. Templates are in [backend/catalogue/templates.json](./backend/catalogue/templates.json); only those with `"status": "approved"` and exactly the expected number of values can be used. The policy engine picks free text or the template at send time, and the simulator accepts the same templates (`scripts\simulator.ps1` reads that file). Hinglish customers receive the English template, because there is no Latin-script Hindi language code. Replies to a customer message can never use a template to get around a closed window.
- **Opt-out.** A customer who sends STOP (or "unsubscribe", "mat bhejo", ...) is added to the do-not-contact list and gets a confirmation; START lifts it. Opt-out blocks proactive contact, not replies to a customer who writes again. Phone numbers are stored as plain normalised digits for now; hashing them is a data-protection decision (FND-SEC-4).
- **Consent evidence** (FR-CON-1) is an append-only history per contact, channel and purpose with a timestamp and a pointer to the evidence (a message id, never message text). A customer's message is evidence for answering it (`service`), nothing broader. Whether reminders about the customer's own open order need explicit opt-in is a legal question that depends on the launch market (OQ-B01) and is not decided here.
- **Limits.** Reminders to a customer whose 24-hour window has closed need an approved template, and the list of approved templates is the single place to change that. Messages denied while a kill switch is on are not retried later.

## Database changes (migrations)

The database has a shape: tables and the columns in them. When the code needs a new column, every existing database must be changed to match, safely and exactly once. That is what migrations are: numbered change scripts plus a record, inside the database, of which ones have run.

- Each module owns a frozen *baseline* plus numbered migrations in code (for example `conversation_flow.MIGRATIONS`). Add a new migration to change a table; **never edit a baseline or an applied migration** (that is detected and refused).
- The API applies anything pending when it starts. Each migration runs as one transaction, all or nothing, and a **backup is taken first** in `backend\data\backups\`.
- A database *newer* than the code is refused, so an old build can't damage migrated data.
- `scripts\migrate.ps1` shows what is applied; `scripts\migrate.ps1 migrate` applies pending changes by hand.
- Moving to PostgreSQL later (FND-PLT-1) is expected to adopt Alembic; the migrations are plain SQL, so that is a translation rather than a rewrite.

## Conventions

- Configuration is typed and validated at startup (`salesagent.config`); the app refuses to start on invalid settings. Secrets live in `backend/.env` (git-ignored), never in the repo.
- Modules expose a public interface and keep internals private. `scripts\check.ps1` fails if a boundary is crossed, for example if anything other than the dispatcher imports `adapters`, or if `ingestion` imports a provider, the agent or the LLM gateway.
- Local data must be synthetic or redacted.
