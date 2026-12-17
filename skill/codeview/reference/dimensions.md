# Analysis Dimensions

This document lists every dimension CodeView tracks. Each has an ID, category, severity guidance, detection hints, and an example. When analyzing code, use the **ID** as the `dimension` field in issues.

**The dimensions are language-agnostic.** Detection hints describe the concept; the code examples happen to use one language for brevity. Apply each dimension through the equivalent idioms of the language and framework you are analyzing, and skip a dimension where it has no meaningful equivalent. Before reporting, follow the "confirm it is real" checks in `SKILL.md` Step 4.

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
- Routes, controllers, or handlers (in any web framework) that read/write data without an auth check or middleware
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
- Parse the project's lockfiles or pinned dependency manifests (e.g. `package-lock.json`, `requirements.txt`, `Cargo.lock`, `go.sum`)
- Cross-reference with OSV / the ecosystem's advisory database, if available
- An end-of-life language runtime or interpreter is also reported here when every version the project allows is end-of-life (an exact pin, or a range capped below the supported versions); a minimum version alone is not (see `SKILL.md` Step 2)

**Example:**
```
lodash@4.17.21 → GHSA-r5fr-rjxr-66jc (code injection)
```

---

### `input-validation-gaps`
**Category:** security · **Typical severity:** high

Unvalidated user input flowing into dangerous sinks: SQL queries, shell commands, file paths, HTML rendering.

**Detection:**
- SQL built by string concatenation or interpolation instead of placeholders/bound parameters
- Shell commands built as a single string containing user input
- File paths or file-open modes derived from user input without sanitization
- Unescaped user input in HTML output, including templates (check the template engine's default escaping)
- Dynamic code evaluation of user input
- Deserializing untrusted data into live objects
- User input used as a regex, or validation regexes that are unanchored or accept trailing newlines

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
- Logging or dumping request headers — exposes the Authorization header
- Logging or dumping request bodies — may contain passwords
- Logging full error objects on auth paths — may leak tokens in error details
- Dumping the whole environment or config
- Error messages or stack traces that include connection strings or function arguments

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
- Empty error handlers (catch/rescue/except blocks that do nothing)
- Error handlers that return a default that hides a real failure
- Ignored return values from operations that report failure through their return value (I/O, process execution, closes) — unless the project configures them to raise automatically
- Error checks that inspect the error indicator unreliably (e.g. after it may have been reset)
- Globally suppressed warnings or error output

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

**Suggestion:** Raise/throw, return an explicit error or result type, or let errors propagate.

---

### `broken-implementation`
**Category:** correctness · **Typical severity:** high

Code that doesn't do what its name, comments, or tests claim. Often found when AI misunderstands a requirement.

**Detection:**
- Function name vs body mismatch
- Doc comments that contradict the implementation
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

Asynchronous or concurrent work whose result or failure is never observed: unawaited promises/futures/tasks, missing error handlers, child processes or threads never joined or reaped.

**Detection:**
- A call that returns a promise/future/task whose result is never awaited or checked
- Async callbacks passed to synchronous APIs
- Async chains with no error handler
- Spawned processes or threads never waited on (zombies, lost failures)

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
- Doc comment or API documentation parameter list doesn't match the function signature
- Documentation for functions that no longer exist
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

In languages with dynamic dispatch (methods called by name, reflection, routing strings, calls from templates), a symbol with no direct references may still be used. Search for those uses before reporting, and don't report unless confident.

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

Escapes from the language's type or strictness checks that hide real errors. Common AI anti-pattern — when a type or lint error appears, AI silences it instead of fixing the underlying issue.

**Detection:**
- Catch-all types or unchecked casts used to silence an error
- Type-checker or linter suppression comments without an explanation
- Strictness or safety modes missing, or turned off in a broad scope, where the language supports them
- Assertions that a value can't be null/undefined where it genuinely can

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
- Code disabled in other ways: always-false conditionals, documentation blocks, or after an end-of-code marker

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
- Files > 500 lines of code (exclude embedded documentation and data sections)
- Classes with > 20 methods
- Modules exporting > 15 symbols

---

### `orphaned-dependencies`
**Category:** maintainability · **Typical severity:** low

Packages listed in the dependency manifest but never imported. Left behind after AI refactoring. The reverse — modules imported but not declared — is also worth reporting.

**Detection:**
- Compare declared dependencies with imports (ecosystem tools like `depcheck` if available)
- Unused imports
- Beware dependencies loaded by name (plugins, drivers named in config or connection strings) — they look unused but aren't

---

### `circular-dependencies`
**Category:** maintainability · **Typical severity:** medium

Module import cycles. Usually indicates architectural boundary violation.

**Detection:**
- Follow imports between the project's own modules
- Module graph tools for the ecosystem, if available (e.g. `madge`)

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
- Parse existing coverage reports if available (e.g. `coverage/lcov.info`, `coverage.xml`) — don't run the test suite to produce one
- Flag files with zero tests
- Flag critical paths (auth, payments, data writes) without tests

---

### `logging-hygiene`
**Category:** quality · **Typical severity:** low

Debug logs left in production code, missing logs at critical paths, inconsistent log levels.

**Detection:**
- Raw debug prints to stdout/stderr in non-test files (unless the project logs that way deliberately)
- Debugger breakpoints or hooks left in code
- Missing error logs in error handlers that do handle the error
- Obvious debug leftovers (`print('here')`, dumping a whole data structure)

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
- Module-level, static-initializer, or compile-time code that does I/O, network calls, or opens database connections
- Singleton instantiation at import time
- Changing global interpreter or process state at load time without scoping it

---

## Category Summary

| Category | Dimensions |
|----------|-----------|
| **security** | sensitive-data-exposure, lack-of-authentication, known-vulnerabilities, input-validation-gaps, secret-leakage-in-logs |
| **correctness** | silent-error-handling, default-return-masking, broken-implementation, unhandled-async, implementation-drift |
| **maintainability** | dead-code, duplicate-code, type-safety-escapes, commented-out-code, todo-fixme-debt, complexity-hotspots, long-files, orphaned-dependencies, circular-dependencies, inconsistent-patterns |
| **quality** | test-coverage, logging-hygiene, hardcoded-configuration, side-effects-on-load |
