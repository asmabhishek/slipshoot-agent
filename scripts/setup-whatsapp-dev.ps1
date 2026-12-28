#Requires -Version 5.1
<#
.SYNOPSIS
  Creates the Key Vault secrets the Azure dev API needs for the WhatsApp webhook (PROD-08).

.DESCRIPTION
  Idempotent. Ensures these secrets exist in the resource group's Key Vault:
    - whatsapp-app-secret: the Meta app secret that signs webhook payloads (X-Hub-Signature-256).
    - whatsapp-verify-token: the token Meta echoes when the webhook subscription is verified.
  While no Meta app is connected, each is a random placeholder: the webhook is live but nobody can
  produce a valid signature. When connecting the real WhatsApp Business number, run with
  -SetAppSecret / -SetVerifyToken and enter the values at the prompt (they never appear on screen
  or in arguments), then restart the API revision.
  The sender's client certificate (mTLS) is checked against infra/dev/certs/*.pem, not here.

.EXAMPLE
  .\scripts\setup-whatsapp-dev.ps1
  .\scripts\setup-whatsapp-dev.ps1 -SetAppSecret
#>
[CmdletBinding()]
param(
    [string]$ResourceGroup = 'rg-salesagent-dev',
    [string]$AppSecretName = 'whatsapp-app-secret',
    [string]$VerifyTokenName = 'whatsapp-verify-token',
    [switch]$SetAppSecret,
    [switch]$SetVerifyToken
)

$ErrorActionPreference = 'Stop'
$python = Join-Path $PSScriptRoot '..\backend\.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw "Run scripts\setup.ps1 first (missing $python)" }

function Invoke-Az {
    $output = & az @args
    # Never echo arguments: some calls carry credentials.
    if ($LASTEXITCODE -ne 0) { throw "az $($args[0]) $($args[1]) failed (exit $LASTEXITCODE)" }
    return $output
}

function Set-Secret([string]$Vault, [string]$Name, [bool]$Prompt) {
    $file = New-TemporaryFile
    try {
        if ($Prompt) {
            $secure = Read-Host "Value for '$Name'" -AsSecureString
            $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
                [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
            if (-not $plain) { throw "No value entered for '$Name'" }
            [IO.File]::WriteAllText($file.FullName, $plain)
        } else {
            'import secrets, sys; open(sys.argv[1], "w").write(secrets.token_urlsafe(32))' |
                & $python - $file.FullName
            if ($LASTEXITCODE -ne 0) { throw "Generating '$Name' failed" }
        }
        Invoke-Az keyvault secret set --vault-name $Vault -n $Name --file $file.FullName --encoding utf-8 --query id -o tsv | Out-Null
    } finally {
        Remove-Item $file -Force
    }
}

$keyVaultName = Invoke-Az keyvault list -g $ResourceGroup --query '[0].name' -o tsv
if (-not $keyVaultName) { throw "No Key Vault in $ResourceGroup" }
Write-Host "Key Vault: $keyVaultName"
$existing = @(Invoke-Az keyvault secret list --vault-name $keyVaultName --query '[].name' -o tsv)

foreach ($item in @(@($AppSecretName, $SetAppSecret), @($VerifyTokenName, $SetVerifyToken))) {
    $name, $set = $item
    if ($set) {
        Set-Secret $keyVaultName $name $true
        Write-Host "Updated '$name'. Restart the API revision so it loads the new value."
    } elseif ($existing -notcontains $name) {
        Set-Secret $keyVaultName $name $false
        Write-Host "Created a random placeholder for '$name'"
    } else {
        Write-Host "Secret '$name' already exists (use -SetAppSecret / -SetVerifyToken to replace it)"
    }
}
