<#
.SYNOPSIS
    Smoke and contract test suite for the Obsidian CLI wrapper.

.DESCRIPTION
    Exercises the wrapper end to end against a live Obsidian instance and fails
    loudly when the CLI contract changes (command surface, quoting, duplicate
    naming, exit codes, task line numbers).

    Run this after any Obsidian upgrade, and after editing policy.json.

    Everything written during the run lives under -TestRoot and is removed at
    the end unless -KeepArtifacts is passed.

.EXAMPLE
    pwsh -NoProfile -File .agents/skills/obsidian/scripts/smoke.ps1

.EXAMPLE
    pwsh -NoProfile -File .agents/skills/obsidian/scripts/smoke.ps1 -KeepArtifacts
#>
[CmdletBinding()]
param(
    [string] $Vault = 'AI_Project_Vault',
    [string] $TestRoot = '_obs_smoke',
    [string] $CanonicalDoc = '项目开发/Carbon/Carbon 开发规范.md',
    [int] $MinimumFiles = 1,
    [switch] $KeepArtifacts
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Script:Obs = Join-Path $PSScriptRoot 'obs.ps1'
$Script:PolicyPath = Join-Path $PSScriptRoot 'policy.json'
$Script:Results = [System.Collections.Generic.List[object]]::new()
$Script:State = @{
    Note      = "$TestRoot/note.md"
    NoteMoved = "$TestRoot/note-moved.md"
}

if (-not (Test-Path -LiteralPath $Script:Obs)) { throw "wrapper not found: $Script:Obs" }

# --------------------------------------------------------------------------
# Harness
# --------------------------------------------------------------------------

function Invoke-Obs {
    param(
        [Parameter(Mandatory)][string] $Command,
        [string[]] $Arguments = @(),
        [string] $TargetVault = '',
        [switch] $Check,
        [switch] $AllowBackslashes
    )
    $call = @{ Command = $Command; Parameters = $Arguments }
    if ($TargetVault) { $call['Vault'] = $TargetVault }
    if ($Check) { $call['CheckPermission'] = $true }
    if ($AllowBackslashes) { $call['AllowBackslashes'] = $true }

    $output = & $Script:Obs @call 2>&1
    $code = $LASTEXITCODE

    $text = @($output) | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" }
    }

    return [pscustomobject]@{
        Exit = [int]$code
        Text = (($text -join "`n").Trim())
    }
}

function Invoke-Raw {
    param([string[]] $Arguments)
    $output = & obsidian @Arguments 2>&1
    return [pscustomobject]@{
        Exit = [int]$LASTEXITCODE
        Text = ((@($output) | ForEach-Object { "$_" }) -join "`n").Trim()
    }
}

function Assert-True {
    param([bool] $Condition, [string] $Message)
    if (-not $Condition) { throw $Message }
}

function Case {
    param([Parameter(Mandatory)][string] $Name, [Parameter(Mandatory)][scriptblock] $Body)
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $ok = $false
    $detail = ''
    try {
        $detail = [string](& $Body)
        if ([string]::IsNullOrEmpty($detail)) { $detail = 'ok' }
        $ok = $true
    }
    catch {
        $detail = $_.Exception.Message
        $ok = $false
    }
    $sw.Stop()

    $Script:Results.Add([pscustomobject]@{
            Case   = $Name
            Ok     = $ok
            Ms     = [int]$sw.ElapsedMilliseconds
            Detail = $detail
        })

    $tag = if ($ok) { 'PASS' } else { 'FAIL' }
    $color = if ($ok) { 'DarkGreen' } else { 'Red' }
    Write-Host ("[{0}] {1,-34}{2,6}ms  {3}" -f $tag, $Name, $sw.ElapsedMilliseconds, $detail) -ForegroundColor $color
}

function Get-FolderFiles {
    param([string] $Folder, [string] $TargetVault = '')
    $r = Invoke-Obs -Command 'files' -Arguments @("folder=$Folder") -TargetVault $TargetVault
    if ($r.Exit -ne 0) { return @() }
    return @($r.Text -split "`n" | Where-Object { $_.Trim() })
}

# --------------------------------------------------------------------------
# Cases
# --------------------------------------------------------------------------

Write-Host ''
Write-Host "Obsidian CLI contract suite  (vault=$Vault, testroot=$TestRoot)" -ForegroundColor Cyan
Write-Host ('-' * 78)

# Fail fast with one clear message instead of 20 cascading failures when the
# desktop app is closed: the CLI cannot reach it and every case would fail.
$preflight = Invoke-Obs -Command 'version'
if ($preflight.Exit -ne 0) {
    Write-Host "FATAL: the Obsidian CLI is not reachable: $($preflight.Text)" -ForegroundColor Red
    Write-Host 'Start Obsidian (D:\Obsidian\Obsidian.exe), let it finish loading, then rerun.' -ForegroundColor Yellow
    exit 1
}

Case 'cli: version reachable' {
    $r = Invoke-Obs -Command 'version'
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match '^\d+\.\d+[\.\d]*') "unexpected version output: $($r.Text)"
    $r.Text
}

Case 'vault: wrapper pins the vault' {
    $wrapped = Invoke-Obs -Command 'files' -Arguments @('total')
    Assert-True ($wrapped.Exit -eq 0) "wrapper exit=$($wrapped.Exit): $($wrapped.Text)"
    $raw = Invoke-Raw -Arguments @("vault=$Vault", 'files', 'total')
    Assert-True ($raw.Text -eq $wrapped.Text) "wrapper=$($wrapped.Text) raw=$($raw.Text)"
    "files=$($wrapped.Text)"
}

Case 'vault: name round-trips' {
    $r = Invoke-Obs -Command 'vault' -Arguments @('info=name')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text.Trim() -eq $Vault) "expected '$Vault', got '$($r.Text)'"
    $r.Text
}

Case 'read: canonical doc' {
    $r = Invoke-Obs -Command 'read' -Arguments @("path=$CanonicalDoc")
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text.Length -gt 200) "suspiciously short read: $($r.Text.Length) chars"
    "$($r.Text.Length) chars"
}

Case 'read: multi-byte path and content' {
    $r = Invoke-Obs -Command 'search' -Arguments @('query=规范', 'limit=3')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text.Trim().Length -gt 0) 'no results for a CJK query in a CJK vault'
    'cjk ok'
}

Case 'search: json parses' {
    $r = Invoke-Obs -Command 'search' -Arguments @('query=Carbon', 'limit=5', 'format=json')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    $parsed = $r.Text | ConvertFrom-Json
    Assert-True ($null -ne $parsed) 'json did not parse'
    Assert-True (@($parsed).Count -ge 1) 'expected at least one hit'
    "$(@($parsed).Count) hits"
}

Case 'search:context is path:line:text' {
    $r = Invoke-Obs -Command 'search:context' -Arguments @('query=Sandbox', 'limit=2')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match '(?m)^.+:\d+: ') "unexpected format: $($r.Text)"
    'ok'
}

Case 'outline: json parses' {
    $r = Invoke-Obs -Command 'outline' -Arguments @("path=$CanonicalDoc", 'format=json')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    $o = $r.Text | ConvertFrom-Json
    Assert-True (@($o).Count -ge 1) 'no headings in the canonical doc'
    "$(@($o).Count) headings"
}

Case 'wordcount: reported' {
    $r = Invoke-Obs -Command 'wordcount' -Arguments @("path=$CanonicalDoc")
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match 'words:\s*\d+') "unexpected: $($r.Text)"
    ($r.Text -replace "`n", ' ')
}

Case 'error: missing file becomes exit 1' {
    $r = Invoke-Obs -Command 'read' -Arguments @('path=_obs_does_not_exist.md')
    Assert-True ($r.Exit -eq 1) "expected exit 1, got $($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match 'not found') "error text lost: $($r.Text)"
    'exit=1'
}

Case 'error: raw cli hides failure (why wrapper exists)' {
    $r = Invoke-Raw -Arguments @("vault=$Vault", 'read', 'path=_obs_does_not_exist.md')
    Assert-True ($r.Exit -eq 0) "raw CLI exit changed to $($r.Exit); re-check wrapper error detection"
    'raw exit=0'
}

Case 'gate: write to read-only vault denied' {
    $r = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/denied.md", 'content=x') -TargetVault '工作知识库'
    Assert-True ($r.Exit -eq 2) "expected exit 2, got $($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match 'DENIED') "expected DENIED, got: $($r.Text)"
    $left = Get-FolderFiles -Folder $TestRoot -TargetVault '工作知识库'
    Assert-True (@($left).Count -eq 0) "file leaked into a read-only vault: $(@($left) -join ', ')"
    'denied'
}

Case 'gate: permanent delete denied' {
    $r = Invoke-Obs -Command 'delete' -Arguments @("path=$($Script:State.Note)", 'permanent')
    Assert-True ($r.Exit -eq 2) "expected exit 2, got $($r.Exit): $($r.Text)"
    'denied'
}

Case 'gate: arbitrary eval denied' {
    $r = Invoke-Obs -Command 'eval' -Arguments @('code=1+1')
    Assert-True ($r.Exit -eq 2) "expected exit 2, got $($r.Exit): $($r.Text)"
    'denied'
}

Case 'gate: unknown command refused' {
    $r = Invoke-Obs -Command 'definitely:not-a-command'
    Assert-True ($r.Exit -eq 2) "expected exit 2, got $($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match 'not classified') "unexpected: $($r.Text)"
    'refused'
}

Case 'gate: permission probe agrees with policy' {
    $testPath = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/probe.md") -Check
    Assert-True ($testPath.Exit -eq 0 -and $testPath.Text -match '^ALLOWED') "test root not writable: $($testPath.Text)"
    $realPath = Invoke-Obs -Command 'create' -Arguments @("path=项目开发/Carbon/_probe.md") -Check
    Assert-True ($realPath.Exit -eq 0) "probe failed: $($realPath.Text)"
    $verdict = if ($realPath.Text -match '^ALLOWED') { 'live' } else { 'restricted' }
    "testroot=ALLOWED content=$verdict"
}

Case 'write: create then read back' {
    # Real newlines, not \n: the wrapper refuses backslashes because the CLI
    # converts every \n and \t with no escape mechanism.
    $content = "# smoke title`n`nquote check: `"quoted`"`n`n- [ ] alpha`n- [ ] beta"
    $r = Invoke-Obs -Command 'create' -Arguments @("path=$($Script:State.Note)", "content=$content", 'overwrite')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"

    $read = Invoke-Obs -Command 'read' -Arguments @("path=$($Script:State.Note)")
    Assert-True ($read.Exit -eq 0) "read back failed: $($read.Text)"
    Assert-True ($read.Text -match '# smoke title') 'heading missing'
    Assert-True ($read.Text -match '"quoted"') "double quotes were stripped: $($read.Text)"
    'created'
}

Case 'write: create without overwrite duplicates' {
    $before = Get-FolderFiles -Folder $TestRoot
    $null = Invoke-Obs -Command 'create' -Arguments @("path=$($Script:State.Note)", 'content=x')
    $after = Get-FolderFiles -Folder $TestRoot
    $added = @($after | Where-Object { $before -notcontains $_ })
    Assert-True (@($added).Count -eq 1) "expected exactly one new file, got: $(@($added) -join ', ')"
    Assert-True ($added[0] -match ' 1\.md$') "expected a ' 1.md' duplicate, got '$($added[0])' - behaviour may have changed"
    $null = Invoke-Obs -Command 'delete' -Arguments @("path=$($added[0])")
    "duplicate=$($added[0])"
}

Case 'write: append' {
    $r = Invoke-Obs -Command 'append' -Arguments @("path=$($Script:State.Note)", 'content=- [ ] gamma')
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    $read = Invoke-Obs -Command 'read' -Arguments @("path=$($Script:State.Note)")
    Assert-True ($read.Text -match 'gamma') 'appended text missing'
    'appended'
}

Case 'write: property set and read' {
    $set = Invoke-Obs -Command 'property:set' -Arguments @("path=$($Script:State.Note)", 'name=status', 'value=smoke', 'type=text')
    Assert-True ($set.Exit -eq 0) "exit=$($set.Exit): $($set.Text)"
    $read = Invoke-Obs -Command 'property:read' -Arguments @("path=$($Script:State.Note)", 'name=status')
    Assert-True ($read.Exit -eq 0) "exit=$($read.Exit): $($read.Text)"
    Assert-True ($read.Text.Trim() -eq 'smoke') "expected 'smoke', got '$($read.Text)'"
    'status=smoke'
}

Case 'write: task toggle by resolved line' {
    $tasks = Invoke-Obs -Command 'tasks' -Arguments @("path=$($Script:State.Note)", 'verbose')
    Assert-True ($tasks.Exit -eq 0) "exit=$($tasks.Exit): $($tasks.Text)"

    $alpha = @($tasks.Text -split "`n" | Where-Object { $_ -match '^\s*\d+\s+- \[ \] alpha' })
    Assert-True (@($alpha).Count -eq 1) "could not locate the alpha task in: $($tasks.Text)"

    $line = [int](($alpha[0] -split "`t")[0])
    $toggle = Invoke-Obs -Command 'task' -Arguments @("path=$($Script:State.Note)", "line=$line", 'toggle')
    Assert-True ($toggle.Exit -eq 0) "toggle failed at line $line ($($toggle.Text)) - frontmatter may have shifted lines"

    $todo = Invoke-Obs -Command 'tasks' -Arguments @("path=$($Script:State.Note)", 'todo')
    Assert-True ($todo.Exit -eq 0) "exit=$($todo.Exit): $($todo.Text)"
    $open = @($todo.Text -split "`n" | Where-Object { $_ -match '- \[ \]' })
    Assert-True (@($open).Count -eq 2) "expected 2 open tasks after toggling one of 3, got $(@($open).Count)"
    "line=$line open=$($open.Count)"
}

Case 'write: move' {
    $r = Invoke-Obs -Command 'move' -Arguments @("path=$($Script:State.Note)", "to=$($Script:State.NoteMoved)")
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"

    $moved = Invoke-Obs -Command 'read' -Arguments @("path=$($Script:State.NoteMoved)")
    Assert-True ($moved.Exit -eq 0) "moved file not readable: $($moved.Text)"

    $old = Invoke-Obs -Command 'read' -Arguments @("path=$($Script:State.Note)")
    Assert-True ($old.Exit -eq 1) "old path still readable after move"
    'moved'
}

Case 'write: delete to trash' {
    $r = Invoke-Obs -Command 'delete' -Arguments @("path=$($Script:State.NoteMoved)")
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    $left = Get-FolderFiles -Folder $TestRoot
    Assert-True (@($left | Where-Object { $_ -match 'note' }).Count -eq 0) "file still listed: $($left -join ', ')"
    'trashed'
}

Case 'guard: oversized content refused' {
    $big = 'z' * 4500
    $r = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/big.md", "content=$big", 'overwrite')
    Assert-True ($r.Exit -eq 3) "expected exit 3 (payload guard), got $($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match '^REFUSED') "expected REFUSED, got: $($r.Text)"
    $left = Get-FolderFiles -Folder $TestRoot
    Assert-True (@($left | Where-Object { $_ -match 'big\.md' }).Count -eq 0) 'oversized note was created anyway'
    'refused'
}

Case 'guard: backslash content refused' {
    $r = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/bs.md", 'content=path C:\notes\x.txt', 'overwrite')
    Assert-True ($r.Exit -eq 3) "expected exit 3, got $($r.Exit): $($r.Text)"
    Assert-True ($r.Text -match 'backslash') "unexpected message: $($r.Text)"
    'refused'
}

Case 'guard: -AllowBackslashes opt-out is honoured' {
    $r = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/bs2.md", 'content=line1\nline2', 'overwrite') -AllowBackslashes
    Assert-True ($r.Exit -eq 0) "exit=$($r.Exit): $($r.Text)"
    $read = Invoke-Obs -Command 'read' -Arguments @("path=$TestRoot/bs2.md")
    # \n is converted to a real newline by the CLI itself, not written literally.
    Assert-True ($read.Text -match 'line1\r?\nline2') "expected a converted newline, got: $($read.Text)"
    $null = Invoke-Obs -Command 'delete' -Arguments @("path=$TestRoot/bs2.md")
    'honoured'
}

Case 'write: chunked create and append' {
    $chunk = 'A' * 3000
    $create = Invoke-Obs -Command 'create' -Arguments @("path=$TestRoot/chunk.md", "content=$chunk", 'overwrite')
    Assert-True ($create.Exit -eq 0) "create exit=$($create.Exit): $($create.Text)"
    $null = Invoke-Obs -Command 'append' -Arguments @("path=$TestRoot/chunk.md", "content=$chunk")
    $null = Invoke-Obs -Command 'append' -Arguments @("path=$TestRoot/chunk.md", "content=$chunk")

    $read = Invoke-Obs -Command 'read' -Arguments @("path=$TestRoot/chunk.md")
    Assert-True ($read.Text.Length -ge 9000) "chunked write lost content: $($read.Text.Length) chars"
    $null = Invoke-Obs -Command 'delete' -Arguments @("path=$TestRoot/chunk.md")
    "$($read.Text.Length) chars"
}

Case 'cleanup: test root removed' {
    if ($KeepArtifacts) { return 'kept' }

    $left = Get-FolderFiles -Folder $TestRoot
    foreach ($file in $left) {
        $null = Invoke-Obs -Command 'delete' -Arguments @("path=$file")
    }

    $vaultRes = Invoke-Obs -Command 'vault' -Arguments @('info=path')
    Assert-True ($vaultRes.Exit -eq 0) "could not resolve the vault path: $($vaultRes.Text)"
    $vaultPath = $vaultRes.Text.Trim()
    $dir = Join-Path $vaultPath $TestRoot
    if (Test-Path -LiteralPath $dir) {
        # The CLI has no folder-delete command; remove the empty directory we created.
        $remaining = @(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue)
        Assert-True (@($remaining).Count -eq 0) "test folder not empty: $(@($remaining | ForEach-Object { $_.Name }) -join ', ')"
        Remove-Item -LiteralPath $dir -Force
    }
    Assert-True (-not (Test-Path -LiteralPath $dir)) 'test folder still exists'
    'removed'
}

# --------------------------------------------------------------------------
# Summary
# --------------------------------------------------------------------------

Write-Host ('-' * 78)
$failed = @($Script:Results | Where-Object { -not $_.Ok })
$total = $Script:Results.Count
$passed = $total - $failed.Count

if ($failed.Count -eq 0) {
    Write-Host "ALL PASS  $passed/$total" -ForegroundColor Green
    exit 0
}

Write-Host "FAILED    $($failed.Count)/$total" -ForegroundColor Red
foreach ($f in $failed) { Write-Host "  - $($f.Case): $($f.Detail)" -ForegroundColor Red }
exit 1
