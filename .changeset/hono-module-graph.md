---
"@guren/server": patch
---

The server loads fewer Hono modules at start: its own middleware no longer goes through `hono/factory`, which in Hono 5 brings in the handler and validator helpers, and the check of route paths at boot uses the router of a `Hono` instance instead of importing Hono's router entries.
