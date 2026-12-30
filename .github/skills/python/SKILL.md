---
name: python
description: Python coding conventions for this repo (FastAPI backend, typing, ruff, mypy, pytest). Use when writing or reviewing Python code.
user-invocable: true
disable-model-invocation: false
metadata:
  sdlc-stages: build
---

# Python

Conventions for Python changes in this repository (`backend/`, Python 3.14, FastAPI, SQLite/PostgreSQL).

## When to use

- Writing or changing code under `backend/src/salesagent/` or `backend/tests/`.
- Reviewing a Python diff.

## Rules

1. Respect the import-linter layers in `backend/pyproject.toml`; shared rules live in their owning domain module.
2. Full type hints; code must pass strict `mypy`.
3. Never edit a released baseline `SCHEMA`; add a numbered `Migration`.
4. The LLM extracts intent only; replies, prices and order confirmation stay deterministic Python.
5. Add focused pytest cases for new or fixed behaviour in the existing test file for that feature.

## Verify

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest --tb=short
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\ruff.exe check src tests
.\.venv\Scripts\lint-imports.exe
```
