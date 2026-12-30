---
name: code-review
description: "Code review checklist for Python and TypeScript changes in this repo: correctness, module layering, tests, typing and lint. Use when reviewing a diff produced by the coding agent."
user-invocable: true
disable-model-invocation: false
metadata:
  sdlc-stages: test
---

# Code review

Checklist for reviewing Python and TypeScript changes produced by `coding-agent`.

## When to use

- A change is ready and needs review before it is handed back to `orchestrate`.

## Steps

1. Read the diff and the task it claims to solve; confirm it solves the whole task.
2. Apply the `python` or `typescript` skill rules for each changed file.
3. Check correctness, edge cases, error handling and security (no secrets, safe input handling).
4. Check module boundaries (import-linter layers, adapters only via dispatcher) and that `AGENTS.md` is updated for new features.
5. Run the verification commands from the language skill; report failures verbatim.

## Output

- Verdict: approve or request changes.
- Findings ordered by severity, each with file, line and a suggested fix.
- Only report real bugs and risks; skip style nits.
