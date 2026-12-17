# CodeView

**Code health dashboard for AI-assisted codebases.**

When AI writes most of your code and nobody reads it, the really important things become invisible: security gaps, silent error handling, broken implementations, dead code, inconsistencies. CodeView surfaces them.

> **Note:** CodeView uses LLM to analyze your code. Like any AI-generated output, reports may contain false positives or miss real issues entirely. Treat the results as a starting point for understanding project health, not a definitive audit. Also be aware that analysis consumes tokens roughly proportional to the size of your codebase — large projects will use significantly more tokens per scan.

## How It Works

```
┌─────────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  Claude Code        │ ──▶ │ .codeview/       │ ──▶ │  Web App (SPA)  │
│  (codeview skill)   │     │  ├─ report.json  │     │  reads + renders│
│  analyzes codebase  │     │  └─ state.json   │     │                 │
└─────────────────────┘     └──────────────────┘     └─────────────────┘
   incremental via              source of truth         pure UI, zero deps
   git diff
```

CodeView uses **Claude Code as the analysis engine**. Instead of building language-specific linters, it delegates semantic analysis to an LLM that already understands code in context. The output is a structured JSON report that a zero-dependency web app visualizes as a health tree.

## What It Detects

### Security
- Sensitive data exposure (hardcoded secrets, API keys, tokens)
- Lack of authentication on sensitive endpoints
- Known vulnerabilities in dependencies
- Input validation gaps (SQL/command injection, XSS)
- Secret leakage in logs

### Correctness
- **Silent error handling** — empty catch blocks, `.catch(() => {})`
- **Default-return masking** — returning null/empty on error paths to hide bugs
- Broken implementation (code that doesn't do what it claims)
- Unhandled async (floating promises, missing `await`)
- Implementation drift (docs/comments contradict the code)

### Maintainability
- Dead code, duplicate code
- Type safety escapes (`any`, `@ts-ignore`, unsafe casts)
- Commented-out code, TODO/FIXME debt
- Complexity hotspots, long files / god objects
- Orphaned/circular dependencies
- Inconsistent patterns (error handling, naming)

### Quality
- Test coverage
- Logging hygiene
- Hardcoded configuration
- Side effects on module load

See [`skill/codeview/reference/dimensions.md`](skill/codeview/reference/dimensions.md) for the full list with detection patterns.

## Installation

### Quick install (recommended)

```bash
git clone https://github.com/<your-org>/codeview ~/codeview
cd ~/codeview
./install.sh
```

That's it. The installer:

1. Detects your Claude Code install (`~/.claude`)
2. Symlinks the skill into `<claude-dir>/skills/codeview`
3. Offers to put the CLI launcher on your PATH (system symlink or shell alias — you pick)

Then **restart Claude Code** once so it picks up the new skill.

**Options:**

```bash
./install.sh --no-launcher     # skill only, skip the CLI setup
./install.sh --dir=~/.claude   # force a specific Claude Code dir
./install.sh --help            # show all options
```

**Update later:**

```bash
cd ~/codeview && git pull
```

The symlinks follow the repo, so pulling is enough — no need to re-run the installer.

**Uninstall:**

```bash
cd ~/codeview && ./uninstall.sh
```

### Manual install (if you prefer)

CodeView has two independently installable parts:

| Part | What | Install location |
|------|------|------------------|
| **The skill** | Pure instructions for Claude Code — tells it how to analyze and what JSON to produce | `~/.claude/skills/codeview/` |
| **The app** | Node.js CLI + web UI that reads `.codeview/report.json` and renders the dashboard | Anywhere (run directly, alias, or `/usr/local/bin` symlink) |

They communicate only through the `.codeview/report.json` file. You can install one without the other (e.g. use the skill in a CI pipeline and only publish the JSON, or run the app on a pre-generated report).

**Part 1 — skill:**

```bash
git clone https://github.com/<your-org>/codeview ~/codeview

# pick whichever Claude Code install you use
mkdir -p ~/.claude/skills
ln -s ~/codeview/skill/codeview ~/.claude/skills/codeview
```

Restart Claude Code once so it picks up the new skill.

**Part 2 — launcher:**

```bash
# Option A: run directly from the clone
~/codeview/bin/codeview

# Option B: add to PATH (needs sudo on macOS/Linux)
sudo ln -s ~/codeview/bin/codeview /usr/local/bin/codeview

# Option C: shell alias (no sudo)
echo "alias codeview='~/codeview/bin/codeview'" >> ~/.zshrc
```

### Usage

Once both parts are installed:

```bash
cd ~/my-project
```

In Claude Code:
```
/codeview
```

Or naturally: "use the codeview skill to scan this project."

Claude Code reads your codebase, detects the tech stack, analyzes files, and writes `.codeview/report.json`. Then in your terminal:

```bash
codeview    # or the full path if not on PATH: <codeview project dir>/bin/codeview
```

Opens the dashboard in your browser with the tree + issues view.

### Managing Running Instances

Each project gets its own server with a unique port (auto-assigned in `4100-4199`). State is tracked at `~/.codeview/running.json` so multiple projects can run simultaneously without conflict.

```bash
codeview              # start (or reuse existing) for current project
codeview list         # show all running instances with PID, port, project
codeview stop         # stop the instance for the current project
codeview stop --all   # stop every running instance
codeview open         # open browser to an already-running instance
codeview export       # write the report as Markdown (.codeview/report.md)
codeview help         # show all commands
```

Running `codeview` twice in the same project won't spawn a duplicate — it detects the existing instance and just opens the browser. The first available port in `4100-4199` is used; pass `--port <n>` to override.

### Sharing a Report as Markdown

To share a report with colleagues or a remote agent, export it as Markdown:

```bash
codeview export                        # writes .codeview/report.md
codeview export --out review.md        # or another file; "-" prints to stdout
codeview export --min-severity high    # only critical and high issues
codeview export --tasks                # issues as a "- [ ]" fix checklist
```

The export has a summary (severity, category, top dimensions, worst folders) and every issue with its location, description, code snippet and suggestion. Low-severity issues are collapsed unless you pass `--expand-low`. The conversion is plain code, so it costs no tokens and gives the same output every time.

- **Links:** when the report's commit exists in the project's git repo and `origin` is on GitHub, each `file:line` links to those lines at that commit. Pass `--no-links` to turn this off. Colleagues can only open the links once that commit is pushed. The scan reads your working tree, so if you had uncommitted changes when it ran, some links may point a few lines off.
- **Secrets:** code snippets for `sensitive-data-exposure` findings are withheld, and any value quoted in such a snippet is also masked wherever it appears in the export (the analyzer sometimes repeats it in the description). That can mask ordinary values from the same snippet too, such as a user name or `'production'` in an unrelated finding. Common secret formats are masked in every title, description, suggestion and snippet: API keys and tokens, private keys, passwords in URLs, connection strings and `--password=` flags, quoted values assigned to a name ending in password, secret, token or API key (`DB_PASS = '…'`, `"accessToken": "…"`), environment variables (`PGPASSWORD=…`), and unquoted YAML or INI values that contain a digit. A value masked in one snippet is masked wherever else it appears. Code that only refers to a secret, such as `os.getenv('DB_PASSWORD')`, is left alone, and so are words that merely end in "pass" (`bypass`, `compass`) and the shell's `PWD=/path`. `--no-redact` turns this off. Redaction can't catch every secret, so read the file before sharing it outside your team.

## Incremental Analysis

First run scans the entire codebase. Subsequent runs only re-analyze:
- Files changed since the last scanned git commit (`git diff <lastCommit> HEAD --name-only`)
- Or files whose content hash changed (for non-git projects)

Findings are merged into the existing report so old analysis isn't lost.

To force a full rescan, delete `.codeview/state.json` and run `/codeview` again.

**Reports made before December 10, 2026** may contain a hardcoded secret's real value in a finding (the analyzer used to copy it). Run `/codeview` again to clean them: the next scan, incremental or not, replaces copied secret values with `[REDACTED]` once and records that in `.codeview/state.json`. If you shared, exported or committed the old report, treat the secret as exposed and rotate it: cleaning the file does not remove copies elsewhere or in git history.

## JSON Schema

See [`SCHEMA.md`](SCHEMA.md) for the full report format.

## Testing the Skill

Small projects with known planted issues, and a script that scores a report against their answer keys, live in [`fixtures/`](fixtures/README.md). Use them to check that a change to the skill doesn't lose findings or add false positives.

## Status

Early prototype. Scaffold complete, iterating on:
- Skill prompt quality (what to ask Claude to analyze)
- UI polish (tree interactions, issue grouping)
- Incremental diff strategy

## License

MIT. See [LICENSE](LICENSE).
