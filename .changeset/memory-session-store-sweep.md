---
"@guren/server": patch
---

`MemorySessionStore`, the default session store, now drops expired sessions in bulk at most once a minute when a session is written or refreshed, so a long-running process no longer keeps every abandoned session until it restarts.
