#!/usr/bin/env node
/**
 * Score a CodeView report against a fixture's answer key.
 *
 * Usage:
 *   node fixtures/score.js <answer-key.expected.json> <report.json> [--min-recall 0.8] [--json]
 *
 * Answer key format (see fixtures/README.md):
 *   mustFind[]     planted issues the scan should report (scored as recall)
 *   niceToFind[]   real but minor issues (reported, not scored)
 *   mustNotFlag[]  places a correct scan must leave alone (any hit fails)
 *   maxSeverityOfOtherFindings  findings that match nothing above and are
 *                  more severe than this fail the run (null = review by hand)
 *
 * Exit code: 0 when recall >= --min-recall, no mustNotFlag entry was hit, no
 * other finding exceeds maxSeverityOfOtherFindings and the tech stack matches;
 * 1 otherwise; 2 on usage or input errors. Zero dependencies (Node >= 18).
 */

const fs = require('node:fs')

const SEVERITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 }
const DEFAULT_TOLERANCE = 3

function usage(msg) {
  if (msg) console.error(`error: ${msg}`)
  console.error('usage: node fixtures/score.js <answer-key.expected.json> <report.json> [--min-recall 0.8 | --min-recall=0.8] [--json]')
  process.exit(2)
}

function readJson(file, what) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch (err) {
    usage(`cannot read ${what} ${file}: ${err.message}`)
  }
}

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '')
}

/** Does the issue's position fall within the entry's line window? */
function lineMatches(entry, issue, { allowRange }) {
  if (entry.line === undefined) return true
  const tolerance = entry.tolerance ?? DEFAULT_TOLERANCE
  if (Math.abs(issue.line - entry.line) <= tolerance) return true
  // A multi-line issue that spans the expected line also counts (mustFind only:
  // for mustNotFlag a wide span would blame a correct line by accident).
  return allowRange && issue.endLine !== undefined && issue.line <= entry.line && entry.line <= issue.endLine
}

function kindMatches(entry, issue) {
  const dims = entry.dimensions
  const cats = entry.categories
  if (!dims && !cats) return true
  return (dims && dims.includes(issue.dimension)) || (cats && cats.includes(issue.category))
}

/**
 * Order candidates so the most specific one wins: closest starting line first
 * (an issue that only spans the line through a wide range comes last), then
 * the most severe. Without this, a broad multi-line finding listed earlier in
 * the report would be credited instead of the precise one.
 */
function byCloseness(entry) {
  const distance = i => {
    if (entry.line === undefined) return 0
    const d = Math.abs(i.line - entry.line)
    return d <= (entry.tolerance ?? DEFAULT_TOLERANCE) ? d : 1000 + d
  }
  return (a, b) => distance(a) - distance(b) ||
    (SEVERITY_RANK[b.severity] ?? -1) - (SEVERITY_RANK[a.severity] ?? -1)
}

/** For mustFind / niceToFind: best match is one with the right kind, else one at the right place. */
function findMatch(entry, issues) {
  const atPlace = issues
    .filter(i => normalizePath(i.file) === normalizePath(entry.file) && lineMatches(entry, i, { allowRange: true }))
    .sort(byCloseness(entry))
  const exact = atPlace.find(i => kindMatches(entry, i))
  if (exact) return { status: 'found', issue: exact }
  if (atPlace.length) return { status: 'located', issue: atPlace[0] }
  return { status: 'missed' }
}

function hitsMustNotFlag(entry, issue) {
  const file = normalizePath(issue.file)
  const path = normalizePath(entry.path)
  const inPath = path === '' || (path.endsWith('/') ? file.startsWith(path) : file === path)
  return inPath && lineMatches(entry, issue, { allowRange: false }) && kindMatches(entry, issue)
}

/** Accepts `--min-recall 0.9` and `--min-recall=0.9`; the value must be in [0, 1]. */
function parseMinRecall(args) {
  let raw
  for (const [i, a] of args.entries()) {
    if (a === '--min-recall') raw = args[i + 1] ?? ''
    else if (a.startsWith('--min-recall=')) raw = a.slice('--min-recall='.length)
  }
  if (raw === undefined) return 0.8
  const n = Number(raw)
  if (raw.trim() === '' || raw.startsWith('--') || !Number.isFinite(n) || n < 0 || n > 1) {
    usage(`--min-recall needs a number from 0 to 1 (got ${JSON.stringify(raw)})`)
  }
  return n
}

function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const minRecall = parseMinRecall(args)
  const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--min-recall')
  if (positional.length !== 2) usage()

  const key = readJson(positional[0], 'answer key')
  const report = readJson(positional[1], 'report')
  const issues = Array.isArray(report.issues) ? report.issues : usage('report has no issues array')

  const score = list => (list || []).map(entry => ({ entry, ...findMatch(entry, issues) }))
  const must = score(key.mustFind)
  const nice = score(key.niceToFind)

  const falsePositives = []
  for (const entry of key.mustNotFlag || []) {
    for (const issue of issues) {
      if (hitsMustNotFlag(entry, issue)) falsePositives.push({ entry, issue })
    }
  }

  // Issues that matched nothing in the key: review by hand, or fail if too severe.
  // Every issue at a planted location counts as accounted for, including
  // duplicates and ones filed under a different dimension.
  // Tracked by object, not id: ids may be missing or repeated in a report.
  const accounted = new Set()
  for (const entry of [...(key.mustFind || []), ...(key.niceToFind || [])]) {
    for (const i of issues) {
      if (normalizePath(i.file) === normalizePath(entry.file) && lineMatches(entry, i, { allowRange: true })) accounted.add(i)
    }
  }
  for (const fp of falsePositives) accounted.add(fp.issue)
  const other = issues.filter(i => !accounted.has(i))
  const maxOther = key.maxSeverityOfOtherFindings
  const tooSevere = maxOther
    ? other.filter(i => SEVERITY_RANK[i.severity] > SEVERITY_RANK[maxOther])
    : []

  const underRated = must.filter(r => r.status === 'found' && r.entry.minSeverity &&
    SEVERITY_RANK[r.issue.severity] < SEVERITY_RANK[r.entry.minSeverity])

  const found = must.filter(r => r.status === 'found').length
  const located = must.filter(r => r.status !== 'missed').length
  const recall = must.length ? found / must.length : null

  const ts = report.techStack || {}
  const techChecks = []
  if (key.techStack?.primary) {
    techChecks.push({ check: `primary is ${key.techStack.primary}`, ok: String(ts.primary ?? '').toLowerCase() === key.techStack.primary.toLowerCase(), actual: ts.primary })
  }
  for (const fw of key.techStack?.frameworks || []) {
    const ok = (ts.frameworks || []).some(f => String(f).toLowerCase().includes(fw.toLowerCase()))
    techChecks.push({ check: `frameworks include ${fw}`, ok, actual: ts.frameworks })
  }

  const pass = (recall === null || recall >= minRecall) && falsePositives.length === 0 &&
    tooSevere.length === 0 && techChecks.every(t => t.ok)

  if (json) {
    console.log(JSON.stringify({
      fixture: key.fixture, pass, recall, minRecall,
      mustFind: { total: must.length, found, located },
      niceToFind: { total: nice.length, found: nice.filter(r => r.status === 'found').length },
      falsePositives: falsePositives.map(fp => ({ issue: fp.issue.id, file: fp.issue.file, line: fp.issue.line, dimension: fp.issue.dimension, why: fp.entry.why })),
      missed: must.filter(r => r.status === 'missed').map(r => r.entry.id),
      wrongDimension: must.filter(r => r.status === 'located').map(r => ({ id: r.entry.id, got: r.issue.dimension })),
      underRated: underRated.map(r => ({ id: r.entry.id, expected: r.entry.minSeverity, got: r.issue.severity })),
      otherFindings: other.map(i => ({ id: i.id, file: i.file, line: i.line, dimension: i.dimension, severity: i.severity, title: i.title })),
      tooSevere: tooSevere.map(i => i.id),
      techStack: techChecks,
    }, null, 2))
    process.exitCode = pass ? 0 : 1
    return
  }

  const pct = n => `${Math.round(n * 100)}%`
  const out = []
  out.push(`Fixture: ${key.fixture}  (${issues.length} findings in report)`)
  out.push('')
  for (const t of techChecks) out.push(`${t.ok ? 'ok  ' : 'FAIL'} tech stack: ${t.check}${t.ok ? '' : ` (got ${JSON.stringify(t.actual)})`}`)
  if (techChecks.length) out.push('')

  if (must.length) {
    out.push(`Planted issues found: ${found}/${must.length} (recall ${pct(recall)}; ${located}/${must.length} located at the right line)`)
    for (const r of must) {
      const mark = r.status === 'found' ? 'ok  ' : r.status === 'located' ? 'DIM ' : 'MISS'
      const where = `${r.entry.file}${r.entry.line ? ':' + r.entry.line : ''}`
      let note = ''
      if (r.status === 'located') note = ` [reported as ${r.issue.dimension}]`
      if (underRated.includes(r)) note += ` [severity ${r.issue.severity}, expected >= ${r.entry.minSeverity}]`
      out.push(`  ${mark} ${r.entry.id} ${where}  ${r.entry.why}${note}`)
    }
    out.push('')
  }
  if (nice.length) {
    out.push(`Minor issues found (not scored): ${nice.filter(r => r.status === 'found').length}/${nice.length}`)
    for (const r of nice) out.push(`  ${r.status === 'found' ? 'ok  ' : '-   '} ${r.entry.id} ${r.entry.why}`)
    out.push('')
  }
  out.push(`False positives on known-correct code: ${falsePositives.length}`)
  for (const fp of falsePositives) {
    out.push(`  FP   ${fp.issue.id ?? '(no id)'} ${fp.issue.file}:${fp.issue.line} ${fp.issue.dimension}: ${fp.issue.title}`)
    out.push(`       why it's wrong: ${fp.entry.why}`)
  }
  out.push('')
  out.push(`Other findings (review by hand): ${other.length}${maxOther ? `, ${tooSevere.length} above ${maxOther}` : ''}`)
  for (const i of other) {
    out.push(`  ${tooSevere.includes(i) ? 'HIGH' : '    '} ${i.id ?? '(no id)'} ${i.file}:${i.line} [${i.severity}] ${i.dimension}: ${i.title}`)
  }
  out.push('')
  out.push(pass ? 'RESULT: pass' : 'RESULT: FAIL')
  console.log(out.join('\n'))
  // exitCode, not exit(): exit() can cut off output piped to another program
  process.exitCode = pass ? 0 : 1
}

main()
