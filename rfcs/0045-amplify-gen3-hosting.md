# RFC: Amplify Gen 3 Hosting (`@guren/plugin-amplify`)

**Author:** Guren contributors
**Date:** 2026-12-02
**Status:** Draft

> AWS relaunched Amplify on 2026-11-30. Its hosting runs one Node.js 24 HTTP
> server per deployment behind a CDN, and AWS ships a generic adapter that
> packages any such server. This RFC adds `@guren/plugin-amplify`: a
> `guren amplify:build` command that bundles a Guren app for Node 24, stages its
> static files, and writes the `.amplify/` artifact Amplify deploys. The first
> release covers HTTP (pages, Inertia, SSR, API routes, SSE). WebSockets, queue
> workers, schedules and Amplify's managed PostgreSQL stay out of scope. Support
> is announced only after a real Guren app answers through both a prebuilt
> upload and a Git-connected build.

## Problem

Guren deploys to three serverless targets today, each through a plugin that
turns the app build into the platform's artifact:

| Target | Package | Runtime | Build |
|---|---|---|---|
| Cloudflare Workers | `@guren/plugin-cloudflare` | workerd | `guren cloudflare:build` |
| Vercel | `@guren/plugin-vercel` | `bun1.x` | `scripts/vercel-build.ts` calling `buildVercelOutput()` |
| AWS Lambda | `@guren/plugin-lambda` | Node.js (22 by default) | `guren lambda:build` |

The Lambda plugin is the only AWS path. `src/lambda.ts` exports
`createLambdaHandler(app)`, and the user deploys it with the CDK construct in
`packages/plugin-lambda/src/cdk/`, which provisions an API Gateway HTTP API and,
when `props.assets` is given, an S3 bucket for `public/` and a CloudFront
distribution in front of both (`docs/en/guides/serverless.md`). That is a stack
the user owns and deploys with `cdk deploy`. An AWS user who wants "push to Git,
get a URL" has no Guren answer.

The new Amplify is that answer on AWS. From the primary sources read on
2026-12-02:

- Hosting stands alone. A backend (managed PostgreSQL 17, sign-in, a
  PostgREST-compatible Data API) is optional and configured in `amplify.jsonc`.
  Gen 2's code-first TypeScript backend and CDK constructs are a separate model
  ([announcement](https://aws.amazon.com/about-aws/whats-new/2026/11/reintroducing-aws-amplify-for-web-apps/),
  [migration guide](https://docs.aws.amazon.com/amplify/latest/userguide/migrate-app.html)).
- "All server-side code runs on Node.js 24, in the same AWS Region"
  ([SSR features](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-supported-features.html)).
  Bun is detected from the lockfile for install and build commands, not as a
  serving runtime.
- `@aws-amplifygen3/adapter-nodejs` packages a Node.js HTTP server. Its
  launcher maps `AWS_LAMBDA_HTTP_ENDPOINT` to `HOST` and `PORT`, passes
  streaming responses and SSE, and does not support WebSockets. It traces the
  entrypoint's dependencies by default, and a data file read through a computed
  path is left out without a warning
  ([adapter README](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/adapters/js/packages/nodejs/README.md)).
- Before the server entry loads, the launcher replaces the request's `Host`
  with the first `X-Forwarded-Host` value (`restoreForwardedHost()` in
  [`forwarded-host.ts`](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/adapters/js/packages/nodejs-server-runtime/src/forwarded-host.ts),
  called from
  [`launcher-entry.ts`](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/adapters/js/packages/nodejs/src/runtime/launcher-entry.ts)).
  The README states the client IP is the fourth `X-Forwarded-For` entry from the
  end, the three after it being platform proxies.
- The launcher's readiness probe sends `GET /` and treats any HTTP response,
  redirects and errors included, as ready
  ([`health-check.ts`](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/adapters/js/packages/nodejs-server-runtime/src/health-check.ts)).
- The edge caches a compute response only when its `Cache-Control` allows it
  (`s-maxage`). It does not store a response that is `private`, `no-store` or
  sets a cookie, and cookies are not part of the default cache key
  ([caching](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html)).
- `amplify.jsonc` takes the build command as `deploy.build` and the artifact
  folder as `deploy.output_directory`, and requires a top-level `name` unique in
  the account
  ([configuration reference](https://docs.aws.amazon.com/amplify/latest/userguide/yml-specification-syntax.html)).
- An environment can be protected by sign-in through IAM Identity Center or an
  OIDC provider (migration guide, step 2).
- Quotas: 512 MB per compute package, 2,048 MB memory, 60 s per hosting
  invocation, 10 s per middleware invocation, 6 MB per SSR request
  ([quotas](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.md)).

A Guren app cannot use this today for two reasons. `Application.listen()`
serves through `Bun.serve()` (`packages/server/src/http/Application.ts`), and
Amplify runs no Bun. `createLambdaHandler()` takes a Lambda event, while the
adapter starts a listening HTTP server. Both gaps are small, but closing them by
hand means repeating everything the other deploy plugins already do: the
`NODE_ENV` define, class-name-safe minification, SSR staging, stubbing SQL
clients the app never opens, security headers on static documents, and the
deploy-runtime warnings.

AWS's own migration guide lists Next.js, Nuxt, Astro and SvelteKit as
migratable, and for another server-rendered framework, Express among its
examples, says Amplify has no adapter for it and to keep it on Amplify Hosting,
the previous service. The generic adapter documents artifact creation only.
Whether Gen 3 serves a generic server end to end, from a prebuilt upload and
from a Git-connected build, is therefore the first thing this RFC has to prove,
not assume.

## Proposed Solution

### 1. Package and scope

A new package, `@guren/plugin-amplify`, shaped like the other deploy plugins:

| Entry | Exports | Loaded by |
|---|---|---|
| `@guren/plugin-amplify` | `amplifyPlugin(config?)`: `definePlugin()` registration, empty config reserved as in `lambdaPlugin()` | the app |
| `@guren/plugin-amplify/server` | `serveAmplify(app, options?)` | the app's `src/amplify.ts`, inside the compute bundle |
| `@guren/plugin-amplify/build` | `buildAmplifyOutput(options?)`, `BuildAmplifyOutputOptions` | the command, and scripts |
| `dist/commands.js` | `amplify:build`, declared under `gurenPlugin.commands` in `package.json` and discovered by `packages/cli/src/plugin-commands.ts`, as `lambda:build` is | the CLI |

The root and `/server` entries import nothing from the build side, so a compute
bundle that imports `amplifyPlugin()` from the app's provider list never pulls in
the AWS packager, esbuild or the manifest validator. A test bundles a generated
entry and asserts from the metafile that no `@aws-amplifygen3/*` module is in it.

Dependencies:

- `@guren/core`.
- `@hono/node-server`, bundled into the artifact. It is already in the lockfile
  as a transitive dependency and pinned by a root `overrides` entry, but no
  package depends on it directly, so it is a new direct runtime dependency in
  the RFC process's sense.
- `@aws-amplifygen3/adapter-nodejs` and `@aws-amplifygen3/deployment-manifest`
  as regular dependencies, since the app runs the build command after a
  production-style install on the managed builder. Only `/build` and
  `dist/commands.js` import them. `@aws-amplifygen3/deployment-manifest/regex`
  loads a `.wasm` file relative to itself and stays external to anything Guren
  bundles.

In scope: every HTTP route of the app, Inertia pages with or without SSR,
API routes, SSE and streamed responses, static assets.

Out of scope for this RFC:

- WebSockets. The adapter refuses upgrades, so `broadcast.webSocketMiddleware()`
  and live props (RFC 0037) cannot run on Amplify.
- Queue workers and schedules. The hosting process handles requests only. An
  app dispatches to SQS and deploys `createSqsHandler()` and the EventBridge
  handler with `@guren/plugin-lambda`, as it does today.
- SQLite. The ORM's SQLite driver imports `bun:sqlite`, which
  `DEV_ONLY_MODULES` stubs in every deploy bundle, so an app on SQLite cannot
  boot on Node. The build refuses it (section 3).
- Amplify's managed PostgreSQL and sign-in. See section 8.

### 2. The runtime entry

`guren plugin @guren/plugin-amplify` scaffolds `src/amplify.ts`:

```ts
/**
 * AWS Amplify hosting entrypoint.
 *
 * Generated by `bunx guren plugin @guren/plugin-amplify`.
 * `guren amplify:build` bundles this module for Node.js 24.
 */
import app from './app.js'
import { serveAmplify } from '@guren/plugin-amplify/server'

await serveAmplify(app)
```

The build does not bundle this file directly. It writes a wrapper module, as
`lambda:build` does with `renderHandlerModule()`, that runs before the app's
module graph evaluates and then imports `src/amplify.ts` dynamically (static
imports would be hoisted past it). The wrapper:

1. sets `process.env.GUREN_SERVERLESS_RUNTIME = 'amplify'`, the marker runtime
   detection reads (section 5);
2. assigns, with `??=` so a real environment variable still wins, the values
   `bundledRuntimeEnv()` and `resolveClientAssetEnv()` produce
   (`GUREN_VITE_MANIFEST`, `GUREN_TRANSLATIONS`, `GUREN_INERTIA_ENTRY`,
   `GUREN_INERTIA_STYLES`);
3. sets `GUREN_INERTIA_SSR_ENTRY` to a `file:` URL and `GUREN_INERTIA_SSR_MANIFEST`
   to an absolute path, both computed at startup from the wrapper's own
   `import.meta.url` over the paths `ssrRuntimePaths()` returns. The Lambda
   build writes relative paths, which `normalizeSsrSpecifier()` in
   `InertiaEngine.ts` resolves against `process.cwd()`; the working directory of
   Amplify compute is not documented, so nothing here depends on it.

`serveAmplify()` boots the app once, then serves it through `@hono/node-server`:

```ts
export interface AmplifyAppLike {
  boot(): Promise<void>
  fetch(request: Request): Response | Promise<Response>
  stop?(): Promise<void>
}

export interface ServeAmplifyOptions {
  /** Defaults to `process.env.HOST`, which the Amplify launcher sets. */
  hostname?: string
  /** Defaults to `process.env.PORT`, which the Amplify launcher sets. */
  port?: number
}

/** Resolves once the server is listening; rejects on a boot or bind failure. */
export async function serveAmplify(app: AmplifyAppLike, options?: ServeAmplifyOptions): Promise<void>
```

The contract, each point with a test:

- It does not call `Application.listen()`, which needs `Bun.serve()`.
- It passes `fetch: (request) => app.fetch(request)`, never `app.fetch` itself:
  the method needs its receiver, and `@hono/node-server` would otherwise hand it
  Node's bindings as a second argument, which Hono reads as the env.
- The env Hono receives carries no `server`, so nothing reads the launcher's
  socket as the client (section 6).
- Each request reaches Hono with an `https:` URL. `@hono/node-server` takes the
  scheme from the socket, which is plain HTTP behind the launcher, and reads no
  `X-Forwarded-Proto`, so `ctx.req.url` would otherwise read `http://`. Its
  `newRequest()` takes an absolute `incoming.url` as the request URL as given, so
  `serveAmplify()` rewrites `incoming.url` to `https://<Host><path>` before
  handing the Node request on. No `Request` is rebuilt, and the body stream is
  left as it is. Open Question 6 confirms that only HTTPS reaches the app.
- A response with no `Cache-Control` header gets `Cache-Control: private, no-store`
  (section 6). Multiple `Set-Cookie` fields and the `Vary` headers Inertia sets
  pass through unchanged.
- It keeps the Node server handle. On `SIGTERM` it stops accepting
  connections, drains, and calls `app.stop()`, once however many signals
  arrive. AWS owns process exit and enforces its own grace deadline
  (`SHUTDOWN_GRACE_PERIOD_MS`, 500 ms by default), so this cleanup is best effort
  within that window.

The readiness probe needs nothing from the app: any response to `GET /` counts,
so an app whose `/` redirects to `/login`, or answers 403 from host
authorization, still passes it.

### 3. The build

`guren amplify:build [--root <dir>] [--skip-app-build] [--database <dialects>]`
calls `buildAmplifyOutput()`:

```ts
import type { DatabaseDialect, PathLike } from '@guren/core/internal/deploy-build'

export interface BuildAmplifyOutputOptions {
  /** Default: `process.cwd()`. */
  rootDir?: PathLike
  /** Default: `<root>/.amplify`. */
  outputDir?: PathLike
  /** Default: `<root>/src/amplify.ts`. */
  entrypoint?: PathLike
  /** Default: `<root>/public`. */
  publicDir?: PathLike
  /** Default: `<root>/.guren/ssr`. */
  ssrDir?: PathLike
  /** Default: `<root>/db/migrations`. */
  migrationsDir?: PathLike
  /** Default: `'resources/js/app.tsx'`. */
  clientEntryKey?: string
  /** Default: `'resources/js/ssr.tsx'`. */
  ssrEntryKey?: string
  skipAppBuild?: boolean
  /** Default: detected from `config/database.ts`, as `unusedSqlClients()` does. */
  databaseDialects?: readonly DatabaseDialect[]
}
```

The names and defaults follow `BuildLambdaOutputOptions` in
`packages/plugin-lambda/src/build.ts`. The build:

1. Checks the output directory with `assertOutputDirOutsideRoot()`, and also
   refuses one inside or containing `publicDir`, `ssrDir` or `migrationsDir`,
   which that helper does not check. Calls
   `reportDeployRuntimeHazards({ root, label: 'Amplify build' })`.
2. Refuses an app whose detected dialect is SQLite, with a message naming
   `createPostgresDatabase` and `createMysqlDatabase`.
3. Runs the app's `build` script (client and, when present, the Vite SSR build)
   unless `--skip-app-build` is passed.
4. Creates the compute staging directory with `mkdtemp()` beside the output
   directory, outside the app's source and static trees, laid out so the paths
   the app computes from `import.meta.url` land on real files:

   ```
   <staging>/
     package.json          {"type": "module"}
     config/server.js      the bundle: wrapper, src/amplify.ts and the app
     db/migrations/        copied from migrationsDir
     .guren/ssr/           copied from ssrDir (built with ssr.noExternal: true)
     node_modules/@aws-sdk/...
   ```

   The database templates resolve `new URL('../db/migrations', import.meta.url)`
   (`packages/create-app/templates/database/*/config/database.ts`). Every module
   in a single-file bundle shares the output file's `import.meta.url` at runtime,
   as the comment above Lambda's define in `packages/plugin-lambda/src/build.ts`
   records, so the bundle sits one directory below the migrations root. Lambda
   pins the value to `file:///var/task/config/lambda.js` because it knows its
   path; Amplify's is not documented, so this build defines nothing and lets the
   runtime value stand.
5. Bundles the wrapper with `Bun.build({ target: 'node', format: 'esm', metafile: true })`:
   `minify: BUN_DEPLOY_MINIFY`, `process.env.NODE_ENV` defined as
   `"production"`, `vite` and `@guren/cli` replaced by `DEV_ONLY_MODULES` stubs
   (`renderDevOnlyStub()`), unused SQL clients stubbed by `unusedSqlClients()`,
   and `reportRenamedNameKeyedClasses()` run on the full build result. All of
   these come from `@guren/core/internal/deploy-build`.
6. Installs the AWS SDK packages the app depends on. Guren loads its S3 and SQS
   clients through a computed specifier (`importAwsModule()` in
   `packages/server/src/storage/drivers/S3Driver.ts`, the same pattern in
   `queue/drivers/SqsDriver.ts`), which no bundler follows, and no Gen 3 source
   says the runtime provides an SDK. So `@aws-sdk/*` stays external in step 5,
   and the build writes each `@aws-sdk/*` package the app's `package.json`
   declares into the staging `package.json`, pinned to the version installed in
   the app (read from its `node_modules`), then runs `bun install --production`
   there. A preview check stores and reads a file through the S3 driver from the
   built artifact.
7. Stages `public/` into the artifact's `static/` with `stageStaticAssets()`.
   An API-only app writes `"staticAssets": ""`, which AWS's emulator treats as
   having no static root.
8. Calls `contributeServer()` from `@aws-amplifygen3/adapter-nodejs` for the
   staging directory with `trace: false` and entrypoint `config/server.js`.
   Tracing would drop the SSR chunks and migrations, which are read through
   computed paths, without a warning; the staging directory is already exactly
   what the server needs. `packageServer()` is not used: it owns the whole
   artifact and puts compute ahead of static routes (only the adapter's CLI
   build refuses a `/` server route beside static directories, in
   [`guards.ts`](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/adapters/js/packages/nodejs/src/build/guards.ts)),
   while a Guren app needs its static routes first.
9. Composes `deployment-manifest.json` (below), checks every route `source`
   with `assertValidRegex()` from `@aws-amplifygen3/deployment-manifest/regex`
   (the platform evaluates patterns with fancy-regex, which rejects some
   JavaScript patterns), and validates the whole with `validateHostingManifest()`.
10. Publishes the artifact. The new artifact is written to a sibling
    `.amplify.next-<pid>`. Under an exclusive lock file beside the output, the
    current `.amplify/` is renamed to `.amplify.prev-<pid>`, the new one is
    renamed to `.amplify/`, and the previous one is removed. If the second
    rename fails, the first is reversed. Leftover `.amplify.next-*` and
    `.amplify.prev-*` directories from a killed build are removed before the
    next one starts. A plain rename cannot replace a non-empty directory, so
    the single rename this section first proposed would fail on every build
    after the first.

The manifest is derived from the staged `static/` tree, never from `public/`:
staging moves `public/assets/` to `public/public/assets/` and removes the root
`index.html`, so routes built from the source tree would claim paths with no
file behind them. Routes are first-match-wins:

```jsonc
{
  "version": 1,
  "routes": [
    // Vite's hashed chunks. A miss is a 404 from the static target.
    { "source": "^/public/assets/.*$", "methods": ["GET", "HEAD"], "target": { "kind": "static" } },
    // Every staged file whose extension renders as a document (judged
    // case-insensitively), matched exactly, with the headers the other deploy
    // targets add.
    {
      "source": "^/logo\\.svg$",
      "methods": ["GET", "HEAD"],
      "target": { "kind": "static" },
      "headers": { "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff" }
    },
    // Every other top-level staged entry. A file is matched exactly; a directory
    // by prefix, falling back to the app when no file matches.
    { "source": "^/favicon\\.ico$", "methods": ["GET", "HEAD"], "target": { "kind": "static" } },
    {
      "source": "^/images/.*$",
      "methods": ["GET", "HEAD"],
      "target": { "kind": "static" },
      "fallback": { "kind": "compute", "computeName": "web" }
    },
    // Everything else, `/` and every non-GET request included, is the app.
    { "source": "^/.*$", "target": { "kind": "compute", "computeName": "web" } }
  ],
  "compute": {
    "web": { "runtime": "NodeJs-24.x", "directory": "compute/web", "entrypoint": "config/server.js" }
  },
  "staticAssets": "static"
}
```

The document headers are `DOCUMENT_ASSET_HEADERS` over
`DOCUMENT_ASSET_EXTENSIONS` from `@guren/core/internal/deploy-build`, the set the
Lambda construct applies in its CloudFront function
(`renderAssetDocumentGuard()` in `packages/plugin-lambda/src/cdk/index.ts`) and
the Cloudflare build writes into `_headers`. Each document route names one
staged file, nested files included, so an app route such as a generated
`/feed.xml` that has no staged file keeps the headers the app sets. The `methods`
restriction keeps a `POST /images/upload` on the app.

What the sources say about these routes, and what is still unconfirmed:

- The manifest schema (`deployment-specification.json`) allows `headers` on any
  route, alongside a separate `kind: "headers"` target that requires them. AWS's
  emulator (`src/emulator/hosting-emulator.ts` in
  `@aws-amplifygen3/deployment-manifest`) layers a route's `headers` over
  whatever its target produces, static files included, "as the Global Router
  does". The `amplify.jsonc` reference says routes there cannot set response
  headers; that is the user-facing file, not the manifest the build writes, but
  the two disagree in spirit, so the spike checks the CDN (Open Question 8).
- If the CDN does not apply route headers to a static target, the build does not
  rely on it: document files are left out of `static/` and copied into the
  compute project's `public/`, where Guren's own static serving adds the same
  headers (`packages/server/src/http/static-documents.ts`), and their routes go
  to compute. The decision is made once, in PR 2, from the spike's result.
- The emulator runs a route's `fallback` when a static target finds no file,
  and matches `source` against the raw request path, before percent-decoding.
  Route sources are therefore built from each staged path percent-encoded as a
  browser requests it, then regex-escaped.

PR 2's route tests run against that emulator; the spike checks the same cases
on the CDN.

### 4. Installation

`packages/cli/src/plugin-amplify.ts` (new), registered in both
`OFFICIAL_FACTORY_PLUGINS` and `OFFICIAL_PLUGIN_SCAFFOLDERS` in
`packages/cli/src/plugin.ts`, so `amplifyPlugin()` is registered even under
`--no-install`:

- adds `.amplify` to `.gitignore`;
- scaffolds `src/amplify.ts` with `ensureScaffoldFile()`;
- never writes `amplify.jsonc`, `--force` included. The file needs a `name`
  unique in the AWS account, which Guren cannot choose, and an existing file
  holds the app's backend and secret references. The installer prints the two
  settings to add:

  ```jsonc
  {
    "deploy": {
      "build": "bunx guren amplify:build",
      "output_directory": ".amplify"
    }
  }
  ```

- prints the request-identity settings from section 6.

Deploying stays with AWS: `aws amplifygen3 deploy --prebuilt --env <name>` for
a local build (with no path it reads the folder `deploy.output_directory`
names, per the migration guide), or a Git-connected app whose managed build
runs `deploy.build`.

### 5. Diagnostics

Amplify becomes a fourth deploy target in the CLI's checks and in the server's
runtime detection, without widening a public type.

**CLI.** `DeployTargetId` in `packages/cli/src/deploy-runtime.ts` gains
`'amplify'`, `DEPLOY_PLUGIN_PACKAGES` maps `@guren/plugin-amplify` to it, and
`DEPLOY_TARGET_PROFILES` gains:

```ts
amplify: {
  label: AMPLIFY_RUNTIME_LABEL, // 'AWS Amplify'
  hasBunRuntime: false,
  discoveryBlocker: 'Amplify compute runs Node.js 24, where `Bun.Glob` is unavailable.',
},
```

The three existing verdicts (a Bun-only hasher, per-process stores, filesystem
provider discovery) then apply unchanged in `guren doctor`, `guren check` and the
build, advisory as they are today. `judgeDeployVerdicts()` gains a fourth,
`deploy-websocket-unsupported`, judged only when Amplify is among the detected
targets (an app that also installs `@guren/plugin-lambda` is told about Amplify
alone). It reuses `mountsSocketRoute()` from `packages/cli/src/live-props-check.ts`,
moved to a shared module, since today that scan runs only once a controller
imports `live`. The label also goes into the copy `packages/core/src/internal/deploy-check.ts`
keeps of the server's labels.

**Server.** `detectServerlessRuntime()` and `SERVERLESS_RUNTIME_LABELS` are
public exports of `@guren/server` (`packages/server/src/index.ts`), and
`ServerlessRuntimeId` is the type of the returned `id`. Adding `'amplify'` to it
changes a stable return type, which `contributing/semver-guidance.md` allows only
in a major, and breaks consumers with an exhaustive `switch` or a
`Record<ServerlessRuntimeId, …>`. So:

- `packages/server/src/runtime/serverless.ts` gains an internal
  `detectDeployRuntime()` returning `ServerlessRuntime | { id: 'amplify' }`. It
  checks `GUREN_SERVERLESS_RUNTIME === 'amplify'` first, before the Lambda check,
  since Amplify compute may set `AWS_LAMBDA_FUNCTION_NAME`. The marker is Guren's,
  set by the build's wrapper (section 2), so detection does not depend on an
  undocumented AWS variable.
- `detectServerlessRuntime()` keeps its type and returns `undefined` on Amplify.
  It never reports `lambda` there, so `isLambda()` and `getLambdaContext()` stay
  false.
- The session middleware's per-process store warning
  (`packages/server/src/http/middleware/session.ts`) reads
  `detectDeployRuntime()` and an internal label map that includes Amplify, so the
  warning names AWS Amplify.
- The CLI reads `AMPLIFY_RUNTIME_LABEL` from a new internal subpath,
  `@guren/server/internal/serverless`.

Tests cover a plain Lambda environment, an Amplify environment with
`AWS_LAMBDA_FUNCTION_NAME` also set, and a local process.

### 6. Authentication and request identity

On Amplify a request passes through the CDN and the launcher before it reaches
the server `serveAmplify()` starts. Guren's auth defaults assume either
`Bun.serve()` facing the client or Lambda behind API Gateway, so the points
below are settled by the plugin and its guide rather than left to each app.

**The socket peer is not the client.** The launcher reaches the server over a
local socket, so the peer `@hono/node-server` sees is the launcher. Guren reads
the peer through `ctx.env.server.requestIP()`, which only `Bun.serve()`
supplies, in three places: the rate limiter's default key
(`packages/server/src/http/middleware/rate-limit.ts`), the auth scaffold's
throttle (`clientIp()` in `packages/cli/templates/scaffold/auth/app/Http/Middleware/AuthThrottle.ts`),
and `createLoopbackGuard()` (`loopback-guard.ts`), which keeps the MCP endpoint
and the Dev Center to local callers. `serveAmplify()` must not shim
`requestIP()` with the socket's remote address: every request from the internet
would then look like loopback to the guard. With no peer the guard fails
closed, which is the right answer here. Those endpoints are already off under
`NODE_ENV=production`, and the guide says never to set
`GUREN_ALLOW_UNVERIFIED_PEER` on Amplify. A test in PR 2 pins that the env
`serveAmplify()` hands Hono carries no `requestIP`.

**Rate limits key on the fourth `X-Forwarded-For` entry from the end.** With no
peer, `createRateLimitMiddleware()`'s default key puts every client of a route
in one bucket and warns once, and the auth scaffold's throttle keys every login
as `unknown|<email>`, so a few failed attempts against one address lock it for
everyone. The adapter README places the client fourth from the end of
`X-Forwarded-For`, which is `trustProxy: { hops: 4 }` in Guren's terms (hops count
from the right). Two changes follow:

- The auth scaffold's `clientIp()` reads `resolveClientIp(ctx, trustProxy)`,
  with `trustProxy` built from an optional `TRUST_PROXY_HOPS` (a positive
  integer; unset keeps today's socket read). `resolveClientIp()` is a public
  export since v2.38.0 (#1430), so the template uses no unreleased API. The file
  is installed into apps with and without `config/env.ts`, so it reads
  `process.env.TRUST_PROXY_HOPS` directly, as `app/Auth/AppUrl.ts` reads
  `APP_URL`, and the templates that have `config/env.ts` also declare the key
  there. The blog template carries the same file byte for byte
  (`tests/scaffold-blog-sync.test.ts`), so both change together. Existing apps
  get a one-line edit in the guide.
- The Amplify guide sets `TRUST_PROXY_HOPS=4` per environment and passes the same
  `trustProxy` to any `createRateLimitMiddleware()` the app declares.

No Gen 3 page promises that an environment runs a single instance, and the
default rate-limit store lives in process memory, so counts may be per instance. The guide requires a shared store
(`RedisRateLimitStore` from `@guren/core/redis`). The hop count is AWS's
statement; the spike confirms it and that a client-sent `X-Forwarded-For` entry
cannot move the key (Open Question 5).

**Host, scheme and `APP_URL`.** The launcher already rewrites `Host` from the
first `X-Forwarded-Host` value. If the CDN overwrites that header, the server
sees the public host. If it appends, the client chooses the `Host` Guren sees.
Guren cannot tell the two apart, so exact production host authorization stays
on, and the spike sends a forged `X-Forwarded-Host` to every hostname an
environment answers on (Open Question 5). Three parts of Guren key on the host:

- the templates' `config/http.ts` admits only `APP_URL`'s hostname, with any
  numeric port, and exempts `/health`;
- the Inertia back-redirect accepts a `Referer` on the request host or
  `APP_URL`'s host and redirects to a relative path (`refererHosts()` in
  `InertiaServiceProvider.ts`);
- the auth scaffold builds emailed links from `APP_URL` alone and fails closed
  without it (`app/Auth/AppUrl.ts`).

An environment can answer on more than one hostname: its default domain, a
custom domain, and any deployment-specific URL. One `APP_URL` names one of them.
The guide sets `APP_URL` to the environment's canonical HTTPS URL and lists any
other hostname the app should answer on in `allowedHosts` explicitly; host
authorization refuses the rest with 403. A wildcard such as
`*.amplifyapp.com` is never suggested, since it admits every other Amplify app.
OAuth providers get one `redirectUri` per environment. A branch environment
with no `APP_URL` fails the boot (`Env.url().requiredInProduction()` in the
templates' `config/env.ts`), which is correct.

Rebuilding each request URL with `https:` (section 2) also covers URLs Guren
builds from the request, most visibly the `X-Inertia-Location` of an asset
version mismatch, which is `request.url` (`InertiaEngine.ts`). The opt-in
`createForceHttpsMiddleware()` reads `X-Forwarded-Proto` before the URL; the
guide says it is unnecessary on Amplify and mentions it only once the spike has
seen what the CDN sends.

**Caching.** The edge stores a compute response only when its `Cache-Control`
allows shared caching, and cookies are not in the default cache key. A
personalized response that sets no cookie, such as a partial Inertia reload or
a JSON response to a bearer token, would be cached and served to the next
visitor of the same URL if the app sent `s-maxage`. Leaving out a cache rule in
the manifest does not prevent that. `serveAmplify()` therefore adds
`Cache-Control: private, no-store` to every response that has none, redirects
included. An app that wants a response cached at the edge sends its own
`Cache-Control` with `s-maxage`, and the guide says that header is then the
app's promise that the response is the same for everyone.

**Cookies, CSRF and runtime state.** The session cookie's `Secure` flag follows
`NODE_ENV=production` (`defaultCookieSecure()` in `session.ts`), not the request
scheme. CSRF tokens are signed and checked against the session or a
double-submit cookie, and the check reads no `Origin`. Neither changes behind
the proxy. What changes is that state must survive across instances: a stable
`APP_KEY` per environment, stored as a secret; a persistent session driver
(database, Redis or the cookie driver), since the default store is per process;
and a shared OAuth state store, since `OAuthManager` defaults to
`MemoryOAuthStateStore`. The existing per-process-store verdict reports the last
two. `GUREN_TESTING` stays unset in every hosted environment, previews included,
since it enables the `X-Testing-User` header.

**Amplify's access control.** An environment protected through IAM Identity
Center or OIDC puts a sign-in in front of Guren. Two things need checking
(Open Question 7): whether a request's own `Authorization` header still reaches
the app, and whether the gate's session cookie does. The second matters because
Guren exempts a bearer request from CSRF only when it carries no `Cookie` header
at all (`csrf.ts`), so an API client behind the gate would start failing CSRF
checks. The guide says nothing about combining the two until the spike answers.

### 7. Delivery

| PR | Content | Done when |
|---|---|---|
| 0 | This RFC | Accepted |
| 1 | Spike: a Postgres app generated with `create-guren-app` (`--db postgres`), bundled by hand in the layout of section 3, packaged with `contributeServer({ trace: false })`, deployed to a disposable environment both with `aws amplifygen3 deploy --prebuilt <path> --env preview` and from a connected Git branch. Results recorded in Appendix A of this RFC. | A response produced by Guren comes back through both paths, and Open Questions 1 to 7 have answers. If only the prebuilt path works, Appendix A records it and this RFC's scope and announcement are revised before PR 2 |
| 2 | `packages/plugin-amplify/`: `serveAmplify()`, `buildAmplifyOutput()`, `amplify:build`. Tests for the manifest and route order (against AWS's emulator), document headers, regex validation, SSR staging, the SQLite refusal, stub selection, the SDK install, the publish sequence (second build, failed rename, concurrent builds), the wrapper's env, and the `serveAmplify()` contract of section 2. Cold start measured on the bundle under Node 24, with Guren resolved from published-style `dist` as `.claude/rules/common-pitfalls.md` describes. A changeset for the new package, and `gurenPlugin.compatibility` in its manifest, which `audit:plugin-compat` requires | Fixtures generated with `create-guren-app --db postgres` in `--mode spa`, in `--mode ssr --auth`, and with `--blueprint api` build and pass the preview checks below |
| 3 | `plugin-amplify.ts` installer, the CLI and server diagnostics of section 5, the WebSocket verdict, the auth scaffold and blog `clientIp()` change, `TRUST_PROXY_HOPS`, their tests. Changesets for `@guren/cli`, `@guren/server` and `@guren/core` | `guren plugin @guren/plugin-amplify` on a fresh app produces a deployable app |
| 4 | `packages/plugin-amplify/README.md`, `docs/{en,ja}/guides/deployment.md` and `docs/{en,ja}/guides/serverless.md`, the npm trusted publisher for the package (bound to the repository's `npm` environment) | A packed, out-of-workspace install of `@guren/cli`, `@guren/plugin-amplify` and its `/server` entry builds and serves a fixture; release |

The template changes in PR 3 touch `packages/cli/templates/**` and
`packages/create-app/templates/**`, so that PR runs `audit:starter-template` and
the starter smokes. Whether the release must republish `create-guren-app`
follows from `scripts/plan-create-app-bump.ts`, which the release checklist runs.

Each fixture carries a reachable PostgreSQL, a secret `APP_KEY`, `APP_URL`, a
database session driver, a Redis rate-limit store and `TRUST_PROXY_HOPS=4`. The
preview checks for PR 2 and the release, run on a prebuilt upload and on a
Git-connected build with the AWS CLI and adapter versions recorded:

- SSR text present in the initial HTML with JavaScript disabled (a 200 also
  comes back when SSR falls back to the client), CSS applied, a lazy page's
  chunk loads, Inertia navigation works;
- the artifact also serves SSR when started locally from a working directory
  other than its own, and a non-empty migration applies from it;
- login, then a CSRF-protected mutation, then logout, with requests spread over
  more than one instance; an OAuth callback that lands on a different instance
  from the redirect;
- the same URL requested repeatedly as a guest and as two signed-in users,
  covering an HTML visit, a full Inertia JSON response and a partial reload,
  including a response that sets no cookie: no user ever sees another's
  response;
- the login throttle limits one client without limiting another client using the
  same email, across instances; a client-sent `X-Forwarded-For` or
  `X-Forwarded-Host` changes neither the throttle's key nor host
  authorization's answer, on every hostname the environment answers on;
- a static SVG, HTML and XML file each carry `Content-Disposition: attachment`
  and `X-Content-Type-Options: nosniff`; an app route under a static directory
  name still reaches the app; a missing hashed chunk is a 404;
- the S3 driver stores and reads a file from the built artifact;
- a multipart upload of a few megabytes, under the 6 MB request quota, arrives
  intact through the rewritten request URL;
- an SSE route sends two chunks a few seconds apart, and both arrive before the
  response completes; the client then disconnects and reconnects;
- the effective request timeout, measured.

### 8. Amplify's backend

An app may keep its database anywhere the compute can reach, using
`createPostgresDatabase` or `createMysqlDatabase` as today; Gen 3's VPC
connector covers a private one. Amplify's managed PostgreSQL is different: it
connects through `@aws-amplifygen3/db-js` with a token good for opening
connections for up to an hour, and Amplify sets no `DATABASE_URL` in a
deployment. Its deployments apply the SQL files in `migrations/`, and the docs
tell users not to let an ORM apply schema. Guren's Postgres factory takes a URL
and can apply pending migrations at boot. Bridging the two touches
`@guren/orm`'s public options, so it gets its own RFC once this one has a
working deployment to build on. Amplify's sign-in is likewise not wired: a Guren
app already has its own auth, and running both is not something to encourage.

## Alternatives Considered

**Extend `@guren/plugin-lambda` with an Amplify mode.** It already bundles for
Node, stages SSR and picks SQL drivers. It also exports four Lambda handlers,
pins `import.meta.url` under `/var/task`, leaves `@aws-sdk/*` to the Lambda
runtime, and ships a CDK construct. One package would then hold two runtime
contracts and two artifact formats, and every change to one would need a test
for the other. The shared pieces already live in
`@guren/core/internal/deploy-build`, which is where any further sharing goes.

**Use the adapter's `packageServer()` and let it own the artifact.** Simpler,
and enough for an API-only app. It places compute ahead of static routes and
traces dependencies, so a Guren app with assets would have its static files
shadowed and its SSR chunks dropped, and a second code path for API-only apps is
not worth keeping.

**Static frontend on Amplify, Guren API on Lambda.** Works today for a genuine
SPA. An Inertia app renders its first page on the server and keeps its session
and CSRF cookies on the Guren origin, so uploading `public/` alone deploys
nothing usable.

**Run Bun inside the compute package** (a `bun build --compile` executable
started by a Node entry). It would keep `Bun.serve()` and `Bun.password`, but
the launcher expects a Node module, the executable adds tens of megabytes
against the 512 MB package limit, and nothing in AWS's documentation supports
it. Node 24 is close to what Lambda users run already, and `DefaultHasher`
writes portable scrypt by default on every runtime.

**Widen `ServerlessRuntimeId` in a major.** Cleaner types, but it takes a major
of `@guren/server` and `@guren/core` for a deploy target, and every caller that
only wants to know "is this Lambda" gains a case it does not care about. The
internal detector of section 5 gives the session warning and the CLI what they
need without touching the public type.

**Wait for AWS to list a generic-server path as supported.** The adapter's
source and changelog are at 1.0.0 and the spike is cheap. Waiting would leave
AWS users without a hosted path for no gain; the RFC instead gates the
announcement on the spike.

## Migration Path

Additive. No public type changes. One behaviour changes:
`detectServerlessRuntime()` returns `undefined` rather than `lambda` inside
Amplify compute that sets `AWS_LAMBDA_FUNCTION_NAME`, which only a process built
by `guren amplify:build` can be. The auth scaffold's `clientIp()` gains an
optional `TRUST_PROXY_HOPS`; unset, it reads the socket as before.

Lambda users are not asked to move: the two plugins serve different needs
(Lambda for queue workers, schedules and CDK-managed stacks; Amplify for
Git-push hosting), and an app may use both.

An app moving from Bun to Amplify hits the same runtime limits as Lambda, which
`guren doctor` reports from configuration and source: an explicit
`ScryptHasher` or `hasher: 'argon2'`, in-memory stores, and filesystem provider
discovery (list providers in `createApp({ providers })`). It does not inspect
stored password rows: rows a Bun process wrote as Argon2id or bcrypt need a
rehash on Bun, or a reset, before cutover. An app on SQLite moves to PostgreSQL
or MySQL first.

## Open Questions

1. **The request timeout.** The quotas page publishes 60 s per hosting
   invocation; the adapter README's 30 s default and 3 to 900 s range describe
   the adapter, not a hosted setting. The plugin documents 60 s as the ceiling,
   and the spike measures the effective value.
2. **Response limits.** No Gen 3 page states a maximum response body for
   ordinary or streamed responses. The spike records what it observes, kept
   apart from AWS guarantees.
3. **Generic-server support across both deploy paths.** Does a Git-connected
   build provision a generic server the way a prebuilt upload does, given the
   migration guide's advice for unlisted frameworks? PR 1 is not done without
   an answer.
4. **The managed build's Bun.** Lockfile detection is documented; which Bun
   version runs, and whether the app can pin it, is not.
5. **Request identity at the edge.** On the default domain, a custom domain and
   a deployment-specific URL: whether the CDN overwrites or appends a
   client-sent `X-Forwarded-Host` and `X-Forwarded-For`, and whether the client
   is fourth from the end of `X-Forwarded-For` in every case.
6. **The scheme.** Does any plain-HTTP request reach compute, or does the CDN
   redirect it first? `serveAmplify()` assumes the latter.
7. **Access control.** With IAM Identity Center or OIDC protection on, does a
   request's own `Authorization` header reach the app, and does the gate's
   cookie?
8. **Manifest behaviour on the CDN.** The emulator applies route `headers` to a
   static target, runs `fallback` on a static miss and matches the raw path;
   does the CDN do the same? Is there a limit on the number of routes? If route
   headers do not reach static files, document files move to compute
   (section 3). If routes are limited, the build falls back to one prefix route
   per top-level directory, document files move to compute, and the collision
   is documented.
