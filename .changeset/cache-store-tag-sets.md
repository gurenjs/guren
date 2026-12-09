---
"@guren/server": minor
---

`CacheStore` gains optional set methods (`addToSet`, `removeFromSet`, `drainSet`) and `deleteMatching`. The Redis, file and memory stores implement the set methods, so tagged caches in several processes sharing one store no longer drop each other's keys and leave entries behind after a flush. The memory store implements `deleteMatching`, so `flush()` frees the entries stored with a TTL at once instead of letting them hold `maxSize` slots until they expire.
