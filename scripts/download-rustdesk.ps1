$ErrorActionPreference = "Stop"
$OutDir = Join-Path (Split-Path -Parent $PSScriptRoot) "prebuilt_downloads"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Write-Host "Querying official RustDesk latest release from GitHub API..." -ForegroundColor Cyan
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/rustdesk/rustdesk/releases/latest" -Headers @{ "User-Agent" = "OmniDesk-Helper" }
Write-Host "Latest RustDesk release: $($release.tag_name)" -ForegroundColor Green

$winAsset = $release.assets | Where-Object { $_.name -match "x86_64\.exe$" } | Select-Object -First 1
$macArmAsset = $release.assets | Where-Object { $_.name -match "aarch64\.dmg$" } | Select-Object -First 1
$macIntelAsset = $release.assets | Where-Object { $_.name -match "x86_64\.dmg$" } | Select-Object -First 1
$linuxDebAsset = $release.assets | Where-Object { $_.name -match "x86_64\.deb$" } | Select-Object -First 1

if ($winAsset) {
  $dest = Join-Path $OutDir $winAsset.name
  Write-Host "Downloading Windows binary: $($winAsset.name) ..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri $winAsset.browser_download_url -OutFile $dest
  Write-Host "Saved to: $dest" -ForegroundColor Green
}

Write-Host ""
Write-Host "Send these official links to your friend:" -ForegroundColor Yellow
if ($macArmAsset) { Write-Host "  MacBook (M1/M2/M3/M4 Apple Silicon): $($macArmAsset.browser_download_url)" }
if ($macIntelAsset) { Write-Host "  MacBook (Intel):                    $($macIntelAsset.browser_download_url)" }
if ($linuxDebAsset) { Write-Host "  Ubuntu/Debian Linux (.deb):         $($linuxDebAsset.browser_download_url)" }
