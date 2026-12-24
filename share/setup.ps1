# Adds Hushpane to the "Share" window of Windows, or removes it again.
#
#   setup.ps1            adds it
#   setup.ps1 -Remove    removes it, with its certificate
#
# To add it, Windows has to trust the certificate of the Share package. Windows refuses the
# package (0x800B0109) when only one account trusts it, so the certificate goes into the list of
# the whole PC. Windows asks for administrator rights for that step, and only for that step.
# The secret key of the certificate was deleted after signing, so nothing else can ever be
# signed with it.
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$folder = Join-Path $env:LOCALAPPDATA 'Hushpane Share'
$file = Join-Path $PSScriptRoot 'Hushpane Share.cer'
$thumbprint = (Get-PfxCertificate -FilePath $file).Thumbprint
$trusted = "Cert:\LocalMachine\TrustedPeople\$thumbprint"

# certutil is part of Windows. Windows shows its name when it asks for administrator rights.
function Set-Trust([string]$words, [bool]$expected) {
  if ((Test-Path -LiteralPath $trusted) -eq $expected) { return }
  Start-Process -FilePath "$env:SystemRoot\System32\certutil.exe" -ArgumentList $words -Verb RunAs -WindowStyle Hidden -Wait
  if ((Test-Path -LiteralPath $trusted) -ne $expected) { throw 'Windows did not change its list of trusted certificates.' }
}

function Remove-Package {
  Get-AppxPackage -Name 'Hushpane.Share' | Remove-AppxPackage
  if (Test-Path -LiteralPath $folder) {
    Remove-Item -LiteralPath (Join-Path $folder 'Share.exe') -ErrorAction SilentlyContinue
    if (-not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder }
  }
}

function Remove-Share {
  Remove-Package
  Set-Trust "-delstore TrustedPeople $thumbprint" $false
}

if ($Remove) {
  Remove-Share
  Write-Output 'Hushpane is no longer in the Share window, and its certificate is gone.'
  return
}

if (-not (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'hushpane\Hushpane.exe'))) { throw 'Install Hushpane first.' }
Remove-Package
try {
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Share.exe') -Destination $folder -Force
  Set-Trust "-addstore TrustedPeople `"$file`"" $true
  Add-AppxPackage -Path (Join-Path $PSScriptRoot 'Hushpane Share.msix') -ExternalLocation $folder
} catch {
  $reason = $_
  try { Remove-Share } catch { Write-Warning 'The certificate is still trusted. Run setup.ps1 -Remove to take it away.' }
  throw $reason
}
Write-Output 'Done. Right-click a file, press Share, and choose Hushpane.'
