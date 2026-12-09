# Testing: reference

The rule `__RULES_DIR__/testing.md` attaches when you edit `tests/**` and covers
`TestApp.fromApp()`, CSRF, the client, every assertion and the common mistakes.
This file holds the rest.

## Creating a TestApp

```typescript
import { TestApp } from '@guren/testing'

const http = await TestApp.create()             // boots a fresh Application
const http = await TestApp.create({ boot, providers, routes })  // all optional
const http = await TestApp.fromApp(app)         // wrap the app exported by src/app.ts
```

`fromApp()` boots the app for you and binds its `fetch` to the instance.
It is `async` — `await` it. Calling it from several test files is fine:
`Application.boot()` is idempotent and reuses the first boot.

Keep `TestApp.create({ ... })` for isolated slices (a single route or
middleware under test).

`TestApp.fromFetch(fn)` — the only one of the three that is *not* async —
wraps an arbitrary fetch function, e.g. a bare Hono app:

```typescript
const hono = new Hono()
const http = TestApp.fromFetch((request) => hono.fetch(request))
```

Do not reach for it to wrap a Guren `Application`; use `fromApp()`. Hand-wiring
one is where the footgun lives: `Application.fetch` reads instance state, so
`fromFetch(app.fetch)` throws `undefined is not an object (evaluating
'this.hono')` at the first request. It has to be an arrow —
`fromFetch((request) => app.fetch(request))` — which is exactly what
`fromApp()` does for you.

All three set `GUREN_TESTING=1` so `actingAs()` header auth is accepted.

**Session + CSRF in tests.** `TestApp.create()` accepts `auth` just like `createApp({ auth: {} })`. Without it, session + CSRF middleware are **not** mounted — JSON requests (`app.json().post(...)`) pass with no CSRF check at all, which is fine for quick validation/auth-guard checks but not representative of production. To exercise real CSRF behavior (and for `withCsrf()` to work — it throws `"did not set an XSRF-TOKEN cookie"` otherwise):

```typescript
const app = await TestApp.create({
  auth: {},
  routes: registerWebRoutes,
})
const csrf = await app.withCsrf()
```

**Included in `create-app`-scaffolded apps' `devDependencies`** by default (`default`/`api` blueprints) — if it's missing (e.g. an older scaffold, or a project set up by hand), run `bun add -d @guren/testing`. The main entry does not require vitest; `useDatabaseTransactions()`/`useTruncateTables()` pick up bun:test's injected globals automatically — under vitest, `import '@guren/testing/vitest'` once in your setup file to register its hooks.

## Console commands

```typescript
import { kernel } from '../src/console'

const result = await http.console(kernel, 'posts:scheduled', '--days=7')
result.assertExitCode(0)
expect(result.stdout).toContain('2 posts scheduled')
```

Arguments follow the name as you would type them. `stdout` holds what the
command wrote through its output (`this.line()`, `this.info()`, `this.table()`),
one entry per line without colours; `stderr` holds `this.error()` and the
message of an error the command threw. A failed `assertExitCode()` prints the
last lines of `stderr`.

- Pass the kernel built over the app under test, or the command resolves its
  services from a container your fakes are not bound on.
- An unregistered name throws, and so do `help`, `--help`, `-h` and `list`,
  which the kernel answers itself.
- `console.log` is not captured, and a command that prompts (`ask()`,
  `confirm()`, `choice()`, `secret()`) waits on a terminal the test lacks.
- Calls on one kernel run one after another.

## Asserting an order

`assertOrdered({ rows, by })` is on a console result and on a response.

| `rows` | Reads | A row is |
|--------|-------|----------|
| `{ lines: { separator, fields } }` | `stdout`, blank lines dropped, split on `'tab'`, `'comma'` or `'space'` runs | the named fields |
| `{ prop: 'comments' }` | a dot path into the Inertia page's props (send `http.json()`) | an object |
| `{ json: 'data' }` | a dot path into the JSON body, `''` for the body itself | an object |

`by` lists keys in sort order, each `{ key, direction: 'asc' | 'desc' }`.
Numbers compare as numbers and strings character by character, so
`toISOString()` timestamps sort in time order. A printed field is a string,
where `10` sorts before `9`: add `as: 'number'` (it also parses a string in a
response row, such as a decimal column serialized as `"9.50"`).

A failure names the key and the two rows, and its last line is
`guren:order {...}` with an `outcome` of:

- `violated`: two neighbouring rows are out of order.
- `unexercised`: a `by` key decides no neighbouring pair (rows equal on every
  earlier key and different on this one), so code ignoring it would pass.
  Seed rows that tie on the earlier keys.
- `unreadable`: a missing key, a `null`, a number on one row and a string on
  another, a line with the wrong field count, or a number that cannot be held
  exactly.

Rows inserted in the expected order pass against a query that does not sort,
so insert them in another order. The assertion says nothing about which rows
are present: that is `assertRows()`.

## Asserting rows

`assertRows({ rows, has, missing })` is on a console result and on a response,
and reads `rows` from the same three places as `assertOrdered()`. `has` names a
row that must be listed and `missing` one that must not; give either or both.

```typescript
await http.json().get(`/posts/${post.id}`)
  .assertInertia('posts/Show')
  .assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } })
  .assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })

const result = await http.console(kernel, 'posts:scheduled')
result.assertExitCode(0).assertRows({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  missing: { title: 'Published last week' },
})
```

A pattern maps dot paths into a row to values (`{ 'author.name': 'Ada' }`). A
row matches when every path holds an equal value, compared as JSON with nothing
converted: `'1'` does not match `1`, and a field of a printed line is a string.
A prop or path holding an object, such as `{ prop: 'post' }`, is read as one
row. One call takes one pattern for each of `has` and `missing`; a second row
is a second call.

A failure's last line is `guren:rows {...}` with an `outcome` of:

- `violated`: no row matches a `has` (the first five rows are shown), or a row
  matches a `missing`.
- `unexercised`: a `missing` on an empty list, or rows at a `data` path whose
  `meta` says there is a further page. Create the row the `missing` names and
  another one that stays listed, fewer than a page.
- `unreadable`: a row that does not hold a path of the pattern (so a misspelt
  key fails), a body that is not JSON, a deferred prop (request it with a
  partial reload), or a line with the wrong field count.

`assertRows()` cannot tell whether the row a `missing` names was ever created,
so assert it in the database in the same test. For a plan behaviour with
`expect.rows`, `plan:verify` requires an `assertRows()` per entry whose literal
equals it, on the result of the planned request or `console()` call, chained or
on a `const` bound to it; a missing one fails the step before any test runs.

## Test database isolation (SQLite)

`bun test` sets `NODE_ENV=test` automatically. A current scaffold's `config/database.ts` branches on it so tests never touch the dev DB:

```typescript
filename: (context) => {
  const values = context?.env ?? env.parse(undefined, { mode: 'report' }).values
  return process.env.NODE_ENV === 'test'
    ? values.TEST_DATABASE_URL ?? './data/guren.test.db'
    : values.DATABASE_URL ?? './data/guren.db'
},
```

Default test file: `./data/guren.test.db`. Override with `TEST_DATABASE_URL` (e.g. per CI shard). If `config/database.ts` writes straight to `DATABASE_URL`/`./data/guren.db` with no `NODE_ENV` check (pre-1.2.0 scaffold), retrofit its `filename` to branch on `NODE_ENV` the same way. With `config/env.ts`, declare `DATABASE_URL` and `TEST_DATABASE_URL` there and read them from `values` as above: `guren/no-unvalidated-env-read` reports a `process.env.DATABASE_URL` read in `config/`. Without `config/env.ts`, read `process.env` and branch the same way.

**Cleanup between tests:** prefer `resetDatabase()` (exported from `config/database.ts`) in `beforeEach` — it operates on the same connection your models use, and drops every table then re-applies migrations, so the tables are queryable straight after (same end state as `guren db:reset`; an extra `migrateDatabase()` call is harmless but redundant). `useTruncateTables(tables)`/`useDatabaseTransactions()` from `@guren/testing` need a `DatabaseConnection` (`query`/`execute`/`beginTransaction`/`commit`/`rollback`) registered via `setTestDatabase()` — Guren's SQLite adapter doesn't expose one (`getDatabase()` resolves to the raw Drizzle instance, not this shape), so you'd have to hand-write an adapter. Only `useDatabaseTransactions()` requires that adapter to wrap the *same* connection your models write through (it begins/rolls back a transaction on it); `useTruncateTables()` just runs `DELETE FROM` per table, which commits immediately regardless of connection. `resetDatabase()` avoids the adapter question entirely.

## Generating test files

`bunx guren make:test <Name>` auto-detects the runner: explicit `--runner bun|vitest` wins,
otherwise it checks for a `vitest.config.*` file or a `vitest` dependency in `package.json`,
falling back to `bun:test`. Pass `--controller` for a controller test — it suffixes the class
name with `Controller` and writes to `tests/controllers/${ClassName}.test.ts`, matching where
`guren check` looks for it.
