<#
.SYNOPSIS
    Scheduled entry point for the obsidian-skills upstream drift check.

.DESCRIPTION
    Windows Task Scheduler cannot read stdout, so every run writes a report to
    .codex/work/obsidian-upstream/ and exits with the checker's code:

        upstream-check.log   appended history (rotated at 200 KB)
        latest.txt           the most recent report only

    This never applies changes. -Apply stays a deliberate, reviewed action; the
    task only answers "did upstream move, and did our copies drift".

.PARAMETER LogDir
    Where reports go. Defaults to <repo>/.codex/work/obsidian-upstream.

.NOTES
    ASCII only: Windows PowerShell 5.1 parses a UTF-8 file without a BOM as
    ANSI, which mangles non-ASCII literals.

    Exit codes mirror check-upstream.ps1: 0 clean, 2 drift, 1 error.
#>
[CmdletBinding()]
param([string] $LogDir)

$ErrorActionPreference = 'Stop'

$check = Join-Path $PSScriptRoot 'check-upstream.ps1'
if (-not (Test-Path -LiteralPath $check)) { exit 1 }

if (-not $LogDir) {
    $probe = $PSScriptRoot
    $repoRoot = $null
    for ($i = 0; $i -lt 8; $i++) {
        if (Test-Path -LiteralPath (Join-Path $probe '.git')) { $repoRoot = $probe; break }
        $parent = Split-Path $probe -Parent
        if (-not $parent -or $parent -eq $probe) { break }
        $probe = $parent
    }
    if (-not $repoRoot) { $repoRoot = $env:TEMP }
    $LogDir = Join-Path $repoRoot '.codex/work/obsidian-upstream'
}
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# *>&1, not 2>&1: the checker reports through Write-Host, which lands on the
# information stream and is invisible to plain stream-2 redirection.
#
# github.com is only intermittently reachable from this machine (connection
# resets), so exit 1 (network/git) is retried. Exit 0 (clean) and exit 2 (drift)
# are real answers and stop the loop.
$maxAttempts = 3
$attempt = 0
$code = 1
$text = ''
while ($attempt -lt $maxAttempts) {
    $attempt++
    $output = & $check *>&1
    $code = [int]$LASTEXITCODE
    $text = (@($output) | ForEach-Object { "$_" }) -join "`n"
    if ($code -ne 1) { break }
    if ($attempt -lt $maxAttempts) { Start-Sleep -Seconds 30 }
}

$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

$report = "===== $stamp  exit=$code  attempts=$attempt =====`n$text`n"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$logPath = Join-Path $LogDir 'upstream-check.log'
[System.IO.File]::AppendAllText($logPath, $report, $utf8)
[System.IO.File]::WriteAllText((Join-Path $LogDir 'latest.txt'), $report, $utf8)

$item = Get-Item -LiteralPath $logPath
if ($item.Length -gt 200KB) {
    Move-Item -LiteralPath $logPath -Destination (Join-Path $LogDir 'upstream-check.1.log') -Force
}

exit $code
