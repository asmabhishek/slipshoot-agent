$ErrorActionPreference = 'Stop'
# Sends a few synthetic test messages to Azure OpenAI using the settings in backend\.env.
Set-Location (Join-Path $PSScriptRoot '..\backend')
& .\.venv\Scripts\python.exe -X utf8 -m salesagent.llm_gateway.check
exit $LASTEXITCODE
