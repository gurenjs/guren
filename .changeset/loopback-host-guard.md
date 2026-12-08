---
'@guren/server': patch
---

The loopback guard in front of the development endpoints (the MCP endpoint at `/_guren/mcp`, the mounted Dev Center under `/_guren`, the docs viewer at `/_guren/docs` and `/_guren/runtime/errors`) now also requires a loopback `Host` name: `localhost`, `127.0.0.1` (any `127.x`) or `[::1]`, on any port. A page on a DNS name rebound to the machine sends no `Origin` on a same-origin GET and reaches a loopback peer, so before this it could read these routes in an app with host authorization off. Such a request now gets 403, the rule `guren dev-center` already applied. Open these pages at `localhost` or `127.0.0.1`; agent clients configured by `agent:init` already use `localhost`.
