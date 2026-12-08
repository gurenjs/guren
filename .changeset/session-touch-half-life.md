---
"@guren/server": minor
"@guren/core": minor
---

With the `database` session store, a request that leaves the session unchanged no longer updates the row while more than half of `ttlSeconds` remains, so it costs one query instead of two. An idle session now expires between `ttlSeconds / 2` and `ttlSeconds` after its last request, and the cookie's `Max-Age` ends with the row. A store can opt in by implementing the new optional `SessionStore.readEntry()`; stores without it are touched on every request as before.
