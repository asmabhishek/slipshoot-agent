# AGENTS.md — AI Sales Agent (`slipshoot-agent`)

Read this file first before scanning the repository. It maps every feature to its exact source and test files so coding agents do not need to rescan the codebase.

---

## 1. Repository Layout

| Path | Role |
|---|---|
| `backend/` | Python 3.14 FastAPI backend, SQLite persistence, background worker, LLM gateway, deterministic agent runtime. |
| `simulator/` | Node.js / TypeScript loopback WhatsApp Business two-pane simulator (port `4174`). |
| `portal/` | Next.js local sales & operations portal (port `3000`). |
| `specs/` | Authoritative requirements (`AI_Sales_Agent_Requirements.md`), `Foundation_Stories.md`, `Open_Questions.md`, `Core_Engine_Architecture.md`, `Requirement_Intake_Harness.md` (planned harness tooling: intake skill, Requirement Flow Canvas, steward cascade, change impact analysis with latest-only requirements and per-requirement history). |
| `docs/` | **Read-only** original brief/proposal reference documents. Never edit `docs/`. |
| `scripts/` | Windows PowerShell scripts (`setup.ps1`, `run.ps1`, `simulator.ps1`, `portal.ps1`, `check-azure.ps1`, `setup-staff-login-dev.ps1`). |
| `.github/agents/` | Custom GitHub Copilot agents (`sales-agent-engineer.agent.md`, `requirements-steward.agent.md`). |

---

## 2. Feature-to-File Index

Use this table to jump directly to the owning files without broad searches.

| Feature | Owning Source Files | Tests |
|---|---|---|
| **App composition & DI** | `backend/src/salesagent/main.py`, `backend/src/salesagent/config.py`, `backend/src/salesagent/container.py` | `backend/tests/conftest.py` |
| **LLM contract & Azure (`gpt-6-luna`)** | `backend/src/salesagent/llm_gateway/contract.py`, `azure.py`, `fake.py`, `factory.py`, `check.py` | `backend/tests/test_azure_openai.py` |
| **Agent state machine & tools** | `backend/src/salesagent/agent_runtime/runtime.py`, `state.py`, `tools.py`, `replies.py` | `backend/tests/test_agent.py` |
| **Address, PIN & abuse validation** | `backend/src/salesagent/lead_core/validation.py`, `leads.py`, `backend/src/salesagent/lead_core/__init__.py` | `backend/tests/test_agent.py` |
| **Automatic handover routing (`Salesperson -> Manager -> Agent`)** | `backend/src/salesagent/conversation_flow/ownership.py`, `flow.py` | `backend/tests/test_handover.py` |
| **Staff presence, hours & handover tasks** | `backend/src/salesagent/handover_tasks/presence.py`, `tasks.py` | `backend/tests/test_handover.py`, `backend/tests/test_workday.py` |
| **Draft carts, deals & confirmed orders** | `backend/src/salesagent/orders/orders.py`, `backend/src/salesagent/orders/__init__.py` | `backend/tests/test_agent.py`, `backend/tests/test_handover.py` |
| **WhatsApp webhook, queue & worker** | `backend/src/salesagent/api/webhooks.py`, `ingestion/`, `outbox_queue/`, `worker/` | `backend/tests/test_whatsapp_flow.py` |
| **Trusted channel: owned-number allowlist (FR-CAP-9) & webhook mTLS (FR-CAP-10)** | `backend/src/salesagent/ingestion/capture.py` (`OwnedChannels`), `ingestion/client_cert.py`, `api/webhooks.py`, `config.py` (`whatsapp_owned_*`, `webhook_mtls*`) | `backend/tests/test_whatsapp_flow.py`, `backend/tests/test_replay.py`, `backend/tests/test_webhook_mtls.py` |
| **Contact policy, 24h window & follow-ups** | `backend/src/salesagent/contact_policy/`, `conversation_flow/followups.py`, `scheduler/` | `backend/tests/test_dispatch_policy.py`, `backend/tests/test_followups.py` |
| **Staff API: session-cookie sign-in, `/api/auth/*`, account admin & profiles; `/local` harness; internal agent API (Entra)** | `backend/src/salesagent/api/staff_auth.py`, `auth.py`, `local.py`, `local_users.py`, `internal_agent.py` | `backend/tests/test_workday.py`, `backend/tests/test_handover.py`, `backend/tests/test_auth.py`, `backend/tests/test_internal_agent.py` |
| **Portal sign-in, forced password change, My profile & Users admin** (local bootstrap admin `localadmin` from `scripts/setup.ps1`) | `portal/lib/api.ts` (`sealed`, `signIn`), `portal/lib/user.tsx`, `portal/lib/auth-forms.tsx`, `portal/app/shell.tsx`, `portal/app/account/page.tsx`, `portal/app/users/page.tsx`, `portal/app/working-hours.tsx`, `portal/app/api/backend/[...path]/route.ts` | `npm run typecheck`, `npm run build` (in `portal/`) |
| **Built-in staff accounts (PROD-07): scrypt passwords, sessions, encrypted login envelope, profiles, DB roster** | `backend/src/salesagent/staff_accounts/` (`accounts.py`, `passwords.py`, `sessions.py`, `challenge.py`, `schema.py`), roster use in `conversation_flow/ownership.py` | `backend/tests/test_staff_accounts.py` |
| **Dual-backend persistence (SQLite & PostgreSQL)** | `backend/src/salesagent/persistence/database.py`, `migrations.py`, `dialect.py` | `backend/tests/test_migrations.py`, `backend/tests/test_persistence_postgres.py` |
| **Azure `dev` infrastructure & containers** | `infra/dev/main.bicep`, `infra/dev/modules/postgres-admin.bicep`, `infra/dev/certs/` (Meta webhook CA), `scripts/setup-staff-login-dev.ps1`, `scripts/setup-whatsapp-dev.ps1`, `backend/Dockerfile`, `portal/Dockerfile` | `az bicep build --file infra/dev/main.bicep` |
| **CI/CD to Azure `dev`** (PR checks; push to `main` builds images with the commit tag, deploys Bicep, smoke-tests) | `.github/workflows/app-cd.yml` (API, portal, infra), `.github/workflows/hosted-agent-cd.yml` (Foundry agent, `sales-agent/**`) | GitHub Actions run on `main` |
| **Azure `dev` staff sign-in (Key Vault login key & bootstrap admin `admin`; no Easy Auth)** | `scripts/setup-staff-login-dev.ps1`, `infra/dev/main.bicep` (`loginPrivateKeySecretName`, `bootstrapAdmin*`, API `secrets`), `portal/app/api/backend/[...path]/route.ts` | Sign in at the portal URL; `/api/auth/login` sets a `Secure` HttpOnly cookie |
| **Catalogue & business profile** | `backend/catalogue/decor_catalogue.json`, `business_profile.json`, `backend/src/salesagent/knowledge/` | `backend/tests/test_agent.py` |
| **WhatsApp two-pane simulator** (sales pane signs in with a staff account; session cookie held by the simulator server, sealed RSA-OAEP credentials) | `simulator/src/providers/whatsapp/provider.ts`, `simulator/public/whatsapp/app.js`, `chat.js`, `chat.css`, `index.html`, `demo.js` | `simulator/test/whatsapp.test.js` |
| **Open Questions Board Copilot canvas** (`specs-open-questions-board`, start-on-first-use) | `.github/extensions/open-questions-board/extension.json`, `extension.mjs`, `markdown.mjs`, `storage.mjs`, `server.mjs`, `ui.mjs` | `node --test .github/extensions/open-questions-board/extension.test.mjs` |
| **Harness Map Copilot canvas** (`slipshoot-harness-map`, start-on-first-use) | `.github/extensions/harness-map/extension.json`, `extension.mjs`, `map.mjs`, `server.mjs`, `ui.mjs` | `node --test .github/extensions/harness-map/extension.test.mjs` |
| **Agent Builder Copilot canvas** (`slipshoot-agent-builder`): drag-and-drop flow board with zoom/pan/fit, auto-layout and minimap; Library palette with New agent/skill and Start/Human gate/Pipeline step chips plus a Workflow steps list (wire agent→subagent / agent→skill as drafts, agent→step hand-offs), collapsible/resizable panels (prefs in `~/.copilot/extension-data/slipshoot-agent-builder/ui-prefs.json`), form editor with field diagnostics (placeholder errors, draft-aware link checks) and Properties/Preview/Checks/Tokens tabs; stale-draft conflict ("keep my draft" = `edit_item rebase`); `/api/health` drives disconnected/reload banners; VS Code GitHub Copilot export (supported keys/tools only, no `agents:` — delegations are Canvas-only metadata in `flow-layout.json` plus a generated body guidance section); SDLC workflow model (start/gate/pipeline steps, link kinds next/parallel/on-pass/on-fail with max loops/feedback, agent→step hand-offs, role contracts with token budgets, `editScope` → `preToolUse` edit-scope hook, MCP tools from `.vscode/mcp.json` with on-demand "Discover MCP tools" (`discover_mcp_tools`: stdio/Streamable HTTP `tools/list`, real `server/tool` names cached per user in `~/.copilot/extension-data/slipshoot-agent-builder/mcp-tools.json`), workflow checks and Trace view); diff review before sync; model, user-invocation, AI SDLC tags, token estimates, generated roster (section 6); coding-agent contract via `manage-harness` skill + CI; `flow-diagram` skill (MIT, upstream copy) renders static diagrams | `.github/extensions/agent-builder/` (`contract.mjs`, `catalog.mjs`, `builder.mjs`, `flow.mjs`, `workflow.mjs`, `mcp.mjs`, `flow-layout.json`, `drafts.mjs`, `server.mjs`, `ui.mjs`, `models.json`, `validate.mjs`), `.github/skills/manage-harness/SKILL.md`, `.github/hooks/edit-scope.mjs`, `.github/skills/flow-diagram/`, `.github/workflows/harness-check.yml` | `node --test .github/extensions/agent-builder/extension.test.mjs`, `node .github/extensions/agent-builder/validate.mjs` |

---

## 3. Architecture Rules & Invariants

1. **No hacky patches — clean, modular code.** Put shared rules in their owning domain module (for example, address/PIN/abuse validation lives in `lead_core/validation.py`, not duplicated across runtime and persistence).
2. **Respect `import-linter` module layers** (defined in `backend/pyproject.toml`):
   - `api | worker` -> `conversation_flow` -> `dispatcher` -> `adapters` -> `agent_runtime | handover_tasks | contact_policy` -> `lead_core | knowledge | llm_gateway | orders` -> `ingestion | scheduler` -> `outbox_queue` -> `audit | observability` -> `persistence` -> `config`.
   - Only `dispatcher` (and `main.py`) may import `adapters`.
   - `ingestion` never calls providers, `dispatcher`, `llm_gateway`, `agent_runtime`, or `conversation_flow`.
3. **LLM is understanding-only (FR-AGT-4).** The model (`gpt-6-luna` via `azure.py`) extracts structured intent/slots only. It never composes customer replies, calculates prices/shipping, or confirms orders. Plain `YES`/`NO`, numbered choices, and order confirmation are deterministic in Python.
4. **Automatic handover routing (FR-AGT-4c).** Never rely on manual in-WhatsApp assignment buttons:
   - Tier 1: Available salesperson (`sales_staff`, keeping existing assignee if available, else least-loaded).
   - Tier 2: Available manager (`managers`) when no salesperson is available (or when an assigned salesperson becomes unavailable).
   - Tier 3: AI agent stays active / covers when neither salesperson nor manager is available.
5. **Authentic WhatsApp simulator UI.** Keep `#salesPhone` faithful to real WhatsApp (no in-chat `Assign`, `Take over`, or `Hand back` banners). Availability controls and handoff traces live in the middle simulator inspector rail.
6. **Abuse & address safety (FR-AGT-4b, FR-AGT-6).** Profane or insulting messages are never saved as names/addresses; they receive a calm boundary reply and escalate automatically. Addresses must pass `lead_core.plausible_address` (postal marker + valid Indian PIN + no profanity/placeholder text + no city/PIN prefix mismatch).
7. **Database migrations.** Never edit a baseline `SCHEMA` after release; add a numbered `Migration` to that module's `MIGRATIONS` tuple.
8. **Keep `AGENTS.md` and `specs/` in sync.** Whenever you add a new module or feature, update the Feature-to-File Index above in the same change. Never modify files under `docs/`.

---

## 4. Verification Commands (Windows PowerShell)

```powershell
# Backend tests, strict typing, lint, and module layering
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe

# Simulator build and tests
Set-Location ..\simulator
npm run build
npm test
```

## 5. Local Services

- Backend (API + built-in worker + follow-ups): `scripts\run.ps1` (`http://127.0.0.1:8000`)
- WhatsApp Simulator: `scripts\simulator.ps1` (`http://127.0.0.1:4174/whatsapp/`)
- Sales Portal (optional): `scripts\portal.ps1` (`http://127.0.0.1:3000`)

---

<!-- harness-roster:start -->
## 6. Agent & Skill Roster (generated)

Generated from `.github/agents` and `.github/skills` by the Agent Builder canvas or `node .github/extensions/agent-builder/validate.mjs --write-roster`. Do not edit this section by hand; edit the agent or skill file instead.

| Agent | Use for | Model | Skills | Calls | AI SDLC | In picker | Subagent |
|---|---|---|---|---|---|---|---|
| `code-review-agent` | Reviewer and security agent that inspects a change for correctness, security, error handling and maintainability and reports evidence wit... | default | `code-review`, `python`, `typescript` | `coding-agent`, `release-readiness` | Test & Evaluate | no | yes |
| `coding-agent` | Implementer that changes code only within the human-approved plan scope and runs the relevant checks. | default | `python`, `typescript` | `code-review-agent`, `verification-agent` | Build | yes | yes |
| `design` | Architect and planner that turns mapped impact into a prioritized implementation plan with risks and a test approach, then stops for huma... | default | - | - | Design | no | yes |
| `observability-feedback` | Reviews permitted post-release metrics, logs and incidents and produces evidence-backed follow-up items. | default | - | `orchestrate` | Monitor & Improve | yes | yes |
| `orchestrate` | Router and intake agent that classifies a request, identifies its SDLC stage and routes it to the right specialist. | default | - | `requirements-analyst` | Plan | yes | yes |
| `release-readiness` | Release readiness agent that summarizes changes, CI and check evidence, release notes and rollback considerations; it never deploys. | default | - | - | Deploy | yes | yes |
| `repo-navigator` | Repo navigator and impact mapper that finds the files, symbols, callers, dependencies and tests a change touches. | default | - | `design` | Plan | no | yes |
| `requirements-analyst` | Requirements analyst that turns a routed request into testable acceptance criteria, assumptions and blocking questions. | default | - | `repo-navigator` | Plan | no | yes |
| `requirements-steward` | Keeps the AI Sales Agent requirements, foundation stories and open questions consistent. | default | - | - | - | yes | yes |
| `sales-agent-engineer` | Implements and refactors features cleanly across the AI Sales Agent backend, WhatsApp simulator and specs while preserving module boundar... | default | - | - | - | yes | yes |
| `verification-agent` | Verification agent that maps acceptance criteria to tests and reports observed results without editing product code. | default | - | `coding-agent`, `release-readiness` | Test & Evaluate | no | yes |

| Skill | Use for | AI SDLC | Slash command | Auto-load |
|---|---|---|---|---|
| `code-review` | Code review checklist for Python and TypeScript changes in this repo: correctness, module layering, tests, typing and lint. | Test & Evaluate | yes | yes |
| `flow-diagram` | Use when the user asks to create, revise, resume, validate or diagnose flowcharts, architecture diagrams, sequence diagrams or animated p... | - | yes | yes |
| `manage-harness` | Create or edit Copilot custom agents and skills in this repo (model, skills, tools, user invocation, AI SDLC tags) and keep the AGENTS.md... | Build, Monitor & Improve | no | yes |
| `python` | Python coding conventions for this repo (FastAPI backend, typing, ruff, mypy, pytest). | Build | yes | yes |
| `resolve-open-questions` | Apply answers to open questions (OQ-A##, OQ-B##) by updating Open_Questions.md, the consolidated requirements document and the foundation... | - | yes | yes |
| `typescript` | TypeScript coding conventions for this repo (simulator, Next.js portal, npm typecheck and tests). | Build | yes | yes |
<!-- harness-roster:end -->
