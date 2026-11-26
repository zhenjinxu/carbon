param(
  [Parameter(Mandatory = $true)]
  [string]$CompanyId,
  [string]$Container = "carbon-postgres-1"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$root = Split-Path -Parent $PSScriptRoot
$sqlPath = Join-Path $root "scripts/db/verify-mrp-purchasing.sql"
if (-not (Test-Path $sqlPath)) {
  throw "Verification SQL not found: $sqlPath"
}

$status = docker inspect --format "{{.State.Status}}" $Container 2>$null
if ($LASTEXITCODE -ne 0 -or $status.Trim() -ne "running") {
  throw "Postgres container '$Container' is not running."
}

docker cp $sqlPath "${Container}:/tmp/verify-mrp-purchasing.sql" | Out-Null
docker exec $Container psql -U postgres -d postgres -v "company_id=$CompanyId" -v ON_ERROR_STOP=1 -f /tmp/verify-mrp-purchasing.sql

if ($LASTEXITCODE -ne 0) {
  throw "MRP/purchasing integrity checks failed."
}

Write-Host "MRP/purchasing integrity checks passed."
