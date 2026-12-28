$ErrorActionPreference = 'Stop'
$backend = Join-Path $PSScriptRoot '..\backend'
Set-Location $backend

if (-not (Test-Path .venv)) { python -m venv .venv }
& .\.venv\Scripts\python.exe -m pip install --quiet --upgrade pip
& .\.venv\Scripts\python.exe -m pip install --quiet -e ".[dev,azure]"

if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host 'Created backend\.env from .env.example.' }

# Add any settings introduced since .env was created, then fill empty local test secrets.
$existing = Get-Content .env
foreach ($line in Get-Content .env.example) {
    if ($line -match '^(SALESAGENT_[A-Z_]+)=(.*)$' -and -not ($existing -match "^$($Matches[1])=")) {
        Add-Content .env $line
        Write-Host "Added $($Matches[1]) to backend\.env."
    }
}
$lines = Get-Content .env
foreach ($key in 'SALESAGENT_SIMULATOR_WEBHOOK_SECRET', 'SALESAGENT_SIMULATOR_VERIFY_TOKEN', 'SALESAGENT_SIMULATOR_ACCESS_TOKEN') {
    if ($lines -match "^$key=\s*$") {
        $bytes = New-Object byte[] 32
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $lines = $lines -replace "^$key=\s*$", "$key=$([Convert]::ToBase64String($bytes))"
        Write-Host "Generated a random local value for $key."
    }
}
[System.IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), $lines)
# Local sign-in (PROD-07): create a first admin with a random temporary password, changed at first sign-in.
if (($lines -match '^SALESAGENT_ENV=local\s*$') -and ($lines -match '^SALESAGENT_BOOTSTRAP_ADMIN_USERNAME=\s*$') -and ($lines -match '^SALESAGENT_BOOTSTRAP_ADMIN_PASSWORD=\s*$')) {
    $alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
    $bytes = New-Object byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $password = -join ($bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
    $lines = $lines -replace '^SALESAGENT_BOOTSTRAP_ADMIN_USERNAME=\s*$', 'SALESAGENT_BOOTSTRAP_ADMIN_USERNAME=localadmin'
    $lines = $lines -replace '^SALESAGENT_BOOTSTRAP_ADMIN_PASSWORD=\s*$', "SALESAGENT_BOOTSTRAP_ADMIN_PASSWORD=$password"
    [System.IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), $lines)
    Write-Host "Local portal sign-in: username 'localadmin', temporary password in backend\.env (SALESAGENT_BOOTSTRAP_ADMIN_PASSWORD). You choose a new one at first sign-in." -ForegroundColor Cyan
}
if ($lines -match '^SALESAGENT_OUTBOUND_ENABLED=false') {
    Write-Host 'Note: SALESAGENT_OUTBOUND_ENABLED=false, so the agent will not reply. Set it to true for local simulator use.' -ForegroundColor Yellow
}
Write-Host 'Setup complete. Run scripts\check.ps1 to verify, scripts\run.ps1 and scripts\simulator.ps1 to start the API and simulator.'
