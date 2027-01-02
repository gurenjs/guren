---
paths:
  - "packages/server/src/mvc/prototype.ts"
  - "packages/cli/src/add-prototype.ts"
  - "packages/cli/src/make-feature-prototype.ts"
  - "packages/cli/src/prototype-check.ts"
  - "packages/cli/tests/*prototype*.test.ts"
---

# Prototype mode (RFC 0021)

## Commands

- `bunx guren check --prototype`: Prototype wiring checks only (RFC 0021): fixture entries vs. the route graph, createApp({ prototype }) (exits non-zero on failures)
- `bunx guren make:feature Post --fields "title:string" --prototype`: Prototype-first (RFC 0021): pages, validator, page-data type, fixture entries; no backend. Re-run without the flag to promote (requires `guren add prototype`)
- `bunx guren add prototype`: Prototype mode: fixture module, dev:prototype/build:prototype scripts, client + app wiring (RFC 0021); --remove reverses the wiring

## Files

- `packages/server/src/mvc/prototype.ts`: The `prototype` route handler (RFC 0021 Part 2): a branded object, never a function, so `register()` detects it before contract wrapping and `mount()` resolves it once `.name()` has run. Enforces the route contract like an inline handler, then runs the fixture entry (`createApp({ prototype })`, loaded at boot only when a prototype route exists) with the real shared props over the fixture's. `state()` is per process and shared by every request, which is why `Application` refuses such routes in production without `GUREN_PROTOTYPE_ROUTES=1`. Under `prototype: { load, inProduction: 'skip' }` (RFC 0040 §5, `prototypeLoader()`/`prototypeInProduction()`) a production boot loads no fixture and `Router.mount({ darkPrototypes })` answers each such route `c.notFound()` in place, before its route middleware and contract, so a later overlapping route never takes it; `Application.darkPrototypeRoutes()` lists them (navigation hides an entry linking to one), the manifest carries `prototypeInProduction` on each prototype route, and `guren doctor`'s `prototype-routes` warns rather than fails when every one reads `skip`. `TestApp.fromApp(app, { prototypeFixtures: false })` calls `Application.deferPrototypeFixture()` before boot (the fixture then loads on its first unmarked request, through `PROTOTYPE_FIXTURE_LOADER_BINDING`, one load shared, an entry it lacks failing that request) and marks each request with `PROTOTYPE_FIXTURES_OFF_HEADER`, which the handler, under `GUREN_TESTING` only, answers 501 after the params, query and body contract; `@guren/testing` restates the header name, and `test-app.prototype.test.ts` sends it to a real app
- `packages/cli/src/add-prototype.ts`: `guren add prototype` (RFC 0021 Part 3): the fixture template, the two scripts, the `startInertiaClient({ prototype })` string patch (anchored on `startInertiaClient({`), the `createApp({ prototype })` option through `addCreateAppOption`, the `GUREN_PROTOTYPE` env declaration. `--remove` reverses only what it inserted verbatim, so an edited script or line stays the author's
- `packages/cli/src/make-feature-prototype.ts`: The prototype half of `make:feature` (RFC 0021 Part 3): the page-data type the pages import (`<Entity>Data`, aliased to `<Entity>ResourceData` so the page generators do not fork), the seed and the seven fixture entries appended at the `state: () => ({` and `routes: {` anchors the template ships (a fixture without them gets the blocks printed), and the promotion Resource typed against that same type. The state key is the route variable, not the PascalCase collection
- `packages/cli/src/prototype-check.ts`: AI agent: prototype wiring checks (`guren check --prototype`, RFC 0021 §5) — a `prototype` route with no name or no fixture entry, a fixture entry naming no route, two named routes the client matcher cannot tell apart, `.agent()` on a fixture-backed route, `createApp()` without the loader. Reads the fixture by AST anchored on `definePrototype(`; a spread or computed key is reported as unreadable, never passed. Content-activated, and with `guren check`'s introspection it judges `manifest.routes`, so an entry naming a provider's route is no orphan
