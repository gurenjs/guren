---
'@guren/orm': minor
---

Bulk `update()`, `forceUpdate()` and `delete()` on a query builder take `{ returning: false }`: the statement is sent without `RETURNING` and the call resolves to the number of rows it matched, as the driver reports it, instead of one written row. On a large write this skips sending back and decoding every column of every affected row. Calls without the option resolve as before. Custom adapters opt in by implementing `updateCountAdvanced` and `deleteCountAdvanced`; without them the option throws before writing.
