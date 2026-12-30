---
'@guren/orm': minor
---

`createPostgresDatabase({ clientOptions: { prepare: true } })` now sends model and query-builder queries as named prepared statements. Without it each query with a parameter takes two round trips to the server, because drizzle asks for an unnamed statement; with it a connection pays the second trip once per query. The ORM also keeps the statements it builds for reads by simple conditions (`find()`, `where(...)`, `count()`, `paginate()`, eager loads) instead of building them on every call.

The default is unchanged: with `prepare` unset or `false`, queries go out as before. Leave it off behind a pooler that gives each transaction another connection. An app that already passes `prepare: true` starts sending its ORM queries by name with this release. A query with more than 32 parameters, or past 500 distinct queries per client, still goes unnamed, so the server does not collect a statement per length of an IN list.

With `prepare: true`, a migration that changes the type of a column an open connection has read fails one transaction per statement and connection (`cached plan must not change result type`). Queries outside a transaction are retried.
