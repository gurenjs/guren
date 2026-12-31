# @guren/core

## 1.31.1

### Patch Changes

- `@guren/core` asks for the `@guren/server`, `@guren/cli` and `@guren/orm` of this release, so `bunx guren upgrade --install` moves an app to the new server. With the older range the lockfile kept the previous server under `@guren/core` beside the new one: the app went on running the previous server, and `bun run typecheck` failed on `Application` in a scaffolded test.
- Updated dependencies [70d4d64]
- Updated dependencies [a4780b0]
- Updated dependencies [59694c8]
- Updated dependencies [b6c9527]
- Updated dependencies [31bd361]
- Updated dependencies [77c1f56]
- Updated dependencies [77c1f56]
- Updated dependencies [2dccb1b]
- Updated dependencies [c8e0460]
- Updated dependencies [c8e0460]
- Updated dependencies [c8e0460]
  - @guren/cli@2.50.0
  - @guren/server@2.46.0
  - @guren/orm@2.19.0

## 1.31.0

### Minor Changes

- a4e9014: With the `database` session store, a request that leaves the session unchanged no longer updates the row while more than half of `ttlSeconds` remains, so it costs one query instead of two. An idle session now expires between `ttlSeconds / 2` and `ttlSeconds` after its last request, and the cookie's `Max-Age` ends with the row. A store can opt in by implementing the new optional `SessionStore.readEntry()`; stores without it are touched on every request as before.

### Patch Changes

- dd22f7a: Bulk `update()`, `forceUpdate()` and `delete()` on a query builder take `{ returning: false }`: the statement is sent without `RETURNING` and the call resolves to the number of rows it matched, as the driver reports it, instead of one written row. On a large write this skips sending back and decoding every column of every affected row. Calls without the option resolve as before. Custom adapters opt in by implementing `updateCountAdvanced` and `deleteCountAdvanced`; without them the option throws before writing.

  The database session, OAuth state, API token and attachment stores send their deletes and the session TTL refresh without `RETURNING` where the adapter can count rows. `consume()` of the OAuth state store keeps it, since it reads the deleted row.

- bc67174: The Vite plugin writes `.br` and `.gz` copies of the larger client build files, and an app served by Bun sends them to browsers that accept the encoding (`guren({ precompress: false })` turns this off; the deploy plugins leave the copies out of their uploads). Production pages also list `<link rel="modulepreload">` for the client entry's chunks and the current page's chunk, and the manifest the deploy builds bake in keeps the chunk imports those links need.
- 5852ff3: The `database` session store writes a session with one `INSERT … ON CONFLICT (id) DO UPDATE` on Postgres and SQLite/D1, instead of a read followed by an insert or update, so a request that changes its session costs one database round trip fewer. MySQL, and tables whose `id` is not declared with `.primaryKey()` on the column, keep the previous two-statement write.
- Updated dependencies
- Updated dependencies [81728db]
- Updated dependencies [d689940]
- Updated dependencies [988043c]
- Updated dependencies [599cc12]
- Updated dependencies [795b07f]
- Updated dependencies [23f248c]
- Updated dependencies [8187ec3]
- Updated dependencies
- Updated dependencies [d814e51]
- Updated dependencies [dd22f7a]
- Updated dependencies [7d463f1]
- Updated dependencies [099d5ac]
- Updated dependencies [e13e23a]
- Updated dependencies [8e80b29]
- Updated dependencies [990d62d]
- Updated dependencies
- Updated dependencies [db855b9]
- Updated dependencies [bc67174]
- Updated dependencies [ff5e957]
- Updated dependencies [bd98ed4]
- Updated dependencies
- Updated dependencies
- Updated dependencies [e49d879]
- Updated dependencies [1e9a562]
- Updated dependencies [d27ebc2]
- Updated dependencies [a4e9014]
- Updated dependencies [de0077a]
- Updated dependencies
- Updated dependencies [1e08797]
  - @guren/server@2.43.0
  - @guren/cli@2.44.0
  - @guren/orm@2.18.0

## 1.30.0

### Minor Changes

- 0248b8d: The surfaces that dispatch an agent tool without the invocation pipeline now honour `confirm` (RFC 0042 §2.5).

  - `guren tool:call` asks before it runs a `confirm` tool: in a terminal it shows the route's message and the arguments as the audit trail would record them, and anywhere nobody can be asked (a script, CI, `--json`) the call is refused unless `--confirm` is passed. `--preflight` never asks.
  - `app.agent().call()` in `@guren/testing` throws for a `confirm` tool unless the test passes `{ confirm: true }`, so a test no longer shows a call succeeding that every agent surface would ask about or refuse. A rehearsal (`{ preflight: true }`) is unaffected.
  - `.guren/agents.gen.ts` carries `confirm` for a tool that declares it.
  - `guren check` warns (`agent-route-confirm-webmcp`, advisory) on a route that declares `confirm` and `expose: { webMcp: true }`: the tool is kept off WebMCP either way.
  - `tool:list` shows `confirm` among a tool's flags, and `tool:inspect` on a `Confirm:` line.
  - The agent harness's `agent-interface` skill documents the field. Run `bunx guren agent:sync` to refresh an installed harness.

  `@guren/server` exports `readAgentConfirm()`, the one reading of the field that the derivation, the router and `guren check` share.

- dfaf556: The invocation pipeline can now ask a `confirm` tool's user later instead of refusing the call (RFC 0043 §2). Pass `confirmations: createAgentConfirmationContext({ store, notify }, principal, { approvals })` to `createAgentInvocationPipeline()`. An unconfirmed call the route would accept then files a record for the principal, and the next identical call runs once they confirm. Confirmation records are fingerprinted apart from approvals (`agentConfirmationFingerprints()`, key purpose `agent-confirmation`), so one never passes for the other. `createAgentConfirmationContext()` refuses the approval queue's own store. A confirmation record carries `kind: 'confirmation'`, which a store must persist, and an answer route checks `agentConfirmationAnswerableBy(record, user)` before recording the user's answer: it accepts only a confirmation record of that user. For a tool that also declares `approval: 'required'`, the user's answer is spent only once the approval gate lets the call through. Without `confirmations`, a `confirm` tool is refused as before.

### Patch Changes

- Updated dependencies [0248b8d]
- Updated dependencies [faf95b2]
- Updated dependencies [dfaf556]
- Updated dependencies [bc1ce09]
  - @guren/cli@2.41.0
  - @guren/server@2.40.0

## 1.29.0

### Minor Changes

- `.agent({ confirm: true })` asks the calling user before an agent's call runs (RFC 0042 §2). `confirm` also takes `{ message }` for the question's text.

  The invocation pipeline gains a confirmation step between the interposition hook and the approval gate. A call to a `confirm` tool is first rehearsed (the route's middleware and validation, never its action). A call the route refuses with a 4xx or 5xx is answered with that refusal. Any other call is denied with the new reason `confirmation`, and the denial carries `confirmation: { tool, message, input, fingerprint }`. A surface that can ask repeats the call with `confirmed: fingerprint`; every surface that cannot keeps refusing, which today is all of them: in-process agents, durable agents, MCP Apps views and the MCP endpoint. A rehearsal the caller asks for (`preflight: true`) is not held.

  A `confirm` tool resolves `expose.webMcp` to `false` whatever the route declares, since the browser calls a WebMCP tool's route without passing through the pipeline. The route also answers a request announcing the `webmcp` surface with 403, so a page loaded before `confirm` was declared cannot run the tool it still holds.

  `AgentToolDenialReason` gains `'confirmation'`. Code that switches over it exhaustively stops compiling until it names the new member.

### Patch Changes

- 9f7acba: An attachment whose bytes are not read as an image no longer writes a client-declared type that a browser renders as a page onto the stored object. A declared HTML, XML (SVG and XHTML included) or XSL type, `multipart/x-mixed-replace`, a type a browser sniffs (`unknown/unknown`, `application/unknown`, `*/*`), a comma-separated list of types or a malformed one is written to the object as `application/octet-stream`, so on an S3 or R2 disk a public URL or a direct `temporaryUrl()` to it downloads instead of rendering in the bucket's origin. The row's `contentType`, `inspectAttachment()`'s result, the signed delivery route, the object key and every other declared type are unchanged. Objects stored before this release keep the type they were written with.
- Updated dependencies [9f7acba]
- Updated dependencies
- Updated dependencies [8cf0438]
- Updated dependencies [9f7acba]
- Updated dependencies [fc0ea39]
- Updated dependencies [9f7acba]
- Updated dependencies [8cf0438]
- Updated dependencies [9f7acba]
- Updated dependencies [c3e1d94]
- Updated dependencies [ed8fa34]
- Updated dependencies [5552b06]
- Updated dependencies [0c73849]
- Updated dependencies [61d24b6]
- Updated dependencies [5d5cce7]
- Updated dependencies
- Updated dependencies [9f7acba]
- Updated dependencies [9f7acba]
- Updated dependencies [9f7acba]
- Updated dependencies [5ffa35f]
- Updated dependencies [d72b416]
- Updated dependencies [4c658dd]
- Updated dependencies [52fdccb]
- Updated dependencies [23e81b5]
- Updated dependencies [1510b67]
- Updated dependencies [c4846c5]
- Updated dependencies [aa7ab4f]
- Updated dependencies [9f7acba]
- Updated dependencies [fc0ea39]
- Updated dependencies [9f7acba]
- Updated dependencies [9f7acba]
  - @guren/server@2.39.0
  - @guren/cli@2.40.0
  - @guren/orm@2.17.1

## 1.28.0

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

- bb20122: `Attachable` models gain `inspectAttachment(collection, source, options?)`, which runs the gates `attach()` would run in the same call (image policy, byte cap, header dimensions, HEIC policy, and the full decode unless it is queued or the runtime has no image processor) before the owning record exists, and writes nothing. It throws what `attach()` throws, so a controller can reject an upload ahead of `create()` or `update()` and no row is left for a resubmitted form to duplicate. Pass its result to `attach()`, which stores the file without inspecting it again.

  ```ts
  const file = await this.file("cover");
  const cover = file ? await Post.inspectAttachment("cover", file) : null;
  const post = await Post.create(data);
  if (cover) await Post.attach(post.id, "cover", cover);
  ```

  `make:feature --attach` and `guren add resource --attach` now generate a `store()` of this shape. The generated code needs an `@guren/core` that has `inspectAttachment()`. `--attach` refuses a collection named `<name>File` beside a `one` collection `<name>`, since the generated action binds the upload under that name.

- 65c176e: The Lambda and Vercel builds no longer fail on `import { createConnection } from 'mysql2'` in an app that declares another database: the stub for the root `mysql2` entry now declares that module's whole export surface, as the `mysql2/promise` one already did. When a bundle still fails on a name a database client's stub does not list, the build adds a line naming the dialects it detected and the `databaseDialects` value (`--database` for `lambda:build`) that keeps the real client. The message a stub throws now names every dialect to declare, not the missing one alone.

### Patch Changes

- f31e3fa: Store an attached image under the extension of the format its bytes were read as. A JPEG uploaded as `photo.jfif`, or with no extension at all, was stored under that name, so a disk served by file extension answered 404 or the wrong `Content-Type` for the original while its variants worked. The row's `name` still holds the uploaded filename (a converted HEIC upload is renamed to `.jpg`, as before), and existing rows keep their paths.
- Updated dependencies [ecc5afa]
- Updated dependencies [06cefc4]
- Updated dependencies [2f0a52f]
- Updated dependencies [ecc5afa]
- Updated dependencies [acf82b9]
- Updated dependencies [dc672a6]
- Updated dependencies [0d573c4]
- Updated dependencies [09ab107]
- Updated dependencies [1f1bb2a]
- Updated dependencies [d8869f2]
- Updated dependencies [ecc5afa]
- Updated dependencies [ecc5afa]
- Updated dependencies [bb20122]
- Updated dependencies [95a07f2]
- Updated dependencies [f2c2d69]
- Updated dependencies [df919aa]
- Updated dependencies [5b37c44]
- Updated dependencies [a8a76ec]
- Updated dependencies [022991b]
- Updated dependencies [a5fe75c]
- Updated dependencies [ecc5afa]
- Updated dependencies [95f43c0]
- Updated dependencies [68ea179]
  - @guren/server@2.38.0
  - @guren/cli@2.38.0
  - @guren/orm@2.17.0

## 1.27.0

### Minor Changes

- 1a89a1b: Models and the query builder gain `increment()` and `decrement()`: `Post.increment({ id }, 'views')` and `Product.where({ id }).where('stock', '>=', 2).decrement('stock', 2)`. Each runs `column = column + amount` in one `UPDATE`, so concurrent requests lose no count, and resolves to the number of rows it changed on every dialect, which lets a condition act as a guard. The amount defaults to `1`; a `numeric` or `decimal` column also takes a decimal string such as `'10.50'`, which PostgreSQL and MySQL add exactly. A column that is not numeric is refused, as is a fractional amount on an integer column. Global scopes apply as they do to `update()`; `fillable`, mutators and hooks do not run. `@guren/core` re-exports the new `IncrementAmount` type, and a custom adapter supports the methods by implementing `incrementAdvanced`.

  `guren audit`, `guren check` and the plan impact scan read the two methods as writes of the column they name, and the agent harness reference lists them.

### Patch Changes

- Updated dependencies [e612633]
- Updated dependencies [7f03edc]
- Updated dependencies [1a89a1b]
- Updated dependencies [a3a41f9]
  - @guren/cli@2.36.3
  - @guren/orm@2.16.0

## 1.26.1

### Patch Changes

- 5949b76: MCP Apps, the server half (RFC 0038 Phase 1). A route can name the Inertia page an MCP Apps host should render its tool result with: `.agent({ ui: pages.posts.Show })`, or `.agent({ ui: { visibility: ['app'] } })` for a write only a view calls. `deriveAgentTools()` carries it as `DerivedAgentTool.ui`, and leaves out a tool whose `ui` is malformed rather than dropping `ui`, which would show an app-only tool to the model. `.guren/agents.gen.ts` renders `ui` and, when some tool names a page, `agentUiPages`.

  `@guren/plugin-mcp` takes the built pages as a module (`mcpPlugin({ ui: { pages: () => import('@/.guren/mcp-app/index.gen') } })`, the build itself lands in Phase 2) and, when a tool declares `ui`, advertises `resources` and the `io.modelcontextprotocol/ui` extension, writes `_meta.ui` on the tool in `tools/list`, and serves `ui://<server>/pages/<page>?v=<hash>` and a per-caller bridge catalogue through `resources/list` and `resources/read`, filtered like `tools/list`. A page with no build loses its URI and keeps its visibility. Every route tool's result now carries `_meta["dev.guren/response"]` (`executed`, `denied` with the approval request, or `failed`), and a `ui` tool's Inertia result `_meta["dev.guren/inertia-page"]`.

  An App MCP tool call now carries only the shared Inertia props named in `mcpPlugin({ ui: { sharedProps: [...] } })`, default none, in its text as in a view: `auth.user`, flash messages and the translation catalogue no longer reach the model unless the app lists them. An app that relied on one in a tool's text lists it there. The allowlist travels as `AgentInvocationOptions.sharedProps` on the exact request the agent pipeline dispatches, so browser requests, `TestApp.agent()` and `guren tool:call` are unchanged, and with the default empty list no `share()` resolver runs for the call.

  `guren check` adds `agent-route-ui-page` and `agent-route-ui-shape` (fail), `agent-route-ui-output` (fail, `ui.page` with an `output` schema), and `agent-route-ui-renders`, `agent-route-ui-deferred`, `agent-route-ui-visibility` and `agent-route-ui-pages-module` (warn).

- Updated dependencies [6bf5553]
- Updated dependencies [ddfb8dd]
- Updated dependencies [d61a95a]
- Updated dependencies [c28d3d1]
- Updated dependencies [16ba145]
- Updated dependencies [e672ae3]
- Updated dependencies [9c5a023]
- Updated dependencies [e8ce28b]
- Updated dependencies [a2d869f]
- Updated dependencies [fa4a97a]
- Updated dependencies [5f18136]
- Updated dependencies [dffadef]
- Updated dependencies [f3485dd]
- Updated dependencies [79c8401]
- Updated dependencies [67ac118]
- Updated dependencies [4687357]
- Updated dependencies [6c77345]
- Updated dependencies [b67954f]
- Updated dependencies [7564659]
- Updated dependencies [557982b]
- Updated dependencies [862fe16]
- Updated dependencies [5949b76]
- Updated dependencies [bd53693]
- Updated dependencies [eeb1ce9]
- Updated dependencies [ff9614c]
- Updated dependencies [ff9614c]
- Updated dependencies [7d2b560]
- Updated dependencies [3796cd7]
- Updated dependencies [ed4df27]
- Updated dependencies [ed4df27]
  - @guren/cli@2.36.0
  - @guren/server@2.36.0

## 1.26.0

### Minor Changes

- c87e60d: The bound-parameter redaction `@guren/server` applies to the errors it renders and logs is published to the framework's own packages as `@guren/server/internal/redact-query-params` (re-exported as `@guren/core/internal/redact-query-params`). Through it, an agent whose conversation turn fails to store, an eval case whose setup or teardown throws, a console command that fails, and a `guren` command that fails on a query no longer print the bound values of that query.

### Patch Changes

- Updated dependencies [51c16be]
- Updated dependencies [1cf1761]
- Updated dependencies [d3452e3]
- Updated dependencies [1cf1761]
- Updated dependencies [fcc2972]
- Updated dependencies [7f7b92d]
- Updated dependencies [c87e60d]
- Updated dependencies [c87e60d]
- Updated dependencies [434698d]
  - @guren/server@2.34.0
  - @guren/cli@2.35.0

## 1.25.0

### Minor Changes

- 970ec32: Cron triggers and a deploy workflow for the `cf` backend (RFC 0035 §2, §4).

  - `cloudflare:build` on the `cf` backend records a `* * * * *` cron in the manifest when the schedule kernel registers tasks, and `gurenWorker()` emits it as `triggers`. A kernel the build cannot load adds no trigger and is recorded, and `cloudflare:deploy` blocks (`schedule-unreadable`) unless the config sets its own `triggers`, rather than deploy away a trigger the Worker may have. The manifest version moves to 2, so `cf build` against an older manifest asks for a rebuild. `@guren/cli` exports `loadScheduleKernel()`, read through `readScheduledTasks()` in `@guren/core/internal/deploy-plan`, so the build and `schedule:list` read the kernel alike.
  - `guren deploy --target cloudflare` writes `.github/workflows/deploy-cloudflare.yml`: `bunx guren cloudflare:deploy --yes` on every push to main (with `--mcp-oauth` when the app depends on `@cloudflare/workers-oauth-provider`), under a `cloudflare-deploy-<worker>` concurrency group with `cancel-in-progress: false`.
  - `cloudflare:deploy` running in GitHub Actions warns (`serialization`) when the running workflow has no top-level concurrency group, or one that cancels a running deploy.

- c80fffb: `guren cloudflare:deploy --plan` now checks migrations and secrets (RFC 0035 §5, §6).

  - **Migrations.** The plan reads the D1 database's `d1_migrations` tracker through `cf d1 query`. A database not created yet has applied nothing. The plan picks the layout from the names the tracker records: flattened `<folder>.sql` (Wrangler, or cf over `.guren/cloudflare/d1-migrations`) or nested `<folder>/migration.sql`. A tracker holding both forms is a `tracker-layout` blocker. The plan judges the pending migrations with RFC 0034's destructive-migration guard. An unacknowledged statement is a `destructive-migration` blocker unless `--allow-destructive` (or `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1`) turns it into a warning. The plan prints the `cf d1 migrations apply` arguments for the layout. A tracker it cannot read is `source-unreadable`, never "nothing applied".
  - **Secrets.** The required variables come from `config/env.ts`, parsed as production would parse it. The plan compares them with the deployed Worker's secrets, the config's text bindings, and the names in `--secrets-file` (whose values are never read). Anything missing is a `secrets` blocker that names the command to fix it.
  - `@guren/core/internal/deploy-plan` gives deploy plugins `judgePendingMigrations()`, `readRequiredDeployEnv()` and `readEnvFileKeys()`. `@guren/cli` exports `requiredDeployEnv()`, `envFileKeys()` and `assignedEnvKeys()` (the keys a dotenv file assigns a non-blank value to) for it.

- cef5220: The Cloudflare build judges its deploy-runtime checks on the branch the app takes on Workers (RFC 0035 §2.1). Under `GUREN_INTROSPECT=1` with `GUREN_INTROSPECT_TARGET=cloudflare`, `isWorkersRuntime()` returns true. The target variable alone does nothing, so an exported value cannot move `bun run dev`. `checkDeployRuntime(cwd, { target: 'cloudflare' })` introspects the app with that variable, and `reportDeployRuntimeHazards({ target })` passes it on. The evidence line names the branch the checks read (`as Cloudflare Workers runs it`). An ordinary introspection no longer inherits the variable from the calling shell. `guren doctor` and `guren check` keep judging the development branch. `guren introspect --target cloudflare` registers the app the same way. When that branch fails to register, the unverified checks name it as the command that reproduces the failure.
- 5c6f123: `cloudflare:deploy` binds and creates the R2 buckets the app's disks name (RFC 0035 §2). The Cloudflare build introspects the app once, on its Workers branch, and reads two things from that run. Every disk registered with `r2Disk()` gets a bucket named `<worker>-<binding>`, or its `resourceNames` entry. The cf backend lists the bucket by name and creates it when it is missing; `gurenWorker()` then binds it. The D1 binding `config/database.ts` names is checked against the Worker's bindings. A new `resource-name` check refuses an R2 bucket name R2 would reject, before anything is created. On the Wrangler backend, an R2 binding a disk reads but `wrangler.jsonc` lacks is a `resource-missing` blocker. `inspectDeployTarget()` (`@guren/cli`) and `inspectDeployRuntime()` (`@guren/core/internal/deploy-check`) return the introspection beside the deploy-runtime verdicts. App KV is not inferred: no KV storage driver ships yet.
- e4707a1: The introspection manifest gains a `database` section (RFC 0033 §3): the dialect and whether the database is `local`, `remote` or `unknown`, read without connecting and never including the connection string. Every built-in factory (`createPostgresDatabase`, `createMySqlDatabase`, `createSqliteDatabase`, `createD1Database`) has a `describe(context?)` that resolves its connection setting under the app's env; `ConfigurableDatabase` declares it as optional, so a custom adapter without it leaves the section unverified. Anything not shown to be on a loopback host or a local file reads as `unknown`, never `local`.
- fbdf3cd: Add the destructive-migration guard (RFC 0034). A pending migration that drops a table or column, narrows a column type, rebuilds a SQLite table (`__new_<table>`), renames, truncates, or deletes every row is reported with its `migration.sql:<line>` unless its file carries a `-- guren:allow-destructive: <reason>` comment. A statement against a table an earlier pending migration creates is exempt, so a fresh database still applies the whole history, and a type change the drizzle-kit snapshots show widening passes, as does a SQLite rebuild they show copying every column (an added default or foreign key).

  - **`guren db:migrate` now refuses such a migration before applying anything, in every environment.** This is a behaviour change: a deploy script running `db:migrate` over an unacknowledged drop stops with a non-zero exit. Add the comment to the migration, or pass `--allow-destructive` for one run. `--dry-run` judges the pending migrations without applying them (it now reads the database's migration tracker) and exits 1 on a finding; `--json` reports what was judged under `destructive`.
  - The SQLite, PostgreSQL, MySQL and Data API factories take `destructiveMigrations: 'warn' | 'refuse'` for the migrations they apply at boot. The default is `'warn'`, which prints the statements and applies them; new apps scaffolded by `create-guren-app` set `'refuse'`. `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1` lets one refused run through. `DestructiveMigrationError` and the `DestructiveMigrationMode` type are exported from `@guren/core`.
  - `migrationStatus()` rows carry the `path` of each local `migration.sql`.
  - `guren check` (and so `check --ci` and `guren gate`) reports an unacknowledged destructive migration among those not yet on `main`. This is also the guard for Cloudflare D1, whose migrations wrangler applies.
  - A newly installed agent harness asks before `db:fresh`, `db:reset`, `db:migrate --allow-destructive` and `queue:flush` (Claude `permissions.ask`, Codex `prompt` rules). `agent:sync` does not rewrite an existing `.claude/settings.json` or `.codex/rules/guren.rules`, so add those entries by hand. The `db-manage` skill, which sync does refresh, tells the agent to ask the user before acknowledging a destructive migration.

### Patch Changes

- Updated dependencies [5c5ae43]
- Updated dependencies [b7dc613]
- Updated dependencies [8e36ea8]
- Updated dependencies [b273d53]
- Updated dependencies [4228de2]
- Updated dependencies [4bff8cf]
- Updated dependencies [fc73586]
- Updated dependencies [98d270a]
- Updated dependencies [970ec32]
- Updated dependencies [c80fffb]
- Updated dependencies [cef5220]
- Updated dependencies [5c6f123]
- Updated dependencies [b8bb897]
- Updated dependencies [e4707a1]
- Updated dependencies [fbdf3cd]
- Updated dependencies [a9b8ecb]
- Updated dependencies [ad2ad1b]
- Updated dependencies [a676a0a]
- Updated dependencies [a221fb6]
- Updated dependencies [1c08560]
- Updated dependencies [d267cde]
- Updated dependencies [359d7e1]
- Updated dependencies [a124322]
- Updated dependencies [b1b49d5]
  - @guren/cli@2.32.0
  - @guren/orm@2.15.0
  - @guren/server@2.31.0

## 1.24.0

### Minor Changes

- 004ddc0: Add an evidence-bearing application graph through CLI and development MCP, with explicit coverage and source freshness. Add bounded per-application server-error reads through development MCP and a loopback HTTP endpoint, omitting raw exception text and request values. Preserve existing context, diagnostic and plan behavior.
- 004ddc0: Add the development-only Dev Center at /\_guren to inspect application graph evidence, coverage, unresolved relationships and retained runtime errors. Enable it with GUREN_MCP=1; existing docs and plan views remain available with GUREN_DOCS=1.

### Patch Changes

- 004ddc0: Require Nodemailer 10.0.2 or newer to fix cross-transport TLS server name reuse in its DNS cache.
- ed7b1ec: Share Model and Page identity readings between the Application Graph and implementation plans, preserving existing Plan checks and approval context hashes. Report unreadable model sources as an unreadable Plan section rather than aborting the application state load.
- 5d45998: Share filename-based Policy and Resource identity readings across Plan checks, detailed state and Impact, and reuse the same Policy identities in the Application Graph. Preserve approval context hashes, module scopes, discovery order, source-twin handling and unreadable-directory diagnostics.
- b7e912a: Share Route identity projection between the Application Graph and Plan checks while preserving registration order, duplicate occurrences, live schema references, module-directory provenance and approval context hashes. Retain each caller's registrar selection and source-freshness behavior.
- ebfc7f6: Share Controller and Validator source identities between application graphs and implementation-plan readers, preserving existing Plan checks, approval context hashes, scope and unreadable-section behavior.
- 94fc3cb: Share the static Model source reading between Plan detailed status and Impact so a combined reading uses the same table, relationship, fillable and unparsed-file metadata. Preserve standalone loading, module scope, first-class selection and unreadable-source verdicts.
- 198b499: Share Page component-file selection between Plan detailed status and Impact. Preserve duplicate IDs, TSX precedence, missing and unreadable diagnostics, and approval facts while keeping Props analysis exclusive to detailed status.
- f94bdad: Keep the development runtime error collector out of deploy bundles. `ExceptionHandler` and `Application` imported it statically, so every Lambda, Vercel and Workers bundle carried its buffer and its `node:fs` import although only `GUREN_MCP=1` in development ever runs it. The capture call ExceptionHandler makes now lives in a small module with no `node:fs`, and `Application` loads the buffer through an `import()` behind a `process.env.NODE_ENV` test the deploy builds settle, so the bundler drops it. In development nothing changes except timing: the buffer is bound once the module loads, which `boot()` waits for, rather than in the constructor.
- Updated dependencies [3bb92e8]
- Updated dependencies [aa2ce6a]
- Updated dependencies [004ddc0]
- Updated dependencies [716c3c8]
- Updated dependencies [0742dc3]
- Updated dependencies [004ddc0]
- Updated dependencies [823ab84]
- Updated dependencies [2018f10]
- Updated dependencies [9d3373a]
- Updated dependencies [fd1e551]
- Updated dependencies [4174e75]
- Updated dependencies [b72f7f7]
- Updated dependencies [a1f20e5]
- Updated dependencies [74e6a6e]
- Updated dependencies [472ee88]
- Updated dependencies [4df01e5]
- Updated dependencies [004ddc0]
- Updated dependencies [ed7b1ec]
- Updated dependencies [5d45998]
- Updated dependencies [b7e912a]
- Updated dependencies [ebfc7f6]
- Updated dependencies [94fc3cb]
- Updated dependencies [d2461cb]
- Updated dependencies [198b499]
- Updated dependencies [d30347e]
- Updated dependencies [168b63e]
- Updated dependencies [f94bdad]
- Updated dependencies [ee895b7]
- Updated dependencies [a9ad746]
  - @guren/cli@2.29.0
  - @guren/server@2.29.0
  - @guren/orm@2.13.1

## 1.23.0

### Minor Changes

- 94b3e11: `Gate` now throws when a plain record resolves no policy and no gate. `this.authorize('delete', comment)` with an ORM record (an object literal or a null-prototype object, which carries no class the gate can find a policy by) used to deny with a generic 403, so the record's own owner was refused with nothing naming the cause. When no gate is defined for the ability either, the check now throws an `Error` naming the ability and the fix: pass `[Model, record]`, or define a gate for the ability.

  What still works as before: a `before()` callback that answers, a gate defined for the ability (`gate.define('update-post', (user, post) => …)` receives the plain record), a bare class (`authorize('create', Comment)`), and the tuple forms. A class instance whose class has no policy, and a tuple whose model has none, are still denied.

  This is a behaviour change for code that relied on the silent denial, including `can()` / `allows()`, which now throw rather than return `false` for such a record. `gate.any()` and `authorizeMiddleware()` given an array check abilities in order, so a plain record throws at the first ability that resolves nothing, even where a later ability (an `admin` gate, say) would have allowed the request. Pass `[Model, record]` in those calls. The throw also skips `after()` callbacks, which see no result for such a check.

### Patch Changes

- Updated dependencies [1885f09]
- Updated dependencies [38509b6]
- Updated dependencies [94b3e11]
- Updated dependencies [97ca4ad]
- Updated dependencies [94b3e11]
- Updated dependencies [32d76b4]
  - @guren/cli@2.28.1
  - @guren/server@2.28.0

## 1.22.0

### Minor Changes

- da3686f: The broadcasting middlewares resolve the session user from the auth context when `getUser` is omitted. `authMiddleware()` fell back to reading an `auth` property the request context never has, so without `getUser` every private and presence channel was refused at `POST /broadcasting/auth`; it now asks the auth context under `AUTH_CONTEXT_KEY` for its `user()`, as `requireVerifiedEmail()` does. `sseMiddleware()` and `webSocketMiddleware()`, which authorized as a guest without `getUser`, use the same default. A guest is still `undefined` to channel authorizers, and a `getUser` you pass is used as before.

  With the default, an SSE stream or WebSocket opened by a signed-in user is owned by that user, so `/broadcasting/auth` attaches a channel to it only for a requester with the same id. An app that passes `getUser` to `authMiddleware()` alone and returns a different id shape there (`{ sub: '5' }` beside a user record's `{ id: 5 }`) sees `subscribed: false`; pass the same `getUser` to the stream middleware. `@guren/core` re-exports the change.

- 4097977: Re-exports RFC 0026's introspection API from `@guren/server`: `isIntrospecting()`, and `AppManifest` with its entry types.
- 203d25d: Adds `describeActiveAttachmentEngine()` and `AttachmentEngine.describe()`, which report the configured attachments table, disks and delivery route without touching a disk. An engine bound in a provider's `register()` becomes the introspection manifest's `attachments` section (RFC 0026).
- 122e175: `Model.create()` and `Model.update()` take a `set` option for columns the server chooses, such as an owner: `Post.create(data, { set: { authorId: user.id } })` (RFC 0031). `data` is filtered by `fillable` as before. The `set` columns skip it, and must not be listed in it. That rule also refuses request data spread into `set`. The same rules refuse a `set` on a model without `fillable`, an `id` or a denied column in `set`, and a key in both `data` and `set`. Every refusal is a `MassAssignmentException` with the existing `denied` or `not-fillable` reason. The transaction scope's `create` and `update` take the option too, and `ModelSetOptions` is exported from `@guren/orm` and `@guren/core`.

  Calls without `set` keep their signatures and behaviour. The `not-fillable` message now points at `set` for a value the server chooses, instead of at `forceCreate()`.

### Patch Changes

- 0ebdf79: `DatabaseApiTokenStore`, `DatabaseSessionStore` and `DatabaseOAuthStateStore` write each timestamp the way its column declares it: a Date for a drizzle timestamp-mode column, an ISO string for a text column, epoch milliseconds for an integer column with no mode. An `api_tokens` table declared with `text('created_at')`, the shape the SQLite scaffold gives `users`, made `createApiToken` throw at bind time (bun:sqlite cannot bind a Date) and surface as a 500, and `deleteExpired()` on such a table matched no row.
- c549bca: The deploy builds' runtime check (`@guren/core/internal/deploy-check`) now judges from the introspected app where `@guren/cli` can introspect it, and reports the hashing and store verdicts unverified otherwise (RFC 0026 Parts 2a and 3). Before the warnings it prints one line naming what each verdict was judged from, with the reason when the app could not be read. It still only warns.
- Updated dependencies [3d2d39b]
- Updated dependencies [4ce01ae]
- Updated dependencies [9eebeec]
- Updated dependencies [16fca2e]
- Updated dependencies [9cd5e44]
- Updated dependencies [81054e0]
- Updated dependencies [1b85e80]
- Updated dependencies [96c7592]
- Updated dependencies [b6f5d44]
- Updated dependencies [356c147]
- Updated dependencies [5355104]
- Updated dependencies [3ca4ed7]
- Updated dependencies [9b47c77]
- Updated dependencies [da3686f]
- Updated dependencies [2a784c4]
- Updated dependencies [cd37480]
- Updated dependencies [14e98c6]
- Updated dependencies [cb35986]
- Updated dependencies [3a09114]
- Updated dependencies [d1882bb]
- Updated dependencies [0c58c15]
- Updated dependencies [f3a4b6f]
- Updated dependencies [8e635ef]
- Updated dependencies [cb49e13]
- Updated dependencies [3cdb312]
- Updated dependencies [4fac4c3]
- Updated dependencies [e08047c]
- Updated dependencies [d1b6d1a]
- Updated dependencies [a01f75e]
- Updated dependencies [0c22361]
- Updated dependencies [3d5760a]
- Updated dependencies [548d833]
- Updated dependencies [4097977]
- Updated dependencies [c549bca]
- Updated dependencies [c549bca]
- Updated dependencies [203d25d]
- Updated dependencies [17836ed]
- Updated dependencies [e89f0de]
- Updated dependencies [4877a1c]
- Updated dependencies [94c6966]
- Updated dependencies [02704dc]
- Updated dependencies [02fca62]
- Updated dependencies [122e175]
- Updated dependencies [9cd5e44]
- Updated dependencies [74b5bd4]
- Updated dependencies [52cc8fa]
- Updated dependencies [da12a1d]
- Updated dependencies [1f6de30]
- Updated dependencies [1c83249]
- Updated dependencies [9d79b44]
- Updated dependencies [8a1e18f]
- Updated dependencies [b59ab29]
- Updated dependencies [e13c8b3]
- Updated dependencies [5b4411e]
- Updated dependencies [43523fa]
- Updated dependencies [3858844]
- Updated dependencies [0a99f92]
- Updated dependencies [4ef63b3]
- Updated dependencies [a17e68b]
- Updated dependencies [f3a4b6f]
- Updated dependencies [5d8aa8e]
- Updated dependencies [7251c60]
  - @guren/cli@2.28.0
  - @guren/server@2.27.0
  - @guren/orm@2.13.0

## 1.21.0

### Minor Changes

- 002d087: A module can carry its own config definitions (RFC 0002, RFC 0027 §2). `defineModule({ config: [...] })` takes the same definitions as `createApp({ config })`, conventionally from `modules/<name>/config/<key>.ts`. The app's definitions bind first, then each module's in `createApp({ modules })` order, through the one `ConfigServiceProvider`, which now also registers when only a module carries definitions. Keys stay app-wide: a key the app and a module both define, or two modules define, fails the boot naming both places (`"oauth" has two config definitions, at createApp({ config })[3] and the "auth" module's config[0]`). The duplicate-key error for two root definitions is reworded to the same shape. `Application.configDefinitions` now includes the modules' definitions after the root's, and `Application.configEntries` (typed `ConfiguredDefinition`, now exported) carries where each was listed. `GurenModule.config` is optional, so a module literal built without `defineModule()` still typechecks.

### Patch Changes

- 002d087: Consume password reset and email verification tokens atomically before invoking application updates. Replace tokens per normalized email atomically so concurrent reissuance leaves only one valid token. Memory and Redis stores implement the new operations; custom stores must implement `replace` and `consume` to use the issuance and completion helpers. Failed updates require a new token.

  Generate password reset controllers that use the atomic completion helper. The helper only requires a provider's credential lookup, allowing applications to use their existing record types.

- 002d087: `@guren/core/internal/deploy-build` exports `BUN_DEPLOY_MINIFY`, the `Bun.build` minify options the Lambda and Vercel builds share (`keepNames` included), and `renamedNameKeyedClasses` / `reportRenamedNameKeyedClasses`, which find a job, event, notification or agent a bundle renamed to `<Name><n>` because another module declares the same top-level name.
- 002d087: The Lambda and Vercel deploy builds stub `mysql2/promise` with only `createPool` (the name drizzle imports) when the app declares a different dialect. Application code importing any other name (`createConnection`, `escape`, a `Connection` type, …) failed `bun build` with "No matching export in \"guren-lambda-stub:mysql2/promise\"" (`guren-vercel-stub:` on Vercel), the exact failure the stub exists to prevent. `SQL_CLIENT_MODULES` in `@guren/core/internal/deploy-build` now stubs the module's whole public API.
- 002d087: Isolate concurrent container scopes and make Redis queue transitions atomic. Fence stale reservations and renew active leases while handlers run. Jobs can pass `this.signal` to cancellable I/O; timeouts request cancellation and retries wait for the handler to settle. A handler that completes after its timeout is acknowledged rather than retried, a failed lease renewal is retried at the next heartbeat, and a lease another worker took is reported per job without stopping the worker. `SqsDriver` renews message visibility while a job runs (`visibilityTimeout` option) and `SqsAdapter.changeMessageVisibility` may resolve `false` for an expired receipt. Worker lifecycle state is reset after driver failures.

  Remove the CLI's runtime dependency on the core facade by sharing registration conventions below both packages. Document queue delivery guarantees, mass-assignment boundaries and the supported runtime baseline.

- 002d087: The Lambda and Vercel builds' renamed-class warning (`reportRenamedNameKeyedClasses`) also covers models, including ones built with `Attachable(...)` or `SoftDeletes(...)`. When another module declares the same top-level name, Bun bundles the model as `<Name>2`, and attachments and `morphMany` then store that name while `Model.morphMap` resolves the source name, so the two stop matching within one deploy. An app model named `Channel` can hit this when broadcasting is in the bundle, since `@guren/server` declares a top-level `Channel` there. A model has no name to pin, so the warning asks for a new class name. The warning now also names only the declaration whose base the numbered class extends, so a dependency's renamed class is not reported as the app's. A base resolves through the file's named imports: an aliased `import { Job as QueuedJob } from '@guren/core'` is recognized, and an app class that shares a framework base's name (a calendar `Event` model) is read as the app's own. An `extends` clause on the next line and a bundled member-expression base are read too.
- 002d087: Protect SQLite transaction isolation, reject unsupported bulk-write pagination, and honor soft deletes through query builders. Preserve concurrent cache counters, expiration deadlines, tag namespaces, rate-limit admission, and once-listener execution. Apply scheduler timezones, validate cron fields, find leap-day occurrences, and encode storage URL paths. Serialize single-attachment replacements within a process and support a shared collection lock across processes.

  Tagged caches create tag namespaces with the store's atomic `add()` when it has one; a custom store without it keeps the previous non-atomic behavior. The file store locks only its read-modify-write operations (`add()`, `increment()`, `decrement()`), and takes over a lock still held after five seconds, so a crashed process no longer leaves a key unusable. Bulk writes with limit, offset, or ordering now throw rather than silently ignoring those options.

- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [0fdf11f]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
  - @guren/cli@2.27.0
  - @guren/server@2.26.0
  - @guren/orm@2.12.0

## 1.20.1

### Patch Changes

- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.
- Updated dependencies [5c9eb11]
- Updated dependencies [7637d87]
- Updated dependencies [ba55ddc]
- Updated dependencies [b280d7e]
- Updated dependencies [a461482]
- Updated dependencies [eae78ea]
  - @guren/cli@2.26.0
  - @guren/orm@2.11.1
  - @guren/server@2.25.1

## 1.20.0

### Minor Changes

- de87223: Deploy builds stop stubbing the v1 MCP SDK, which no Guren package imports any more (RFC 0028 §4). `@guren/core/internal/deploy-build` drops the two SDK entries from `DEV_ONLY_MODULES`. `MCP_TRANSPORT_SPECIFIER`, `MCP_SDK_SUBPATH_PREFIX`, `stubbableDevOnlyModules` and `appUsesMcpPlugin` stay exported and are deprecated: deploy plugins already on npm import them under a caret on `@guren/core`, so removing them would stop an app that updates core alone from booting. They go in core 2.0. Lambda and Vercel no longer route unlisted `@modelcontextprotocol/sdk/*` subpaths to a throwing stub. Cloudflare no longer fails a `@guren/plugin-mcp` app whose `wrangler.jsonc` aliases the v1 transport, and stops adding the two SDK aliases to a new config. It also stops writing `stub-mcp-server.js` and `stub-mcp-transport.js`. An existing config that still aliases them keeps building, since nothing imports those subpaths; the two lines can be deleted. The `@guren/cli` stub's error names both features the package backs: the Dev MCP endpoint and the docs viewer. Its kind stays `mcp`, the key those published plugins look its message up by.
- 727d017: `defineOAuthConfig()` accepts `stateConfig`, the same state options `createOAuthManager()` takes. An app that allows external post-login redirects can now declare the allowlist in `config/oauth.ts` instead of binding `oauth` in a provider:

  ```ts
  export default defineOAuthConfig((env) => ({
    providers: {
      github: createGitHubOAuthProviderConfig({
        /* ... */
      }),
    },
    stateConfig: { allowedRedirectHosts: ["app.example.com"] },
  }));
  ```

### Patch Changes

- Updated dependencies [660e5c9]
- Updated dependencies [3de4aa1]
- Updated dependencies [12b5642]
- Updated dependencies [e1ec882]
- Updated dependencies [93a9b43]
- Updated dependencies [727d017]
- Updated dependencies [de87223]
- Updated dependencies [7b6a8c3]
  - @guren/cli@2.25.0
  - @guren/server@2.25.0

## 1.19.0

### Minor Changes

- 029a516: `AgentSurface` gains `'in-process'`, the surface `@guren/plugin-ai` records a model's tool calls under (RFC 0029 §2.3). Audit trails read it back, and `guren tool:log --surface in-process` filters to it.

  Code that maps every `AgentSurface` in a total `Record<AgentSurface, …>` or an exhaustive `switch` no longer compiles until it names the new member. That is the intended effect: a surface cannot be half-recorded. `@guren/core` re-exports the union, so it moves with server.

- 61c401c: Two helpers every agent surface plugin was carrying its own copy of now live beside the agent invocation pipeline:

  - `resolveAgentAuditSink(config)` and the `AgentAuditConfig` type: the `audit: { file, days } | { sink }` option `mcpPlugin` and `aiPlugin` take. The file sink writes the lines `parseAuditRecord` reads back, and is loaded through a dynamic `import()`, so an app that passes its own `sink` never constructs the filesystem channel. Exported from the main entry only, not from `@guren/server/agent`.
  - `createAgentCallBudget({ callsPerMinute, now, message })`: a sliding 60-second call meter, passed as the pipeline's `interpose` or called directly. It throws on a limit that is not a whole number of at least 1, since `Infinity` or `NaN` would leave the meter unmetered.

- a798a10: Configuration as data (RFC 0027 Part 1). `createApp({ config: [...] })` takes the definitions `config/*.ts` export: each resolves its config from the validated `env` and binds the manager that config builds, inside `ConfigServiceProvider`, before any other provider registers. Its `boot` runs before any other provider boots. `defineConfig()` is the general form; `defineCacheConfig`, `defineHttpConfig`, `defineMailConfig`, `defineOAuthConfig`, `defineQueueConfig` and `defineStorageConfig` come from `@guren/server`, and `defineSessionConfig` from `@guren/core`, since only core's session manager knows the `database` driver.

  ```ts
  // config/session.ts
  export default defineSessionConfig((env) => ({
    default: env.SESSION_DRIVER,
    stores: {
      database: { driver: "database", table: sessions },
      cookie: { driver: "cookie" },
    },
  }));
  ```

  Two definitions with one key fail the boot, and so does a provider that rebinds a key a definition bound: `"session" is configured twice: config/session.ts and SessionProvider.register(). Keep one.` `Container.bindingOf(key)` exposes the binding record that check compares.

  `defineHttpConfig((env) => ({ hostAuthorization }))` moves host authorization into config, where it can read `APP_URL`. The middleware keeps its place ahead of every app middleware; a request that arrives before `boot()` gets a 503, and passing `createApp({ hostAuthorization })` as well fails the boot.

- dcb81a7: A route contract's `body` schema is now validated on controller-action routes too, before the action runs, instead of only typing them. A body that fails it answers 422 through `ValidationException`, keyed by the full field path as `Controller.validateBody()` keys it, so Inertia forms display it unchanged. `Controller.validated()` returns the `params`, `query` and `body` the contract parsed (coercions, defaults and transforms applied; an undeclared segment is `undefined`), and `validated('posts.store')` is typed from the `GurenRouteContracts` registry that `guren codegen` writes. Passing a name other than the route being served throws, so an action mounted on several routes passes every name: `validated(['posts.update', 'posts.patch'])`.

  Existing actions keep working: `validateBody()`, `input()` and the other body readers reuse the payload the contract already parsed. One ordering changes: a check an action makes itself, such as `this.auth.userOrFail()`, now runs only after the body passes, so an unauthenticated request with an invalid body gets 422 rather than 401. Move that check into route middleware where the 401 must come first. `RouteDefinition` gains `validatesBody: true` on routes whose body schema is enforced.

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

- 218db73: Declare the environment once and validate it at boot (RFC 0027 Part 0). `defineEnv({ APP_KEY: Env.string().secret(), SMTP_PORT: Env.port().default(587) })` builds a schema from `Env.string`, `url`, `number`, `port`, `boolean`, `enum` and `custom` (a synchronous Standard Schema), each with `.optional()`, `.default()`, `.allowEmpty()`, `.secret()`, `.describe()` and `.requiredInProduction()`. A blank `FOO=` counts as unset, so `.default()` applies to it, and numbers, ports and booleans are coerced by the builder.

  `createApp({ env })` validates the schema at the start of `boot()`, before any provider registers, and binds the result as `env`. A failure throws one `EnvValidationError` listing every problem, with secret values redacted; under `GUREN_INTROSPECT=1` the problems are logged instead. Values are read from the `env.source` binding first and `process.env` second: `@guren/plugin-cloudflare` binds the entrypoint's env there before boot, since wrangler `vars` are not guaranteed to reach `process.env`, and `TestApp.create({ env, envSource })` binds a test's overrides. `env.parse(source, { mode })` runs the same validation outside an application. `NODE_ENV` and `GUREN_*` cannot be declared (`isRawEnvKey()`), because production gates only fold at bundle time as the literal `process.env.NODE_ENV` read.

  `createApp({ inertia: { share } })` registers shared Inertia props scoped to that application's container.

- 000a5e0: `defineOAuthConfig` accepts `stateStore`, which the bound OAuth manager keeps authorize states in, so a definition can hold them in the database (`new DatabaseOAuthStateStore(oauthStates)`) rather than in process memory (RFC 0027 §2).
- 13b9205: `oauth-states:prune` deletes expired rows from the `oauth_states` table. `DatabaseOAuthStateStore` only removes a row when that state is looked up again, so a sign-in abandoned before its callback left its row forever: `GET /auth/:provider` needs no authentication and writes one row per request.

  `OAuthManager.pruneExpiredStates()` sweeps the state store through the optional `deleteExpired(now)` now declared on `OAuthStateStore`, and `@guren/core` ships `OAuthStatesPruneCommand` over it. `MemoryOAuthStateStore` sweeps on write and `RedisOAuthStateStore` expires its own keys, so neither implements the method and both are skipped.

  `guren add oauth` registers the command in `src/console.ts` and lists scheduling it as a next step, as does `guren make:auth --oauth` when it appends the table. With no `db/schema.ts`, `make:auth` leaves OAuth state in memory and registers nothing.

- d67480f: The query builder gains `sum()`, `avg()`, `min()`, `max()` and `exists()`. They apply the model's global scopes, `SoftDeletes` included, the way `get()` does. A sum keeps the column's type: `numeric`/`decimal` columns come back as a string and `bigint({ mode: 'bigint' })` columns as a bigint, so no digit is lost. `toSql()` returns the scoped conditions as a Drizzle `SQL` fragment, and `toDrizzle()` starts a Drizzle select with them applied, or applies them to a select you pass (joins included), along with the builder's `orderBy()`, `limit()` and `offset()`. A later `.where()` on that select is AND-ed with the scopes instead of replacing them. `@guren/core` re-exports the new `AggregateFunction`, `SumValue`, `AvgValue` and `DrizzleSelectQuery` types.

  ### Deprecated

  - **`Model.query()`**: returns a Drizzle select that skips every global scope, so it reads soft-deleted rows and other tenants' rows. Use `Model.newQuery().toDrizzle()`, or `toDrizzle(query)` for joins. Deprecated in `@guren/orm` 2.11.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `model-query-raw`.

### Patch Changes

- 3e11a0f: Deployed apps (Cloudflare Workers, AWS Lambda, Vercel) no longer download every lazily loaded page chunk twice. The deploy build addressed the client entry and its CSS under `/assets/`, while Vite's modulepreload helper addresses chunks under `/public/assets/`, so each Inertia navigation fetched a chunk once as a preload and again as the real import. The entry now uses `/public/assets/`, the prefix the app already uses when it serves itself. Rebuild with `cloudflare:build`, `lambda:build` or the Vercel build to pick it up.
- 83143a7: The Cloudflare Workers and AWS Lambda builds stage the built client assets once, under `public/assets/`, instead of also copying them to a top-level `assets/`. Nothing the framework generates addresses `/assets/` any more, so the second copy doubled the static file count and kept answering a URL that should return 404, which is how a wrong asset prefix went unnoticed. Rebuild with `cloudflare:build` or `lambda:build` to pick it up. The Vercel build is unchanged: it serves `public/` from its static root and rewrites `/public/(.*)` onto it.
- 0eabb37: `DEV_ONLY_MODULES` records that no package imports the v1 MCP transport any more (`importedBy: null`) now that `@guren/plugin-mcp` runs on SDK v2. The entry stays, so the stub file a committed `wrangler.jsonc` aliases keeps being written; deploy output is unchanged.
- 1c9ccae: A deployed app now renders its translations. `createApp({ i18n })` reads `lang/<locale>/*.json` from the filesystem, which Cloudflare Workers, AWS Lambda and Vercel functions do not ship, so the default scaffold's home page showed `messages.welcome` instead of its welcome text and the logs reported `no translations loaded for locale 'en'`.

  `guren cloudflare:build`, `guren lambda:build` and the Vercel build now read `lang/` at build time and inject the catalogs as `GUREN_TRANSLATIONS`. When the app passes neither `loader` nor `path`, the i18n provider serves the injected catalogs through a `MemoryLoader`. An explicit `loader` still wins, and a `lang/` file that is not valid JSON is left out with a build warning. `GUREN_TRANSLATIONS` holding something other than a catalog object fails the boot.

- 8d4275c: Follow-up cleanups to the Dev MCP move (RFC 0028 step 2), from a review of the merged change.

  - `@guren/cli` loads the MCP SDK on the first Dev MCP request instead of at import. The package index re-exports `createDevMcpHandler`, so a static import put the SDK in the graph of every consumer of the index (the scaffolded edit hook, `deploy-check`, `create-app`) for a measured 33-43 ms none of them use.
  - The Dev MCP server is typed against the CLI's own `ProjectContext`, `EntityContext`, `CheckReport`, `DoctorReport`, `GateReport`, `ModelInfo`, `ContextRoute` and `ResourceDefinition` rather than a hand-copied interface, which removes the casts that were hiding drift, and takes `WriterOptions` where it had copied that shape. `guren_make_component` drops a `route` entry the input schema never admitted.
  - `McpServiceProvider` declares the two-member CLI interface it actually calls instead of importing the deprecated `createMcpServer`'s 30-member one, and exports `devMcpUnavailableReason` for the old-CLI decision. `@guren/server/mcp`'s deprecated `GurenCliApi` is unchanged from its 2.23 shape again.
  - `DevOnlyModule` entries name the package that imports them (`importedBy`), and core's module-graph check searches that package alone, with parsed imports rather than a line-based grep. It had been widened to three roots, where any root's import satisfied any entry.

- Updated dependencies [ba0d18d]
- Updated dependencies [098b45d]
- Updated dependencies [029a516]
- Updated dependencies [61c401c]
- Updated dependencies [b1977d5]
- Updated dependencies [1452763]
- Updated dependencies [7719ddb]
- Updated dependencies [90baac5]
- Updated dependencies [dcb81a7]
- Updated dependencies [a798a10]
- Updated dependencies [e9b7751]
- Updated dependencies [1e7943e]
- Updated dependencies [dcb81a7]
- Updated dependencies [909b4b6]
- Updated dependencies [5366885]
- Updated dependencies [1c9ccae]
- Updated dependencies [a17acdb]
- Updated dependencies [a17acdb]
- Updated dependencies [8d4275c]
- Updated dependencies [d073887]
- Updated dependencies [218db73]
- Updated dependencies [0756e55]
- Updated dependencies [d08715f]
- Updated dependencies [303dd78]
- Updated dependencies [000a5e0]
- Updated dependencies [000a5e0]
- Updated dependencies [13b9205]
- Updated dependencies [d67480f]
- Updated dependencies [e9b7751]
- Updated dependencies [1a097f8]
- Updated dependencies [24610b4]
- Updated dependencies [312fc5e]
- Updated dependencies [fd57b6d]
  - @guren/cli@2.24.0
  - @guren/server@2.24.0
  - @guren/orm@2.11.0

## 1.18.0

### Minor Changes

- ad3ff15: Return the attachment engine so a provider can bind it on the app

  `configureAttachments()` now returns `engine` beside `Attachment`, and
  `AttachmentEngine.bindTo(container)` binds it as the `attachments` service
  _and_ becomes the container its `storage` factory resolves from.

  The per-app binding was unreachable before this. `configureAttachments()` is
  called at module scope in `config/attachments.ts`, which `AttachmentsProvider`
  imports for its side effect, and no `Application` exists at that point, so
  every app's delivery route still resolved the process-wide active engine and
  two apps in one process shared it. The provider binds instead:

  ```ts
  // app/Providers/AttachmentsProvider.ts
  import { attachmentEngine } from "../../config/attachments";

  export default class AttachmentsProvider extends ServiceProvider {
    register(): void {
      attachmentEngine.bindTo(this.container);
    }
  }
  ```

  `GenerateVariantsJob` and `attachments:prune` read `attachments` from the
  container they already hold (the worker's app, the console kernel's app) before
  falling back, so a process that boots more than one app's config no longer
  generates variants or deletes objects through whichever configured last. The
  active engine remains the fallback, and is all the `Attachable` statics have.

  **Removed:** the unreleased `configureAttachments({ app })` option (RFC 0023
  §4, amended). No shipped release carried it.

- edaccc6: Choose the password hasher once, and default to scrypt on every runtime

  **New hashes written under Bun change format, from Argon2id to `node:crypto`
  scrypt.** Existing rows are untouched and still verify, because verification
  routes on the stored hash's own prefix. To keep writing Argon2id on a
  deployment that stays on Bun, pass `createApp({ auth: { hasher: 'argon2' } })`.

  `createApp({ auth: { hasher } })` selects the one hasher the app writes
  passwords with: `'scrypt'` (the default), `'argon2'`, or a `PasswordHasher` of
  your own. `AuthManager.hasher()` resolves it, `useModel()` hands it to both the
  `ModelUserProvider` and the model class, so a row the model hashes on `create()`
  and a login the provider verifies can no longer disagree on the format. A model
  declaring `static passwordHasher` keeps it, and the provider then uses that one
  rather than the app's.

  An Argon2id hash written under Bun could not be verified anywhere else, which is
  how a column seeded locally broke the first login after a Workers or Lambda
  deploy. A `$scrypt$` hash verifies on Bun, Node, Lambda and Workers alike.
  `createApp()` throws on `'argon2'` where `Bun.password` is missing, rather than
  failing at the first `create()`.

  `DefaultHasher.needsRehash()` now reports any hash whose format differs from the
  configured writer, and `SessionGuard` acts on it: after a successful credential
  check it rehashes the plaintext with the configured hasher and persists it
  through the new optional `UserProvider.rehashPasswordIfRequired()`, which
  `ModelUserProvider` implements. A failed attempt never rehashes, and a write
  that fails is warned rather than refusing the login. Rows that never log in
  again keep their format; migrate such a column while the app still runs on Bun,
  or reset those passwords, before moving off it.

  `ScryptHasher` is deprecated in favour of `Argon2Hasher`, the same class under
  the name that says what it produces: `Bun.password`'s Argon2id, never scrypt.
  `guren doctor` / `guren check` / the deploy builds flag `hasher: 'argon2'`,
  `new Argon2Hasher()` and `new Hash({ algorithm: 'argon2' })` on a Workers or
  Lambda app, and report a hasher named by an expression they cannot read instead
  of passing it as scrypt.

  This is a minor rather than a major: no stored hash stops verifying, no
  signature changes, and Argon2id was already unverifiable off Bun. Only the
  format of new writes moves.

- edaccc6: Fail a login attempt loudly when no user provider is registered

  An app created with `auth` but no `users` provider (no `auth.useModel(User)`,
  no `registerProvider('users', ...)`) used to answer every `attempt()` with
  `false`: the default guard fell back to a provider that returned `null` for
  every lookup and `false` for every credential check, so a misconfigured app
  looked like one where every password was wrong. The fallback provider now
  throws from `retrieveByCredentials()` and `validateCredentials()`, naming
  `auth.useModel(User)` as the fix; `retrieveById()` still answers `null`, so an
  anonymous request on such an app stays a 401 or a redirect rather than a 500.

  The app also warns at boot when `createApp()` received `auth`, every provider
  has booted, and the default guard still has no `users` provider behind it.

  `AuthManager` gains `hasProvider(name)` and `getTokenGuard()`. The default
  `web` guard is registered by the `Application` constructor alone;
  `AuthServiceProvider` no longer carries a second registration that could never
  run.

  The boot warning is silent for an app that authenticates through bearer tokens
  (`useTokens()`) and for one that mounts its own sessions (`autoSession: false`):
  neither reaches the default session guard. `auth.login(user)` works without a
  provider, which is what an OAuth or passwordless callback does; the placeholder
  answers `getId()` from the record, and only the credential methods throw. Such
  an app still registers a provider to load that user back on the next request.

- fc01a05: Both Inertia setters now warn, and RFC 0023's Open Question 4 is settled

  `document` stays the `createApp({ inertia })` option, and a renderer that only
  exists after `createApp()` has run is bound on the app rather than pinned to the
  process — which is what the Workers entry `@guren/plugin-cloudflare` generates
  now does. With the scaffold templates on the option too, neither
  `setInertiaDocument()` nor `setInertiaSsrRenderer()` has a caller the framework
  itself emits, so both join the other deprecated setters in warning once. They
  keep working until 3.0.0, and the engine still reads their slot behind the
  container binding.

  Pass the option where the value is available at construction:

  ```ts
  const app = createApp({
    inertia: {
      document: {
        head: '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
      },
      ssrRenderer,
    },
  });
  ```

  and bind the key where it is not:

  ```ts
  app.container.instance("inertia.ssrRenderer", ssrModule.render);
  ```

  `bunx guren upgrade` rewrites an inline `setInertiaDocument({ … })` whose
  `createApp()` is in the same file.

- 3146839: Re-export the RFC 0023 Part 0 seams from `@guren/server` (`getRequestContainer`,
  `defaultApplication`, `defaultContainer`, `useAsDefaultApplication`,
  `QueueManager.dispatch()`, `Worker { container }`, `createApp({ inertia })`),
  and declare the `attachments` service binding `configureAttachments()` will
  bind in Part 1.
- 292c0e5: The attachments delivery route resolves its engine from the request's
  container ahead of the process-wide active engine (RFC 0023 Part 1). The
  `storage` factory receives the container it should resolve from: the app's
  where one is bound, else the default application's, so
  `storage: (container) => container.make('storage')` replaces
  `() => getContainer().make('storage')`. Queued variant generation
  dispatches through the manager `configureAttachments({ queue })` resolves
  rather than pinning its driver globally. Re-exports the Part 1 server changes.
- 445e34c: ### Deprecated

  - **Module-level service setters and getters** — `setGate`/`getGate`, `setEncrypter`/`getEncrypter`, `setMailManager`/`getMailManager`, `setQueueDriver`/`getQueueDriver`, `setI18n`/`getI18n`/`tryGetI18n`, `setLogManager`/`getLogManager`, `setNotificationManager`/`getNotificationManager`, `setBroadcastManager`/`getBroadcastManager`, `setExceptionHandler`/`getExceptionHandler`, `setContainer`/`getContainer`, `setInertiaDocument`, `setInertiaSsrRenderer`, `setInertiaSharedProps`/`getInertiaSharedPropsResolver`, and the `SendNotificationJob.notificationManager` static. Resolve services from the container of the application that owns the call instead. Deprecated in 2.23.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `global-service-setters` and `global-service-getters`; codemod available: run `bunx guren upgrade`. (RFC 0023 Part 2)

  Nothing is removed and every call still works. Each accessor now carries
  `@deprecated` JSDoc naming its replacement and warns once per symbol in the
  format `contributing/deprecation-policy.md` defines.

  **A setter now writes the live application's container.** Part 1 made every
  consumer read the container first and the module slot second, which left a
  hand-written `setMailManager(m)` silently shadowed by the binding a provider
  had already made. The shim binds the key on the ambient container instead, and
  clears its own slot so no value outlives the app that received it. Two
  applications in one process therefore no longer inherit each other's
  hand-installed services. Where no `Application` has been constructed yet — a
  `setInertiaDocument()` at module scope above `createApp()`, for one — the slot
  is still where the value lands, and the getters keep reading it second.

  `setInertiaDocument` and `setInertiaSsrRenderer` warn like the rest once the
  code the framework itself emits stops calling them: the generated Workers entry
  binds `inertia.ssrRenderer` on the app, and both scaffold templates pass
  `createApp({ inertia: { document } })`. Both changes are in this release. The
  codemod rewrites an app's own calls.

  `setQueueDriver()` keeps its override: through this release the pin still wins
  over the bound `queue` manager, because `@guren/testing`'s `fakeQueue()` and the
  tutorial's queue chapter inject through it and nothing else expresses that. The
  pin goes with the setter in Part 3.

  The functional helpers are not deprecated and do not warn: `encrypt`, `decrypt`,
  `t`, `tc`, `can`, `cannot`, `defineGate`, `authorizeAbility`, `resolve`,
  `Job.dispatch` and `Job.make` resolve through internal seams, so an app that
  never calls an accessor by hand sees no warning at all.

  One new export, `@internal`: `resolveQueueDriver()` is `getQueueDriver()`
  without the warning, for the framework's own dispatch paths in `@guren/core` and
  `@guren/cli`.

  These symbols are re-exported from `@guren/core`, which makes them Stable under
  `contributing/api-stability.md`, so the policy's minimum of two minor versions
  applies before removal. Deprecated in 2.23.0, that permits removal from 2.25.0
  onward; `removedIn` targets 3.0.0.

- 6848e0e: Make `Router<M>`, `RouteBuilder<M>` and the `middleware()` scope builder contravariant in the middleware-alias parameter, with TypeScript's `in` variance annotation.

  `M`'s only independent occurrence was a method parameter, which TypeScript compares bivariantly, so a router that never registered an alias could be passed where a `Router<'auth'>` was required; the mismatch surfaced at `mount()` as `Middleware "auth" is not registered`. A router carrying more aliases than the parameter names still passes.

  The tightening rejects three shapes that used to compile. None is a runtime behaviour change; each was already broken at `mount()` or was never satisfiable.

  - A registrar annotated `Router<'auth'>` is no longer assignable to `RouteRegistration`, the type of `createApp({ routes })`. An entry registrar takes `Router` and registers the aliases itself, capturing what `aliasMiddleware()` returns; a registrar that reads an alias is a function the entry one calls.
  - `Router<string>` is not a valid spelling of "any aliases". It asks for a router carrying every possible alias, which nothing satisfies. Write `Router`, that is `Router<never>`.
  - A `group()` callback cannot annotate aliases the outer router lacks: `router.middleware('auth').group((inner: Router<'auth' | 'guest'>) => …)` on a `Router<'auth'>` is rejected, because the callback reads a name the router never registered.

  One hole stays open. An inline `registrarNeedingAuth(new Router())` still compiles, because `M` has nothing to fix it and is inferred from the parameter. Only a router whose `M` is already settled, by a variable annotation or by an `aliasMiddleware()` chain, is checked.

- d375f0f: Honour `runOnOneServer()` and `preventOverlapping(expiresAt)`, and run due tasks concurrently

  Both builder calls were accepted and stored, and nothing read them: a task
  marked `runOnOneServer()` ran on every server, and a hung run under
  `preventOverlapping()` blocked its successors forever whatever expiry was
  passed.

  - `preventOverlapping(expiresAt)`: the in-memory guard now expires after
    `expiresAt` milliseconds, and a run that outlived it cannot clear the guard
    of the run that replaced it. A `when()` / `skip()` that rejects releases the
    guard rather than pinning the task.
  - `runOnOneServer()`: `createScheduler({ lock })` takes a `SchedulerLock`
    (`acquire(key, ttlSeconds)`, `release(key)`). It defaults to
    `MemorySchedulerLock`, which holds for one process; the first such task on
    the default lock warns once, naming `createScheduler({ lock })` and
    `RedisSchedulerLock` (`@guren/core/redis`) for a multi-server deploy. The
    claim is per task per minute and stays held for an hour, so a server whose
    clock reaches the minute later does not re-run it. A task with no `.name()`,
    or an empty one, is refused when it is registered and again at `start()` --
    there is nothing to key the claim on. `createScheduler({ lockPrefix })` namespaces the
    keys for two apps sharing one store.
  - A lock that rejects is reported as a lock failure rather than a task failure,
    and the task does not run.
  - `runDueTasks()` runs the due tasks concurrently. Awaited one by one, a slow
    task pushed the rest past their minute, where the once-per-minute tick
    dropped them. Each task's own overlap guard still serialises it with itself.
  - `ScheduledTask.tryRun()` is `run()` resolving to whether the callback ran;
    `run()` still resolves to nothing.
  - `guren schedule:list` shows the two guards in a Flags column and in `--json`;
    `guren schedule:run` reports a task its own guards declined as `Skipped:`,
    and warns that it cannot enforce `runOnOneServer()`.

### Patch Changes

- Updated dependencies [ad3ff15]
- Updated dependencies [edaccc6]
- Updated dependencies [edaccc6]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [edaccc6]
- Updated dependencies [a2f6f3a]
- Updated dependencies [ccd3d8c]
- Updated dependencies [ccd3d8c]
- Updated dependencies [ccd3d8c]
- Updated dependencies [d375f0f]
- Updated dependencies [d375f0f]
- Updated dependencies [fc01a05]
- Updated dependencies [3146839]
- Updated dependencies [292c0e5]
- Updated dependencies [292c0e5]
- Updated dependencies [445e34c]
- Updated dependencies [445e34c]
- Updated dependencies [6848e0e]
- Updated dependencies [d375f0f]
- Updated dependencies [a2f6f3a]
  - @guren/cli@2.22.0
  - @guren/server@2.23.0
  - @guren/orm@2.9.0

## 1.17.0

### Minor Changes

- 30a26e9: Keep an approval notification alive past the response on Workers

  `notifyApprovers` issued the application's `notify` fire-and-forget, which
  reads as "a dead channel must not fail the call it announces" everywhere the
  process outlives the request. On workerd it means something else: a promise the
  request context does not know about is abandoned when that context closes. An
  app whose `notify` posts to Slack or sends mail had the approval record
  persisted and nobody paged — and the warning that says exactly that ("the
  request is recorded and pending, but nobody was told") lives inside the
  abandoned `.catch`, so it never printed either. A human waited on an approval
  nobody was told about, and nothing anywhere said so.

  `notifyApprovers` and `createAgentApprovalContext` now take an optional
  `defer`, and the App MCP endpoint supplies the request's
  `ExecutionContext.waitUntil` — the same one it already hands the audit emitter.

  How a best-effort side channel is invoked now lives in one place both use,
  `keepAlive`: a synchronous throw and a rejection both reach the channel's own
  warner, the `.catch` is attached _before_ deferring (`waitUntil` on a rejecting
  promise raises an unhandled rejection in workerd), and `defer` itself throws
  there once the response has settled. Each of those is wrong in a way tests off
  Workers cannot see, which is why they are one function rather than a comment
  repeated at every site. Off Workers there is no execution context and the
  behaviour is what it was.

  The durable-agents surface (`@guren/plugin-agents`) is unchanged: it builds its
  approval context with no execution context to pass. Whether a Durable Object
  drops an undeferred promise the way a fetch handler does is an open question,
  not one this change judged.

- 64903e6: Keep an agent audit write alive past the response on Workers

  The audit emitter issued its sink fire-and-forget, which reads as "do not fail
  the call this records" everywhere the process outlives the request. On workerd
  it means something else: a promise the request context does not know about is
  abandoned when that context closes. An app whose sink writes to D1 — the only
  durable option there — had a best-effort trail, and the missing rows looked
  exactly like tool calls that never happened, because nothing throws and nothing
  warns.

  `createAuditEmitter` now takes an optional `defer`, and the App MCP endpoint
  supplies the request's `ExecutionContext.waitUntil`, so a slow sink still lands.
  `AgentAuditEmitter` is unchanged — it is a public binding applications
  implement — and the container binding stays the boot-time emitter that a surface
  holding no request (`guren tool:call`) resolves. The event listeners are
  deferred on the same terms. Off Workers there is no execution context and the
  behaviour is what it was.

  The durable-agents surface (`@guren/plugin-agents`) is unchanged: it resolves
  that same boot-time emitter and its pipeline carries no execution context.
  Whether a Durable Object drops an undeferred promise the way a fetch handler
  does is an open question, not one this change judged.

### Patch Changes

- Updated dependencies [30a26e9]
- Updated dependencies [64903e6]
- Updated dependencies [3f5fd64]
- Updated dependencies [b357564]
- Updated dependencies [de4ecc1]
- Updated dependencies [c6717fa]
- Updated dependencies [3a2acde]
  - @guren/server@2.22.0
  - @guren/cli@2.21.0
  - @guren/orm@2.8.0

## 1.16.0

### Minor Changes

- 104b5ea: **Server-side prototype routes and `guren check --prototype` (RFC 0021 Part 2)** — `router.get('/posts', prototype).name('posts.index')` registers a route that answers from the app's fixture module (`createApp({ prototype: () => import('../resources/js/prototype/index.js') })`) until a controller replaces it. The route contract is enforced first, as for an inline handler; a `page()` result renders through the shared-props pipeline with the real resolvers winning over the fixture's, `redirect()` is a 303 to the named route, `errors()` takes the `ValidationException` path, `location()` is an Inertia location visit, and `notFound()` a 404. The boot validates every prototype route (named, answered by the fixture, a loader present) and refuses them in production unless `GUREN_PROTOTYPE_ROUTES=1`, since the fixture's state is shared by every request of the process. `RouteDefinition.prototype` marks them: `guren context` lists a prototype backlog, `guren doctor` reports them as a deploy blocker, agent derivation skips them with a warning, and `guren check --prototype` runs the wiring rules (fixture entries against the route graph, ambiguous paths, `.agent()` on a fixture-backed route, the `createApp()` loader), gating the build script.
- ca9bc47: **`vite --mode prototype` (RFC 0021 Part 1)** — the Guren Vite plugin gains a prototype branch: `import.meta.env.GUREN_PROTOTYPE` is defined as `true` (and as `false` in every other mode, so the client's prototype wiring is statically dead in production), the build takes a generated HTML shell (`.guren/prototype/index.html`, or `resources/js/prototype/index.html` when the project ships one) as its input and emits a static `dist/prototype/` with `index.html`, `404.html` and `_redirects` for SPA fallback, `public/` is copied in, and the dev server answers every document request with the shell. `guren({ prototype: { base, outDir, shell } })` sets the subpath base for a build hosted under one.

### Patch Changes

- Updated dependencies [f8dca72]
- Updated dependencies [a1928a8]
- Updated dependencies [5e8300f]
- Updated dependencies [104b5ea]
- Updated dependencies [ca9bc47]
- Updated dependencies [9dbcab6]
- Updated dependencies [45704c2]
- Updated dependencies [e01b5ff]
- Updated dependencies [3ed49af]
  - @guren/server@2.21.0
  - @guren/cli@2.20.0
  - @guren/orm@2.7.1

## 1.15.0

### Minor Changes

- 52a23b1: `guren add session`: database-backed sessions in one command (RFC 0020 Part 2b)

  A scaffolded app that added authentication kept its sessions in process
  memory. That is correct on one long-lived Bun server and drops every login on
  Cloudflare Workers, Lambda, or Vercel, where requests share no memory — and it
  only reproduces after deploying.

  - **`bunx guren add session`** writes the `sessions` table into `db/schema.ts`
    (per dialect, with an `expires_at` index), generates its migration,
    scaffolds `config/session.ts` and `app/Providers/SessionProvider.ts`, wires
    the provider into `createApp()`, registers `sessions:prune` in
    `src/console.ts`, and appends `SESSION_DRIVER` to `.env.example` and `.env`.
    An existing `sessions` table or session config is left alone, and an app with
    no `db/schema.ts` gets guidance rather than a config it cannot compile.
  - **`guren add auth` (and `make:auth`) runs it**, before generating its own
    migration, so one drizzle-kit run covers users and sessions. `make:auth
--no-session` opts out, and an app that already binds a `session` manager is
    left alone. Without `--install`, `make:auth` writes the files and leaves
    `src/app.ts` and `src/console.ts` for you, as it always has.
  - **`SessionsPruneCommand`** (`sessions:prune`, from `@guren/core`) sweeps
    expired rows through the bound manager; it fails rather than exiting 0 when
    no manager is bound.
  - The scaffolded `.env.example` no longer ships a `SESSION_DRIVER` line that
    nothing read; the blueprint adds it when it adds the config that reads it.
  - `Command.resolveOptional()` (`@guren/server`): `resolve()` for a service a
    command tolerates being absent, so one does not have to reach past its own
    injected container to a process global.

- 68aa3d7: `createSessionManager()`: the `database` session driver (RFC 0020 Part 2a)

  `SessionManager` (RFC 0020 Part 1) ships `memory` and `redis`; the
  database-backed store cannot live in `@guren/server`, which must not depend on
  the ORM. `@guren/core` now closes that:

  - `createSessionManager(config)` builds a `SessionManager` with the `database`
    driver registered, and `declare module '@guren/server'` widens
    `SessionDrivers` so `{ driver: 'database', table: sessions }` type-checks in
    an app's config. The driver takes the app's own drizzle `sessions` table plus
    `DatabaseSessionStore`'s options (`dataMode`), and `pruneExpired()` sweeps it.
  - `registerDatabaseSessionDriver(manager)` adds the driver to a manager built
    elsewhere.
  - Registration is a factory call, never a module side effect, so a bundler that
    drops an unused import cannot drop the driver with it.

  `@guren/server`: an unknown session driver's error now names the drivers that
  _are_ registered, which is what tells a `new SessionManager()` caller that
  `database` comes from `@guren/core`.

- 2894c60: Run the deploy-runtime checks where builds run, not only in `guren doctor` (RFC 0020 Part 0)

  An app that keeps sessions in `MemorySessionStore` works on one Bun server and
  loses every login on Cloudflare Workers, Lambda, or Vercel, where requests share
  no memory. `guren doctor` has reported that, along with a Bun-only
  `ScryptHasher` and filesystem provider discovery, but nothing in the path to a
  deploy ran `doctor`.

  - `guren check` now reports the same three verdicts for an app that declares a
    deploy plugin or the Lambda adapter, as advisory results: they print in the
    report and in `--json`, and `check --ci` and `guren gate` never fail on them,
    because the scan reads constructions rather than intent (a custom
    `SessionStore` passed as `store:` reads as unbacked). Apps with no deploy
    target see nothing new.
  - `cloudflare:build`, `lambda:build`, and `vercel:build` print the failing
    verdicts before the app build, prefixed with the build's label, and go on to
    build. A scan that cannot run says so in one line rather than staying silent.
  - `@guren/cli` exports `analyzeDeployRuntime`, `judgeDeployRuntime`, and
    `checkDeployRuntime`; `@guren/core/internal/deploy-check` exports
    `reportDeployRuntimeHazards`, the helper the three builds share. `doctor`'s
    output is unchanged: it maps the same verdicts onto its checks.

### Patch Changes

- Updated dependencies [52a23b1]
- Updated dependencies [68aa3d7]
- Updated dependencies [2894c60]
- Updated dependencies [65e5a14]
- Updated dependencies [8174e92]
- Updated dependencies [8585eef]
  - @guren/cli@2.18.0
  - @guren/server@2.19.0

## 1.14.0

### Minor Changes

- e94645b: Share the approval-status rule and the audit recorder across agent surfaces

  `toApprovalStatusReport`, `approvalStatusNotFoundMessage` and the
  `ApprovalStatusReport` / `ApprovalStatusOutcome` types move out of
  `@guren/plugin-mcp` and into the framework, so every surface that answers "what
  became of this approval request" answers it the same way — including the part
  that is a _refusal_ to distinguish: an unknown request id and another
  principal's request id produce one message, byte for byte, because any
  difference between them turns the check into a way to enumerate other
  principals' pending actions. The found/not-found distinction stays in the audit
  trail, where the operator can see it.

  `ApprovalStatusReport` also gains **`consumedAt`**, present once an approval has
  been spent (MCP advertises it as an additive output property). "Approved" alone
  does not say whether the one call it permitted has already run, and a caller that
  repeats a spent approval finds no unconsumed match, files a fresh request, pages
  a human again, and performs the action a second time. The field is what lets a
  caller tell "approved, go ahead" from "approved, and already used".

  `createAgentAuditRecorder(options)` is extracted from the invocation pipeline
  and exported alongside it. A surface that reaches the approval store without
  dispatching a tool still has to write a record under the same principal, the
  same `surface`, and the same argument masking; a second copy of that is how one
  surface comes to record a field the other redacts.

  No behavior changes for existing callers. `@guren/plugin-mcp` imports the moved
  helpers and keeps its own MCP schema and tool description.

- 55137f7: Add the agent invocation pipeline and the principal seam (RFC 0017 Part 1)

  The steps that make an agent tool call trustworthy — scope gate, approval gate,
  dispatch, redaction, audit — now live in the framework instead of in the App MCP
  plugin, so every surface that invokes a tool passes the same checks in the same
  order. `app.fetch` on its own only executes the HTTP request; a caller that
  dispatched through it directly would bypass scopes, approvals and the audit
  trail while looking exactly like a gated call.

  - **`createAgentInvocationPipeline(options)`** runs, in order: the scope gate, a
    single **interposition hook**, the approval gate, dispatch, redaction and
    audit. It is protocol-neutral — it knows nothing about MCP — and returns a
    discriminated result an adapter maps onto its own shapes. The hook's position
    is fixed rather than configurable: it sits between scope and approval, because
    the approval gate writes a record and notifies humans, so a meter behind it
    would guard the execution while the amplification happened in front of it.
  - **Fail-closed approvals.** A tool declaring `approval: 'required'` with no
    approval queue configured is refused, nothing is dispatched, and the denial is
    audited. The refusal names the configuration line of the surface that was
    reached, through the new `configureHint` option.
  - **`gateToolCall`, `gatePreflight`, `gateApproval`, `notifyApprovers`** and
    their types are now exported from `@guren/core` (they were internal to
    `@guren/plugin-mcp`).
  - **The principal seam.** A pipeline call made with `handoff: 'seam'` installs
    its principal on the exact `Request` handed to the application, keyed on
    object identity — no header, nothing on the wire to forge, and a copied or
    rebuilt request carries nothing. The auth context consults it before any
    header-based guard, so `requireAuthenticated()`, `Controller.auth` and
    `Gate`/policies all answer for the caller. It is not a token:
    `createBearerTokenMiddleware` and `tokenCan*` judge an `ApiToken`, and there
    is none, so routes behind those still refuse.
  - **CSRF.** A seam-marked request skips verification on the same terms as a
    cookie-less bearer request, and the middleware _asserts_ that premise: a
    seam-marked request carrying any `Cookie` header is refused with 403 whatever
    its method, so the exemption cannot be widened by a bug elsewhere. Issuance of
    the `XSRF-TOKEN` cookie is unchanged.
  - **`AgentSurface` gains `'durable'`**, for agents an application hosts itself.
    Nothing emits it yet; `parseAuditRecord` and `guren tool:log` accept it, so a
    trail written by a later release is readable by this one.

- 59347c1: Let an endpoint declare that it authenticates without cookies, so CSRF does not
  answer in place of its own 401

  `Application.declareCookielessAuthPath(path)` records a path whose principal can
  only come from a bearer token or an authority in front of the app. The CSRF
  middleware reads the registry per request — it is created in
  `AuthServiceProvider.register()`, long before such an endpoint mounts at boot —
  and skips verification for an exact path match. Patterns are deliberately not
  supported, and the registry is a second argument to `createCsrfMiddleware()`
  rather than a `CsrfOptions` field, so it is framework wiring rather than a
  second `exclude` an app can fill in. Apps exempting a path they chose themselves
  still use `csrfOptions.exclude`.

  A declaration naming a path the app already routes is refused with a warning:
  the app's route is registered first and answers there, so honouring it would
  leave a cookie-authenticated handler serving the path with CSRF disarmed while
  the declaring endpoint sat unreachable behind it.

- 20c2bc7: Add `classifyRegistrationScope`, the narrower scope rule for unattended principals

  Agent tool scopes have always had four forms: `tool:<name>`, `tools:read`,
  `tools:*`, and `tools:<prefix>.*`. An API token may hold any of them — someone
  issued it and is watching it.

  A _registration_ is different: it grants an agent that runs unattended, and it
  is written once and then outlived by the route graph. `classifyRegistrationScope`
  is the rule for that narrower case — `tool:<name>` and `tools:read` only, with
  set grants refused by name and with the reason, because an unattended principal
  must not acquire consent to tools that did not exist when a human read the
  config.

  One exported rule rather than two implementations: `guren check` and the agent
  runtime both read it, so a check that passes cannot describe a runtime that
  refuses.

  Also adds `createAgentApprovalContext`, which builds the invocation pipeline's
  approval context — the TTL default, the route's redaction rules, and the
  fire-and-forget notification wrapping — from a surface's own `approvals` option
  and the caller it is answering for. Those three are invariants of an approval
  record rather than of a protocol, so every surface that offers a queue now
  shares one of them instead of restating it.

  Adds `Application.booted()`, which resolves when the boot that is running — or
  has already run — completes. A service provider's `boot` hook runs during the
  application's own boot, so anything it publishes is published while later
  providers are still unbooted; awaiting this first is what turns "published" into
  "usable".

### Patch Changes

- 923a3ee: Guard `/agents/*` with an app-declared authorizer (RFC 0017 Part 2b)

  - **`routing.authorize` in `config/agents.ts`.** An `AgentRouteAuthorizer` is
    called with the request and `{ agent, instance }`; `true` lets the request
    reach the Durable Object, `false` refuses it with 403, and a `Response` is
    returned as it is. `agent` is the Durable Object **binding** name the SDK
    resolved the URL segment to — the path carries that binding kebab-cased, not
    the `config/agents.ts` key. The vocabulary is deliberately thin: RFC 0017 Open
    Question 3 is still open, and a richer surface published now would have to be
    kept.
  - **`routeGuardedAgentRequest(request, env, routing, bindings)`** is the
    workerd-only mount, exported from `@guren/plugin-agents/agent`. It wires the
    authorizer into both of the SDK's pre-dispatch hooks — `onBeforeRequest` and
    `onBeforeConnect` — so a WebSocket upgrade is refused on the same terms as a
    request, and answers `undefined` off the `/agents/` prefix. `bindings` names
    the Durable Object bindings that host registered agents: the SDK routes to
    every binding in `env` with an `idFromName`, so without the list an authorizer
    would open the app's unrelated Durable Objects too. Anything off the list is
    refused with the same 403 before the authorizer is asked.
  - The runtime the plugin publishes now awaits `app.boot()` rather than
    `app.booted()` before dispatching: after a boot that failed in a later
    provider, `booted()` resolved at once into the half-assembled application,
    while `boot()` retries it the way the next request would. With no `routing`
    declared it refuses the whole prefix with one 403 — before the SDK's router,
    whose own 400 for an unknown binding would otherwise let an anonymous caller
    tell bound names from unbound ones — and names the configuration that would
    let callers in. Registering agents reserves `/agents/*` for the router: an
    app's own routes under that prefix become unreachable.
  - `AGENTS_CONFIG_FILE` moves into `@guren/core/internal/deploy-build`, so
    `guren check` and the deploy builds read one spelling of the registry path.

- Updated dependencies [e94645b]
- Updated dependencies [55137f7]
- Updated dependencies [923a3ee]
- Updated dependencies [20c2bc7]
- Updated dependencies [7543926]
- Updated dependencies [3ab8169]
- Updated dependencies [05dfef2]
- Updated dependencies [8d54caf]
- Updated dependencies [7fafa9f]
- Updated dependencies [05dfef2]
- Updated dependencies [59347c1]
- Updated dependencies [634bcda]
- Updated dependencies [20c2bc7]
- Updated dependencies [7fe6749]
- Updated dependencies [55137f7]
  - @guren/server@2.17.0
  - @guren/cli@2.16.0

## 1.13.1

### Patch Changes

- 3482012: Stop the Vercel build from shipping the dev `index.html` shell.

  The shell exists so Vite can serve the app in development, and the generated
  `config.json` runs `{ handle: "filesystem" }` ahead of the catch-all to the
  function — so a staged `index.html` answered `/` from the CDN and the app's own
  root route never ran. Cloudflare and Lambda already dropped it, through the
  shared `stageStaticAssets`; this build stages `public/` itself, having no
  `/public/assets` mirror to build (its `config.json` carries a
  `/public/(.*)` rewrite instead), and so never applied the rule.

  The removal moves into `removeShadowingIndex` in `@guren/core`'s internal
  deploy-build helpers, which `stageStaticAssets` now calls too. The rule is
  stated once, for the platform whose layout differs as much as for the two that
  share the staging function — the alternative, a second `rmSync` in the plugin
  with a comment pointing back here, is how the two copies drift. The cost is
  that this ships as a two-package release rather than a one-line plugin patch.

- Updated dependencies [b15c329]
- Updated dependencies [39d4fb2]
- Updated dependencies [ae5006a]
- Updated dependencies [41bc2f4]
- Updated dependencies [ab9ea2e]
- Updated dependencies [480144a]
- Updated dependencies [8afc342]
- Updated dependencies [154d23b]
- Updated dependencies [0030f77]
- Updated dependencies [e135767]
- Updated dependencies [976bd07]
- Updated dependencies [d525672]
- Updated dependencies [8f6ab47]
- Updated dependencies [78f1a51]
- Updated dependencies [526edd1]
- Updated dependencies [78f1a51]
- Updated dependencies [d3f190d]
- Updated dependencies [2b4b542]
- Updated dependencies [fd6110e]
  - @guren/server@2.16.0
  - @guren/cli@2.15.0
  - @guren/orm@2.6.3

## 1.13.0

### Minor Changes

- 0346aeb: Mirror the new agent dispatch subpath as `@guren/core/agent`.

  `export * from '@guren/server/agent'`, not an allowlist like `./lambda` and `./redis`: the server entry is already the curated one — it exists to be small and to stay free of the application graph — so restating its names here would give one surface two definitions to keep in sync.

  This needs its own release even though core's `@guren/server` range already admits the version that adds the subpath: a caret range delivers a newer dependency, it does not add an export to `@guren/core`'s own `exports` map. Without a core release, `import { buildToolRequest } from '@guren/core/agent'` resolves to nothing in an installed app.

- 0a5dd3c: Export `DEFAULT_DELIVERY_ROUTE_NAME` from `@guren/core`.

  The delivery route's default name is a cross-package contract: `guren check`'s
  attachments rules judge, from another package, whether the name the delivery
  route registers under is claimed by more than one route. That rule kept its own
  copy of `'attachments.show'`, which would not have failed loudly if the
  framework's default moved — it would have stopped matching the route that was
  actually registered and reported a genuine collision as fine. The check now
  imports the constant instead of restating it.

- 39db410: Export the attachments object-key prefix as `ATTACHMENT_OBJECT_PREFIX` instead of restating the literal at every site that builds a storage key.

  The attachments engine spelled `attachments/` out at six independent sites: the original's key, a variant's key, the HEIC-conversion rewrite, both `deleteDirectory` purges, and the prune sweep's `directories()` listing. That layout is not private to the engine, which is why the duplication matters more than duplication usually does. `guren check`'s attachments rules judge, from `@guren/cli`, whether uploaded bytes land somewhere the app serves statically, and the ones that reach the objects themselves have to name the same `<disk root>/attachments`. Nothing makes the two agree, and the way they come apart is silent: if the layout ever moved (a shard level, a rename), the rule over there would not fail loudly, it would stop matching, answer "not reachable", and report an exposed app as safe. A build-failing security rule failing _open_, with nothing going red anywhere.

  `ATTACHMENT_OBJECT_PREFIX` is exported from `@guren/core` so that rule can import the layout rather than restate it, and the engine now builds every key from it. Two tests keep the single source structural: the constant must stay reachable through core's barrel — an allowlist for these names, not `export *`, so a name missing from it is unreachable however it is exported below — and the engine's source may not re-hardcode the prefix. That second one is a source-level check on purpose: nothing at runtime distinguishes a key built from the constant from one built from a re-typed literal.

  No behaviour changes; the keys are byte-identical.

- 691f12a: Add the App MCP build opt-in to `@guren/core/internal/deploy-build`: `appUsesMcpPlugin()` and `stubbableDevOnlyModules()`, plus the `MCP_PLUGIN_PACKAGE` and `MCP_TRANSPORT_SPECIFIER` constants they are stated in terms of.

  The deploy plugins stub every entry of `DEV_ONLY_MODULES`, and one of those entries is the transport `@guren/plugin-mcp` dynamically imports — so an app that installed the plugin deployed an App MCP endpoint that could never load (RFC 0016 §7). The new functions are the policy layer: declaring `@guren/plugin-mcp` under `dependencies` is the opt-in, and the transport entry is then the one thing dropped from the stub set. The Dev MCP's `McpServer`, `@guren/cli`, `bun:sqlite` and `vite` stay stubbed for every app.

  A minor rather than a patch: `internal/deploy-build` is a published subpath of `@guren/core`, so these are new exports on a shipped surface, and a caret range does not deliver an export the installed package does not have. `DEV_ONLY_MODULES` itself is unchanged.

- a6e3a1f: Reject app-relative signed URLs that begin with an authority, and widen the agent audit sink's default redaction vocabulary.

  `signUrl` / `verifySignedUrl` canonicalize to `pathname + search`, which is what makes a signature host-portable (RFC 0015 §2, T6) — and what made the canonical form non-injective over its own input. `//host/path` and `/\host/path` both begin with `/`, so both took the app-relative branch, and the WHATWG parser folded the first segment into the URL's _authority_, which the canonical form then dropped. The consequences ran in both directions: `verifySignedUrl('//evil.example' + signed)` returned `true` against a signature that never covered `evil.example`, and `signUrl('//evil.example/a.pdf')` returned `/a.pdf?signature=…`, silently discarding the host the caller asked to sign. `parseUrl` now holds app-relative input to the invariant that makes the canonical form usable at all: `pathname + search`, which is both what gets signed and what gets returned, has to mean the same thing when it is parsed again. That fails in two directions, so the guard is one check. Reading in, an authority the parser folds out of a `/`-leading value is covered by no signature. Writing out, a value whose _normalized_ pathname begins with `//` (`/.//host/a`) parses onto the placeholder origin but serializes to a string that does not, so `signUrl` would hand back a URL its own verifier rejects. Both now throw a `TypeError`; `verifySignedUrl` reports that as a failed verification, as it already does for any malformed input. Paths that merely contain a doubled slash (`/a//b/c`) or whose first segment looks host-like (`/evil.example/a.pdf`) are unaffected.

  The check compares the _parsed_ origin rather than matching a prefix. Which spellings fold into an authority is the URL parser's rule to change, not the framework's — a list of prefixes would go stale in silence, which is the failure mode a signature check can least afford.

  Not reachable through the attachment delivery route this primitive was written for: `registerAttachmentRoutes` registers `${prefix}/:id/:filename`, and no `//`-leading path matches it, so a request that reaches the handler always carried a fully signed three-segment path. `signUrl` and `verifySignedUrl` are public exports, though, and an app calling them directly had no such route shape protecting it. RFC 0015's T12 row is amended in place with the injectivity requirement; §3 and T5 are amended separately to record that R2 deliberately does not forward the presign response-overrides, which the RFC text still described it as doing.

  `redactAgentArguments` gains `privatekey`, `pwd` and `jwt` as default sensitive-key fragments — spellings that share no fragment with `secret`, `password` or `token` and so were carried into audit records in the clear. A bare `otp` is deliberately _not_ added: at three characters it is a substring of ordinary argument names (`slotProvider`, `notPublic`), and over-masking is the safe direction for a fragment that mostly hits credentials, not for one that mostly hits everything else.

### Patch Changes

- bf4020f: Carry the static-document download policy onto Cloudflare Workers and Vercel.

  Files a browser renders as a document — `.html`, `.htm`, `.svg`, `.xhtml`,
  `.xml` — are served from `public/` with `Content-Disposition: attachment` and
  `X-Content-Type-Options: nosniff`, so navigating straight to one downloads it
  instead of running its script on the app's origin. On both of these deploy
  targets the platform answers for `public/` before the app runs, so the
  framework's guard never saw those requests: the same app downloaded an SVG
  locally and rendered it inline in production.

  Each plugin now declares the policy to its platform at build time, keyed on
  file extension because the platform, not the app, computes the content type.
  The Cloudflare build writes a `_headers` file into the staged asset directory,
  keeping and going ahead of any `_headers` the app ships under `public/`. The
  Vercel build adds the rule to the generated `config.json` after
  `handle: "hit"`, which confines it to files the CDN answered — in the initial
  phase it would also have forced a download on a path the function serves, such
  as a dynamic `/sitemap.xml`.

  Cloudflare's `_headers` also names any staged document whose extension is not
  already lowercase, as an exact rule. The platform compiles a pattern
  case-sensitively while `getMimeType` lowercases before its lookup, so `/*.svg`
  alone would leave `logo.SVG` inline there while the framework's own mounts
  download it. Enumerating the case variants is not possible — one splat per
  rule — but on this platform the asset set is closed at build time, so naming
  the offenders exactly is complete, and an app spelling its extensions the
  ordinary way gets no extra rules. The build now also warns when merging with an
  app's own `_headers` crosses the 100 rules the platform reads, since it stops
  there rather than reporting the rest.

  The Cloudflare scaffold additionally sets `"html_handling": "none"` on the
  `assets` binding. Under the platform default a staged `page.html` is served at
  `/page` and `/page.html` merely redirects there, which both leaves the `.html`
  rule landing on the redirect rather than the document and lets a file under
  `public/` shadow an app route of the same name. An app that names another
  `html_handling` itself is left alone; an existing `wrangler.jsonc` with no
  value is named in the build's upgrade warning.

  `inlineDocuments` does not reach either plugin — they read a built directory,
  not the app's route configuration. The deployment guides say so and describe
  how to undo the platform-side rules after a build.

- Updated dependencies [09c56ce]
- Updated dependencies [e4b1ba4]
- Updated dependencies [1fbbb04]
- Updated dependencies [0346aeb]
- Updated dependencies [0346aeb]
- Updated dependencies [c9947b9]
- Updated dependencies [0a5dd3c]
- Updated dependencies [8c15984]
- Updated dependencies [2baf014]
- Updated dependencies [1eb4303]
- Updated dependencies [58f2835]
- Updated dependencies [cfef2ad]
- Updated dependencies [7bcd5d6]
- Updated dependencies [202cd67]
- Updated dependencies [a6e3a1f]
- Updated dependencies [4831473]
- Updated dependencies [1414267]
- Updated dependencies [202cd67]
- Updated dependencies [0076c39]
- Updated dependencies [29c4887]
- Updated dependencies [7e4aed6]
  - @guren/cli@2.14.0
  - @guren/server@2.15.0
  - @guren/orm@2.6.2

## 1.12.0

### Minor Changes

- 327b4b5: Derive agent tools from route contracts (RFC 0016 PR-1b).

  - `deriveAgentTools(definitions)` turns the route definitions a router hands out into MCP-shaped tools: name, description, input/output JSON Schema (2020-12), annotation hints, authorization, approval and redaction. Only routes that declare `.agent()` _and_ carry a name become tools; everything else about a tool derives from contracts the route already has, so a tool cannot advertise a schema the endpoint does not validate.
  - Input merges `params` + `query` + `body` into one object schema, supplements path parameters the `params` schema omits as required strings, and nests a non-object `body` under a `body` key. Path parameters are required whatever describes them — a schema declaring one optional gives its _type_, not permission to omit it from a URL. Nothing throws: a key collision is reported as a warning and resolved deterministically in the body's favour, so the runtime derivation stays total (the static check fails the build instead).
  - Annotation defaults follow the MCP spec: GET/QUERY are `readOnlyHint`, read-only tools are non-destructive, GET/QUERY/PUT/DELETE are idempotent. Explicit metadata always wins.
  - Authorization is emitted only when the route's stamped capabilities make it unambiguous — one ability checked with `mode: 'all'`, or a resource check that resolves its ability from the built-in verb map. Anything else is omitted rather than guessed.
  - A route's `resource` hint is carried only when the route declares no `output` schema — declared, not merely renderable, so an `output` the walker cannot express still outranks the hint rather than letting an unvalidated claim describe the response.
  - The Hono path lexer is now shared too (`@guren/server/internal/route-path`, re-exported by `@guren/core/internal/route-path`). `@guren/openapi` had its own copy that dropped a trailing `*` while lexing, so `/files/:name*` named the parameter `name` there and `name*` — what Hono registers — everywhere else. Its documents are byte-identical: OpenAPI path templates are RFC 6570 URI templates where `{name*}` means "explode", so the asterisk is now stripped where the document renders instead of where the path is read.
  - The Zod → JSON Schema walker moved from `packages/core/src/internal/` to `packages/server/src/internal/`, with `@guren/core/internal/zod-compat` and `@guren/core/internal/zod-json-schema` kept as re-exports. `@guren/core` builds after `@guren/server`, so the walker had to move down to the package the derivation and the OpenAPI generator can both import. No consumer's import specifier changes.

- 1161036: Add the `@guren/core/internal/zod-json-schema` entry point: the one Zod 4 → JSON
  Schema 2020-12 walker, promoted out of `@guren/openapi` so every surface that
  describes an application's contracts to something outside the process derives
  the same schema. It now carries Zod's checks into JSON Schema constraints —
  string `minLength`/`maxLength`/`pattern`/`format` (`email`, `uri`, `uuid`,
  `date-time`, `date`, `duration`, `hostname`, `ipv4`, `ipv6`), number
  `minimum`/`maximum`/`exclusiveMinimum`/`exclusiveMaximum`/`multipleOf`, and
  array `minItems`/`maxItems` — where before it dropped them. An integer-formatted
  number (`z.int()`, `z.int32()`, `z.uint32()`) now renders as `type: "integer"`
  rather than `type: "number"`, and a surplus `pattern` or `multipleOf` that one
  keyword cannot hold is conjoined under `allOf` rather than dropped.

  `internal/zod-compat` gains `schemaChecks()` and `schemaFormat()`, the two reads
  that made this possible: zod stores refinements in a heterogeneous `_def.checks`
  array, and records a format either on the node (`z.email()`) or as a check
  (`z.string().email()`).

  Internal by `contributing/api-stability.md` — no stability guarantee.

### Patch Changes

- Updated dependencies [8f43757]
- Updated dependencies [e72244a]
- Updated dependencies [0cf0260]
- Updated dependencies [a3a96ae]
- Updated dependencies [8f43757]
- Updated dependencies [e72244a]
- Updated dependencies [327b4b5]
- Updated dependencies [327b4b5]
- Updated dependencies [ea515ae]
- Updated dependencies [5cbccb0]
- Updated dependencies [51e5d6a]
- Updated dependencies [a9077f4]
- Updated dependencies [ec10be6]
- Updated dependencies [a259c3b]
- Updated dependencies [15f969a]
- Updated dependencies [bc70b7f]
- Updated dependencies [a259c3b]
- Updated dependencies [3b55863]
- Updated dependencies [cfb4a8d]
- Updated dependencies [89aa23f]
- Updated dependencies [1218a8a]
- Updated dependencies [a748a05]
- Updated dependencies [ea515ae]
- Updated dependencies [9e19202]
- Updated dependencies [4335cbc]
  - @guren/server@2.14.0
  - @guren/cli@2.13.0

## 1.11.0

### Minor Changes

- fa7e6c7: Signed attachment delivery route (RFC 0015 Part 2).

  `configureAttachments()` gains a `delivery` option and a widened `disks`
  map (`'public' | 'private' | { visibility, serve }` with
  `serve: 'auto' | 'redirect' | 'proxy' | 'direct'`). With `delivery`
  configured, `attachmentUrl()` and `AttachmentData` URLs for private disks
  become path-relative signed route URLs (HMAC-signed with a keyring derived
  for the `'attachment-delivery'` purpose, expiring after `urlExpiresIn`,
  with per-call `expiresIn` and `disposition` overrides) instead of
  `disk.temporaryUrl()` — closing the v1 gap where "private on the local
  disk" was not actually private and private R2 required `presign`.

  `registerAttachmentRoutes(router)` mounts the route
  (`GET /attachments/:id/:filename`, name `attachments.show`, both
  configurable) from the app's route registrar. It serves by verifying the
  signature (uniform 404 on any failure), loading the row, resolving the
  variant at serve time (not-ready variants fall back to the original), and
  then either 302-redirecting to a per-request presigned URL on disks that
  declare `capabilities.presignedGet` (with `Content-Disposition` /
  `Content-Type` carried via the presign response overrides) or proxying the
  bytes with hardened headers: an inline allowlist (SVG/HTML forced to
  `attachment`), `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: sandbox`, `Referrer-Policy: no-referrer`,
  signed-lifetime-capped `Cache-Control: private`, and an ETag keyed on the
  resolved object with `If-None-Match`/`HEAD` support.

  Additive and opt-in: without `delivery`, nothing changes.

### Patch Changes

- Updated dependencies [0096603]
- Updated dependencies [677b4c8]
- Updated dependencies [36257a7]
- Updated dependencies [f6037db]
  - @guren/cli@2.12.0
  - @guren/server@2.13.0

## 1.10.0

### Minor Changes

- 104c9b6: First-class content rendering (RFC 0014): `Controller.view(component, props)`
  renders a `hono/jsx` component to plain server-rendered HTML — the
  non-hydrating counterpart to `this.inertia()` for public content pages, with
  auto-escaping, native `<title>`/`<meta>`/`<link>` head hoisting, and a loud
  error when a page forgets its Layout (pass `{ doctype: false }` for
  intentional fragments).

  Alongside it: `viteAsset(entry)` resolves Vite asset URLs (dev server in
  development, hashed manifest output in production, throws when neither
  resolves), and new `@guren/core/jsx-runtime` / `@guren/core/jsx-dev-runtime`
  subpaths let View files compile with `/** @jsxImportSource @guren/core */` —
  applications never declare hono themselves. `@guren/server`'s hono floor
  moves to `^4.13.0`, where the component result contract `view()` renders was
  introduced.

### Patch Changes

- 451755c: Build-time Vite manifest injection for serverless targets: `viteAsset()` now
  resolves production entries from `GUREN_VITE_MANIFEST` (the client manifest
  JSON) before reading the filesystem, and all three deploy plugins populate it
  during their build step — Cloudflare Workers and Lambda in their generated
  entry module, Vercel by substituting the read at bundle time. Content pages
  rendered with `Controller.view()` work on deploy targets whose runtime never
  sees `public/assets/manifest.json`.
- Updated dependencies [a19ff6f]
- Updated dependencies [104c9b6]
- Updated dependencies [6fc3156]
- Updated dependencies [d8abe78]
- Updated dependencies [d1b1eb6]
- Updated dependencies [451755c]
  - @guren/cli@2.11.0
  - @guren/server@2.12.0

## 1.9.0

### Minor Changes

- 6832953: Add the attachments layer (RFC 0013, Part 1): `configureAttachments()`, the
  `Attachable` model mixin with `hasOneAttached`/`hasManyAttached`
  declarations typed on the model (collection names, one/many kinds, and
  variant names are compile-time checked), and the
  attach/detach/withAttachments/attachmentUrl/purgeAttachments statics.
  Image uploads pass a three-gate pipeline (byte cap, dependency-free header
  dimension check, full decode) with HEIC rejected by default; variants are
  generated by a Bun-native `Bun.Image` processor resolved via feature
  detection, with a pluggable `ImageProcessor` interface and graceful
  degradation (per-variant status records, URL fallback to the original) on
  runtimes without one.
- 02930f4: Add queued variant generation for attachments (RFC 0013 Part 2):
  `attach(..., { queued: true })` runs only the synchronous gates in the
  request path, stores the original, seeds declared variants as `pending`,
  and dispatches `GenerateVariantsJob` — registered automatically by
  `configureAttachments()`, which now also wires the `queue` option to it. A
  worker runs the deferred full decode (purging lying bytes on
  `image: 'require'` collections), converts HEIC originals where the
  collection opted in, generates the variants, and settles every `pending`
  status record; variant URLs keep falling back to the original until then.
- b637f7e: Add the `attachments:prune` sweeper (RFC 0013 Part 3):
  `AttachmentsPruneCommand` removes attachment rows whose owning record no
  longer exists (resolved through `Model.morphMap`) and, with `--objects`,
  storage prefixes under `attachments/` that no row references. Deletion
  happens only on positive evidence — unverifiable types, failing existence
  queries, and unlistable disks are reported and left untouched — and
  `--dry-run` reports without deleting.
- ca7f360: Let a Resource declare its payload type, so `toJSON()` reports it

  `Resource<T>` now takes an optional second type argument for the payload
  `toArray()` builds:

  ```ts
  export class PostResource extends Resource<PostRecord, PostResourceData> {
    toArray(): PostResourceData {
      return { id: this.resource.id, title: this.resource.title };
    }
  }
  ```

  `toJSON()` returns `PostResourceData` instead of `Record<string, unknown>`,
  which removes the override every scaffolded resource used to carry — a method
  whose only body was `return super.toJSON() as PostResourceData`, a cast nothing
  checked against the `toArray()` right above it.

  The parameter defaults to `ResourceData`, so `Resource<T>` and existing
  overrides keep compiling unchanged. `JsonResource<T>` deliberately stays on the
  default: narrowing it to `T` would reject a subclass whose `toArray()` returns a
  subset, which is a break no minor should carry.

  `TData` describes `toArray()`. `additional()` still takes arbitrary
  `ResourceData` and is spread after the payload, so a colliding key can still
  overwrite a typed field — use it for keys beside the payload, not inside it.

### Patch Changes

- Updated dependencies [b637f7e]
- Updated dependencies [4fd7ca9]
- Updated dependencies [ca7f360]
- Updated dependencies [ca7f360]
  - @guren/cli@2.10.0
  - @guren/server@2.11.0

## 1.8.1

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
- Updated dependencies [7d7ded5]
- Updated dependencies [deaa5c0]
- Updated dependencies [8871c4c]
- Updated dependencies [49f7edb]
- Updated dependencies [c7626e7]
  - @guren/cli@2.9.1
  - @guren/server@2.10.1
  - @guren/orm@2.6.1

## 1.8.0

### Minor Changes

- 2faefea: Export `MigrationRunSummary`, `MigrationStatusEntry`, and `SeederRunSummary` from `@guren/core`.

  `@guren/core` re-exports the ORM through an explicit allowlist rather than `export *`, and these three types were never added to it. Every API that produces them already was: `runSeeders()` resolves a `SeederRunSummary`, and the `PostgresDatabase` / `MySqlDatabase` / `SqliteDatabase` / `AwsDataApiDatabase` handles resolve `MigrationRunSummary` from `migrateDatabase()` and `resetDatabase()`, `SeederRunSummary` from `seedDatabase()`, and `MigrationStatusEntry[]` from `migrationStatus()`. An application that follows the core-first rule — never import from `@guren/server` or `@guren/orm` directly — could call all of them and name none of their return types, so wrapping one in a helper with an explicit signature meant reaching past `@guren/core` for the type.

  `MigrationRunSummary` and `SeederRunSummary` are new, added with the empty-folder reports for `db:migrate` and `db:seed`. `MigrationStatusEntry` has been exported from `@guren/orm` since the unified-migrations release and had the same gap the whole time; it is included here because deriving the allowlist from the ORM's export surface — rather than from the two names that prompted this — is what surfaced it. That diff is now empty: every one of the 71 types `@guren/orm` exports type-checks as an import from `@guren/core`.

  Type-only, additive, no runtime change. `minor` matches how added exports are versioned here, and the bump is the point: a type-only allowlist addition ships no runtime difference, so without a changeset there is no release at all and an application's installed `@guren/core` keeps the old declarations no matter how permissive its version range is.

### Patch Changes

- 4464071: ### Deprecated

  - **Class-based seeder API (`BaseSeeder` / `Seeder`, `SeederRunner`, `createSeederRunner`, `resetCalledSeeders`, and the `SeederClass` / `SeederInterface` / `SeederRunnerOptions` types)** — Write seeders with `defineSeeder` instead. Deprecated in 2.9.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `seeder-class-convention`.

  A seeder class is not itself unsupported. `db:seed` loads seeders through `runSeeders()`, which accepts a `defineSeeder` handler, an exported `seed`/`run`/`Seeder`, or a default export — including an exported class whose prototype has a `run` method, which it constructs and calls as `run({ db })`. That last shape is deliberate: `packages/orm/tests/seeder.test.ts` covers it as "supports class-based seeders with run method".

  What `BaseSeeder` gets wrong is the signature it imposes. Its `run()` is declared to take no parameters, so it hides the one argument a seeder needs. A subclass cannot simply correct that: declaring `run(ctx: SeederContext)` fails to compile against the base (`TS2416: Target signature provides too few arguments. Expected 1 or more, but got 0`). Widening it to an optional `run(ctx?: SeederContext)` does compile, but then the subclass must handle a missing context, and that case is real: `call()`, `callOnce()`, `callMany()` and `callParallel()` construct child seeders and invoke `run()` with no arguments at all, so a parent that received a context cannot pass it down. The result is a seeder that is counted as having run while its context handling is left to chance.

  `SeederRunner` is the orchestration those classes were written for, and no Guren command reaches it. It runs a single seeder per call — a class passed in, a name registered with `register()`, or a name resolved to `<seedersPath>/<Name>.ts` defaulting to `DatabaseSeeder` — constructing it with `new` and invoking `.run()` with no context. `db:seed` does none of that; it runs every seeder in the folder.

  Nothing is removed and no existing call changes its result. This adds `@deprecated` JSDoc naming the replacement, a once-per-process runtime warning from the `BaseSeeder` and `SeederRunner` constructors, and a `seeder-class-convention` entry in the deprecation registry so `bunx guren upgrade --check-only` reports affected files. No codemod ships with it: the migration moves a class body into a handler and has to resolve how each `call()`/`callOnce()` child receives `db`, which is not a mechanical rewrite.

  These exports are re-exported from `@guren/core`, which makes them Stable under `contributing/api-stability.md`, so the deprecation policy's minimum of two minor versions applies before removal. Deprecated in 2.9.0, that permits removal from 2.11.0 onward: `removedIn` targets 3.0.0 on the assumption that 3.0.0 follows 2.11.0, which is also what keeps this removal in the same batch as `local-disk-per-object-visibility`. If 3.0.0 is cut earlier than that, this entry moves to the following major rather than being removed early.

  The sibling `BaseFactory` / `Factory` / `defineFactory` exports live in the same directory and are deliberately untouched — `make:factory` scaffolds `class …Factory extends Factory<typeof Model>`, `Factory` being the `BaseFactory` alias.

- Updated dependencies [14a0b2d]
- Updated dependencies [08203e5]
- Updated dependencies [cdf34f8]
- Updated dependencies [fc22c89]
- Updated dependencies [d7f3034]
- Updated dependencies [5923bfe]
- Updated dependencies [630b908]
- Updated dependencies [6ea8279]
- Updated dependencies [50bdfec]
- Updated dependencies [c8489f9]
- Updated dependencies [6cbb012]
- Updated dependencies [4464071]
- Updated dependencies [8c19ac3]
- Updated dependencies [ec57e11]
- Updated dependencies [4979e05]
- Updated dependencies [a59d0b6]
  - @guren/cli@2.7.0
  - @guren/orm@2.6.0
  - @guren/server@2.9.0

## 1.7.0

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

- 2be4b64: Bind a route parameter by a column other than the primary key

  `bind: { id: Post }` resolves the parameter with `Post.findOrFail(value)`, so a
  `/posts/:slug` route could not use route model binding: the router looked the
  slug up as a primary key and answered 404 for every real post. The only way
  through was an adapter object (`{ findOrFail: (v) => Post.findOrFail(v, 'slug') }`)
  passed to both `bind:` and `this.model()`, which worked by accident of the
  structural type and appeared nowhere in the docs.

  The `bind` option now also accepts a `[Model, column]` tuple. The router calls
  `Post.findOrFail(value, column)` and `this.model(Post)` returns that record, so
  the class-only form and the tuple form read the same in the controller:

  ```ts
  router.get('/posts/:id',   { bind: { id: Post } },              [PostController, 'show'])
  router.get('/posts/:slug', { bind: { slug: [Post, 'slug'] } },  [PostController, 'show'])

  async show() {
    const post = this.model(Post)
  }
  ```

  Router-level `router.bind(param, ...)` accepts the same tuple, and its model
  bindings — class or tuple — now feed `this.model(Post)` too. Values from
  `router.bind()` still arrive as positional arguments after the context, in
  path-parameter order; that is the only channel for a custom resolver function,
  which has no model class to look the record up by. Because `this.model()` is
  keyed by the model class, a route's own `bind` wins whenever both levels would
  write the same class — a same-param override, or two params bound to one
  model. The router-level binding still resolves and still fills its positional
  slot, so a custom resolver's side effects are never skipped.

  Neither channel ever landed on the Hono context: the routing guide told
  readers to use `this.ctx.get('post')`, which has always been `undefined`. The
  English and Japanese guides, the agent harness rules, and the `guren context`
  API digest now describe the two channels that exist, including the one limit
  `router.bind()` has always had — bindings resolve for controller-action routes,
  never for inline handlers, which take Hono's `(ctx, next)`. A router test pins
  each behavior, so the docs cannot drift from the implementation unnoticed
  again.

  `this.model(Post)` is also typed as the model's record now. Its return type
  was read off `findOrFail`, which is generic in `this`, so `ReturnType` widened
  it to the base row (`Record<string, unknown>`) and `post.id` came back
  `unknown` — the docs claimed `PostRecord` all along. The record type now comes
  from the `recordType` marker `defineModel()` sets; anything without a usable
  marker — including an adapter whose `recordType` names something other than a
  record — keeps the previous fallback.

  `BindableModel` and the new `RouteModelBinding` type are exported from
  `@guren/core` for code that builds `bind` maps outside a route call.

### Patch Changes

- Updated dependencies [c0a32ac]
- Updated dependencies [9e1ce65]
- Updated dependencies [7251560]
- Updated dependencies [0fd78a8]
- Updated dependencies [866919c]
- Updated dependencies [32e03dd]
- Updated dependencies [2be4b64]
- Updated dependencies [39b17e7]
  - @guren/cli@2.6.2
  - @guren/orm@2.5.0
  - @guren/server@2.8.0

## 1.6.2

### Patch Changes

- b927659: Stub the database clients a Lambda or Vercel app does not use

  A Postgres app failed to bundle for either platform with
  `Could not resolve "mysql2"` — naming a database its author never chose — and
  `@aws-sdk/client-rds-data` behind it. `@guren/orm` names each dialect's client
  in a _literal_ dynamic import, and a bundler follows those whether or not the
  branch can be taken, so every client the app did not install broke the build.

  Workers could stub all of them, because D1 is the only database there is.
  Here the client the app _does_ use is load-bearing, so the build now reads
  which dialects `config/database.ts` declares and stubs only the rest.
  Detection is a union, never a single answer — an app legitimately pairs
  Postgres with sqlite and picks at runtime — and it fails open: when no
  factory can be read, nothing is stubbed and the build says so. Over-stubbing
  would ship a function that builds clean and cannot reach its own database,
  which is a far worse failure than the loud one this replaces.

  Pass `databaseDialects` to `buildLambdaOutput`/`buildVercelOutput`, or
  `guren lambda:build --database postgres,sqlite`, for an app whose config
  reaches a factory without naming it.

  `buildVercelOutput` is now **async**. It bundled by spawning `bun build`,
  whose CLI has no way to replace a module — no alias flag, no plugin flag — so
  this platform had no stub mechanism at all. It now uses Bun's JS API, which
  takes plugins. Update `scripts/vercel-build.ts` to `await buildVercelOutput({
... })`; the scaffold emits that from now on.

  That missing mechanism was also why a scaffolded app could not be bundled for
  Vercel at all: the disabled MCP endpoint's `import("@guren/cli")` resolves and
  the CLI's own `import("@guren/openapi")` behind it does not. The Vercel build
  now stubs the same dev-only modules Lambda has stubbed since it shipped —
  Vite and the MCP endpoint — which also drops the dev tooling those dragged
  into the function. `bun:sqlite` is deliberately **not** stubbed here: the
  function runs on Vercel's Bun runtime, so sqlite is a working database on this
  platform, unlike on Workers and Lambda.

  Both plugins also pass `throw: false` to `Bun.build`: it rejects with a bare
  "Bundle failed" by default, discarding the one line that matters — the module
  it could not resolve.

  An opt-in `GUREN_TEST_BUNDLE=1` test per platform bundles a Postgres app with
  no other client installed. Each installs the ORM from a tarball rather than a
  local path, because a linked install resolves out into this repository's own
  `node_modules` where every client exists. The assertions are behavioural
  rather than about the stub's text: resolution happens before dead-code
  elimination, so the message a stub throws is not in the output either way.

- 15cfaf5: Stub the unused database clients in the Cloudflare worker bundle

  A scaffolded app switched to D1 could not be deployed. `wrangler deploy`
  failed with `Could not resolve "postgres"` — naming a database its author had
  deliberately not chosen — and then `mysql2/promise` and
  `@aws-sdk/client-rds-data` behind it.

  `@guren/orm` names each dialect's client in a _literal_ dynamic import, and a
  bundler follows those whether or not the branch can be taken. On Workers none
  of them can be: D1 is the only database there is. `cloudflare:build` now
  writes a stub for each and aliases it, the same way it already handles
  `bun:sqlite` and the Vite dev server. Apps that worked around this by
  installing `postgres` and `mysql2` they never used can drop them.

  The clients live in their own `SQL_CLIENT_MODULES` list rather than the
  existing dev-only one, because whether they are dead weight is a property of
  the platform: Lambda and Vercel connect to Postgres through them, and
  stubbing them there would break a working deploy. Each platform's message
  table is now keyed on the modules it actually stubs, so a Workers-only entry
  cannot silently demand a message from a plugin that never renders it.

  Nothing had caught this: no gate ran wrangler over an app that imports the
  ORM, and the one Workers app in this repository carries a leftover `postgres`
  dependency from before it moved to D1, which masked the failure. An opt-in
  `GUREN_TEST_WRANGLER=1` test now bundles such an app with no client
  installed. It installs the ORM from a tarball rather than a local path,
  because a linked install resolves out into this repository's own
  `node_modules` — which is how the first version of the test passed with no
  stubs at all.

- Updated dependencies [b927659]
  - @guren/cli@2.6.1

## 1.6.1

### Patch Changes

- b7b2b09: `where(callback)` and `orWhere(callback)` compose parenthesized condition groups, Laravel's `where(fn ($q) => ...)`.

  Until now `orWhere()` always pushed a top-level OR, so "(title LIKE ? OR excerpt LIKE ?) AND published = true" was inexpressible from application code — any AND filter next to an OR keyword chain (a published flag, tenancy, soft deletes) was silently OR'd away. The callback form collects conditions on a nested builder and folds them into a single group AND-ed with the rest of the query (`orWhere(callback)` ORs the whole group instead). Sequential semantics inside the callback match the top level: `.where(a).where(b).orWhere(c)` reads `(a AND b) OR c`, and callbacks nest. Groups render through the existing Drizzle condition tree, verified against the real sqlite driver alongside SoftDeletes and global scopes.

  The blog starter's `posts.search` action now groups its keyword OR chain this way, so filters added after it apply to every match.

- Updated dependencies [e698600]
- Updated dependencies [4bb4472]
- Updated dependencies [e984c3d]
- Updated dependencies [2291ac0]
- Updated dependencies [44f96d8]
- Updated dependencies [b4295fc]
- Updated dependencies [1379993]
- Updated dependencies [c9d7c38]
- Updated dependencies [5e1bb0d]
- Updated dependencies [7b34556]
- Updated dependencies [1f815fd]
- Updated dependencies [ca3c2a4]
- Updated dependencies [b7b2b09]
  - @guren/cli@2.5.0
  - @guren/orm@2.4.0
  - @guren/server@2.6.0

## 1.6.0

### Minor Changes

- 0e615fc: First-class support for the HTTP QUERY method (RFC 10008)

  QUERY is safe and idempotent like GET but carries a request body like POST — the right verb for search and filter endpoints whose criteria don't fit in a URL.

  - `router.query(path, options, handler)` registers QUERY routes with the same overloads as the other verbs, on the router and inside `middleware(...)` group builders (which also gain the generic `on()` for arbitrary methods).

  ```ts
  router.query(
    "/posts/search",
    {
      name: "posts.search",
      body: z.object({ keywords: z.array(z.string()) }),
    },
    [PostsController, "search"]
  );
  ```

  - `TestApp.query(path, body?)` drives QUERY routes in tests.
  - Codegen picks QUERY routes up automatically; the generated API client sends them with a body (`client.request('posts.search', { body })`).
  - CSRF protection deliberately skips QUERY by default: it is a safe method, and browsers cannot send it without a CORS preflight. Keep QUERY handlers read-only, or opt into protection via the middleware's `methods` option — the generated client keeps sending the XSRF header on same-origin browser requests, so that opt-in works there (cross-origin clients supply their own header, as with every method).
  - `guren audit` checks body validation on QUERY routes without demanding auth middleware on them, matching GET.
  - The OpenAPI generator now allowlists the methods OpenAPI 3.1 can express and skips others (QUERY included) with a warning — previously a QUERY route would silently produce an invalid document. Mounted docs surface those warnings once via `console.warn`.

  Also fixed: `createCorsMiddleware` used to hand Hono an explicit `allowMethods: undefined`, which erased Hono's default and made every preflight answer without an `Access-Control-Allow-Methods` header. Guren now owns the default list (GET, HEAD, PUT, POST, DELETE, PATCH, QUERY).

  Deployment note: Guren's fetch-based adapters (Bun, the Cloudflare Workers and Vercel plugins) do not block QUERY, but verify your platform's ingress accepts the method — CloudFront, which fronts the app in the Lambda plugin's asset setup, does not forward it.

### Patch Changes

- Updated dependencies [9452c71]
- Updated dependencies [684db66]
- Updated dependencies [3e39cc1]
- Updated dependencies [dbd2e64]
- Updated dependencies [0e615fc]
- Updated dependencies [dd9a5df]
  - @guren/server@2.5.0
  - @guren/cli@2.4.0
  - @guren/orm@2.3.0

## 1.5.2

### Patch Changes

- 72bd945: Degrade a corrupt ability list to no abilities instead of every ability

  `DatabaseApiTokenStore` decoded `abilities` with
  `decodeJsonColumn<string[]>(value, [])`, which returns whatever the JSON
  decodes to. A stored `'"*"'` decodes to the _string_ `"*"`, and `tokenCan` then
  runs `String.prototype.includes` on it, so `"*".includes("*")` is true and the
  token is granted every ability — the exact opposite of the deny-by-default the
  file's own comment claimed. `RedisApiTokenStore` had the same collapse, and its
  `JSON.parse` was unguarded besides, so one corrupt record threw on every
  verification of that token rather than degrading.

  Both stores now require an array and keep only its string members. A value that
  is not a list of strings yields no abilities.

- 72bd945: Treat an unparseable expiry as expired, at the point the decision is made

  `new Date(garbage)` is an Invalid Date, and every comparison against one is
  false. So `new Date() > token.expiresAt` and `payload.expiresAt.getTime() <= now`
  both read a corrupt expiry as _not past_, and the record never expired.

  The authoritative checks are `verifyApiToken` and the OAuth state store's expiry
  tests, not any one store's deserialization — a token reaches `verifyApiToken`
  from `MemoryApiTokenStore`, from the database and Redis stores, and from
  application-supplied stores the framework never sees. `createApiToken` could also
  mint an Invalid Date on its own from a non-finite `expiresIn`, with no store
  involved at all. Both now go through a shared predicate in
  `@guren/server/support/expiry`, so the rule holds for every implementation
  including ones written by users.

  Store-level coercion is kept as defense in depth and is now consistent. `toDate`
  promised in its docstring that unparseable values return `null` but passed
  `Date` instances wrapping garbage straight through, which is why `isExpired`
  carried a second NaN check of its own; it now normalizes through one path and
  handles the `bigint` a BIGINT column returns. `toOptionalExpiry` keeps absent
  (`null`, "never expires") and present-but-unparseable distinct, degrading the
  latter to a long-past date rather than to `null`. `RedisApiTokenStore`,
  `RedisOAuthStateStore`, `RedisPasswordResetStore` and
  `RedisEmailVerificationStore` all read their expiry through the same helper —
  the last two still had the original unguarded `new Date(parsed.expiresAt)`.

- b210a53: Collapse the duplicated store expiry rules into a single implementation

  `toDate`, `isExpired` and `toOptionalExpiry` existed twice: once in
  `packages/server/src/support/expiry.ts` for the Redis-backed stores and the
  authoritative `verifyApiToken` / OAuth checks, and once in
  `packages/core/src/store-utils.ts` for the database-backed stores. The copies
  were identical and deliberate — `@guren/core` depends on `@guren/server` and
  not the other way around, so core was unreachable from the server package —
  but two copies of an expiry rule is how the next boundary-case fix lands in
  one backend and silently misses its sibling. That is the failure mode the
  Redis and database stores have already hit once.

  `@guren/server` now exposes the rules on a `@guren/server/support/expiry`
  subpath and `packages/core/src/store-utils.ts` re-exports them, leaving one
  implementation for both backends. The dependency direction already ran
  core → server, so this adds no cycle.

  No behavior change and no public API change: the two implementations were
  byte-identical, and neither package's index exports these — `@guren/core`'s
  index opens with `export * from '@guren/server'`, so a test now pins that they
  stay off the public surface. `decodeJsonColumn` stays in core as a drizzle
  column concern; the Redis stores decode their payloads through
  `redis-values.ts`.

- Updated dependencies [72bd945]
- Updated dependencies [4b2b283]
- Updated dependencies [72bd945]
- Updated dependencies [72bd945]
- Updated dependencies [eebd978]
- Updated dependencies [2a6eef4]
- Updated dependencies [72bd945]
- Updated dependencies [72bd945]
- Updated dependencies [f43684c]
- Updated dependencies [72bd945]
- Updated dependencies [078bc93]
- Updated dependencies [eaafc8b]
- Updated dependencies [e22b10f]
- Updated dependencies [ae79279]
- Updated dependencies [3453540]
- Updated dependencies [e22b10f]
- Updated dependencies [b590b24]
- Updated dependencies [be4fa25]
- Updated dependencies [d7f4cb5]
- Updated dependencies [c84d760]
- Updated dependencies [633c9bc]
- Updated dependencies [72bd945]
- Updated dependencies [2c5886e]
- Updated dependencies [de3298b]
- Updated dependencies [d3da91c]
- Updated dependencies [19f7119]
- Updated dependencies [b210a53]
- Updated dependencies [e87d053]
  - @guren/cli@2.3.0
  - @guren/server@2.3.0
  - @guren/orm@2.2.1

## 1.5.1

### Patch Changes

- 80ef7b1: Persist the OAuth state binding in the shared state stores

  `createOAuthState` recorded the browser binding in the payload, but
  `DatabaseOAuthStateStore` and `RedisOAuthStateStore` neither wrote nor restored
  it. Every bound state came back unbound, and `verifyOAuthState` then accepted
  any browser — so `authorize({ bindTo })` was inert on both shared stores,
  including the database store the docs recommend for production. Only the
  in-process memory store, which the docs tell you not to deploy, carried it.

  Both stores now round-trip `binding`. The database store needs a nullable
  `binding` column on the `oauth_states` table; without it the state cannot be
  persisted at all.

  `bindingMatches` also moves to `secureCompare`, the hex-decoding comparator, to
  match the other stored-hash comparison in the package.

- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [05f6353]
- Updated dependencies [80ef7b1]
- Updated dependencies [ee5a918]
- Updated dependencies [ee5a918]
- Updated dependencies [89adb3f]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
  - @guren/server@2.2.0
  - @guren/cli@2.2.0
  - @guren/orm@2.2.0

## 1.5.0

### Minor Changes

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

- 1bccf80: feat: the schema walkers read the zod 4 API only, and refuse zod 3 loudly

  The TypeScript-type renderer (`guren codegen`, `guren context`) and the OpenAPI
  generator previously walked both Zod majors. The two dialects disagree about
  the meaning of `_def.type` — v3 stores a nested schema there, v4 the type
  name — and that ambiguity is what produced the walker bugs that had to be
  fixed twice. Since every Guren scaffold has always pinned zod 4, the walkers
  now read the v4 layout exclusively.

  A schema authored with the zod v3 API — whether from the old `zod@3` package
  or the `zod/v3` subpath that zod 4 itself ships — is detected (only v3 sets
  `_def.typeName`) and refused with an explicit message instead of being
  rendered wrong or silently dropped: the CLI warns once per process, the
  OpenAPI document records a warning naming the schema's location. The message
  lives in `@guren/core/internal/zod-compat` as `ZOD3_UNSUPPORTED_MESSAGE`, so
  the two surfaces cannot drift apart. Detection runs on every node, not just
  at the walk's entry — a v3 node nested inside a v4 object (which nothing but
  the type system prevents) is refused too, and the OpenAPI request-body
  `required` probe survives the `safeParse` throw such a hybrid produces in
  zod 4 rather than crashing document generation.

  Dropping the v3 dialect also deletes code that was unreachable under v4:
  the `pipeline`, `discriminatedunion`, and `nativeenum` case labels (v4 names
  them `pipe`, `union`, and `enum`), the `effects` and `branded` wrapper names
  (v4 has no such nodes — `.brand()` adds nothing at runtime), and the
  function-shaped `_def.shape` read.

  Two behavior improvements ride along, both in enum handling (`z.nativeEnum`
  produces the same node as `z.enum` in zod 4). Documented values are now read
  from zod's own computed set (`_zod.values`) instead of re-derived from the
  entries object, so what the document lists is what zod parses by
  construction: reverse mappings of a numeric TypeScript enum (`{ A: 0,
'0': 'A' }`) no longer leak into the OpenAPI `enum` list, and the derivation
  has no false positives — a hand-rolled reverse-mapping filter would wrongly
  drop a member whose string value collides with another key (`{ A: 'B',
B: 1 }`). A mixed string/number enum also documents as
  `type: ['string', 'number']` rather than `number`. The `zod/v3` subpath was
  never used by any Guren template, example, or generated app.

### Patch Changes

- fe0c13d: Add a README. `@guren/core` is the package every Guren app imports from, yet
  its npm page was blank. The README covers install, a minimal controller and
  route example, the package's entry points (`/runtime`, `/vite`, `/lambda`,
  `/redis`), and links to the docs site.
- fe0c13d: fix: compute deploy-bundle import specifiers from real paths

  `buildLambdaOutput({ outputDir })` failed with `Bundle failed` whenever the
  output directory was reached through a symlink that changes path depth — on
  macOS `/tmp` is a link to `/private/tmp` and `os.tmpdir()` lives under
  `/var/folders`, a link into `/private/var`, so pointing a build script or CI
  harness at a temp directory hit this immediately.

  The generated `handler.ts` imports the app entrypoint through a relative
  specifier, and `importSpecifier()` computed it from the paths as given while
  the bundler resolves the emitted file from its real path. A depth-changing
  link left the specifier one `..` short. Both arguments now resolve through
  `realpathOfNearestExisting()` first — the same normalization the module's
  deletion guard already applies.

  The default `<root>/.lambda` output and the `lambda:build` command were never
  affected; only programmatic calls passing an explicit `outputDir` were.

- 460e0e2: refactor: share the Zod v3/v4 compatibility primitives between the two schema walkers

  `@guren/cli`'s TypeScript-type renderer and `@guren/openapi`'s schema-object
  renderer each carried their own copy of the knowledge needed to read a Zod
  schema without caring which major produced it: type-name lookup, the `Zod`
  prefix normalization, wrapper unwrapping, pipe-side selection, object-shape
  reading, and enum/literal value extraction. Knowledge added to one never
  reached the other — a Zod 4 array keeps its element in `_def.element` while
  `_def.type` holds the string `'array'`, and reading them in the wrong order
  silently dropped the element type. That single bug had to be found and fixed
  twice, months apart, once per package.

  Those primitives now live in `@guren/core/internal/zod-compat`, a deep-import
  internal module in the same vein as `internal/deploy-build`. Both walkers read
  from it, so a version quirk learned once is known in both places.

  The set of type names that carry exactly one nested schema moves too, as
  `SINGLE_CHILD_WRAPPERS` plus the two partitions each walker needs. The walkers
  had looked like they disagreed here — one held a five-name set, the other a
  twelve-name one — but the CLI simply handled the other seven as explicit
  `switch` cases. They differ in how they partition the vocabulary, not in what
  is in it, so the membership is now stated once.

  The type switches themselves stay where they are: one produces TypeScript type
  strings, the other OpenAPI schema objects. Their leaf vocabularies have
  legitimately diverged (the CLI renders `void`/`any`/`never`, which OpenAPI
  cannot express), and that is a rendering decision rather than version
  knowledge.

  Both `isOptional`s also stay with their callers, but not because each is right
  for its own purpose — the CLI reads one side of a `.pipe()` and the OpenAPI
  walker requires both, and each can be fooled by a pipeline the other handles.
  Deciding omissibility correctly means simulating a parse, which is a separate
  piece of work; the two approximations are now labelled as such where they live.

  Three incidental hardenings come along for the ride. The CLI's inner-schema
  lookup now skips non-object candidates instead of taking the first non-nullish
  one; a nested node with no readable type name renders as `unknown` rather than
  throwing; and two degenerate schemas that used to emit invalid TypeScript now
  render correctly — an empty `z.enum([])` as `never` instead of an empty string,
  and `z.literal(undefined)` as `undefined` rather than being dropped by
  `JSON.stringify`.

- Updated dependencies [55d6a28]
- Updated dependencies [2c944f0]
- Updated dependencies [5c91e8e]
- Updated dependencies [63fd323]
- Updated dependencies [e2c82da]
- Updated dependencies [22f2526]
- Updated dependencies [d7e80fe]
- Updated dependencies
- Updated dependencies [02eb9cd]
- Updated dependencies [396194d]
- Updated dependencies [df90e04]
- Updated dependencies [559cc79]
- Updated dependencies [f5911d4]
- Updated dependencies [ec0233d]
- Updated dependencies [460e0e2]
- Updated dependencies [cda337b]
- Updated dependencies [d9165df]
- Updated dependencies [1bccf80]
  - @guren/cli@2.0.0
  - @guren/orm@2.0.0
  - @guren/server@2.0.0

## 1.4.0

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

- 4b8ed69: Share the deploy plugins' build-time helpers through `@guren/core/internal/deploy-build`

  The Cloudflare, Lambda, and Vercel plugins each carried their own copy of the
  manifest and path helpers, the static-asset staging step, and the SSR manifest
  lookup. Cloudflare and Lambda separately listed the dev-only modules a deployed
  bundle has to stub. That list describes the module graph of any app importing
  `@guren/core`, so keeping it in two places had already let the copies drift.

  Four behaviour fixes fall out of the plugins now sharing one implementation:

  - `buildVercelOutput` gained the output-directory guard it never had. It
    deletes `outputDir` before writing, so pointing it at the project previously
    deleted the source tree.
  - No plugin accepts the filesystem root as `outputDir`. The old check compared
    strings, and `out + sep` is `//` at the root, which no absolute path is
    prefixed by.
  - `buildCloudflareOutput` and `buildVercelOutput` now honour a custom
    `publicDir` when reading the client manifest instead of always looking under
    `<root>/public`. Vercel likewise honours `ssrDir`.
  - `buildVercelOutput` no longer reports `GUREN_INERTIA_SSR_MANIFEST` as
    `.vite/manifest.json` when the SSR build emitted the flat `manifest.json`
    layout instead.

  `buildVercelOutput` now fails when the SSR manifest names a chunk that is not
  on disk, or one that escapes the SSR output directory. It previously wrote the
  entry into the function environment unchecked, so a stale or partial SSR build
  deployed and fell back to client-side rendering at request time. Cloudflare and
  Lambda already treated this as fatal. It also checks the entrypoint exists
  before deleting the previous output — the spawned `bun build` caught a missing
  `src/vercel.ts` too, but only after the last deployable artifact was gone.

  Stubs for the dev-only modules are emitted as throwing functions rather than
  classes. The stubbed names mix constructors (`new Database()`) with plain calls
  (`createServer()`), and only a function reports the intended message under
  both — a class invoked without `new` reports "Class constructor cannot be
  invoked without 'new'" instead.

### Patch Changes

- Updated dependencies [a7aec95]
- Updated dependencies [0dabfaa]
- Updated dependencies [d857bd8]
- Updated dependencies [c8f89d7]
- Updated dependencies [473ac6c]
- Updated dependencies [e5b8688]
- Updated dependencies [f365707]
- Updated dependencies [7d18f07]
- Updated dependencies [27137f9]
- Updated dependencies [f448a0a]
- Updated dependencies [3d67c4b]
- Updated dependencies [aa091f7]
- Updated dependencies [4e8ccc2]
- Updated dependencies [ba3aae4]
- Updated dependencies [704d407]
- Updated dependencies [5c3ba53]
  - @guren/orm@1.3.0
  - @guren/cli@1.6.0
  - @guren/server@1.5.0

## 1.3.0

### Minor Changes

- 88b45c4: Added `DatabaseSessionStore` and `DatabaseOAuthStateStore` (RFC 0003 Part 3) — database-backed stores built on the Guren ORM, next to the existing `DatabaseApiTokenStore`. Both work on any configured connection (SQLite, Postgres, MySQL, Cloudflare D1), which makes them the serverless defaults: sessions no longer require Redis on Lambda/Vercel/Workers (reads are strongly consistent, so login → redirect → read works), and OAuth state survives the authorize redirect landing on a different instance than the callback — the default `MemoryOAuthStateStore` is per-isolate memory and cannot guarantee that.

  Expired rows are treated as missing (and removed, guarded so a concurrently refreshed row survives) on read; expiry checks fail closed — a missing or unparseable `expiresAt` (including postgres.js bigint numeric strings) counts as expired. Both stores expose `deleteExpired()` for scheduled bulk cleanup, mirroring `DatabaseApiTokenStore`. Schema shapes are documented on each class (`sessions`: `id`/`data`/`expiresAt`; `oauth_states`: `stateHash`/`provider`/`redirectTo`/`expiresAt`). Session values must be JSON-serializable (documented on the class).

  Minor behavior fix in `DatabaseApiTokenStore`: a corrupt text-mode `abilities` column now degrades to an empty ability list (deny-by-default) instead of throwing on every verification of the affected token.

- 360d1f4: Added `createD1Database` — the Cloudflare D1 factory (RFC 0003 Part 2), alongside the postgres/mysql/sqlite factories and re-exported from `@guren/core`. It takes a deferred `binding` resolver (`binding: () => getWorkersEnv<Env>().DB` — bindings reach runtime-portable app code via the plugin's write-once holder, populated on the first request) and wires `drizzle-orm/d1` into the ORM adapter. D1 speaks the SQLite dialect, so schemas written for `createSqliteDatabase` port unchanged.

  The operational surface is deliberately different from the other factories: `migrateDatabase()`, `seedDatabase()`, `resetDatabase()`, and `migrationStatus()` throw with guidance instead of executing — wrangler owns the D1 migration lifecycle (`wrangler d1 migrations apply` over the same drizzle-kit-generated SQL files, `migrations_dir` pointing at `db/migrations`). The drizzle-kit SQL format contract (statement-breakpoint separators, filename ordering, idempotent re-apply) is covered by an opt-in end-to-end test against wrangler's local D1 (`GUREN_TEST_WRANGLER=1`).

- 1a6b738: Reduced session write volume (RFC 0003 Part 3): the session middleware no longer persists on every request, which matters anywhere writes are metered (Cloudflare D1's free tier allows 100k row writes/day — previously every page view consumed one).

  - **Empty new sessions are not persisted and issue no cookie.** An anonymous request that never stores anything now costs zero store operations. Sessions (and their cookie) appear the moment anything is stored. Apps that relied on every visitor receiving a session cookie unconditionally will see it appear on first actual session use instead. (With the default auth stack this happens on the first CSRF-protected page, unchanged for now.)
  - **Flash aging only dirties sessions that carried flash data**, instead of marking every loaded session dirty on every request.
  - **New optional `SessionStore.touch(id, ttlSeconds)`** — rolling expiry for unchanged sessions becomes a TTL refresh instead of a full data rewrite. Implemented in `MemorySessionStore`, `RedisSessionStore` (EXPIRE), and `DatabaseSessionStore` (single UPDATE). Stores without `touch` keep the previous full-write fallback, and touching a missing session is a no-op — an expired session is no longer resurrected as an empty row by its stale cookie.

### Patch Changes

- Updated dependencies [5196935]
- Updated dependencies [5196935]
- Updated dependencies [f7186c7]
- Updated dependencies [6ec0cfe]
- Updated dependencies [7a128ed]
- Updated dependencies [c395b27]
- Updated dependencies [0138070]
- Updated dependencies [b49e052]
- Updated dependencies [3d6b5d5]
- Updated dependencies [97aa6c7]
- Updated dependencies [c9095a1]
- Updated dependencies [8d1f495]
- Updated dependencies [0b8ec64]
- Updated dependencies [ac6e4ce]
- Updated dependencies [8beb966]
- Updated dependencies [6cfdb5c]
- Updated dependencies [f7186c7]
- Updated dependencies [88e6d4f]
- Updated dependencies [f7186c7]
- Updated dependencies [f7186c7]
- Updated dependencies [0131222]
- Updated dependencies [10a9bd1]
- Updated dependencies [8d1f495]
- Updated dependencies [360d1f4]
- Updated dependencies [a2c7b8c]
- Updated dependencies [d5d0c5b]
- Updated dependencies [db4450e]
- Updated dependencies [52dbaaf]
- Updated dependencies [7fc5692]
- Updated dependencies [1a6b738]
- Updated dependencies [6905725]
- Updated dependencies [f60c041]
  - @guren/server@1.4.0
  - @guren/cli@1.5.0
  - @guren/orm@1.2.0

## 1.2.0

### Minor Changes

- 0c01602: Accept dot-notation nested relation paths (`with('comments.author')`) in the type signatures of `with()`, `findWith()`, `findWithOrFail()`, and `withPaginate()` — the runtime already supported them. Add `BelongsToRequiredRecord<T>` for belongsTo relations backed by a NOT NULL foreign key, so `relationTypes` can declare the parent as non-nullable (use the `declare` modifier to skip the runtime placeholder).

### Patch Changes

- Updated dependencies [20e7aa4]
- Updated dependencies [60e2859]
- Updated dependencies [0c01602]
- Updated dependencies [df571cf]
- Updated dependencies [a10aa54]
  - @guren/cli@1.4.0
  - @guren/orm@1.1.0

## 1.1.0

### Minor Changes

- 2bbc832: Add `DatabaseApiTokenStore`, a database-backed `ApiTokenStore` built on the Guren ORM. Pass the Drizzle table for your `api_tokens` schema and it plugs into `createApiToken`/`verifyApiToken` and the bearer-token middleware with no custom store code, using the app's configured ORM connection. Includes `deleteExpired()` for scheduled pruning and an `abilitiesMode: 'text'` option for plain-text JSON ability columns (JSON-capable columns are the default). The API tokens guide previously told users to hand-roll this class — it now documents the built-in store and the recommended schema.

### Patch Changes

- Updated dependencies [d7be76a]
- Updated dependencies [9576668]
- Updated dependencies [15b4be0]
- Updated dependencies [6e0efe2]
- Updated dependencies [2f7aae5]
- Updated dependencies [2f7aae5]
- Updated dependencies [494ac11]
- Updated dependencies [7683c66]
- Updated dependencies [b1098cf]
  - @guren/cli@1.2.0
  - @guren/server@1.3.0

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

- ac73182: Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- c2f318d: Align all packages to rc.10.
- e74eab5: fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- dcee3ee: fix(server): use figlet importable-fonts for bundled builds
- b3c9414: feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- 73d311c: Align all packages to rc.9.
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

- da8707f: The release build runs build:create-app so the CLI binary is bundled.
- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- 08ac277: Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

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

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- d8c572a: Fix the project created with the `create-guren-app` command so it can start successfully.
- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- 3add058: Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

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
- Updated dependencies [c2f318d]
- Updated dependencies [e74eab5]
- Updated dependencies [9333048]
- Updated dependencies [dcee3ee]
- Updated dependencies [b3c9414]
- Updated dependencies [73d311c]
- Updated dependencies [7687a0f]
- Updated dependencies [5fbd7e7]
- Updated dependencies [83ca2c2]
- Updated dependencies [38bd637]
- Updated dependencies [d3a0d2c]
- Updated dependencies [379d57e]
- Updated dependencies [c2f318d]
- Updated dependencies [f9e7441]
- Updated dependencies [da8707f]
- Updated dependencies [afe4bfd]
- Updated dependencies [57f6f35]
- Updated dependencies [77049eb]
- Updated dependencies [7fbf1de]
- Updated dependencies [08ac277]
- Updated dependencies [c10691c]
- Updated dependencies [a1fc6ec]
- Updated dependencies [f7de890]
- Updated dependencies [4011200]
- Updated dependencies [d8c572a]
- Updated dependencies [8ee89bb]
- Updated dependencies [3add058]
- Updated dependencies [7f52ba4]
- Updated dependencies [bba40d6]
- Updated dependencies [e0136bd]
- Updated dependencies [a835522]
- Updated dependencies [42c6053]
- Updated dependencies [ac73182]
- Updated dependencies [11e876c]
- Updated dependencies [73d311c]
  - @guren/server@1.0.0
  - @guren/cli@1.0.0
  - @guren/orm@1.0.0

## 1.0.0-rc.26

### Patch Changes

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- Updated dependencies [f7de890]
  - @guren/server@1.0.0-rc.26
  - @guren/orm@1.0.0-rc.27
  - @guren/cli@1.0.0-rc.29

## 1.0.0-rc.25

### Patch Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- Updated dependencies [a1fc6ec]
  - @guren/orm@1.0.0-rc.26
  - @guren/server@1.0.0-rc.25
  - @guren/cli@1.0.0-rc.28

## 1.0.0-rc.24

### Patch Changes

- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- Updated dependencies [c10691c]
  - @guren/server@1.0.0-rc.24
  - @guren/orm@1.0.0-rc.25
  - @guren/cli@1.0.0-rc.27

## 1.0.0-rc.23

### Patch Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- Updated dependencies [d3a0d2c]
  - @guren/server@1.0.0-rc.23
  - @guren/orm@1.0.0-rc.24
  - @guren/cli@1.0.0-rc.26

## 1.0.0-rc.22

### Patch Changes

- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- Updated dependencies [afe4bfd]
- Updated dependencies [7fbf1de]
  - @guren/server@1.0.0-rc.22
  - @guren/orm@1.0.0-rc.23
  - @guren/cli@1.0.0-rc.25

## 1.0.0-rc.21

### Patch Changes

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- Updated dependencies [42c6053]
  - @guren/server@1.0.0-rc.21
  - @guren/orm@1.0.0-rc.22
  - @guren/cli@1.0.0-rc.24

## 1.0.0-rc.20

### Patch Changes

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- Updated dependencies [379d57e]
  - @guren/server@1.0.0-rc.20
  - @guren/orm@1.0.0-rc.21
  - @guren/cli@1.0.0-rc.23

## 1.0.0-rc.19

### Patch Changes

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- Updated dependencies [4011200]
  - @guren/cli@1.0.0-rc.21
  - @guren/orm@1.0.0-rc.20
  - @guren/server@1.0.0-rc.19

## 1.0.0-rc.18

### Patch Changes

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- Updated dependencies [57f6f35]
  - @guren/server@1.0.0-rc.18
  - @guren/orm@1.0.0-rc.19
  - @guren/cli@1.0.0-rc.20

## 1.0.0-rc.17

### Patch Changes

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- Updated dependencies [8ee89bb]
  - @guren/orm@1.0.0-rc.17
  - @guren/cli@1.0.0-rc.19
  - @guren/server@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- Updated dependencies [bba40d6]
  - @guren/orm@1.0.0-rc.15
  - @guren/cli@1.0.0-rc.18
  - @guren/server@1.0.0-rc.16

## 1.0.0-rc.15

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

- Updated dependencies [83ca2c2]
  - @guren/server@1.0.0-rc.15
  - @guren/orm@1.0.0-rc.14
  - @guren/cli@1.0.0-rc.17

## 1.0.0-rc.14

### Patch Changes

- Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- Updated dependencies
  - @guren/server@1.0.0-rc.14
  - @guren/cli@1.0.0-rc.16
  - @guren/orm@1.0.0-rc.13

## 1.0.0-rc.13

### Patch Changes

- feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- Updated dependencies
  - @guren/cli@1.0.0-rc.14
  - @guren/orm@1.0.0-rc.12
  - @guren/server@1.0.0-rc.13

## 1.0.0-rc.12

### Patch Changes

- fix(server): use figlet importable-fonts for bundled builds
- Updated dependencies
  - @guren/server@1.0.0-rc.12
  - @guren/cli@1.0.0-rc.13

## 1.0.0-rc.11

### Patch Changes

- fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- Updated dependencies
  - @guren/server@1.0.0-rc.11
  - @guren/orm@1.0.0-rc.11
  - @guren/cli@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Align all packages to rc.10.
- Updated dependencies
  - @guren/server@1.0.0-rc.10
  - @guren/cli@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Align all packages to rc.9.
- Updated dependencies
  - @guren/server@1.0.0-rc.9
  - @guren/orm@1.0.0-rc.9
  - @guren/cli@1.0.0-rc.9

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

### Patch Changes

- Updated dependencies
  - @guren/server@1.0.0-rc.8
  - @guren/orm@1.0.0-rc.8
  - @guren/cli@1.0.0-rc.8

## 0.2.0-alpha.7

### Patch Changes

- Fix the project created with the `create-guren-app` command so it can start successfully.
- Updated dependencies
  - @guren/cli@0.2.0-alpha.7
  - @guren/orm@0.2.0-alpha.7
  - @guren/server@0.2.0-alpha.7

## 0.2.0-alpha.6

### Minor Changes

- Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- Updated dependencies
  - @guren/cli@0.2.0-alpha.6
  - @guren/orm@0.2.0-alpha.6
  - @guren/server@0.2.0-alpha.6

## 0.1.1-alpha.5

### Patch Changes

- Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- Updated dependencies
  - @guren/cli@0.1.1-alpha.5
  - @guren/orm@0.1.1-alpha.5
  - @guren/server@0.1.1-alpha.5

## 0.1.1-alpha.4

### Patch Changes

- Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- Updated dependencies
  - @guren/cli@0.1.1-alpha.4
  - @guren/orm@0.1.1-alpha.4
  - @guren/server@0.1.1-alpha.4

## 0.1.1-alpha.3

### Patch Changes

- The release build runs build:create-app so the CLI binary is bundled.
- Updated dependencies
  - @guren/cli@0.1.1-alpha.3
  - @guren/orm@0.1.1-alpha.3
  - @guren/server@0.1.1-alpha.3

## 0.1.1-alpha.2

### Patch Changes

- Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- Updated dependencies
  - @guren/cli@0.1.1-alpha.2
  - @guren/orm@0.1.1-alpha.2
  - @guren/server@0.1.1-alpha.2

## 0.1.1-alpha.1

### Patch Changes

- Pinned dependencies to specific versions for consistency across packages
- Updated dependencies
  - @guren/cli@0.1.1-alpha.1
  - @guren/orm@0.1.1-alpha.1
  - @guren/server@0.1.1-alpha.1

## 0.1.1-alpha.0

### Patch Changes

- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- first release
- Updated dependencies [7f52ba4]
- Updated dependencies
  - @guren/server@0.1.1-alpha.0
  - @guren/orm@0.1.1-alpha.0
  - @guren/cli@0.1.1-alpha.0
