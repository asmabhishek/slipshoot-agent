# Production-Ready `dev` Rollout — Story Stepper (`PROD-01` to `PROD-08`)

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
| `[x]` | **PROD-07** | Built-in Staff Accounts: Encrypted Username/Password Login & Profiles (replaces Entra staff sign-in) | `PROD-05` | `c02ac18`…07e |
| `[x]` | **PROD-08** | Trusted WhatsApp Channel: Owned-Number Allowlist & Webhook mTLS | `PROD-07` | — |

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

> **Superseded for staff sign-in by [PROD-07](#prod-07--built-in-staff-accounts-encrypted-usernamepassword-login--profiles) [Decision OQ-A02, 2026-12-28].** The `/api/staff/*` router and role checks remain; Entra ID JWT validation remains only for the Foundry agent's `/internal/agent/*` calls.

**Goal:** Replace local-only `X-Local-User` impersonation in non-local environments with real Microsoft Entra ID JWT validation + App Roles (`Admin`, `Manager`, `Sales`), and wire the Next.js Sales UI ([portal/](../portal)) to authenticate staff cleanly.

**Dependencies:** `PROD-02`.

**Azure / Entra Checkpoint:** Create Entra ID App Registration (`salesagent-portal-api`) with App Roles `Admin`, `Manager`, `Sales`, and assign staff users. Originally automated by `scripts/setup-entra-dev.ps1` (identifier URI `api://salesagent-portal-api`, v2 access tokens, role assignments, Easy Auth client secret `portal-auth-client-secret`). **Superseded by PROD-07:** staff sign-in no longer uses Entra; the script was retired in step 07e and replaced by `scripts/setup-staff-login-dev.ps1`.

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
- `ca-salesagent-portal` serves the Sales UI over HTTPS with staff sign-in (originally Entra ID Easy Auth; replaced by built-in staff accounts in PROD-07).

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

**Progress (2026-12-28):** `.github/workflows/app-cd.yml` runs backend, portal and simulator checks on PRs and pushes, and on `main` builds both images in ACR with the commit tag, deploys `infra/dev/main.bicep` and smoke-tests `/health`, `401` without a session, `403` on the webhook without Meta's client certificate, and the portal. `id-github-oidc-sales-agent` holds Contributor and AcrPush, plus **Role Based Access Control Administrator** on `rg-salesagent-dev`, which a condition limits to assigning AcrPull, AcrPush, Key Vault Secrets User and Foundry User (the roles in `main.bicep`). The Foundry agent still deploys through `hosted-agent-cd.yml`; the live E2E test below is still to do.

**Target Files:**
- `.github/workflows/ci.yml` (PR + `main` checks: backend `pytest`/`mypy`/`ruff`/`lint-imports`, portal `typecheck`/`build`, simulator `build`/`test`)
- `.github/workflows/hosted-agent-cd.yml` (or unified `.github/workflows/deploy-dev.yml` deploying `infra` → `ca-salesagent-api` & `ca-salesagent-portal` → Foundry `sales-agent`, with `/healthz` + `azd ai agent invoke -p invocations` smoke tests asserting a real Griha Sajja Decor reply)
- `AGENTS.md` (document production `dev` deployment workflow and files)

**Acceptance Criteria:**
- PR `ci.yml` passes all backend, portal, and simulator checks.
- Push to `main` deploys API, Portal, and Foundry Hosted Agent via OIDC with zero manual steps.
- **Live E2E Test:**
  1. Sign into `ca-salesagent-portal` with a built-in staff account (PROD-07) and update a greeting/setting on **Business Profile**.
  2. Invoke `sales-agent` in Foundry Playground (or `azd ai agent invoke -p invocations`) with `"Hi"` and verify the reply reflects the updated Business Profile + Griha Sajja Decor numbered catalogue.
  3. Complete an order flow (`I want 3` → name → valid address/PIN → `YES`) and verify the confirmed order and lead appear live in the Sales UI.

**Verification Gate:**
- Green GitHub Actions run on `main` for both `ci.yml` and `deploy-dev.yml` / `hosted-agent-cd.yml`.
- Passing live E2E check above.

---

## PROD-07 — Built-in Staff Accounts: Encrypted Username/Password Login & Profiles

**Goal:** Replace Microsoft Entra ID staff sign-in (PROD-03 Easy Auth + JWT) with the application's own staff accounts: username and password login in every environment, a full staff profile, and admin-managed accounts. The browser never sends the username or password in readable form; only ciphertext reaches the login API. **[Decision OQ-A02, 2026-12-28]**

**Dependencies:** `PROD-05`.

**Decisions (business owner, 2026-12-28):**

| Topic | Decision |
|---|---|
| Credential transport | HTTPS **plus** credentials encrypted in the browser with a one-time server public key (RSA-OAEP-256, WebCrypto) bound to a single-use, short-lived server nonce (replay-proof). |
| Password storage | Salted **scrypt** hash (Python standard library, no new dependency); plaintext passwords are never stored, logged or returned. |
| Session | Opaque random token in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` outside `ENV=local`); only its SHA-256 is stored; server-side revocation; idle and absolute timeouts. |
| Account creation | **Admin creates** accounts. The server generates a temporary password shown **once** to the admin; the user must change it at first sign-in. The first admin is bootstrapped from `SALESAGENT_BOOTSTRAP_ADMIN_USERNAME` / `SALESAGENT_BOOTSTRAP_ADMIN_PASSWORD` (Key Vault in Azure) only when no account exists. |
| Forgotten password | **Admin** resets any account; a **Manager** resets Sales accounts. Reset issues a new one-time temporary password and revokes the user's sessions. No email. |
| Profile | Full name, display name, email, phone, role, active flag, timezone, preferred language (`en`/`hi`), photo, designation; working hours are the existing presence schedule (`/me/presence`). |
| Where login applies | **Everywhere**, including `ENV=local`. The portal's "Viewing as" impersonation switcher is removed. The simulator's sales pane signs in with a staff account. |
| Entra ID | Removed for **staff** sign-in (Easy Auth, app registration `Sales Agent Portal (dev)`, Blob token store, `portal-auth-client-secret`). Kept **only** for the Foundry agent's managed-identity calls to `/internal/agent/*`. |
| MFA | **Deferred** (accepted risk, see OQ-A19): password-only in `dev`; TOTP MFA for Admin and Manager before production. |

> **Honest scope of "encrypted credentials":** TLS already encrypts the connection. The extra browser-side encryption is defense in depth: the readable username/password never appear in the request body, the portal proxy, server/proxy logs or browser network tooling, and a captured request cannot be replayed. It does not protect against malicious script running inside the portal page (mitigated by the portal's own code-only content and React escaping).

**Design:**

- **New backend module `staff_accounts`** (layer with `lead_core | knowledge | llm_gateway | orders`; depends only on `audit`, `persistence`, `config`):
  - Tables (baseline schema of a new module): `staff_account` (id, username unique lower-case, password hash, role `admin|manager|sales`, active, must-change-password, failed attempts, locked-until, profile fields, timestamps, version), `staff_session` (token hash, account, created, last seen, expires, revoked), `login_challenge` (nonce, expires, used).
  - `display_name` is the **staff handle** used by lead assignment, chat ownership, presence and handover routing. It is unique and fixed after creation in this story (renaming would orphan assignments; raise a follow-up if renames are needed).
  - Handover routing (`Salesperson -> Manager -> Agent`, FR-AGT-4c) and the team overview read the **active** Sales and Manager accounts from the database at the time of routing instead of the hard-coded local roster.
- **Login protocol:**
  1. `GET /api/auth/challenge` → `{nonce, public_key (SPKI, base64), expires_at}`; nonce stored server-side, valid 2 minutes, single use.
  2. Browser encrypts `{"username", "password", "nonce"}` with RSA-OAEP-256 and posts `POST /api/auth/login {nonce, ciphertext}`.
  3. Server decrypts with the private key (`SALESAGENT_LOGIN_PRIVATE_KEY`, Key Vault; an ephemeral key is generated when unset for single-replica local runs), checks the embedded nonce equals the unused, unexpired challenge, then verifies the scrypt hash in constant time (a dummy hash is checked for unknown users).
  4. Success → session cookie; failures → one generic `401 Invalid username or password`. 5 consecutive failures lock the account for 15 minutes. Disabled accounts cannot sign in.
- **Session rules:** idle timeout 60 minutes (sliding), absolute 12 hours; logout revokes; password change or reset revokes the user's other sessions; disabling an account revokes all its sessions. State-changing staff requests must also carry the `X-Salesagent-Request: 1` header (a cross-site form cannot send it) in addition to `SameSite=Strict`.
- **Password policy:** 12–128 characters, not containing the username, not on a small common-password list, not equal to the current password.
- **Must change password:** while set, every `/api/staff/*` route except `me`, `me/profile` (read) and the auth routes returns `403 password_change_required`.
- **APIs:** `GET /api/auth/challenge`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/password` (encrypted `{current_password, new_password, nonce}`), `GET/PUT /api/staff/me/profile`, `GET/POST /api/staff/accounts`, `PUT /api/staff/accounts/{id}`, `POST /api/staff/accounts/{id}/reset-password`.
- **Audit:** sign-in success/failure, lockout, sign-out, password change/reset, account create/update/disable are written to `audit_event`. Never log passwords, ciphertext, session tokens or temporary passwords.
- **`/local/*`:** remains a loopback-only automation harness in `ENV=local` (tests, scripts); it is no longer used by the portal, and the simulator moves to signed-in calls in step 07d.

**Implementation steps (each step is committed only after its verification passes):**

| Step | Scope | Verification |
|---|---|---|
| **07a** | Backend `staff_accounts` module: schema, scrypt hashing, password policy, accounts and profile service, bootstrap admin, session store, login challenge and RSA decryption, DB-backed roster for handover routing and team overview. | `pytest`, `mypy`, `ruff`, `lint-imports` |
| **07b** | Backend API: `/api/auth/*`, session-cookie `current_staff_user` replacing Entra staff auth in all environments, must-change-password gate, profile and account administration endpoints, audit; Entra verifier kept only for `/internal/agent/*` and no longer required by settings. | same + new `test_staff_accounts.py`, updated `test_auth.py` |
| **07c** | Portal: sign-in page (WebCrypto RSA-OAEP), forced password change, **My profile** page (profile, photo, password, working hours), **Users** admin page (create, edit, disable, reset with one-time password display), sign-out; proxy relays cookies and `/api/auth/*`; "Viewing as" switcher and `X-Local-*` headers removed. | `npm run typecheck`, `npm run build`, browser check |
| **07d** | Simulator sales pane: sign in with a staff account through the simulator server (encrypted the same way), calls use the session instead of `X-Local-User`. | `npm run build`, `npm test` |
| **07e** | Azure `dev`: remove Easy Auth, Blob token store and Entra audience from `infra/dev/main.bicep`; add Key Vault secrets for the login private key and bootstrap admin; rebuild and push images; redeploy; delete the Entra app registration and its Key Vault secret; retire `scripts/setup-entra-dev.ps1`; update `AGENTS.md`. **Done:** Easy Auth and token store removed (the live `authConfigs/current` was deleted, since incremental deployments keep it); `scripts/setup-staff-login-dev.ps1` creates Key Vault secrets `staff-login-private-key` and `staff-bootstrap-admin-password` (bootstrap admin `admin`); `SALESAGENT_ENTRA_AUDIENCE` stays `api://salesagent-portal-api` for `/internal/agent/*` only. Cleanup (owner-approved 2026-12-28): Key Vault secret `portal-auth-client-secret` and storage account `stsalesagentdevvbg5hc` deleted; the Entra app registration is kept only as the `/internal/agent/*` audience, with its client secrets, staff app roles and role assignments removed. | `az bicep build`, deployment, live browser sign-in |

**Acceptance Criteria:**
- No staff route accepts `X-Local-User`, an Entra token or Easy Auth headers; without a valid session cookie `/api/staff/*` returns `401`.
- The login request body contains only `nonce` and `ciphertext`; replaying it returns `401`; a wrong nonce, expired nonce or tampered ciphertext returns `401`.
- Passwords are stored only as scrypt hashes; no plaintext or ciphertext credential appears in logs or audit details.
- Lockout after 5 failures; disabled accounts and revoked/expired sessions are rejected.
- A new account must change its temporary password before using the portal.
- Admin can create, edit, disable and reset accounts; Manager can reset only Sales accounts; Sales can edit only their own profile.
- Handover routing uses active database accounts; a disabled salesperson is never chosen.
- `/internal/agent/*` still requires the Foundry agent's managed identity in non-local environments.
- In Azure `dev`, the portal opens a sign-in page (no Microsoft redirect) and a bootstrapped admin can sign in, change the password and create staff.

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
Set-Location ..\simulator
npm run build
npm test
az bicep build --file ..\infra\dev\main.bicep
```

---

## PROD-08 — Trusted WhatsApp Channel: Owned-Number Allowlist & Webhook mTLS

**Goal:** The agent processes and answers only conversations on the company's own WhatsApp Business number, and only requests that come from Meta reach the webhook. Implements FR-CAP-9 and FR-CAP-10. **[Decision 2026-12-28, business owner]**

**Dependencies:** `PROD-07`.

**Threat addressed:** The webhook verified only the payload signature (`X-Hub-Signature-256`, the Meta app secret). Any WhatsApp Business Account subscribed to the same Meta app, or anyone holding a leaked app secret, could make the agent create leads and reply. TLS already encrypts the connection; this story adds **who may send** (mTLS) and **which channel is ours** (allowlist).

**Decisions:**

| Topic | Decision |
|---|---|
| Owned channel | `SALESAGENT_WHATSAPP_OWNED_PHONE_NUMBER_IDS` (list). When empty it defaults to the sender number the agent replies from (`SALESAGENT_SIMULATOR_PHONE_NUMBER_ID`), so the agent only reads the chat it answers from. Optional `SALESAGENT_WHATSAPP_OWNED_WABA_IDS` also pins the WhatsApp Business Account (`entry[].id`). |
| Unowned events | Dropped per change: never stored as `raw_event`, never enqueued, never answered. One `quarantine` record `unowned_channel` (hash and size only, no body, since it belongs to another business) and an `audit_event` `webhook.unowned_channel` naming the phone number id. The webhook still answers `200` so Meta does not retry or disable the subscription. Replaying a quarantined event applies the same guard. |
| mTLS enforcement | One API container app. Azure Container Apps ingress `clientCertificateMode: accept` (the portal and Foundry callers do not present certificates) forwards the client certificate in `X-Forwarded-Client-Cert`; the webhook route verifies it. A separate `require`-mode webhook app was considered and not chosen. |
| Certificate check | `SALESAGENT_WEBHOOK_MTLS=required` (staging/production, Azure `dev`) or `off` (local, default). The leaf certificate must be currently valid, signed by the configured Meta CA (`SALESAGENT_WEBHOOK_MTLS_CA_PEM`, Meta's published outbound API CA) and have common name `client.webhooks.fbclientcerts.com`. Failure → `403`, quarantined `invalid_client_certificate` (no body). The payload signature is still required. |
| Ingress spoofing | Only Azure ingress sets `X-Forwarded-Client-Cert`; the app is reachable only through ingress, and ingress replaces any client-supplied value. |

**Implementation steps:**

| Step | Scope | Verification |
|---|---|---|
| **08a** | Owned-channel guard in `ingestion/capture.py` (capture and replay), settings, webhook response, audit; tests in `test_whatsapp_flow.py` / `test_replay.py`. **Done:** `222b846`. | `pytest`, `mypy`, `ruff`, `lint-imports` |
| **08b** | Webhook client-certificate verification (`X-Forwarded-Client-Cert` parsing, chain to Meta CA, CN, validity) behind `SALESAGENT_WEBHOOK_MTLS`; tests with a generated test CA. **Done:** `344c30e`. `ingestion/client_cert.py` accepts URL-encoded or one-line PEM, walks leaf → intermediates (must be CA) → configured anchor with signature and validity checks (max depth 3); `ENV=production` refuses to start unless mTLS is `required`. | same |
| **08c** | Azure `dev`: API ingress `clientCertificateMode: accept`; Meta CA and `SALESAGENT_WEBHOOK_MTLS=required` in `infra/dev/main.bicep`; owned number setting; rebuild, deploy; live check that an unsigned / certificate-less webhook call is rejected while `/health` and the portal still work; enable mTLS on the Meta webhook subscription when a real number is connected. **Done:** Meta CA `Meta Outbound API CA 2025-12` (valid to 2030-12-14) is versioned in `infra/dev/certs/` and loaded by bicep; `scripts/setup-whatsapp-dev.ps1` creates Key Vault placeholders `whatsapp-app-secret` / `whatsapp-verify-token` (replace with `-SetAppSecret` / `-SetVerifyToken` when the Meta app is connected). The webhook router now mounts whenever a webhook secret is configured, not only with the simulator. Live: POST without or with a forged certificate → `403`, wrong verify token → `403`, `/health` → `200`. **Pending (real number):** set the real Meta secrets and enable mTLS on the WABA webhook subscription. | `az bicep build`, deployment, live `curl` checks |

**Acceptance Criteria:**
- A correctly signed event for a phone number id not on the allowlist creates no lead, no job and no reply; it is quarantined `unowned_channel` and audited; the webhook returns `200`.
- Owned-number events behave exactly as before (simulator conversation unchanged).
- With `SALESAGENT_WEBHOOK_MTLS=required`, a request without a certificate, with a self-signed or wrongly named certificate, or with an expired certificate returns `403` before the body is processed.
- Portal, staff API, `/health` and `/internal/agent/*` keep working with ingress `accept` mode.