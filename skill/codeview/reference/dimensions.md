# Analysis Dimensions

This document lists every dimension CodeView tracks. Each has an ID, category, severity guidance, detection hints, and an example. When analyzing code, use the **ID** as the `dimension` field in issues.

## Security

### `sensitive-data-exposure`
**Category:** security · **Typical severity:** critical

Hardcoded secrets, API keys, tokens, passwords, private keys, or connection strings in source code.

**Detection:**
- String literals matching common secret patterns (`sk-...`, `AKIA...`, `ghp_...`, `AIza...`, `xai-...`, `Bearer ...`)
- High-entropy base64/hex strings in source
- `.env` values committed to git
- Private keys in PEM format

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
- Parse `package-lock.json`, `pnpm-lock.yaml`, `requirements.txt`, `Cargo.lock`, `go.sum`
- Cross-reference with OSV / advisory databases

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

Floating promises, missing `await`, or async functions without error handling.

**Detection:**
- `fn()` where `fn` returns a promise but result is not awaited
- Async callbacks passed to synchronous APIs
- `.then()` without `.catch()`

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

TypeScript type escapes that hide real type errors. Common AI anti-pattern — when a type error appears, AI adds `any` or `@ts-ignore` instead of fixing the underlying issue.

**Detection:**
- `any` type annotations
- `@ts-ignore`, `@ts-expect-error` without explanation
- `as unknown as X` double casts
- Non-null assertion `!` where the value can genuinely be null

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

Packages listed in `package.json` (or equivalent) but never imported. Left behind after AI refactoring.

**Detection:**
- `depcheck` for Node.js
- Unused imports in Python/Go/Rust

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
| **correctness** | silent-error-handling, default-return-masking, broken-implementation, unhandled-async, implementation-drift |
| **maintainability** | dead-code, duplicate-code, type-safety-escapes, commented-out-code, todo-fixme-debt, complexity-hotspots, long-files, orphaned-dependencies, circular-dependencies, inconsistent-patterns |
| **quality** | test-coverage, logging-hygiene, hardcoded-configuration, side-effects-on-load |
