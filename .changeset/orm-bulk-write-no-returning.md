---
'@guren/orm': minor
'@guren/core': patch
---

Bulk `update()`, `forceUpdate()` and `delete()` on a query builder take `{ returning: false }`: the statement is sent without `RETURNING` and the call resolves to the number of rows it matched, as the driver reports it, instead of one written row. On a large write this skips sending back and decoding every column of every affected row. Calls without the option resolve as before. Custom adapters opt in by implementing `updateCountAdvanced` and `deleteCountAdvanced`; without them the option throws before writing.

The database session, OAuth state, API token and attachment stores send their deletes and the session TTL refresh without `RETURNING` where the adapter can count rows. `consume()` of the OAuth state store keeps it, since it reads the deleted row.
