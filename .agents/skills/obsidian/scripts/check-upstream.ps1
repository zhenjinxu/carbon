<#
.SYNOPSIS
    Detect (and optionally apply) upstream changes to obsidianmd/obsidian-skills.

.DESCRIPTION
    Keeps the vendored Obsidian format skills reproducible without adding the
    npx skills toolchain as a dependency.

    The baseline is skills.lock.json: the upstream commit that was vendored plus
    a sha256 per installed file. A check does:

      1. git ls-remote -> current upstream HEAD sha (one cheap network call)
      2. equal to the locked sha -> compare local files against the lock, report
         local drift only
      3. different -> shallow-fetch that commit into the cache dir, then compare
         upstream files against the files installed under .agents/skills/
      4. report added / changed / removed files, plus changes inside the skills
         that are deliberately not installed

    Nothing is written unless -Apply is passed.

.PARAMETER Init
    Write skills.lock.json from the current installed state and upstream HEAD.
    Run this once after installing or after a manual adoption.

.PARAMETER Apply
    Copy changed and added files from upstream into .agents/skills/ and rewrite
    the lock. Removal is reported but never performed automatically.

.PARAMETER Diff
    Print a unified diff for each changed file (implies a network fetch).

.PARAMETER CacheDir
    Where the upstream clone lives. Defaults to <repo>/.codex/work/obsidian-skills-cache.

.EXAMPLE
    & .agents/skills/obsidian/scripts/check-upstream.ps1

.EXAMPLE
    & .agents/skills/obsidian/scripts/check-upstream.ps1 -Diff

.EXAMPLE
    & .agents/skills/obsidian/scripts/check-upstream.ps1 -Apply

.NOTES
    ASCII only, on purpose: Windows PowerShell 5.1 parses a UTF-8 file without a
    BOM as ANSI, which silently mangles non-ASCII literals (this bit the other
    scripts in this skill twice). Do not add non-ASCII text to this file.

    Exit codes: 0 up to date / applied, 2 drift detected, 1 error.
#>
[CmdletBinding()]
param(
    [switch] $Init,
    [switch] $Apply,
    [switch] $Diff,
    [string] $CacheDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Script:Source = 'https://github.com/obsidianmd/obsidian-skills'
$Script:SkillRoot = Split-Path $PSScriptRoot -Parent
$Script:SkillsRoot = Split-Path $Script:SkillRoot -Parent
$Script:LockPath = Join-Path $Script:SkillRoot 'skills.lock.json'

if (-not $CacheDir) {
    # Walk up to the checkout root (the directory holding .git) so the cache
    # lands in the repo's gitignored .codex/work, not next to the skills.
    $probe = $Script:SkillRoot
    $repoRoot = $null
    for ($i = 0; $i -lt 8; $i++) {
        if (Test-Path -LiteralPath (Join-Path $probe '.git')) { $repoRoot = $probe; break }
        $parent = Split-Path $probe -Parent
        if (-not $parent -or $parent -eq $probe) { break }
        $probe = $parent
    }
    if (-not $repoRoot) { $repoRoot = $env:TEMP }
    $CacheDir = Join-Path $repoRoot '.codex/work/obsidian-skills-cache'
}
$Script:CacheDir = $CacheDir

# Installed on purpose. Anything else upstream is reported, never installed.
$Script:Installed = @('obsidian-markdown', 'obsidian-bases', 'json-canvas')

# Upstream skills we deliberately skip, with the reason recorded in the lock.
$Script:Excluded = [ordered]@{
    'obsidian-cli'      = 'name collision with the local guarded skill; upstream drives raw CLI incl. eval/plugin:reload'
    'obsidian-headless' = 'requires Obsidian Headless app plus account'
    'defuddle'          = 'requires the defuddle CLI'
    'knap'              = 'requires the knap CLI'
}

$env:GIT_TERMINAL_PROMPT = '0'

function Invoke-Git {
    param([string[]] $Arguments, [string] $WorkDir = '')
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = if ($WorkDir) { & git -C $WorkDir @Arguments 2>&1 } else { & git @Arguments 2>&1 }
        $code = $LASTEXITCODE
    }
    finally { $ErrorActionPreference = $prev }
    return [pscustomobject]@{ Exit = [int]$code; Text = ((@($out) | ForEach-Object { "$_" }) -join "`n").Trim() }
}

function Get-RemoteHead {
    $r = Invoke-Git -Arguments @('ls-remote', $Script:Source, 'HEAD')
    if ($r.Exit -ne 0) { throw "git ls-remote failed: $($r.Text)" }
    $sha = ($r.Text -split '\s+')[0]
    if (-not $sha) { throw 'git ls-remote returned no sha' }
    return $sha
}

function Get-NormalizedHash {
    # Hash the content with CRLF collapsed to LF. Git stores LF but checks out
    # CRLF when core.autocrlf=true, so a raw file hash would report every file
    # as drifted on a fresh clone or on Linux.
    param([string] $Path)
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $text = [System.IO.File]::ReadAllText($Path, $utf8).Replace("`r`n", "`n")
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return ([BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes($text))) -replace '-', '')
    }
    finally { $sha.Dispose() }
}

function Get-SkillFiles {
    param([string] $Root, [string] $Name)
    $dir = Join-Path $Root $Name
    $map = @{}
    if (-not (Test-Path -LiteralPath $dir)) { return $map }
    Get-ChildItem -LiteralPath $dir -Recurse -File | ForEach-Object {
        if ($_.Name -eq 'LICENSE') { return }
        $rel = $_.FullName.Substring($dir.Length + 1) -replace '\\', '/'
        $map[$rel] = Get-NormalizedHash -Path $_.FullName
    }
    return $map
}

function Get-AllHashes {
    # Installed skills from the working tree; excluded skills from upstream, so a
    # change inside one of those is reportable instead of silently invisible.
    $files = @{}
    foreach ($name in $Script:Installed) {
        $map = Get-SkillFiles -Root $Script:SkillsRoot -Name $name
        if ($map.Count -eq 0) { throw "installed skill not found: $name" }
        foreach ($rel in $map.Keys) { $files["$name/$rel"] = $map[$rel] }
    }
    foreach ($name in $Script:Excluded.Keys) {
        $map = Get-SkillFiles -Root (Get-UpstreamSkillsRoot) -Name $name
        foreach ($rel in $map.Keys) { $files["$name/$rel"] = $map[$rel] }
    }
    return $files
}

function Get-NewUpstreamSkills {
    # A skill added upstream, not vendored and not deliberately excluded.
    $root = Get-UpstreamSkillsRoot
    if (-not (Test-Path -LiteralPath $root)) { return @() }
    return @(Get-ChildItem -LiteralPath $root -Directory | ForEach-Object { $_.Name } |
        Where-Object { $Script:Installed -notcontains $_ -and -not $Script:Excluded.Contains($_) })
}

function Write-Lock {
    param([string] $Commit, [hashtable] $Files)
    $payload = [ordered]@{
        source      = $Script:Source
        commit      = $Commit
        installedAt = (Get-Date -Format 'yyyy-MM-dd')
        installed   = $Script:Installed
        excluded    = $Script:Excluded
        files       = [ordered]@{}
    }
    foreach ($key in ($Files.Keys | Sort-Object)) { $payload.files[$key] = $Files[$key] }
    $json = $payload | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($Script:LockPath, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))
}

function Read-Lock {
    if (-not (Test-Path -LiteralPath $Script:LockPath)) {
        throw "lock file missing: $($Script:LockPath). Run with -Init once."
    }
    return Get-Content -LiteralPath $Script:LockPath -Raw -Encoding utf8 | ConvertFrom-Json
}

function Ensure-Upstream {
    param([string] $Commit)

    if (Test-Path -LiteralPath (Join-Path $Script:CacheDir '.git')) {
        $head = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('rev-parse', 'HEAD')
        if ($head.Exit -eq 0 -and $head.Text -eq $Commit) { return }
        $null = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('remote', 'set-url', 'origin', $Script:Source)
    }
    else {
        New-Item -ItemType Directory -Force -Path $Script:CacheDir | Out-Null
        if (-not (Test-Path -LiteralPath (Join-Path $Script:CacheDir '.git'))) {
            $init = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('init', '--quiet')
            if ($init.Exit -ne 0) { throw "git init failed: $($init.Text)" }
        }
        $null = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('remote', 'remove', 'origin')
        $add = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('remote', 'add', 'origin', $Script:Source)
        if ($add.Exit -ne 0) { throw "git remote add failed: $($add.Text)" }
    }

    $fetch = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('fetch', '--depth', '1', '--quiet', 'origin', $Commit)
    if ($fetch.Exit -ne 0) { throw "git fetch failed: $($fetch.Text)" }
    $checkout = Invoke-Git -WorkDir $Script:CacheDir -Arguments @('checkout', '--quiet', '--force', 'FETCH_HEAD')
    if ($checkout.Exit -ne 0) { throw "git checkout failed: $($checkout.Text)" }
}

function Get-UpstreamSkillsRoot {
    return Join-Path $Script:CacheDir 'plugins/obsidian/skills'
}

function Compare-Skill {
    param([string] $Name)

    $upstreamRoot = Get-UpstreamSkillsRoot
    $upstream = Get-SkillFiles -Root $upstreamRoot -Name $Name
    $local = Get-SkillFiles -Root $Script:SkillsRoot -Name $Name

    $added = @()
    $changed = @()
    $removed = @()

    foreach ($rel in ($upstream.Keys | Sort-Object)) {
        $key = "$Name/$rel"
        if (-not $local.ContainsKey($rel)) { $added += $key; continue }
        if ($local[$rel] -ne $upstream[$rel]) { $changed += $key }
    }
    foreach ($rel in ($local.Keys | Sort-Object)) {
        if (-not $upstream.ContainsKey($rel)) { $removed += "$Name/$rel" }
    }

    return [pscustomobject]@{
        Added   = $added
        Changed = $changed
        Removed = $removed
    }
}

function Show-Diff {
    param([string] $Name, [string[]] $Files)

    $upstreamDir = Join-Path (Get-UpstreamSkillsRoot) $Name
    $localDir = Join-Path $Script:SkillsRoot $Name

    foreach ($file in $Files) {
        $rel = $file.Substring($Name.Length + 1)
        $left = Join-Path $upstreamDir $rel
        $right = Join-Path $localDir $rel

        $leftExists = Test-Path -LiteralPath $left
        $rightExists = Test-Path -LiteralPath $right

        Write-Host ''
        if (-not $rightExists) {
            Write-Host "--- missing locally: $file (upstream still ships it)" -ForegroundColor Cyan
            continue
        }
        if (-not $leftExists) {
            Write-Host "--- local only: $file (upstream has no such file)" -ForegroundColor Cyan
            continue
        }

        Write-Host "--- diff $file (upstream -> local)" -ForegroundColor Cyan
        # autocrlf off so the diff shows real content changes only.
        $r = Invoke-Git -Arguments @('-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
            'diff', '--no-index', '--no-color', '--unified=2', '--', $left, $right)
        if ($r.Text) { Write-Host $r.Text }
    }
}

# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

try {
    $remote = Get-RemoteHead
}
catch {
    Write-Host "ERROR: cannot reach upstream: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

if ($Init) {
    Ensure-Upstream -Commit $remote
    $files = Get-AllHashes
    Write-Lock -Commit $remote -Files $files
    Write-Host "INIT  locked $($Script:Installed.Count) skills at $($remote.Substring(0,7))" -ForegroundColor Green
    Write-Host "      $($Script:LockPath)"
    $new = Get-NewUpstreamSkills
    foreach ($name in $new) { Write-Host "      note: upstream also ships '$name', not vendored" -ForegroundColor Yellow }
    exit 0
}

try {
    $lock = Read-Lock
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

Write-Host "source : $($Script:Source)"
Write-Host "locked : $($lock.commit.Substring(0,7))  (installed $($lock.installedAt))"
Write-Host "remote : $($remote.Substring(0,7))"

$upstreamMoved = ($lock.commit -ne $remote)
$targetCommit = if ($upstreamMoved) { $remote } else { [string]$lock.commit }
try {
    Ensure-Upstream -Commit $targetCommit
}
catch {
    Write-Host "ERROR: cannot fetch $($targetCommit.Substring(0,7)): $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

$drift = [System.Collections.Generic.List[object]]::new()
foreach ($name in $Script:Installed) { $drift.Add((Compare-Skill -Name $name)) }

$allAdded = @($drift | ForEach-Object { $_.Added })
$allChanged = @($drift | ForEach-Object { $_.Changed })
$allRemoved = @($drift | ForEach-Object { $_.Removed })

# Changes inside skills we deliberately do not vendor are informational only.
$excludedChanged = @()
foreach ($name in $Script:Excluded.Keys) {
    $up = Get-SkillFiles -Root (Get-UpstreamSkillsRoot) -Name $name
    foreach ($rel in ($up.Keys | Sort-Object)) {
        $key = "$name/$rel"
        if ($lock.files.PSObject.Properties[$key] -and $lock.files.$key -ne $up[$rel]) { $excludedChanged += $key }
    }
}

$hasDrift = ($allAdded.Count + $allChanged.Count + $allRemoved.Count) -gt 0
$newUpstream = @(Get-NewUpstreamSkills)
$hasDrift = $hasDrift -or ($newUpstream.Count -gt 0)

if (-not $upstreamMoved -and -not $hasDrift) {
    Write-Host "status : UP TO DATE  ($($lock.files.PSObject.Properties.Name.Count) files, $($Script:Installed.Count) skills)" -ForegroundColor Green
    if ($excludedChanged.Count -gt 0) {
        # Deliberately not vendored, so this never fails the check - but it is
        # worth knowing that the skill we mirror by hand has moved.
        Write-Host "note   : an excluded skill changed upstream (no action needed)" -ForegroundColor DarkGray
        foreach ($f in $excludedChanged) { Write-Host "    . $f" -ForegroundColor DarkGray }
    }
    exit 0
}

Write-Host "status : DRIFT" -ForegroundColor Yellow
if ($upstreamMoved) { Write-Host "         upstream HEAD moved since the lock was written" }
foreach ($f in $allChanged) { Write-Host "    ~ $f" }
foreach ($f in $allAdded) { Write-Host "    + $f" }
foreach ($f in $allRemoved) { Write-Host "    - $f" -ForegroundColor Red }
foreach ($f in $excludedChanged) { Write-Host "    . $f  (excluded skill, informational)" -ForegroundColor DarkGray }
foreach ($n in $newUpstream) { Write-Host "    ! new upstream skill '$n' is neither vendored nor excluded" -ForegroundColor Yellow }
if ($upstreamMoved -and -not ($allAdded.Count + $allChanged.Count + $allRemoved.Count) -and $excludedChanged.Count -eq 0 -and $newUpstream.Count -eq 0) {
    Write-Host "         no vendored file changed (upstream touched docs/manifests/CI only)" -ForegroundColor DarkGray
    Write-Host "         confirm with -Init, which re-locks the commit without copying anything" -ForegroundColor DarkGray
}

if ($Diff) {
    $index = 0
    foreach ($name in $Script:Installed) {
        $entry = $drift[$index]
        $index++
        $files = @($entry.Changed) + @($entry.Removed)
        if ($files.Count -gt 0) { Show-Diff -Name $name -Files $files }
    }
}

if (-not $Apply) {
    Write-Host ''
    Write-Host "nothing written. review with -Diff, then apply with -Apply" -ForegroundColor Yellow
    exit 2
}

foreach ($name in $Script:Installed) {
    $srcDir = Join-Path (Get-UpstreamSkillsRoot) $name
    $dstDir = Join-Path $Script:SkillsRoot $name
    if (-not (Test-Path -LiteralPath $srcDir)) { continue }
    Get-ChildItem -LiteralPath $srcDir -Recurse -File | ForEach-Object {
        if ($_.Name -eq 'LICENSE') { return }
        $rel = $_.FullName.Substring($srcDir.Length + 1)
        $target = Join-Path $dstDir $rel
        $parent = Split-Path $target -Parent
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
        Copy-Item -LiteralPath $_.FullName -Destination $target -Force
        Write-Host "    = $name/$($rel -replace '\\', '/')"
    }
    if (-not (Test-Path -LiteralPath (Join-Path $dstDir 'LICENSE'))) {
        $license = Join-Path $Script:CacheDir 'LICENSE'
        if (Test-Path -LiteralPath $license) { Copy-Item -LiteralPath $license -Destination (Join-Path $dstDir 'LICENSE') -Force }
    }
}

$files = Get-AllHashes
Write-Lock -Commit $remote -Files $files
Write-Host "APPLIED  locked at $($remote.Substring(0,7))" -ForegroundColor Green
Write-Host "re-run the contract suite: .agents/skills/obsidian/scripts/smoke.ps1" -ForegroundColor Yellow
exit 0
