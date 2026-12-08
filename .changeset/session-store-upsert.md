---
'@guren/core': patch
---

The `database` session store writes a session with one `INSERT … ON CONFLICT (id) DO UPDATE` on Postgres and SQLite/D1, instead of a read followed by an insert or update, so a request that changes its session costs one database round trip fewer. MySQL, and tables whose `id` is not declared with `.primaryKey()` on the column, keep the previous two-statement write.
