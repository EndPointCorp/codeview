# CodeView fixtures

Small projects with known issues, used to measure how well the CodeView skill
reviews code and to catch regressions when its prompts change.

> **The fixtures contain deliberately insecure code.** Never deploy them, and
> expect a CodeView scan of this repository to report issues in `fixtures/`.

## Layout

```
fixtures/
├── score.js                          scores a report against an answer key
└── perl/
    ├── legacy-cgi/                   project to scan
    ├── legacy-cgi.expected.json      its answer key
    ├── modern-clean/
    └── modern-clean.expected.json
```

Answer keys sit **next to** each project, never inside it, so a scan of the
project can't read them. The fixture code itself contains no hints about what
was planted.

| Fixture | What it tests |
|---------|---------------|
| `perl/legacy-cgi` | A CGI/DBI shop targeting Perl 5.16 with 22 planted issues: SQL and shell injection, CGI.pm list-context `param`, XSS, a hardcoded password, `return undef` in list context, `\|\|` vs `//`, lexical `sort`, stale `$1`, `==` on strings, `open ... \|\| die`, and more. Also checks that the end-of-life Perl target is reported, that an extensionless script (`cgi-bin/report`) is detected and that the Carton `local/` folder is skipped. Smartmatch (`~~`) is a minor issue only: it is valid on the 5.16 target. |
| `perl/modern-clean` | A Mojolicious app targeting Perl 5.36 written with correct idioms that look suspicious to a non-Perl reviewer: `use v5.36` without `use strict`, unchecked DBI calls under `RaiseError`, `autodie`, bare `return;`, `return undef` in an `under` callback, `eval { $dbh->rollback }`, quoted heredoc SQL, list-form `system`. Measures false positives. Test-coverage findings (medium or lower) are expected: the web routes and `Notes::Export` have no tests. |

## Running an evaluation

1. Copy the project (not its answer key) to a folder outside this repository,
   so the scan sees a standalone project:

   ```bash
   cp -r fixtures/perl/legacy-cgi /tmp/cv-legacy-cgi
   ```

2. Open Claude Code in that folder with the CodeView skill installed, and run
   `/codeview`. Delete `.codeview/` first if you are re-running, so the scan
   is a full scan.

3. Score the report:

   ```bash
   node fixtures/score.js fixtures/perl/legacy-cgi.expected.json /tmp/cv-legacy-cgi/.codeview/report.json
   ```

The scorer prints each planted issue as found (`ok`), found at the right line
but under another dimension (`DIM`), or missed (`MISS`); every finding on code
the key marks as correct (`FP`); and every other finding, for you to review by
hand. Add `--json` for machine-readable output and `--min-recall 0.9` to change
the pass threshold (default 0.8).

A run passes when recall reaches the threshold, nothing in `mustNotFlag` is
reported, no other finding is more severe than `maxSeverityOfOtherFindings`,
and the detected tech stack matches.

LLM output varies between runs, so compare several runs before concluding that
a prompt change helped or hurt.

## Results so far

One scan per cell, December 2026, comparing the skill before the Perl
reference was added (`main`) with the skill after it. Each scan was a fresh
Claude Code agent that read only the skill and the fixture copy.

| Fixture | Measure | Before | After |
|---------|---------|--------|-------|
| `legacy-cgi` | Planted issues found (right dimension) | 21/23 | 23/23 |
| | Planted issues found at the right line, any dimension | 23/23 | 23/23 |
| | Minor issues found | 6/9 | 9/9 |
| | False positives | 0 | 0 |
| | `techStack.runtime` | `Perl >= 5.016` | `perl 5.16` |
| | Findings with `confidence` set | 0/32 | 38/38 (30 high, 8 medium) |
| `modern-clean` | False positives | 0 | 0 |
| | Other findings | 0 | 3: a real UTF-8 double-encoding bug (since fixed in the fixture) and two test-coverage gaps |

Before the change, the skill already found nearly every planted bug and made
no false positives on correct Perl idioms. The changes mainly improved how
findings are classified (`language-pitfalls`, `deprecated-features`), surfaced
smaller issues (an end-of-life Perl target, a relative `use lib`, a bareword
two-argument `open`), and caught one subtle bug the old skill missed. One run
per cell is a small sample: re-run before drawing firm conclusions, and add
harder fixtures (large files, templates, dynamic dispatch) to find where the
two versions really differ.

## Answer key format

```json
{
  "fixture": "perl/legacy-cgi",
  "techStack": { "primary": "Perl", "frameworks": ["CGI"] },
  "mustFind": [
    {
      "id": "L01",
      "file": "cgi-bin/order.cgi",
      "line": 30,
      "tolerance": 3,
      "dimensions": ["input-validation-gaps"],
      "minSeverity": "high",
      "why": "SQL built by interpolating the sku parameter"
    }
  ],
  "niceToFind": [],
  "mustNotFlag": [
    { "path": "local/", "why": "dependency folder must be skipped" },
    { "path": "cgi-bin/order.cgi", "line": 19, "tolerance": 0,
      "dimensions": ["input-validation-gaps"], "why": "scalar param() is correct" }
  ],
  "maxSeverityOfOtherFindings": null
}
```

- **`mustFind`**: scored as recall. An issue matches when its file is equal,
  its line is within `tolerance` (default 3) of `line` or its
  `line`..`endLine` range covers it, and its dimension is in `dimensions` (or
  its category is in `categories`). Omit `line` for a file-level issue.
  `minSeverity` is reported, not scored.
- **`niceToFind`**: real but minor issues; reported, not scored.
- **`mustNotFlag`**: any matching issue is a false positive and fails the run.
  `path` is a file, a folder ending in `/`, or `""` for the whole project. Only
  the issue's starting line is compared, so a wide multi-line issue doesn't
  trigger an entry by accident.
- **`maxSeverityOfOtherFindings`**: for clean fixtures, the most severe level an
  unlisted finding may have; `null` means review unlisted findings by hand.

## Adding a fixture

Keep fixtures small (a handful of files) and realistic. Don't leave comments
that point at planted bugs. Verify each planted bug actually misbehaves, and
check line numbers against the final files before writing the answer key.
