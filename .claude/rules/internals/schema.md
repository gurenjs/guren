---
paths:
  - "packages/cli/src/schema-parser.ts"
  - "packages/cli/src/schema-runtime.ts"
  - "packages/cli/src/inflect.ts"
  - "packages/cli/src/schema-columns.ts"
  - "packages/cli/src/schema-check.ts"
  - "packages/cli/src/schema-binding.ts"
  - "packages/cli/tests/schema-*.test.ts"
---

# Reading and writing db/schema.ts

## Files

- `packages/cli/src/schema-parser.ts`: Shared Drizzle schema AST parser (tables, columns, FKs, dialect, column options), and the one reading of an app's hand-kept aggregate object (`findSchemaAggregate`, which resolves a key or spread imported from `modules/<name>/db/schema` through `schema-binding.ts`) — `appendTableToSchema()` writes the key, `make:module` gives the module an aggregate and spreads it into the root's (`spreadModuleIntoSchema()`), `guren check` reports a missing one, and a second detection is how the writer and the checker come to disagree about which object is the aggregate
- `packages/cli/src/schema-runtime.ts`: The runtime schema reader (RFC 0030 §6): imports `db/schema.ts` and asks drizzle's `getTableConfig()`, returning the static reader's `SchemaTable` shape for what that reader can only mark opaque (spread columns, helper builders, the columns callback, an extra config built elsewhere). `drizzle-orm` resolves from the schema file's directory with ESM conditions, so the reader and the schema share one module instance. A schema that cannot be imported is a per-file `unreadable` result, and `readSchemaTables()` falls back per table to the static reading with its opaque markers. It executes app code, so `guren check`, the spec views and the scaffolders stay on `parseSchemaTables()`
- `packages/cli/src/inflect.ts`: The one pluralization rule: collection, route slug, schema identifier, and table name for an entity. Every scaffolder and `guren check` derive names through it — a second rule is how the model's import and the schema's export drift apart
- `packages/cli/src/schema-columns.ts`: The per-dialect drizzle column builders keyed by plan column type (`COLUMN_BUILDERS`), `autoIncrementPrimaryKey()`, and the `--fields` mapping `guren add resource` appends through (`buildFieldColumn()`, whose MySQL `text` stays `varchar(255)`). `plan:scaffold` and the resource blueprint both write columns here, so a dialect rule lives once; `tests/blueprints.test.ts` pins the blueprint's tables byte for byte, and a builder changed here must stay one `COLUMN_TYPE_BUILDERS` in `plan/status.ts` accepts for the type, keep `migrationSqlType()` (the SQL type drizzle-kit writes for it, which the migration declaration holds, measured by orm's `creation/` fixtures) true, and keep `COLUMN_RECORD_TYPES` (the record type drizzle gives it, which the plan scaffold maps resource fields by) true
- `packages/cli/src/schema-check.ts`: AI agent: Postgres `timestamptz` schema checks (part of `guren check`)
- `packages/cli/src/schema-binding.ts`: The one rule for "does this identifier name a table the app's schema exports": the `db/schema` specifier shapes, which schema module an import lands on (a module config must not pass on a table the root declares), and the import map. Shared by `configureAttachments()`'s table check and the session store's `database` driver. `attributeManifestTable()` is the same question for a table the introspected app names by SQL name (RFC 0026 §5), with which config it belongs to, for both checks: only a name the reader finds is evidence, since it sees each root's `db/schema.ts` only (not the other files `drizzle.config` lists) and names a `pgTableCreator()` table without its prefix
