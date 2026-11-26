---
name: obsidian-cli
description: Use when reading, searching, creating, editing, tagging, moving or querying notes in the user's Obsidian vaults from the command line, when a request says "write this to Obsidian", "search my vault", "add a task/daily note/property", or when deciding between driving Obsidian and editing .md files directly.
---

# Obsidian CLI

Obsidian 1.15.1 exposes a CLI (`D:\Obsidian\Obsidian.com`, on PATH as `obsidian`)
that pipes commands into the **running app**. Drive it only through the wrapper
below. Direct `.md` edits are forbidden here: the user wants Obsidian itself to
perform the write so links, properties, templates, trash and Sync history stay
correct.

```powershell
# once per shell; every call below uses $obs
$obs = 'D:\Object\carbon\.agents\skills\obsidian\scripts\obs.ps1'
& $obs read 'path=项目开发/Carbon/Carbon 开发规范.md'
```

## Why the wrapper exists

`obsidian` alone is unusable by an agent. All four problems below were measured
on this machine, not guessed:

| Raw CLI behaviour | Consequence | Wrapper fix |
|---|---|---|
| Exit code is **always 0**, even for `Error: File ... not found` | every failure looks like success | parses output, exits 1 |
| Without `vault=` the target is the vault containing the cwd, else the **most recently focused** vault; one command returned AI_Project_Vault (167 files), minutes later 工作知识库 (26) | writes land in the wrong vault | always sends `vault=` first |
| No permission model | a typo deletes a note | `policy.json` gate, exit 2 |
| `create` on an existing path silently makes `name 1.md` | silent duplicates | documented rule: pass `overwrite` |

Exit codes: `0` ok · `1` CLI error · `2` policy denied · `3` usage, unclassified
command, or refused payload.

## Quick reference

```powershell
# read / inspect
& $obs read 'path=folder/note.md'
& $obs search 'query=Sandbox' limit=5 format=json
& $obs 'search:context' 'query=Sandbox' limit=3      # path:line: text
& $obs outline 'path=folder/note.md' format=json
& $obs backlinks 'path=folder/note.md' counts format=tsv
& $obs wordcount 'path=folder/note.md'
& $obs files folder='项目开发/Carbon' ext=md
& $obs 'property:read' 'path=folder/note.md' name=status
& $obs tasks 'path=folder/note.md' verbose

# write
& $obs create 'path=folder/new.md' 'content=# Title' overwrite
& $obs append 'path=folder/note.md' 'content=- [ ] follow up'
& $obs 'property:set' 'path=folder/note.md' name=status value=done type=text
& $obs move 'path=a.md' 'to=folder/a.md'
& $obs delete 'path=folder/note.md'                  # trash, never permanent
& $obs 'task' 'path=folder/note.md' line=8 toggle

# daily / templates / bases
& $obs 'daily:append' 'content=- [ ] review' heading='Tasks'
& $obs create 'path=folder/x.md' template=Travel open
& $obs 'base:query' path=views/base.base format=json

# verify what you just did
& $obs dev:screenshot 'path=D:\Object\carbon\.codex\work\shot.png'   # then read_image
```

Values with spaces stay one argument (`'content=a b'`). Single-quote any value
containing `#`, `$`, `(`, `)`. For line breaks use real newlines (a PowerShell
`` `n ``), **never** `\n`.

## Payload limits (measured, not from docs)

The CLI caps a `content=` payload at 4000 characters and says nothing:

| `content=` length | Result |
|---|---|
| 4000 | intact |
| 4500 | silently truncated to 4000 |
| 5900 | silently dropped: no file created, no output, exit 0 |

Backslashes cannot be written at all: every `\n` and `\t` is converted, `\\` is
not an escape, and there is no literal form. `C:\notes\x.txt` becomes a path
broken across two lines, `\theta` becomes a tab plus `heta`. The wrapper refuses
both cases with exit 3. To proceed:

- **long text** → `create` with a ≤3000-char first chunk, then one `append` per
  chunk, then `read` back and check the length (3000×3 verified: 9002 chars);
- **literal backslash** → use forward slashes, or pass `-AllowBackslashes` when
  the `\n` really is meant as a newline.

A dot in a file name starts the extension, so include `.md` whenever the name
contains one: `create 'name=Meeting 2026.11.06.md'`.

`--copy`, `--json`, `--tsv`, `--csv` only work **after** the command name;
before it they are parsed as the command itself. `format=` is the portable
alternative.

## Iron rules

1. **Always `path=`, never the active file.** Commands default to whatever tab
   has focus; that is not the note you meant.
2. **Always `overwrite` when the path may exist.** Otherwise you get
   `note 1.md` instead of an error.
3. **Never `permanent`.** `delete` alone sends to trash.
4. **Read task line numbers right before toggling.** `property:set` inserts
   frontmatter and shifts every line (verified: tasks moved 3,4 → 7,8).
5. **Do not use `--copy`.** It overwrites the user's clipboard.
6. **Do not parallelize.** 5 concurrent calls took 1.6s vs ~1s serial: the app
   serializes them anyway.
7. **`eval`, `command`, `devtools`, `reload`, `restart` are denied by policy.**
   They execute arbitrary code in the app. `eval`/`dev:*` also attach to the
   focused window, ignoring `vault=`.
8. **Never call `obsidian` directly**; the raw path skips pinning, error
   detection and the gate.
9. **No backslashes, no `\n` in content.** Real newlines and forward slashes
   only; the CLI rewrites `\n`/`\t` with no escape, silently corrupting paths
   and LaTeX.
10. **Keep each write under 3000 chars** and confirm with `read` plus a length
    check. Above 4000 the CLI truncates or drops the note and still exits 0.
11. **Include `.md` in any name containing a dot**, or the tail after the dot is
    treated as the extension.
12. **Expect `move`/`rename` to block** when other notes link to the target and
    Settings → Files and links → Automatically update internal links is off:
    Obsidian opens a modal and the CLI waits for a human.

## Permissions

`scripts/policy.json` is the only place write access is granted:

```json
"AI_Project_Vault": { "read": true, "write": true, "writePaths": [] }
```

- `writePaths: []` → the whole vault is writable.
- `writePaths: ["_obs_smoke"]` → only that subtree; `file=` is refused there
  because the location cannot be checked.
- Other vaults (工作知识库, AI_Machinery) are read-only. Widen deliberately, one
  vault at a time, and re-run the suite afterwards.
- `allowPermanentDelete` and `allowArbitrary` stay `false` unless the user asks.

Probe without touching anything: `& $obs create 'path=x.md' -CheckPermission`.

## Verification

```powershell
& 'D:\Object\carbon\.agents\skills\obsidian\scripts\smoke.ps1'
```

28 contract cases: version, vault pinning, CJK paths, JSON shapes,
`path:line:` format, error propagation, all three gates, the payload guards
(oversize and backslash refusals, the `-AllowBackslashes` opt-out, chunked
writes), and the full create → duplicate → append → property → task toggle →
move → delete → cleanup cycle under `_obs_smoke/`. Everything it writes is
removed at the end. Run it after any Obsidian upgrade and after editing
`policy.json`; the CLI surface is version-dependent (`obsidian help`
re-enumerates the 103 commands).

The suite needs the desktop app running and fails fast with one FATAL line when
the CLI cannot reach it, so start `D:\Obsidian\Obsidian.exe` first — it does not
auto-launch on this machine.

## Common mistakes

| Symptom | Cause |
|---|---|
| `Command "read path=x" not found` | command and params were joined into one argument |
| `File "椤圭洰..." not found` | the script holding the literal was saved without a UTF-8 BOM; PS 5.1 read it as ANSI |
| `Line 3 is not a task` | line numbers captured before frontmatter was added |
| output looks like `Created: x 1.md` | missing `overwrite` |
| `DENIED: ... pass path=<...>` | write-restricted vault and the call used `file=` |
| empty output, exit 0 | the command is a UI action (`open`, `daily`) or the app is busy |
| note created but short | `content=` passed 4000 chars and was truncated |
| nothing happened, exit 0, no file | `content=` was far too long and the CLI dropped the call |
| `REFUSED: ... backslash` | literal `\` in content; use real newlines / forward slashes |
| the command hangs | `move`/`rename` is waiting on Obsidian's link-update dialog |
| `dev:screenshot` writes into the vault | a relative `path=` is vault-relative; omit `path=` to get a temp file and its path |

Non-obvious semantics: `property:read` prints only the value; `tasks verbose`
prints `<line>\t<task>` grouped under the file path; `wordcount` prints
`words: N characters: M`; `search format=json` returns a flat array of paths.

## Runtime notes

- The CLI talks to the running app over a local socket. In a sandboxed shell a
  blocked socket looks exactly like "Obsidian not found" — that is why these
  calls need unrestricted file access here.
- Use `Obsidian.com` (console redirector), never `Obsidian.exe`: the GUI binary
  prints nothing.
- `dev:screenshot` without `path=` saves a temp file and prints its path; a
  relative `path=` lands inside the vault.

## Upstream

Official agent skills: <https://github.com/obsidianmd/obsidian-skills> (MIT, ©
Steph Ango). This skill owns the operating contract; upstream supplied the
facts now enforced above — vault precedence, the 4000-char cap, the `\n`/`\t`
conversion, option placement, and the link-update dialog.

Format knowledge is adopted as separate skills under `.agents/skills/`:
`obsidian-markdown` (wikilinks, callouts, embeds, properties),
`obsidian-bases` (`.base` views, filters, formulas) and `json-canvas`
(`.canvas`). Use those for note syntax; use this one for execution.

Upstream's own `obsidian-cli` skill is deliberately **not** installed: same name,
and it drives the raw CLI including `eval` and `plugin:reload`, which
`policy.json` denies.

## Staying in sync (no `npx` dependency)

`scripts/check-upstream.ps1` plus `skills.lock.json` replace `npx skills add`:
the lock records the vendored commit and a sha256 per file, so drift is
detectable offline and reproducible.

| Command | Effect |
|---|---|
| `& .agents/skills/obsidian/scripts/check-upstream.ps1` | compare upstream HEAD and vendored files; exit `0` clean, `2` drift, `1` error |
| `... -Diff` | unified diff, upstream → local |
| `... -Apply` | copy changed files over the vendored ones, rewrite the lock |
| `... -Init` | rebuild the lock after a manual adoption |

8 files across 3 skills are tracked, plus a hash per file inside the four
excluded skills so a change there surfaces as a `.` note instead of vanishing.
`! new upstream skill` means upstream added a directory that is neither vendored
nor excluded — review it, then extend `$Script:Installed` or `$Script:Excluded`.
Deletions are reported but never applied automatically.

Two levels of automation exist. The DSH weekly reminder reads the log first and
only re-checks when it is stale. The Windows task
`DSH-ObsidianSkills-UpstreamCheck` (weekly Monday 09:00) runs
`scripts/run-upstream-check.ps1`, which logs to
`.codex/work/obsidian-upstream/` and, because github.com is only intermittently
reachable from this machine, retries exit 1 up to 3 times before giving up.
`exit 1` here almost always means the network, not drift.

`-Apply` **overwrites local edits** to vendored files, so never patch them in
place: upstream knowledge stays upstream, local judgement stays in this skill.
After any apply, re-run the contract suite.
