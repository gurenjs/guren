---
"@guren/server": patch
---

Flushing one tag of a tagged cache now also removes the flushed entries' names from the sets of their other tags, so writing under `['posts', 'user:1']` and flushing only `posts` no longer grows `user:1`'s set with names of deleted entries. Stores without the optional set methods keep their JSON key lists as before. The optional `removeFromSet` store method now takes a list of members, so a flush removes all of its names from another tag's set in one call (one `SREM` per 1,000 names on Redis, one rewrite of the file store's set file).
