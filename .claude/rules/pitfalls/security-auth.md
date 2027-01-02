---
paths:
  - "packages/server/src/http/**"
  - "packages/server/src/auth/**"
  - "packages/plugin-mcp/src/**"
  - "packages/plugin-webmcp/src/**"
  - "packages/testing/src/**"
  - "packages/cli/src/dev-mcp/**"
---

# Security defaults and auth ordering

## Security Defaults

- **`X-Testing-User` header is gated behind `GUREN_TESTING` env var.** TestApp sets this automatically. Never trust this header in production.
- **MCP endpoint requires `GUREN_MCP=1` to mount.** Features that expand attack surface (debug endpoints, code generation APIs) must be opt-in, not opt-out. Security protections (CSRF, headers) are the opposite — enabled by default.
- **The dev-endpoint gates read `process.env.NODE_ENV` with no optional chaining, on purpose.** `isMcpEndpointEnabled()` / `isDocsViewerEnabled()` are the only thing standing between a deployed app and these endpoints, and all three deploy plugins settle that branch at bundle time with `--define 'process.env.NODE_ENV="production"'`. A define matches **one exact expression**: `process.env?.NODE_ENV` is a different expression, so adding `?.` silently converts the production gate back into a runtime read — and `plugin-cloudflare`'s own comment explains why that is not equivalent (wrangler `vars` are not guaranteed to reach `process.env` before the module graph evaluates). The `typeof process` check already covers every runtime without `process`; there is no runtime the framework supports where `process` exists and `process.env` does not. A source-level test in `packages/server/tests/{mcp,docs-viewer}/endpoint.test.ts` pins the form, because nothing at runtime can tell the two apart.
- **The MCP endpoint is CSRF-exempt and guards its own access.** MCP clients POST JSON-RPC without ever fetching an `XSRF-TOKEN`, so `createCsrfMiddleware` skips that one path while `isMcpEndpointEnabled()` holds. `createMcpAccessGuard()` replaces it and has to stop **two** classes of caller: browser pages (rejected unless the `Origin` is loopback) and non-browser clients (rejected unless the socket peer is loopback). The second half is not optional — templates bind `0.0.0.0`, `Host` is trivially forged by a non-browser client so it never stands in for the peer, and a client that sends no `Origin` is otherwise indistinguishable from a local agent. The guard also requires a loopback `Host` name (`localhost`, `127.x`, `[::1]`, any port), for a third caller: a DNS-rebound page. Its same-origin GET carries no `Origin` and reaches a loopback peer, but a browser cannot forge `Host`, so the rebound name gives it away. That holds whether or not the app's host authorization is on, which an app may turn off; `guren dev-center` applies the same rule. The guard fronts the MCP endpoint, the Dev Center, the docs viewer and `/_guren/runtime/errors` alike.
- **`createLoopbackGuard()` fails closed: no peer address means deny.** Absent signals used to mean "allow" on both checks, so a caller with no `Origin` on a runtime that reports no peer passed both — the exact shape of a remote `curl` against a host that serves via `app.fetch()` rather than `Application.listen()` (`@guren/plugin-vercel` does this even though Bun is present). The peer must now be *positively* loopback. A loopback `Origin` does **not** satisfy it: `Origin` is a negative filter attesting that a *browser* saw a cross-site request, and every non-browser client sets it with one flag. The escape hatch for genuinely peer-less runtimes is `GUREN_ALLOW_UNVERIFIED_PEER=1` (same `GUREN_*` / `=== '1'` shape as `GUREN_MCP`), and the 403 body names it. Tests that drive these endpoints in-process must pass a fake `{ server: { requestIP } }` env — `Application.listen()` supplies the real one, so `bun run dev` is unaffected.
- **Rate limiting default key uses `server.requestIP()` (Bun only).** Falls back to shared per-route bucket with console warning. Docs tell users to supply custom `keyGenerator` in production.
- **CORS defaults to same-origin** (no `Access-Control-Allow-Origin` header). Users must explicitly set `origin: '*'` if needed.
- **Host authorization is dev-only** in templates (`process.env.NODE_ENV === 'production' ? false : { ... }`).

## Auth Middleware Ordering

- **Auth context resolves its session lazily** (at first guard use, not attach time), so `attachAuthContext()` may sit anywhere in the chain — including before session middleware. The session middleware only has to run before an auth *method* is called.
- **For apps without `options.auth`**, the fallback `attachAuthContext` is attached in the `Application` constructor, so `app.use(requireAuthenticated())` before `boot()` works (#13).
- **With `options.auth`**, `AuthServiceProvider.register()` mounts session middleware and attaches its own auth context as before.
