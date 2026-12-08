---
"@guren/server": patch
---

A tagged cache no longer loses keys from its tag list when two writes overlap in one process, so `flush()` deletes every entry stored without a TTL. Entries stored with a TTL are no longer listed: after a flush they are unreachable and expire on their own, and a tagged write stops reading and rewriting a list that grew with every key.
