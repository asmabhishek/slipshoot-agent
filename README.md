# AI Sales Agent

Local-first build of the AI Sales Agent core engine. Requirements and architecture are in [specs/](./specs/):

- [Requirements](./specs/AI_Sales_Agent_Requirements.md), [Foundation stories](./specs/Foundation_Stories.md), [Open questions](./specs/Open_Questions.md)
- [Core engine architecture (inbound and outbound, voice)](./specs/Core_Engine_Architecture.md)

## Layout

| Folder | Purpose |
|---|---|
| `backend/` | Python modular monolith (FastAPI). Modules and their allowed dependencies are defined in `backend/pyproject.toml` (import-linter contracts). |
| [`simulator/`](./simulator/README.md) | Local channel simulators with a browser UI. WhatsApp Cloud API first (FND-PLT-10); other channels plug in as providers. |
| `portal/` | Minimal read-only portal (Next.js), not built yet. |
| `scripts/` | Windows PowerShell helpers. |
| `specs/`, `docs/` | Requirements, stories, architecture. |

## Setup (Windows)

Prerequisites: Python 3.12 or newer, Node.js 24 or newer (for the simulator), Git. The local database is SQLite for the first slices; PostgreSQL is required before the knowledge store (see architecture doc).

```powershell
scripts\setup.ps1      # creates backend\.venv, installs dependencies, creates/updates backend\.env with random local secrets
scripts\check.ps1      # format, lint, types, import boundaries, tests
scripts\run.ps1        # starts the API on http://127.0.0.1:8000 (GET /health)
scripts\simulator.ps1  # starts the WhatsApp simulator on http://127.0.0.1:4174, wired to the API
```

## Try the sales agent locally

1. Run `scripts\setup.ps1`, then start `scripts\run.ps1` and `scripts\simulator.ps1` in two terminals.
2. Open <http://127.0.0.1:4174>, choose **WhatsApp Business**, and click **Verify saved callback**. The webhook URL and test secrets are already filled in from `backend\.env`.
3. Send enquiries as a customer, in English, Hindi (Devanagari) or Hinglish, for example `I want a vase`. The agent replies in the chat panel and asks for size, name and delivery address. After the summary, reply `yes` to confirm the order (pay on delivery).
4. Inspect results at <http://127.0.0.1:8000/local/orders>, `/local/conversations/<phone>` and `/local/queue` (local environment only).

How a message flows: simulator → signed webhook → `ingestion` (verify, store, enqueue) → `worker` → `conversation_flow` → `agent_runtime` (state machine and tools over the `knowledge` catalogue and `orders`) → `contact_policy` (24-hour window, kill switch) → `dispatcher` → WhatsApp adapter → simulator send API.

- The sample catalogue is [backend/catalogue/decor_catalogue.json](./backend/catalogue/decor_catalogue.json): synthetic home-decor products, prices, variants, stock and delivery, returns and payment policies. Replace it with the approved catalogue (OQ-B09) using the same structure.
- The agent uses a rule-based stand-in for the model by default (`SALESAGENT_LLM_PROVIDER=fake`). The model only classifies messages; the agent runtime decides every action and writes replies from catalogue facts. See below to switch to Azure OpenAI.
- The agent only replies to customer messages. It never contacts anyone first, takes payment, or confirms an order before the customer has seen the summary and said yes.

## Use Azure OpenAI (text and voice)

Settings live in `backend\.env` (created by `scripts\setup.ps1`; the key is left blank for you):

| Setting | Purpose |
|---|---|
| `SALESAGENT_LLM_PROVIDER` | `fake` (default, offline) or `azure_foundry`. |
| `SALESAGENT_AZURE_OPENAI_ENDPOINT` | Resource URL, `https://<resource>.openai.azure.com/` (https and Azure hosts only). |
| `SALESAGENT_AZURE_OPENAI_API_KEY` | Paste your key here. Never commit it; `.env` is git-ignored. |
| `SALESAGENT_AZURE_OPENAI_CHAT_DEPLOYMENT` | Chat deployment name, `gpt-5.4-mini`. |
| `SALESAGENT_AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT`, `..._SPEECH_DEPLOYMENT`, `..._SPEECH_VOICE` | Optional, for voice: a speech-to-text deployment, a text-to-speech deployment and its voice. |
| `SALESAGENT_AZURE_OPENAI_REASONING_EFFORT` | Optional tuning for reasoning models; unset by default. |

After pasting the key, set `SALESAGENT_LLM_PROVIDER=azure_foundry`, run `scripts\check-azure.ps1` to test the connection, then restart `scripts\run.ps1`.

- **Text:** uses the [v1 chat completions API](https://learn.microsoft.com/azure/foundry/openai/api-version-lifecycle) with strict structured output. Only the customer's message text is sent to the model, never phone numbers, names or order data. Plain yes/no answers and bare numbers are handled by rules without calling the model, and the model can never confirm an order. If Azure is throttled or down, the message stays queued and is retried with backoff.
- **Voice:** uses the [audio transcriptions and speech operations](https://learn.microsoft.com/azure/foundry/openai/reference) of the deployments above. `POST /local/voice/turn?phone=<number>` with raw audio (for example `Content-Type: audio/wav`) transcribes it, runs the same agent as chat, rewords the reply for speaking (no product codes, `₹` or list numbers) and returns the transcript, the reply text and the reply as base64 audio. A telephony provider for real calls is a separate, later step.

## Conventions

- Configuration is typed and validated at startup (`salesagent.config`); the app refuses to start on invalid settings. Secrets live in `backend/.env` (git-ignored), never in the repo.
- Modules expose a public interface and keep internals private. `scripts\check.ps1` fails if a boundary is crossed, for example if anything other than the dispatcher imports `adapters`, or if `ingestion` imports a provider, the agent or the LLM gateway.
- Local data must be synthetic or redacted.
