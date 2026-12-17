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

test('values assigned to secret names are masked whole', () => {
  const cases = {
    'password: Hunter2Secret': 'Hunter2Secret', // YAML
    'DB_PASSWORD=Sup3rS3cretValue': 'Sup3rS3cretValue', // .env
    'export API_TOKEN=abc123def456': 'abc123def456', // shell
    "my $PASS = 'Wint3r-Sal3s-2019';": 'Wint3r-Sal3s-2019', // Perl
    'api_key => "abcd1234efgh"': 'abcd1234efgh', // Perl/Ruby hash
    '{"token": "tok_9f8e7d6c5b"}': 'tok_9f8e7d6c5b', // JSON
    'SECRET_KEY = "django-insecure-xyz123"': 'django-insecure-xyz123', // Python
    "const accessToken = 'eyJhbGciOiJIUzI1'": 'eyJhbGciOiJIUzI1', // JS camelCase
    'clientSecret: "cs_live_abcdef"': 'cs_live_abcdef',
    'apiKey := "k-1234567890"': 'k-1234567890', // Go
    'password = `templ8te-secret`': 'templ8te-secret', // backticks
    "password = 'Sup3rS;ecret,x)'": 'Sup3rS;ecret,x)', // punctuation inside
    "password = 'correct horse battery staple'": 'correct horse battery staple', // spaces
    'mysql --password=Pr0dPassw0rd db': 'Pr0dPassw0rd', // flag
    'Server=db1;Database=shop;Password=Sq1Serv3rPw;': 'Sq1Serv3rPw', // connection string
    'PGPASSWORD=secretvalue': 'secretvalue', // env var, no digit
    'export REDISPASS=hunterhunter': 'hunterhunter',
    "my $dbpass = 'rootr00t';": 'rootr00t', // "pass" at the end of a name
    'DB_PWD=/s3cret/path': '/s3cret/path', // only PWD and OLDPWD are directories
    'Server=db1;PWD=Sq1Serv3rPw;': 'Sq1Serv3rPw',
  }
  for (const [line, value] of Object.entries(cases)) {
    for (const dimension of ['hardcoded-configuration', 'sensitive-data-exposure']) {
      const out = md([issue({ dimension, codeSnippet: line, description: `Found ${line} here.` })])
      assert.ok(!out.includes(value), `${dimension}: ${line}\n${out}`)
      // Masked whole: no tail of the value is left right after the marker.
      for (let k = 1; k < value.length; k++) {
        assert.ok(!out.includes('[REDACTED]' + value.slice(k)), `partly masked: ${line}`)
      }
    }
  }
})

test('a private key assigned to a secret name is masked whole', () => {
  const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----'
  for (const line of [`JWT_SECRET="${key}"`, `jwt_secret: ${key}`]) {
    const out = md([issue({ dimension: 'hardcoded-configuration', codeSnippet: line })])
    assert.ok(!out.includes('MIIEowIBAAKCAQEA'), out)
  }
})

test('code and prose that mention secrets are not masked', () => {
  const kept = [
    'my $dbh = DBI->connect($DSN, $USER, $PASS);',
    'password => $cfg{db_password},',
    'my ($password) = @_;',
    'return md5_hex($password);',
    'if ($token eq $expected) { ... }',
    'token_count = 123456',
    'password = request.form["password"]',
    "password = os.getenv('DB_PASSWORD')",
    'const password = req.body.password',
    'secret = settings.SECRET_KEY',
    'password: process.env.DB_PASSWORD',
    'password_hash = hashlib.sha256(password.encode()).hexdigest()',
    '  password: string',
    '  apiKey: string;',
    '  token: Option<String>,',
    'tokenizer = AutoTokenizer.from_pretrained("bert-base-uncased")',
    'passport: require("passport")',
    "console.log(pass ? 'RESULT: pass' : 'RESULT: FAIL')",
    'password: ${DB_PASSWORD}',
    'if (password == "letmein123") {',
    '    password=password,',
    'def open(self, mode="r", pwd=None):',
    'final_token = token[:-1]',
    'TEMPORARY_KEYCHAIN_PASSWORD="$(openssl rand -base64 20)"',
    'print(f"password={password!r}")',
    'PASSWORD=$(cat /run/secrets/db)',
    'export GITHUB_TOKEN=${{ secrets.GITHUB_TOKEN }}',
    'Password=Required',
    "my $bypass = 'maintenance-mode';", // words that end in "pass"
    "compass = 'north-west-2'",
    'export BYPASS=maintenance',
    'PWD=/var/www/app1', // the shell's working directory, not a password
    'export OLDPWD=/srv/build42',
  ]
  const prose = 'The password is hardcoded. Tokens: expire after 30 days. Secret: rotation should be automated.'
  const out = md([issue({ codeSnippet: kept.join('\n'), description: prose })])
  for (const line of kept) assert.ok(out.includes(line), line)
  assert.ok(out.includes(prose))
})

test('a working-directory path is not masked in other findings either', () => {
  const out = md([
    issue({ dimension: 'hardcoded-configuration', codeSnippet: 'PWD=/var/www/app1' }),
    issue({ id: 'i002', description: 'Deploys to /var/www/app1 by default.' }),
  ])
  assert.ok(out.includes('Deploys to /var/www/app1 by default.'), out)
})

test('long inputs are masked in linear time', () => {
  const start = Date.now()
  md([issue({ codeSnippet: 'secret_'.repeat(40000), description: 'password'.repeat(20000) })])
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`)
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
