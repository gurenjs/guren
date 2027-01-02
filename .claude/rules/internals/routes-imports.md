---
paths:
  - "packages/cli/src/route-registrar.ts"
  - "packages/cli/src/import-resolution.ts"
  - "packages/cli/src/app-surface.ts"
  - "packages/cli/src/route-path-check.ts"
  - "packages/cli/src/routes-check.ts"
  - "packages/cli/src/route-contract-check.ts"
  - "packages/cli/src/http-methods.ts"
  - "packages/cli/src/load-routes.ts"
  - "packages/cli/tests/route-registrar.test.ts"
  - "packages/cli/tests/import-resolution.test.ts"
  - "packages/cli/tests/route-contract-check.test.ts"
  - "packages/cli/tests/http-methods.test.ts"
  - "packages/cli/tests/load-routes.test.ts"
---

# Route registrars, route checks, import resolution

## Files

- `packages/cli/src/route-registrar.ts`: The one rule for what counts as an app's route registrar, and the patch that wires a scaffolded routes file into it (`composeRouteRegistrarCall()`, pure, which `addRouteRegistrarCall()` writes and `plan:scaffold --mount` composes before writing atomically). `load-routes.ts` resolves the same export names at runtime — a scaffolder that picked its own target patches a function the framework never calls, and the routes look wired while mounting nothing
- `packages/cli/src/import-resolution.ts`: The one rule for which file a relative or `@/` import lands on: the source ahead of a stale emitted twin, the six extensions, a directory's `package.json` `main` (after `types`/`typings` for a type-only import; `module` and `exports` are not read, as Bun and TypeScript read neither for a relative import) and then its index, never the directory itself, and a `.d.ts` only for a type-only import. `guren check --arch` and the route-wiring check both resolve through it; a second resolver is how `'../modules/billing'` resolves to a directory no rule matches. `moduleEntryFile()` is a module's entry by that rule (its descriptor, and with its `db/schema` the arch check's module surface), read by descriptor reading, route loading, the console check, `make:command` and `make:feature`; `moduleRoutesEntryFile()` is its `./routes` import, and `MODULE_ENTRY_FILE`/`MODULE_ROUTES_FILE` the names `make:module` writes and every "create this file" hint falls back to
- `packages/cli/src/app-surface.ts`: The one rule for "this app cannot render an Inertia page". Scaffolders that emit a page component or wire into `routes/web.ts` refuse an API-only app through it. Positive evidence only — a scaffolder that guesses blocks commands that would have worked
- `packages/cli/src/route-path-check.ts`: AI agent: route path checks — a `:name*` parameter, which reads as a Hono wildcard but registers a single-segment parameter named literally `name*` (part of `guren check`)
- `packages/cli/src/routes-check.ts`: AI agent: route registrar wiring checks — a `routes/*.ts` its mounting registrar never calls, per scope: the app's entry for the project's `routes/`, the registrar `defineModule({ routes })` names for `modules/<name>/routes/` (part of `guren check`). An unmounted project file that `plan/awaiting-mount.ts` names (written by the scaffold of an approved, unclosed plan whose http step has no verified record at the plan's digest), and that exports the registrar the scaffold names, keeps its key and wording but is advisory, so the gate does not block the steps before the http step mounts it; the plan modules load only once some project file is unmounted, and a plan input wakes the check under `--changed`
- `packages/cli/src/route-contract-check.ts`: AI agent: route contract checks — a `params` schema key or `bind` key naming a parameter its path never declares. Reads *registered* definitions rather than the routes file's AST: the path a route registers is the joined one (group prefixes, `resource()` expansions), and a params schema is usually imported from elsewhere (part of `guren check`). With `guren check`'s introspection (asked for once a route declares a params schema or a binding) it judges `manifest.routes`: keys from the JSON Schema's `properties`, severity from `required`, which `permitsOmission()` must match (`tests/route-introspect.test.ts` pins one route per wrapper), and the routes file's Zod for the same route wherever the rendering is short of the schema; with no Zod there, a shortfall the walker notes is unreadable, never a pass (a key it drops with no note, `z.undefined()` and the like, goes unseen on a route with no joined definition)
- `packages/cli/src/http-methods.ts`: The one HTTP-method classification (`describeMethod`): which verbs are safe, which carry a body. Shared by `guren audit`'s two per-route phases and the agent-route input rule — a second list is how a verb ends up body-carrying in one command and not the other
