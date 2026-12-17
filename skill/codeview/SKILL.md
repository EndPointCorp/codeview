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
7. **Stay language-agnostic.** CodeView works on any language. The dimensions are general concepts; apply each one using the idioms of the language and framework you are reading. Examples in this skill are illustrative, not a list of what to look for.

## Workflow

### Step 1: Determine Scan Mode

```
Does .codeview/state.json exist?
  No  → FULL SCAN
  Yes → INCREMENTAL SCAN (see reference/incremental.md)
```

Full scan analyzes every source file. Incremental analyzes only files changed since `lastCommit` (git) or with different content hash (non-git).

### Step 2: Detect Tech Stack

Read manifest files to identify languages, frameworks, and tooling. The table below shows common examples, not a complete list — recognize any ecosystem's manifests, build files, and lockfiles the same way:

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

Count files per language by extension. Files without an extension (common for scripts in `bin/` and similar) are identified by their shebang line. The language with the most files (or LOC) is `primary`.

Determine the **target language/runtime version** where the project declares it (version pragmas, manifest fields, version files, CI config, Dockerfile base images). Record it in `techStack.runtime` (e.g. `"python 3.11"`). If it can't be determined, say so in `notes`.

Report an **end-of-life** runtime once, as a `known-vulnerabilities` issue (typically `high`), when **every version the project allows** is end-of-life or no longer supported upstream. Attach it to the file and line that set the version. This is a finding about the platform, independent of how the code is written. That is the case for:
- **An exact version:** a container base image (`FROM python:3.7`), a version file (`.tool-versions`, `.nvmrc`, `.python-version`, `.perl-version`, …), a pin in a manifest (`ruby '2.7.2'` in a Gemfile, `<TargetFramework>net5.0</TargetFramework>`), or CI or deployment configuration that runs only end-of-life versions.
- **A range capped below every supported version:** `"node": "14.x"`, `python_requires=">=3.6,<3.8"`.

A **minimum** version alone (`requires 'perl', '5.036'` in a cpanfile, `"node": ">=14"`, `python_requires=">=3.8"`, the `go` line in `go.mod`, a version pragma such as `use v5.36`) also allows supported versions, so don't report it: the project may well run on one. Use it as the target version for judging code (Step 4), and record it in `techStack.runtime` (e.g. `"perl >= 5.36"`).

Code that relies on something every supported version has removed is reported under Step 4, at the lines that use it, not as an end-of-life runtime.

Populate `techStack` in the report. Add a `notes` field with any interesting observations (monorepo structure, unusual layout, etc.).

### Step 2b: Capture Git Context (optional)

If the project is a git repo, also capture:
- `lastCommit` — current `git rev-parse HEAD`
- `gitBranch` — current `git rev-parse --abbrev-ref HEAD`

Both are top-level fields in the report JSON. Omit them for non-git projects.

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

These lists are a baseline. Also skip the dependency, vendored, and build-output directories of **every detected ecosystem**, even when they aren't listed above, and any build artifacts or generated files that ecosystem produces.

Third-party code copied into the source tree (a vendored library, usually recognizable by a different author, license, or copyright header) is not the project's own code. Don't review it line by line; at most, report it once (e.g. as an outdated or unmaintained copy).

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
   - **dimension**: one of the 24 dimension IDs
   - **category**: `security` / `correctness` / `maintainability` / `quality`
   - **severity**: `critical` / `high` / `medium` / `low`
   - **title**: short one-liner (what's wrong)
   - **description**: full explanation (why it matters)
   - **codeSnippet**: 3-10 line excerpt showing the issue
   - **suggestion**: how to fix it
   - **references**: optional links (CVEs, best-practice guides) or rule IDs (e.g. a linter rule name)
   - **confidence**: optional, `high` / `medium` / `low`: how sure you are the finding is real (see below)

**Which dimensions to check per file** depends on the file's role and the project. Use judgment:
- An entry point where untrusted input arrives (HTTP route or controller, CGI or CLI script, message consumer) → prioritize `lack-of-authentication`, `input-validation-gaps`
- Error-handling code (catch/rescue/except blocks, checked return values) → check `silent-error-handling`, `default-return-masking`
- Code that bypasses the language's type or strictness checks → check `type-safety-escapes`
- Templates and views → check output escaping under `input-validation-gaps`
- A test file → skip most security dimensions, check for coverage gaps

Don't check every dimension on every file — it's wasteful. Check what's relevant.

**Before reporting an issue, confirm it is real in this project:**
- **Check whether something already handles it.** Project configuration, imports, framework defaults, or language settings often make an apparent problem safe — e.g. a database handle configured to raise on error, a module that turns unchecked I/O failures into exceptions, a framework that escapes template output by default, or a pragma/import that enables strict mode. Look for these before flagging.
- **Judge against the target version — don't flag "not modern".** Only recommend language features available in the project's target version. If the version is unknown, assume an older one and don't recommend newer features. Code that is valid for its target version but written in an older style is not an issue.
- **Do flag what the target version no longer supports.** Constructs that are deprecated, removed, or invalid in the target version are real findings, and so is an end-of-life runtime when every version the project allows is end-of-life (Step 2). A minimum version alone isn't one.
- **Respect the project's established idioms.** A pattern that is conventional in the language or framework isn't a finding just because it would be unusual elsewhere.
- **Don't execute project code.** Read it. Some "check" commands (e.g. compiling or syntax-checking with the interpreter) run code at load time; avoid them on untrusted repositories. For example, `perl -c` executes every `BEGIN` block and `use` statement.

**Confidence.** Set `confidence` when a finding isn't clearly `high`. Use `medium` when it depends on code or configuration elsewhere that you couldn't fully verify. Use `low` for findings you believe but can't fully prove, for example dead code that a dynamic call (reflection, calls by computed name, plugins, templates) might still reach. Most `dead-code` and `orphaned-dependencies` findings in dynamic languages are `medium` or `low`. Still drop what you don't believe: `confidence` qualifies real findings, it doesn't make room for doubtful ones.

**Never copy a secret's value into the report.** For a hardcoded password, API key, token, private key, or connection string with credentials, say what the secret is and where it lives (e.g. "the database password in `$PASS`"), never its value. This covers every field, `codeSnippet` included: show the line with the value replaced by `[REDACTED]`, e.g. `my $PASS = '[REDACTED]';`. The report is shown in the dashboard, exported as Markdown, and shared, so a copied secret spreads further than the code it came from.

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
4. Update `.codeview/state.json` with new `lastCommit`, `lastRun`, and `fileHashes`, and set `secretsScrubbed` to `true`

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

See `reference/dimensions.md` for all 24 dimensions with detection patterns, examples, and suggested severities.

## Incremental Scans

See `reference/incremental.md` for the full incremental strategy. Key points:
- Preserve existing findings for unchanged files
- Remove issues for deleted files
- Merge new findings into existing report
- Once per report, replace any secret value copied into a carried-over finding with `[REDACTED]`, even when nothing changed (`secretsScrubbed` in the state file records that it's done)
- Update state file with new commit SHA

## What You Should NOT Do

- ❌ Don't report issues you don't believe are real — false positives erode trust. A real finding you can't fully prove gets `confidence: "low"`, not a higher severity
- ❌ Don't copy a secret's value into any field, `codeSnippet` included — name the secret and replace its value with `[REDACTED]`
- ❌ Don't invent issues just to have findings
- ❌ Don't report style preferences unless the project has enforced style rules
- ❌ Don't analyze `node_modules`, `dist`, or other dependency/build output
- ❌ Don't write to any location outside `.codeview/`
- ❌ Don't modify source files — this is read-only analysis
- ❌ Don't block on running external tools you don't have — use your own code reading ability
- ❌ Don't apply one language's conventions to another (e.g. flagging a missing `await` pattern in a language without promises)
