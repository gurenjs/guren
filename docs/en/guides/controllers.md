# Controllers

Controllers receive HTTP requests, call models and services, and return responses. They live in `app/Http/Controllers/` and extend the `Controller` base class.

## Your First Controller

Generate a controller with the CLI, then add a couple of methods:

```bash
bunx guren make:controller PostsController
```

```ts
// app/Http/Controllers/PostsController.ts
import { Controller, paginate, type PaginatedPageProps } from '@guren/core'
import { Post } from '@/app/Models/Post'
import { PostResource, type PostResourceData } from '@/app/Http/Resources/PostResource'
import { ListPostsQuerySchema, PostIdParamSchema } from '@/app/Http/Validators/PostValidator'
import { pages } from '@/.guren/pages.gen'

type PostsIndexProps = PaginatedPageProps<PostResourceData>

export default class PostsController extends Controller {
  async index() {
    const { page } = this.validateQuery(ListPostsQuerySchema)
    const result = await Post.paginate({ page, perPage: 10, orderBy: ['id', 'desc'] })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })

    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    } satisfies PostsIndexProps)
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema)
    const post = await Post.findOrFail(id)
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }
}
```

Wire it up in `routes/web.ts`:

```ts
import { Router } from '@guren/core'
import PostsController from '@/app/Http/Controllers/PostsController'

export function registerWebRoutes(router: Router): void {
  router.get('/posts', [PostsController, 'index'])
  router.get('/posts/:id', [PostsController, 'show'])
}
```

That is all it takes. The `[Controller, 'method']` tuple tells Guren which class to instantiate and which method to call for each request.

## Responding to Requests

Controllers provide helpers for every common response type:

```ts
export default class PostsController extends Controller {
  async index() {
    const posts = await Post.all()
    return this.json(posts) // 200 JSON
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema)
    const post = await Post.findOrFail(id)
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() }) // Inertia page
  }

  async store() {
    const data = await this.validateBody(StorePostSchema)
    const post = await Post.create(data)
    return this.created({ post: new PostResource(post).toJSON() }) // 201 JSON
  }

  async update() {
    await Post.update({ id: 1 }, { title: 'Updated' })
    return this.redirect('/posts')       // 302 redirect
  }

  async destroy() {
    await Post.delete({ id: 1 })
    return this.noContent()              // 204 empty
  }
}
```

| Helper | Status | Description |
|--------|--------|-------------|
| `this.json(data)` | 200 | Return JSON |
| `this.inertia(component, props)` | 200 | Render an Inertia page |
| `this.view(component, props)` | 200 | Render a server-rendered HTML page ([Server-Rendered Views](./views.md)) |
| `this.created(data)` | 201 | JSON with 201 status |
| `this.accepted(data)` | 202 | JSON with 202 status |
| `this.redirect(url)` | 302 | HTTP redirect |
| `this.noContent()` | 204 | Empty response |

`this.inertia()` sets the Inertia page `url` to the request path including the query string (e.g. `/posts?page=2`), which is what `usePage().url` returns on the client. Pass the `url` option only when you need to override it.

In an SSR app, `ssr: { enabled: false }` in the same options renders one response on the client only.

`this.json()` takes a `ResponseInit` as its second argument and `this.redirect()` takes `{ status, headers }`, so a response that needs another header or status does not need its own helper. For anything else, `this.ctx` is the Hono context and `this.request` its request: `return this.ctx.newResponse(body, init)` builds the `Response` yourself.

## Reading Input

Controllers parse both JSON and form-encoded bodies automatically:

```ts
async store() {
  // Read a single field
  const title = await this.input('title')

  // Query parameters (synchronous)
  const page = this.query('page', '1')

  // Canonical schema-first body parsing
  const data = await this.validateBody(StorePostSchema)

  // Check if a field exists
  if (await this.has('email')) {
    // ...
  }
}
```

> [!TIP]
> Body-reading methods (`input`, `has`, `validateBody`) are `async` because they parse the request body. The `query` method reads URL parameters and is synchronous.

## Writes in a GET Action

A GET route answers more than page views. A `HEAD` request (uptime monitors, link checkers, crawlers) runs the GET route's action and drops the body, and an Inertia prefetch (`<Link prefetch>`) requests the page when a pointer hovers over the link. A write in such an action, like a view counter or a last-viewed timestamp, then counts requests nobody saw.

Guard the write on the request itself:

```ts
async show() {
  const post = this.model(Post)

  const prefetch = this.request.header('Purpose') === 'prefetch'
  if (this.request.method === 'GET' && !prefetch) {
    await Post.forceUpdate({ id: post.id }, { lastViewedAt: new Date() })
  }

  return this.inertia(pages.posts.Show, { post })
}
```

`this.request.method` reads `HEAD` for a HEAD request, although the action that runs is the GET route's. In a test, a `TestApp`'s `head()` sends one (see [Testing](./testing.md#testapp)).

## Validation

### Route Contracts (Recommended)

When the route declares `params`, `query` or `body` schemas, the framework validates the request before the action runs and answers 422 on failure. The action reads the parsed values instead of validating again:

```ts
// routes/web.ts
router.post('/posts', { name: 'posts.store', body: StorePostSchema }, [PostsController, 'store'])

// app/Http/Controllers/PostsController.ts
export default class PostsController extends Controller {
  async store() {
    const { body } = this.validated('posts.store') // already validated
    const post = await Post.create(body)
    return this.redirect(`/posts/${post.id}`)
  }
}
```

`this.validated(routeName)` returns `{ params, query, body }` as the schemas parsed them, typed from the route contract once `guren codegen` has run. See [Reading Validated Input](./route-contracts.md#reading-validated-input) for the details.

### Zod Schema Helpers

For a route without a contract, use `validateBody`, `validateQuery`, and `validateParams` with Zod schemas directly in your controller. They accept any object with a `safeParse()` method (Zod, Valibot, etc.) and throw a `ValidationException` (422) on failure:

```ts
import { Controller } from '@guren/core'
import { z } from 'zod'
import { Post } from '@/app/Models/Post'
import type { UserRecord } from '@/app/Models/User'

const PostIdParamSchema = z.object({ id: z.coerce.number().int().positive() })
const StorePostSchema = z.object({ title: z.string().min(1), content: z.string().min(10) })
const PageQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1) })

export default class PostsController extends Controller {
  async index() {
    const { page } = this.validateQuery(PageQuerySchema) // throws 422
    const result = await Post.paginate({ page, perPage: 10 })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })
    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    })
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema) // throws 422
    const post = await Post.findOrFail(id) // throws 404
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }

  async store() {
    const data = await this.validateBody(StorePostSchema) // throws 422
    const user = await this.auth.userOrFail<UserRecord>() // throws 401
    const post = await Post.create(data, { set: { authorId: user.id } })
    return this.redirect('/posts')
  }
}
```

| Helper | Input Source | Async |
|--------|-------------|-------|
| `this.validateBody(schema)` | Request body (JSON / form) | Yes |
| `this.validateQuery(schema)` | URL query parameters | No |
| `this.validateParams(schema)` | Route parameters (`:id`, etc.) | No |

All three throw `ValidationException` (HTTP 422) on failure, which the `ExceptionHandler` renders automatically.

## Dependency Injection

When your controller needs services (caching, events, mail), declare them with `static inject` and Guren resolves them from the container:

```ts
import { Controller } from '@guren/core'
import type { CacheManager, EventManager } from '@guren/core'
import { Post } from '@/app/Models/Post'

export default class PostsController extends Controller {
  static inject = ['cache', 'events'] as const

  constructor(
    private cache: CacheManager,
    private events: EventManager,
  ) {
    super()
  }

  async index() {
    const cached = await this.cache.get('posts:all')
    if (cached) return this.json(cached)

    const posts = await Post.all()
    await this.cache.put('posts:all', posts, 300)
    return this.json(posts)
  }
}
```

The `as const` assertion on `inject` ensures type safety. Each string maps to a key registered in the service container.

## Resource Controllers

`router.resource('/posts', PostsController)` registers the seven RESTful routes (`index`, `create`, `store`, `show`, `edit`, `update`, `destroy`), skipping any action the controller does not define. [Resource Routes](./routing.md#resource-routes) lists their paths and names and the `only` and `except` options.

## Sharing Data Between Methods

Controllers are instantiated per request, so one method can set an instance field for a helper method to reuse. For data every page needs (the signed-in user, for example), reach for Inertia shared props or middleware instead.

## Inertia Shared Props

Use `shareInertiaProps()` to add application-wide data to every Inertia response. Call it from a service provider's `boot()` (generate one with `bunx guren make:provider`).

```ts
// app/Providers/AppInfoProvider.ts
import { ServiceProvider, shareInertiaProps } from '@guren/core'

export default class AppInfoProvider extends ServiceProvider {
  boot(): void {
    shareInertiaProps(() => ({
      appVersion: process.env.APP_VERSION || 'dev',
    }), this.container)
  }
}
```

It merges its props over whatever resolver was registered before, so several providers can each contribute shared props without clobbering one another.

Passing `this.container` scopes the props to that one application. Omit it and the props are process-wide, so a second application booted in the same process (a test suite, a warm serverless instance) receives them too.

> [!NOTE]
> Two things are already shared for you. An app created with `createApp({ i18n })` shares the request locale and translation catalogs (see the [i18n guide](./i18n.md)), and the `AuthProvider` that `bunx guren add auth` generates shares the signed-in user as `auth.user` (see the [Authentication guide](./authentication.md)).

Augment the exported `InertiaSharedProps` interface to keep these props typed across controllers and React pages:

```ts
// types/inertia.d.ts
import type { UserRecord } from '@/app/Models/User'

declare module '@guren/core' {
  interface InertiaSharedProps {
    auth: { user: UserRecord | null }
  }
}
```

When you need the component's prop type, `InferInertiaProps<ReturnType<Controller['action']>>` gives you both the action props and the shared props.

## Testing Controllers

`TestApp` boots a lightweight instance of your app for expressive HTTP testing:

```ts
import { TestApp } from '@guren/testing'

const app = await TestApp.create()

// Basic request assertions
await app.get('/posts').assertOk()
await app.post('/posts', { title: 'New' }).assertStatus(201)

// Authenticated requests
await app.actingAs(user).get('/dashboard').assertOk()

// JSON structure assertions
await app.get('/api/posts')
  .assertOk()
  .assertJsonCount(5, 'data')
  .assertJsonPath('data.0.title', 'Hello')
```

To test one action with its models mocked, without booting the app, see [Testing a Controller Without the App](./testing.md#testing-a-controller-without-the-app-vitest).

> [!TIP]
> Controllers stay thin when they delegate business logic to models or services. Treat them as an orchestration layer that glues your app together.
