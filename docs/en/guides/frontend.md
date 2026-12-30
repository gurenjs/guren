# Frontend Guide

Guren delivers a single-page application experience by combining Inertia.js with React. Controllers return Inertia responses, and the frontend renders the matching React components located under `resources/js/pages/`. For the parts of the Inertia protocol the server implements, see [Inertia Protocol Support](./inertia.md).

## Project Structure
- `resources/js/app.tsx`: Bootstraps the Inertia app and registers global providers.
- `resources/js/ssr.tsx`: Exports the server-side renderer consumed by the backend when SSR is enabled.
- `resources/js/pages/`: React components that map to controller responses.
- `resources/js/components/`: Shared UI components (optional but recommended).
- `resources/css/app.css`: Tailwind (or your chosen CSS) entry point.

## Page Components
Page filenames map to the page definitions auto-generated in `.guren/pages.gen.ts`. Each page declares its props as `interface Props`, which codegen copies into the page's definition:

```ts
// Controller
return this.inertia(pages.posts.Index, {
  data,
  pagination,
})
```

```tsx
// resources/js/pages/posts/Index.tsx
import type { PaginatedPageProps } from '@guren/core'
import { Head, Link } from '@inertiajs/react'
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props extends PaginatedPageProps<PostResourceData> {}

export default function Index({ data, pagination }: Props) {
  return (
    <>
      <Head title="Posts" />
      <div className="space-y-4">
        {data.map((post) => (
          <article key={post.id} className="rounded-g-card border border-g-line bg-g-panel p-4">
            <h2 className="text-lg font-semibold">{post.title}</h2>
            <p className="text-g-text-2">{post.excerpt}</p>
            <Link className="text-g-accent-text underline" href={`/posts/${post.id}`}>
              Read more
            </Link>
          </article>
        ))}
      </div>
      <p className="mt-4 text-sm text-g-text-2">{pagination.meta.total} posts</p>
    </>
  )
}
```

`this.inertia(pages.posts.Index, …)` then fails to compile when the controller's props drift from `Props` (see [Type Safety](#type-safety)). To use the same type elsewhere, in a child component for example, read it back from the definition with `PageProps<typeof pages.posts.Index>` from `@guren/inertia-client/contracts`.

## Layouts and Shared UI
Wrap pages with layout components to keep navigation and shared UI consistent:

```tsx
// resources/js/components/Layout.tsx
export function Layout({ children }: React.PropsWithChildren) {
  return (
    <div className="min-h-screen bg-g-page text-g-text">
      <header className="border-b border-g-line bg-g-panel">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <a href="/">Guren</a>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">{children}</main>
    </div>
  )
}
```

```tsx
// resources/js/pages/posts/Index.tsx
import { Layout } from '@/resources/js/components/Layout'

export default function Index({ posts }: Props) {
  return (
    <Layout>
      {/* page content */}
    </Layout>
  )
}
```

### UI components

`bunx guren add ui` copies a small set of token-styled components into `resources/js/components/ui/` (`Button`, `Label`, `Input`, `Textarea`, `Select`, `Checkbox`, `Field`, `Card`, `LinkCard`, `Alert`, `Pagination`), and the pages `make:feature` and `make:auth` write import them. The files belong to the app: change the focus ring in `Input.tsx` or the padding in `Button.tsx`, and every page that imports them follows.

```tsx
import { Button } from '@/resources/js/components/ui/Button'
import { Input } from '@/resources/js/components/ui/Input'
import { Label } from '@/resources/js/components/ui/Label'

<Label htmlFor={emailId}>Email</Label>
<Input id={emailId} type="email" className="mt-1" aria-invalid={form.errors.email ? true : undefined} />
<Button type="submit" block disabled={form.processing}>Sign in</Button>
```

`Field` wires one form key. It reads the route's form contract from `.guren/forms.gen.ts`, which `guren codegen` writes for every named POST, PUT, PATCH or DELETE route whose body schema is an object, and renders the label, a control carrying the `required`, length and range limits the validator declares, and the server's error under it. The New and Edit pages `make:feature` writes use it:

```tsx
import { useRouteForm } from '@guren/inertia-client/forms'
import { postsStoreForm } from '@/.guren/forms.gen'
import { Button } from '@/resources/js/components/ui/Button'
import { Field } from '@/resources/js/components/ui/Field'

const form = useRouteForm(postsStoreForm, { title: '', body: '' })

<form method="post" action={postsStoreForm.path} onSubmit={form.handleSubmit}>
  <Field form={form} name="title" />
  <Field form={form} name="body" as="textarea" />
  <Button type="submit" disabled={form.processing}>Create</Button>
</form>
```

`method="post"` and `action` cover a submit made before the page hydrates. The browser then sends a plain POST, which the server refuses since it carries no CSRF token, but the fields, the password included, stay out of the URL instead of riding in a GET query string. The user sees a 419 "Page Expired" page asking them to reload and submit again. HTML forms send only GET and POST, so a PUT or PATCH form still says `post`. For a path with parameters, build the action with `resolveRouteUrl(postsUpdateForm.path, { id: post.id })` from `@guren/inertia-client/forms`.

The label defaults to a [translation](./i18n.md#form-labels) when the app has one, else the field name as words (`startsAt` reads "Starts at"). Pass `label` to change it, and `as` for an input the schema cannot express (`textarea`, `password`, `file`). `Field` and `useRouteForm` need an `@guren/inertia-client` that exports `/forms`.

`Alert` tells the user what happened. `title` holds the outcome, the children the rest, and `action` the next step. `LinkCard` is a card that opens something: its title is the card's one link and covers the whole card, and a control of its own goes in `actions`:

```tsx
import { Alert } from '@/resources/js/components/ui/Alert'
import { LinkCard } from '@/resources/js/components/ui/LinkCard'

<Alert tone="danger" title="The post was not saved">Check the connection and try again.</Alert>
<LinkCard href={`/posts/${post.id}`} title={post.title} meta={post.status} actions={<Link href={`/posts/${post.id}/edit`}>Edit</Link>}>
  {post.excerpt}
</LinkCard>
```

See [`add ui`](./cli.md#add-ui) for re-running, `--diff` and `--force`.

The Dev Center's [Components page](./application-diagnostics.md#components) renders each copy in every variant and state, and shows which copies differ from their template.

## Forms and Navigation
- `<Link href="/posts/new">Create Post</Link>` navigates without a full reload.
- `useRouteForm()` (above), or Inertia's own `useForm()`, holds the form state and submits it.

When validation fails, the controller does not return the errors: the framework redirects back and the form reads them from `form.errors` (see [Validation](./validation.md#automatic-handling-on-inertia-requests)).

## Partial Reloads
A visit back to the page a user is already on does not have to refetch every prop. The client names the props it wants with the `only` or `except` visit options, and the server sends only those:

```tsx
import { router } from '@inertiajs/react'

router.reload({ only: ['users'] })
router.visit('/users?active=true', { except: ['companies'] })
```

The request carries the current component name in `X-Inertia-Partial-Component`, so the filter applies only while the response renders that same component. A visit that ends up on another page (a redirect to the login page, say) receives the full prop set. Shared props are filtered the same way, and `errors` is sent on every response.

A prop passed as a function is evaluated only when it is sent, so a partial reload that leaves it out never runs its query:

```typescript
import { Controller } from '@guren/core'
import { pages } from '@/.guren/pages.gen'

export class UserController extends Controller {
  async index() {
    return this.inertia(pages.users.Index, {
      users: () => User.all(),
      companies: () => Company.all(),
    })
  }
}
```

The page component still declares `users: User[]`. The controller call is checked against the resolved type, and `ControllerInertiaProps` reads `User[]` back from it.

A prop wrapped in `always()` is sent on every response, whatever the `only` and `except` lists say. The framework shares flashed validation errors this way, and a shared prop read from a flash needs the same treatment: the flash is consumed by the request whether or not the response carries it.

```typescript
import { always, getSessionFromContext, shareInertiaProps } from '@guren/core'

shareInertiaProps((ctx) => ({ flash: always(getSessionFromContext(ctx)?.getFlash('status')) }), container)
```

## Deferred Props
`defer()` keeps a prop out of the initial response and has the client fetch it right after the first render, so the page renders without waiting for a slow query:

```typescript
import { Controller, defer } from '@guren/core'
import { pages } from '@/.guren/pages.gen'

export class UserController extends Controller {
  async index() {
    return this.inertia(pages.users.Index, {
      users: () => User.all(),
      permissions: defer(() => Permission.all()),
      teams: defer(() => Team.all(), 'attributes'),
      projects: defer(() => Project.all(), 'attributes'),
    })
  }
}
```

The initial page object lists the keys under `deferredProps`, grouped by the second argument (`default` when omitted): `{ "default": ["permissions"], "attributes": ["teams", "projects"] }`. The client issues one partial reload per group, so `teams` and `projects` arrive together while `permissions` loads in parallel. The callback runs only on that follow-up request.

On the client the prop is `undefined` until its request lands, so declare it optional in `Props` and render it through `<Deferred>`, which shows the fallback until the value arrives. A required declaration still typechecks, since the controller may pass a deferred value for any prop; `guren check` warns when a controller passes `defer()` for a prop the page declares without `?`.

```tsx
import type { PageProps } from '@guren/inertia-client/contracts'
import { Deferred } from '@inertiajs/react'
import { pages } from '@/.guren/pages.gen'

type Props = PageProps<typeof pages.users.Index>

export default function Index({ users, permissions }: Props) {
  return (
    <>
      <UserTable users={users} />
      <Deferred data="permissions" fallback={<p>Loading permissions...</p>}>
        <PermissionList permissions={permissions ?? []} />
      </Deferred>
    </>
  )
}
```

## Assets and Styling
The scaffold ships with Tailwind CSS preconfigured. Edit `resources/css/app.css` or add custom CSS frameworks as needed. If you introduce additional assets (images, fonts), place them under `public/`.

Colors come from the Guren UI tokens in `resources/css/guren.css`: CSS variables such as `--g-accent` and `--g-text`, and Tailwind utilities over them such as `bg-g-panel`, `text-g-text-2` and `border-g-line`. The tokens switch with the system's dark mode, so a page styled with them needs no `dark:` variants. The scaffolded `.oxlintrc.json` enables `guren/no-raw-color` on `resources/js/`, which reports a palette class such as `bg-white` or `text-slate-500`, an arbitrary color such as `bg-[#db1b1b]`, and a hex value in a `style` prop.

### Vendor chunks
`vite build` groups dependencies into shared chunks. `react-vendor` holds React and React DOM, and since its contents change only when React does, a browser keeps it cached across framework upgrades. In a generated app the Guren client and Inertia share `framework-vendor`, and `vendor` holds every other package. Pages import `vendor` directly, so a library that one feature loads through `import()` still reaches every visitor. Move it out with the plugin's `manualChunks` option:

```ts
// vite.config.ts
guren({
  manualChunks: (id) => (id.includes('/node_modules/zod/') ? 'zod' : undefined),
})
```

The function receives each module's path with forward slashes and returns one of three things:

- A chunk name puts the module in that chunk, which only the code importing it downloads.
- `null` names no chunk, and Vite splits the module by how it is imported.
- `undefined` keeps the built-in grouping.

The option does not apply to the SSR build. It is also unused when you set `build.rollupOptions.output.manualChunks` or `codeSplitting` yourself, since your setting then decides every chunk.

### Compressed assets
`vite build` writes a brotli (`.br`) and a gzip (`.gz`) copy beside each compressible file of 1 KB or more in `public/assets/` (JavaScript, CSS, SVG, JSON, source maps, WebAssembly), keeping a copy only when it comes out smaller. When the app serves those files itself (`bun bin/serve.ts`, the Docker image), a browser that sends `Accept-Encoding: br` gets the `.br` file with `Content-Encoding: br` and `Vary: Accept-Encoding`, so the React vendor chunk travels at about a fifth of its size. A request without `Accept-Encoding`, or with a `Range` header, gets the plain file as before. Only files under `public/assets/` are looked up this way: a `.gz` you put elsewhere in `public/` is served as the file it is.

The copies cost build time (about half a second for a small app) and disk space. Turn them off in `vite.config.ts`:

```ts
// vite.config.ts
guren({
  precompress: false,
})
```

The copies are made from the files on disk once every plugin has written them. A build also deletes a `.br` or `.gz` left beside a file it writes but no longer compresses, which matters when `build.emptyOutDir` is off; with `precompress: false` it deletes all of them beside the files it writes.

The deploy plugins for Cloudflare, Vercel, Lambda and Amplify leave the copies out of what they upload, because those CDNs compress responses themselves.

### Module preloading
In production the HTML document lists `<link rel="modulepreload">` tags for the chunks the client entry imports and for the current page's chunk, so the browser requests them together with the entry instead of discovering them one import at a time. The page chunk is found at `resources/js/pages/<Component>.tsx`, the path the generated `pageManifest` uses; a page your own `resolve` function loads from elsewhere gets the entry's chunks only. Chunks loaded through `import()` are never preloaded. The development server emits none.

## Favicon and Document Head
The production document is built by the server, not from `public/index.html`, so a `<link>` added to that file never reaches a browser. Register site-wide head markup with the `inertia` option instead. The scaffold already links the placeholder `public/favicon.svg` from `src/app.ts`:

```typescript
const app = createApp({
  inertia: {
    document: {
      head: '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
    },
  },
  // ...
})
```

The markup is emitted verbatim, so keep it to developer-authored strings. Files at the root of `public/` are served by the Bun runtime; on Node-based deployments serve them from a CDN.

Those files keep their names from one deploy to the next, so when the app serves them itself it sends `Cache-Control: public, max-age=3600`, and a browser checks for a new copy of `/favicon.svg` or `/robots.txt` after an hour. The hashed build output under `/public/assets/` is still cached for a year as `immutable`. To send another header, pass `rootPublicAssets: { cacheControlHeader }` to `autoConfigureInertiaAssets()` in `src/main.ts`:

```typescript
autoConfigureInertiaAssets(app, {
  importMeta: import.meta,
  rootPublicAssets: { cacheControlHeader: 'public, max-age=86400' },
})
```

Files a browser would render as a *document* (`.html`, `.htm`, `.svg`, `.xhtml`, `.xml`) are served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, so navigating straight to one downloads it instead of running its script on your origin. Images, scripts, stylesheets and fonts are unaffected: an `<img src="/logo.svg">`, a CSS `url()` and a `<link rel="icon">` all still load, because the disposition only decides navigate-versus-download. An `<iframe>` or `<object>` embed *is* a navigation, so a document embedded that way stops rendering. For a public directory holding nothing user-supplied, `rootPublicAssets: { inlineDocuments: true }` and `inlineDocuments: true` turn this off per route family; otherwise serve the page from a controller.

The Cloudflare, Vercel and Lambda plugins declare the same policy to the platform at build time, keyed on file extension, and `inlineDocuments` does not reach those declarations. Your deploy target's guide ([Deployment](./deployment.md), [Cloudflare](./cloudflare.md)) names the file each build writes them to; a rule you remove there comes back with the next build, so remove it after every build.

## Server-Side Rendering
Each application ships with a default `resources/js/ssr.tsx` entry that calls `renderInertiaServer()` from `@guren/inertia-client`. When you bootstrap the app with `autoConfigureInertiaAssets(app, { importMeta })`, Guren will:

- Start and manage a Vite dev server automatically during development when `bun run dev` boots the app.
- Use `VITE_DEV_SERVER_URL` only when you explicitly want to point HTML responses at an already-running external Vite dev server.
- Detect the built client manifest (`public/assets/.vite/manifest.json`) and automatically seed `GUREN_INERTIA_ENTRY`/`GUREN_INERTIA_STYLES` in production.
- Locate the SSR manifest (`public/assets/.vite/ssr-manifest.json`) and set `GUREN_INERTIA_SSR_ENTRY` / `GUREN_INERTIA_SSR_MANIFEST` so Inertia can render on the server.

To produce the required assets run the app build, which runs codegen before the Vite client and SSR builds:

```bash
bun run build
```

You can override the default resolver (useful for custom component lookups) by editing `resources/js/ssr.tsx` and passing a different `resolve` function to `renderInertiaServer()`. If you opt out of `autoConfigureInertiaAssets`, make sure you populate the required environment variables before calling `configureInertiaAssets` yourself.

## Type Safety

Guren provides end-to-end type safety between controllers and page components through an automatic codegen pipeline.

### How the Type Flow Works

```mermaid
flowchart LR
  Page["Page component<br/>resources/js/pages/posts/Show.tsx<br/>interface Props { post }"]
  Codegen["codegen<br/>.guren/pages.gen.ts<br/>PagePropsMap / PageContract"]
  Controller["Controller<br/>PostController.show()<br/>this.inertia(pages.posts.Show, { post })"]

  Page -- "extracts Props" --> Codegen
  Codegen -- "supplies the Props type" --> Controller
```

1. **Define Props in the page component.** Each page declares an `interface Props` describing the data it expects:

```tsx
// resources/js/pages/posts/Show.tsx
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props {
  post: PostResourceData
}

export default function Show({ post }: Props) {
  return <h1>{post.title}</h1>
}
```

   Keep the `type` keyword on that import. A value import of the Resource puts the class, and everything it imports, in the client bundle; the `guren.arch.ts` a new app ships with makes `guren check` fail on it (see [Architecture boundaries](./cli-checks.md#architecture-boundaries)).

2. **Codegen extracts Props.** Running `bun run codegen` (or automatically during `bun run dev`) scans every page component, extracts the `interface Props`, and writes them into `.guren/pages.gen.ts`:

```ts
// .guren/pages.gen.ts (auto-generated)
export interface PagePropsMap {
  'posts/Show': { post: PostResourceData }
}

export const pages = {
  posts: {
    Show: defineGeneratedPage<'posts/Show', PagePropsMap['posts/Show']>(...)
  }
}
```

3. **Controller gets type-checked.** When a controller calls `this.inertia(pages.posts.Show, { ... })`, TypeScript checks the second argument against the `PageContract`'s embedded props type. Missing or mistyped props cause a compile error:

```ts
// app/Http/Controllers/PostController.ts
import { pages } from '@/.guren/pages.gen'

export default class PostController extends Controller {
  async show() {
    const post = await Post.findOrFail(id)
    // ✅ Type-checked: { post } must match Props from Show.tsx
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }
}
```

### Using Local Types in Props

Props can reference locally defined types. Codegen automatically collects them:

```tsx
type Author = { id: number; name: string }

interface Props {
  post: { title: string; author: Author }
}
```

Both `Author` and the `Props` body are extracted into `pages.gen.ts`.

### Using Imported Types in Props

Types imported from Resource files or other modules are also tracked:

```tsx
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props {
  post: PostResourceData
}
```

Codegen rewrites the import path so `pages.gen.ts` can reference the same type.

### Tips

- Share types between backend and frontend by re-exporting the Drizzle-inferred types from models (e.g. `export type PostRecord = typeof posts.$inferSelect`).
- Use the `@/` alias (the project root) instead of long relative imports. It resolves in server code via tsconfig `paths` and in the frontend build via the Guren Vite plugin.
- Run `bun run codegen` after adding or changing Props to keep `pages.gen.ts` up to date.

## Hot Reloading
Running `bun run dev` automatically launches the Vite dev server from the Bun process, so changes to TSX files trigger instant reloads without extra commands.

Vite listens on port 5173 and moves to the next free port when that one is busy. The banner's **Asset server** line, the asset URLs in your pages and the HMR connection all use the port Vite actually bound. To start it on another port, for example when two apps run side by side, set `GUREN_VITE_PORT`:

```bash
GUREN_VITE_PORT=5180 bun run dev
```

`GUREN_VITE_PORT` only moves the Vite server Guren starts. To use a Vite dev server you run yourself, set `VITE_DEV_SERVER_URL` to its URL; Guren then starts none.

Backend files reload too: `dev:server` runs `NODE_ENV=development bun --hot bin/serve.ts`, so edits to controllers, routes, and models take effect on the next request without a restart. Adding a route re-runs codegen and reloads once more, then settles. State held in the process does not survive a reload: the memory-backed session and cache stores are rebuilt empty, and module-level variables are reinitialized. External stores (Redis, your database) are unaffected, so you stay signed in as long as sessions live outside the process.

If your project predates these defaults, set the script yourself. `NODE_ENV=development` is what keeps boot-time seeding on (see [Database](./database.md)):

```json
"dev:server": "NODE_ENV=development bun --hot bin/serve.ts"
```

Keep `@guren/cli` current when you do: an older one rewrites `.guren/` on every codegen run, which reloads the server in a loop.

If you need to customize this workflow, import `startViteDevServer()` from `@guren/core/runtime` and manage the Vite instance yourself.
