---
name: manage-harness
description: Create or edit Copilot custom agents and skills in this repo (model, skills, tools, user invocation, AI SDLC tags) and keep the AGENTS.md roster in sync. Use when asked to add, change, tag or review an agent or skill, especially without the Agent Builder canvas (for example as the Copilot coding agent).
user-invocable: false
disable-model-invocation: false
metadata:
  sdlc-stages: build,monitor
---

# Manage the agent harness

This skill is the text version of the **Agent Builder** canvas (`.github/extensions/agent-builder/`). Both follow the same contract in [contract.mjs](../../extensions/agent-builder/contract.mjs). Files written by the canvas or by hand must look identical.

If the canvas is available (local VS Code or Copilot CLI), prefer it: open the **Agent Builder** canvas and use `create_draft`, `update_draft`, `edit_item` and `approve_draft`, or `get_flow`, `connect_nodes` and `disconnect_nodes` to wire agents (node ids `agent:<name>`, `skill:<name>`). The canvas shows a diff of every file before it writes. Approve only after the user has reviewed it, and pass the draft's `previewHash` so a stale preview is rejected. Otherwise edit the files directly as described below.

`.github/extensions/agent-builder/flow-layout.json` is the Canvas model. It holds board positions and `delegations` (agent → intended subagents). Change it through the canvas, not by hand.

## Where files live

| Item | Path | Name rule |
|---|---|---|
| Agent | `.github/agents/<name>.agent.md` | `<name>` equals the `name` field |
| Skill | `.github/skills/<name>/SKILL.md` | Folder name equals the `name` field |

`name`: 1-64 characters, lowercase letters, digits and single hyphens (for example `release-notes-writer`). Do not rename existing items; create a new one instead.

## Frontmatter contract

Files target the **VS Code GitHub Copilot** harness. Only use these keys. Keep any other supported existing keys (for example `target`, `license`) unchanged and in place. The canvas drops keys that harness does not support (`agents`, `handoffs`, `infer`, `advancedOptions`, and `argument-hint` on agents).

**Agent**

```yaml
---
name: release-notes-writer
description: Writes release notes from merged PRs. Use when preparing a release.
model: claude-sonnet-5            # optional; one id, or a list ["a", "b"] for fallbacks
tools: ["read", "search", "edit"] # optional; omit for all tools
skills: ["manage-harness"]        # optional; skills loaded into this agent
user-invocable: true              # shown in the agent picker; false = specialist used only via delegation
disable-model-invocation: false   # false = other agents may call it as a subagent
metadata:
  sdlc-stages: deploy,monitor     # AI SDLC tags, comma-separated
---
```

**Skill**

```yaml
---
name: triage-bug
description: What it does and when to use it (max 1024 characters).
user-invocable: true              # shown as a / slash command
disable-model-invocation: false   # false = Copilot may auto-load it when relevant
metadata:
  sdlc-stages: test
---
```

- Always write `user-invocable` and `disable-model-invocation` explicitly.
- Tool aliases: `read`, `search`, `edit`, `execute`, `agent`, `web`, `todo` (MCP tools as `server/tool` or `server/*`). The canvas maps compatible names, for example `powershell` → `execute` and the Local-only `agent/runSubagent` → `agent`. Any other name is an error.
- Model ids: pick from [models.json](../../extensions/agent-builder/models.json) unless the user names another id.
- AI SDLC stage ids: `plan` (Plan), `design` (Design), `build` (Build), `test` (Test & Evaluate), `deploy` (Deploy), `monitor` (Monitor & Improve). Tag at least one.
- Agent instructions body: at most 30,000 characters. Never set both `user-invocable: false` and `disable-model-invocation: true`, because then nothing can run it.
- Never write `agents:` frontmatter. Copilot has no subagent allowlist, so it cannot enforce which agents get called. Record intended delegations in the Canvas model (`delegations` in `flow-layout.json`). The canvas then appends a generated `## Delegation` guidance section to the agent body, between `<!-- agent-builder:delegation:start/end -->` markers. Do not edit that section by hand.
- Each delegate must be an existing agent other than the agent itself. When `tools` is a list, include `agent`. To hide a specialist from the picker, set `user-invocable: false` and keep `disable-model-invocation: false` so other agents can still delegate to it.
- A description should say what the agent or skill does, followed by "Use when ...". Copilot relies on it to pick and delegate.

## Body

- Agent: role, "read `AGENTS.md` first", how to work, expected output, boundaries. Keep shared repo rules in `AGENTS.md`, not in each agent.
- Skill: when to use, numbered steps, expected output.

## After every change

1. Regenerate the roster and validate:

   ```powershell
   node .github/extensions/agent-builder/validate.mjs --write-roster
   node .github/extensions/agent-builder/validate.mjs
   ```

2. The second command must report `0 error(s)`. Fix any warnings that apply to your change.
3. Never edit the section between `<!-- harness-roster:start -->` and `<!-- harness-roster:end -->` in `AGENTS.md` by hand.
4. Commit the agent/skill file together with the updated `AGENTS.md`. The `Harness check` workflow runs the same validation on the PR.

## Token cost

Each file costs about 1 token per 4 characters. `AGENTS.md` and every auto-loadable skill description are loaded for every agent, so keep the roster rows, descriptions and agent bodies short. `validate.mjs` prints the always-loaded base and whole-harness totals.
