<#
.SYNOPSIS
    Guarded wrapper around the Obsidian CLI.

.DESCRIPTION
    Every Obsidian CLI call must go through this wrapper. The raw CLI is unsafe
    for an agent to drive directly, for four measured reasons:

      1. Exit code is ALWAYS 0. Failures are printed as "Error: ..." on stdout,
         so a caller that checks $LASTEXITCODE sees success for every failure.
         This wrapper converts that into a real exit code and an ERROR: line.
      2. The target vault follows whichever Obsidian window has focus. The same
         command returned AI_Project_Vault (167 files) and then 工作知识库 (26
         files) minutes apart, and a write landed in the wrong vault. This
         wrapper always sends vault=<name> as the first argv token.
      3. Destructive commands are indistinguishable from reads without a gate.
         policy.json decides which vaults and paths may be written.
      4. "create" on an existing path does not fail, it silently creates
         "<name> 1.md". The wrapper cannot fix that, but it documents it.

.PARAMETER Command
    Obsidian CLI command name, e.g. read, search, create, property:set, eval.

.PARAMETER Parameters
    CLI parameters and flags, each as its own argument:
        'path=notes/a.md'  'content=hello'  overwrite  total
    Values containing spaces must be one argument:  'content=a b'
    Single-quote values containing # or $ so PowerShell does not interpret them.

.PARAMETER Vault
    Target vault name. Defaults to policy.defaultVault. Always sent to the CLI.

.PARAMETER CheckPermission
    Classify the call and report ALLOWED/DENIED without running it.

.PARAMETER PolicyPath
    Policy file. Defaults to policy.json beside this script.

.PARAMETER Quiet
    Suppress normal CLI output on success (exit code still meaningful).

.EXAMPLE
    obs.ps1 read 'path=项目开发/Carbon/Carbon 开发规范.md'

.EXAMPLE
    obs.ps1 search 'query=Sandbox' limit=5 format=json

.EXAMPLE
    obs.ps1 -CheckPermission delete 'path=_obs_smoke/x.md' permanent

.NOTES
    Exit codes: 0 success | 1 CLI or transport error | 2 policy denied |
                3 usage error or unclassified command.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [string] $Command,

    [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
    [string[]] $Parameters = @(),

    [string] $Vault,

    [string] $PolicyPath = (Join-Path $PSScriptRoot 'policy.json'),

    [switch] $CheckPermission,

    [switch] $AllowBackslashes,

    [switch] $Quiet
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# --------------------------------------------------------------------------
# Command classification. Fail closed: anything not listed here is refused.
# Re-derive with:  obsidian vault=AI_Project_Vault commands     (plugin cmds)
#                  obsidian help                                (built-ins)
# --------------------------------------------------------------------------

# Reads vault data or app metadata, no content change.
$Script:ReadCommands = @(
    'read', 'files', 'folders', 'file', 'folder', 'vault', 'vaults',
    'search', 'search:context', 'backlinks', 'links', 'unresolved', 'orphans',
    'deadends', 'outline', 'tags', 'tag', 'properties', 'property:read',
    'aliases', 'tasks', 'wordcount', 'recents', 'tabs', 'workspace',
    'templates', 'template:read', 'plugins', 'plugins:enabled', 'plugin',
    'commands', 'hotkeys', 'hotkey', 'themes', 'theme', 'snippets',
    'sync:status', 'sync:history', 'sync:read', 'sync:deleted',
    'history', 'history:list', 'history:read', 'diff',
    'publish:site', 'publish:list', 'publish:status',
    'bases', 'base:views', 'base:query', 'bookmarks',
    'daily:path', 'daily:read', 'random:read', 'version', 'help'
)

# Changes note content. Gated by write policy.
$Script:WriteCommands = @(
    'create', 'append', 'prepend', 'move', 'rename', 'delete',
    'property:set', 'property:remove', 'template:insert',
    'daily:append', 'daily:prepend', 'base:create', 'unique', 'task'
)

# Changes app state, not note content. Gated by write policy as well: these are
# destructive to configuration and are not part of normal note work.
$Script:WriteStateCommands = @(
    'plugin:enable', 'plugin:disable', 'plugin:install', 'plugin:uninstall',
    'plugins:restrict', 'theme:set', 'theme:install', 'theme:uninstall',
    'snippet:enable', 'snippet:disable',
    'workspace:save', 'workspace:load', 'workspace:delete',
    'bookmark', 'sync', 'publish:add', 'publish:remove',
    'history:restore', 'sync:restore'
)

# Moves the UI around. Harmless, allowed with read policy.
$Script:UiCommands = @(
    'open', 'daily', 'random', 'web', 'tab:open', 'search:open',
    'history:open', 'sync:open'
)

# Inspects the running app (DOM, console, screenshots). Allowed with read
# policy because it cannot mutate the vault, but it drives the app window.
$Script:DebugCommands = @(
    'dev:dom', 'dev:css', 'dev:errors', 'dev:console', 'dev:screenshot',
    'dev:mobile', 'dev:debug', 'dev:cdp'
)

# Arbitrary code execution or app lifecycle. Off by default in policy.json.
$Script:ArbitraryCommands = @(
    'eval', 'command', 'devtools', 'reload', 'restart', 'dev:startup',
    'plugin:reload'
)

$Script:ContentValueKeys = @('content', 'value')

# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------

function Resolve-ObsidianCli {
    $cmd = Get-Command obsidian -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) { return $cmd.Source }
    foreach ($candidate in @('D:\Obsidian\Obsidian.com', 'D:\Obsidian\Obsidian.exe')) {
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    return $null
}

function Get-ParamValue {
    param([string[]] $ArgList, [string] $Key)
    $prefix = "$Key="
    foreach ($a in $ArgList) {
        if ($a.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
            return $a.Substring($prefix.Length)
        }
    }
    return $null
}

function Test-Flag {
    param([string[]] $ArgList, [string] $Flag)
    foreach ($a in $ArgList) {
        if ($a -ieq $Flag) { return $true }
    }
    return $false
}

function Convert-PathForCompare {
    param([string] $Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
    $p = $Path -replace '\\', '/'
    $p = $p -replace '^\./', ''
    $p = $p -replace '^/+', ''
    return $p.Trim()
}

function Test-PathWithin {
    param([string] $Path, [string] $Prefix)
    $x = (Convert-PathForCompare $Prefix).TrimEnd('/')
    if ([string]::IsNullOrEmpty($x)) { return $true }   # empty prefix = whole vault
    $p = Convert-PathForCompare $Path
    if ($p.Equals($x, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    return $p.StartsWith($x + '/', [StringComparison]::OrdinalIgnoreCase)
}

function Get-CommandKind {
    param([string] $Name, [string[]] $ArgList)

    if ($Script:ArbitraryCommands -contains $Name) { return 'arbitrary' }
    if ($Script:DebugCommands -contains $Name) { return 'debug' }
    if ($Script:WriteStateCommands -contains $Name) { return 'writestate' }
    if ($Script:WriteCommands -contains $Name) {
        # "task" is a read unless it actually changes status.
        if ($Name -eq 'task') {
            $mutating = (Test-Flag $ArgList 'toggle') -or (Test-Flag $ArgList 'done') -or
                        (Test-Flag $ArgList 'todo') -or ($null -ne (Get-ParamValue $ArgList 'status'))
            if (-not $mutating) { return 'read' }
        }
        return 'write'
    }
    if ($Script:UiCommands -contains $Name) { return 'ui' }
    if ($Script:ReadCommands -contains $Name) { return 'read' }
    return 'unknown'
}

function Convert-Param {
    param([string] $Arg)
    foreach ($key in $Script:ContentValueKeys) {
        $prefix = "$key="
        if (-not $Arg.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
        $value = $Arg.Substring($prefix.Length)
        # Callers may pass the CLI's own quoting convention: content="a b".
        if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
            $value = $value.Substring(1, $value.Length - 2)
        }
        # The CLI strips bare double quotes; escape them so they survive.
        $value = [regex]::Replace($value, '(?<!\\)"', '\"')
        return "$prefix$value"
    }
    return $Arg
}

function Get-Policy {
    param([string] $Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Policy file not found: $Path"
    }
    return Get-Content -LiteralPath $Path -Raw -Encoding utf8 | ConvertFrom-Json
}

# Returns $null when the payload is safe, otherwise a refusal reason.
# Measured on Obsidian 1.15.1:
#   3999 chars -> intact
#   4000 chars -> intact
#   4500 chars -> silently truncated to 4000
#   5900 chars -> command silently no-ops, no file created, exit 0
# So the CLI caps a content= payload at 4000 chars with no error at all.
function Get-PayloadGuardReason {
    param([string[]] $ArgList, [bool] $AllowBackslash)

    foreach ($arg in $ArgList) {
        foreach ($key in @('content', 'value')) {
            $prefix = "$key="
            if (-not $arg.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
            $value = $arg.Substring($prefix.Length)

            if ($value.Length -ge 3900) {
                return ("$key= payload is $($value.Length) chars; the CLI caps it at 4000 and silently truncates or drops it. " +
                    'Write it as <=3000-char chunks: create with the first chunk, then one append per chunk, and read the file back to confirm.')
            }
            if (-not $AllowBackslash -and $value.Contains('\')) {
                return ("$key= payload contains a backslash; the CLI converts every \n and \t with no escape mechanism, " +
                    'so C:\notes becomes a path broken across lines. Use real newlines and forward slashes, ' +
                    'or pass -AllowBackslashes only when the backslash is intended to be a newline/tab.')
            }
        }
    }
    return $null
}

# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

try {
    $policy = Get-Policy -Path $PolicyPath
}
catch {
    Write-Output "ERROR: $($_.Exception.Message)"
    exit 3
}

if ([string]::IsNullOrWhiteSpace($Vault)) { $Vault = [string]$policy.defaultVault }
$Vault = $Vault.Trim()

$cli = Resolve-ObsidianCli
if (-not $cli) {
    Write-Output 'ERROR: Obsidian CLI not found (expected Obsidian.com on PATH or in D:\Obsidian).'
    exit 3
}

$vaultPolicy = $policy.vaults.PSObject.Properties[$Vault]
if (-not $vaultPolicy) {
    $known = ($policy.vaults.PSObject.Properties | ForEach-Object { $_.Name }) -join ', '
    Write-Output "DENIED: vault '$Vault' is not in policy.json (known: $known)."
    exit 2
}
$vaultPolicy = $vaultPolicy.Value

$kind = Get-CommandKind -Name $Command -Args $Parameters
$targetPath = Get-ParamValue $Parameters 'path'
$targetFile = Get-ParamValue $Parameters 'file'
$moveTo = Get-ParamValue $Parameters 'to'

$allowList = [System.Collections.Generic.List[string]]::new()
$allowList.Add($Command)
$denyReason = $null

switch ($kind) {
    'unknown' {
        $denyReason = "command '$Command' is not classified in obs.ps1; classify it before use"
    }
    'arbitrary' {
        if (-not [bool]$policy.allowArbitrary) {
            $denyReason = "'$Command' runs arbitrary code or changes the app lifecycle (policy allowArbitrary=false)"
        }
    }
    'debug' {
        if (-not [bool]$policy.allowDebug) {
            $denyReason = "'$Command' inspects the running app (policy allowDebug=false)"
        }
    }
    'ui' {
        if (-not [bool]$vaultPolicy.read) { $denyReason = "read access to vault '$Vault' is not granted" }
    }
    'read' {
        if (-not [bool]$vaultPolicy.read) { $denyReason = "read access to vault '$Vault' is not granted" }
    }
    { $_ -in @('write', 'writestate') } {
        if (-not [bool]$vaultPolicy.write) {
            $denyReason = "write access to vault '$Vault' is not granted"
        }
        elseif ($kind -eq 'write') {
            if ((Test-Flag $Parameters 'permanent') -and -not [bool]$policy.allowPermanentDelete) {
                $denyReason = 'permanent delete is disabled (policy allowPermanentDelete=false)'
            }

            $roots = @()
            if ($null -ne $vaultPolicy.writePaths) { $roots = @($vaultPolicy.writePaths) }
            $restricted = ($roots.Count -gt 0)

            if ($restricted) {
                if ([string]::IsNullOrWhiteSpace($targetPath)) {
                    $denyReason = "this vault is write-restricted to [$($roots -join ', ')]; pass path=<...> instead of file= so the target can be checked"
                }
                elseif (-not ($roots | Where-Object { Test-PathWithin -Path $targetPath -Prefix $_ })) {
                    $denyReason = "path '$targetPath' is outside the writable roots [$($roots -join ', ')]"
                }
                elseif ($moveTo -and ($moveTo -match '/')) {
                    if (-not ($roots | Where-Object { Test-PathWithin -Path $moveTo -Prefix $_ })) {
                        $denyReason = "move destination '$moveTo' is outside the writable roots [$($roots -join ', ')]"
                    }
                }
            }
        }
    }
}

$summary = "vault=$Vault kind=$kind"
if ($targetPath) { $summary += " path=$targetPath" }
elseif ($targetFile) { $summary += " file=$targetFile" }

if ($denyReason) {
    if ($CheckPermission) {
        Write-Output "DENIED: $summary - $denyReason"
        exit 0
    }
    Write-Output "DENIED: $summary - $denyReason"
    exit 2
}

if ($CheckPermission) {
    Write-Output "ALLOWED: $summary"
    exit 0
}

$payloadReason = Get-PayloadGuardReason -ArgList $Parameters -AllowBackslash ([bool]$AllowBackslashes)
if ($payloadReason) {
    Write-Output "REFUSED: $summary - $payloadReason"
    exit 3
}

# --------------------------------------------------------------------------
# Execute. Each argument is its own argv element: the CLI does not tokenize a
# pre-joined string, it treats the whole thing as a command name.
# --------------------------------------------------------------------------

$argv = [System.Collections.Generic.List[string]]::new()
$argv.Add("vault=$Vault")
$argv.Add($Command)
foreach ($p in $Parameters) { $argv.Add((Convert-Param -Arg $p)) }

$previousEncoding = [Console]::OutputEncoding
$previousEap = $ErrorActionPreference
try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    # Native stderr must not become a terminating error here: the CLI reports
    # real failures there ("unable to find Obsidian" when the app is closed),
    # and they belong on the same ERROR: path as everything else.
    $ErrorActionPreference = 'Continue'
    $raw = & $cli @argv 2>&1
    $exitCode = $LASTEXITCODE
}
catch {
    Write-Output "ERROR: could not execute the Obsidian CLI: $($_.Exception.Message)"
    exit 1
}
finally {
    $ErrorActionPreference = $previousEap
    [Console]::OutputEncoding = $previousEncoding
}

$lines = foreach ($item in $raw) {
    if ($item -is [System.Management.Automation.ErrorRecord]) { $item.Exception.Message }
    else { [string]$item }
}
$text = ($lines -join "`n").TrimEnd("`r", "`n")

$isCliError = ($text -match '(?m)^\s*Error\s*:') -or ($exitCode -ne 0)
if ($isCliError) {
    if ([string]::IsNullOrWhiteSpace($text)) { $text = "CLI exited with code $exitCode and no output." }
    Write-Output "ERROR: $text"
    exit 1
}

if (-not $Quiet -and $text.Length -gt 0) { Write-Output $text }
exit 0
