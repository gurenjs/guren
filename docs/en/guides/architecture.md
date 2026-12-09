# Architecture

Guren is a full-stack MVC framework that brings Laravel's design to TypeScript: Bun runs it, Hono handles HTTP, Drizzle ORM talks to the database, and Inertia.js renders React pages. This page shows how a request travels through an app, then walks through each building block.

## High-Level Flow

An app does two things: it boots once, then answers every request through the same chain.

```mermaid
flowchart LR
  Create["createApp()"]
  Register["providers<br/>register()"]
  Mount["routes<br/>mounted"]
  Boot["providers<br/>boot()"]
  Listen["listen()"]
  Requests["requests<br/>(see below)"]

  Create --> Register --> Mount --> Boot --> Listen --> Requests
```

The building blocks:

1. **Container & Providers**: `ServiceProvider` classes register services into the IoC container during boot.
2. **Routing**: Define routes in `routes/web.ts` with a registrar that receives an app-local `Router`.
3. **Controllers**: Extend the `Controller` base class with dependency injection via `static inject`.
4. **Models**: `defineModel(table)` builds a model class from a Drizzle table.
5. **Views**: Render React components (`resources/js/pages/`) through Inertia.js.

## Request Lifecycle

<!-- interactive: request-lifecycle -->

```mermaid
flowchart LR
  Hono["1. Hono receives<br/>the request"]
  Global["2. Global<br/>middleware"]
  Route["3-4. Route resolved<br/>route middleware<br/>model binding"]
  Ctrl["5-6. Controller,<br/>database via models"]
  Inertia["7. this.inertia()"]
  Client["8. Client<br/>hydrates"]

  Hono --> Global --> Route --> Ctrl --> Inertia --> Client
```

1. Hono receives an HTTP request.
2. Global middleware runs (session, CSRF, rate limiting, etc.).
3. The application router resolves the matching handler and runs route-level middleware.
4. Route model binding resolves any bound parameters.
5. The controller is instantiated with injected dependencies.
6. The controller method executes, using models to access the database.
7. `this.inertia()` hands data to the view and builds the Inertia response.
8. The client hydrates React on the first load; subsequent navigation stays within Inertia-powered SPA transitions.

## Project Layout

```tree
my-app/
├── app/
│   ├── Http/Controllers/   # Controllers
│   └── Models/             # Models built with `defineModel()`
├── bin/                    # `serve.ts` (the server) and `console.ts`
├── config/                 # Application and database configuration
├── db/                     # Schema, migrations, and seeders
├── lang/                   # Translation catalogs
├── resources/js/pages/     # React pages rendered via Inertia
├── routes/                 # Route registrars (`routes/web.ts`)
├── src/                    # Bootstrapping (`src/app.ts`, `src/main.ts`)
└── tests/                  # Tests
```

Generators add directories as you need them: `bunx guren make:provider` creates `app/Providers/`, `make:job` creates `app/Jobs/`, and so on.

## Naming Conventions
- Files that export a single class or type (e.g. controllers, models, HTTP application) use `PascalCase.ts` so the filename mirrors the exported identifier.
- Utility modules that gather functions or helpers use `kebab-case.ts` (for example `dev-assets.ts`, `inertia-assets.ts`) to distinguish them from class-centric modules.
- Each directory sticks to one convention; when you add a new file under `app/Http/Controllers/` or `app/Models/`, prefer PascalCase for new classes, while helper-heavy folders should stay in kebab-case.

## Service Container

The IoC container is the heart of Guren's architecture. It manages service registration, resolution, and dependency injection throughout the application lifecycle.

### Binding Services

```ts
import { ServiceProvider } from '@guren/core'
import { CacheManager } from '@guren/core'

export default class CacheProvider extends ServiceProvider {
  register(): void {
    this.container.singleton('cache', () => {
      return new CacheManager({ driver: 'memory' })
    })
  }

  boot(): void {
    // Runs after all providers have registered
    const cache = this.container.make<CacheManager>('cache')
    cache.initialize()
  }
}
```

### Resolving Services

```ts
// Type-safe resolution
const events = container.make<EventManager>('events')
const cache = container.make<CacheManager>('cache')

// Testing: replace a service with a fake
container.fake('events', mockEventManager)
```

### Facades

Facades provide a static proxy to services resolved from the container. They offer a convenient, expressive syntax without sacrificing testability:

```ts
import { createFacades } from '@guren/core'

const { Cache, Events } = createFacades(app.container)

// Use anywhere without manually resolving from the container
await Cache.get('user:1')
await Cache.put('user:1', userData, 3600)

Events.dispatch(new UserRegistered(user))
```

## Service Providers

All providers extend `ServiceProvider` and implement `register()` and optionally `boot()`:

```ts
import { ServiceProvider } from '@guren/core'

export default class AppServiceProvider extends ServiceProvider {
  register(): void {
    // Bind services into the container
    this.container.singleton('myService', () => new MyService())
  }

  boot(): void {
    // Runs after ALL providers have called register()
    // Safe to resolve other services here
    const db = this.container.make<Database>('db')
  }
}
```

- **`register()`**: Bind services into the container. Do not resolve other services here—they may not be registered yet.
- **`boot()`**: Called after every provider's `register()` has run. Safe to resolve and use other services.

> **Global middleware must be attached in `register()`.** Routes are mounted
> *between* `register()` and `boot()`, and Hono only applies middleware
> registered ahead of the matched route — `app.use()` from `boot()` never runs
> for your routes. Both hooks may be `async` if you need to load resources
> (e.g. translation files) first:
>
> ```ts
> export default class I18nProvider extends ServiceProvider {
>   async register(): Promise<void> {
>     const i18n = createI18n({ locale: 'ja', fallbackLocale: 'en', path: './lang' })
>     await i18n.loadLocales(['en', 'ja'])
>     this.container.instance('i18n', i18n)
>
>     const app = this.container.make<Application>('app')
>     app.use('*', localeMiddleware) // register(), not boot()
>   }
> }
> ```

### Boot failures and retries

Concurrent `app.boot()` calls share one attempt. After a failure, another call retries the failed step and continues, preserving completed boot callbacks, route registrars, route mounting, and dev endpoints. Provider registration and boot hooks that already succeeded are also preserved. `app.booted()` waits for the current attempt when one is running.

A rejected hook may have already changed application state or an external service. Guren does not roll back those effects: make the failing hook safe to retry or clean up its partial work. If that is not possible, release any resources it created and construct a fresh application. Retrying does not rerun a successful callback to apply changed options or new routes; use a fresh application for those changes.

## Routing
`routes/web.ts` exports a registrar and configures an app-local router:

```ts
import { Router, requireAuthenticated } from '@guren/core'
import PostController from '@/app/Http/Controllers/PostController'

export function registerWebRoutes(baseRouter: Router): void {
  const router = baseRouter.aliasMiddleware('auth', requireAuthenticated())
  router.bind('post', Post)

  router.get('/', [PostController, 'index'])
  router.middleware('auth').group((auth) => {
    auth.get('/posts/:post', [PostController, 'show'])
  })
}
```

- Each `Application` owns its own router instance, so tests and multiple apps do not share route state.
- Controllers are referenced with the `[Class, 'method']` tuple.
- Route model binding automatically resolves model instances from route parameters.

## Controllers
Controllers extend `Controller` and support dependency injection via `static inject`. Methods return responses through helpers like `this.inertia()`, `this.json()`, `this.created()`, or `this.noContent()`.

```ts
import { Controller, paginate, type PaginatedPageProps } from '@guren/core'
import { PostResource, type PostResourceData } from '@/app/Http/Resources/PostResource'
import { pages } from '@/.guren/pages.gen'

type PostsIndexProps = PaginatedPageProps<PostResourceData>

export default class PostController extends Controller {
  static inject = ['cache'] as const

  constructor(private cache: CacheManager) {
    super()
  }

  async index() {
    const result = await Post.where('status', 'published').paginate({ page: 1, perPage: 15 })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })

    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    } satisfies PostsIndexProps)
  }

  async store() {
    const data = await this.validateBody(StorePostSchema)
    const post = await Post.create(data)
    return this.created({ post })
  }
}
```

- `this.ctx`: Full Hono context.
- `this.request`: Convenience accessor for the underlying Request.
- `this.inertia(component, props, options)`: Creates an Inertia response.
- `this.validateBody(schema)`: Validates and returns typed request data.
- `await this.input('key')`, `this.query('key')`: Input helpers.

## Models and ORM
Models typically use `defineModel(table)` and connect to Drizzle via the table definition itself. The layer provides a fluent QueryBuilder, scopes, hooks, soft deletes, attribute casting, and mass assignment protection.

```ts
export type PostRecord = typeof posts.$inferSelect

export class Post extends defineModel(posts) {
  static fillable = ['title', 'content', 'status']
  static casts = { metadata: 'json', publishedAt: 'date' }

  static scopes = {
    published: (q: QueryBuilder<PostRecord>) => q.where('status', 'published'),
  }

  static hooks = {
    creating: async (data) => { data.slug = slugify(data.title) },
  }
}
```

- Provides Laravel-style helpers like `Model.all()`, `Model.find(id)`, `Model.findOrFail()`, `Model.first()`, and `Model.create(data)`.
- Fluent QueryBuilder: `Post.where('status', 'published').orderBy('createdAt', 'desc').limit(10).get()`.
- Table inference keeps static helpers strongly typed (e.g. `Post.find()` returns `PostRecord | null`).
- Use a provider such as `DatabaseProvider` (which calls `bootModels()`) to invoke `DrizzleAdapter.configure(db)`, making the adapter available to every model. For joins and other queries the builder cannot express, `Model.newQuery().toDrizzle()` hands the query to Drizzle with the model's scopes applied. The Drizzle database instance itself skips the model entirely.

## Inertia.js and Views
- Place React pages under `resources/js/pages/` and reference them by component name.
- On the first visit the server returns full HTML, with the page's props in a `<script data-page="app" type="application/json">` element. The client bundle Vite builds from `resources/js/app.tsx` reads it and hydrates React.
- Later visits through `<Link>` or `router.visit()` send an `X-Inertia` header and get the same page object back as JSON, so only the page component changes.

## Bootstrapping the Application
`src/main.ts` in a generated project illustrates the boot process:

1. Export a route registrar from `routes/web.ts`.
2. Instantiate the application with providers and routes:
   ```ts
   const app = createApp({
     routes: registerWebRoutes,
     providers: [DatabaseProvider, AuthProvider, EventServiceProvider],
   })
   ```
3. `await app.boot()` to mount routes, run provider register/boot hooks, and prepare middleware.
4. `await app.listen()` to start the HTTP server. It resolves to the address it
   actually bound — `{ port, hostname, url }` — which is not always the port you
   asked for: `port: 0` lets the OS choose, and outside production a busy port
   makes it try the next one. Read the port from the return value rather than
   assuming the requested one:

   ```ts
   const { url, port } = await app.listen({ port: 3333 })
   console.log(`listening on ${url}`) // the port that is actually bound
   ```

   Pass `portFallback: false` (or set `GUREN_STRICT_PORT=1`) to fail fast on
   `EADDRINUSE` instead of moving to another port.

   Both cover the app server's port. The Vite dev server `listen()` starts
   begins at `GUREN_VITE_PORT` (5173 when unset) and moves on by itself, and
   the banner names the port it bound; see [Hot Reloading](./frontend.md#hot-reloading).

`bun run dev` loads this file through `bin/serve.ts` under `bun --hot`, and `bun run start` loads the same file in production.

### Stopping the Server

`await app.stop()` undoes `listen()`. It closes the socket, takes down the
managed Vite dev server that `listen()` started, and detaches the signal
handlers it registered:

```ts
await app.listen({ port: 3333 })
// ...
await app.stop()
```

Stopping waits for in-flight requests to finish. Pass `true` to force them
closed instead:

```ts
await app.stop(true) // don't wait for in-flight requests
```

That wait is bounded, so a request that never finishes cannot hold shutdown
open forever: after 5 seconds `stop()` warns and stops waiting, leaving the
remaining connections to drain on their own. The socket has already stopped
accepting new connections by then. Set `GUREN_BUN_STOP_TIMEOUT_MS` to change
the bound.

A `bun --hot` reload is the exception: the server it replaces gets 250 ms (or
`GUREN_BUN_STOP_TIMEOUT_MS` when that is shorter), and running out is not
reported. That stop is forced, and the reload has already
closed every broadcasting socket, so nothing is left to drain. The short bound
keeps reloads quick on Bun 1.3.x, where `stop()` can hang once a WebSocket has
been closed.

Calling `stop()` when nothing is listening, or calling it twice, does nothing.
A later `listen()` starts cleanly, so you can stop and restart within a single
process:

```ts
await app.listen({ port: 0 })
await app.stop()
await app.listen({ port: 0 }) // a fresh socket
```

`app.address` is `undefined` while stopped, and reports the new address again
after a restart.

Reach for `stop()` when something other than the process lifetime decides how
long the server runs: an app embedded in a larger program, a script that serves
and then exits, or a harness that needs a real socket and has to release it. An
ordinary deployment does not need it, because `listen()` already tears the
server down on `SIGINT`, `SIGTERM`, and process exit — the signals a process
manager or container runtime sends. See [Deployment](./deployment.md) for how
that fits a production run.

## Database Schema
- Drizzle schema definitions live in `db/schema.ts`.
- `config/database.ts` applies pending migrations from `db/migrations` when the app boots, and runs the seeders on boot in development and test.
- Migrations are managed via `bunx guren make:migration` and applied with `bun run db:migrate`.

For a deeper dive into internals, explore the [CLI Reference](./cli.md) and the inline documentation within your generated project.
