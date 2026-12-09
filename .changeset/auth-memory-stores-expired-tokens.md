---
"@guren/server": minor
---

`MemoryPasswordResetStore` and `MemoryEmailVerificationStore` now drop expired tokens in bulk at most once a minute when a token is issued, so a long-running process no longer keeps every token nobody redeemed. `MemoryApiTokenStore` gains `deleteExpired()`, matching `DatabaseApiTokenStore`.
