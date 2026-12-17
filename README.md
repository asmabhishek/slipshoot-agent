# AI Sales Agent

Local-first build of the AI Sales Agent core engine. Requirements and architecture are in [specs/](./specs/):

- [Requirements](./specs/AI_Sales_Agent_Requirements.md), [Foundation stories](./specs/Foundation_Stories.md), [Open questions](./specs/Open_Questions.md)
- [Core engine architecture (inbound and outbound, voice)](./specs/Core_Engine_Architecture.md)

## Layout

| Folder | Purpose |
|---|---|
| `backend/` | Python modular monolith (FastAPI). Modules and their allowed dependencies are defined in `backend/pyproject.toml` (import-linter contracts). |
| `simulator/` | WhatsApp simulator (FND-PLT-10), not built yet. |
| `portal/` | Minimal read-only portal (Next.js), not built yet. |
| `scripts/` | Windows PowerShell helpers. |
| `specs/`, `docs/` | Requirements, stories, architecture. |

## Setup (Windows)

Prerequisites: Python 3.12 or newer, Git. The local database is SQLite for the first slices; PostgreSQL is required before the knowledge store (see architecture doc).

```powershell
scripts\setup.ps1   # creates backend\.venv, installs dependencies, creates backend\.env with a random local secret
scripts\check.ps1   # format, lint, types, import boundaries, tests
scripts\run.ps1     # starts the API on http://127.0.0.1:8000 (GET /health)
```

## Conventions

- Configuration is typed and validated at startup (`salesagent.config`); the app refuses to start on invalid settings. Secrets live in `backend/.env` (git-ignored), never in the repo.
- Modules expose a public interface and keep internals private. `scripts\check.ps1` fails if a boundary is crossed, for example if anything other than the dispatcher imports `adapters`, or if `ingestion` imports a provider, the agent or the LLM gateway.
- Local data must be synthetic or redacted.
