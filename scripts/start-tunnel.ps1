param(
  [int]$Port = 3080
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "Starting OmniDesk Signaling & Web Server on http://localhost:$Port ..." -ForegroundColor Cyan
$serverJob = Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory (Join-Path $RepoRoot "server") -PassThru -NoNewWindow

Start-Sleep -Seconds 2

$cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cloudflared) {
  Write-Host ""
  Write-Host "cloudflared is not installed yet." -ForegroundColor Yellow
  Write-Host "Install it for free (no account needed) with:" -ForegroundColor Yellow
  Write-Host "  winget install Cloudflare.cloudflared" -ForegroundColor White
  Write-Host "Then re-run this script to get a public https://...trycloudflare.com URL!" -ForegroundColor Yellow
  Write-Host "Meanwhile, local server is running at http://localhost:$Port" -ForegroundColor Green
  Wait-Process -Id $serverJob.Id
  exit 0
}

Write-Host ""
Write-Host "Opening free Cloudflare Quick Tunnel (copy the https://...trycloudflare.com URL below)..." -ForegroundColor Green
try {
  & cloudflared tunnel --url "http://localhost:$Port"
} finally {
  if ($serverJob -and -not $serverJob.HasExited) {
    Stop-Process -Id $serverJob.Id -Force -ErrorAction SilentlyContinue
  }
}
