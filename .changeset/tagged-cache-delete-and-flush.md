---
"@guren/server": patch
---

Deleting a tagged key stored without a TTL now removes it from its tags' key lists, so setting and deleting many distinct keys no longer grows those lists until the next flush. A tagged cache's `flush()` no longer drops a key that a concurrent write listed while the flush was running, which used to leave that entry in the store forever.
