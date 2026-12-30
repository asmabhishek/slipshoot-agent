# Requirement Intake Harness — Requirements

| | |
|---|---|
| **Status** | Draft for build (2026-12-30). Nothing implemented yet. |
| **Scope** | Copilot harness tooling (skills, agents, canvases). Not the AI Sales Agent product. Must be reusable in other repositories. |
| **Related** | [Open questions](./Open_Questions.md) · [Requirements](./AI_Sales_Agent_Requirements.md) · [Foundation stories](./Foundation_Stories.md) · [AGENTS.md](../AGENTS.md) |
| **Existing assets reused** | Agent Builder canvas, Open Questions Board canvas, `requirements-steward` agent, `resolve-open-questions` and `manage-harness` skills, SDLC agents (`orchestrate` → … → `observability-feedback`) |

## 1. Goal

Turn any incoming requirement into a **structured, traceable, approved requirement set** before delivery starts:

1. An intake step writes requirement records and open questions in a fixed format.
2. A **Requirement Flow Canvas** — built like the Agent Builder flow board — lets a person **add a requirement and see it mapped into a flow** with its dependencies, questions, stories, tech stack and skills, plus tags, gaps and readiness.
3. The existing **Open Questions Board** maintains the questions.
4. Resolving a question updates affected requirements (and may raise new questions).
5. Only **ready and approved** requirements are handed to the `orchestrate` agent.
6. Detected tech stack drives **proposed** skill changes, approved by a person in Agent Builder.
7. Any change to an existing requirement is **staged as a change request, impact-analysed by a separate agent (parallel runs), approved by a person and only then merged**. The requirements file keeps only the latest version; every change is kept in a per-requirement history.

## 2. End-to-end flow

```
Requirement (text / issue / doc)
  → requirement-intake skill (one-shot)
      writes: requirement records + open questions + stack evidence + gap list
  → Requirement Flow Canvas       ←→  Open Questions Board
      (tags, gaps, readiness)          (answer, defer, resolve)
                ↑                              │
                └── requirements-steward cascades answers
                    (updates requirements, may add new questions)
  → Human gate: Requirements approval
  → task file → orchestrate → existing SDLC flow
  ↘ stack gaps → skill drafts in Agent Builder → Human gate: Approve skill changes

Change to an existing requirement (edit on canvas / answered question / new overlapping requirement)
  → Change request CR-### (staged; baseline untouched)
  → canvas: Analyse impact → deterministic graph impact (code) + run request (prompt)
  → Copilot runs subagents in parallel, posts rows back to canvas (record_impact):
                                       ┌─ requirement-impact-analyst: requirements & questions ─┐
                                       ├─ requirement-impact-analyst: code & tests              ├→ impact report
                                       └─ requirement-impact-analyst: stories, tasks & skills    ┘
  → Human gate: Approve change → steward merges latest version + appends history
  → affected in-progress/done work → change-request task → orchestrate
```

## 3. Requirement lifecycle

```
draft → has-open-questions → ready → approved → in-progress → done
              ↑                                       │
              └──────── changed (answer affects it) ──┘
```

| State | Meaning | Who sets it |
|---|---|---|
| `draft` | Created by intake; not checked yet. | Intake |
| `has-open-questions` | At least one **blocking** question links to it. | Computed |
| `ready` | No blocking questions, has acceptance criteria, no error-level gaps. | Computed |
| `approved` | A person approved the baseline. | Human (Requirements approval gate) |
| `in-progress` | Handed to `orchestrate`. | Hand-off |
| `done` | Delivered and verified. | Release/verification evidence |
| `changed` | An answer or edit changed an `approved`/`in-progress`/`done` requirement. Must go back through `orchestrate` as a change request. | Steward cascade |

**Change request lifecycle** (section 4.8). A requirement keeps its current state while a change request is open; the canvas shows a *pending change* badge.

```
draft → analysing → analysed → approved → merged
                        │          └──→ rejected (history keeps the record)
                        └── base version changed → stale → re-analyse
```

## 4. Data contract (shared by intake, canvases and agents)

All tools read and write the same format. The contract lives in one module (like Agent Builder's `contract.mjs`) and is validated in CI.

### 4.1 Requirement record

Stored as Markdown table rows (human-readable, diff-friendly) in the configured requirements file.

| Field | Rule |
|---|---|
| `ID` | Stable, never renumbered. Prefix from project config (for example `FR-AGT-12`, `NFR-7`). |
| `Title` | One line. |
| `Statement` | MUST/SHOULD wording. |
| `Type` | One of the configured **type** tags (4.3). |
| `Area` | One or more **area** tags. |
| `Stack` | Zero or more **stack** tags. |
| `Priority` | `P0`–`P3`. |
| `Status` | Lifecycle state (section 3). |
| `Acceptance criteria` | `AC1…ACn`, each testable. |
| `Open questions` | `OQ-…` IDs. Must match the question's `Blocks` (two-way link). |
| `Depends on` | Requirement IDs that must be delivered first. Drives the flow order (4.7). No cycles. |
| `Stories` | Story IDs (for example `FND-ENG-4`). |
| `Gaps` | Computed gap codes (4.4). Not hand-edited. |
| `Source` | Where it came from (issue, doc, meeting) and date. |
| `Version` | Integer, starts at 1, +1 on every merged change. The file always holds the **latest** version only. |
| `Last change` | ID of the last merged change request (for example `CR-017`), linking to the history (4.9). Empty for version 1. |

### 4.2 Open question record

Extends the existing [Open_Questions.md](./Open_Questions.md) table. Existing columns are kept; new columns are added at the end so the current board keeps working.

| Field | Rule |
|---|---|
| `ID`, `Question`, `Recommended default`, `Blocks`, `Update on resolution`, `Status`, `Answer / decision` | As today. `Blocks` lists requirement IDs and/or story IDs. |
| `Blocking` | `yes` / `no`. Only blocking questions stop a requirement from becoming `ready`. |
| `Owner` | Who answers (role or name). |
| `Raised by` | Requirement or question ID that caused it (for follow-up questions). |

### 4.3 Tag taxonomy (three separate dimensions)

| Dimension | Default values (configurable per project) |
|---|---|
| **Type** | `foundational`, `feature`, `validation`, `non-functional`, `change` |
| **Area** | `config`, `infra`, `secrets`, `data`, `api`, `ui`, `integration`, `security`, `observability` |
| **Stack** | Detected from evidence, for example `python`, `fastapi`, `postgres`, `sqlite`, `redis`, `nextjs`, `typescript`, `bicep`, `azure-openai` |

Unknown tags are validation errors. Stack tags must cite evidence (file path or dependency).

### 4.4 Gap types

| Code | Gap | Severity |
|---|---|---|
| `G-AC` | No acceptance criteria, or a criterion is not testable. | error |
| `G-OQ` | A blocking open question links to it. | error |
| `G-SKILL` | A stack tag has no matching skill in `.github/skills`. | warning |
| `G-TEST` | `in-progress`/`done` with no linked test evidence. | warning |
| `G-NFR` | Feature touches `security`, `secrets`, `data` or `infra` area with no linked non-functional requirement. | warning |
| `G-CONFLICT` | Contradicts another requirement (flagged by intake or steward). | error |
| `G-LINK` | `Open questions` ↔ `Blocks` do not match both ways. | error |
| `G-SECRET` | Looks like a secret value in any field. | error |
| `G-CYCLE` | `Depends on` links form a cycle. | error |
| `G-ORPHAN` | A `feature` requirement has no path to any `foundational` requirement, or a question/story is linked to nothing. | warning |
| `G-IMPACT` | A requirement changed (version or content differs from history) without a merged, approved change request. | error |
| `G-HISTORY` | `Version`/`Last change` do not match the requirement's history file. | error |

### 4.5 Task file (hand-off to `orchestrate`)

`.github/tasks/<task-id>.md`, using the compact hand-off format:

```markdown
# TASK-042: <title>
Requirements: FR-AGT-4b, FR-AGT-6
Stack: python, fastapi (evidence: backend/pyproject.toml)
Skills: python, code-review
Goal: …
Acceptance criteria:
- AC1 (FR-AGT-4b): …
Relevant files: …
Decisions and risks: …
Checks completed: …
Next action: …
Stage: approved
```

Every downstream agent reads the task file first, fetches only the listed requirement IDs from the specs, cites IDs in its output, and updates `Checks completed` and `Next action` before handing off.

### 4.6 Project configuration

`.github/requirements-harness.json` (one per repository, so the harness is reusable):

```json
{
  "requirementsFile": "specs/AI_Sales_Agent_Requirements.md",
  "openQuestionsFile": "specs/Open_Questions.md",
  "storiesFile": "specs/Foundation_Stories.md",
  "tasksDir": ".github/tasks",
  "changesDir": "specs/changes",
  "historyDir": "specs/history",
  "idPrefixes": { "requirement": ["FR-", "NFR-"], "question": "OQ-", "story": "FND-" },
  "tags": { "type": [], "area": [], "stack": [] },
  "readyRule": "no blocking open questions and no error gaps",
  "layoutFile": ".github/extensions/requirement-flow/requirements-layout.json"
}
```

### 4.7 Requirement flow model (what the canvas draws)

Same idea as the Agent Builder board: **files are the source of truth for content and links; a layout file holds only Canvas state** (positions, lanes, collapsed groups, view), like `flow-layout.json`.

**Node types** (Library chips)

| Node | Icon | Source of truth | Created by |
|---|---|---|---|
| Requirement | 📄 | Requirements file row | Library chip, "Add requirement" wizard, intake skill |
| Open question | ❓ | Open questions file row | Library chip, intake, steward cascade |
| Story | 📘 | Stories file | Library chip or intake |
| Stack | 🧱 | `Stack` tag + evidence | Detected by intake; added manually with evidence |
| Skill / Agent | 🧩 / 🤖 | `.github/skills`, `.github/agents` (read-only here) | Shown from the harness; edits open in Agent Builder |
| Human gate | ✋ | Layout file | Library chip (for example *Requirements approval*) |
| Hand-off | 🚀 | Layout file + task file | Library chip; points at `orchestrate` |
| Change request | 🔀 | `specs/changes/CR-<nnn>.md` | Editing an existing requirement, steward cascade, or intake overlap (drawn as a ghost node) |

**Link types** (typed, coloured, with arrow and label — like Agent Builder's typed links)

| Link | From → To | Stored in | Meaning |
|---|---|---|---|
| `depends-on` | Requirement → Requirement | `Depends on` | Must be delivered first; defines the flow order. |
| `blocked-by` | Requirement → Question | `Open questions` ↔ `Blocks` | Blocking question (red if `Blocking: yes`). |
| `raised` | Question → Question | `Raised by` | Follow-up question chain. |
| `refines` | Story → Requirement | `Stories` | Story implements part of the requirement. |
| `uses-stack` | Requirement → Stack | `Stack` | Needs that technology. |
| `covered-by` | Stack → Skill | Computed | A skill covers the stack; missing = `G-SKILL`. |
| `approval` | Requirement → Gate → Hand-off | Layout file | Path to `orchestrate`. |
| `changes` | Change request → Requirement | CR file `Requirement` | Pending change to the baseline (dashed). |
| `impacts` | Change request → any node | CR impact table | Impacted item, coloured by impact level. |

**Lanes (vertical flow, top → bottom)** — the default layout places requirements in lanes by **type**, and orders them inside a lane by `depends-on` (topological order):

```
 Foundational   ┌ FR-CFG-1 ┐──► ┌ FR-SEC-2 ┐
                └────┬─────┘    └────┬─────┘
 Infra / Config      ▼               ▼
 / Secrets      ┌ FR-INF-3 ┐    ❓ OQ-B12 (blocking)
                └────┬─────┘
 Feature             ▼
                ┌ FR-AGT-12 ┐◄── 📘 FND-ENG-4      🧱 redis ──► 🧩 (missing: G-SKILL)
                └────┬──────┘
 Validation          ▼
                ┌ FR-VAL-5 ┐
                └────┬─────┘
                     ▼
               ✋ Requirements approval ──► 🚀 orchestrate
```

Side nodes (questions, stories, stack, skills) sit to the right of the requirement they link to. Lane order and lane names come from the project's type tags (4.6).

**Delivery order:** the canvas computes waves from `depends-on` (wave 1 = no unmet dependencies). Only requirements in the current wave that are `ready` can pass the approval gate.

**Change overlay:** an open change request is drawn as a dashed *ghost* copy of the requirement beside the baseline node, with a 🔀 `changes` link. Impacted nodes get an impact badge (high / medium / low) and the impact path is highlighted like Trace.

### 4.8 Change request and impact report

A change is never written straight into the requirements file. It is staged as a change request file: `specs/changes/CR-<nnn>.md` (folder from project config `changesDir`).

```markdown
# CR-017: Allow PIN-less addresses for rural pincodes
Requirement: FR-AGT-6 (base version 3)
Trigger: canvas edit | OQ-B12 answered | intake overlap with FR-AGT-14
Status: analysed
Proposed change (field diff):
- Statement: "… valid Indian PIN …" → "… valid Indian PIN, or village + district …"
- AC3: added "rural address without PIN is accepted"

## Impact
| Item | Kind | Impact | Reason / evidence |
|---|---|---|---|
| FR-AGT-4b | requirement (depends-on) | medium | Abuse check reuses address validator |
| OQ-B07 | question | high | Answer assumed PIN is mandatory → reopen |
| FND-ENG-4 | story | medium | AC2 must change |
| backend/src/salesagent/lead_core/validation.py:plausible_address | code | high | Rejects addresses without PIN |
| backend/tests/test_agent.py | test | high | 3 tests assume PIN is required |
| TASK-042 | task (in-progress) | high | Needs change-request task |
| python | skill | none | — |

Conflicts: none | Contradicts FR-…
New open questions: OQ-B19 (blocking)
Risk: medium · Effort: S/M/L
Recommendation: approve | approve with follow-ups | reject
Analysis runs: requirements ✔ · code-tests ✔ · delivery ✔ (base version 3)
Decision: <approver, date, approve/reject, note>
```

Impact levels: **high** = must change or re-verify; **medium** = review needed; **low** = wording/reference only; **none** = checked, unaffected. Every row cites evidence (ID, file path or symbol).

### 4.9 Change history (latest in the file, history beside it)

- The requirements file holds **only the latest** version of each requirement (`Version`, `Last change`).
- History is **append-only**, one file per requirement: `specs/history/<REQ-ID>.md` (folder from config `historyDir`), so agents read the history of one ID without loading everything (RIH-NFR-1).
- Each entry: version, date, change request ID, approver, field diff (before → after), impact summary (counts by level), follow-ups created.
- Rejected change requests are also logged (no version bump) so the reasoning is not lost.
- Change request files are kept after merge; the history entry links to them.

```markdown
# FR-AGT-6 history
| Version | Date | CR | Approver | Change | Impact | Follow-ups |
|---|---|---|---|---|---|---|
| 4 | 2027-01-05 | CR-017 | A. Jain | Statement, AC3 | high 3 · medium 2 · low 0 | TASK-051, OQ-B19 |
| 3 | 2026-12-20 | CR-009 | … | … | … | … |
```

## 5. Functional requirements

IDs use the prefix `RIH-` (Requirement Intake Harness).

### 5.1 Intake skill (`requirement-intake`) — Phase 1

| ID | Requirement |
|---|---|
| RIH-1 | Accept a requirement as free text, an issue reference or a document path. |
| RIH-2 | Search existing requirements first; **update** a matching record instead of creating a duplicate. Never renumber IDs. |
| RIH-3 | Produce requirement records (4.1) with type, area and stack tags and testable acceptance criteria. |
| RIH-4 | Detect the tech stack from repository evidence (manifests, Dockerfiles, IaC, imports in relevant files) and record the evidence. Record findings and evidence, not hidden reasoning. |
| RIH-5 | Write every unclear point as an open question (4.2) with recommended default, `Blocking`, `Owner` and `Blocks`. Do not invent answers. |
| RIH-6 | Compute gaps (4.4) and set initial status. |
| RIH-7 | Show a diff of all file changes and wait for approval before writing. |
| RIH-8 | Never write secret values; reference secrets by name or Key Vault secret name only. |
| RIH-9 | Be re-runnable: a second run on the same input produces no duplicate records or questions. |

### 5.2 Open Questions Board changes — Phase 2

| ID | Requirement |
|---|---|
| RIH-10 | Read the new optional columns (`Blocking`, `Owner`, `Raised by`) without breaking existing files. |
| RIH-11 | Filter by blocking, owner and linked requirement. |
| RIH-12 | On resolve, hand the answer to `requirements-steward` / `resolve-open-questions` (existing protocol steps 1–5). |
| RIH-13 | Show follow-up questions (`Raised by`) as a chain under their parent question. |
| RIH-14 | Detect a file changed on disk before writing (stale-write protection). |

### 5.3 Steward cascade — Phase 2

| ID | Requirement |
|---|---|
| RIH-15 | `requirements-steward` is the **only** writer of requirement and question files. Canvases and other agents propose changes. |
| RIH-16 | On resolution, update linked requirements, acceptance criteria, stories and document history. |
| RIH-17 | If the answer changes an existing requirement, the steward does **not** edit it directly: it opens a change request (4.8) and the impact flow (5.7) runs. After the change is approved and merged, `approved`/`in-progress`/`done` requirements become `changed` and a change-request task goes to `orchestrate`. |
| RIH-18 | If the answer raises new questions, add them with `Raised by` set. |
| RIH-19 | Re-run gap and readiness computation after every cascade. |

### 5.4 Requirement Flow Canvas — Phase 3

Built like the Agent Builder canvas and reusing its patterns: Library palette, drag-and-drop board, typed links, Details panel with tabs, Checks, Trace, diff review before save, stale-draft protection and health/reload banners. Canvas id: `requirement-flow` (start on first use).

**Layout of the screen**

| Area | Content |
|---|---|
| Left — Library | Chips grouped as **Requirements** (Requirement, Open question, Story), **Tech** (Stack), **Workflow steps** (Human gate, Hand-off). Lists below: requirements by lane, open questions, gaps. |
| Centre — Board | Vertical lane flow (4.7), zoom/pan/fit, minimap, auto-layout, direction toggle (Vertical / Horizontal / Auto). |
| Right — Details | Tabs: **Properties** (form), **Links**, **Checks** (gaps), **Trace**, **Impact** (open change requests and slice status), **History** (versions), **Preview** (diff). |
| Top bar | **Add requirement**, filters (type, area, stack, priority, status, gap), readiness summary, Save. |

**Requirements**

| ID | Requirement |
|---|---|
| RIH-20 | Read requirements, questions, stories, stack, skills and agents through the shared contract and project config; read positions from the layout file. |
| RIH-21 | **Add requirement** wizard: paste text (or issue/doc reference) → choose *Manual* or *Run intake* → the new requirement and any detected questions, stack and stories appear on the board as **dashed draft nodes**, already linked and placed in their lane. |
| RIH-22 | **Manual add:** drag the *Requirement* chip onto a lane (lane sets the type tag) or click it; a form opens at the drop point with ID (next free, editable), title, statement, area, stack, priority and acceptance criteria. |
| RIH-23 | **Connect by dragging:** drag from a node's handle to another node; the canvas offers only the link types valid for that pair (4.7) and writes the matching field (for example `depends-on` sets `Depends on`; `blocked-by` updates both `Open questions` and `Blocks`). Delete a link from the link's menu. |
| RIH-24 | **Auto-map:** after any add or link change, re-run auto-layout (lanes + topological order); a manual position is kept until the user clicks *Auto-layout*. |
| RIH-25 | **Gap badges** on each node (4.4) with explanation in the Checks tab; error gaps block `ready`. Lane headers show counts by status. |
| RIH-26 | **Trace:** selecting a node highlights its full path — upstream dependencies, blocking questions and follow-ups, stories, stack, skills and the route to the approval gate — and dims the rest. |
| RIH-27 | **Readiness summary:** counts by state, current delivery wave, blocking questions with owners; *Show only blockers* filter. |
| RIH-36 | **Save = proposal.** Saving builds a diff of the requirements, questions and stories files plus the layout file; nothing is written until the user approves it in Preview. Writes then follow the steward rules (RIH-15). |
| RIH-37 | **Stale-write protection:** if a source file changed since load, show the conflict and offer *reload* or *keep my draft* (rebase), like Agent Builder. |
| RIH-38 | **Deep links:** a question opens in the Open Questions Board; a skill or agent opens in Agent Builder; a stack node shows its evidence file. |
| RIH-39 | **Approval gate on the board:** the *Requirements approval* gate node lists the ready requirements of the current wave; approving (person + date recorded) creates the task file and links the hand-off node to `orchestrate` (RIH-28–RIH-30). |
| RIH-40 | **Change view:** editing an existing requirement on the board creates a change request instead of saving (5.7); the ghost node, impact badges and *Analyse impact* / *Approve change* actions appear (4.7 change overlay). After merge, a `changed` node turns amber until its change-request task is done. |
| RIH-41 | **Cycle guard:** a `depends-on` link that would create a cycle is refused with an explanation (`G-CYCLE`). |
| RIH-42 | **UI preferences** (panel sizes, direction, filters) saved per user outside the repo, like Agent Builder's `ui-prefs.json`. |
| RIH-43 | **Canvas actions for Copilot** (same style as Agent Builder): `get_flow`, `add_requirement`, `connect_nodes`, `disconnect_nodes`, `run_checks`, `create_draft`, `approve_draft` (with `previewHash`); Phase 6 adds `analyse_impact` and `record_impact` (5.7). |

### 5.5 Approval and hand-off — Phase 4

| ID | Requirement |
|---|---|
| RIH-28 | Add a **Requirements approval** Human gate step before `orchestrate` in the Agent Builder flow. |
| RIH-29 | Only `ready` requirements can be approved; approval records who and when. |
| RIH-30 | Approval creates the task file (4.5) and moves the requirements to `in-progress`. |
| RIH-31 | `orchestrate` reads the task file instead of the whole conversation. |

### 5.6 Skill proposals from stack — Phase 5

| ID | Requirement |
|---|---|
| RIH-32 | For each `G-SKILL` gap, propose: extend an existing skill (preferred) or create a new one. |
| RIH-33 | Proposals are Agent Builder drafts (skill file + agent `skills:` link), reviewed through diff and a **Approve skill changes** Human gate. Agents never write skills directly. |
| RIH-34 | New skill only when no existing skill covers the stack and it will be reused. Keep skills short, repo-specific (conventions and commands). |
| RIH-35 | Show the whole-harness token change of each proposal before approval. |

### 5.7 Change impact analysis — Phase 6

A separate, read-only agent analyses the impact of a change **before** it is merged into the requirements file.

**New agent:** `requirement-impact-analyst` — tools `read`, `search` only (no `edit`, no `execute`); `user-invocable: false`; SDLC stage `plan`. Input: one change request file plus one *slice* name. Output: impact rows for that slice in the 4.8 format, each with evidence. It never edits requirements, questions, history or code.

**Execution path (single model).** A canvas extension cannot start Copilot agents. Responsibilities are therefore split as follows, and every requirement below follows this split:

| Who | Does |
|---|---|
| **Canvas** | Creates the change request, runs the deterministic graph impact (RIH-45), builds one *run request* per slice, shows slice status, receives results, merges them into the report and enforces the *Approve change* gate. |
| **Copilot (chat or CLI)** | Starts the `requirement-impact-analyst` subagent runs in parallel (one per slice) from the run request and posts each slice's rows back to the canvas with `record_impact`. |
| **`requirements-steward`** | Writes the merged latest version and history after approval (RIH-50). |

Triggers: the user clicks *Analyse impact* (the canvas shows the ready prompt with a **Copy** button and the instruction "send to Copilot"), or Copilot calls the canvas action `analyse_impact` itself and then runs the slices in the same turn. Either way the canvas never launches an agent; it only prepares, tracks and validates.

| ID | Requirement |
|---|---|
| RIH-44 | **Stage, don't overwrite:** any change to an existing requirement (canvas edit, steward cascade from an answered question, intake detecting an overlap with an existing ID) creates a change request with the field diff and the requirement's **base version**. The requirements file is unchanged until merge. New requirements (version 1) skip this flow. |
| RIH-45 | **Deterministic impact first:** code (not the model) walks the graph from the changed requirement — `depends-on` dependents (transitive), linked questions, stories, tasks, stack and skills — and pre-fills the impact table. This is cheap and always runs. |
| RIH-46 | **Parallel agent runs:** Copilot runs up to three independent `requirement-impact-analyst` subagents in parallel from the canvas run request (execution path above), one per slice: **requirements & questions** (conflicts, answers that no longer hold, new questions), **code & tests** (search for symbols, files and tests named in the requirement and its linked stories/tasks), **delivery** (in-progress tasks, stories, skills). Slices are independent, so they run in parallel; the results are merged into one report. |
| RIH-47 | **Bounded context:** each run gets the change request, the pre-filled rows for its slice and the IDs to fetch — not the whole specs or the conversation. Output only the rows, conflicts, new questions and a one-line risk. |
| RIH-48 | **Request and track from the canvas:** *Analyse impact* on a ghost node (or canvas action `analyse_impact`) runs the graph impact and returns one run request per slice (CR ID, slice, pre-filled rows, IDs to fetch, output format). Copilot launches the subagents; each returns its rows through canvas action `record_impact` (CR ID, slice, base version, rows). The canvas shows each slice as requested / done / failed / skipped; *Re-run slice* produces a new run request for that slice only. Results with a different base version are rejected (RIH-51). A failed slice does not block the others; the report shows which slices are missing. |
| RIH-49 | **Human gate — Approve change:** shows the field diff, impact table, conflicts, new questions and risk. Approve requires every slice done (or explicitly skipped with a reason). Approver, date and decision are recorded in the change request. |
| RIH-50 | **Merge by the steward only (RIH-15):** on approval, `requirements-steward` writes the latest version into the requirements file (`Version` +1, `Last change` = CR), appends the history entry (4.9), adds new open questions, marks affected `approved`/`in-progress`/`done` requirements `changed`, and creates change-request tasks for high-impact delivered work. |
| RIH-51 | **Stale guard:** if the requirement's version changed after analysis (another CR merged first), the CR becomes `stale` and must be re-analysed; merge is refused. Two open CRs on the same requirement are allowed but flagged. |
| RIH-52 | **Rejected changes** are logged in the history without a version bump; the ghost node is removed. |
| RIH-53 | **History view:** the Details panel has a **History** tab listing versions; selecting one shows the field diff and opens its change request. The board always shows the latest version only. |
| RIH-54 | **CI check:** `G-IMPACT` and `G-HISTORY` (4.4) catch requirement edits that bypassed this flow. |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| RIH-NFR-1 | **Token economy:** agents fetch requirement rows by ID (exact search), not whole documents. No vector store unless specs grow beyond what ID search handles. |
| RIH-NFR-2 | **Deterministic validation:** contract checks, gaps and readiness are computed in code, not by the model. |
| RIH-NFR-3 | **Traceability:** requirement → question → story → task → files → tests can be followed from the canvas. |
| RIH-NFR-4 | **Portability:** no repo-specific paths in code; everything from project config (4.6). Later packaged as a plugin. |
| RIH-NFR-5 | **Security:** no secret values in any file; `G-SECRET` check in CI. |
| RIH-NFR-6 | **Concurrency:** all writers use stale-file detection and atomic writes. |
| RIH-NFR-7 | **Backward compatibility:** existing `Open_Questions.md` and its board keep working without the new columns. |
| RIH-NFR-8 | **CI check:** a `validate` script (like Agent Builder's) runs contract, link and gap checks on pull requests. |
| RIH-NFR-9 | **Reuse, don't fork:** extract the Agent Builder board pieces (zoom/pan, drag-drop, typed links, minimap, auto-layout, popover forms, diff/stale-draft handling) into a shared module used by both canvases. |
| RIH-NFR-10 | **Scale:** the board stays usable with 300 requirement nodes (lane collapse, filters, minimap). |
| RIH-NFR-11 | **Least privilege for analysis:** impact analysis is read-only; only the steward writes, and only after the *Approve change* gate. |
| RIH-NFR-12 | **Append-only history:** history files are never rewritten; corrections are new entries. Token cost stays low because agents read one requirement's history by ID. |

## 7. Build plan

| Phase | Deliverable | Done when |
|---|---|---|
| 0 | Contract module + project config + validate script | Existing specs parse; link/gap report runs in CI. |
| 1 | `requirement-intake` skill | One requirement produces records, questions, stack evidence and gaps; re-run creates no duplicates. |
| 2 | Open Questions Board columns + steward cascade | Resolving a question updates requirements and may add follow-ups; readiness recomputed. |
| 3a | Shared board module + read-only Requirement Flow Canvas | Existing specs render as a vertical lane flow with typed links, gaps, Trace and readiness. |
| 3b | Editing on the board | Add requirement (wizard and chip), drag-to-connect, auto-map, save through diff with stale-write protection. |
| 4 | Approval gate + task file + `orchestrate` reads it | Approved requirement produces a task file consumed by `orchestrate`. |
| 5 | Skill proposals | `G-SKILL` gap yields an Agent Builder draft behind a human gate. |
| 6 | Change impact analysis | Editing an existing requirement creates a CR; graph impact + three parallel analyst runs produce one report; *Approve change* merges the latest version and appends history; `G-IMPACT`/`G-HISTORY` run in CI. (The deterministic graph part, RIH-45, can ship with Phase 2.) |

## 8. Open items for this initiative

| ID | Question | Recommended default | Status |
|---|---|---|---|
| RIH-Q1 | Keep requirements as Markdown tables, or move records to YAML/JSON with generated Markdown? | Markdown tables (reviewable, current format). | Open |
| RIH-Q2 | Task file in the repo (`.github/tasks/`) or in GitHub issues? | Repo file first; issue link optional. | Open |
| RIH-Q3 | One Requirement Canvas, or extend the Open Questions Board into a combined board? | Separate **Requirement Flow Canvas** (Agent Builder-style board) with deep links; questions also shown as nodes. | Proposed |
| RIH-Q4 | Who may approve requirements (role)? | Business owner or tech lead. | Open |
| RIH-Q5 | Package as a plugin for other repositories now or after Phase 3? | After Phase 3. | Open |
| RIH-Q6 | Store requirement dependencies in the requirement record (`Depends on`) or only in the layout file? | In the record, so agents and CI see them; layout file holds positions only. | Proposed |
| RIH-Q7 | Default lanes by **type** or by **delivery wave**? | By type, with a *Group by wave* toggle. | Open |
| RIH-Q8 | How are agent runs started, given a canvas cannot run Copilot agents? | Decided in 5.7 *Execution path*: the canvas prepares and tracks; Copilot launches the parallel subagents and posts results with `record_impact`. Revisit only if a direct agent API becomes available. | Proposed |
| RIH-Q9 | History: one file per requirement, or one change ledger for all? | One file per requirement (`specs/history/<ID>.md`) for cheap lookup by ID; change requests in `specs/changes/`. | Proposed |
| RIH-Q10 | Should small wording-only edits skip agent analysis? | Yes, if the deterministic graph shows no dependents and the approver ticks *wording only*; still versioned and logged. | Open |

## 9. Resume prompt (for a new session)

> Read `AGENTS.md` and `specs/Requirement_Intake_Harness.md`. Start Phase 0: create the shared requirements contract module, `.github/requirements-harness.json` and a validate script that parses the existing specs and reports links and gaps. Follow the `manage-harness` skill for any agent or skill change, and do not edit `docs/`.

## Document history

| Date | Change |
|---|---|
| 2026-12-30 | First draft from design discussion: intake skill, Requirement Canvas, Open Questions Board extensions, steward cascade, approval gate, skill proposals. |
| 2026-12-30 | Requirement Canvas redesigned as an Agent Builder-style **flow board**: node and typed-link model (4.7), vertical lanes by type, `Depends on` field, `G-CYCLE`/`G-ORPHAN` gaps, Add requirement wizard, drag-to-connect, Trace, save via diff (RIH-20–27, RIH-36–43), shared board module (RIH-NFR-9), Phase 3 split into 3a/3b, RIH-Q6/Q7. |
| 2026-12-30 | Added **change impact analysis**: change request staging and lifecycle, impact report (4.8), latest-only requirement with `Version`/`Last change` plus append-only per-requirement history (4.9), `requirement-impact-analyst` with three parallel read-only slices and an *Approve change* gate (RIH-44–54), `G-IMPACT`/`G-HISTORY`, RIH-NFR-11/12, Phase 6, RIH-Q8–Q10. Execution path settled in 5.7: the canvas prepares and tracks runs (`analyse_impact`, `record_impact`) and Copilot launches the parallel subagents. |
