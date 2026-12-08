# Perl Language Reference

Load this file when Perl appears anywhere in `techStack.languages`, even as a
secondary language. For Perl files, its guidance takes precedence over the
generic (mostly JavaScript) examples in `dimensions.md`. Dimension IDs, severity
rules and the report format are unchanged.

Perl is dynamic, context-sensitive and full of idioms that look wrong to a
reader trained on other languages. Most mistakes a reviewer makes on Perl are
false positives, so read section 4 ("Don't flag these") before reporting.

---

## 1. Detection

### Manifests and tooling

| File | Detects |
|------|---------|
| `cpanfile` | Perl dependencies (cpanm / Carton). `requires 'perl', '5.036'` gives the minimum version |
| `cpanfile.snapshot` | Carton lockfile: exact installed versions (use for `known-vulnerabilities`) |
| `Makefile.PL` | ExtUtils::MakeMaker (`PREREQ_PM`, `TEST_REQUIRES`, `MIN_PERL_VERSION`) or Module::Install (`inc/`) |
| `Build.PL` | Module::Build |
| `dist.ini` | Dist::Zilla (prerequisites may be auto-detected by plugins) |
| `META.json` / `META.yml` | Built distribution metadata; prerequisites by phase |
| `.perlcriticrc` | The project's Perl::Critic policy; respect it (section 9) |
| `.perltidyrc` | Formatting is enforced; don't report formatting |
| `.perl-version`, Dockerfile `FROM perl:5.x` | Target Perl version |

`packageManagers`: `cpanm`, `carton`, `cpan`, `dzil`. `testFrameworks`:
`Test::More`, `Test2::V0`, `Test::Class`, `Test::Class::Moose`, `prove`.
Set `runtime` to the target version, for example `"perl 5.36"` (section 1.5).

### Which files are Perl

- Extensions: `.pl`, `.pm`, `.t`, `.cgi`, `.psgi`, `.fcgi`, `.PL`, `.xs`
  (C with Perl macros), `.pod` (documentation only).
- **Extensionless scripts.** Files in `bin/`, `script/`, `scripts/`,
  `cgi-bin/` and `sbin/` often have no extension. Read the first line: a
  shebang containing `perl` (`#!/usr/bin/perl`, `#!/usr/bin/env perl`,
  `#!perl -T`) makes it a Perl file. Count it in `techStack.languages`.
- Templates that contain Perl or render Perl data (section 6): `.tt`, `.tt2`,
  `.ep` (Mojolicious), `.mc`/`.mi`/`.mhtml`/`.comp` and extensionless files in
  `comps/` (Mason), `.tx` (Text::Xslate), `.tmpl` (HTML::Template), and HTML
  files containing Interchange ITL tags (`[perl]`, `[calc]`, `[query]`).

### Frameworks and libraries

| Signal | Framework / meaning |
|--------|--------------------|
| `use Mojolicious::Lite`, `use Mojo::Base 'Mojolicious'` | Mojolicious. Routes in `startup`/Lite app |
| `use Dancer2` / `use Dancer` | Dancer2 / Dancer 1 (legacy) |
| `use Catalyst`, `lib/*/Controller/` | Catalyst |
| `app.psgi`, `use Plack::Builder` | PSGI/Plack |
| `use CGI`, files in `cgi-bin/` | CGI.pm scripts: every script is its own entry point |
| `catalog.cfg`, `interchange.cfg`, `usertag/` | Interchange |
| `use Moose` / `Moo` / `Mouse` / `Object::Pad` / `feature 'class'` | Object system |
| `use DBI` vs `DBIx::Class` / `Rose::DB` | Raw SQL vs ORM |
| `AnyEvent`, `IO::Async`, `Future`, `Mojo::IOLoop`, `POE` | Event loop / async code |

### File roles (decides which dimensions to check)

| Role | Files | Focus |
|------|-------|-------|
| Entry point | `bin/*`, `script/*`, `*.cgi`, `*.psgi`, `cgi-bin/*`, controllers, route files | `lack-of-authentication`, `input-validation-gaps`, `secret-leakage-in-logs` |
| Module | `lib/**/*.pm` | `dead-code`, `silent-error-handling`, `default-return-masking`, `side-effects-on-load`, `language-pitfalls` |
| Test | `t/**/*.t`, `xt/**/*.t` | Skip most security dimensions; check that tests assert something (`test-coverage`) |
| Template | section 6 | XSS (`input-validation-gaps`), embedded code |
| Build / config | `Makefile.PL`, `cpanfile`, `dist.ini` | `orphaned-dependencies`, `known-vulnerabilities`, `deprecated-features` |

### 1.5 Target Perl version

Determine the version the code must run on, in this order: `use v5.x` /
`use 5.0xx` in the code, `MIN_PERL_VERSION` in `Makefile.PL`,
`requires 'perl'` in `cpanfile`, `.perl-version`, a Dockerfile `FROM perl:`
image, a CI matrix. If none exists, assume the oldest version the code's syntax
allows and say so in `techStack.notes`.

Use it to judge findings:

- Recommend newer features only when the target supports them: `//` (5.10),
  `s///r` (5.14), indented heredocs `<<~` (5.26), `<<>>` (5.22), signatures
  (stable 5.36), `try`/`catch` (5.34; stable 5.40), `builtin::` functions
  (5.36), the `class` feature (5.38).
- Report constructs that block an upgrade as `deprecated-features` (section 8).
- An interpreter that is out of upstream support (Perl 5 Porters support the
  two most recent stable series) is a finding. Common examples: 5.16 (CentOS
  7), 5.26 (RHEL 8 default). Report it once, on the file that declares the
  version, as `deprecated-features` (medium).

---

## 2. Files to skip

Add these to the Step 3 skip list when Perl is detected:

```
local/        Carton / local::lib install target (third-party code)
blib/         build output
_build/       Module::Build state
.build/       Dist::Zilla build output
inc/          bundled Module::Install (skip when it contains Module/Install.pm)
fatlib/       App::FatPacker bundled modules
extlib/       bundled dependencies
perl5/        local::lib default directory
cover_db/     Devel::Cover database
nytprof/      Devel::NYTProf output
```

And these files: `MYMETA.json`, `MYMETA.yml`, `pm_to_blib`, `*.bs`, `*.o`,
`*.c` generated from `.xs`, and a `Makefile` that sits next to `Makefile.PL`
(it is generated).

**Copied CPAN modules.** Older applications often copy CPAN modules into their
own `lib/`. Recognize them by POD naming a third-party author or copyright
holder, a `$VERSION` matching a CPAN release, and a namespace the project
doesn't otherwise use. Don't review them line by line. Report one issue per
copied distribution: `known-vulnerabilities` if that version has a known
advisory, otherwise `orphaned-dependencies` (low) suggesting it be declared as a
normal dependency.

You may read version numbers from `local/lib/perl5/*/.meta/*/install.json`
(written by cpanm/Carton) to learn installed versions. Don't analyze code under
`local/`.

---

## 3. Never execute the project's code

Many Perl commands that look like "checks" run code:

- `perl -c` executes every `BEGIN` block and every `use` statement (including
  each module's `import`).
- `perl -MO=Deparse` compiles the file, with the same effect.
- `perl Makefile.PL`, `perl Build.PL`, `make`, `prove`, `carton install`,
  `dzil` and `cover -test` run arbitrary project code.

Don't run any of them. The only Perl tools this reference allows are listed in
section 9, and they read code without running it.

---

## 4. Don't flag these

These are correct, idiomatic Perl. Reporting them is a false positive.

**Strict and warnings are already on**
- `use v5.12` or later enables `strict`; `use v5.36` or later also enables
  `warnings`.
- `use Moose`, `use Moo`, `use Mouse`, `use Mojo::Base` (any form, including
  `-strict`, `-base`, a parent class), `use Mojolicious::Lite`, `use Dancer2`,
  `use Dancer`, `use Modern::Perl`, `use strictures`, `use common::sense`,
  `use Test2::V0` and `use Role::Tiny` all enable strict and warnings.

**Errors already throw**
- DBI handles created with `RaiseError => 1` (in `connect`, or set later with
  `$dbh->{RaiseError} = 1`, or via DBIx::Class, which always raises). Unchecked
  `execute`, `do`, `prepare` and `select*` calls are then fine. Check the
  `connect` attributes before reporting.
- `use autodie` (or `use autodie qw(:default)`) makes `open`, `close`,
  `opendir`, `unlink`, `rename`, `chdir`, `binmode` and similar built-ins die on
  failure. `system` and `exec` are covered only with `use autodie qw(:all)` or
  `qw(:system)`.
- `eval { ...; 1 } or do { ... }`, Try::Tiny, `Syntax::Keyword::Try`,
  `Feature::Compat::Try` and `use feature 'try'` are proper error handling.

**Idioms that look suspicious but aren't**
- A bare `return;` is the correct way to return "nothing" (it gives `undef` in
  scalar context and an empty list in list context).
- `return undef` is only a bug when a caller can use list context. Framework
  callbacks that are called in scalar or boolean context (Mojolicious `under`,
  Dancer hooks, sort/grep blocks) are fine.
- `eval { require Some::Module; 1 }` (or `... ? 'XS' : 'PP'`) to detect an
  optional dependency.
- `eval { $dbh->rollback };` inside an error handler that then rethrows or
  reports the original error.
- `local $@;` before an `eval` in a destructor or library code.
- `no strict 'refs'` inside a small block that installs subs into a symbol
  table (accessor generation, `*{"${pkg}::$name"} = sub {...}`).
- `no warnings 'redefine'` / `'once'` scoped to a block, in tests or when
  monkey-patching deliberately.
- `goto &sub` inside `AUTOLOAD` or a wrapper.
- The trailing `1;` in a module (required before `use v5.38`).
- `__PACKAGE__->meta->make_immutable;` at the end of a Moose class.
- The Schwartzian transform (`map`/`sort`/`map`) and other chained list
  operations: not a complexity hotspot.
- `print`, `say` and `warn` in command-line scripts: that is their interface,
  not leftover debugging.
- `$SIG{__WARN__}` / `$SIG{__DIE__}` handlers in tests, or with `local`.
- `die` without a trailing newline (Perl appends file and line on purpose).
- `$c->param(...)` in Mojolicious always returns a single value, so the CGI.pm
  list-context problem (section 5) doesn't apply.

**Strings that can't carry injection**
- Single-quoted strings, `q{...}`, and heredocs with a quoted terminator
  (`<<'SQL'`, `<<~'SQL'`) don't interpolate variables. SQL written this way
  with `?` placeholders is safe.
- Only `"..."`, `qq{...}`, `<<"X"`, `<<~"X"` and bare `<<X` / `<<~X` heredocs
  interpolate.
- `system`, `exec` and `open '-|'` with **more than one argument** bypass the
  shell; the arguments can't inject shell syntax.
- Variables interpolated inside `\Q...\E` in a regex are matched literally.

---

## 5. Patterns per dimension

### Security

**`input-validation-gaps`** (critical or high)
- **SQL:** variables interpolated into SQL passed to `prepare`, `do`,
  `selectall_*`, `selectrow_*`, or into `DBIx::Class` `\"literal SQL"` and
  `->search(\[...])` strings. Fix: `?` placeholders; `quote_identifier` for
  table or column names. Also Interchange ITL interpolated into
  `[query sql="..."]`.
- **Shell:** backticks or `qx{}` with any interpolated variable; `system`,
  `exec` or `open my $fh, "cmd $x |"` with a single string containing a
  variable. Fix: list form (`system 'cmd', '--', $x`), `IPC::Run3`,
  `IPC::System::Simple::capturex`.
- **Two-argument open:** `open(FH, $file)` or `open(FH, "$dir/$name")`. A name
  beginning or ending with `|` runs a command; `>` truncates a file; leading
  and trailing whitespace is stripped. The magic `<>` and `<ARGV>` use
  two-argument open on `@ARGV` (use `<<>>`, 5.22+). Fix: three-argument open.
- **Path traversal:** user input in a file path without a whitelist, a
  `File::Basename::basename` call, or a check that the resolved path
  (`Cwd::realpath`) stays inside the intended directory.
- **Code injection:** string `eval "..."` with any external data; `s///ee`;
  `require $var` / `do $file` with user input; `$obj->$method(...)` or
  `__PACKAGE__->can($name)` where the name comes from a request (allows calling
  any method); symbolic references (`&{"handler_$action"}`, `${"$name"}`) built
  from input.
- **Regex:** user input interpolated into a regex without `\Q...\E` (regex
  injection and ReDoS). Validation regexes that aren't anchored
  (`/[a-z]+/` matches `"x; rm -rf"`) or that end with `$` instead of `\z`
  (`$` also matches before a trailing newline, which then reaches a header,
  log line or filename).
- **CGI.pm list context:** `$q->param('x')` called in list context, typically
  inside a hash or a function argument list:
  `my %user = (name => $q->param('name'), admin => 0)`. A request with
  `name=a&name=admin&name=1` injects extra keys. This caused the 2014 Bugzilla
  account takeover (CVE-2014-1572). Fix: `scalar $q->param('x')` or
  `$q->multi_param`.
- **Deserialization:** `Storable::thaw`/`retrieve` or `Sereal` on untrusted
  data; YAML loaders configured to create blessed objects or code
  (`$YAML::LoadBlessed`, `$YAML::XS::LoadBlessed`, `LoadCode`).
- **XSS:** request data printed into HTML without `HTML::Entities::encode_entities`
  or `CGI::escapeHTML`. Templates: section 6.
- **Header injection / open redirect:** request data passed to
  `$q->redirect`, `$c->redirect_to`, `Location:` headers.
- **Taint mode:** a CGI or setuid script without `-T` on the shebang loses
  Perl's built-in data-flow check. Report as low or medium alongside a concrete
  injection finding, not on its own.

**`sensitive-data-exposure`** (critical)
- Passwords or tokens in `DBI->connect('dbi:...', 'user', 'secret')`, in
  `our`/`my` variables, in `config.yml`, `*.conf`, `*.ini`, Interchange
  `variable.txt` or `catalog.cfg`.
- Weak cryptography protecting secrets (OWASP "cryptographic failures"):
  `rand()` or `srand(time)` for session IDs, tokens or password-reset codes
  (use `Crypt::URandom`, `Bytes::Random::Secure`, `Crypt::PRNG`); passwords
  stored with `crypt()`, MD5 or unsalted SHA (use `Crypt::Argon2`,
  `Crypt::Eksblowfish::Bcrypt`, `Authen::Passphrase`).
- Disabled TLS verification: `ssl_opts => { verify_hostname => 0 }`,
  `SSL_verify_mode => SSL_VERIFY_NONE`, `$ENV{PERL_LWP_SSL_VERIFY_HOSTNAME} = 0`,
  `HTTP::Tiny->new(verify_SSL => 0)`. `HTTP::Tiny` before 0.083 didn't verify
  certificates by default (CVE-2023-31486).
- Debug modes left on in production: Mojolicious in `development` mode (the
  default unless `MOJO_MODE` is set or hypnotoad runs it) shows detailed
  exception pages with request data and configuration; Dancer `show_errors` /
  `show_stacktrace: 1`; `use Catalyst qw/-Debug/`.

**`secret-leakage-in-logs`** (high)
- `warn Dumper($params)`, `Dumper($c->req)`, `Dumper(\%ENV)`, logging the
  whole CGI object or request.
- `die`, `croak` or `confess` messages that include a DSN with its password or
  an API key.
- `Carp::confess` / `cluck` and `$Carp::Verbose = 1` print a stack trace that
  includes **every caller's arguments**, so a password passed to any function
  on the stack lands in the log.
- `DBI->trace` / `DBI_TRACE` left on: logs bound values.

**`lack-of-authentication`** (critical)
- Mojolicious routes defined outside an `under` that checks the session;
  Dancer2 routes without a `hook before` or `Dancer2::Plugin::Auth::*` check;
  Catalyst controllers without an `auto` or `begin` action that checks
  `$c->user_exists`.
- In CGI applications every script is a separate entry point: an admin or
  report script needs its own check (or a web-server rule you can see in the
  repository, such as `.htaccess`).

**`known-vulnerabilities`** (high)
- Read exact versions from `cpanfile.snapshot` (or `local/.../install.json`).
  `cpanfile` and `Makefile.PL` usually give only minimum versions.
- Use `cpan-audit` if installed (section 9). Without it, report only
  advisories you are sure of, with the CVE or CPANSA ID in `references`.
- Copied CPAN modules in `lib/` (section 2) and the Perl interpreter itself
  count.

### Correctness

**`silent-error-handling`** (high)
- `eval { ... };` whose `$@` is never examined, or `eval { ... }; if ($@)`
  where a destructor or nested eval may have cleared `$@` (unreliable before
  5.14; still fragile). Fix: `eval { ...; 1 } or do { my $err = $@; ... }`.
- `open`, `close` (especially on pipes and write handles, where close reports
  the error), `print` to a file, `mkdir`, `unlink`, `rename`, `chdir` with an
  unchecked result, unless `autodie` covers them.
- `system(...)` whose return value or `$?` is never checked.
- DBI calls without `RaiseError` and without `or die`.
- Try::Tiny `catch {}` that is empty or only `return`s.
- `$SIG{__WARN__} = sub {}`, `$SIG{__DIE__}` handlers that swallow errors,
  `local $^W = 0`, blanket `no warnings;` with no category.

**`default-return-masking`** (high)
- `return undef` from a function whose callers use list context: the result is
  a one-element list, which is **true** (`if (my @r = f())`, `my @all = map { f($_) } ...`).
- Returning `0`, `''` or `()` on failure where those are also valid results.
- `my $data = eval { decode_json($text) } || {};` hides malformed input.
- `selectrow_*` returning nothing because of an error that `RaiseError` would
  have raised.

**`broken-implementation`** (high)
- `return` inside a Try::Tiny `try` or `catch` block returns from the block,
  not from the enclosing sub.
- Functions whose behavior depends on `wantarray` but whose callers use the
  other context.
- POD or comments that promise behavior the code doesn't implement.

**`unhandled-async`** (high)
- AnyEvent watchers (`AnyEvent->timer`, `->io`, `AnyEvent::HTTP` guards) whose
  return value is discarded: the watcher is destroyed immediately and never
  fires.
- IO::Async / `Future` objects created and dropped (Future warns "... was
  lost near ... before it was ready"); missing `->retain` or `->await`.
- `Mojo::Promise` chains without `->catch`; `->wait` called while the event
  loop is already running.
- `fork` without `waitpid` or a `$SIG{CHLD}` handler (zombie processes);
  `Parallel::ForkManager` without `wait_all_children`.

**`implementation-drift`** (medium)
- POD `=head2`/`=item` entries for subs that don't exist, or with parameter
  lists that don't match the signature or the `my (...) = @_` line.
- `$VERSION` that disagrees with `Changes`, `dist.ini` or `META.json`.
- `@EXPORT_OK` listing subs that don't exist.

**`language-pitfalls`**: section 7.

### Maintainability

**`type-safety-escapes`** (medium): for Perl, *strictness* escapes
- A file without `use strict` (or an import from section 4 that enables it).
  Missing `use warnings` is low.
- `no strict` (all of it) or `no strict 'refs'` across a large block or a whole
  file.
- `## no critic` without a policy name and reason (`## no critic (ProhibitStringyEval) -- reason`).
- Symbolic references and string `eval` used to get around `strict`.
- Prototypes on methods (ignored by Perl) or `&`-prototypes used to fake
  syntax.
- Type constraints of `Any`/`Item` in Moose, Moo + Type::Tiny code where a real
  type is known.

**`dead-code`** (medium; usually `confidence: "medium"` or `"low"`)

Perl calls code in many ways a text search can't see. Before reporting an
unused sub, check that it isn't reached by:

- a method call on an object or class (`$obj->name`, `Class->name`,
  `$obj->$name` with a computed name, `->can('name')`, `AUTOLOAD`);
- export (`@EXPORT`, `@EXPORT_OK`, `%EXPORT_TAGS`, `Sub::Exporter`);
- framework dispatch: Catalyst action attributes (`:Path`, `:Local`,
  `:Chained`, `:Global`, `:Private`), Mojolicious routes
  (`->to('controller#action')`, `->to(action => 'x')`), Dancer route handlers,
  Test::Class `: Test` methods;
- Moose/Moo conventions: `BUILD`, `BUILDARGS`, `DEMOLISH`, `_build_<attr>`
  builders, `trigger`/`default` coderefs, method modifiers (`around`,
  `before`, `after`), roles' `requires`;
- Perl's own hooks: `import`, `unimport`, `DESTROY`, `AUTOLOAD`, `CLONE`,
  `TIE*`/`FETCH`/`STORE`, `use overload` handlers;
- templates (`[% obj.method %]`, `<%= $obj->method %>`), configuration
  (Interchange `UserTag`, `GlobalSub`, `ActionMap`), dispatch tables
  (`my %dispatch = (add => \&add, ...)`), and string names passed to `can`,
  `$self->$name` or `__PACKAGE__->can`.

Unreachable code after `return`, `die`, `exit` or `last`, and private subs
(leading underscore) not referenced anywhere in their package, are high
confidence.

**`commented-out-code`** (low)
- Lines starting with `#` that contain Perl.
- Code hidden in POD: `=begin comment` ... `=end comment`, `=for comment`, or
  `=pod`/`=cut` wrapped around code.
- `if (0) { ... }`, `0 and do { ... }`, and code after `__END__` that isn't
  POD or data.

**`complexity-hotspots`** (medium)
- Subs over about 50 lines or with deep nesting; long `if`/`elsif` chains
  that should be a dispatch table.
- Long regexes without `/x` and comments.
- Nested ternaries, heavy use of punctuation variables, statement modifiers
  chained on complex expressions.

**`long-files`** (medium)
- Count **code** lines: exclude POD blocks and everything after `__END__` or
  `__DATA__`. A well-documented 900-line module with 400 lines of POD is not
  long.
- CGI scripts that mix HTML output, SQL and business logic in one file over
  about 500 code lines are typical god objects.

**`orphaned-dependencies`** (low)

Compare declared prerequisites with `use`, `require`, `use parent`,
`use base`, `extends`, `with` and string-loaded modules. Report both
directions:

- **Declared but never used.**
- **Used but not declared.** This is often the more useful finding: the code
  works on the developer's machine and fails in deployment. Core modules (see
  `corelist` if installed) don't strictly need declaring; report missing core
  modules as low at most.

Modules loaded from strings count as used:

| Code | Module that must be declared |
|------|------------------------------|
| `$self->plugin('Foo')` (Mojolicious) | `Mojolicious::Plugin::Foo` |
| `use Catalyst qw/Foo/` | `Catalyst::Plugin::Foo` |
| `DBI->connect('dbi:Pg:...')` | `DBD::Pg` (likewise `dbi:mysql:` → `DBD::mysql`, `dbi:SQLite:` → `DBD::SQLite`) |
| `__PACKAGE__->load_components('InflateColumn::DateTime')` | `DBIx::Class::InflateColumn::DateTime` |
| `[% USE Foo %]` (Template Toolkit) | `Template::Plugin::Foo` |
| `use autodie qw(:all)` with `system` | `IPC::System::Simple` |

Test-only modules belong in `on 'test'` (cpanfile) or `TEST_REQUIRES`;
author tools in `on 'develop'`.

**`circular-dependencies`** (medium)
- `use` cycles between modules: imports may not exist yet at compile time,
  giving "Subroutine redefined" warnings or undefined subs; Moose `extends`
  cycles fail outright.

**`inconsistent-patterns`** (medium)
- Several object systems in one codebase (hand-rolled `bless` hashes, Moose,
  Moo, Class::Accessor, Object::Pad).
- Several error styles (string `die`, exception classes such as
  Exception::Class or Throwable, return codes, `$obj->error` fields).
- Raw DBI next to DBIx::Class for the same tables; CGI.pm next to PSGI.
- `use base` and `use parent` mixed (low).

**`deprecated-features`**: section 8.

### Quality

**`logging-hygiene`** (low)
- `$DB::single = 1;` (a debugger breakpoint, Perl's `debugger` statement).
- `use Data::Dumper; print Dumper(...)` or `warn Dumper(...)` in non-test
  modules; Data::Printer `p()`/`np()`; `use DDP`; `use Smart::Comments` or
  `### ` comments.
- `print STDERR "here\n"` style leftovers in modules or web code (not in
  command-line scripts).
- Mixing `warn`, `print STDERR` and a logging framework (Log::Log4perl,
  Log::Any, Log::Dispatch, Mojo::Log, `$c->log`).

**`side-effects-on-load`** (medium)
- `BEGIN` blocks, or module-level code, that connect to databases, read files,
  make network calls or `chdir`.
- A module that sets `$SIG{__DIE__}` or `$SIG{__WARN__}` globally (this also
  changes how every `eval` in the program behaves).
- A module that sets special variables globally: `$|`, `$/`, `$\`, `$,`, `$;`,
  `$"`, `$0`, `%ENV` (use `local` inside a block instead).
- `use lib` with a relative path (`use lib 'lib'`, `use lib '.'`): resolves
  against the current directory, not the script's. Use
  `use FindBin qw($Bin); use lib "$Bin/../lib";`.

**`hardcoded-configuration`** (low)
- Absolute paths (`/home/...`, `/usr/local/...`, `/var/www/...`), hostnames
  in DSNs, email addresses, magic numbers for timeouts.

**`test-coverage`** (medium)
- Tests live in `t/` (and author tests in `xt/`). Flag entry points and
  modules with no corresponding test.
- Tests that assert nothing (`ok(1)`), call `plan skip_all` unconditionally,
  or test the happy path only.
- `is(f(), undef, 'name')` where `f` returns an empty list: the arguments shift
  and the test compares the wrong values. Use `scalar f()`.
- If `cover_db/` contains a generated report (for example `cover_db/cover.json`
  from `cover -report json`), use its numbers. Don't run `cover`.

---

## 6. Templates

Most XSS in Perl web apps lives in templates. Find out how each engine is
configured before reporting.

| Engine | Escapes by default? | Look for |
|--------|---------------------|----------|
| Template Toolkit (`.tt`, `.tt2`) | **No** (unless `Template::AutoFilter` or similar is configured) | `[% var %]` holding request or user data without `\| html` / `\| uri`. `[% PERL %]` / `[% RAWPERL %]` blocks (only run when `EVAL_PERL` is on): analyze as code |
| Mojolicious (`.ep`) | Yes, `<%= %>` | `<%== %>` (raw output) and `b($x)` / `Mojo::ByteStream` wrapping user data |
| HTML::Mason / Mason 2 | Depends on `default_escape_flags` (HTML::Mason) or plugins (Mason 2) | `<% $x %>` without `\|h` when no default escaping is configured; `<%perl>` blocks are code |
| Text::Xslate (`.tx`) | Yes | `\| raw`, `mark_raw()` on user data |
| HTML::Template (`.tmpl`) | Only with `default_escape` | `<TMPL_VAR name>` without `ESCAPE=HTML` |
| Interchange ITL | No | `[cgi ...]` and `[value ...]` output without an escaping filter; `[perl]`, `[calc]` and usertags are code |

Also check JavaScript and attribute contexts: HTML-escaping isn't enough inside
`<script>` blocks or `href="..."` (use `| uri`, JSON encoding).

---

## 7. `language-pitfalls` in Perl

Correctness bugs specific to Perl's semantics. Typical severity high when the
wrong value reaches business logic, medium otherwise.

| Pitfall | Example | Fix |
|---------|---------|-----|
| Scalar vs list context | `my $count = @list` (count) vs `my ($first) = @list` (first element); `my $x = (4, 5, 6)` gives 6; `return @list` called in scalar context gives the count | Make the intended context explicit (`scalar`, parentheses) |
| `\|\|` where `//` was meant | `my $qty = $arg{qty} \|\| 1;` turns a valid `0` into `1` | `//` (5.10+) |
| Numeric operator on strings | `if ($status == 'active')`: both sides become 0, always true | `eq`, `ne`, `lt` for strings |
| Stale capture variables | `$s =~ /(\d+)/; return $1;` returns the previous match's `$1` if this one fails | `if (my ($n) = $s =~ /(\d+)/) { ... }` |
| Aliasing changes the original | `s/^\s+// for @names;` or `map { s/x/y/ } @list` changes the array | `s///r` (5.14+) or copy first |
| Precedence of `\|\|` vs `or` | `open my $fh, '<', $file \|\| die ...` (the `\|\|` binds to `$file`, so the open is never checked) | `or die` |
| `return` in Try::Tiny | `try { return $x }` returns from the block only | Return the try's value, or use `feature 'try'` |
| Hash iterator reset | `keys %h` inside a `while (my ($k, $v) = each %h)` loop restarts it forever | Iterate over `keys` |
| Autovivification | `if (exists $h{$a}{$b})` creates `$h{$a}`; checking nested data creates it | Check each level, or `no autovivification` |
| Default `sort` is lexical | `sort @prices` puts 100 before 9 | `sort { $a <=> $b } @prices` |
| `split` drops trailing empty fields | `split /,/, "a,b,,"` gives 2 fields | `split /,/, $s, -1` |
| `localtime` context | `my $t = localtime;` is a string; `my ($t) = localtime;` is seconds | Choose explicitly; use `Time::Piece` / `POSIX::strftime` |
| `chomp` returns a count | `my $line = chomp($input);` | `chomp(my $line = $input);` |
| Global special variables changed without `local` | `$/ = undef;` inside a sub makes every later `readline` slurp | `local $/;` inside a block |
| `&foo;` call form | Passes the caller's current `@_` implicitly | `foo()` |
| Floating point for money | `0.1 + 0.2 != 0.3`; `int(19.99 * 100)` is 1998 | Integer cents or `Math::BigFloat` |
| `$a` / `$b` declared with `my` | Breaks `sort` blocks in that scope | Use other names |
| Byte vs character strings | `length` of undecoded UTF-8 counts bytes; `:utf8` layer on input doesn't validate | `:encoding(UTF-8)`, `Encode::decode`, `use utf8` for non-ASCII literals |

---

## 8. `deprecated-features` in Perl

Judge against the target version (section 1.5). Severity medium unless noted.

| Construct | Status | Replacement |
|-----------|--------|-------------|
| Smartmatch `~~`, `given`/`when` (`use feature 'switch'`) | Experimental since 5.18, deprecated since 5.38 | `grep`, `List::Util::any`, `for`/`if` chains, dispatch tables |
| `my $x if 0;` / `my $x = ... if $cond;` | Fatal for the constant-false form since 5.30; the conditional form has undefined behavior | Declare unconditionally; `state` for persistence |
| `defined(@array)`, `defined(%hash)` | Fatal since 5.22 | `if (@array)` |
| Indirect object syntax `new Foo(...)` | Discouraged; disabled by `use v5.36` | `Foo->new(...)` |
| Apostrophe as package separator (`isn't`, `Foo'Bar`) | Deprecated since 5.38 | `::` |
| `use lib '.'` or relying on `.` in `@INC` | `.` removed from `@INC` in 5.26 (security) | `FindBin` |
| Bareword filehandles (`open FH, ...`) | Global and unscoped; can be disabled with `no feature 'bareword_filehandles'` (5.34+) | Lexical handles `open my $fh, ...` |
| Two-argument `open` | Unsafe (section 5) | Three-argument `open` |
| `use base` | Superseded | `use parent` (low) |
| `CGI.pm` HTML-generation functions (`start_html`, `h1`, ...) | Deprecated by CGI.pm's own documentation | Templates |
| `Switch.pm` source filter | Removed from core in 5.14; fragile | See smartmatch row |
| An unsupported interpreter version | Section 1.5 | Upgrade |

---

## 9. Optional static tools

You may use these tools **only if they are already installed**. Don't install
anything. Treat their output as leads: read the code and confirm each one
before reporting it, and drop anything section 4 says not to flag.

**`perlcritic`** (Perl::Critic). Parses code with PPI and never runs it, so it
is safe on any repository. Run it from the project root so it picks up the
project's `.perlcriticrc`, and don't add the project's `lib/` to `PERL5LIB`:

```bash
perlcritic --severity 3 --verbose '%f:%l:%c:%s:%p:%m\n' lib bin script t
```

Findings at severity 5 and 4 are more likely to be real problems; severity 3
and below is mostly style. Useful mappings:

| Policy | Dimension |
|--------|-----------|
| `InputOutput::ProhibitTwoArgOpen` | `input-validation-gaps` |
| `BuiltinFunctions::ProhibitStringyEval` | `input-validation-gaps` |
| `InputOutput::RequireCheckedOpen`, `RequireCheckedClose`, `RequireCheckedSyscalls` | `silent-error-handling` (unless `autodie`) |
| `ErrorHandling::RequireCheckingReturnValueOfEval` | `silent-error-handling` |
| `Subroutines::ProhibitExplicitReturnUndef` | `default-return-masking` (check the callers' context) |
| `ValuesAndExpressions::ProhibitMismatchedOperators` | `language-pitfalls` |
| `RegularExpressions::ProhibitCaptureWithoutTest` | `language-pitfalls` |
| `Variables::RequireLocalizedPunctuationVars` | `language-pitfalls` / `side-effects-on-load` |
| `TestingAndDebugging::RequireUseStrict`, `ProhibitNoStrict`, `Miscellanea::ProhibitUnrestrictedNoCritic` | `type-safety-escapes` |
| `Objects::ProhibitIndirectSyntax`, `Variables::ProhibitConditionalDeclarations` | `deprecated-features` |
| `ControlStructures::ProhibitUnreachableCode`, `Subroutines::ProhibitUnusedPrivateSubroutines`, `Variables::ProhibitUnusedVariables` | `dead-code` |
| `Subroutines::ProhibitExcessComplexity` | `complexity-hotspots` |

Put the policy name in the issue's `references`
(`Perl::Critic::Policy::InputOutput::ProhibitTwoArgOpen`).

**`cpan-audit`** (CPAN::Audit). Checks distributions against the CPAN Security
Advisory database, which it ships with (no network needed). For each pinned
dependency in `cpanfile.snapshot`, run `cpan-audit dist <Dist-Name> <version>`
(or `cpan-audit deps .` for the declared ranges). Put the CPANSA or CVE ID in
`references`.

**`scan-perl-prereqs`** (Perl::PrereqScanner). Lists the modules code loads:
`scan-perl-prereqs lib bin script`. Compare with the declared prerequisites for
`orphaned-dependencies`, remembering the string-loaded modules in section 5.

**`corelist`** (Module::CoreList). `corelist Module::Name` tells you whether a
module ships with Perl, and since which version.

Never use `perl -c`, `perl -MO=...`, `prove` or a build script (section 3).

---

## 10. Confidence

Set the optional `confidence` field on Perl issues:

- **`high`**: the evidence is in the lines you quote: an interpolated SQL
  string, a two-argument `open` on request data, a hardcoded password.
- **`medium`**: the finding depends on code or configuration you checked but
  that lives elsewhere (`RaiseError` set in another module, a template engine's
  escaping configured in the app class).
- **`low`**: Perl's dynamic features could make the finding wrong. Most
  `dead-code` and `orphaned-dependencies` findings in projects that use
  dispatch by name, `AUTOLOAD`, plugins or templates.

Prefer reporting a real but uncertain finding with `confidence: "low"` over
dropping it or overstating it.

---

## 11. Incremental scans

In addition to `incremental.md`:

- A change to `cpanfile`, `cpanfile.snapshot`, `Makefile.PL`, `dist.ini` or
  `META.json` re-runs the `known-vulnerabilities` and `orphaned-dependencies`
  checks for the whole project.
- A change to `.perlcriticrc` re-runs perlcritic-based checks on all Perl files
  (if perlcritic is used).
- When a module's exports (`@EXPORT`, `@EXPORT_OK`), a Moose role or a base
  class changes, consider re-analyzing the files that `use` it: a removed
  export breaks importers at compile time.
