# Shows whether Azure CLI (az) and Azure Developer CLI (azd) are installed and signed in, and which
# subscription is active. Changes nothing unless you pass -Subscription (switches the az default).
#
#   scripts\azure-status.ps1
#   scripts\azure-status.ps1 -Subscription "Visual Studio Enterprise Subscription"
#
# Sign-in is always done by you: it opens a browser and this script never starts it.
param([string]$Subscription)
$ErrorActionPreference = 'Continue'

# A terminal opened before azd was installed does not have it on PATH yet.
$azdDir = Join-Path $env:LOCALAPPDATA 'Programs\Azure Dev CLI'
if (-not (Get-Command azd -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $azdDir 'azd.exe'))) {
    $env:Path = "$azdDir;$env:Path"
}

$ok = $true
function Report($state, $text) {
    $color = @{ OK = 'Green'; FIX = 'Yellow'; MISSING = 'Red' }[$state]
    Write-Host ("[{0}] {1}" -f $state, $text) -ForegroundColor $color
    if ($state -ne 'OK') { $script:ok = $false }
}

if (-not (Get-Command az -ErrorAction SilentlyContinue)) {
    Report 'MISSING' 'Azure CLI. Install: winget install Microsoft.AzureCLI'
} else {
    if ($Subscription) { az account set --subscription $Subscription 2>$null | Out-Null }
    $account = az account show --query "{name:name,id:id,user:user.name}" -o json 2>$null | ConvertFrom-Json
    if ($account) {
        Report 'OK' "az signed in as $($account.user); subscription '$($account.name)' ($($account.id))"
    } else {
        Report 'FIX' 'az is not signed in. Run: az login'
    }
}

if (-not (Get-Command azd -ErrorAction SilentlyContinue)) {
    Report 'MISSING' 'Azure Developer CLI. Install: winget install Microsoft.Azd'
} else {
    $status = azd auth login --check-status 2>&1 | Out-String
    if ($status -match 'Logged in') {
        Report 'OK' ('azd ' + $status.Trim())
    } else {
        Report 'FIX' 'azd is not signed in. Run: azd auth login   (add --tenant-id <id> for a work tenant)'
    }
}

if ($ok) { Write-Host 'Azure tooling is ready.' -ForegroundColor Green } else { exit 1 }
