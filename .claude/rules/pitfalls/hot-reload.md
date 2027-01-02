---
paths:
  - "packages/server/src/http/Application.ts"
  - "packages/server/src/broadcasting/**"
---

# Hot reload

## Hot Reload

- **On Bun 1.3.x, every `bun --hot` reload stalls for the full `GUREN_BUN_STOP_TIMEOUT_MS` bound (5 s) while a broadcasting WebSocket client is connected.** Once the *server* has closed a WebSocket (`ws.close()` or `ws.terminate()` on a `Bun.serve` socket), `server.stop()` never resolves on 1.3.x, with or without `closeActiveConnections`; a client-initiated close is fine, and Bun 1.4.0 resolves at once (the bug #1046 bounded in one test). A hot reload produces exactly that shape: `createBroadcastManager()` re-runs, its `claimHotDisposable` teardown calls `disconnectAll()` on the previous manager and so server-closes every live socket, then `listen()` awaits `stopActiveBunServer(true)` on the superseded server and runs into the bound. Measured on Linux with one connected client, three reloads per run: 1.3.11 and 1.3.14 took 5113 to 5158 ms per reload and printed `Bun server did not stop within 5000ms`; the same app with no client reloaded in 101 to 147 ms, and 1.4.2 with the client in 87 to 109 ms with no warning. With `GUREN_BUN_STOP_TIMEOUT_MS=200`, the 1.3.14 reload dropped to about 300 ms and nothing was cut short: the sockets are already closed, so there is nothing to drain. So `listen()` now gives the server a `--hot` reload replaces its own silent 250 ms bound (`HOT_RELOAD_STOP_TIMEOUT_MS`, gated on `isHotReloadRuntime()`), and `app.stop()` keeps the default bound and its warning: shortening that one could cut a real drain short on a runtime where `stop()` does resolve. Bun 1.4.0 fixes the hang itself. CI runs no 1.3.x lane (1.3.x is best-effort), so nothing re-checks the 250 ms bound on the runtime it exists for. The harness that measured it is a `bun --hot` app with one `/broadcasting/socket` route, a `/stamp` route reading a watched file, and a driver that connects one client, rewrites that file and polls until the new stamp is served.
