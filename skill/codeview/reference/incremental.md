# Incremental Analysis Strategy

CodeView avoids re-analyzing the entire codebase on every run. The first scan is a full pass; subsequent scans only process files that actually changed.

## State File

Incremental metadata is stored at `.codeview/state.json`:

```json
{
  "version": 1,
  "lastRun": "2026-04-04T12:00:00.000Z",
  "lastCommit": "abc123def456",
  "fileHashes": {
    "src/auth.ts": "sha256:7a8b9c...",
    "src/db.ts": "sha256:4d5e6f..."
  }
}
```

| Field | When Used |
|-------|-----------|
| `lastCommit` | Git repositories — authoritative source of change detection |
| `fileHashes` | Non-git projects — content-hash based detection |

## Decision Tree

```
run codeview scan
    ↓
state.json exists?
    ├─ no → FULL SCAN (analyze every file)
    └─ yes
        ↓
    git repo + lastCommit present?
        ├─ yes → GIT DIFF STRATEGY
        └─ no → HASH DIFF STRATEGY
```

## Git Diff Strategy

Preferred when the project is a git repo:

1. Read `state.lastCommit` from `state.json`
2. Read `HEAD` commit SHA
3. If they match and working tree is clean → nothing to do (report is current)
4. Otherwise, get changed files:
   ```bash
   git diff --name-only <lastCommit> HEAD
   git diff --name-only HEAD           # uncommitted changes
   git ls-files --others --exclude-standard  # untracked files
   ```
5. Also detect **deleted** files:
   ```bash
   git diff --name-only --diff-filter=D <lastCommit> HEAD
   ```
6. For each changed file: re-analyze and replace its issues in the report
7. For each deleted file: remove its issues and its tree node
8. Update `state.lastCommit` to new HEAD

## Hash Diff Strategy

Fallback when there's no git repo:

1. Walk all files (respecting `.gitignore`-style exclusions)
2. Compute SHA-256 of each file
3. Compare with `state.fileHashes`:
   - New file → analyze it
   - Hash changed → re-analyze
   - File missing → remove from report
   - Hash matches → skip
4. Update `state.fileHashes`

## Merging Findings

After re-analyzing changed files:

1. Load existing `report.json`
2. Remove all issues whose `file` is in the changed set
3. Append new issues from the re-analysis
4. Rebuild the tree (recompute `issueCount` and `status` for affected directories)
5. Recompute `overall` totals (`score`, `byDimension`, `bySeverity`)
6. Update `generatedAt`
7. Write back

## What Counts as "Changed"

A file needs re-analysis if:
- Its content changed
- Its language/extension changed (rename to a different type)
- A dependency it imports was updated (can optionally be ignored for v1)

Some changes affect findings in files that did not change:
- **Dependency manifests and lockfiles** (`package.json`, `package-lock.json`, `requirements.txt`, `cpanfile`, `cpanfile.snapshot`, `Makefile.PL`, ...) → re-run the project-wide `known-vulnerabilities` and `orphaned-dependencies` checks.
- **Linter configuration** used by an optional static tool (for example `.perlcriticrc`) → re-run that tool's checks on every file of that language.
- **A module's exported interface** (exports, base classes, roles) → consider re-analyzing the files that import it.

Language references in `languages/` may list more triggers.

A file is **deleted** if:
- It's missing from the working tree AND not in `git ls-files`

## First-Run Optimization

For large codebases on first run, consider:
- Skipping `node_modules`, `vendor`, `dist`, `build`, `.git`, `.venv`, etc.
- Skipping binary files (images, PDFs, archives)
- Skipping generated files (matches `**/*.min.js`, `**/*.bundle.*`, etc.)
- Hard-coded ignore list: `ignore.md` could maintain this

## Unchanged Report Policy

If no files changed and `lastCommit` matches HEAD:
- Touch `state.lastRun` (update timestamp)
- Do NOT rewrite `report.json` (preserve previous `generatedAt`)
- Output: "No changes since last scan"

## Force Full Rescan

Users can force a clean rescan by deleting `.codeview/state.json` or passing `--force` to the skill invocation.
