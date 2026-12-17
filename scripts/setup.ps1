$ErrorActionPreference = 'Stop'
$backend = Join-Path $PSScriptRoot '..\backend'
Set-Location $backend

if (-not (Test-Path .venv)) { python -m venv .venv }
& .\.venv\Scripts\python.exe -m pip install --quiet --upgrade pip
& .\.venv\Scripts\python.exe -m pip install --quiet -e ".[dev]"

if (-not (Test-Path .env)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = [Convert]::ToBase64String($bytes)
    (Get-Content .env.example) -replace '^SALESAGENT_SIMULATOR_WEBHOOK_SECRET=.*$', "SALESAGENT_SIMULATOR_WEBHOOK_SECRET=$secret" |
        Set-Content .env -Encoding utf8
    Write-Host 'Created backend\.env with a random local simulator secret.'
}
Write-Host 'Setup complete. Run scripts\check.ps1 to verify, scripts\run.ps1 to start the API.'
