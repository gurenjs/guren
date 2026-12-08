---
"@guren/orm": patch
---

`Model.find(value, key)` and `findOrFail(value, key)` now read at most one row, so a lookup on a column many rows share (route model binding by slug, a lookup by email on an unindexed column) no longer transfers every match.
