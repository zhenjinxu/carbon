param(
  [Parameter(Mandatory = $true)]
  [string]$CompanyId,
  [switch]$Apply,
  [string]$Container = "carbon-postgres-1",
  [string]$BackupDir = ".codex/work/backups"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($CompanyId)) {
  throw "CompanyId is required."
}

$root = (Get-Location).Path
$sqlPath = Join-Path $root "scripts/db/reset-company-transactions.sql"
if (-not (Test-Path $sqlPath)) {
  throw "Reset SQL not found: $sqlPath"
}

$running = docker inspect --format "{{.State.Status}}" $Container 2>$null
if ($LASTEXITCODE -ne 0 -or $running.Trim() -ne "running") {
  throw "Postgres container '$Container' is not running."
}

$companyExists = docker exec $Container psql -U postgres -d postgres -tAc "SELECT count(*) FROM company WHERE id = '$CompanyId'"
if ($companyExists.Trim() -ne "1") {
  throw "Company '$CompanyId' was not found."
}

$countsSql = @"
SELECT 'purchaseOrder' AS kind, count(*) FROM "purchaseOrder" WHERE "companyId" = '$CompanyId'
UNION ALL SELECT 'salesOrder', count(*) FROM "salesOrder" WHERE "companyId" = '$CompanyId'
UNION ALL SELECT 'job', count(*) FROM "job" WHERE "companyId" = '$CompanyId'
UNION ALL SELECT 'purchaseRequirement', count(*) FROM "purchaseRequirement" WHERE "companyId" = '$CompanyId'
UNION ALL SELECT 'itemLedger', count(*) FROM "itemLedger" WHERE "companyId" = '$CompanyId'
ORDER BY kind;
"@

$countsFile = Join-Path $env:TEMP "carbon-reset-counts-$([guid]::NewGuid().ToString('N')).sql"
[IO.File]::WriteAllText($countsFile, $countsSql, (New-Object Text.UTF8Encoding($false)))
docker cp $countsFile "${Container}:/tmp/carbon-reset-counts.sql" | Out-Null

Write-Host "Company: $CompanyId"
Write-Host "Current rows:"
$before = docker exec $Container psql -U postgres -d postgres -f /tmp/carbon-reset-counts.sql
$before | Write-Host

if (-not $Apply) {
  Write-Host ""
  Write-Host "DRY RUN: no data was changed."
  Write-Host "Re-run with -Apply to clear purchase orders, sales orders, jobs, requirements, MRP data and planning snapshots."
  exit 0
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFile = Join-Path $BackupDir "carbon-before-reset-$stamp.dump"

Write-Host "Creating database backup: $backupFile"
docker exec $Container pg_dump -U postgres -d postgres -Fc -f /tmp/carbon-before-reset.dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed." }
docker cp "${Container}:/tmp/carbon-before-reset.dump" $backupFile | Out-Null
if (-not (Test-Path $backupFile)) { throw "Backup copy failed." }

Write-Host "Applying company-scoped reset..."
docker cp $sqlPath "${Container}:/tmp/reset-company-transactions.sql" | Out-Null
docker exec $Container psql -U postgres -d postgres -v "company_id=$CompanyId" -v ON_ERROR_STOP=1 -f /tmp/reset-company-transactions.sql
if ($LASTEXITCODE -ne 0) { throw "Reset failed. Backup retained at $backupFile" }

Write-Host ""
Write-Host "After reset:"
docker exec $Container psql -U postgres -d postgres -f /tmp/carbon-reset-counts.sql | Write-Host
Write-Host ""
Write-Host "Backup: $backupFile"
Write-Host "Sequence numbers were reset to 0 for job/purchaseOrder/salesOrder and related document sequences."
