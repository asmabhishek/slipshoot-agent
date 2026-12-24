# Production-Ready `dev` Rollout — Story Stepper (`PROD-01` to `PROD-06`)

> **Purpose:** Single authoritative stepper to take the AI Sales Agent (`slipshoot-agent`) from a Hello-World Foundry template + local-only SQLite/impersonation setup to a production-ready `dev` environment in Azure (`rg-salesagent-dev`, `southindia`) running **all three components together** with zero split-brain:
> 1. **Microsoft Foundry Hosted Agent** (`sales-agent`, `POST /invocations`)
> 2. **Backend API + Background Worker** (`ca-salesagent-api` on Azure Container Apps)
> 3. **Sales UI / Portal** (`ca-salesagent-portal` on Azure Container Apps)

---

## How to Use This Stepper

1. Execute **one story at a time** in dependency order (for example: *"Execute PROD-01 from `specs/Dev_Production_Rollout_Stories.md`"*).
2. Before marking a story complete, **every command in its Verification Gate must pass** with exit code `0`.
3. After verification passes, update the **Progress Tracker** below (`[x]` + commit SHA) and commit the story cleanly before starting the next one.
4. Pause at **Azure / Entra Checkpoints** noted in `PROD-03`, `PROD-05`, and `PROD-06` when tenant-level or live-cloud approval is needed.

---

## Progress Tracker

| Status | Story ID | Title | Depends On | Commit SHA |
|---|---|---|---|---|
| `[x]` | **PROD-01** | PostgreSQL Persistence Adapter & Dual-Backend Migrations | — | `5ee16df` |
| `[x]` | **PROD-02** | DB-Backed Business Profile & Version History Store | `PROD-01` | `60412ba` |
| `[x]` | **PROD-03** | Entra ID Auth, `/api/staff/*` Router & Portal Auth Wiring | `PROD-02` | `323251f` |
| `[x]` | **PROD-04** | Internal Agent Turn API & Foundry Invocations Bridge | `PROD-03` | `c6f8420` |
| `[x]` | **PROD-05** | Production Dockerfiles & Bicep Infrastructure (`rg-salesagent-dev`) | `PROD-04` | committed |
| `[ ]` | **PROD-06** | Unified CI/CD Pipelines & Live End-to-End Verification | `PROD-05` | — |

---

## Non-Negotiable Invariants

- **Module layering (`import-linter`):** Preserve all 3 contracts in [backend/pyproject.toml](../backend/pyproject.toml). Never let `ingestion` call `dispatcher`/`agent_runtime`/`conversation_flow`, and only `dispatcher` (plus `main.py`) may import `adapters`.
- **LLM is understanding-only (FR-AGT-4):** `gpt-5.4-mini` extracts structured intent/slots only via `AzureFoundryGateway` (`SALESAGENT_AZURE_OPENAI_AUTH=entra`). Replies, pricing, shipping, and `YES` order confirmation remain deterministic in Python.
- **Database migrations:** Never edit an existing baseline `SCHEMA` or released `Migration`; always append numbered `Migration` entries to the owning module's `MIGRATIONS` tuple.
- **Zero split-brain:** `ca-salesagent-api` is the single owner of PostgreSQL state and `business_profile`. The Foundry Hosted Agent (`sales-agent`) delegates turns to `ca-salesagent-api` over Managed Identity auth so Sales UI edits take effect immediately on the next Foundry turn.
- **No static secrets in Git:** Use Managed Identity / GitHub OIDC everywhere; store external WhatsApp secrets in Azure Key Vault only.
- **Local developer workflow preserved:** `scripts/run.ps1`, `scripts/simulator.ps1`, `scripts/portal.ps1`, and local SQLite `pytest` must continue working unchanged when `SALESAGENT_ENV=local`.

---

## Existing Cloud Resources (`rg-salesagent-dev`, `southindia`)

| Resource | Name / Identifier |
|---|---|
| Subscription | `d2f70c63-ca3d-42f5-8ef0-1db50314bf94` |
| Tenant | `ff93c4a0-f87d-46ad-b4be-3ee05cefec6b` |
| Resource Group | `rg-salesagent-dev` (`southindia`) |
| Foundry Account / Project | `cog-tmvuy4ectwaqu` / `salesagent-dev` |
| Foundry Project Endpoint | `https://cog-tmvuy4ectwaqu.services.ai.azure.com/api/projects/salesagent-dev` |
| Model Deployment | `gpt-5.4-mini` (`GlobalStandard`) |
| Hosted Agent | `sales-agent` (`protocols: invocations v2.0.0`, code deploy) |
| App Insights / Log Analytics | `appi-vgr5i2fsqn5i2` / `log-vgr5i2fsqn5i2` |
| GitHub Actions OIDC Identity | `id-github-oidc-sales-agent` (`clientId`: `97f5865f-02fc-4349-b23f-eb9c8af19edb`) |

---

## PROD-01 — PostgreSQL Persistence Adapter & Dual-Backend Migrations

**Goal:** Enable `SALESAGENT_DATABASE_URL=postgresql://...` (with Managed Identity / Entra token auth or connection string) across all backend modules while keeping SQLite (`sqlite:///...`) as the fast default for `ENV=local` and unit tests.

**Dependencies:** None.

**Target Files:**
- `backend/pyproject.toml` (add `psycopg[binary]` + `psycopg_pool` dependencies)
- `backend/src/salesagent/persistence/database.py`
- `backend/src/salesagent/persistence/migrations.py`
- `backend/src/salesagent/persistence/__init__.py`
- Domain SQL call sites & schemas across `audit`, `outbox_queue`, `ingestion`, `scheduler`, `lead_core`, `orders`, `contact_policy`, `handover_tasks`, `agent_runtime`, `conversation_flow` (only where SQLite-only syntax such as `AUTOINCREMENT` or `INSERT OR IGNORE` needs dialect-safe handling)
- `backend/tests/test_persistence_postgres.py` (adapter unit tests + dialect translation tests; optional live PG integration test skipped unless `SALESAGENT_TEST_POSTGRES_URL` is set)

**Implementation Notes:**
- Introduce a lightweight `DbConnection` protocol / wrapper in `persistence/database.py` that exposes `execute(sql, params)`, `executescript(sql)`, `fetchone()`, `fetchall()`, and dict-like row access on both `sqlite3` and `psycopg`.
- Normalize `?` placeholders → `%s` and handle `INSERT OR IGNORE` / `INTEGER PRIMARY KEY AUTOINCREMENT` → `GENERATED BY DEFAULT AS IDENTITY` cleanly inside the PostgreSQL adapter or via explicit dialect-neutral SQL + migration helpers so domain modules stay concise and readable.
- Support Entra ID passwordless auth for Azure Database for PostgreSQL Flexible Server (`DefaultAzureCredential().get_token("https://ossrdbms-aad.database.windows.net/.default")`) when `SALESAGENT_DATABASE_AUTH=entra`.

**Acceptance Criteria:**
- `SALESAGENT_DATABASE_URL=sqlite:///...` works identically to today with zero regressions.
- `SALESAGENT_DATABASE_URL=postgresql://...` runs all module `SCHEMA` + `MIGRATIONS` idempotently and supports `db.transaction()` commit/rollback semantics.
- All existing 182 backend tests pass on SQLite; new adapter tests verify placeholder/DDL translation, `lastrowid`/`RETURNING id`, and transaction rollback.

**Verification Gate:**
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe
```

---

## PROD-02 — DB-Backed Business Profile & Version History Store

**Goal:** Persist the Business Profile and its version history in the database (seeded from `backend/catalogue/business_profile.json` on first boot) so edits made in the Sales UI survive container restarts and immediately apply across all API replicas and Foundry agent turns.

**Dependencies:** `PROD-01`.

**Target Files:**
- `backend/src/salesagent/knowledge/profile.py` (add `ProfileStore` protocol + DB-backed store alongside file-backed fallback for local/unit tests)
- `backend/src/salesagent/knowledge/__init__.py`
- `backend/src/salesagent/container.py` (wire DB-backed `ProfileStore` when running with DB; keep seed from `business_profile.json`)
- `backend/src/salesagent/api/local.py` (use `ProfileStore` instead of direct file writes)
- `backend/tests/test_profile.py` (add tests for DB persistence, optimistic version conflict rejection, and history restore)

**Implementation Notes:**
- Add a new `knowledge` schema/migration table:
  - `business_profile_version (version INTEGER PRIMARY KEY, payload_json TEXT NOT NULL, saved_by TEXT NOT NULL, saved_at TEXT NOT NULL)`
- Keep all existing validation rules (`ProfileError`, AI disclosure requirement, optimistic version check, audit trail entry, voice agent republish hook).
- Never mutate `backend/catalogue/business_profile.json` at runtime in non-local environments; treat it as the read-only initial seed.

**Acceptance Criteria:**
- First boot seeds version `1` from `business_profile.json` if `business_profile_version` is empty.
- Saving a profile from the API increments `version`, stores the snapshot in DB, rejects stale-version writes with `409`, and restores earlier versions from DB.
- Next `AgentRuntime.handle(...)` turn reads the updated profile without restarting the server.

**Verification Gate:**
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe
```

---

## PROD-03 — Entra ID Auth, `/api/staff/*` Router & Portal Auth Wiring

**Goal:** Replace local-only `X-Local-User` impersonation in non-local environments with real Microsoft Entra ID JWT validation + App Roles (`Admin`, `Manager`, `Sales`), and wire the Next.js Sales UI ([portal/](../portal)) to authenticate staff cleanly.

**Dependencies:** `PROD-02`.

**Azure / Entra Checkpoint:** Create Entra ID App Registration (`salesagent-portal-api`) with App Roles `Admin`, `Manager`, `Sales`, and assign staff users.

**Target Files:**
- `backend/pyproject.toml` (add `PyJWT[crypto]` if not already present)
- `backend/src/salesagent/config.py` (add `entra_tenant_id`, `entra_audience`, `entra_issuer`, `cors_allowed_origins` settings; validate required in `staging`/`production`)
- `backend/src/salesagent/api/auth.py` (new module: unified `StaffUser` dependency — verifies Entra JWT via JWKS + maps App Roles when `env != "local"`, falls back to `local_users.py` only when `env == "local"`)
- `backend/src/salesagent/api/local.py` (mount staff routes under `/api/staff/*` in all environments using `auth.py`, keeping `/local/*` alias only when `env == "local"`)
- `backend/src/salesagent/main.py` (mount `/api/staff/*` + configured CORS)
- `portal/` API client & auth integration (forward Bearer token / Easy Auth principal headers to `/api/staff/*`, hide local "Viewing as" impersonation dropdown when running in non-local mode)
- `backend/tests/test_auth.py` (JWT validation, role enforcement for `admin`/`manager`/`sales`, rejection of `X-Local-User` in `staging`/`production`)

**Acceptance Criteria:**
- In `env=staging` or `env=production`: `/local/*` is not mounted; `/api/staff/*` rejects missing/invalid JWTs with `401` and unauthorized roles with `403`.
- In `env=local`: existing `/local/*` and `X-Local-User` portal switcher keep working unchanged.
- Portal builds cleanly (`npm run typecheck` + `npm run build`) and hides the local impersonation picker in non-local mode.

**Verification Gate:**
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe
Set-Location ..\portal
npm run typecheck
npm run build
```

---

## PROD-04 — Internal Agent Turn API & Foundry Invocations Bridge

**Goal:** Expose a Managed-Identity-protected `POST /internal/agent/turn` endpoint on the Backend API and replace the Hello-World LLM logic in [sales-agent/src/hello-world-python-invocations/main.py](../sales-agent/src/hello-world-python-invocations/main.py) so the Foundry Hosted Agent runs the real Griha Sajja Decor `AgentRuntime`.

**Dependencies:** `PROD-03`.

**Target Files:**
- `backend/src/salesagent/api/internal_agent.py` (new router: `POST /internal/agent/turn` accepting `{session_id, message, channel?}`, verifying caller Managed Identity JWT / allowed caller OID in non-local envs, running `AgentRuntime` inside a DB transaction, returning `{reply, step, language, handover_reason, order_confirmed}`)
- `backend/src/salesagent/main.py` (mount `/internal/agent/*`)
- `backend/src/salesagent/config.py` (add `internal_agent_allowed_principal_ids: list[str] = []`)
- `sales-agent/src/hello-world-python-invocations/main.py` (replace generic `_openai_client.responses.create(...)` with an `httpx.AsyncClient` call to `SALESAGENT_BACKEND_URL/internal/agent/turn` authenticated with `DefaultAzureCredential().get_token(SALESAGENT_BACKEND_SCOPE)`, streaming the reply over SSE)
- `sales-agent/azure.yaml` (declare `SALESAGENT_BACKEND_URL` and `SALESAGENT_BACKEND_SCOPE` env vars)
- `backend/tests/test_internal_agent.py` (multi-turn catalogue → add item → name → address/PIN → YES confirmation → handover + unauthorized caller rejection)

**Acceptance Criteria:**
- Calling `POST /internal/agent/turn` with the same `session_id` persists conversation state, cart, lead, and confirmed order in the shared DB (visible immediately in `/api/staff/leads` and `/api/staff/orders`).
- Updating the Business Profile via `/api/staff/profile` changes the very next `POST /internal/agent/turn` reply with no restart.
- Foundry Hosted Agent (`sales-agent`) streams the real Griha Sajja Decor greeting, numbered catalogue, and order flow over `POST /invocations`.

**Verification Gate:**
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe
```

---

## PROD-05 — Production Dockerfiles & Bicep Infrastructure (`rg-salesagent-dev`)

**Goal:** Containerize `backend/` and `portal/` and provision all `dev` Azure resources via Bicep in `rg-salesagent-dev`, reusing existing `cog-tmvuy4ectwaqu`, `salesagent-dev`, `appi-vgr5i2fsqn5i2`, and `log-vgr5i2fsqn5i2`.

**Dependencies:** `PROD-04`.

**Azure Checkpoint:** Provisioning ACR, Container Apps Environment, `ca-salesagent-api`, `ca-salesagent-portal`, PostgreSQL Flexible Server (`Standard_B1ms`), and Key Vault in `rg-salesagent-dev`.

**Target Files:**
- `backend/Dockerfile` + `backend/.dockerignore` (non-root Python 3.13/3.14 slim image, uvicorn serving `salesagent.main:app`, healthcheck on `/healthz`)
- `portal/Dockerfile` + `portal/.dockerignore` (Next.js standalone production build, non-root Node 24 alpine)
- `portal/next.config.*` (`output: "standalone"`)
- `infra/dev/main.bicep` + `infra/dev/modules/` (ACR, Container Apps Environment linked to `log-vgr5i2fsqn5i2`, PostgreSQL Flexible Server with Entra admin, Key Vault with RBAC, User-Assigned Managed Identity for `ca-salesagent-api` with `Foundry User` + `Key Vault Secrets User` + `AcrPull`, and both Container Apps)
- `AGENTS.md` (update Feature-to-File Index with new `infra/dev/` and `api/` files)

**Acceptance Criteria:**
- `az bicep build --file infra/dev/main.bicep` succeeds with zero errors/warnings.
- Both container images build cleanly (`az acr build` or `docker build`).
- `ca-salesagent-api` starts cleanly (`minReplicas: 1`), connects to PostgreSQL via Managed Identity, responds `200` on `/healthz`, and calls `gpt-5.4-mini` via Managed Identity (no API keys).
- `ca-salesagent-portal` serves the Sales UI over HTTPS with Entra ID sign-in enabled.

**Verification Gate:**
```powershell
az bicep build --file infra/dev/main.bicep
# After deployment to rg-salesagent-dev:
curl -fsS https://<ca-salesagent-api-fqdn>/healthz
```

---

## PROD-06 — Unified CI/CD Pipelines & Live End-to-End Verification

**Goal:** Automate quality checks on PRs and full `dev` deployments (Infra → Backend API & Sales UI → Foundry Hosted Agent) on pushes to `main`, and verify the entire system end-to-end in Azure.

**Dependencies:** `PROD-05`.

**Azure / GitHub Checkpoint:** Grant `AcrPush` on `acr-salesagent-dev` to `id-github-oidc-sales-agent` and confirm GitHub Actions runs green on `main`.

**Target Files:**
- `.github/workflows/ci.yml` (PR + `main` checks: backend `pytest`/`mypy`/`ruff`/`lint-imports`, portal `typecheck`/`build`, simulator `build`/`test`)
- `.github/workflows/hosted-agent-cd.yml` (or unified `.github/workflows/deploy-dev.yml` deploying `infra` → `ca-salesagent-api` & `ca-salesagent-portal` → Foundry `sales-agent`, with `/healthz` + `azd ai agent invoke -p invocations` smoke tests asserting a real Griha Sajja Decor reply)
- `AGENTS.md` (document production `dev` deployment workflow and files)

**Acceptance Criteria:**
- PR `ci.yml` passes all backend, portal, and simulator checks.
- Push to `main` deploys API, Portal, and Foundry Hosted Agent via OIDC with zero manual steps.
- **Live E2E Test:**
  1. Sign into `ca-salesagent-portal` with Entra ID and update a greeting/setting on **Business Profile**.
  2. Invoke `sales-agent` in Foundry Playground (or `azd ai agent invoke -p invocations`) with `"Hi"` and verify the reply reflects the updated Business Profile + Griha Sajja Decor numbered catalogue.
  3. Complete an order flow (`I want 3` → name → valid address/PIN → `YES`) and verify the confirmed order and lead appear live in the Sales UI.

**Verification Gate:**
- Green GitHub Actions run on `main` for both `ci.yml` and `deploy-dev.yml` / `hosted-agent-cd.yml`.
- Passing live E2E check above.
