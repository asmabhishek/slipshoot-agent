$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\backend')
New-Item -ItemType Directory -Force data | Out-Null
& .\.venv\Scripts\python.exe -m uvicorn salesagent.main:create_app --factory --reload --port 8000
