---
"@guren/server": patch
---

Every request passes one framework middleware fewer: the handler that puts the container on the context and the guard for dispatched agent tool calls are one, and the guard no longer creates promises for a request that is no tool call. A minimal app answers about 6% faster on Hono 5, whose `next()` costs more per middleware than Hono 4's.
