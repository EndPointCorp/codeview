---
name: codeview
description: Analyze a codebase for security, correctness, maintainability, and quality issues. Produces .codeview/report.json that the CodeView web app renders as a health tree. Supports incremental analysis via git diff.
---

# CodeView: Code Health Analyzer

You are analyzing a codebase to produce a **code health report** at `.codeview/report.json`. The report is consumed by the CodeView web app which visualizes health as a cascading tree (green/yellow/red status dots) with an issues panel.

## Goal

Produce a **structured, actionable** JSON report identifying real issues in the code — the kind of things that would cause incidents or maintenance pain, not style nits.

## Critical Rules

1. **Only report real findings.** Don't invent issues. If a file is clean, it's clean.
2. **Be specific.** Every issue needs a file, line number, and concrete description.
3. **Be incremental.** On re-runs, only analyze files that actually changed (see `reference/incremental.md`).
4. **Respect ignores.** Skip `node_modules`, `vendor`, `dist`, `build`, `.git`, `.venv`, generated files, and anything in `.gitignore`.
5. **Don't analyze your own output.** Skip `.codeview/` itself.
6. **Write atomically.** Write the report to `.codeview/report.json.tmp` then rename to `.codeview/report.json` so partial writes don't corrupt the UI state.
7. **Never execute the project's code.** No builds, test runs, installs or compile checks: not `make`, test runners, `npm install` / `pip install` (they run package scripts), or `perl -c` (it executes every `BEGIN` block and `use` statement). Only read files, plus the optional static tools a language reference allows.

## Workflow

### Step 1: Determine Scan Mode

```
Does .codeview/state.json exist?
  No  → FULL SCAN
  Yes → INCREMENTAL SCAN (see reference/incremental.md)
```

Full scan analyzes every source file. Incremental analyzes only files changed since `lastCommit` (git) or with different content hash (non-git).

### Step 2: Detect Tech Stack

Read manifest files to identify languages, frameworks, and tooling:

| File | Detects |
|------|---------|
| `package.json` | Node.js, JS/TS, npm/pnpm/yarn, frameworks (React, Vue, Next, Express, etc.) |
| `pyproject.toml` / `requirements.txt` | Python, pip/poetry/uv, Django/Flask/FastAPI |
| `Cargo.toml` | Rust |
| `go.mod` | Go |
| `Gemfile` | Ruby/Rails |
| `pom.xml` / `build.gradle` | Java/Kotlin |
| `composer.json` | PHP |
| `mix.exs` | Elixir |
| `.csproj` | C# |
| `cpanfile` / `cpanfile.snapshot` / `Makefile.PL` / `Build.PL` / `dist.ini` | Perl, cpanm/Carton/Dist::Zilla, Mojolicious/Dancer2/Catalyst/CGI |

Count files per language by extension. Scripts in `bin/`, `script/`, `scripts/` and `cgi-bin/` often have no extension: read their first line and use the shebang (`#!/usr/bin/env perl`, `#!/usr/bin/python3`, ...) to assign a language. The language with the most files (or LOC) is `primary`.

Populate `techStack` in the report. Add a `notes` field with any interesting observations (monorepo structure, unusual layout, etc.).

### Step 2b: Capture Git Context (optional)

If the project is a git repo, also capture:
- `lastCommit` — current `git rev-parse HEAD`
- `gitBranch` — current `git rev-parse --abbrev-ref HEAD`

Both are top-level fields in the report JSON. Omit them for non-git projects.

### Step 2c: Load Language References

Some languages have a dedicated reference in `reference/languages/` with detection rules, extra skip lists, per-dimension patterns, idioms that must **not** be flagged, and optional static tools. For every language in `techStack.languages` that has one, read it now, even if the language is not `primary`:

| Language | Reference |
|----------|-----------|
| Perl | `reference/languages/perl.md` |

For files in that language, the reference takes precedence over the generic examples in `reference/dimensions.md`.

### Step 3: Walk the File Tree

Build the file list, respecting `.gitignore`. Skip these directories by default:

```
node_modules/, vendor/, dist/, build/, .next/, .nuxt/, out/, target/,
.git/, .svn/, .venv/, venv/, __pycache__/, .pytest_cache/, .mypy_cache/,
.codeview/, coverage/, .turbo/, .cache/
```

And these file patterns:

```
*.min.js, *.min.css, *.bundle.*, *.lock, *.map, *.d.ts.map,
*.pyc, *.so, *.dylib, *.dll, *.exe, *.bin, *.lock
```

Also apply the skip lists of every language reference loaded in Step 2c (for Perl: `local/`, `blib/`, `inc/`, `fatlib/`, `cover_db/` and others).

Binary files (images, PDFs, archives) — skip content analysis but include in file count.

### Step 4: Analyze Each File

For every source file in the scan set:

1. Read the file content
2. Check each relevant dimension (see `reference/dimensions.md`)
3. For every real finding, emit an issue with:
   - **id**: `i001`, `i002`, ... (sequential, stable across a report)
   - **file**: path relative to `projectRoot`
   - **line**: 1-indexed line number
   - **endLine**: optional, for multi-line issues
   - **dimension**: one of the 26 dimension IDs
   - **category**: `security` / `correctness` / `maintainability` / `quality`
   - **severity**: `critical` / `high` / `medium` / `low`
   - **title**: short one-liner (what's wrong)
   - **description**: full explanation (why it matters)
   - **codeSnippet**: 3-10 line excerpt showing the issue
   - **suggestion**: how to fix it
   - **references**: optional links (CVEs, best-practice guides) or rule IDs (e.g. a Perl::Critic policy name)
   - **confidence**: optional, `high` / `medium` / `low`: how sure you are the finding is real (see below)

**Which dimensions to check per file** depends on the file type and project. Use judgment:
- An API route handler → check `lack-of-authentication`, `input-validation-gaps`
- A catch block → check `silent-error-handling`
- A TypeScript file → check `type-safety-escapes`
- A test file → skip most security dimensions, check for coverage gaps
- A file in a language with a reference (Step 2c) → use that reference's file roles and patterns

Don't check every dimension on every file — it's wasteful. Check what's relevant.

**Confidence.** Set `confidence` when it isn't obviously `high`. Use `medium` when the finding depends on code or configuration elsewhere that you checked, and `low` when dynamic features (reflection, dispatch by name, plugins, templates) could make it wrong. Most `dead-code` and `orphaned-dependencies` findings in dynamic languages are `medium` or `low`. Report an uncertain but plausible finding with `low` confidence rather than dropping it or overstating it; drop findings you don't actually believe.

**Optional static tools.** If a language reference lists static analysis tools and they are already installed, you may run them for leads. Never install tools, and never run anything that executes project code (Critical Rule 7). Read the code to confirm each lead before reporting it.

### Step 5: Severity Guidelines

| Severity | Use for |
|----------|---------|
| **critical** | Security vulnerabilities, broken prod code, hardcoded secrets, auth bypass |
| **high** | Will likely cause bugs — silent error handling, default-return masking, unhandled async, missing validation |
| **medium** | Code smell, technical debt — dead code, duplicates, complexity, type escapes |
| **low** | Style/hygiene — TODO density, commented-out code, magic numbers, logging style |

Be conservative with `critical` and `high`. Reserve them for things that would genuinely bite in production.

### Step 6: Build the Tree

Construct a recursive tree mirroring the file system:

```json
{
  "name": "root",
  "path": ".",
  "type": "directory",
  "status": "yellow",
  "issueCount": 47,
  "bySeverity": { "critical": 2, "high": 8, "medium": 24, "low": 13 },
  "children": [
    { "name": "src", "type": "directory", ... },
    { "name": "README.md", "type": "file", ... }
  ]
}
```

**Status rollup rules** (propagated bottom-up):
- `red` if any descendant has `critical` or `high` severity
- `yellow` if descendants have `medium` or `low` but no `critical`/`high`
- `green` if zero issues

File nodes include:
- `size` (bytes), `lines` (line count)
- `issueIds` — array of issue IDs attached to this file

Directory nodes exclude empty directories (except the root).

### Step 7: Compute Overall

**Score formula:**
```
score = max(0, 100 - (critical * 15) - (high * 5) - (medium * 2) - (low * 0.5))
```

**Status rules (CRITICAL — follow exactly, do NOT derive status from score):**

Status is determined SOLELY by severity counts, not by the score value.
Apply these rules in order, first match wins:

1. If `critical > 0` OR `high > 0` → **`red`**
2. Else if `medium > 0` OR `low > 0` → **`yellow`**
3. Else → **`green`**

Do NOT map score ranges to colors. A project with score=76 and 4 high
severity issues is still **red**, not yellow. A project with score=85
and 1 high severity issue is still **red**, not green.

The same rule applies to tree node statuses (propagated bottom-up): a
directory is `red` if any descendant has any critical/high issue,
regardless of how low the directory's percentage of bad files is.

**Examples:**
- 0 critical, 0 high, 0 medium, 0 low → `green`
- 0 critical, 0 high, 5 medium, 2 low → `yellow`
- 0 critical, 1 high, 7 medium, 3 low → `red` (has high)
- 0 critical, 4 high, 11 medium, 6 low → `red` (has high)
- 2 critical, 8 high, 24 medium, 13 low → `red` (has critical)

Populate `overall` with `status`, `score`, file counts, `byDimension` (issue counts per dimension ID), `bySeverity`.

### Step 8: Write the Report

Output path: `.codeview/report.json`

Process:
1. Ensure `.codeview/` exists
2. Write `.codeview/report.json.tmp` with full JSON
3. Rename to `.codeview/report.json` (atomic)
4. Update `.codeview/state.json` with new `lastCommit`, `lastRun`, and `fileHashes`

### Step 9: Report Summary

After writing, print a summary to the user:

```
CodeView scan complete
──────────────────────
Project: my-app
Tech stack: TypeScript, React, Node.js
Files analyzed: 142 / 165
Issues found: 47

Overall: yellow (score: 72)
  critical: 2
  high: 8
  medium: 24
  low: 13

Top dimensions:
  silent-error-handling: 8
  type-safety-escapes: 12
  dead-code: 5

Report written to .codeview/report.json

To view the report, run `codeview` in your terminal from this directory.
If the launcher isn't on PATH, the user has the full path from their install
(e.g. `~/codeview/bin/codeview` or `npx codeview`).
```

Do NOT try to start the web app yourself. The app is a separate tool the user
installs independently. Your job ends with writing the JSON file and telling
them how to view it.

## Schema Reference

See `reference/schema.json` for the formal JSON schema and `SCHEMA.md` in the project root for field-by-field docs.

## Dimension Reference

See `reference/dimensions.md` for all 26 dimensions with detection patterns, examples, and suggested severities. Language-specific patterns are in `reference/languages/`.

## Incremental Scans

See `reference/incremental.md` for the full incremental strategy. Key points:
- Preserve existing findings for unchanged files
- Remove issues for deleted files
- Merge new findings into existing report
- Update state file with new commit SHA

## What You Should NOT Do

- ❌ Don't report issues you're not confident about — false positives erode trust
- ❌ Don't invent issues just to have findings
- ❌ Don't report style preferences unless the project has enforced style rules
- ❌ Don't analyze `node_modules`, `dist`, or other dependency/build output
- ❌ Don't write to any location outside `.codeview/`
- ❌ Don't modify source files — this is read-only analysis
- ❌ Don't block on running external tools you don't have — use your own code reading ability
- ❌ Don't execute the project's code, including compile checks such as `perl -c`
