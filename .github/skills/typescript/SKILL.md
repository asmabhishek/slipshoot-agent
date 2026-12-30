---
name: typescript
description: TypeScript coding conventions for this repo (simulator, Next.js portal, npm typecheck and tests). Use when writing or reviewing TypeScript code.
user-invocable: true
disable-model-invocation: false
metadata:
  sdlc-stages: build
---

# TypeScript

Conventions for TypeScript changes in this repository (`simulator/` and `portal/`).

## When to use

- Writing or changing code under `simulator/src`, `simulator/public` or `portal/`.
- Reviewing a TypeScript or JavaScript diff.

## Rules

1. Keep the simulator's `#salesPhone` faithful to real WhatsApp; inspector controls live in the middle rail.
2. Strict typing; no `any` without a reason in a comment.
3. Do not add dependencies or build tooling unless the task requires it.
4. Portal calls go through `portal/lib/api.ts` and the backend proxy route.

## Verify

```powershell
Set-Location simulator; npm run build; npm test
Set-Location ..\portal; npm run typecheck; npm run build
```
