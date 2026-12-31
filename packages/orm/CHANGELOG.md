# @guren/orm

## 2.19.0

### Minor Changes

- c8e0460: `createPostgresDatabase({ clientOptions: { prepare: true } })` now sends model and query-builder queries as named prepared statements. Without it each query with a parameter takes two round trips to the server, because drizzle asks for an unnamed statement; with it a connection pays the second trip once per query. The ORM also keeps the statements it builds for reads by simple conditions (`find()`, `where(...)`, `count()`, `paginate()`, eager loads) instead of building them on every call.

  The default is unchanged: with `prepare` unset or `false`, queries go out as before. Leave it off behind a pooler that gives each transaction another connection. An app that already passes `prepare: true` starts sending its ORM queries by name with this release. A query with more than 32 parameters, or past 500 distinct queries per client, still goes unnamed, so the server does not collect a statement per length of an IN list.

  With `prepare: true`, a migration that changes the type of a column an open connection has read fails one transaction per statement and connection (`cached plan must not change result type`). Queries outside a transaction are retried.

### Patch Changes

- c8e0460: A relation's model reference (`() => import('./User.js').then((m) => m.User)`) and the SSR entry are resolved once and remembered, instead of going through the module loader on every eager load and every server-rendered page. A reference that returned a different model from one call to the next now keeps the first one.

## 2.18.0

### Minor Changes

- dd22f7a: Bulk `update()`, `forceUpdate()` and `delete()` on a query builder take `{ returning: false }`: the statement is sent without `RETURNING` and the call resolves to the number of rows it matched, as the driver reports it, instead of one written row. On a large write this skips sending back and decoding every column of every affected row. Calls without the option resolve as before. Custom adapters opt in by implementing `updateCountAdvanced` and `deleteCountAdvanced`; without them the option throws before writing.

  The database session, OAuth state, API token and attachment stores send their deletes and the session TTL refresh without `RETURNING` where the adapter can count rows. `consume()` of the OAuth state store keeps it, since it reads the deleted row.

- e13e23a: `createPostgresDatabase()` now opens its client as a pool of up to 10 connections instead of one, so concurrent requests no longer queue behind a single connection and an open transaction no longer stalls every other request. Pass `clientOptions: { max: 1 }` to keep the old behaviour, as a serverless function with a per-instance connection budget should.

### Patch Changes

- 7d463f1: `Model.find(value, key)` and `findOrFail(value, key)` now read at most one row, so a lookup on a column many rows share (route model binding by slug, a lookup by email on an unindexed column) no longer transfers every match. A bundle that uses none of the ORM, such as a Cloudflare worker with no database, now leaves `@guren/orm` out; the duplicate-copy warning still runs wherever the ORM is used.
- 099d5ac: Sibling eager loads (`with(['author', 'comments', 'tags'])`), `withCount()` over several relations, `paginate()`'s COUNT and page query, and a route's model bindings (`/posts/:post/comments/:comment`) now run at the same time instead of one after another, outside transactions. The results, the order of relation keys on each record and the error thrown when a query fails (a route's first missing parameter is still the 404) are unchanged.

  Reads overlap only where every adapter they go through allows it: sibling relations stay one at a time when any related, through or morph-target model (nested paths included) uses an adapter that does not opt in. `paginate()` reads the requested page beside the COUNT only when it skips at most 10,000 rows, so an out-of-range page within that bound takes three queries where it took two, and a deeper or out-of-range page beyond it reads after the COUNT as before.

## 2.17.2

### Patch Changes

- 1b34832: Let `createMySqlDatabase()` sign in to a local MySQL 8.4 again with mysql2 3.26. That release stopped fetching the server's RSA public key over a connection without TLS unless `allowPublicKeyRetrieval` is set, which broke the first connect of a `caching_sha2_password` user (the MySQL 8.4 default) against a local container. The factory now sets the option when the connection string names a loopback host (`localhost`, `127.x.x.x`, `::1`) and the installed mysql2 knows it. A remote host is left alone, and an `allowPublicKeyRetrieval` in the URL or the client options always wins.

## 2.17.1

### Patch Changes

- 9f7acba: The SQLite driver no longer quotes a rejected connection URI in the error it throws. A `DATABASE_URL` naming another driver (`postgres://user:secret@host/db`) used to appear whole in the boot and migration error, password included; the message now names only the URI's scheme and where it came from.

## 2.17.0

### Minor Changes

- 1f1bb2a: `createAwsDataApiDatabase()` now retries a call the Data API cancelled because the Aurora Serverless v2 cluster was paused (`DatabaseResumingException`). A cluster with a minimum capacity of 0 ACUs pauses when idle, so the first `db:migrate`, `db:status`, seed, console command or query after a pause failed and passed on a second run. The adapter waits 1 second, doubles the wait up to 5 seconds, and rethrows the exception 60 seconds after the first try. It logs one warning per pause. No other error is retried.

  The new `resumeRetry` option sets the limits or turns the retry off:

  ```ts
  createAwsDataApiDatabase({
    migrationsFolder: new URL("../db/migrations", import.meta.url),
    resumeRetry: { timeoutMs: 20_000, maxDelayMs: 2_000 }, // or false
  });
  ```

  A `timeoutMs` that is not a finite number of 0 or more, or a `maxDelayMs` that is not a finite number above 0, throws when the factory is created.

  A call that used to fail at once can now hold its caller for up to 60 seconds. Where the function timeout is shorter than that, lower `timeoutMs` or pass `resumeRetry: false` to keep the earlier behaviour. `AwsDataApiResumeRetryOptions` is exported from `@guren/core`.

- 95a07f2: `@guren/orm/internal/migration-guard` exports `readCreationStatements()`, which reads a migration that does nothing but create tables, their indexes and their foreign keys in the statements drizzle-kit writes, and gives `undefined` for anything else, and `snapshotRecordsCreation()`, which holds a drizzle-kit snapshot to the previous one plus what those statements create. `guren change:lane` reads them to judge a migration an approved plan declares.

### Patch Changes

- f2c2d69: The destructive-migration guard now reads a migration the way drizzle's migrator runs it as well as the way the file reads. The migrator cuts the file at every `--> statement-breakpoint`, including one inside a comment or a string, and runs each piece on its own, so `-- x --> statement-breakpoint DROP TABLE "users";` drops a table the guard used to read as a comment. Findings from both readings count, at their lines in the file, for the boot guard, `guren db:migrate`, `guren check` and `guren change:lane`. On PostgreSQL a line comment now also ends at a bare carriage return, as the server ends it, so `-- x\rDROP TABLE "users";` is reported too.

  A separator inside a comment or a string that only reads as harmless (`/* note --> statement-breakpoint */`) is now reported as `unreadable`, since the migrator runs the broken piece it leaves; under `destructiveMigrations: 'refuse'` that stops the boot until the separator is removed or the file carries the marker.

## 2.16.2

### Patch Changes

- 721600b: The seeder loader skips dot files in `db/seeders/`. macOS writes a `._<name>.ts` AppleDouble file beside each file copied to a non-HFS volume or packed into an archive, and importing one failed the whole seed run with a syntax error.

## 2.16.1

### Patch Changes

- 4501ef4: `Model.update()` and `Model.forceUpdate()` resolve to `undefined` when the condition matches no row, whatever the model declares. A model with `casts` threw `TypeError: record is not an Object` there, and a model with only `accessors` resolved to an object holding the accessors computed from nothing (`{ shout: 'undefined!' }`), which an `if (!post)` check read as a record that was found. The `updated` and `saved` hooks and observers no longer run for an update that changed no row; they were called with `undefined`.

## 2.16.0

### Minor Changes

- 1a89a1b: Models and the query builder gain `increment()` and `decrement()`: `Post.increment({ id }, 'views')` and `Product.where({ id }).where('stock', '>=', 2).decrement('stock', 2)`. Each runs `column = column + amount` in one `UPDATE`, so concurrent requests lose no count, and resolves to the number of rows it changed on every dialect, which lets a condition act as a guard. The amount defaults to `1`; a `numeric` or `decimal` column also takes a decimal string such as `'10.50'`, which PostgreSQL and MySQL add exactly. A column that is not numeric is refused, as is a fractional amount on an integer column. Global scopes apply as they do to `update()`; `fillable`, mutators and hooks do not run. `@guren/core` re-exports the new `IncrementAmount` type, and a custom adapter supports the methods by implementing `incrementAdvanced`.

  `guren audit`, `guren check` and the plan impact scan read the two methods as writes of the column they name, and the agent harness reference lists them.

## 2.15.1

### Patch Changes

- 5e946a4: `findWith()` and `findWithOrFail()` load relations before the model's casts and accessors run, as `with()` and the query builder do. A cast or an accessor that rewrote a key column (a morphTo type column, a foreign key) made the loader match on the rewritten value and return `null` or an empty list.
- 7f16867: `Model.serialize()` and `serializeMany()` apply each eager-loaded relation's own model rules to its rows, at every depth, so a related model's `hidden` columns no longer reach the output: `Post.serializeMany(await Post.with('author'))` leaves out the author's `passwordHash` when `User` hides it. A morphTo row is filtered by the model its load resolved, or, for a row no load produced, the one `Model.morphMap` names for its type. A related row follows the rule the serialized record does: when its model sets `visible`, the row keeps only the keys `visible` names, relations included, in their loaded order, each kept relation filtered by its own model; otherwise its `hidden` keys go. A related model's `appends` are not computed for relation rows. A relation declared with a synchronous lazy reference (`() => Token`) is filtered even when no load in the process has resolved it, since the serializer calls the reference; one declared with an asynchronous reference is filtered once a load or an earlier serialization has settled it, and its rows pass through as they are before that. The serialized model's own `hidden`, `visible` and `appends` behave as before, and `serializeRecord()` is unchanged.

## 2.15.0

### Minor Changes

- b8bb897: `createD1Database({ binding: 'DB' })` and `new R2Driver({ binding: 'MEDIA' })` take the binding's name (RFC 0035 §2.1). The name is read from the Workers env the first request captured, at the first query or storage operation. A D1 factory given a name reports it from `describe()`, so the introspected app names the binding the database uses. `StorageManager.registerDisk(name, factory, { driver, binding })` records what a factory builds, and `describe()` reports it without building the disk. `r2Disk(options)` from `@guren/plugin-cloudflare` returns both arguments from one options object. An empty binding name is refused when the factory or driver is created. The closure form keeps working. `@guren/plugin-cloudflare/env` keeps the captured env under `Symbol.for('guren.workersEnv')` on `globalThis`, which is how `@guren/orm` reads it without importing the plugin.
- e4707a1: The introspection manifest gains a `database` section (RFC 0033 §3): the dialect and whether the database is `local`, `remote` or `unknown`, read without connecting and never including the connection string. Every built-in factory (`createPostgresDatabase`, `createMySqlDatabase`, `createSqliteDatabase`, `createD1Database`) has a `describe(context?)` that resolves its connection setting under the app's env; `ConfigurableDatabase` declares it as optional, so a custom adapter without it leaves the section unverified. Anything not shown to be on a loopback host or a local file reads as `unknown`, never `local`.
- fbdf3cd: Add the destructive-migration guard (RFC 0034). A pending migration that drops a table or column, narrows a column type, rebuilds a SQLite table (`__new_<table>`), renames, truncates, or deletes every row is reported with its `migration.sql:<line>` unless its file carries a `-- guren:allow-destructive: <reason>` comment. A statement against a table an earlier pending migration creates is exempt, so a fresh database still applies the whole history, and a type change the drizzle-kit snapshots show widening passes, as does a SQLite rebuild they show copying every column (an added default or foreign key).

  - **`guren db:migrate` now refuses such a migration before applying anything, in every environment.** This is a behaviour change: a deploy script running `db:migrate` over an unacknowledged drop stops with a non-zero exit. Add the comment to the migration, or pass `--allow-destructive` for one run. `--dry-run` judges the pending migrations without applying them (it now reads the database's migration tracker) and exits 1 on a finding; `--json` reports what was judged under `destructive`.
  - The SQLite, PostgreSQL, MySQL and Data API factories take `destructiveMigrations: 'warn' | 'refuse'` for the migrations they apply at boot. The default is `'warn'`, which prints the statements and applies them; new apps scaffolded by `create-guren-app` set `'refuse'`. `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1` lets one refused run through. `DestructiveMigrationError` and the `DestructiveMigrationMode` type are exported from `@guren/core`.
  - `migrationStatus()` rows carry the `path` of each local `migration.sql`.
  - `guren check` (and so `check --ci` and `guren gate`) reports an unacknowledged destructive migration among those not yet on `main`. This is also the guard for Cloudflare D1, whose migrations wrangler applies.
  - A newly installed agent harness asks before `db:fresh`, `db:reset`, `db:migrate --allow-destructive` and `queue:flush` (Claude `permissions.ask`, Codex `prompt` rules). `agent:sync` does not rewrite an existing `.claude/settings.json` or `.codex/rules/guren.rules`, so add those entries by hand. The `db-manage` skill, which sync does refresh, tells the agent to ask the user before acknowledging a destructive migration.

### Patch Changes

- d267cde: Close gaps in the destructive-migration guard (RFC 0034), each of which let a destructive statement through:

  - The scanner reads SQL in the migration's dialect (from the driver, the factory's `describe()`, or `snapshot.json`; every dialect's reading when none names one): MySQL backslash escapes and `#` comments, PostgreSQL `E'…'` strings. A string can no longer hide the statement after it.
  - Statements in a `CREATE PROCEDURE`/`FUNCTION`/`TRIGGER` body, a function body written as a string and an `EXECUTE '…'` literal are judged; SQL built at run time is reported `unreadable`.
  - New kinds: `drop-partition` (MySQL `DROP PARTITION`) and `drop-cascade` (`DROP TYPE … CASCADE` and the like, PostgreSQL `DROP OWNED`). `TRUNCATE PARTITION` is a `truncate`.
  - A SQLite rebuild is exempt only when the copy's own `CREATE TABLE` keeps every column's type, so a `--custom` migration's repeated snapshot vouches for nothing, and not when another table references it with `ON DELETE CASCADE`/`SET NULL`/`SET DEFAULT` where foreign keys stay on (Cloudflare D1).
  - MySQL's bare `DECIMAL` is `DECIMAL(10,0)`, so `DECIMAL(12,2)` to `DECIMAL` is narrowing.
  - A refusal over an unreadable migration tracker names the read error and keeps it as the `cause`.
  - `guren check` lists changed paths with `git -z`, so a migration folder with a non-ASCII name is judged, and falls back to `origin/HEAD`, then `master`, when there is no `main`; untracked paths are listed root-relative (`--full-name`), so an untracked migration in an app below the repository root is no longer dropped. In an app with migrations, commits with no merge base (a shallow clone) are now a gating `migrations-destructive-no-base` finding, so a CI checkout needs the base branch's history: the scaffolded workflow now checks out with `fetch-depth: 0`, and an existing app running `guren gate` in CI should do the same. On `main` itself the rule says that merged migrations are not judged (`migrations-destructive-on-base`, advisory). It reads `config/database.ts` to tell a bun:sqlite app, whose rebuilds run with foreign keys off, from a D1 one.

## 2.14.0

### Minor Changes

- 85436ba: `QueryBuilder.update(data, { set })` writes columns the server chooses beside the filtered data, as `Model.update(where, data, { set })` does (RFC 0031). `set` goes through the same `filterFillable()` step, so it refuses `id`, a credential column, a fillable key, a key `data` also carries, and a model with no `fillable`.

## 2.13.1

### Patch Changes

- a9ad746: `createSqliteDatabase()` now turns on foreign-key enforcement (`PRAGMA foreign_keys = ON`) for every connection it opens. SQLite leaves it off per connection, and only `resetDatabase()` used to enable it, so a test suite saw `onDelete: 'cascade'` work while the dev server and production ignored every `REFERENCES` clause.

  What changes for a SQLite app:

  - Deleting a parent row now cascades, sets null or restricts as the schema declares.
  - Deleting a parent that children still reference, under the default `NO ACTION`, now fails with `FOREIGN KEY constraint failed` instead of leaving orphaned rows.
  - Inserting a row whose foreign key names no parent now fails. A seeder that inserts children before their parents, or clears parent tables first, has to reorder, as it already does on Postgres and MySQL. So does a `useTruncateTables()` list run through the connection `getDatabase()` returns.
  - Rows already orphaned in an existing database are not checked or removed. `PRAGMA foreign_key_check` lists them.

  Migrations run with enforcement off and turn it back on afterwards. The migrator applies them inside one transaction, where a drizzle-kit table rebuild's own `PRAGMA foreign_keys=OFF` is ignored, so its `DROP TABLE` would otherwise cascade into the child tables. No foreign-key action fires during a migration either: a data migration that deletes parent rows leaves their children behind. When a run applies at least one migration, the factory then runs `PRAGMA foreign_key_check` and warns about any row left without its parent.

## 2.13.0

### Minor Changes

- 122e175: `Model.create()` and `Model.update()` take a `set` option for columns the server chooses, such as an owner: `Post.create(data, { set: { authorId: user.id } })` (RFC 0031). `data` is filtered by `fillable` as before. The `set` columns skip it, and must not be listed in it. That rule also refuses request data spread into `set`. The same rules refuse a `set` on a model without `fillable`, an `id` or a denied column in `set`, and a key in both `data` and `set`. Every refusal is a `MassAssignmentException` with the existing `denied` or `not-fillable` reason. The transaction scope's `create` and `update` take the option too, and `ModelSetOptions` is exported from `@guren/orm` and `@guren/core`.

  Calls without `set` keep their signatures and behaviour. The `not-fillable` message now points at `set` for a value the server chooses, instead of at `forceCreate()`.

### Patch Changes

- 9cd5e44: `where(field, 'is null')` and `where(field, 'is not null')` (two arguments, so the value form) now throw instead of compiling to `field = 'is null'`. The call type-checks (on any column from `Model.where()`, on string columns from a builder), and it silently dropped every NULL row. The error names `whereNull()` / `whereNotNull()` and the three-argument form `where(field, 'is null', null)`; `orWhere()` and the `where()` of a transaction scope behave the same. A value equal to a value-taking operator (`'like'`, `'in'`) is still read as a value.

  The throw also reaches a two-argument call whose value comes from input: `Post.where('title', input)` with `input === 'is null'` used to match that title and now throws. Pass such input as `where('title', '=', input)`. It ships as a patch because the typed call it targets never returned what it read as; `find()` / `findOrFail()` on a scoped model are unaffected, since they now filter through the object form.

  The transaction scope's `where()` now tells the operator form from the value form by argument count, as `Model.where()` does: a wrapper that always forwards three arguments, `where(f, v, undefined)`, has `v` read as the operator.

## 2.12.0

### Minor Changes

- 002d087: `toDrizzle()` without an argument no longer throws on SQLite while another request holds a transaction open. Awaiting the query now waits for that transaction to settle, like the model's own reads and writes (a statement from `.prepare()` too), and a query awaited inside the transaction's callback runs on it instead of throwing. The synchronous `.all()`, `.get()`, `.run()` and `.values()` still throw during another request's transaction, since they cannot wait. Adapters gain an optional `queueExecution()` hook for this.

### Patch Changes

- 002d087: `SoftDeletes` models now run the `deleting` and `deleted` hooks and observers on `delete()` and `forceDelete()`, so a `deleting` callback that returns `false` stops a soft delete as the documentation describes. An observer registered with `observe()` inside a lifecycle callback now applies from the next write rather than joining the one in progress. Model create, update, and delete share one internal lifecycle sequence.
- 002d087: Separate relation fetching, record matching, and nested traversal from Model while preserving scoped queries, batching, transforms, and protected loader overrides.
- 002d087: Keep transaction state with its database connection when the default connection changes. Route model updates and deletes through the same scoped write pipeline as query builders, with shared SQLite, PostgreSQL, and MySQL contract coverage.
- 002d087: Protect SQLite transaction isolation, reject unsupported bulk-write pagination, and honor soft deletes through query builders. Preserve concurrent cache counters, expiration deadlines, tag namespaces, rate-limit admission, and once-listener execution. Apply scheduler timezones, validate cron fields, find leap-day occurrences, and encode storage URL paths. Serialize single-attachment replacements within a process and support a shared collection lock across processes.

  Tagged caches create tag namespaces with the store's atomic `add()` when it has one; a custom store without it keeps the previous non-atomic behavior. The file store locks only its read-modify-write operations (`add()`, `increment()`, `decrement()`), and takes over a lock still held after five seconds, so a crashed process no longer leaves a key unusable. Bulk writes with limit, offset, or ordering now throw rather than silently ignoring those options.

## 2.11.1

### Patch Changes

- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.
- a461482: Add a README, rendered on the package's npm page: what the package is, how to install it, one usage example, and its subpath exports.

## 2.11.0

### Minor Changes

- 909b4b6: A database connection can read the validated environment (RFC 0027 Part 1). `configureOrm(context?)` on the Postgres, MySQL, SQLite and AWS Data API factories accepts `{ env }`, and a function passed as `connectionString`, `filename`, `database`, `resourceArn` or `secretArn` receives it. The factory keeps the context it was given, so migrations, the admin client and error reporting resolve against the same env as the connection. When a handle opened earlier resolves to a different database under the new context, `configureOrm()` closes it and runs migrations again against the new one. Called without a context, as `guren db:migrate` and scripts do, the resolver receives `undefined` and falls back as before.

  Every factory gains `hasMigrations()`, which reports whether the migrations folder holds a migration without touching the database (always `false` on D1, whose migrations wrangler applies).

  `defineDatabaseConfig(database, { seedOnBoot })` from `@guren/core` puts `config/database.ts` into `createApp({ config })`: it binds `database`, and at boot calls `configureOrm({ env })`, then runs the seeders when `seedOnBoot` is set and `hasMigrations()` is true. Without an env schema it passes no context.

  ```ts
  // config/database.ts
  const database = createPostgresDatabase({
    migrationsFolder: new URL("../db/migrations", import.meta.url),
    connectionString: (context) =>
      (context?.env ?? env.parse().values).DATABASE_URL,
  });
  export const { getDatabase, migrateDatabase, configureOrm, seedDatabase } =
    database;
  export default defineDatabaseConfig(database, {
    seedOnBoot: process.env.NODE_ENV !== "production",
  });
  ```

- d67480f: The query builder gains `sum()`, `avg()`, `min()`, `max()` and `exists()`. They apply the model's global scopes, `SoftDeletes` included, the way `get()` does. A sum keeps the column's type: `numeric`/`decimal` columns come back as a string and `bigint({ mode: 'bigint' })` columns as a bigint, so no digit is lost. `toSql()` returns the scoped conditions as a Drizzle `SQL` fragment, and `toDrizzle()` starts a Drizzle select with them applied, or applies them to a select you pass (joins included), along with the builder's `orderBy()`, `limit()` and `offset()`. A later `.where()` on that select is AND-ed with the scopes instead of replacing them. `@guren/core` re-exports the new `AggregateFunction`, `SumValue`, `AvgValue` and `DrizzleSelectQuery` types.

  ### Deprecated

  - **`Model.query()`**: returns a Drizzle select that skips every global scope, so it reads soft-deleted rows and other tenants' rows. Use `Model.newQuery().toDrizzle()`, or `toDrizzle(query)` for joins. Deprecated in `@guren/orm` 2.11.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `model-query-raw`.

## 2.10.1

### Patch Changes

- 575edf1: The duplicate-copy warning no longer fires on a `bun --hot` reload. The guard counted module evaluations on `globalThis`, which survives a reload, so the first hot reload of a dev server with one installed copy printed `2 copies of @guren/orm are loaded in this process` and told the reader to realign their `@guren/*` versions. Each copy now records the module URL it was evaluated from, and a repeat of that URL counts as a reload only under `--hot`. Two different copies still warn there, and a bundle that inlines two copies at one URL still warns, because only `--hot` excuses a repeat. A re-evaluation by anything else in-process (a Vite SSR runner, `vi.resetModules()`) counts as a copy for that same reason; `GUREN_QUIET_DUPLICATE_ORM=1` silences it.
- db35a83: `createSqliteDatabase()` opens `file::memory:` in memory on every platform. It used to hand the URI to `bun:sqlite` unchanged, and Bun's Linux build, whose sqlite does not read URI filenames, created a file named `file::memory:` in the working directory instead, so the database persisted between runs. The in-memory spellings are now `:memory:`, an empty filename, and `file::memory:` (a trailing `#fragment` is ignored).

  `file::memory:?cache=shared` now throws the same "cannot honour the URI parameters" error as any other `file:` URI with a query. Shared cache can only be requested through a URI, which Bun reads on some platforms and not others, so the parameter cannot be honoured everywhere. Use `:memory:` instead.

## 2.10.0

### Minor Changes

- f4b5f6b: Report migrations the database applied but no folder on disk carries

  A migration a dev server applied while a generator was still writing files, and
  whose folder `git clean` removed afterwards, left a row in the tracker, its
  tables in the database, and nothing on disk to show for either. The drizzle
  migrator matches migrations by name and skips such a row, `db:status` listed
  only the folders it found, and the first sign was a later migration failing
  with `table ... already exists`.

  - `migrationStatus()` now returns those rows too, with `orphaned: true`. Entries
    for local migrations are unchanged and carry no `orphaned` key. With no
    migration folder on disk at all it still returns `[]` without connecting, as
    before, so a tracker whose every folder is gone is not reported there.
  - `bun run db:status` marks them `! orphaned`, explains what is left behind, and
    no longer prints "All migrations applied." while one exists. `--json` rows
    gain an `orphaned` boolean.
  - A boot that migrates warns once, before the migrator runs, naming every
    orphaned migration. A database whose tracker matches its folder boots as
    quietly as before.

## 2.9.0

### Minor Changes

- ccd3d8c: `Model.transaction()` now tracks the open transaction in async context. A
  nested call runs as a savepoint on it instead of opening a second top-level
  transaction, which on the `max: 1` pool the Postgres factory creates waited on
  the connection the outer one held (a deadlock), and which the
  single-connection SQLite driver refused with an error. An inner error the outer
  callback catches therefore discards only the inner writes. Nested transactions
  have to be awaited one at a time: savepoints on one connection are released in
  the order they were taken, so two running at once discard each other's frames.

  A model call inside the callback with no `{ trx }` runs on the open transaction
  too, so a write that forgot the handle is rolled back with the rest rather than
  committing on the pool. An explicit `{ trx }` keeps working as before. A
  promise nobody awaited outlives the transaction it was started in, and a query
  it issues after that runs on the pool rather than on a handle the driver has
  already finalised.

- ccd3d8c: Casts and accessors now apply on every read path, and an eager load is keyed
  before they run.

  `Model.all()` and `Model.find()` applied them only when they talked to the
  adapter directly: a `where().get()`, `paginate()`, `orderBy()`, an eager-loaded
  relation, or `all()` on a model carrying a global scope (SoftDeletes included)
  handed back raw rows, so a `json` cast came back as a string and accessor fields
  were missing. Every terminal that returns rows now runs the model's transforms,
  and an eager-loaded relation carries the related model's.

  A relation loader matches child rows to their parents by value, so the
  transforms run after the join rather than before it. A model casting its own
  `id`, or a child model casting the foreign key, would otherwise get every
  relation back empty. One consequence to know about: a parent accessor now sees
  the relations the row was loaded with, where before it saw nothing.

  A row `select()` narrowed skips accessors, since one reading a column the
  projection left out fabricated a value from `undefined`. Casts still apply to
  the columns that are there.

  `Model.paginate()` and `Model.withPaginate()` are the query builder's
  `paginate()` on both arms now, so page sanitising, the count and `meta` have one
  implementation rather than two that agreed by inspection. One consequence for a
  custom adapter: a filtered page used to count through `ORMAdapter.count()`, and
  now counts through `countAdvanced()`, falling back to loading rows where the
  adapter implements neither. `DrizzleAdapter` implements it.

  Serialization no longer recomputes an appended accessor the read path already
  ran, so each one is computed once per row. It still computes an append missing
  from the record: a row `select()` narrowed, or a record built by hand. That last
  case is the one behavior change — an appended name shadowing a real column on
  such a record now keeps the column's value.

- ccd3d8c: `withCount()` issues one `SELECT fk, COUNT(*) ... GROUP BY fk` per relation
  instead of loading every related row and counting in JS (`morphMany` loaded the
  whole relation). A `belongsTo` count reads the owner key column alone, the
  answer being 0 or 1. The related model's global scopes still apply, so a
  soft-deleted child is not counted. An adapter without the grouped-count method
  falls back to loading rows, narrowed to the key column where it can project and
  whole where it cannot.

  The IN list behind `withCount()` and every eager load (`hasMany`, `hasOne`,
  `belongsTo`, `belongsToMany`, `hasManyThrough`, `morphMany`, `morphTo`) is split
  into batches the adapter says the driver admits. `ORMAdapterAdvanced` gains an
  optional `maxInListSize()`; `DrizzleAdapter` answers 5000 for the dialects that
  number their parameters or backtick their names (Postgres, MySQL) and 500 for
  anything it cannot place. For `belongsToMany` and `hasManyThrough` the keys
  split that way are the related rows', not the parents'.

  A `with()` constraint carrying `limit()`, `offset()` or `orderBy()` describes
  the whole result set, so a load carrying one is answered by a single query
  rather than one per batch. Its IN list is the only one a large enough parent set
  can push past the driver's own limit.

## 2.8.0

### Minor Changes

- 3a2acde: Name the migrations a boot applied

  Every driver but the Data API adapter applies pending migrations on the first
  `getDatabase()` / `configureOrm()` call, and did so without a word. A migration
  folder nobody meant to keep — one a generator wrote on a branch that was then
  deleted, which `git switch` and `git branch -D` both leave on disk — reached the
  database in silence, and surfaced much later as a table nobody remembered
  creating.

  A run that applies something now prints one line naming what it applied and the
  folder it came from. A boot with nothing pending stays silent, so this does not
  add a line to every restart.

## 2.7.1

### Patch Changes

- e01b5ff: **`Model.transaction()` is atomic on SQLite** — `DrizzleAdapter.transaction()` delegated to `db.transaction(callback)`, which is _synchronous_ on drizzle's bun-sqlite driver: it runs `BEGIN`, calls the callback and `COMMIT`s on whatever it returns. `Model.transaction()` takes an async callback by contract, so the pending promise was committed immediately and every awaited write inside the callback ran after the `COMMIT` — a throw rolled back nothing. Measured against drizzle-orm 1.0.0-rc.4: a `Model.transaction()` that inserted a row and then threw left the row in the database. SQLite is the default database for scaffolded apps, so this affected them out of the box.

  The adapter now probes once per configured database whether `db.transaction()` awaits its callback, and drives `BEGIN` / `COMMIT` / `ROLLBACK` itself when it does not. Every async driver (postgres-js, mysql2, D1, AWS Data API) keeps drizzle's own transaction, which already awaits. A database that neither awaits its callback nor exposes `run()` cannot be made atomic and now throws instead of silently providing no guarantee.

  These drivers hold a single connection, which takes one transaction at a time, so the transactions this adapter drives are serialized: concurrent ones now queue and run in turn, each committing or rolling back on its own, and awaiting non-database work inside a callback only makes the next one wait. Nesting is the one shape that cannot be queued — the inner transaction would be waiting on the outer one it is running inside — so it is refused with an error naming the constraint, leaving the outer transaction intact. Nesting is told apart from ordinary concurrency by async context, which is the only thing that can tell them apart; arrival order cannot, and refusing on it would reject unrelated concurrent transactions.

## 2.7.0

### Minor Changes

- 3e479ea: **`SoftDeletes` runs inside the transaction it was given** — the mixin's `delete()` override was declared `(where)` only and cast to `typeof Model.delete`, so the write options carrying `trx` were dropped where the type system could not see it. A soft delete made inside `Model.transaction()` therefore ran on the default connection: it survived a rollback, and the transaction's own reads could not see it. The override now takes `writeOptions` and threads them into the scoped builder, which is all `Model.transaction()`'s bound scope needed — `txPost.delete({ id })` is correct with no change to the transaction proxy.

  `restore()`, `forceDelete()`, `withTrashed()` and `onlyTrashed()` could not be given a transaction at all, since they reach trashed rows through `withoutGlobalScope()`, which took only scope names. Each now accepts write or query options as a trailing argument, and `withoutGlobalScope()` gained an overload taking them _first_ — `names` is a rest parameter and cannot be followed by an optional one. The name-only form is unchanged. `withoutGlobalScopes()` takes them trailing, like every other entry point.

  `forceDelete()` is the sharp end of the group: a hard delete that escapes the surrounding rollback cannot be undone.

### Patch Changes

- e413b6e: **A top-level `orWhere()` no longer folds a model's global scopes into the OR** — `Model.newQuery()` appended every global scope, `SoftDeletes` included, to the same flat condition list the caller's `where()` and `orWhere()` push onto, and an or-group folds everything before it into its left arm. A documented chain such as `Post.where('status', 'published').orWhere('excerpt', 'like', pattern)` therefore ran as `(scope AND status) OR excerpt`, and any row matching the OR arm came back with the scope dropped: another tenant's records for a `tenant` scope, trashed records for `softDelete`. The folded list reached `count()` (so `paginate()`'s `meta.total` confirmed the leaked rows), `updateAdvanced` and `deleteAdvanced`, so a bulk action behind the same builder shape reached and rewrote those rows too.

  Global scopes are now sealed when the query is created and AND-ed around the caller's expression, whatever the caller chains afterwards. `withoutGlobalScope()` and `withoutGlobalScopes()` are unchanged, and a scope registered through `static scopes` stays a caller-level filter as before.

  **Unfiltered writes from an all-`undefined` where clause are refused** — a criteria object whose every value was `undefined` produced no `WHERE` clause and the statement reached every row, so `Model.delete({ id: undefined })` emptied the table and `Model.update({ id: undefined }, data)` rewrote it. `update` and `delete` now throw when every filter the caller wrote was dropped; an explicitly empty `{}` and a deliberately unfiltered builder still mean "no filter", and an optional filter set keeps working as long as one value survives. `Model.find(undefined)` returns `null` instead of an arbitrary row, so `findOrFail(undefined)` throws `ModelNotFoundException` as documented (`null` is untouched: it renders `IS NULL`).

## 2.6.3

### Patch Changes

- 976bd07: `migrationStatus()` on Postgres, MySQL, and SQLite now reports only a missing
  tracker table as "nothing applied".

  The catch around the `__drizzle_migrations` read absorbed every failure that was
  not a connection failure, so a denied `SELECT`, a tracker whose columns drifted,
  or a broken `drizzle` schema came back from `guren db:status` as every migration
  pending — the answer that invites re-running migrations that were applied. The
  three drivers now match the AWS Data API driver: only the undefined-table error
  (SQLSTATE `42P01`, `ER_NO_SUCH_TABLE` 1146, SQLite `no such table`) is absorbed,
  read off the driver error beneath drizzle's wrapper, and everything else surfaces
  with its own message.

## 2.6.2

### Patch Changes

- 4831473: Resolve a `file:` URI filename to a path in `createSqliteDatabase()`, instead of concatenating it.

  The sqlite driver `mkdir -p`s the database's parent directory before opening it, and it computed that directory with `dirname(resolve(dbPath))`. `resolve()` has no notion of a URI, so `file:///var/tmp/app.db` is taken as a _relative_ name and the driver prepares `<cwd>/file:/var/tmp/`. Running the framework suite deposited one `file:/var/folders/…/guren-sqlite-XXXXXX/` tree into the repository per run. It is untracked, so `git status` says nothing and no build, typecheck, or test gate reads it; only `git clean -nd` reports it, as `Would remove file:/`.

  This is the same class of defect #438/#440 addressed for connection strings, on the other side of the guard they added. That change narrowed the rejection to the _intersection_ — a scheme with an authority, `file:` excluded — precisely because `file:` is sqlite's own URI scheme and names a file rather than a server. The narrowing is unchanged here. What it left standing is that a legal `file:` URI still has to be _parsed_ before it can be used as a path.

  **The driver now does that parsing itself, and hands `new Database()` the plain path.** That is the part worth reading closely, because the obvious smaller fix — stop the mkdir mangling the URI, let sqlite parse it — is wrong, and the reason was measured rather than reasoned about:

  **URI filenames are a compile-time option (`SQLITE_USE_URI`), and the builds Bun runs on disagree.** Bun on macOS goes through the system libsqlite3, which has it on: `file:sub/x.db` creates `sub/x.db`. Bun's own Linux build has it off, and takes the same string as a filename that literally starts with `file:`. So the stray tree was never one defect: on macOS it was empty and the database was correct, while **on Linux the tree held the actual database** — the mkdir was the only reason those opens worked at all. A fix that merely stopped creating it turned Linux CI red with `SQLITE_CANTOPEN`, which is how this was found; the local suite was green on all of it.

  Resolving in the driver is what makes one filename mean one file on every host. The rules followed are sqlite's (https://sqlite.org/uri.html), not the WHATWG URL parser's, which matters in a way that is easy to get backwards: `new URL('file:local.db')` yields `/local.db`, an absolute path at the filesystem root, where sqlite resolves that URI against the cwd — so parsing these through `node:url` would have moved the mkdir from the wrong directory to a worse one. An authority of `localhost` is accepted alongside the empty one; any other authority, and the empty-filename forms, resolve to no path at all, and the original string is handed to `new Database()` to be refused there with no directory created on the way.

  **One deliberate break: a `file:` URI carrying query parameters is now rejected** with an error naming them. A path cannot carry `?mode=ro`, and there is no portable behavior to preserve — that URI enforces read-only on macOS today and creates a file with a `?` in its name on Linux. Silently dropping the query would hand back a writable database where one host used to give a read-only one, so it stops loudly instead. A `#fragment` is still dropped silently, the way sqlite drops it. The in-memory forms (`:memory:`, `''`, `file::memory:…`) are passed through untouched and keep whatever host-specific behavior they have today.

  **The hot-reload key is fixed with the same resolution,** because it read `resolve(dbPath)` too: under `bun --hot`, `file:///data/app.db` and `/data/app.db` are one database but were keyed as two, so a reload that merely restyled the filename left the first handle open instead of replacing it.

  Eight regression tests in `packages/orm/src/sqlite.test.ts`, each shown to fail against the implementation it guards. The load-bearing one, `should create the directory the URI names, not one named after the URI`, targets a directory that does not exist yet and asserts both halves — the database file was created _and_ no `file:` tree was — so it reds both for the concatenating version and for the tempting shortcut of skipping the mkdir whenever the filename is a URI. The pre-existing `file://` and `file:local.db` cases gain the absence and _location_ assertions they were missing; asserting where the file lands is what makes them portable, since a host that does not parse URI filenames opens one named literally `file:local.db` and reports success. The rest cover percent-decoding in a directory segment, the `localhost` authority, the rejected query, the ignored fragment, and the hot-reload key.

  One property is not observable on a URI-parsing host: opening the resolved path rather than the original string is indistinguishable on macOS by construction, because both name the same file there. That row is verified by CI on Linux, where it was the failure.

## 2.6.1

### Patch Changes

- deaa5c0: Declare `sideEffects` so bundlers can tree-shake the framework. Without it a bundler must assume every module in the barrel may have a load-bearing top-level effect, so `export * from '@guren/server'` pulled the whole server package into a deployed function — mail (and nodemailer behind it), cache, queue, redis and the rest — for an app that imported none of them.

  This is what a serverless cold start pays for on every invocation. Measured against a fixture that resolves `@guren/*` from `dist` the way an installed app does, bundling a two-line entry that only uses `createApp` with the same stub set and options `@guren/plugin-vercel` uses: 1,137,335 to 672,676 bytes (-40.9%, 224 modules to 133), and its cold start from a 55.2ms to a 37.1ms median (-32.7%, n=30 per arm, interleaved). Of the modules that drop, 89 are ioredis, nodemailer and their transitive dependencies.

  `@guren/orm` and `@guren/core` use the array form rather than `false`, because `instance-guard` (the duplicate-copy detector) and `bin` exist only for their side effects. Two things are worth knowing before anyone simplifies this:

  - The ORM's dist entry names `./dist/index.js`, not `./dist/instance-guard.js` — tsup inlines the guard into the barrel rather than emitting it as its own file, so the per-file path would have matched nothing. Making it a separate tsup entry does not help: the guard then lands in a content-hashed chunk that no `sideEffects` entry can name stably.
  - Under Bun, `sideEffects: false` on the ORM also keeps the guard whenever an app uses the ORM, because Bun will not treat the guard's top-level global write as pure — so Bun alone cannot distinguish the two forms. The array is what makes the guarantee portable to rollup and webpack, which drop a bare-imported module from a `sideEffects: false` package by design. It costs 955 bytes for an app that never touches the ORM, since `@guren/core`'s barrel re-exports ORM names and so keeps the guard reachable.

  `@guren/server` is `false`: it has no module-scope side effects at all — no bare imports, no global mutation, no prototype patching outside function bodies.

  Both declarations are pinned by source-level tests, because nothing at runtime can check them: `bun test` never bundles, so a regression here would stay green everywhere and surface only in a bundled serverless build. One fails if a bare import appears under `packages/server/src`; the other fails if an entry in the ORM's array stops naming a file that carries the guard.

  No API changes, and nothing changes for unbundled apps — `sideEffects` is only read by bundlers.

- 8871c4c: Build with tsdown instead of tsup, and emit declarations with the native TypeScript 7 compiler. The public file layout of every package is unchanged (same `dist/*.js` / `dist/*.d.ts` entry names, shebangs, and `exports`); only the internal chunk names differ. tsup is unmaintained and its declaration bundler needs the JavaScript compiler API that TypeScript 7 no longer ships.

## 2.6.0

### Minor Changes

- 50bdfec: Report an empty migrations folder from `db:migrate` instead of "Database migrations completed."

  `migrateDatabase()` returns before it touches a connection when the folder holds no drizzle-kit migrations, so the CLI reported success for a run that applied nothing and created no database. On a fresh app that is the last green line before `db:seed` fails on a missing table, far from the cause.

  The driver handles now resolve a `MigrationRunSummary` (`migrationsFolder`, `migrationsFound`, `looseSqlFiles`) from `migrateDatabase()` and `resetDatabase()`, and `db:migrate` warns `No migrations found in db/migrations — nothing was applied.`, pointing at `bun run db:make`. `db:reset` and `db:fresh` report the same run, where the ✔ was worse: they drop every table first, so the reported success described a database that had just been emptied. All three now carry `migrationsFound` and `looseSqlFiles` in their `--json` output whenever the app's ORM reports them. A folder holding loose `.sql` files gets the warning without the `db:make` hint — those migrations exist, they are just in a shape the drizzle migrator skips, which the ORM already explains. The command still exits 0, and a `config/database.ts` whose migration function reports nothing keeps the previous message.

  `create-guren-app` also names `db:make` in the closing reminder it prints after scaffolding authentication, the one step of that sequence the reminder left out.

- c8489f9: Report an empty seeders folder from `db:seed` instead of "Database seeders executed."

  `runSeeders()` loops over zero seeders without complaint, so the CLI reported success for a run that wrote nothing. The scaffolded `db/seeders/` ships holding only `.gitkeep`, which makes this the next green line after an empty `db/migrations` on the fresh-app path — the same defect class, one step further from the cause.

  `runSeeders()` and every driver's `seedDatabase()` now resolve a `SeederRunSummary` (`seedersFolder`, `seedersRan`, `filesWithoutSeeder`), and `db:seed` warns `No seeders found in db/seeders — nothing was seeded.`, pointing at `bunx guren make:seeder`. A folder whose files exported no seeder gets the warning without that hint and is told what a seeder module must export instead — those files exist, they are just in a shape the loader skips. `db:reset --seed` and `db:fresh --seed` report the same run, where the ✔ claimed a database that had just been emptied and not repopulated; when both halves came back empty the migration warning wins, since seeding a schema that was never re-applied could not have worked anyway. All three carry `seedersRan` and `filesWithoutSeeder` in their `--json` output whenever the app's ORM reports them.

  `db:reset --seed` and `db:fresh --seed` also refuse up front, before dropping anything, when the app's `config/database.ts` exports no seed function at all: they previously emptied the database and then reported it seeded. `db:seed` already refused the same config.

  The commands still exit 0 on the empty-folder diagnostic — it is not a failure — and a `config/database.ts` whose seed function reports nothing keeps the previous message.

- 6cbb012: Report a missing `db/seeders/` from `db:seed` as "no seeders found" instead of a database failure

  `collectSeeders()` read the folder with no handling for its absence, so an app that never created `db/seeders/` had the ENOENT propagate out of `runSeeders()` into the driver's `seedDatabase()`. In `createPostgresDatabase()`, `createMySqlDatabase()` and `createSqliteDatabase()` that means `seedFailure()` wrapped it as `Failed to seed the database: ENOENT: no such file or directory, scandir '/…/db/seeders'` — a filesystem error dressed as a database failure; `createAwsDataApiDatabase()` does not wrap, so the raw ENOENT surfaced. Either way the report blamed the database for a folder that simply holds no seeders.

  **Behavior change to a Stable API:** `runSeeders()` (and `loadSeeders()`) no longer reject when the directory does not exist. `runSeeders()` now resolves a `SeederRunSummary` with `seedersRan: 0` and `filesWithoutSeeder: 0`, and `loadSeeders()` returns `[]`. `db:seed` therefore reports the missing folder with the warning it already prints for an empty one — `No seeders found in db/seeders — nothing was seeded.`, pointing at `bunx guren make:seeder` — and exits 0. This matches `inspectMigrationsFolder()`, which has always reported a missing `db/migrations` as `migrationsFound: 0` rather than throwing. Callers that relied on the rejection to detect an absent folder must now check the folder themselves: the summary cannot tell them apart, since `seedersRan: 0` describes an empty folder just as well.

  Only absence is softened. A path that exists but is not a directory (`ENOTDIR`), or one the process may not read (`EACCES`), still throws — both are misconfigurations, not folders holding no seeders. A folder that was never _configured_ stays an error too: every driver's `seedDatabase()` still throws `No seeders folder configured. Provide "seedersFolder" when calling create<Driver>Database().` when the app passed no `seedersFolder` at all.

  `examples/api` drops the workaround this cost it — it probed the folder with `existsSync` and passed `seedersFolder: undefined`, then guarded on the same flag again at boot.

## 2.5.0

### Minor Changes

- 9e1ce65: Apply `with()` constraint callbacks when eager loading

  `QueryBuilder.with()` accepts the object form
  `with({ posts: (q) => q.where('published', true) })` and stored each callback,
  but nothing ever read the stored map. Eager loading iterated only the relation
  names, so the callback silently did nothing and the relation loaded fully
  unconstrained, while the JSDoc advertised the feature as supported.

  Constraint callbacks now reach the query that fetches the relation, for every
  relation type (`hasMany`, `hasOne`, `belongsTo`, `belongsToMany`,
  `hasManyThrough`, `morphMany`, `morphTo`) on `get()`, `first()` and `paginate()`
  alike. The callback runs with the foreign-key filter already on the builder, so
  a `where()` narrows it, and on the same query options the relation would have
  used anyway — a constrained relation still loads on its parent query's
  transaction.

  Each object key constrains exactly the level it names, in any order: `posts`
  constrains the head, `posts.comments` constrains the leaf and leaves `posts`
  unfiltered, and listing both constrains both.

  Three behaviours are worth knowing, and are documented in the database guide:

  - A top-level `orWhere()` inside a callback _widens_ the query rather than
    narrowing it, since it ORs against the foreign-key filter. Group it to keep
    it contained. `morphMany` no longer trusts the query alone for this — it
    groups results on the morph type as well as the id, so a widened constraint
    can no longer attach another model's rows to a parent.
  - A `select()` must include the column the relation is keyed on, or the loader
    cannot match rows back to their parent and the relation loads empty.
  - Relations load with one batched query for all parent records, so `limit()`
    caps that whole query rather than applying per parent; and for `morphTo` the
    callback runs once per morph target, so it may only reference columns every
    target shares.

  Eager loading also no longer walks a relation path whose head another path
  already covers. Loading `posts` and `posts.comments` together used to fetch
  `posts` twice, and the second fetch replaced the very rows the first pass had
  attached children to — so whichever path ran last won. Only the longest path is
  walked now, which removes the redundant query and makes the result independent
  of the order the relations were named in.

  The static `Model.with()` is unchanged — its second argument filters parent
  records, not the relation.

  `@guren/core` is bumped alongside because it re-exports ORM types through an
  explicit allowlist, and `EagerLoadConstraint` was added to it. Core's dependency
  range on `@guren/orm` is a caret that already admits the new minor, so nothing
  would otherwise put core in the release plan and the new type would never reach
  `@guren/core` users.

- 7251560: Eager-loaded relations now run on the transaction that read their parents.

  `QueryBuilder` carried its `trx` into the parent query but not into the relation
  queries `with()` issues, so a transaction-bound `get()`, `first()` or
  `paginate()` read parents inside the transaction and their relations on the
  pool. On Postgres and MySQL, where the transaction selects a connection, that
  means relations of uncommitted parents came back `null` (or empty), and reads
  could be inconsistent even when they did not.

  `Model.loadRelationInto()` and every relation loader it delegates to
  (`belongsTo`, `hasMany`, `hasOne`, `belongsToMany`, `hasManyThrough`,
  `morphMany`, `morphTo`, and nested-path recursion) now accept
  `ModelQueryOptions` and pass it to each related query, including the pivot and
  through-table reads. `QueryBuilder` forwards its own `trx`.

  `Model.with()`, `findWith()`, `findWithOrFail()`, `withPaginate()` and
  `withCount()` gained an optional trailing `queryOptions` argument so they can
  forward a transaction too. These five previously took no query options at all,
  so this completes the plumbing rather than fixing a reachable bug in them.

### Patch Changes

- 866919c: Load eager relations in `QueryBuilder.paginate()`

  `Post.newQuery().with('author').paginate({ page, perPage })` returned the page
  without `author` on any row. `get()` and `first()` both run their rows through
  the builder's eager loader, but `paginate()` returned the adapter's rows as-is,
  so a `.with()` on the chain was accepted and then silently dropped. The blog
  blueprint's `PostController.index` uses exactly this chain, which is why its
  posts index never received `author` and `PostResource.whenLoaded('author')`
  omitted it without an error.

  `paginate()` now attaches every relation named on the builder, the same way
  `get()` and `first()` do. `Model.withPaginate()` was the working alternative all
  along and is unchanged.

- 32e03dd: Load a relation shared by several eager-load paths exactly once

  `with('posts.comments', 'posts.tags')` walked each path independently, so the
  shared `posts` head was loaded twice and the second pass replaced the very row
  objects the first had attached children to. Only the last-named path survived,
  with no error raised. Eager-load paths are now grouped by their head segment
  and each level is loaded once, so sibling branches all land on the same records
  regardless of the order they are named in. The same fix applies to
  `Model.with()`, `findWith()`, `findWithOrFail()` and `withPaginate()`, which
  had the same defect.

- 39b17e7: Reject a connection URI where the SQLite driver expects a file path

  `createSqliteDatabase()` treats its `filename` as a path, and creates the
  directory above it with `mkdir -p`. So a connection string handed to a SQLite
  app did not fail — it _succeeded_. `postgres://guren:guren@localhost:54322/guren`
  became a real `postgres:/guren:guren@localhost:54322/` directory tree with a
  real database inside it, and `db:migrate` and `db:status` then agreed with each
  other about that stray file. The only symptom was that the database the app
  actually reads stayed empty, which reads as "migrate claims success but does
  nothing" rather than "migrate wrote somewhere else". A SQLite-backed Nightly
  Canary failed this way for two weeks.

  The resolved filename is now rejected when it names a database server, before
  the `mkdir` runs:

  ```
  createSqliteDatabase() received a connection URI where it expects a file path:
  postgres://guren:guren@localhost:54322/guren (from DATABASE_URL). Left alone it
  would be created as a directory tree and migrated into silently.
  ```

  The check is on the resolved value rather than on the option, so it also covers
  the `filename`-less path, where the driver falls back to `process.env.DATABASE_URL`
  — an ambient Postgres URL that a SQLite app never meant to consume is the
  likeliest way to hit this, and the option is not involved.

  Rejected are `postgres://…`, `mysql://…`, `libsql://…` and anything else naming
  a server. Filenames are not, and that includes two shapes a plain authority
  check would have swept up: `file:` is sqlite's own URI scheme and never
  addresses a server, so `file:///absolute/path.db` keeps working alongside
  `file:local.db` and `file::memory:`; and a one-letter scheme is a Windows drive
  rather than a scheme, so `C://data/app.db` keeps working alongside
  `C:/data/app.db`. Plain `:memory:`, `./data/guren.db` and absolute paths were
  never in scope.

## 2.4.0

### Minor Changes

- 7b34556: `resetDatabase()` now re-applies migrations after dropping, matching `guren db:reset`

  The Postgres, MySQL, SQLite, and Aurora Data API factories dropped every table
  and stopped there, so the next query failed with `relation "posts" does not
exist` — far from the reset that caused it. `resetDatabase()` now migrates
  afterwards and leaves a migrated database, the same end state the CLI's
  `db:reset` produces.

  Suites already following the documented reset-then-migrate pattern keep
  working: the second `migrateDatabase()` call sees an up-to-date tracker and
  no-ops. D1 is unchanged — its resets go through wrangler.

- b7b2b09: `where(callback)` and `orWhere(callback)` compose parenthesized condition groups, Laravel's `where(fn ($q) => ...)`.

  Until now `orWhere()` always pushed a top-level OR, so "(title LIKE ? OR excerpt LIKE ?) AND published = true" was inexpressible from application code — any AND filter next to an OR keyword chain (a published flag, tenancy, soft deletes) was silently OR'd away. The callback form collects conditions on a nested builder and folds them into a single group AND-ed with the rest of the query (`orWhere(callback)` ORs the whole group instead). Sequential semantics inside the callback match the top level: `.where(a).where(b).orWhere(c)` reads `(a AND b) OR c`, and callbacks nest. Groups render through the existing Drizzle condition tree, verified against the real sqlite driver alongside SoftDeletes and global scopes.

  The blog starter's `posts.search` action now groups its keyword OR chain this way, so filters added after it apply to every match.

## 2.3.0

### Minor Changes

- dd9a5df: Add per-dialect drizzle barrels: `@guren/orm/drizzle/pg`, `@guren/orm/drizzle/mysql`, and `@guren/orm/drizzle/sqlite`, each re-exporting its dialect's builders wholesale (plus `sql`).

  The mixed `@guren/orm/drizzle` barrel exports both dialects into one namespace, so `varchar` resolves to the MySQL builder — a Postgres schema using it type-checks and then throws `TypeError: colBuilder.buildExtraConfigColumn is not a function` at import time. The barrel was also missing builders every real schema needs (`index`, `primaryKey`, `pgEnum`, `unique`, `numeric`, `date`, …), forcing split imports from `drizzle-orm/pg-core`.

  The mixed barrel is unchanged for compatibility; its MySQL exports (`mysqlTable`, `int`, `varchar`, `datetime`) are now marked `@deprecated` pointing at `@guren/orm/drizzle/mysql`.

## 2.2.2

### Patch Changes

- e38ac75: Apply global scopes to `Model.update()`, `forceUpdate()`, and `delete()`

  Read entry points (`all`, `find`, `first`, `where`, `paginate`, …) route through
  the scope-applying builder, but the static write shortcuts did not: `update()`,
  `forceUpdate()`, and `delete()` forwarded the caller's `where` straight to the
  adapter, dropping every global scope. The docs recommend global scopes for
  multi-tenancy ("any filter that should always be active"), so a tenant scope that
  isolated reads still let one tenant update or delete another tenant's row — the
  row was hidden from `find()` yet writable by id.

  These three now add the model's scopes to the write, the same way reads do. The
  already-prepared payload is threaded through a symbol-keyed builder terminal so
  mutators and casts still run exactly once (routing it through the fluent
  `update()` would have re-run them, e.g. double-hashing a hashed column). The
  symbol is not re-exported from the package entry point: a named public method
  there would have been a supported way to write arbitrary columns, since it
  skips both mass-assignment filtering and payload preparation.
  `withoutGlobalScope()` / `withoutGlobalScopes()` remain the explicit opt-out.

  The fluent form (`Post.where({ id }).update(data)`) was already scoped and is
  unchanged. Soft-delete's own `delete`/`restore`/`forceDelete` carry the same
  class of gap and are addressed separately, since restoring a trashed row needs to
  drop only the soft-delete filter while keeping the tenant scope.

- 5e38d18: Apply global scopes to `SoftDeletes`' `delete()`, `restore()`, and `forceDelete()`

  The companion to the fix for the static write shortcuts: the `SoftDeletes` mixin
  overrides all three, and each forwarded the caller's `where` straight to the
  adapter, dropping every global scope. On a multi-tenant app with a `tenant`
  scope, `delete()` soft-deleted, `restore()` un-deleted, and `forceDelete()`
  _permanently_ removed another tenant's row — the sharpest of the three, since a
  hard delete cannot be undone. `withTrashed()` and `onlyTrashed()` had the mirror
  of the same bug: they dropped every scope to escape the soft-delete filter, so
  they returned other tenants' trashed rows.

  The three writes now run through the scope-applying builder. `delete()` uses the
  full scope set, so it marks only a live row the current scopes can see;
  `restore()` and `forceDelete()` drop the `softDelete` scope alone, reaching
  trashed rows while a tenant scope keeps them in bounds. `withTrashed()` /
  `onlyTrashed()` do the same, which makes the documented equivalence between
  `withTrashed()` and `withoutGlobalScope('softDelete')` literally true for the
  first time.

  Two supporting changes made that possible:

  - The mixin no longer registers its filter as `defaultScope` in addition to the
    named `'softDelete'` scope. `withoutGlobalScope()` re-applies `defaultScope`,
    so the double registration made the filter unremovable by name. `defaultScope`
    is therefore gone from the `SoftDeletesStatic` type (re-exported from
    `@guren/core`); reading `Post.defaultScope` still compiles through `Model`'s
    own optional declaration, but calling it unguarded no longer does.
  - A subclass that registers its own scope now seeds its registry from the
    inherited one instead of starting empty. Without this,
    `class Post extends SoftDeletes(Base)` followed by
    `Post.addGlobalScope('tenant')` silently dropped the inherited `softDelete`
    filter — masked until now by the `defaultScope` registration above. The copy
    is a snapshot: scopes added to a parent after a subclass first registers or
    removes one do not propagate.

  Two visible behavior changes: `Post.delete({ id })` on an already-trashed row is
  now a no-op rather than refreshing `deletedAt`, since the soft-delete scope
  excludes it; and `withTrashed()` / `onlyTrashed()` no longer return rows that
  other global scopes exclude. The mixin's `delete` override still bypasses the
  `deleting` / `deleted` hooks, exactly as before.

## 2.2.1

### Patch Changes

- de3298b: Stop a superseded connection attempt from evicting a newer one

  Every database factory memoizes its connection and migration handle in a
  promise, clearing it on rejection so the next caller retries. The clear was
  unconditional, so a rejection arriving after `closeDatabase()` (or
  `resetDatabase()`) had already dropped the handle and a newer attempt had
  replaced it would evict that newer attempt — a second connection where one was
  expected. Clearing now happens only while the cell still holds the attempt that
  failed. The five drivers share one internal `singleFlight()` helper instead of
  hand-rolling the pattern eight times.

- 19f7119: Stop concurrent callers from opening a second SQLite handle

  `createSqliteDatabase()` was the one driver still memoizing its connection by
  hand, and the check ran five awaits before the memo was written — so two callers
  arriving together both opened a client, ran `PRAGMA journal_mode = WAL` on it,
  and the second overwrote the first. `closeDatabase()` only ever closes the
  client it can still see, leaving the first one open for the life of the process.
  The connection now shares the `singleFlight()` helper the other four drivers
  already use, so one attempt serves every caller that races it.

## 2.2.0

### Minor Changes

- 80ef7b1: Refuse, rather than silently drop, conditions the adapter cannot express

  On an adapter implementing neither `findManyAdvanced` nor `countAdvanced`,
  `QueryBuilder` flattened its conditions into a simple where-object and passed
  `where: undefined` whenever that conversion failed — discarding every condition,
  global scopes included, and returning the whole table. It now throws.

  This is a **runtime behavior change beyond the global-scope fix it came from**,
  which is why it is a minor rather than a patch. The conversion fails for more
  than the exotic cases: every comparison operator (`>`, `<`, `>=`, `<=`, `!=`,
  `like`), `not in`, `is not null`, and any `orWhere` group. So on such an adapter
  `Post.where('views', '>', 100).get()` now throws where it previously returned
  rows — rows that were unfiltered, and therefore wrong, but returned.

  The shipped `DrizzleAdapter` implements both methods and never reaches this
  path. Custom adapters and hand-rolled test doubles are what this affects; the
  fix is to implement `findManyAdvanced`/`countAdvanced`.

### Patch Changes

- 80ef7b1: Apply global scopes on every query entry point, not just four of them

  `defaultScope` and the `addGlobalScope()` registry were applied by `newQuery()`,
  and by `all()` / `find()` / `first()` which branch into it. Every other entry
  point skipped them: `where()` and its `whereNull` / `whereNotNull` / `whereIn` /
  `whereNotIn` / `select` / `scope` siblings constructed a bare `QueryBuilder`, and
  `orderBy()` / `paginate()` called the adapter directly. The relation loaders go
  through `where()`, so eager loading dropped the _related_ model's scopes too.

  The docs present global scopes as a filter that always applies, name
  multi-tenancy as the first use case, and state that `where()` is covered — so an
  app following the documented pattern got no tenant isolation on the most common
  entry point. `SoftDeletes` is implemented as a global scope and inherited every
  hole, which is how a scaffolded `index()` — `make:feature` generates it as
  `Model.paginate(...)` on a route with no auth — served soft-deleted rows.
  `paginate()` leaked the unscoped row count through `meta.total` as well.

  All of these now route through the scope-applying builder. `newQuery()` with no
  scopes registered constructs exactly what the bare builder did, so an app that
  uses no global scopes is unaffected. `withoutGlobalScope(s)` remains the way out.

- 80ef7b1: Refuse a query whose conditions collide on a scoped column

  On an adapter without `findManyAdvanced`/`countAdvanced`, conditions are
  flattened into one where-object, so a second condition on a field overwrote the
  first. A global scope pinning `tenantId` was therefore replaced by a caller's own
  `where('tenantId', …)` — the filter meant to enforce isolation handed back
  another tenant's rows. Only a repeat of the same value collapses now; a genuine
  conflict throws, like the operators that already cannot be flattened.

## 2.1.0

### Minor Changes

- fe70ee7: Add typed allowlist options to `defineModel`: `fillable`, `hidden`, `visible`, `accessors`, and `appends` can now be passed as options, checked at compile time against the table's columns (and, for `fillable`, fields contributed by the `base` such as `AuthenticatableModel`'s virtual `password`). Accessor functions receive the table's inferred record, and `appends` may only name declared accessors. `static` declarations keep working and shadow the options. `guren audit` and `guren check` recognize the option form with the same shadowing order.

## 2.0.0

### Major Changes

- cda337b: Structural mass-assignment protection (RFC 0006).

  BREAKING CHANGE: `Model.guarded` and `Model.strictFillable` are removed.
  `fillable` is the single allowlist and is always strict; the primary key
  (`id`) is always silently stripped from mass-assignment input. Models can
  contribute always-denied fields via the new `deniedFields()` hook —
  `AuthenticatableModel` denies its resolved password-hash and remember-token
  columns (new `rememberTokenField` static), so a request body carrying them
  throws a `MassAssignmentException` (new `reason: 'denied' | 'not-fillable'`
  property) regardless of `fillable`. Use `forceCreate()`/`forceUpdate()` for
  trusted server-side values such as `passwordHash: 'oauth:...'`.

  `ModelUserProvider` now reads credential column names from the model contract
  (`resolvePasswordHashField()`/`resolveRememberTokenField()`, now public) when
  the target extends `AuthenticatableModel`; explicit options remain as
  overrides. `AuthManager.useModel()` no longer hardcodes them.

  `defineModel()` drops the deprecated `createType` option (use
  `optionalOnCreate`/`requireOnCreate`), and `AuthenticatableModel.createType`
  no longer widens to `PlainObject` — models extending it directly should
  declare their own `createType`; `defineModel()`-based models are unaffected.

  CLI: `make:auth` stops emitting the now-redundant `guarded` line;
  `guren check` fails on models declaring `guarded`/`strictFillable` and on
  `fillable` listing a denied credential column; `guren audit` recognizes
  structurally protected auth models and warns when a controller method mixes
  `validateBody` with `forceCreate`/`forceUpdate`; `guren upgrade --check-only`
  detects the removed statics.

### Minor Changes

- 63fd323: Let `defineModel()` reshape the inferred create payload without a cast.

  `defineModel(table)` infers `createType` from the table, which requires every
  non-defaulted column — the wrong shape for a model that fills a column in
  itself. `AuthenticatableModel` is the standing example: it hashes a plain
  `password` into `passwordHash`, so callers pass the former and not the latter,
  and until now the only way to say so was to skip `defineModel()` entirely and
  redeclare the type markers by hand.

  Two type-level options replace that:

  ```ts
  export class User extends defineModel(users, {
    base: AuthenticatableModel,
    optionalOnCreate: ["passwordHash"],
    requireOnCreate: ["password"],
  }) {
    static guarded = ["id", "passwordHash", "rememberToken"];
    static override hidden = ["passwordHash", "rememberToken"];
  }
  ```

  `optionalOnCreate` makes columns optional — they keep their type, callers just
  need not supply them. `requireOnCreate` goes the other way, accepting both
  table columns (Drizzle marks defaulted ones optional) and named fields
  contributed by `base`. Both are checked against the real keys, so a typo fails
  to compile, and neither has a runtime effect. Neither closes the payload
  either: a create type always admits unknown keys as `unknown`, so
  `fillable`/`guarded` remain what reject an unwanted field at runtime.

  `make:auth` now generates this shape — with `requireOnCreate` only when
  password sign-up is the sole way in, since OAuth accounts are created without
  one — and guards `passwordHash` against mass assignment, which the scaffolded
  model previously left on its default.

  The `createType` option is deprecated in favour of these: it needs a value to
  infer from, which is exactly the cast this removes. It still works, and
  `defineModel<TTable, TBase, TCreate>()` still means what it did — the two new
  type parameters go after `TCreate`, not before it.

  Also fixes `guren audit`: its sensitive-column check resolved a model's table
  only from `static table = users`, so it silently skipped any model written as
  `defineModel(users, …)` — including every model this release migrates.

- e2c82da: Type the seeder context against the app's own database dialect

  `SeederContext.db` was hard-typed as `PostgresJsDatabase`, so every seeder was
  typed against PostgreSQL no matter which database the app configured. On MySQL
  and SQLite that made the seeder reject its own `db/schema.ts` — `db.insert()`
  does not accept a `mysqlTable`/`sqliteTable`, and `.onDuplicateKeyUpdate()` is
  not a method on the PostgreSQL insert builder at all. The runtime was always
  fine: the callback receives the real database.

  It was invisible in the default scaffold because `db/` was outside the app's
  `tsconfig.json` `include`, but not everywhere — the API-only template already
  typechecks `db/`, so `guren add auth` on a `--db mysql` API app failed
  `bun run typecheck` on the seeder it had just generated.

  `SeederContext` and `SeederHandler` are now generic over the database, with the
  same `PostgresJsDatabase` default as before, so existing seeders keep compiling.
  `PostgresSeederContext`, `MySqlSeederContext`, `SqliteSeederContext`, and
  `AwsDataApiSeederContext` are exported for the other drivers that seed (D1 does
  not — its `seedDatabase()` throws), and scaffolded apps re-export the one they
  configured from `config/database.ts` as `AppSeederContext`:

  ```ts
  import { defineSeeder } from "@guren/core";
  import type { AppSeederContext } from "../../config/database.js";

  export default defineSeeder(async ({ db }: AppSeederContext) => {
    /* ... */
  });
  ```

  `guren add auth` and `make:seeder` now annotate what they generate, and `db/`
  joined the default template's `tsconfig.json` `include` so the generated
  seeders and schema are actually typechecked. `runSeeders()` and `loadSeeders()`
  accept any dialect's database, which drops the casts the MySQL, SQLite, and
  Aurora Data API drivers needed.

### Patch Changes

- d7e80fe: Identify hot-reload owners correctly when a path or a function name contains
  parentheses

  Under `bun --hot`, both packages key what a reload must tear down — timers for
  cache stores, schedulers, rate limiters and broadcast managers; clients for
  database connections — on the file that built it, read out of a stack frame
  whose location is wrapped in parentheses: `at make (/app/x.ts:3:1)`.

  `@guren/server` could not read that shape at all when the path itself
  contained parentheses, which is an ordinary macOS directory name
  (`~/Projects (2024)`). The rejected frame was not simply lost: the frame walk
  falls through to the next frame that does parse — a _different_ file, further
  out — so two owners reached from one place shared a slot, and building the
  second stopped the first's live timer.

  `@guren/orm` could read a path with parentheses, but by taking the frame's
  _leftmost_ `(` — which gets the wrong pair when the _function name_ in front
  of the location has parentheses instead. Bun emits exactly that shape for a
  method whose key carries them: `at weird (name) (/app/x.ts:3:1)`. Leftmost
  matching reads that as `name) (/app/x.ts`, which is not a path but is stable
  enough to be used as a key — worse than losing the frame, because on the
  server side the same rule also swallows the `unknown` marker of an implicit
  constructor, defeating the filter that stops every such owner from collapsing
  into one slot.

  Neither the leftmost nor the rightmost `(` is right in general — a path with
  parentheses needs the first, a function name with parentheses needs the last.
  Both packages now find the location by scanning back from the frame's final
  `)` and counting nesting depth, so it is bounded by whichever parenthesis
  actually matches it. Frames without parentheses in either position parse to
  exactly what they did before.

  An `eval` frame — `at eval (eval at <anonymous> (/app/x.ts:1:2), <anonymous>:1:1)`
  — is now rejected outright rather than read as a path: the location it
  contains belongs to the `eval` call site, not to the owner under construction,
  and using it as a key would drift on any edit to the line the `eval` occurs
  on. An owner with no key is left alone, which is the safe failure everywhere
  else in these registries.

- df90e04: Stop keying a hot-reload database handle to a stack frame that names no file.

  Under `bun --hot`, a handle built by `createPostgresDatabase()` and friends is
  identified by the file that built it, read from frame 2 of a captured stack. But
  JSC synthesizes frames for code nobody wrote and reports them with a location
  like any other frame: a class carrying a field initializer, or a subclass that
  declares no constructor of its own, appears as `at new Owner (unknown:1:17)`, and
  a built-in doing the calling appears as `at map (native:1:11)`. Reading one of
  those as the caller keyed every such handle in the process to the literal string
  `unknown`, collapsing handles opened from unrelated files into one registry slot
  where each new one closes the previous one's live connection.

  `describeCallerFile()` now walks outwards from frame 2 to the first frame that
  names a real file, skipping `unknown`, `native`, and `<anonymous>` — and still
  returns nothing when every frame is synthetic, so the handle is left alone rather
  than given a key that is wrong. Nothing in the framework hit this, because each
  factory is a plain function called from module scope; `class Database { db =
createPostgresDatabase({ url }) }` in an application was enough to.

  The walk also steps over host frames the engine leaves without a location at all,
  which Bun emits for a callback a built-in invoked (`at replace (unknown)`). Those
  previously stopped the read at frame 2 and produced no key, so such a handle was
  never reclaimed across a reload; it now resolves to the file that opened it.

  The equivalent registry for hot-reloaded timer owners already guarded this; the
  ORM's registry now does too.

## 1.3.0

### Minor Changes

- a7aec95: Add `createAwsDataApiDatabase()` for Aurora Serverless v2 via the RDS Data API.

  The factory mirrors the other database factories (`getDatabase`, `migrateDatabase`,
  `configureOrm`, `seedDatabase`, `resetDatabase`, `migrationStatus`) on top of
  `drizzle-orm/aws-data-api/pg`. The Data API is HTTP-based, so Lambda apps get a
  Postgres-compatible connection without a connection pool, RDS Proxy, or VPC
  placement. Connection settings resolve from options or the `DATABASE_NAME`,
  `DATABASE_RESOURCE_ARN`, and `DATABASE_SECRET_ARN` environment variables;
  `@aws-sdk/client-rds-data` is an optional peer dependency. Unlike the other
  factories, `getDatabase()` does not run pending migrations automatically —
  on Lambda that check costs serialized Data API round trips on every cold
  start. Run migrations out of band, or opt back in with `migrateOnStart: true`.

### Patch Changes

- 7d18f07: Name the real cause when a database command fails, and give container-backed apps `db:up`/`db:down`

  `db:migrate` against a database that is not reachable used to report `Failed to
run database migrations: Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"` —
  the migrator's own bookkeeping statement, not anything the user wrote. The
  driver's `ECONNREFUSED` lived on the error's `cause`, which was discarded. It now
  reports `cannot connect to the database at localhost:54322 (ECONNREFUSED). Is it
running and accepting connections?`, with the host and port only so the
  connection string's credentials stay out of the log. Genuine SQL failures now
  carry the driver's message alongside the query instead of the query alone.

  Three sibling commands had the same blind spot. `db:status` caught an unreachable
  server in the branch written for "the tracker table does not exist yet", so it
  reported every migration as pending and exited 0 — indistinguishable from a
  healthy database with nothing applied; it now fails with the connection error.
  `db:reset` rethrew the driver error untouched, and a message-less
  `AggregateError` printed as a bare `ERROR` line with nothing after it. `db:seed`
  reported the failing statement without the driver's explanation of why it failed.

  Scaffolding with PostgreSQL or MySQL also writes `db:up` and `db:down` scripts
  next to the generated `docker-compose.yml`, so starting the database is
  discoverable from `package.json`. The selected driver is no longer listed in both
  `dependencies` and `devDependencies`, which made `bun install` warn about a
  duplicate dependency on the first command a new project runs.

  The AI agent harness that `agent:init` installs is updated to match: its database
  skill pointed agents at a `db:logs` script that nothing scaffolds, and handed
  container commands to SQLite projects, which have no container.

- f448a0a: Fix `createMySqlDatabase()`, which failed on every query

  Any statement against a MySQL app — including the first one `db:migrate` runs —
  threw `undefined is not an object (evaluating
'client.config.supportBigNumbers = !0')` before touching a socket, so MySQL was
  unusable even though `create-guren-app --db mysql` offers it. Passing a
  connection to `drizzle()` makes it build the pool through `mysql2/promise`,
  whose wrapper exposes no `config` object for the driver to write that flag onto.
  The ORM now creates the pool itself with `mysql2`'s callback API and hands
  drizzle a client, matching how the PostgreSQL helper already works, and closes
  that pool directly instead of reaching for drizzle's `$client`.

## 1.2.0

### Minor Changes

- 360d1f4: Added `createD1Database` — the Cloudflare D1 factory (RFC 0003 Part 2), alongside the postgres/mysql/sqlite factories and re-exported from `@guren/core`. It takes a deferred `binding` resolver (`binding: () => getWorkersEnv<Env>().DB` — bindings reach runtime-portable app code via the plugin's write-once holder, populated on the first request) and wires `drizzle-orm/d1` into the ORM adapter. D1 speaks the SQLite dialect, so schemas written for `createSqliteDatabase` port unchanged.

  The operational surface is deliberately different from the other factories: `migrateDatabase()`, `seedDatabase()`, `resetDatabase()`, and `migrationStatus()` throw with guidance instead of executing — wrangler owns the D1 migration lifecycle (`wrangler d1 migrations apply` over the same drizzle-kit-generated SQL files, `migrations_dir` pointing at `db/migrations`). The drizzle-kit SQL format contract (statement-breakpoint separators, filename ordering, idempotent re-apply) is covered by an opt-in end-to-end test against wrangler's local D1 (`GUREN_TEST_WRANGLER=1`).

### Patch Changes

- a2c7b8c: Fixed a database connection leak under `bun --hot`. Each hot reload re-runs the module graph in the same process, so `createPostgresDatabase()`, `createMySqlDatabase()`, and `createSqliteDatabase()` opened a fresh client while the one the previous evaluation opened stayed connected with nothing left to close it — roughly one leaked connection per reload, which exhausts a default Postgres `max_connections` over a long dev session. The factories now park their teardown on a `globalThis` registry (the same approach `Application.listen()` already uses for the Bun and Vite dev servers) and close the previous client before serving from the new one.

  This only applies under `bun --hot`. A handle is identified by the file that built it and the database it points at, so it is replaced only by a later evaluation of that same file. Nothing is ever torn down automatically in production, tests, CLI commands, or serverless. The one thing to know: two handles built in a single file against a single database — separate pools for web requests and background jobs, say — share that identity under `--hot`, so the second replaces the first. Give them their own module to keep them apart.

  As part of this, `closeDatabase()` on a SQLite database now actually closes the underlying `bun:sqlite` handle instead of only dropping its reference.

- d5d0c5b: Fixed the `bun --hot` connection registry truncating call-site paths that contain a space or parentheses. The stack frame naming the caller was parsed with a pattern that excluded both characters from the path, so a project under `/Users/me/My Projects` was recorded as `Projects/app/config/database.ts`.

  The truncation was deterministic, so the key stayed stable across reloads and connection replacement kept working. What it cost was identity: a registry slot is keyed by driver, caller file, and connection target, so two call sites that truncate to the same path — two apps in one monorepo booted by a single dev process, pointed at one database — would share a slot, and the second would close the first's live connection. Frames are now matched by shape (`at fn (/path/file.ts:1:2)` and the bare `at /path/file.ts:1:2`) with nothing excluded from the path itself.

## 1.1.0

### Minor Changes

- 0c01602: Accept dot-notation nested relation paths (`with('comments.author')`) in the type signatures of `with()`, `findWith()`, `findWithOrFail()`, and `withPaginate()` — the runtime already supported them. Add `BelongsToRequiredRecord<T>` for belongsTo relations backed by a NOT NULL foreign key, so `relationTypes` can declare the parent as non-nullable (use the `declare` modifier to skip the runtime placeholder).

## 1.0.1

### Patch Changes

- bc79a6a: `QueryBuilder.firstOrFail()` now throws `ModelNotFoundException` (rendered as HTTP 404) instead of a plain `Error` (which rendered as 500), matching `Model.findOrFail()`.

## 1.0.0

### Major Changes

- 73d311c: v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Minor Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- ac73182: Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- e74eab5: fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- b3c9414: feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- 73d311c: Align all packages to rc.9.
- 7687a0f: Fix array values in object-form `where()` producing `eq(column, array)` instead of an IN clause. On bun:sqlite this threw "SQLite query expected 1 values, received N" whenever an eager load (`Model.with(...)`) ran against two or more parent records; with a single value it silently used wrong equality semantics. `where({ id: [1, 2] })`, `where('id', [1, 2])`, and the `orWhere` equivalents now compile to `IN`, matching `whereIn()`. Adds a real bun:sqlite integration test suite for relations, which fake-adapter tests could not cover.
- 5fbd7e7: Pinned dependencies to specific versions for consistency across packages
- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

- 38bd637: Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- c2f318d: Move drizzle-orm from peerDependencies to dependencies so it resolves transitively when create-guren-app is invoked via bunx.
- da8707f: The release build runs build:create-app so the CLI binary is bundled.
- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- 77049eb: Load the `postgres` and `mysql2` driver packages lazily. Importing `@guren/orm` previously executed `import postgres from 'postgres'` at module load, so any environment without the optional peer installed (SQLite-only apps that prune unused drivers, or the CLI resolved outside an app) crashed with "Cannot find package 'postgres'" before any code ran. Drivers now load on first use of `createPostgresDatabase()` / `createMySqlDatabase()`, with a clear install hint when missing.
- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- 08ac277: Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- d8c572a: Fix the project created with the `create-guren-app` command so it can start successfully.
- 3add058: Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- a835522: Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- 11e876c: first release

## 1.0.0-rc.27

### Minor Changes

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

## 1.0.0-rc.26

### Minor Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

## 1.0.0-rc.25

### Patch Changes

- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

## 1.0.0-rc.24

### Patch Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

## 1.0.0-rc.23

### Patch Changes

- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

## 1.0.0-rc.22

### Patch Changes

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

## 1.0.0-rc.21

### Patch Changes

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

## 1.0.0-rc.20

### Patch Changes

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

## 1.0.0-rc.19

### Patch Changes

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

## 1.0.0-rc.18

### Patch Changes

- 77049eb: Load the `postgres` and `mysql2` driver packages lazily. Importing `@guren/orm` previously executed `import postgres from 'postgres'` at module load, so any environment without the optional peer installed (SQLite-only apps that prune unused drivers, or the CLI resolved outside an app) crashed with "Cannot find package 'postgres'" before any code ran. Drivers now load on first use of `createPostgresDatabase()` / `createMySqlDatabase()`, with a clear install hint when missing.

## 1.0.0-rc.17

### Minor Changes

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

## 1.0.0-rc.16

### Patch Changes

- 7687a0f: Fix array values in object-form `where()` producing `eq(column, array)` instead of an IN clause. On bun:sqlite this threw "SQLite query expected 1 values, received N" whenever an eager load (`Model.with(...)`) ran against two or more parent records; with a single value it silently used wrong equality semantics. `where({ id: [1, 2] })`, `where('id', [1, 2])`, and the `orWhere` equivalents now compile to `IN`, matching `whereIn()`. Adds a real bun:sqlite integration test suite for relations, which fake-adapter tests could not cover.

## 1.0.0-rc.15

### Minor Changes

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

## 1.0.0-rc.14

### Patch Changes

- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

## 1.0.0-rc.13

### Patch Changes

- Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

## 1.0.0-rc.12

### Patch Changes

- feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env

## 1.0.0-rc.11

### Patch Changes

- fix(ci): upgrade to Node 24 for npm OIDC trusted publishing

## 1.0.0-rc.10

### Patch Changes

- Move drizzle-orm from peerDependencies to dependencies so it resolves transitively when create-guren-app is invoked via bunx.

## 1.0.0-rc.9

### Patch Changes

- Align all packages to rc.9.

## 1.0.0-rc.8

### Major Changes

- v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

## 0.2.0-alpha.7

### Patch Changes

- Fix the project created with the `create-guren-app` command so it can start successfully.

## 0.2.0-alpha.6

### Minor Changes

- Added SSR support, ORM relationships, pagination, and authentication enhancements.

## 0.1.1-alpha.5

### Patch Changes

- Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.

## 0.1.1-alpha.4

### Patch Changes

- Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.

## 0.1.1-alpha.3

### Patch Changes

- The release build runs build:create-app so the CLI binary is bundled.

## 0.1.1-alpha.2

### Patch Changes

- Updated the scaffolded app template so new projects pull in the freshly published prerelease.

## 0.1.1-alpha.1

### Patch Changes

- Pinned dependencies to specific versions for consistency across packages

## 0.1.1-alpha.0

### Patch Changes

- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- first release
