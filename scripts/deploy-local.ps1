param(
  [switch]$SkipBuild,
  [switch]$SkipRestart,
  [switch]$SkipHealth
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$root = Split-Path -Parent $PSScriptRoot
$container = "carbon-erp-1"
$buildDir = Join-Path $root "apps/erp/build"
$backupDir = Join-Path $root ".codex/work/backups"

function Assert-ContainerRunning([string]$name) {
  $status = docker inspect --format "{{.State.Status}}" $name 2>$null
  if ($LASTEXITCODE -ne 0 -or $status.Trim() -ne "running") {
    throw "Container '$name' is not running."
  }
}

function Wait-Health([string]$url, [int]$timeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200) { return $true }
    } catch {
      # retry until deadline
    }
    Start-Sleep -Seconds 1
  }
  return $false
}

Push-Location $root
try {
  Assert-ContainerRunning $container

  if (-not $SkipBuild) {
    Write-Host "Building ERP..."
    pnpm build:erp
    if ($LASTEXITCODE -ne 0) { throw "pnpm build:erp failed." }
  }

  if (-not (Test-Path (Join-Path $buildDir "server/index.js"))) {
    throw "Build output missing: apps/erp/build/server/index.js"
  }

  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $oldBuild = Join-Path $backupDir "erp-build-before-$stamp"
  if (Test-Path $buildDir) {
    Copy-Item -Recurse -Force $buildDir $oldBuild
  }

  Write-Host "Deploying build into $container..."
  docker cp "$buildDir/." "${container}:/repo/apps/erp/build/"
  if ($LASTEXITCODE -ne 0) { throw "docker cp failed." }

  if (-not $SkipRestart) {
    Write-Host "Restarting $container..."
    docker restart $container | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "docker restart failed." }
  }

  if (-not $SkipHealth) {
    if (-not (Wait-Health "http://localhost:3000/health")) {
      throw "ERP health check failed after deploy."
    }
    if (-not (Wait-Health "http://localhost:3002/health")) {
      throw "Supplier portal health check failed after deploy."
    }
  }

  $hash = (Get-FileHash (Join-Path $buildDir "server/index.js") -Algorithm SHA256).Hash
  Write-Host ""
  Write-Host "ERP deployed."
  Write-Host "Build hash: $hash"
  Write-Host "Backup: $oldBuild"
} finally {
  Pop-Location
}
