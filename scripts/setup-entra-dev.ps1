#Requires -Version 5.1
<#
.SYNOPSIS
  Creates or updates the Entra ID app registration that secures the Azure dev staff portal and API.

.DESCRIPTION
  Idempotent. Ensures the "Sales Agent Portal (dev)" app registration exists with:
    - identifier URI api://salesagent-portal-api and a delegated scope user_impersonation
      (pre-authorized for itself, so Easy Auth can request it without a consent prompt)
    - App Roles Admin, Manager and Sales (mapped by backend/src/salesagent/api/auth.py)
    - v2 access tokens (aud = client ID, iss = https://login.microsoftonline.com/<tenant>/v2.0)
    - the Easy Auth redirect URI of the portal Container App
  Assigns App Roles to users, stores a client secret in Key Vault for Easy Auth and prints the
  client ID to pass to infra/dev/main.bicep as portalAuthClientId.

.EXAMPLE
  .\scripts\setup-entra-dev.ps1 -RoleAssignments @{ 'me' = 'Admin'; 'someone@assetmark.com' = 'Sales' }
#>
[CmdletBinding()]
param(
    [string]$ResourceGroup = 'rg-salesagent-dev',
    [string]$PortalAppName = 'ca-salesagent-portal',
    [string]$DisplayName = 'Sales Agent Portal (dev)',
    [string]$IdentifierUri = 'api://salesagent-portal-api',
    [string]$SecretName = 'portal-auth-client-secret',
    # UPN (or 'me' for the signed-in az user) => Admin | Manager | Sales
    [hashtable]$RoleAssignments = @{ 'me' = 'Admin' },
    [switch]$RotateSecret
)

$ErrorActionPreference = 'Stop'
$graph = 'https://graph.microsoft.com/v1.0'

function Invoke-Az {
    $output = & az @args
    # Never echo arguments: some calls carry credentials.
    if ($LASTEXITCODE -ne 0) { throw "az $($args[0]) $($args[1]) failed (exit $LASTEXITCODE)" }
    return $output
}

function Invoke-Graph([string]$Method, [string]$Url, $Body = $null) {
    $azArgs = @('rest', '--method', $Method, '--url', $Url)
    $tmp = $null
    if ($null -ne $Body) {
        $tmp = New-TemporaryFile
        ($Body | ConvertTo-Json -Depth 10) | Set-Content -Path $tmp -Encoding utf8
        $azArgs += @('--body', "@$tmp", '--headers', 'Content-Type=application/json')
    }
    try {
        $raw = Invoke-Az @azArgs
    } finally {
        if ($tmp) { Remove-Item $tmp -Force }
    }
    if ($raw) { return ($raw -join "`n") | ConvertFrom-Json }
}

# Stable role/scope IDs keep re-runs from duplicating or orphaning assignments.
$roleIds = @{
    Admin   = '6a1f3c1e-5b0e-4a7e-9d3c-1a2b3c4d5e01'
    Manager = '6a1f3c1e-5b0e-4a7e-9d3c-1a2b3c4d5e02'
    Sales   = '6a1f3c1e-5b0e-4a7e-9d3c-1a2b3c4d5e03'
}
$scopeId = '6a1f3c1e-5b0e-4a7e-9d3c-1a2b3c4d5e10'

$portalFqdn = Invoke-Az containerapp show -g $ResourceGroup -n $PortalAppName --query 'properties.configuration.ingress.fqdn' -o tsv
$redirectUri = "https://$portalFqdn/.auth/login/aad/callback"
$keyVaultName = Invoke-Az keyvault list -g $ResourceGroup --query '[0].name' -o tsv
Write-Host "Portal:    https://$portalFqdn"
Write-Host "Key Vault: $keyVaultName"

$app = (Invoke-Az ad app list --identifier-uri $IdentifierUri --query '[0].{id:id,appId:appId}' -o json) -join "`n" | ConvertFrom-Json
if (-not $app) {
    Write-Host "Creating app registration '$DisplayName'"
    $app = Invoke-Graph POST "$graph/applications" @{
        displayName    = $DisplayName
        signInAudience = 'AzureADMyOrg'
    }
}
$appId = $app.appId
Write-Host "App (client) ID: $appId"

$appRoles = foreach ($name in 'Admin', 'Manager', 'Sales') {
    @{
        id                 = $roleIds[$name]
        allowedMemberTypes = @('User')
        displayName        = $name
        description        = "Sales Agent $name"
        value              = $name
        isEnabled          = $true
    }
}
Invoke-Graph PATCH "$graph/applications/$($app.id)" @{
    identifierUris = @($IdentifierUri)
    appRoles       = $appRoles
    web            = @{
        redirectUris          = @($redirectUri)
        implicitGrantSettings = @{ enableIdTokenIssuance = $true; enableAccessTokenIssuance = $false }
    }
    api            = @{
        requestedAccessTokenVersion = 2
        oauth2PermissionScopes      = @(@{
                id                      = $scopeId
                value                   = 'user_impersonation'
                type                    = 'User'
                isEnabled               = $true
                adminConsentDisplayName = 'Access the Sales Agent staff API'
                adminConsentDescription = 'Allows the portal to call the Sales Agent staff API as the signed-in user.'
                userConsentDisplayName  = 'Access the Sales Agent staff API'
                userConsentDescription  = 'Allows the portal to call the Sales Agent staff API as you.'
            })
    }
} | Out-Null
# Pre-authorization must reference an already-existing scope, so it is a second PATCH.
Invoke-Graph PATCH "$graph/applications/$($app.id)" @{
    api = @{
        preAuthorizedApplications = @(@{ appId = $appId; delegatedPermissionIds = @($scopeId) })
    }
} | Out-Null

$sp = (Invoke-Az ad sp list --spn $appId --query '[0].{id:id}' -o json) -join "`n" | ConvertFrom-Json
if (-not $sp) {
    Write-Host 'Creating service principal'
    $sp = Invoke-Graph POST "$graph/servicePrincipals" @{ appId = $appId }
}

$existing = (Invoke-Graph GET "$graph/servicePrincipals/$($sp.id)/appRoleAssignedTo").value
foreach ($entry in $RoleAssignments.GetEnumerator()) {
    $role = (Get-Culture).TextInfo.ToTitleCase($entry.Value.ToLower())
    if (-not $roleIds.ContainsKey($role)) { throw "Unknown role '$($entry.Value)' (use Admin, Manager or Sales)" }
    $userId = if ($entry.Key -eq 'me') {
        Invoke-Az ad signed-in-user show --query id -o tsv
    } else {
        Invoke-Az ad user show --id $entry.Key --query id -o tsv
    }
    if ($existing | Where-Object { $_.principalId -eq $userId -and $_.appRoleId -eq $roleIds[$role] }) {
        Write-Host "Role $role already assigned to $($entry.Key)"
        continue
    }
    Invoke-Graph POST "$graph/servicePrincipals/$($sp.id)/appRoleAssignedTo" @{
        principalId = $userId
        resourceId  = $sp.id
        appRoleId   = $roleIds[$role]
    } | Out-Null
    Write-Host "Assigned role $role to $($entry.Key)"
}

$secretExists = @(Invoke-Az keyvault secret list --vault-name $keyVaultName --query '[].name' -o tsv) -contains $SecretName
if ($RotateSecret -or -not $secretExists) {
    Write-Host 'Creating client secret for Easy Auth and storing it in Key Vault'
    $credentialName = 'container-apps-easy-auth'
    $expires = (Get-Date).ToUniversalTime().AddYears(1)
    $credential = Invoke-Graph POST "$graph/applications/$($app.id)/addPassword" @{
        passwordCredential = @{ displayName = $credentialName; endDateTime = $expires.ToString('o') }
    }
    $secretFile = New-TemporaryFile
    try {
        [IO.File]::WriteAllText($secretFile, $credential.secretText)
        Invoke-Az keyvault secret set --vault-name $keyVaultName -n $SecretName --file $secretFile --encoding utf-8 --expires $expires.ToString('yyyy-MM-ddTHH:mm:ssZ') --query id -o tsv | Out-Null
    } finally {
        Remove-Item $secretFile -Force
    }
    # Revoke older Easy Auth secrets so only the one in Key Vault stays valid.
    $stale = (Invoke-Graph GET "$graph/applications/$($app.id)?`$select=passwordCredentials").passwordCredentials |
        Where-Object { $_.displayName -eq $credentialName -and $_.keyId -ne $credential.keyId }
    foreach ($old in $stale) {
        Invoke-Graph POST "$graph/applications/$($app.id)/removePassword" @{ keyId = $old.keyId } | Out-Null
        Write-Host "Revoked older client secret $($old.keyId)"
    }
} else {
    Write-Host "Key Vault secret '$SecretName' already exists (use -RotateSecret to replace it)"
}

Write-Host ''
Write-Host "Done. Deploy infra/dev/main.bicep with portalAuthClientId=$appId"
Write-Output $appId
