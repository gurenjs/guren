---
"@guren/server": patch
---

Deploy bundles (Lambda, Vercel, Cloudflare Workers) of an app that never uses Redis no longer contain or load `ioredis`. `createRedisClient` now sits in a chunk of its own, so a bundler drops it with ioredis when nothing calls it; apps that use Redis are unchanged.
