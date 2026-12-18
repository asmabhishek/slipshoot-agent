$ErrorActionPreference = 'Stop'
# Starts the channel simulator wired to the local backend: same secrets, webhook pre-filled.
$envFile = Join-Path $PSScriptRoot '..\backend\.env'
if (-not (Test-Path $envFile)) { throw 'backend\.env not found. Run scripts\setup.ps1 first.' }

function Get-Setting($name) {
    $line = Get-Content $envFile | Where-Object { $_ -match "^$name=" } | Select-Object -First 1
    if (-not $line) { throw "$name is missing from backend\.env. Run scripts\setup.ps1." }
    $value = ($line -split '=', 2)[1].Trim()
    if (-not $value) { throw "$name is empty in backend\.env. Run scripts\setup.ps1." }
    $value
}

$backendPort = if ($env:BACKEND_PORT) { $env:BACKEND_PORT } else { '8000' }
$env:SIM_WEBHOOK_URL = "http://127.0.0.1:$backendPort/webhooks/whatsapp"
$env:SIM_APP_SECRET = Get-Setting 'SALESAGENT_SIMULATOR_WEBHOOK_SECRET'
$env:SIM_VERIFY_TOKEN = Get-Setting 'SALESAGENT_SIMULATOR_VERIFY_TOKEN'
$env:SIM_ACCESS_TOKEN = Get-Setting 'SALESAGENT_SIMULATOR_ACCESS_TOKEN'
$env:SIM_AUTO_STATUS = '1'
# Approved templates come from the backend's own list, so both sides always agree.
$templates = (Get-Content (Join-Path $PSScriptRoot '..\backend\catalogue\templates.json') -Raw -Encoding utf8 |
    ConvertFrom-Json).templates | Where-Object { $_.status -eq 'approved' } |
    ForEach-Object { "$($_.name)/$($_.language)" }
$env:SIM_TEMPLATES = (@('hello_world/en_US') + $templates) -join ' '

Set-Location (Join-Path $PSScriptRoot '..\simulator')
if (-not (Test-Path node_modules)) { npm ci }
npm run build
node dist/index.js
