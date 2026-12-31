---
"@guren/server": patch
---

A minimal app spends about a third less time per request. The container, the tool call guard, the security headers, the auth context of an app without `auth`, and the expiry of a flashed validation cookie now run in one middleware instead of four. A 2xx response a route returns is sent as it is, where every response used to be rebuilt from a stream.

That rebuild had two visible effects, both gone: `c.text()` reached the client as `application/octet-stream`, and a cookie set with `c.header()` before `c.text()`, `c.json()` or the like was sent twice.

A response kept in a constant is now shared the way plain Hono shares it when it has no body and a 2xx status other than 204 or 205: a middleware that writes to `ctx.res.headers` directly writes to that constant. Return a new `Response`, or write through `ctx.header()`, which copies.
