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

// Common secret shapes, masked in every snippet when redaction is on.
// `keep` is a leading capture group to preserve (e.g. "Bearer ").
const SECRET_PATTERNS = [
  { re: /\bsk-[A-Za-z0-9_-]{8,}/g }, // OpenAI-style keys
  { re: /\bAKIA[0-9A-Z]{12,}/g }, // AWS access key IDs
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g }, // GitHub tokens
  { re: /\bAIza[0-9A-Za-z_-]{20,}/g }, // Google API keys
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g }, // Slack tokens
  { re: /\bxai-[A-Za-z0-9]{20,}/g }, // xAI keys
  { re: /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g, keep: true }, // bearer tokens
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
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

/**
 * Prose (descriptions, suggestions): keep Markdown, but block raw HTML by
 * escaping "<" where it could open a tag or comment. Code spans are left
 * alone, since their content is shown literally anyway.
 */
function prose(v) {
  return str(v)
    .split(/(`+[^`]*?`+)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/<(?=[A-Za-z/!?])/g, '&lt;')))
    .join('')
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

function langFor(file) {
  const m = /\.([A-Za-z0-9]+)$/.exec(str(file))
  return m ? EXT_LANG[m[1].toLowerCase()] || '' : ''
}

// ------------------------------------------------------------
// Redaction
// ------------------------------------------------------------

function maskSecrets(text) {
  let out = text
  for (const { re, keep } of SECRET_PATTERNS) {
    out = out.replace(re, (...m) => (keep ? `${m[1]}[REDACTED]` : '[REDACTED]'))
  }
  return out
}

function snippetFor(issue, redact) {
  const snippet = str(issue.codeSnippet)
  if (!snippet.trim()) return null
  if (!redact) return snippet
  if (SECRET_DIMENSIONS.has(issue.dimension)) return null // withheld entirely
  return maskSecrets(snippet)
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

function severityRank(sev) {
  const i = SEVERITIES.indexOf(sev)
  return i < 0 ? SEVERITIES.length : i
}

function sortIssues(issues) {
  return [...issues].sort((a, b) =>
    severityRank(a.severity) - severityRank(b.severity) ||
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
    return (b.critical || 0) * 1000 + (b.high || 0) * 100 + (b.medium || 0) * 10 + (b.low || 0)
  }
  return out.sort((a, b) => sevScore(b) - sevScore(a) || b.issueCount - a.issueCount).slice(0, limit)
}

function countBy(issues, key) {
  const counts = {}
  for (const i of issues) counts[i[key]] = (counts[i[key]] || 0) + 1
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
    `**Overall: ${status}, score ${o.score ?? '?'}/100.** ` +
    `${o.totalIssues ?? (report.issues || []).length} issues in ` +
    `${o.analyzedFiles ?? '?'} analyzed files (of ${o.totalFiles ?? '?'}).`,
    '',
  )
}

function renderSummary(report, lines) {
  const issues = report.issues || []
  const o = report.overall || {}
  const bySev = o.bySeverity || countBy(issues, 'severity')
  const byCat = countBy(issues, 'category')

  lines.push('## Summary', '')
  lines.push('| Severity | Issues |', '| --- | ---: |')
  for (const s of SEVERITIES) lines.push(`| ${s} | ${bySev[s] || 0} |`)
  lines.push('')

  lines.push('| Category | Issues |', '| --- | ---: |')
  for (const c of CATEGORIES) lines.push(`| ${c} | ${byCat[c] || 0} |`)
  lines.push('')

  const byDim = Object.entries(o.byDimension || countBy(issues, 'dimension'))
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
  if (byDim.length) {
    lines.push('| Top dimensions | Issues |', '| --- | ---: |')
    for (const [d, n] of byDim) lines.push(`| ${cell(d)} | ${n} |`)
    lines.push('')
  }

  const hot = hotspotDirectories(report.tree)
  if (hot.length) {
    lines.push('| Folders with the most severe issues | Status | Critical | High | Medium | Low |')
    lines.push('| --- | --- | ---: | ---: | ---: | ---: |')
    for (const n of hot) {
      const b = n.bySeverity || {}
      lines.push(`| ${code(str(n.path || n.name) + '/')} | ${cell(n.status)} | ${b.critical || 0} | ${b.high || 0} | ${b.medium || 0} | ${b.low || 0} |`)
    }
    lines.push('')
  }
}

function renderIssue(issue, opts, lines) {
  const tags = [issue.severity, issue.category, issue.dimension].filter(Boolean).map(inline)
  if (issue.confidence === 'medium' || issue.confidence === 'low') tags.push(`${issue.confidence} confidence`)

  lines.push(`#### ${inline(issue.id)}: ${inline(issue.title)}`, '')
  lines.push(`${locationLink(issue, opts.linkBase)} · ${tags.join(' · ')}`, '')
  if (issue.description) lines.push(prose(issue.description), '')

  const snippet = snippetFor(issue, opts.redact)
  if (snippet) {
    lines.push(codeBlock(snippet, langFor(issue.file)), '')
  } else if (issue.codeSnippet && opts.redact) {
    lines.push('_Code snippet withheld because it may contain a secret. See the location above._', '')
  }

  if (issue.suggestion) lines.push(`**Suggestion:** ${prose(issue.suggestion)}`, '')
  const refs = (issue.references || []).filter(Boolean)
  if (refs.length) {
    lines.push('**References:**', '')
    for (const r of refs) lines.push(`- <${str(r).replace(/[<>\s]/g, '')}>`)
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
    const group = issues.filter((i) => i.severity === sev)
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
  const other = issues.filter((i) => !SEVERITIES.includes(i.severity))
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
    lines.push(`- [ ] **${inline(issue.severity)}** ${inline(issue.title)}: ${locationLink(issue, opts.linkBase)} (${inline(issue.id)}, ${inline(issue.dimension)}${conf})`)
    if (issue.suggestion) lines.push(`    - Fix: ${inline(issue.suggestion)}`)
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

  const maxRank = severityRank(opts.minSeverity)
  const listed = sortIssues(report.issues).filter((i) => severityRank(i.severity) <= maxRank)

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
