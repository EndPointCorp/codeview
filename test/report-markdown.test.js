// Tests for lib/report-markdown.js. Run with: npm test (Node's built-in runner, no dependencies).

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { reportToMarkdown, githubLinkBase } = require('../lib/report-markdown')

const issue = (fields) => ({
  id: 'i001', file: 'lib/App.pm', line: 10, severity: 'high', category: 'security',
  dimension: 'input-validation-gaps', title: 'Title', description: 'Description.', ...fields,
})
const md = (issues, options, extra) => reportToMarkdown({ projectRoot: '/x/demo', issues, ...extra }, options)

test('a secret quoted in a withheld snippet is masked in the title, description and suggestion', () => {
  const issues = [issue({
    dimension: 'sensitive-data-exposure',
    title: "Hardcoded password 'Wint3r-Sal3s-2019'",
    description: 'The password `Wint3r-Sal3s-2019` is committed.',
    codeSnippet: "my $PASS = 'Wint3r-Sal3s-2019';",
    suggestion: 'Rotate Wint3r-Sal3s-2019 and load it from the environment.',
  })]
  for (const options of [{}, { tasks: true }]) {
    const out = md(issues, options)
    assert.ok(!out.includes('Wint3r-Sal3s-2019'), out)
    assert.ok(out.includes('[REDACTED]'))
  }
  assert.ok(md(issues).includes('Code snippet withheld'))
})

test('common secret formats are masked in every text field', () => {
  const secrets = [
    'sk-proj-abcdefghijklmnop',
    'sk_live_51Habcdefghijklmnop',
    'AKIAABCDEFGHIJKLMNOP',
    'ASIAABCDEFGHIJKLMNOP',
    'ghp_abcdefghijklmnopqrstuvwxyz0123',
    'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz',
  ]
  const text = secrets.join(' ')
  const out = md([issue({ title: text, description: text, suggestion: text, codeSnippet: text })])
  for (const s of secrets) assert.ok(!out.includes(s), s)

  const conn = md([issue({
    dimension: 'hardcoded-configuration',
    description: 'Uses postgres://app:S3cretPassw0rd@db.internal/prod',
    codeSnippet: "my $dsn = 'dbi:Pg:dbname=shop;password=An0therS3cret';\nmy $auth = 'Bearer abcdefghijklmnopqrstuvwxyz';",
  })])
  assert.ok(!conn.includes('S3cretPassw0rd'))
  assert.ok(!conn.includes('An0therS3cret'))
  assert.ok(!conn.includes('abcdefghijklmnopqrstuvwxyz'))
  assert.ok(conn.includes('postgres://app:[REDACTED]@db.internal/prod'), 'keeps the URL around the password')
  assert.ok(conn.includes('password=[REDACTED]'))
  assert.ok(conn.includes('Bearer [REDACTED]'))
})

test('values assigned to secret-sounding keys are masked, variables and prose are not', () => {
  const secrets = {
    'password: Hunter2Secret': 'Hunter2Secret',
    "my $PASS = 'Wint3r-Sal3s-2019';": 'Wint3r-Sal3s-2019',
    'DB_PASSWORD=Sup3rS3cretValue': 'Sup3rS3cretValue',
    'api_key => "abcd1234efgh"': 'abcd1234efgh',
    '{"token": "tok_9f8e7d6c5b"}': 'tok_9f8e7d6c5b',
    'SECRET_KEY = "django-insecure-xyz123"': 'django-insecure-xyz123',
  }
  for (const [line, value] of Object.entries(secrets)) {
    const out = md([issue({ dimension: 'hardcoded-configuration', codeSnippet: line, description: `Found ${line} here.` })])
    assert.ok(!out.includes(value), `${line}\n${out}`)
  }
  const kept = [
    'my $dbh = DBI->connect($DSN, $USER, $PASS);',
    'password => $cfg{db_password},',
    'my ($password) = @_;',
    'return md5_hex($password);',
    'if ($token eq $expected) { ... }',
    'token_count = 42',
  ]
  const out = md([issue({ codeSnippet: kept.join('\n'), description: 'The password is hardcoded and the token never expires.' })])
  for (const line of kept) assert.ok(out.includes(line), line)
  assert.ok(out.includes('The password is hardcoded and the token never expires.'))
})

test('--no-redact keeps everything', () => {
  const out = md([issue({
    dimension: 'sensitive-data-exposure', description: 'sk-proj-abcdefghijklmnop', codeSnippet: "x = 'Wint3r-Sal3s-2019'",
  })], { redact: false })
  assert.ok(out.includes('sk-proj-abcdefghijklmnop'))
  assert.ok(out.includes('Wint3r-Sal3s-2019'))
})

test('severity is case-insensitive, and unknown severities are listed rather than dropped', () => {
  const issues = [
    issue({ id: 'a', severity: 'Critical', title: 'Capitalized' }),
    issue({ id: 'b', severity: 'info', title: 'Unknown' }),
    issue({ id: 'c', severity: undefined, title: 'Missing' }),
  ]
  const out = md(issues)
  assert.match(out, /### Critical \(1\)\n\n#### a: Capitalized/)
  assert.match(out, /### Other \(2\)/)
  assert.ok(out.includes('#### b: Unknown') && out.includes('#### c: Missing'))
  assert.match(out, /\| other \| 2 \|/)

  const tasks = md(issues, { tasks: true })
  assert.ok(tasks.includes('Unknown') && tasks.includes('**unknown** Missing'))

  const high = md(issues, { minSeverity: 'high' })
  assert.ok(high.includes('Capitalized') && !high.includes('#### b:'))
  assert.ok(high.includes('1 of 3 issues (2 not shown)'))
})

test('references: web links are autolinked, IDs are shown as code', () => {
  const out = md([issue({ references: ['https://owasp.org/x', 'CVE-2014-1572', 'CWE-798', 'Perl::Critic::Policy::X'] })])
  assert.ok(out.includes('- <https://owasp.org/x>'))
  assert.ok(out.includes('- `CVE-2014-1572`'))
  assert.ok(out.includes('- `CWE-798`'))
  assert.ok(out.includes('- `Perl::Critic::Policy::X`'))
})

test('numbers from the report cannot carry HTML', () => {
  const out = md([issue({})], {}, {
    overall: { status: 'red', score: '<img src=x>', totalIssues: '1<b>', analyzedFiles: 5, bySeverity: { high: '<i>' } },
  })
  assert.ok(!/<img|<b>|<i>/.test(out), out)
  assert.ok(out.includes('score ?/100') && out.includes('in 5 analyzed files'))
})

test('raw HTML in prose is escaped unless it is inside a real code span', () => {
  const desc = (d) => md([issue({ description: d })])
  // A real code span: shown literally by the renderer, so left alone.
  assert.ok(desc('Use `<b>` here').includes('`<b>`'))
  assert.ok(desc('Use ``a ` <b>`` here').includes('``a ` <b>``'))
  // Mismatched backtick runs are not a code span in CommonMark: escape.
  assert.ok(desc('`a <img src=x>`` b').includes('&lt;img'))
  // An escaped backtick opens nothing: escape.
  assert.ok(desc('\\`<img src=x>`').includes('&lt;img'))
  assert.ok(desc('plain <script>alert(1)</script>').includes('&lt;script>'))
})

test('githubLinkBase', () => {
  assert.equal(githubLinkBase('git@github.com:org/repo.git', 'abc1234'), 'https://github.com/org/repo/blob/abc1234')
  assert.equal(githubLinkBase('https://user:tok@github.com/org/repo', 'abc1234'), 'https://github.com/org/repo/blob/abc1234')
  assert.equal(githubLinkBase('https://gitlab.com/org/repo.git', 'abc1234'), null)
  assert.equal(githubLinkBase('git@github.com:org/repo.git', '--help'), null)
})
