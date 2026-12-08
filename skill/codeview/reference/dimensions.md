# Analysis Dimensions

This document lists every dimension CodeView tracks. Each has an ID, category, severity guidance, detection hints, and an example. When analyzing code, use the **ID** as the `dimension` field in issues.

The examples here are mostly JavaScript/TypeScript. Language references in `languages/` (for example `languages/perl.md`) give each dimension's patterns for that language, plus idioms that look wrong but are correct. When one is loaded, follow it for files in that language.

## Security

### `sensitive-data-exposure`
**Category:** security · **Typical severity:** critical

Hardcoded secrets, API keys, tokens, passwords, private keys, or connection strings in source code.

**Detection:**
- String literals matching common secret patterns (`sk-...`, `AKIA...`, `ghp_...`, `AIza...`, `xai-...`, `Bearer ...`)
- High-entropy base64/hex strings in source
- `.env` values committed to git
- Private keys in PEM format
- Weak cryptography protecting secrets (OWASP "cryptographic failures"): non-cryptographic random numbers for tokens or session IDs, passwords hashed with MD5/SHA-1/unsalted hashes, TLS certificate verification turned off
- Debug or development modes enabled in production configuration (detailed error pages that expose internals)

**Example:**
```ts
const API_KEY = "sk-proj-abc123..."  // ❌ hardcoded secret
```

**Suggestion:** Load from env var, vault, or secret manager.

---

### `lack-of-authentication`
**Category:** security · **Typical severity:** critical

HTTP endpoints, API routes, or sensitive operations without authentication or authorization checks.

**Detection:**
- Express/Fastify/Koa routes that read/write data without middleware
- Admin endpoints accessible without role checks
- File upload/download without ownership verification

**Example:**
```ts
app.delete('/users/:id', async (req, res) => {
  await db.deleteUser(req.params.id)  // ❌ anyone can delete any user
  res.sendStatus(204)
})
```

**Suggestion:** Add auth middleware and verify the caller owns the resource.

---

### `known-vulnerabilities`
**Category:** security · **Typical severity:** high

Dependencies with known CVEs.

**Detection:**
- Parse `package-lock.json`, `pnpm-lock.yaml`, `requirements.txt`, `Cargo.lock`, `go.sum`, `cpanfile.snapshot`
- Cross-reference with OSV / advisory databases (for Perl, the CPAN Security Advisory database via `cpan-audit`)
- Dependencies copied into the source tree, and the language runtime itself (an interpreter version out of security support)

**Example:**
```
lodash@4.17.21 → GHSA-r5fr-rjxr-66jc (code injection)
```

---

### `input-validation-gaps`
**Category:** security · **Typical severity:** high

Unvalidated user input flowing into dangerous sinks: SQL queries, shell commands, file paths, HTML rendering.

**Detection:**
- String concatenation into SQL queries
- `exec()` / `spawn()` with user input
- `fs.readFile(userProvidedPath)` without sanitization
- `innerHTML = userInput` without escaping

**Example:**
```ts
db.query(`SELECT * FROM users WHERE email = '${email}'`)  // ❌ SQL injection
```

**Suggestion:** Use parameterized queries, validate against schema, escape output.

---

### `secret-leakage-in-logs`
**Category:** security · **Typical severity:** high

Logging statements that expose secrets, credentials, or PII.

**Detection:**
- `console.log(req.headers)` — exposes Authorization header
- `console.log(req.body)` — may contain passwords
- `console.log(error)` on auth errors — may leak tokens in error details
- `console.log(process.env)` — exposes everything

**Example:**
```ts
console.log('Request:', req)  // ❌ logs headers, body, everything
```

---

## Correctness

### `silent-error-handling`
**Category:** correctness · **Typical severity:** high

Catch blocks that swallow errors without logging, rethrowing, or handling. A major source of invisible bugs in AI-generated code.

**Detection:**
- Empty catch: `catch {}`, `catch (e) {}`
- `.catch(() => {})` or `.catch(() => null)`
- `try { ... } catch { return default }` (when default hides a real failure)

**Example:**
```ts
try {
  await syncToRemote()
} catch {}  // ❌ silently ignores sync failures
```

**Suggestion:** Log with context, rethrow, or handle explicitly (not just suppress).

---

### `default-return-masking`
**Category:** correctness · **Typical severity:** high

Functions returning `null`, `[]`, `{}`, `""`, or `false` on error paths — making bugs pass tests while hiding real failures.

**Detection:**
- `try { ... } catch { return [] }` when an empty array is indistinguishable from "no data"
- `await fetch().catch(() => ({}))`
- Test mocks that return success regardless of input

**Example:**
```ts
async function getUsers() {
  try {
    return await db.query('SELECT * FROM users')
  } catch {
    return []  // ❌ caller can't distinguish "no users" from "database down"
  }
}
```

**Suggestion:** Return a `Result<T, E>` type or let errors propagate.

---

### `broken-implementation`
**Category:** correctness · **Typical severity:** high

Code that doesn't do what its name, comments, or tests claim. Often found when AI misunderstands a requirement.

**Detection:**
- Function name vs body mismatch
- JSDoc that contradicts the implementation
- Tests that don't actually exercise the claimed behavior

**Example:**
```ts
/** Returns the first active user. */
function getActiveUser() {
  return users[0]  // ❌ doesn't filter by active
}
```

---

### `unhandled-async`
**Category:** correctness · **Typical severity:** high

Floating promises or futures, missing `await`, async functions without error handling, and other concurrent work that is started and then lost.

**Detection:**
- `fn()` where `fn` returns a promise but result is not awaited
- Async callbacks passed to synchronous APIs
- `.then()` without `.catch()`
- Event-loop watchers or futures created and immediately discarded (they never fire)
- Child processes or threads started and never waited for

**Example:**
```ts
function createUser(data) {
  db.insert(data)  // ❌ missing await — returns before insert completes
  return { ok: true }
}
```

---

### `implementation-drift`
**Category:** correctness · **Typical severity:** medium

Documentation, comments, types, or README sections that contradict the actual code.

**Detection:**
- JSDoc parameter list doesn't match function signature
- README claims a feature that was removed
- Type annotations that don't match runtime behavior

**Example:**
```ts
/**
 * @param {number} userId
 * @returns {User}
 */
function getUser(userId: string): User | null { ... }  // ❌ types don't match JSDoc
```

---

### `language-pitfalls`
**Category:** correctness · **Typical severity:** high or medium

Code that is valid but misuses the language's semantics, so it does something other than what the author meant. These bugs pass a casual read because the code looks idiomatic. Each language reference lists its own pitfalls (Perl: `languages/perl.md` section 7).

**Detection:**
- JavaScript: `==` coercion surprises, `parseInt` without a radix, `for...in` over arrays, lost `this` in callbacks
- Python: mutable default arguments, closures capturing a loop variable
- Perl: scalar vs list context, `||` where `//` was meant, `==` on strings, stale `$1` after a failed match

**Example:**
```python
def add_item(item, items=[]):   # ❌ the same list is shared across calls
    items.append(item)
    return items
```

**Suggestion:** Use the language's correct idiom (`items=None`, then create the list inside).

---

## Maintainability

### `dead-code`
**Category:** maintainability · **Typical severity:** medium

Exported functions, classes, variables, or entire files that are never imported or used.

**Detection:**
- Exported symbols with zero references
- Unreachable code after return/throw
- Commented-out feature flags that can never be true

---

### `duplicate-code`
**Category:** maintainability · **Typical severity:** medium

Same or near-identical code blocks repeated across files. Hard for AI to spot since it doesn't track global state.

**Detection:**
- Token-level comparison (jscpd-style)
- Similar function signatures with similar bodies

---

### `type-safety-escapes`
**Category:** maintainability · **Typical severity:** medium

Escapes from the language's type or strictness checks that hide real errors. Common AI anti-pattern — when a type error appears, AI adds `any` or `@ts-ignore` instead of fixing the underlying issue. In dynamic languages this covers strictness escapes: disabled strict mode, blanket warning suppression, linter-disable comments without a reason.

**Detection:**
- `any` type annotations
- `@ts-ignore`, `@ts-expect-error` without explanation
- `as unknown as X` double casts
- Non-null assertion `!` where the value can genuinely be null
- `# type: ignore` (Python) without a code or reason
- Perl: missing `use strict`, broad `no strict`, `## no critic` without a policy name (see `languages/perl.md`)

**Example:**
```ts
const user = (response as any).data.user  // ❌ type escape
```

---

### `commented-out-code`
**Category:** maintainability · **Typical severity:** low

Block comments containing code that was "temporarily" disabled. Usually pure noise that accumulates.

**Detection:**
- Multi-line comments containing syntactically valid code
- Single-line comments starting with code-like patterns (`// if (...)`, `// await ...`)

---

### `todo-fixme-debt`
**Category:** maintainability · **Typical severity:** low

High density of `TODO`, `FIXME`, `XXX`, `HACK` comments.

**Detection:**
- Count per file, flag files with >5 markers
- Flag markers older than 6 months (via `git blame`)

---

### `complexity-hotspots`
**Category:** maintainability · **Typical severity:** medium

Functions with high cyclomatic complexity — hard to verify, usually AI-generated spaghetti.

**Detection:**
- Cyclomatic complexity > 10
- Nesting depth > 4
- Function length > 50 lines

---

### `long-files`
**Category:** maintainability · **Typical severity:** medium

Files that are too long or classes with too many responsibilities (god objects).

**Detection:**
- Files > 500 lines
- Classes with > 20 methods
- Modules exporting > 15 symbols

---

### `orphaned-dependencies`
**Category:** maintainability · **Typical severity:** low

Packages listed in `package.json` (or equivalent) but never imported. Left behind after AI refactoring. Also the reverse: packages the code imports but the manifest doesn't declare, which work on a developer's machine and fail in deployment.

**Detection:**
- `depcheck` for Node.js
- Unused imports in Python/Go/Rust
- Perl: compare `cpanfile` / `Makefile.PL` prerequisites with `use`/`require` and string-loaded plugins (see `languages/perl.md`)
- Remember modules loaded by name (plugins, database drivers named in connection strings) count as used

---

### `circular-dependencies`
**Category:** maintainability · **Typical severity:** medium

Module import cycles. Usually indicates architectural boundary violation.

**Detection:**
- `madge` for JS/TS
- Language-specific module graph tools

---

### `inconsistent-patterns`
**Category:** maintainability · **Typical severity:** medium

Inconsistent use of patterns across the codebase: error handling styles, naming conventions, file organization, data validation approaches.

**Detection:**
- Multiple error handling idioms in one project (throw vs Result vs null)
- Mixed camelCase / snake_case in identifiers
- Some routes use middleware, others don't

---

### `deprecated-features`
**Category:** maintainability · **Typical severity:** medium

Language features, APIs or runtime versions that are deprecated, removed in newer versions, or out of security support. They block upgrades and often have safer replacements. Judge them against the project's target runtime version, not the newest one.

**Detection:**
- Node.js: `new Buffer()`, `url.parse()` on untrusted input
- Python: `datetime.utcnow()` (deprecated in 3.12), `asyncio.get_event_loop()` outside a running loop
- React: legacy lifecycle methods (`componentWillMount`, `componentWillReceiveProps`)
- Perl: smartmatch `~~` and `given`/`when`, indirect object syntax, two-argument `open` (see `languages/perl.md` section 8)
- A runtime version declared in the manifest that is past end of life

**Example:**
```perl
if ($sku ~~ @discontinued) { ... }   # ❌ smartmatch: deprecated since Perl 5.38
```

**Suggestion:** `if (any { $_ eq $sku } @discontinued)` with `List::Util`.

---

## Quality

### `test-coverage`
**Category:** quality · **Typical severity:** medium

Missing or insufficient test coverage for critical paths.

**Detection:**
- Parse coverage reports if available (`coverage/lcov.info`, `coverage.xml`)
- Flag files with zero tests
- Flag critical paths (auth, payments, data writes) without tests

---

### `logging-hygiene`
**Category:** quality · **Typical severity:** low

Debug logs left in production code, missing logs at critical paths, inconsistent log levels.

**Detection:**
- `console.log` in non-test files (unless the project uses console explicitly)
- `debugger` statements
- Missing error logs in catch blocks that do handle the error
- `console.log('here')`, `console.log('debug')` — obvious debug leftovers

---

### `hardcoded-configuration`
**Category:** quality · **Typical severity:** low

Magic numbers, URLs, file paths, timeouts that should be configuration.

**Detection:**
- URL literals in non-test code
- Timeouts as inline numbers
- File paths hardcoded

**Example:**
```ts
setTimeout(checkHealth, 300000)  // ❌ what is 300000?
```

**Suggestion:** `const HEALTH_CHECK_INTERVAL_MS = 5 * 60 * 1000`

---

### `side-effects-on-load`
**Category:** quality · **Typical severity:** medium

Code that runs on module import: I/O, network calls, DB connections, file writes. Breaks testing and slows startup.

**Detection:**
- Top-level `await` with side effects
- Top-level `fs.readFileSync`, `fetch()`, `new Database(...)`
- Singleton instantiation at import time

---

## Category Summary

| Category | Dimensions |
|----------|-----------|
| **security** | sensitive-data-exposure, lack-of-authentication, known-vulnerabilities, input-validation-gaps, secret-leakage-in-logs |
| **correctness** | silent-error-handling, default-return-masking, broken-implementation, unhandled-async, implementation-drift, language-pitfalls |
| **maintainability** | dead-code, duplicate-code, type-safety-escapes, commented-out-code, todo-fixme-debt, complexity-hotspots, long-files, orphaned-dependencies, circular-dependencies, inconsistent-patterns, deprecated-features |
| **quality** | test-coverage, logging-hygiene, hardcoded-configuration, side-effects-on-load |
