#Requires -Version 5.1
<#
.SYNOPSIS
  Creates the Key Vault secrets the Azure dev API needs for built-in staff sign-in (PROD-07).

.DESCRIPTION
  Idempotent. Ensures these secrets exist in the resource group's Key Vault:
    - staff-login-private-key: RSA 3072 private key (PEM) that decrypts sealed sign-in envelopes.
      Every API replica shares it, so a challenge from one replica can be answered on another.
    - staff-bootstrap-admin-password: temporary password of the first admin, created by the API
      only while no staff account exists. The admin must change it at first sign-in.
  Secret values never appear on screen or in arguments; they pass through temporary files.
  Deploy infra/dev/main.bicep afterwards; it reads both secrets through the API identity.

.EXAMPLE
  .\scripts\setup-staff-login-dev.ps1
  .\scripts\setup-staff-login-dev.ps1 -RotateLoginKey
#>
[CmdletBinding()]
param(
    [string]$ResourceGroup = 'rg-salesagent-dev',
    [string]$LoginKeySecretName = 'staff-login-private-key',
    [string]$BootstrapPasswordSecretName = 'staff-bootstrap-admin-password',
    [switch]$RotateLoginKey,
    [switch]$RotateBootstrapPassword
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

function Set-SecretFromFile([string]$Vault, [string]$Name, [string]$Path) {
    Invoke-Az keyvault secret set --vault-name $Vault -n $Name --file $Path --encoding utf-8 --query id -o tsv | Out-Null
}

$keyVaultName = Invoke-Az keyvault list -g $ResourceGroup --query '[0].name' -o tsv
if (-not $keyVaultName) { throw "No Key Vault in $ResourceGroup" }
Write-Host "Key Vault: $keyVaultName"
$existing = @(Invoke-Az keyvault secret list --vault-name $keyVaultName --query '[].name' -o tsv)

if ($RotateLoginKey -or $existing -notcontains $LoginKeySecretName) {
    Write-Host "Generating a new RSA 3072 sign-in key into '$LoginKeySecretName'"
    $file = New-TemporaryFile
    try {
        $script = @'
import sys
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
open(sys.argv[1], "wb").write(pem)
'@
        $script | & $python - $file.FullName
        if ($LASTEXITCODE -ne 0) { throw 'Generating the sign-in key failed' }
        Set-SecretFromFile $keyVaultName $LoginKeySecretName $file.FullName
    } finally {
        Remove-Item $file -Force
    }
    if ($RotateLoginKey) { Write-Host 'Restart the API revision so it loads the new key.' }
} else {
    Write-Host "Secret '$LoginKeySecretName' already exists (use -RotateLoginKey to replace it)"
}

if ($RotateBootstrapPassword -or $existing -notcontains $BootstrapPasswordSecretName) {
    Write-Host "Generating a temporary bootstrap admin password into '$BootstrapPasswordSecretName'"
    $file = New-TemporaryFile
    try {
        $script = @'
import secrets, string, sys
alphabet = string.ascii_letters + string.digits
open(sys.argv[1], "w", encoding="utf-8").write("-".join("".join(secrets.choice(alphabet) for _ in range(6)) for _ in range(4)))
'@
        $script | & $python - $file.FullName
        if ($LASTEXITCODE -ne 0) { throw 'Generating the bootstrap password failed' }
        Set-SecretFromFile $keyVaultName $BootstrapPasswordSecretName $file.FullName
    } finally {
        Remove-Item $file -Force
    }
} else {
    Write-Host "Secret '$BootstrapPasswordSecretName' already exists (use -RotateBootstrapPassword to replace it)"
}

Write-Host ''
Write-Host 'Done. The bootstrap password is used only while no staff account exists. Read it with:'
Write-Host "  az keyvault secret show --vault-name $keyVaultName -n $BootstrapPasswordSecretName --query value -o tsv"
