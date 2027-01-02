---
paths:
  - "packages/cli/src/add-session.ts"
  - "packages/core/src/session-manager.ts"
  - "packages/server/src/http/middleware/cookie-session-store.ts"
  - "packages/server/src/http/middleware/session-manager.ts"
  - "packages/cli/src/session-config.ts"
  - "packages/cli/src/sessions-check.ts"
  - "packages/cli/src/session-drivers.ts"
  - "packages/core/tests/session-manager.test.ts"
  - "packages/cli/tests/add-session.test.ts"
  - "packages/cli/tests/sessions-check.test.ts"
---

# Sessions

## Commands

- `bunx guren add session`: Database-backed sessions: schema table + migration, config/session.ts (a definition when config/env.ts exists, else with SessionProvider), sessions:prune (RFC 0020; `guren add auth` runs it)

## Files

- `packages/cli/src/add-session.ts`: The `guren add session` blueprint (RFC 0020 §2): the per-dialect `sessions` table, `config/session.ts` (a `defineSessionConfig` definition in an app with `config/env.ts`, otherwise beside `SessionProvider`), the `SESSION_DRIVER` env entry, and `sessions:prune`. `make:auth` runs it before generating its migration, so one drizzle-kit run covers users and sessions — which is why `addSession({ migration: false })` exists
- `packages/core/src/session-manager.ts`: `createSessionManager()` and the `database` session driver (RFC 0020 §1). The one place `SessionDrivers` gains `database`: the store wraps a drizzle table in an ORM `Model`, which `@guren/server` cannot do. Registered by a factory call rather than a module side effect, so a bundler dropping an unused import cannot drop the driver; `packages/core/tests/session-manager.test.ts` pins the augmentation surviving into the bundled `.d.ts`, which nothing else would notice losing
- `packages/server/src/http/middleware/cookie-session-store.ts`: The `cookie` session driver (RFC 0020 §3): the whole session encrypted inside the cookie under the app key, so it needs no table, no Redis and no Workers binding. Implements `SessionStore.inline`, the optional capability the middleware forks on — `read`/`write`/`destroy` are never called, since there is no keyed store behind it. Refuses to encode past 4 KB rather than emitting a cookie the browser drops; a logout cannot revoke a copy the client already has, which is why anything revocable belongs in the database
- `packages/server/src/http/middleware/session-manager.ts`: `SessionManager` and the augmentable `SessionDrivers` registry (RFC 0020 §1): named stores, one default, lazy memoized resolution so a plugin's `registerDriver()` and a Workers binding may both arrive after construction. Bound under the container key `session`; `AuthServiceProvider` builds the session middleware on the first request from `manager.options` + `auth.sessionOptions`, and fails the boot when both name a store. Server ships `memory` and `redis`; `database` is core's to add, since server must not depend on the ORM
- `packages/cli/src/session-config.ts`: Finds a `SessionConfig` in source (RFC 0020): an annotated *or* `satisfies` declarator, or the object a `defineSessionConfig()` resolver returns (RFC 0027 §2), and reads each store's `driver` and the identifier its `table` names. That is all `sessions-check.ts` needs from source: what activates the session rules, which config and export declare a store the manifest reports, and the table verdict for a config the app does not read or whose missing export fails the introspection. Which store is selected is the introspected app's to say (RFC 0026 §5). The anchor is the *type*, never the file name: a cache config keys `stores` and `driver` identically
- `packages/cli/src/sessions-check.ts`: AI agent: session wiring checks (RFC 0020 §2) — a `database` store bound to a table the schema does not export, and a `SessionConfig` no registered provider binds (the config is then never read and sessions stay in process memory — the file existing is not the question). Content-activated: an app with no session config contributes nothing, and introspects nothing. The binding is `session.source` from the manifest (`manager` binds it; `none`, no section, or `auth.sessionOptions.store` means the config is never read; a `session-configured-twice` warning is a fail), and without a manifest `sessions-binding-unverified`, advisory. Each `database` store's table is read by SQL name against the tables the schema declares, keyed as the source reading keys them; a SQL name the reader does not find keeps the source verdict when the source traces the table to a schema export, and is otherwise an advisory warn, never a fail. The source reading of the tables is kept for a config the app does not read and for a run with no manifest, since a missing named export is a link error that fails the introspection
