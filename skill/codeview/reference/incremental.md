# Incremental Analysis Strategy

CodeView avoids re-analyzing the entire codebase on every run. The first scan is a full pass; subsequent scans only process files that actually changed.

## State File

Incremental metadata is stored at `.codeview/state.json`:

```json
{
  "version": 1,
  "lastRun": "2026-04-04T12:00:00.000Z",
  "lastCommit": "abc123def456",
  "secretsScrubbed": true,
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
| `secretsScrubbed` | Set to `true` once copied secret values have been removed from the report (see "Scrubbing Copied Secrets"); a full scan sets it too |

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
3. If they match and working tree is clean → nothing to re-analyze; apply the "Unchanged Report Policy" below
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
4. If every hash matches and no file is new or missing → nothing to re-analyze; apply the "Unchanged Report Policy" below
5. Update `state.fileHashes`

## Merging Findings

After re-analyzing changed files:

1. Load existing `report.json`
2. If `state.secretsScrubbed` isn't `true`, collect the secret values it copied (see "Scrubbing Copied Secrets"), before removing anything
3. Remove all issues whose `file` is in the changed set
4. Append new issues from the re-analysis
5. If step 2 ran, replace the collected values in every issue (see "Scrubbing Copied Secrets") and set `state.secretsScrubbed` to `true`, even if nothing was found
6. Rebuild the tree (recompute `issueCount` and `status` for affected directories)
7. Recompute `overall` totals (`score`, `byDimension`, `bySeverity`)
8. Update `generatedAt`
9. Write back

## Scrubbing Copied Secrets

Reports made before the rule "Never copy a secret's value into the report" (`SKILL.md` Step 4) can hold a real password, key or token, not only in the finding about the secret but in any finding that mentions it (one about logging the password, for example). The first scan that finds `state.secretsScrubbed` missing cleans them once, then sets it to `true`; later scans skip this. Newer findings don't need it, because the rule keeps values out in the first place. The cleanup has two passes:

1. **Collect the values.** For each issue about a hardcoded secret (usually `sensitive-data-exposure` or `hardcoded-configuration`, but also any other issue whose text mentions a password, API key, secret key, access key, private key, token or credential; not a database, cache or map key), find the secret's literal value: read the source at the issue's location, following a variable to where it is assigned if the line only uses it (`connect($DSN, $USER, $PASS)` → `my $PASS = '…'`). If the source no longer holds the value, take it from the issue's own `codeSnippet` or `description`. Collect values, not variable names.
2. **Replace them everywhere.** Replace each collected value of 6 or more characters with `[REDACTED]` wherever it occurs in the `title`, `description`, `suggestion` and `codeSnippet` of every issue, whatever its dimension or file. Replace a shorter value only where it appears as the secret itself: in the snippet line that assigns it, or quoted in the text. Replacing a short value everywhere would damage ordinary words: a password `test` would turn "test coverage" into "[REDACTED] coverage", and `report.json` can't be restored. Also replace any value that is plainly a secret on its own: a known key or token format (`sk-…`, `AKIA…`, `ghp_…`), a private key block, or a password inside a URL.

## What Counts as "Changed"

A file needs re-analysis if:
- Its content changed
- Its language/extension changed (rename to a different type)
- A dependency it imports was updated (can optionally be ignored for v1)

A file is **deleted** if:
- It's missing from the working tree AND not in `git ls-files`

## Project-Wide Changes

Some files affect findings in *other* files. If the changed set includes any of these, re-analyzing only the changed files leaves stale findings:

- **Dependency manifests and lockfiles** → re-run `known-vulnerabilities` and `orphaned-dependencies` for the whole project.
- **Runtime version declarations** (version files, manifest version fields, CI config, Dockerfile base images) → re-determine the target version (`SKILL.md` Step 2), re-check the end-of-life finding, and re-check version-dependent findings in other files.
- **Shared configuration that changes what is safe** (database connection setup, framework or template-engine settings, error-handling or strictness settings, lint/type-checker config) → also re-analyze the files that use that configuration, since the "check whether something already handles it" rule (`SKILL.md` Step 4) may now give a different answer.

If you can't tell which files depend on the changed configuration, run a full scan instead.

## First-Run Optimization

For large codebases on first run, consider:
- Skipping `node_modules`, `vendor`, `dist`, `build`, `.git`, `.venv`, etc.
- Skipping binary files (images, PDFs, archives)
- Skipping generated files (matches `**/*.min.js`, `**/*.bundle.*`, etc.)
- Hard-coded ignore list: `ignore.md` could maintain this

## Unchanged Report Policy

If nothing changed (git: `lastCommit` matches HEAD and the working tree is clean; no git: every file hash matches):
- Touch `state.lastRun` (update timestamp)
- If `state.secretsScrubbed` isn't `true`, scrub copied secrets (see "Scrubbing Copied Secrets") and set it to `true`
- If scrubbing changed anything, write `report.json` back, keeping `generatedAt`, and output: "No changes since last scan. Removed copied secret values from N issues."
- Otherwise do NOT rewrite `report.json` (preserve previous `generatedAt`), and output: "No changes since last scan"

## Force Full Rescan

Users can force a clean rescan by deleting `.codeview/state.json` or passing `--force` to the skill invocation.
