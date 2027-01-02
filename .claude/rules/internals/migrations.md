---
paths:
  - "packages/cli/src/make-migration.ts"
  - "packages/orm/src/migration-guard.ts"
  - "packages/cli/src/drizzle-pins.ts"
  - "packages/cli/src/db-migration-guard.ts"
  - "packages/cli/src/db-migrate.ts"
  - "packages/cli/src/migrations-check.ts"
  - "packages/cli/src/drizzle-specifiers.ts"
  - "packages/orm/tests/*migration*"
  - "packages/cli/tests/make-migration.test.ts"
  - "packages/cli/tests/db-migrate*.test.ts"
  - "packages/cli/tests/migrations-check.test.ts"
  - "packages/cli/tests/drizzle-*.test.ts"
---

# Migrations and drizzle pins

## Files

- `packages/cli/src/make-migration.ts`: `guren make:migration` and the one rule for which drizzle-kit runs: `findAppDrizzleKitBin()`, the copy the app installs (each `node_modules` from the app root up), never `bun x`, which falls through to npm's copy when the app has none. `make:migration`, the scaffolders' `generateSchemaMigration()` and `plan:verify`'s migration check (`resolveAppDrizzleKit()`, which also wants a config) all resolve through it and run it under `bunExecutable()` (which is also what lets a `drizzle.config.json` load). None ever fetches one: with none installed `make:migration` stops with an error naming `bun install`, the scaffolders fall back to a `db:make` hint, and `plan:verify` blocks
- `packages/orm/src/migration-guard.ts`: The destructive-migration guard (RFC 0034), the one rule for what counts: a tokenizer that skips comments, strings, quoted identifiers and `$$` bodies (scanning a body again as SQL), the kinds it reports, the `-- guren:allow-destructive` marker, the widening list read from drizzle-kit's `snapshot.json` pair, and the exemption for a table an earlier pending statement creates. The ORM's boot path (`migrateAndReport()`, `destructiveMigrations: 'warn' \| 'refuse'`), `guren db:migrate` (`db-migration-guard.ts`) and `guren check` (`migrations-check.ts`, the migrations not on `main`) all judge through `judgeMigrations()`; the CLI imports it as `@guren/orm/internal/migration-guard`. The same lexer reads `readCreationStatements()`, the allowlist of what drizzle-kit writes to create tables (any other statement, word or name, a body, text MySQL executes in a comment, a `\r`, readings that disagree, or a piece the migrator's cut at the separator does not read is `undefined`), and `snapshotRecordsCreation()` holds a snapshot to it, which `change:lane`'s migration declaration reads. Fixtures under `packages/orm/tests/fixtures/drizzle-kit-migrations/` are unedited drizzle-kit output
- `packages/cli/src/drizzle-pins.ts`: The one rule keeping `drizzle-orm`/`drizzle-kit` on the copy `@guren/orm` installs. `guren upgrade` applies it to an installed app, `scripts/sync-template-deps.ts` to the scaffold templates — a second rule is how a scaffolded app ends up with two ORM copies in one process
