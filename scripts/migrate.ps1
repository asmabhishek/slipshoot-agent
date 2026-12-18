$ErrorActionPreference = 'Stop'
# Shows which database changes (migrations) are applied, or applies pending ones.
#   scripts\migrate.ps1            show status
#   scripts\migrate.ps1 migrate    apply anything pending (a backup is taken first)
# The API also applies pending migrations automatically when it starts.
Set-Location (Join-Path $PSScriptRoot '..\backend')
& .\.venv\Scripts\python.exe -m salesagent.cli @args
exit $LASTEXITCODE
