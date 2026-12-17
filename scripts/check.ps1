$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\backend')
$py = '.\.venv\Scripts\python.exe'
$failed = $false

function Step($name, [scriptblock]$cmd) {
    Write-Host "== $name"
    & $cmd
    if ($LASTEXITCODE -ne 0) { $script:failed = $true; Write-Host "FAILED: $name" -ForegroundColor Red }
}

Step 'ruff format check' { & $py -m ruff format --check src tests }
Step 'ruff lint'         { & $py -m ruff check src tests }
Step 'mypy'              { & $py -m mypy }
Step 'import boundaries' { & '.\.venv\Scripts\lint-imports.exe' }
Step 'pytest'            { & $py -m pytest }

if ($failed) { exit 1 }
Write-Host 'All checks passed.' -ForegroundColor Green
