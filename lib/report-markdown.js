/**
 * Convert a CodeView report (.codeview/report.json) to Markdown for sharing
 * with colleagues or remote agents.
 *
 * Pure functions only: no file or git access here, so the output is fully
 * determined by the report and the options. bin/codeview does the I/O.
 */

'use strict'

const SEVERITIES = ['critical', 'high', 'medium', 'low']
const CATEGORIES = ['security', 'correctness', 'maintainability', 'quality']
const STATUS_LABEL = { red: '🔴 red', yellow: '🟡 yellow', green: '🟢 green' }

// Dimensions whose code snippets may contain a live secret.
const SECRET_DIMENSIONS = new Set(['sensitive-data-exposure'])

// Common secret shapes, masked in all issue text when redaction is on.
// Capture groups named `pre` and `post` are kept (e.g. "Bearer ").
const REDACTED = '[REDACTED]'
// A name that ends in a secret-sounding word: password, DB_PASS, accessToken,
// clientSecret, SECRET_KEY, apiKey, dbpass. Matched only at the start of a name,
// so a long identifier is scanned once. (`token_count`, `passport`, and words that
// end in "pass" such as `bypass` and `compass` don't match.)
const NOT_PASS = '(?<!by|com|sur|tres|over|under)'
const NAME = String.raw`[A-Za-z0-9_]*(?:${NOT_PASS}pass(?:word|wd|phrase)?|pwd|secret(?:_?key)?|token|api[_-]?key|private[_-]?key)(?![A-Za-z0-9_])`
// Bare, or quoted on both sides as a JSON/hash key. A bare name right after a
// quote is the end of a string ("PWD=" + dir), not a key.
const SECRET_NAME = String.raw`(?<![A-Za-z0-9_"'])(?:"${NAME}"|'${NAME}'|${NAME})`

// An environment variable (uppercase name, `=` with no spaces): `PGPASSWORD=x`.
// That shape is almost always a real secret, so no digit is required, and
// its value is masked everywhere even when it's a plain word.
const ENV_SECRET = new RegExp(String.raw`(?<pre>^[ \t]*(?:export[ \t]+)?(?<![A-Za-z0-9_])[A-Z0-9_]*(?:${NOT_PASS.toUpperCase()}PASS(?:WORD|WD|PHRASE)?|PWD|SECRET(?:_?KEY)?|TOKEN|API_?KEY|PRIVATE_?KEY)=)[^\s'"#;,$()[\]{}<>]{6,}(?=[ \t]*(?:#.*)?$)`, 'gm')

const SECRET_PATTERNS = [
  // First, so a key assigned below is masked whole rather than cut at "-----BEGIN".
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{8,}/g, // OpenAI/Anthropic-style keys
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe secret and restricted keys
  /\b(?:AKIA|ASIA)[0-9A-Z]{12,}/g, // AWS access key IDs (long-term and temporary)
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained tokens
  /\bAIza[0-9A-Za-z_-]{20,}/g, // Google API keys
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack tokens
  /\bxai-[A-Za-z0-9]{20,}/g, // xAI keys
  /(?<pre>Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g, // bearer tokens
  /(?<pre>\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]+(?<post>@)/gi, // passwords in URLs
  // Passwords in DSNs, query strings and flags: `;password=x`, `?pwd=x`, `--password=x`.
  // Not keyword arguments: `password=None`, `f(password=self.password)`.
  /(?<pre>(?<=^|[;?&"'\s-])(?<![(,]\s*)(?:password|passwd|pwd)=)(?![{$%<(])(?![A-Za-z_][A-Za-z_.]*(?:[\s,)]|$))[^;&'"\s,)]+/gim,
  // A quoted string assigned to a secret name: `password = 'x'`, `DB_PASS => "x"`,
  // `"token": "x"`, `apiKey := "x"`. Only literals: `os.getenv(...)` or
  // `req.body.password` is code, and `"$(cmd)"` or `"{{ var }}"` is interpolation.
  new RegExp(String.raw`(?<pre>${SECRET_NAME}\s*(?:=>|:=|[:=])\s*(?<q>["'${'`'}]))(?![$%]|\{\{|#\{)(?:(?!\k<q>)[^\\\n]|\\.){6,}(?<post>\k<q>)`, 'gi'),
  // An unquoted value on a config line (.env, YAML, INI): `DB_PASSWORD=x`,
  // `password: x`. Only whole-line values with a digit and no brackets, so
  // `password: string` (a type), `password: ${DB_PASSWORD}` or `token = t[:-1]`
  // is left alone.
  new RegExp(String.raw`(?<pre>^[ \t]*(?:export[ \t]+)?${SECRET_NAME}[ \t]*[:=][ \t]*)(?=[^\s'"]*\d)[^\s'"#;,$()[\]{}<>]{6,}(?=[ \t]*(?:#.*)?$)`, 'gim'),
  ENV_SECRET,
]

const EXT_LANG = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', tsx: 'tsx',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
  cs: 'csharp', php: 'php', ex: 'elixir', exs: 'elixir',
  pl: 'perl', pm: 'perl', t: 'perl', cgi: 'perl', psgi: 'perl',
  sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql',
  html: 'html', css: 'css', scss: 'scss', vue: 'vue', svelte: 'svelte',
  json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'toml', xml: 'xml', md: 'markdown',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', swift: 'swift', scala: 'scala',
}

// ------------------------------------------------------------
// Escaping helpers. report.json is untrusted input: neutralize raw
// HTML everywhere, and keep table cells and headings on one line.
// ------------------------------------------------------------

function str(v) {
  return v === undefined || v === null ? '' : String(v)
}

// A code span as CommonMark defines it: a backtick run closed by a run of
// the same length, neither run touching another backtick. The opening run
// also must not follow a backslash (an escaped backtick opens nothing); when
// that guess is wrong the text is merely over-escaped, never under-escaped.
const CODE_SPAN = /(?<![`\\])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g

/**
 * Prose (descriptions, suggestions): keep Markdown, but block raw HTML by
 * escaping "<" where it could open a tag or comment. Code spans are left
 * alone, since their content is shown literally anyway.
 */
function prose(v) {
  const s = str(v)
  const escapeTags = (t) => t.replace(/<(?=[A-Za-z/!?])/g, '&lt;')
  let out = ''
  let last = 0
  for (const m of s.matchAll(CODE_SPAN)) {
    out += escapeTags(s.slice(last, m.index)) + m[0]
    last = m.index + m[0].length
  }
  return out + escapeTags(s.slice(last))
}

/** Single-line text (headings, list items). */
function inline(v) {
  return prose(v).replace(/\s*\n\s*/g, ' ').trim()
}

/** Table cell text. */
function cell(v) {
  return inline(v).replace(/\|/g, '\\|')
}

/** Inline code span that survives backticks inside the value. */
function code(v) {
  const s = str(v).replace(/\s*\n\s*/g, ' ').trim()
  const longest = Math.max(0, ...(s.match(/`+/g) || []).map((m) => m.length))
  const fence = '`'.repeat(longest + 1)
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${s}${pad}${fence}`
}

/** Fenced code block that survives backtick fences inside the snippet. */
function codeBlock(text, lang) {
  const longest = Math.max(0, ...(text.match(/`{3,}/g) || []).map((m) => m.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${lang || ''}\n${text.replace(/\s+$/, '')}\n${fence}`
}

/** A count or score from the report, or "?" if it isn't a number. */
function num(v) {
  if (v === undefined || v === null || v === '') return '?'
  const n = Number(v)
  return Number.isFinite(n) ? String(n) : '?'
}

function langFor(file) {
  const m = /\.([A-Za-z0-9]+)$/.exec(str(file))
  return m ? EXT_LANG[m[1].toLowerCase()] || '' : ''
}

// ------------------------------------------------------------
// Redaction
// ------------------------------------------------------------

// The secret value inside a pattern match, without the kept `pre` and `post` text.
function matchedValue(match, groups = {}) {
  const { pre = '', post = '' } = groups
  return { pre, post, value: match.slice(pre.length, match.length - post.length) }
}

// The shell's working-directory variables hold a path, not a password:
// `PWD=/var/www/app`, `OLDPWD=/srv/build42`. `DB_PWD` or `;PWD=x` with any other
// value is still a secret.
function isWorkingDirectory(pre, value) {
  return /(?<![A-Za-z0-9_])(?:old)?pwd["'`]?\s*(?:=>|:=|[:=])\s*["'`]?$/i.test(pre) && /^[/~]/.test(value)
}

function maskSecrets(text) {
  let out = text
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (...m) => {
      const groups = typeof m[m.length - 1] === 'object' ? m[m.length - 1] : {}
      const { pre, post, value } = matchedValue(m[0], groups)
      if (isWorkingDirectory(pre, value)) return m[0]
      return `${pre}${REDACTED}${post}`
    })
  }
  return out
}

/**
 * Values to mask everywhere in the export, not only where they were found:
 * the analyzer often repeats a secret in the title or description.
 * - Every quoted literal (6+ characters) in a snippet that is withheld because
 *   it may hold a secret. Masking a harmless literal too (a user name, a host)
 *   is the accepted cost.
 * - Every value the secret patterns match in any snippet, such as an unquoted
 *   `.env` value, which a description may repeat without its key.
 */
function withheldLiterals(issues) {
  const literals = new Set()
  for (const issue of issues) {
    const snippet = str(issue.codeSnippet)
    if (SECRET_DIMENSIONS.has(issue.dimension)) {
      for (const m of snippet.matchAll(/(["'`])([^"'`\s]{6,})\1/g)) literals.add(m[2])
    }
    for (const re of SECRET_PATTERNS) {
      for (const m of snippet.matchAll(re)) {
        const { pre, value } = matchedValue(m[0], m.groups)
        if (isWorkingDirectory(pre, value)) continue
        // A plain word ("password") may be a false match: masking it everywhere
        // would spread the mistake to ordinary text, so it's only masked here.
        if (re === ENV_SECRET || !/^[A-Za-z]+$/.test(value)) literals.add(value)
      }
    }
  }
  for (const lit of literals) if (lit === REDACTED || lit.length < 6) literals.delete(lit)
  // Longest first, so a literal that contains another is masked whole.
  return [...literals].sort((a, b) => b.length - a.length)
}

/** Returns the function that masks secrets in issue text (identity when redaction is off). */
function makeRedactor(issues, redact) {
  if (!redact) return str
  const literals = withheldLiterals(issues)
  return (v) => {
    // Known literals first, so a pattern can't mask part of one and hide the rest.
    let out = str(v)
    for (const lit of literals) out = out.split(lit).join(REDACTED)
    return maskSecrets(out)
  }
}

function snippetFor(issue, opts) {
  const snippet = str(issue.codeSnippet)
  if (!snippet.trim()) return null
  if (!opts.redact) return snippet
  if (SECRET_DIMENSIONS.has(issue.dimension)) return null // withheld entirely
  return opts.mask(snippet)
}

// ------------------------------------------------------------
// Report helpers
// ------------------------------------------------------------

function location(issue) {
  const file = str(issue.file)
  if (!issue.line) return file
  return issue.endLine && issue.endLine !== issue.line
    ? `${file}:${issue.line}-${issue.endLine}`
    : `${file}:${issue.line}`
}

/** `file:line` as code, linked to the exact lines when a link base is known. */
function locationLink(issue, linkBase) {
  const text = code(location(issue))
  if (!linkBase || !issue.file) return text
  const filePath = str(issue.file).split('/').map(encodeURIComponent).join('/')
  let anchor = ''
  if (issue.line) {
    anchor = issue.endLine && issue.endLine !== issue.line
      ? `#L${issue.line}-L${issue.endLine}`
      : `#L${issue.line}`
  }
  return `[${text}](${linkBase}/${filePath}${anchor})`
}

/** Known severity in lowercase ("Critical" → "critical"), or null. */
function severityOf(issue) {
  const s = str(issue.severity).trim().toLowerCase()
  return SEVERITIES.includes(s) ? s : null
}

/**
 * Rank for sorting and --min-severity. An unknown severity ranks with low:
 * listed by default (under "Other"), and counted as not shown when a higher
 * --min-severity filters low out, so no issue disappears without a note.
 */
function severityRank(issue) {
  const s = severityOf(issue)
  return s ? SEVERITIES.indexOf(s) : SEVERITIES.length - 1
}

function sortIssues(issues) {
  return [...issues].sort((a, b) =>
    severityRank(a) - severityRank(b) ||
    str(a.file).localeCompare(str(b.file)) ||
    (a.line || 0) - (b.line || 0))
}

/** Directories with issues, up to `maxDepth` below the root, worst first. */
function hotspotDirectories(tree, maxDepth = 2, limit = 10) {
  const out = []
  const walk = (node, depth) => {
    if (!node || node.type !== 'directory') return
    if (depth > 0 && node.issueCount > 0) out.push(node)
    if (depth < maxDepth) for (const c of node.children || []) walk(c, depth + 1)
  }
  walk(tree, 0)
  const sevScore = (n) => {
    const b = n.bySeverity || {}
    const c = (v) => Number(v) || 0
    return c(b.critical) * 1000 + c(b.high) * 100 + c(b.medium) * 10 + c(b.low)
  }
  return out.sort((a, b) => sevScore(b) - sevScore(a) || b.issueCount - a.issueCount).slice(0, limit)
}

function countBy(issues, keyFn) {
  const counts = {}
  for (const i of issues) {
    const k = keyFn(i)
    counts[k] = (counts[k] || 0) + 1
  }
  return counts
}

// ------------------------------------------------------------
// Rendering
// ------------------------------------------------------------

function renderHeader(report, lines) {
  const name = report.projectRoot ? str(report.projectRoot).split(/[\\/]/).filter(Boolean).pop() : 'project'
  const o = report.overall || {}
  lines.push(`# CodeView report: ${inline(name)}`, '')

  const meta = []
  if (report.generatedAt) meta.push(`**Generated:** ${inline(report.generatedAt)}`)
  if (report.gitBranch || report.lastCommit) {
    const parts = []
    if (report.gitBranch) parts.push(code(report.gitBranch))
    if (report.lastCommit) parts.push(`at ${code(str(report.lastCommit).slice(0, 12))}`)
    meta.push(`**Branch:** ${parts.join(' ')}`)
  }
  const ts = report.techStack || {}
  if (ts.primary) {
    const stack = [ts.primary, ...(ts.frameworks || [])].map(inline).join(', ')
    meta.push(`**Tech stack:** ${stack}${ts.runtime ? ` (runtime: ${inline(ts.runtime)})` : ''}`)
  }
  for (const m of meta) lines.push(`${m}  `)
  if (meta.length) lines.push('')

  const status = STATUS_LABEL[o.status] || inline(o.status || 'unknown')
  lines.push(
    `**Overall: ${status}, score ${num(o.score)}/100.** ` +
    `${num(o.totalIssues ?? (report.issues || []).length)} issues in ` +
    `${num(o.analyzedFiles)} analyzed files (of ${num(o.totalFiles)}).`,
    '',
  )
}

function renderSummary(report, lines) {
  const issues = report.issues || []
  const o = report.overall || {}
  const bySev = o.bySeverity || countBy(issues, (i) => severityOf(i) || 'other')
  const byCat = countBy(issues, (i) => i.category)
  const otherSev = issues.filter((i) => !severityOf(i)).length

  lines.push('## Summary', '')
  lines.push('| Severity | Issues |', '| --- | ---: |')
  for (const s of SEVERITIES) lines.push(`| ${s} | ${num(bySev[s] || 0)} |`)
  if (otherSev) lines.push(`| other | ${otherSev} |`)
  lines.push('')

  lines.push('| Category | Issues |', '| --- | ---: |')
  for (const c of CATEGORIES) lines.push(`| ${c} | ${byCat[c] || 0} |`)
  lines.push('')

  const byDim = Object.entries(o.byDimension || countBy(issues, (i) => i.dimension))
    .filter(([, n]) => Number(n) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
  if (byDim.length) {
    lines.push('| Top dimensions | Issues |', '| --- | ---: |')
    for (const [d, n] of byDim) lines.push(`| ${cell(d)} | ${num(n)} |`)
    lines.push('')
  }

  const hot = hotspotDirectories(report.tree)
  if (hot.length) {
    lines.push('| Folders with the most severe issues | Status | Critical | High | Medium | Low |')
    lines.push('| --- | --- | ---: | ---: | ---: | ---: |')
    for (const n of hot) {
      const b = n.bySeverity || {}
      lines.push(`| ${code(str(n.path || n.name) + '/')} | ${cell(n.status)} | ${num(b.critical || 0)} | ${num(b.high || 0)} | ${num(b.medium || 0)} | ${num(b.low || 0)} |`)
    }
    lines.push('')
  }
}

/**
 * A web link becomes an autolink. Anything else (a CVE or CWE ID, a linter
 * rule name) is shown as code: wrapped in <...> without a URL scheme, it
 * would be parsed as an HTML tag and dropped by the renderer.
 */
function reference(r) {
  const s = str(r).trim()
  return /^https?:\/\/\S+$/i.test(s) ? `<${s.replace(/[<>]/g, '')}>` : code(s)
}

function renderIssue(issue, opts, lines) {
  const tags = [issue.severity, issue.category, issue.dimension].filter(Boolean).map(inline)
  if (issue.confidence === 'medium' || issue.confidence === 'low') tags.push(`${issue.confidence} confidence`)

  lines.push(`#### ${inline(issue.id)}: ${inline(opts.mask(issue.title))}`, '')
  lines.push(`${locationLink(issue, opts.linkBase)} · ${tags.join(' · ')}`, '')
  if (issue.description) lines.push(prose(opts.mask(issue.description)), '')

  const snippet = snippetFor(issue, opts)
  if (snippet) {
    lines.push(codeBlock(snippet, langFor(issue.file)), '')
  } else if (issue.codeSnippet && opts.redact) {
    lines.push('_Code snippet withheld because it may contain a secret. See the location above._', '')
  }

  if (issue.suggestion) lines.push(`**Suggestion:** ${prose(opts.mask(issue.suggestion))}`, '')
  const refs = (Array.isArray(issue.references) ? issue.references : []).filter(Boolean)
  if (refs.length) {
    lines.push('**References:**', '')
    for (const r of refs) lines.push(`- ${reference(r)}`)
    lines.push('')
  }
}

function renderIssues(issues, opts, lines) {
  lines.push('## Issues', '')
  if (!issues.length) {
    lines.push('No issues at or above the selected severity.', '')
    return
  }
  for (const sev of SEVERITIES) {
    const group = issues.filter((i) => severityOf(i) === sev)
    if (!group.length) continue
    const collapse = sev === 'low' && !opts.expandLow
    if (collapse) {
      lines.push('<details>', `<summary><strong>Low (${group.length})</strong></summary>`, '')
    } else {
      lines.push(`### ${sev[0].toUpperCase()}${sev.slice(1)} (${group.length})`, '')
    }
    for (const issue of group) renderIssue(issue, opts, lines)
    if (collapse) lines.push('</details>', '')
  }
  const other = issues.filter((i) => !severityOf(i))
  if (other.length) {
    lines.push(`### Other (${other.length})`, '')
    for (const issue of other) renderIssue(issue, opts, lines)
  }
}

function renderTasks(issues, opts, lines) {
  lines.push('## Fix list', '')
  if (!issues.length) {
    lines.push('No issues at or above the selected severity.', '')
    return
  }
  for (const issue of issues) {
    const conf = issue.confidence === 'medium' || issue.confidence === 'low' ? `, ${issue.confidence} confidence` : ''
    lines.push(`- [ ] **${inline(issue.severity || 'unknown')}** ${inline(opts.mask(issue.title))}: ${locationLink(issue, opts.linkBase)} (${inline(issue.id)}, ${inline(issue.dimension)}${conf})`)
    if (issue.suggestion) lines.push(`    - Fix: ${inline(opts.mask(issue.suggestion))}`)
  }
  lines.push('')
}

/**
 * @param {object} report  Parsed report.json
 * @param {object} [options]
 * @param {string} [options.minSeverity]  Lowest severity to list ('critical'..'low'). Default 'low'.
 * @param {boolean} [options.redact]      Mask secrets in snippets. Default true.
 * @param {boolean} [options.tasks]       Render issues as a checklist instead of full sections.
 * @param {boolean} [options.expandLow]   Don't collapse low-severity issues into <details>.
 * @param {string} [options.linkBase]     e.g. https://github.com/org/repo/blob/<sha>; enables file:line links.
 * @returns {string} Markdown
 */
function reportToMarkdown(report, options = {}) {
  const opts = {
    minSeverity: 'low',
    redact: true,
    tasks: false,
    expandLow: false,
    linkBase: null,
    ...options,
  }
  if (!SEVERITIES.includes(opts.minSeverity)) {
    throw new Error(`minSeverity must be one of: ${SEVERITIES.join(', ')}`)
  }
  if (!report || typeof report !== 'object' || !Array.isArray(report.issues)) {
    throw new Error('Not a CodeView report: missing "issues" array')
  }

  opts.mask = makeRedactor(report.issues, opts.redact)
  const maxRank = SEVERITIES.indexOf(opts.minSeverity)
  const listed = sortIssues(report.issues).filter((i) => severityRank(i) <= maxRank)

  const lines = []
  renderHeader(report, lines)
  renderSummary(report, lines)

  if (opts.minSeverity !== 'low') {
    const hidden = report.issues.length - listed.length
    lines.push(`_Listing ${opts.minSeverity} severity and above: ${listed.length} of ${report.issues.length} issues (${hidden} not shown)._`, '')
  }

  if (opts.tasks) renderTasks(listed, opts, lines)
  else renderIssues(listed, opts, lines)

  lines.push('---', '', '_Exported from `.codeview/report.json` by `codeview export`._', '')
  return lines.join('\n')
}

/**
 * Build a GitHub blob URL base from a git remote URL and commit SHA.
 * Returns null for non-GitHub remotes or a missing commit.
 */
function githubLinkBase(remoteUrl, commit) {
  if (!remoteUrl || !commit || !/^[0-9a-f]{7,40}$/i.test(commit)) return null
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(remoteUrl.trim())
  if (!m) return null
  return `https://github.com/${m[1]}/${m[2]}/blob/${commit}`
}

module.exports = { reportToMarkdown, githubLinkBase, SEVERITIES }
