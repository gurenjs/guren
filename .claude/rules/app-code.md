---
paths:
  - "examples/**/*.{ts,tsx}"
  - "packages/create-app/templates/**"
  - "packages/cli/templates/**"
  - "packages/cli/src/make-*.ts"
  - "docs/**/*.md"
  - "web/**/*.{ts,tsx}"
---

# Application code: the patterns Guren apps are written in

## Imports

```typescript
// Use package aliases
import { Controller } from '@guren/server'
import { Model } from '@guren/orm'

// Relative imports within same package
import { helper } from './utils'

// In application code (templates, examples, scaffolds), `@/` resolves
// from the project root (tsconfig paths + Guren Vite plugin alias)
import { pages } from '@/.guren/pages.gen'
import type { PostResourceData } from '@/app/Http/Resources/PostResource'
```

## Architecture Patterns

### Controllers
```typescript
import { Controller } from '@guren/core'
import { z } from 'zod'
import { pages } from '@/.guren/pages.gen'

const CreatePostSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
})

const PostIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export class PostController extends Controller {
  async index() {
    const posts = await Post.all()
    return this.inertia(pages.posts.Index, { posts })
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema)
    const post = await Post.findOrFail(id)  // throws 404 automatically
    return this.inertia(pages.posts.Show, { post })
  }

  async store() {
    const data = await this.validateBody(CreatePostSchema)  // throws 422 on failure
    const user = await this.auth.userOrFail<UserRecord>()  // throws 401 if unauthenticated
    const post = await Post.create(data, { set: { authorId: user.id } })
    return this.redirect('/posts')
  }
}
```

**Controller validation helpers** (accepts any Zod-like schema with `safeParse`):
- `this.validateBody(schema)` — parse request body, throw `ValidationException` (422) on failure
- `this.validateQuery(schema)` — parse query parameters
- `this.validateParams(schema)` — parse route parameters

### Models
```typescript
import { defineModel } from '@guren/core'
import { posts } from '@/db/schema'

export class Post extends defineModel(posts) {
  // Relationships, scopes, etc.
}

// Usage
const post = await Post.find(1)          // returns null if not found
const post = await Post.findOrFail(1)    // throws ModelNotFoundException (404)
const all = await Post.where('published', true).get()
```

### Routes
```typescript
import { Router, requireAuthenticated } from '@guren/core'

export function registerWebRoutes(baseRouter: Router): void {
  // aliasMiddleware() returns a Router carrying the alias name in its type —
  // capture it, or a later .middleware('auth') will not compile.
  const router = baseRouter.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))

  router.get('/posts', [PostController, 'index'])
  router.post('/posts', [PostController, 'store'])

  router.middleware('auth').group((auth) => {
    auth.get('/dashboard', [DashboardController, 'index'])
  })
}
```

### Middleware
```typescript
import { AUTH_CONTEXT_KEY, defineMiddleware } from '@guren/core'
import type { AuthContext } from '@guren/core'

// The session user lives behind the auth context; nothing sets a 'user' key.
export const requireAuth = defineMiddleware(async (c, next) => {
  const auth = c.get(AUTH_CONTEXT_KEY) as AuthContext | undefined
  if (!(await auth?.check())) {
    return c.redirect('/login')
  }
  await next()
})
```

### Application Bootstrap
1. Export a route registrar from `routes/web.ts`
2. Create the app with `createApp({ routes, providers })`
3. Call `app.boot()` then `app.listen()`

### Database Configuration
- PostgreSQL via Docker Compose (service: `postgres`)
- Port: `54322` (non-standard to avoid conflicts)
- Credentials: `guren/guren/guren` (user/pass/db)
- Connection string: `postgres://guren:guren@localhost:54322/guren`

**Database workflow:**
1. Schema defined in `db/schema.ts` using Drizzle
2. `config/database.ts` calls `createPostgresDatabase` to expose `configureOrm`, migration, and seeding helpers
3. ORM configured via `DatabaseProvider` (internally calls `bootModels()` to run `configureOrm`/`seedDatabase` once)
4. Models reference schema tables via static `table` property

### End-to-End Type Safety
- `bunx guren codegen` generates four artifacts in `.guren/`: `pages.gen.ts`, `routes.gen.ts`, `data.gen.ts`, `api-client.gen.ts` (plus `agents.gen.ts` for apps whose routes declare `.agent()`, and `forms.gen.ts` for apps on an `@guren/inertia-client` that exports `./forms` whose named routes bind an object body, and `mcp-skills.gen.ts` once an app has a skill under `resources/skills/` or `modules/*/resources/skills/`, or names the module in its source). It reads the routes file; `--introspect` takes the route set from the introspected app (RFC 0026 §5), still rendering each route from the routes file's Zod
- **Route Schema Binding**: Attach Zod schemas to routes via `RouteContractOptions` (`body`, `params`, `query`); codegen extracts schema types and generates typed `body` fields in `ApiRoutes`
- **Route Model Binding**: `bind: { id: Post }` in route options + `this.model(Post)` in controllers for typed, auto-resolved model instances
- **Page Props**: Define `interface Props` in page components; codegen extracts them via Babel AST into `PagePropsMap` for compile-time validation in `this.inertia()`
- **Data Types**: `JsonResource` subclasses with typed `toArray()` are exported as `Data.Post`, `Data.User`, etc.
- **API Client**: `createApiClient<ApiRoutes>()` provides typed `request()` with route name autocomplete, param checking, and body types
- **Bidirectional Forms**: `RouteBody<ApiRoutes, 'posts.store'>` and `RouteErrors<PostForm>` from `@guren/inertia-client/typed-forms`
- **Typed Components**: `createTypedLink(routeManifest)` and `createTypedForm(routeManifest)` provide `<Link route="posts.show" params={{ id: 1 }}>` with compile-time route name and param checking
- **Vite HMR**: The Vite plugin watches `routes/` (the entry and the registrars beside it), `resources/js/pages/`, `lang/`, the Resources, Models and Validators directories, `resources/skills/` and module routes, root and `modules/*/` alike, and `config/navigation.ts`, whose presence makes `routes.gen.ts` list the route names a navigation entry may use (`GurenNavigationRoutes`) — changes trigger automatic codegen
