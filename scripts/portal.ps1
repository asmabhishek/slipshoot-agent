$ErrorActionPreference = 'Stop'
# Starts the read-only portal on http://127.0.0.1:3000. It proxies to the local backend
# (BACKEND_URL, default http://127.0.0.1:8000), so start scripts\run.ps1 first.
Set-Location (Join-Path $PSScriptRoot '..\portal')
$env:NEXT_TELEMETRY_DISABLED = '1'  # nothing is sent to third parties
if (-not (Test-Path node_modules)) { npm ci }
npm run dev
