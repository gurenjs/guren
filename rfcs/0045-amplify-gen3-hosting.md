# RFC: Amplify Gen 3 Hosting (`@guren/plugin-amplify`)

**Author:** Guren contributors
**Date:** 2026-12-02
**Status:** Accepted (2026-12-05; the deciding maintainer explicitly approved the
proposal after the spike of PR 1 and shortened the standard discussion period
before implementation. Open Questions 7 and 9 stay open for the release checks.
**Amended 2026-12-08:** the checks after the 0.1.0 release answered the rest
of Open Question 5; 7 and 9 stay open, Appendix B.)

> AWS relaunched Amplify on 2026-11-30. Its hosting runs one Node.js 24 HTTP
> server per deployment behind a CDN, and AWS ships a generic adapter that
> packages any such server. This RFC adds `@guren/plugin-amplify`: a
> `guren amplify:build` command that bundles a Guren app for Node 24, stages its
> static files, and writes the `.amplify/` artifact Amplify deploys. The first
> release covers HTTP (pages, Inertia, SSR, API routes, SSE). WebSockets, queue
> workers, schedules and Amplify's managed PostgreSQL stay out of scope. Support
> is announced only after a real Guren app answers through both a prebuilt
> upload and a ~~Git-connected build~~ build run by Amplify. **Amended after the
> spike (Appendix A):** both answered, the second from a source upload with
> `aws amplifygen3 deploy`. A push to a connected branch started no build in
> the spike, so the announcement covers the two CLI paths and names push
> deploys only once one has been observed (Open Question 9).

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
  **Amended after the spike:** the effective limit was 25 s to the first byte
  (Appendix A, Open Question 1).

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
  production-style install on the managed builder. (The spike's managed build
  ran `deploy.install`, `bun install --frozen-lockfile`, which installs
  development dependencies too; regular dependencies stay correct for an app
  that installs with `--production`.) Only `/build` and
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
   Amplify compute is not documented, so nothing here depends on it. (The spike
   saw `/var/task` hosted and `.amplify/compute/web` under the emulator, two
   different directories, which confirms the choice.)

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
  left as it is. ~~Open Question 6 confirms~~ The spike confirmed that only
  HTTPS reaches the app: the CDN answers plain HTTP with a 301.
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
   runtime value stand. **Amended in implementation:** the staging directory is
   a `mkdtemp()` under `os.tmpdir()`, outside the app tree altogether, so the
   `bun install` of step 6 cannot be read as part of the app's workspace. The
   adapter copies it to `compute/web/app/`, where the layout above holds.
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
   (**Amended in implementation:** the adapter writes its own launcher as the
   compute's `index.js`, which becomes the manifest's `entrypoint`, and copies
   the staging directory to `compute/web/app/`; the launcher starts
   `app/config/server.js`.)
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
    after the first. **Amended in implementation:** every transient file lives
    in one self-ignoring directory beside the output, `.amplify.build/`: the
    lock (`publish.lock`, holding the builder's process id, waited on while that
    process lives and cleared once it is gone, as `packages/cli/src/file-lock.ts`
    does), and `work-<pid>-<id>` and `prev-<pid>-<id>` directories, the random
    part letting two builds in one process run at once. Only a dead process's
    directories are removed, since a live build owns its work directory before it
    takes the lock.

The manifest is derived from the staged `static/` tree, never from `public/`:
staging moves `public/assets/` to `public/public/assets/` and removes the root
`index.html`, so routes built from the source tree would claim paths with no
file behind them. Routes are first-match-wins:

```jsonc
{
  "version": 1,
  "routes": [
    // Vite's hashed chunks. A miss is a 404 from the static target. The CDN
    // serves every static file with `no-cache` unless a route says otherwise.
    {
      "source": "^/public/assets/.*$",
      "methods": ["GET", "HEAD"],
      "target": { "kind": "static", "cacheControl": "public, max-age=31536000, immutable" }
    },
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
    "web": { "runtime": "NodeJs-24.x", "directory": "compute/web", "entrypoint": "index.js" }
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

**Added after the spike:** the hashed-chunk route sets
`Cache-Control: public, max-age=31536000, immutable`. Without it the CDN sends
`Cache-Control: no-cache` for every static file, Vite's content-hashed chunks
included, so a browser revalidates each one on every visit (Appendix A). The
other static routes keep the CDN's `no-cache`, since their names do not change
when their content does. The spike saw `no-store` on a missing chunk's 404
without a route header; whether a route's `headers` also land on its target's
404 was not tested. If they do, a deploy that has not finished propagating could
leave a year-long cached 404 for a new chunk, so PR 2's preview checks request a
missing chunk under the header, and the header moves to a narrower mechanism if
the 404 carries it. **Amended in implementation:** the value is the static
target's own `cacheControl`, which the manifest schema allows and AWS's emulator
applies only to a file it serves, never to the 404 of a miss. On the CDN, a
present chunk carried `public, max-age=31536000, immutable` and a missing one a
404 without it, on a prebuilt upload and on a build Amplify ran.

What the sources say about these routes, and what is still unconfirmed:

- The manifest schema (`deployment-specification.json`) allows `headers` on any
  route, alongside a separate `kind: "headers"` target that requires them. AWS's
  emulator (`src/emulator/hosting-emulator.ts` in
  `@aws-amplifygen3/deployment-manifest`) layers a route's `headers` over
  whatever its target produces, static files included, "as the Global Router
  does". The `amplify.jsonc` reference says routes there cannot set response
  headers; that is the user-facing file, not the manifest the build writes, but
  the two disagree in spirit, so the spike checks the CDN (Open Question 8).
  **Settled by the spike:** the CDN applies a route's `headers` to a static file.
- ~~If the CDN does not apply route headers to a static target, the build does
  not rely on it: document files are left out of `static/` and copied into the
  compute project's `public/`, where Guren's own static serving adds the same
  headers (`packages/server/src/http/static-documents.ts`), and their routes go
  to compute. The decision is made once, in PR 2, from the spike's result.~~
  **Amended after the spike:** not needed. Document files stay in `static/`.
- The emulator runs a route's `fallback` when a static target finds no file,
  and matches `source` against the raw request path, before percent-decoding.
  Route sources are therefore built from each staged path percent-encoded as a
  browser requests it, then regex-escaped. The CDN does the same and serves the
  file; the emulator does not find it (Appendix A).

PR 2's route tests run against that emulator; the spike checks the same cases
on the CDN. A file name that needs percent-encoding is the one case the
emulator gets wrong, so its test asserts the route `source` the build writes
rather than an emulator response.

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

**Added after the spike.** Three facts from Appendix A go into the printed
next steps and the guide:

- `aws amplifygen3 create` writes `amplify.jsonc` itself, with the `name` and
  Bun's `bun run build` and `dist`. The printed settings replace those two
  values. The managed build reads `deploy.*` from the repository's file, not
  the app-level values `app get` shows.
- The boot fails without `APP_URL` (`Env.url().requiredInProduction()`), and a
  failed boot still reports a successful deploy, then answers 502. Production's
  URL is known in advance (`https://<app>.amplify.app`), so the guide sets
  `APP_URL` before the first deploy. A non-production environment's URL carries
  a random part (`https://<env>-<random>--<app>.amplify.app`) and is known only
  after its first deploy, so the guide deploys once, reads the URL, sets
  `APP_URL` and deploys again.
- A changed environment variable reaches the app only with the next deploy. The
  guide says to redeploy after `aws amplifygen3 var set`.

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
  undocumented AWS variable. **Amended after the spike:** the hosted compute is
  a Lambda function that leaves `AWS_LAMBDA_FUNCTION_NAME` unset while setting
  `AWS_LAMBDA_RUNTIME_API`, `AWS_EXECUTION_ENV` and the other `AWS_LAMBDA_*`
  variables (Appendix A). Today's detector reads only the first, so without the
  marker an Amplify process reads as a local one and the per-process store
  warning stays silent. The marker is what detects Amplify; checking it first
  stays, in case AWS starts setting the function name. No check is added on the
  other `AWS_LAMBDA_*` variables, which a real Lambda function also sets.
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
cannot move the key (Open Question 5). **Confirmed on the default domain:**
four entries every time, a client-sent value prepended, and the scaffold's
throttle with `hops: 4` limiting one client without limiting another
(Appendix A). **Confirmed at the release checks on a custom domain and a
deployment URL too:** the same four entries, the client fourth from the end
over IPv4 and IPv6, a client-sent value prepended (Appendix B).

**Host, scheme and `APP_URL`.** The launcher already rewrites `Host` from the
first `X-Forwarded-Host` value. If the CDN overwrites that header, the server
sees the public host. If it appends, the client chooses the `Host` Guren sees.
Guren cannot tell the two apart, so exact production host authorization stays
on, and the spike sends a forged `X-Forwarded-Host` to every hostname an
environment answers on (Open Question 5). **On the default domain the CDN
overwrites it** (Appendix A); ~~custom domains and deployment-specific URLs were
not tested and stay in the release checks, so host authorization stays on.~~
**Amended after the release checks:** a custom domain and a deployment URL
overwrite it as well (Appendix B). Host authorization stays on all the same:
it is what keeps a deployment URL, which Amplify publishes for every
deployment, from serving the app under a host `APP_URL` does not name.
Three parts of Guren key on the host:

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
guide says it is unnecessary on Amplify ~~and mentions it only once the spike
has seen what the CDN sends~~, since the CDN redirects plain HTTP before compute
(Appendix A).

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
| 2 | `packages/plugin-amplify/`: `serveAmplify()`, `buildAmplifyOutput()`, `amplify:build`. Tests for the manifest and route order (against AWS's emulator), document headers, regex validation, SSR staging, the SQLite refusal, stub selection, the SDK install, the publish sequence (second build, failed rename, concurrent builds), the wrapper's env, and the `serveAmplify()` contract of section 2. Cold start measured on the bundle under Node 24, with Guren resolved from published-style `dist` as `.claude/rules/common-pitfalls.md` describes. A changeset for the new package, and `gurenPlugin.compatibility` in its manifest, which `audit:plugin-compat` requires (**amended in implementation:** the package stays `private` with no changeset until PR 4, so it is first published with its guide and installer. ~~its first publish needs the npm trusted publisher that PR 4 sets up~~ **Amended in PR 4:** npm's trusted publishing cannot create a package, so the release that first carries it publishes it by hand, and the trusted publisher is added after that) | Fixtures generated with `create-guren-app --db postgres` in `--mode spa`, in `--mode ssr --auth`, and with `--blueprint api` build and pass the preview checks below |
| 3 | `plugin-amplify.ts` installer, the CLI and server diagnostics of section 5, the WebSocket verdict, the auth scaffold and blog `clientIp()` change, `TRUST_PROXY_HOPS`, their tests. Changesets for `@guren/cli`, `@guren/server` ~~and `@guren/core`~~ (**amended in implementation:** core's label copy in `internal/deploy-check.ts` labels only `introspectedAs`, which is never `amplify`, so core does not change) | `guren plugin @guren/plugin-amplify` on a fresh app produces a deployable app |
| 4 | `packages/plugin-amplify/README.md`, `docs/{en,ja}/guides/deployment.md` and `docs/{en,ja}/guides/serverless.md`, the npm trusted publisher for the package (bound to the repository's `npm` environment) (**amended in implementation:** the guide is its own page, `docs/{en,ja}/guides/amplify.md`, as Cloudflare's is, and the two pages link to it; the trusted publisher follows the first, manual publish, as PR 2's row says) | A packed, out-of-workspace install of `@guren/cli`, `@guren/plugin-amplify` and its `/server` entry builds and serves a fixture; release |

**PR 1, amended after the spike:** done, with Appendix A as its record. A
response produced by Guren came back through a prebuilt upload and through a
build Amplify ran from an uploaded source, and Open Questions 1 to 6 and 8 have
answers; 7 needs the Pro plan and 9 is new. A push to a connected branch
started no build, so "from a connected Git branch" is met by the source upload
only. The scope stands; the announcement is revised as the summary at the top
says. PR 2 may start.

The template changes in PR 3 touch `packages/cli/templates/**` and
`packages/create-app/templates/**`, so that PR runs `audit:starter-template` and
the starter smokes. Whether the release must republish `create-guren-app`
follows from `scripts/plan-create-app-bump.ts`, which the release checklist runs.

Each fixture carries a reachable PostgreSQL, a secret `APP_KEY`, `APP_URL`, a
database session driver, a Redis rate-limit store and `TRUST_PROXY_HOPS=4`. The
preview checks for PR 2 and the release, run on a prebuilt upload and on a
~~Git-connected build~~ build Amplify runs (a source upload, and a push once
Open Question 9 is answered) with the AWS CLI and adapter versions recorded:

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
  name still reaches the app; a missing hashed chunk is a 404 that carries no
  `immutable` header, while a present one does;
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
by `guren amplify:build` can be. (The spike's compute did not set it, so today
nothing changes there.) The auth scaffold's `clientIp()` gains an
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
   and the spike measures the effective value. **Answered:** 25 s to the first
   byte; a later request answers 504 at 25.1 s. A response that starts
   streaming earlier ran to 40 s. The guide documents 25 s, not 60 s, and sends
   longer work to a queue (dispatched to SQS, run with `@guren/plugin-lambda`)
   or to a response that streams early.
2. **Response limits.** No Gen 3 page states a maximum response body for
   ordinary or streamed responses. The spike records what it observes, kept
   apart from AWS guarantees. **Observed:** responses of 20 MB passed, buffered
   and streamed; a request of about 7 MB was refused with 400, a 3 MB one was
   not.
3. **Generic-server support across both deploy paths.** Does a Git-connected
   build provision a generic server the way a prebuilt upload does, given the
   migration guide's advice for unlisted frameworks? PR 1 is not done without
   an answer. **Answered:** a build Amplify runs serves a generic server as a
   prebuilt upload does, shown with a source upload. Push builds are Open
   Question 9.
4. **The managed build's Bun.** Lockfile detection is documented; which Bun
   version runs, and whether the app can pin it, is not. **Partly answered:**
   1.4.5, the image's default. Pinning was not tried.
5. **Request identity at the edge.** On the default domain, a custom domain and
   a deployment-specific URL: whether the CDN overwrites or appends a
   client-sent `X-Forwarded-Host` and `X-Forwarded-For`, and whether the client
   is fourth from the end of `X-Forwarded-For` in every case. **Answered for
   the default domain:** overwrites `X-Forwarded-Host`, prepends to
   `X-Forwarded-For`, client fourth from the end. ~~Custom domains and
   deployment-specific URLs stay open for the release checks.~~ **Answered at
   the release checks (Appendix B):** a custom domain (`--dns-type manual`) and
   a deployment URL (`https://<deployment-id>--<app>.amplify.app`) behave as the
   default domain does, over IPv4 and IPv6. Production host authorization
   answers 403 on both until the hostname is listed in `allowedHosts`, and a
   forged `X-Forwarded-Host` naming a listed host does not move that answer.
6. **The scheme.** Does any plain-HTTP request reach compute, or does the CDN
   redirect it first? `serveAmplify()` assumes the latter. **Answered:** the
   CDN redirects with 301.
7. **Access control.** With IAM Identity Center or OIDC protection on, does a
   request's own `Authorization` header reach the app, and does the gate's
   cookie? **Open:** access control needs the Pro plan, which the spike did not
   use. The guide keeps saying nothing about combining the two.
8. **Manifest behaviour on the CDN.** The emulator applies route `headers` to a
   static target, runs `fallback` on a static miss and matches the raw path;
   does the CDN do the same? Is there a limit on the number of routes? If route
   headers do not reach static files, document files move to compute
   (section 3). If routes are limited, the build falls back to one prefix route
   per top-level directory, document files move to compute, and the collision
   is documented. **Answered except the limit:** the CDN applies route headers
   to static files, runs `fallback` and serves percent-encoded names. Document
   files stay static. The spike had eight routes, so a limit was not looked
   for.
9. **Push deploys.** With the GitHub App installed and given the repository,
   and `env get` reporting deploy on push enabled for `main`, four pushes over
   24 hours started no build and left no check run (Appendix A). Whether a
   console step is missing, the preview has a defect, or something else is
   wrong is not known. PR 4 retries it on a fresh app before the release, and
   the guide names push deploys only if one is observed. **Still open after
   the release checks (Appendix B):** on a fresh app created with
   `create --git . --git-branch main`, which now sets the production branch and
   deploy on push itself, with the GitHub App given only that repository, three
   pushes to `main` and one to another branch started no deployment in the 3
   to 13 minutes each was watched (a fourth push was not watched), while a source upload of the same commit
   deployed in about 30 s. Both runs were in ap-northeast-1; ~~another region
   was not tried~~ **narrowed afterwards (Appendix B):** a fresh app in
   us-east-2 with its own connected Git connection started no deployment
   from two pushes either, while a deployment of the same branch requested by
   Git ref through the API built the pushed commit. An app created in the
   console behaved the same, and so did both apps after the GitHub App was
   uninstalled and installed again. The Region, the CLI and the App
   installation are not the cause, and Amplify can read the repository
   through the GitHub App; what fails is a push turning into a deployment,
   which only the service's side can show. The guide keeps describing the two
   CLI paths only.

## Appendix A: Spike results (PR 1)

Run on 2026-12-02 (local) and 2026-12-04/05 (cloud), ap-northeast-1, Basic plan,
AWS CLI 2.43.1, `@aws-amplifygen3/adapter-nodejs` 1.0.0,
`@aws-amplifygen3/deployment-manifest` 1.0.0, `@hono/node-server` 2.1.6. The app
was generated with `create-guren-app@1.22.5 --db postgres --mode ssr --auth`
(`@guren/core` ^1.30, `@guren/cli` ^2.42), bundled by a hand-written script in
the layout of section 3 and packaged with `contributeServer({ trace: false })`;
the compute directory came to 4.4 MB. The database was a hosted PostgreSQL
reached over the public internet. Access control (Open Question 7) is a Pro plan
feature and was not tested.

### Local, under AWS's emulator (Node 24.22.0)

| Check | Result |
|---|---|
| Boot through AWS's launcher | OK; the boot-time migration ran; the readiness probe's `GET /` was seen |
| Working directory | `.amplify/compute/web`, not the app root; paths from `import.meta.url` resolved, relative SSR paths would not have |
| SSR | OK, assets under `/public/assets/` |
| `ctx.req.url` | `https://` after `incoming.url` was rewritten |
| Forged `X-Forwarded-Host` | the launcher put it in `Host`; host authorization answered 403 |
| Default `Cache-Control` | `private, no-store` on pages, redirects and 404s |
| Route `headers` on a static document | applied |
| Directory fallback, missing hashed chunk, `POST` under a static directory | app, 404 from static, app |
| Percent-encoded file name (`space%20name.SVG`) | 404: the emulator matches the raw path but looks the file up without decoding it |
| Register, dashboard, logout | OK; both `Set-Cookie` fields kept; logout without a token 403 |
| SSE | three chunks 2 s apart, each before completion |
| Login throttle, stock scaffold | a second client using the same email was locked out (key `unknown\|<email>`) |
| Login throttle with `resolveClientIp(ctx, { hops: 4 })` | the second client was not locked out; a prepended `X-Forwarded-For` entry did not free the first |
| `SIGTERM` | clean shutdown within the launcher's 500 ms grace |

### Hosted, prebuilt upload (`aws amplifygen3 deploy --prebuilt .amplify -e preview`)

| Check | Result |
|---|---|
| `create` without `--git` | detected Bun and wrote `amplify.jsonc` with `bun install --frozen-lockfile`, `bun run build` and `dist`, edited by hand to the spike's build and `.amplify` |
| First deploy | reported success; every request answered 502 because the boot threw on a missing `APP_URL` |
| Environment variable change | not seen by the running deployment; seen after the next deploy |
| Runtime | Lambda underneath: `/var/task/index.js`, working directory `/var/task`, Node v24.22.3, initialization type `native-http` |
| AWS variables in compute | `AWS_LAMBDA_FUNCTION_NAME` unset; `AWS_LAMBDA_RUNTIME_API`, `AWS_LAMBDA_HTTP_ENDPOINT`, `AWS_LAMBDA_FUNCTION_MEMORY_SIZE`, `AWS_LAMBDA_INITIALIZATION_TYPE`, `AWS_EXECUTION_ENV`, credentials and `AMPLIFY_APP_NAME`, `AMPLIFY_ENVIRONMENT_NAME`, `AMPLIFY_DEPLOYMENT_ID` set |
| Hostnames | production `https://<app>.amplify.app`; a non-production environment `https://<env>-<random>--<app>.amplify.app`, known only after its first deploy |
| `ctx.req.url` | `https://<host>/…` |
| Forged `X-Forwarded-Host` | replaced by the CDN with the real host; 200 |
| `X-Forwarded-For` | always four entries: client, a CloudFront edge, an internal 10.x address, a regional address. A client-sent value is prepended, so the client stays fourth from the end, over IPv4 and IPv6 |
| Plain HTTP | 301 to HTTPS from the CDN, before compute, for pages and static files |
| SSR | OK |
| Default `Cache-Control` | `private, no-store` on pages, redirects and 404s; `x-cache: Miss` on every repeat |
| Static files | `Cache-Control: no-cache` on every one, Vite's hashed chunks included |
| Route `headers` on a static document | `Content-Disposition: attachment` and `nosniff` applied by the CDN |
| Percent-encoded file name | 200 (the emulator answered 404) |
| Directory fallback, missing hashed chunk, `POST` under a static directory | app, 404 with `no-store`, app (403 CSRF) |
| Dynamic `/feed.xml`, `HEAD /` | the app's headers; 200 |
| Register, dashboard, logout | OK; both cookies `Secure`; logout without a token 403 |
| SSE | three events 2 s apart, each as sent |
| Request body | 3 MB parsed; about 7 MB refused by the platform with 400 after roughly 260 KB was uploaded |
| Response body | 5, 7 and 20 MB answered 200, buffered and streamed |
| Timeout | 24 s to the first byte: 200. 25 s or more: 504 at 25.1 s. A stream whose first byte comes early ran for 40 s and completed |
| Login throttle with `hops: 4` | the sixth failure 429; a spoofed `X-Forwarded-For` stayed 429; the same email from another client was not locked out |

### Hosted, managed build (`aws amplifygen3 create --git . --git-branch main`)

| Check | Result |
|---|---|
| Connecting GitHub | refused until the AWS Amplify GitHub App was installed on the owner, a browser step |
| Environment branches | not set by `create --git`; set by `app edit --git . --git-branch main` |
| Build configuration | the repository's `amplify.jsonc` (`deploy.install`, `deploy.build`, `deploy.output_directory`), while `app get` kept showing the app-level `bun run build` and `dist` |
| Install | `bun install --frozen-lockfile` from `deploy.install`, development dependencies included |
| Bun | 1.4.5, the image's own; the app pinned none |
| Source upload (`aws amplifygen3 deploy`, built by Amplify) | the same artifact as the prebuilt upload: SSR, document headers, working directory `/var/task`, a 24 s request answered |
| Push to the connected branch | no deployment for four pushes over 24 hours (two empty commits, a `README.md` change, a route change), the GitHub App's access to the repository confirmed and `env get` showing deploy on push enabled for `main`. No check run or commit status appeared on any commit |

### Answers to the open questions

1. 25 s to the first byte, not the published 60 s. A response that starts
   streaming earlier may run longer.
2. Requests above roughly 6 MB are refused by the platform. Responses of at
   least 20 MB pass, buffered and streamed. Both are observations, not AWS
   guarantees.
3. A managed build produces and serves a generic server: `aws amplifygen3 deploy`
   uploads the source, Amplify builds it with the repository's `amplify.jsonc`,
   and the result answers as a prebuilt upload does. A push to the connected
   branch started no build in this spike, and the cause was not found. Open
   Question 9 tracks it.
4. Bun 1.4.5, the build image's default. Pinning was not tested.
5. On the default domain the CDN overwrites `X-Forwarded-Host` and prepends to
   `X-Forwarded-For`, with the client fourth from the end. Custom domains and
   deployment-specific URLs were not tested and stay open for the release checks.
6. The CDN redirects plain HTTP to HTTPS before compute.
7. Not tested (Pro plan).
8. The CDN applies route `headers` to static targets, runs `fallback` on a
   static miss and serves percent-encoded file names. The spike had eight routes,
   so a route count limit was not looked for.

### Spike defect

The spike's build emitted two routes for `favicon.svg`, one as a document route
(with the document headers) and one as a top-level file. Nothing broke, since
the first matched, but PR 2's route builder emits each staged file once and
has a test for it.

## Appendix B: Release checks for Open Questions 5 and 9 (after 0.1.0)

Run on 2026-12-08 against the published packages, ap-northeast-1, Basic plan,
AWS CLI 2.43.3, `@aws-amplifygen3/adapter-nodejs` 1.0.0,
`@aws-amplifygen3/deployment-manifest` 1.0.0. The app was generated with
`create-guren-app@1.22.6 --db postgres --mode ssr --auth` (`@guren/core`
1.30.0, `@guren/cli` 2.43.0), then set up by following
`docs/en/guides/amplify.md` as written: `bunx guren plugin
@guren/plugin-amplify` (0.1.0), `bun add @guren/plugin-amplify`, the two
`amplify.jsonc` values, and `APP_KEY`, `DATABASE_URL`, `APP_URL` and
`TRUST_PROXY_HOPS` through `aws amplifygen3 var set`. The database was a hosted
PostgreSQL reached through its pooler. The shared-state settings of the guide
(database sessions, a Redis rate-limit store) were left out, since neither
question depends on them, and the other preview checks of section 7 (login,
the throttle, SSE, S3, uploads) were not repeated.

### Push deploys (Open Question 9)

| Check | Result |
|---|---|
| Connecting GitHub | `create --git` refused until the AWS Amplify GitHub App was installed on the owner (a browser step), then created the app and both IAM roles |
| Environment branches | set by `create --git . --git-branch main` this time: production tracks `main`, preview `*, !main`, deploy on push enabled on both (the spike needed `app edit`) |
| GitHub App access | only the new repository, confirmed in the account's installation settings |
| Pushes to `main` | three watched (an `amplify.jsonc` commit, an empty commit, a `README.md` change, the last after a successful deployment existed): no deployment in the 13, 3 and 4 minutes watched. A fourth push, of the probe route below, was not watched. On the first commit the only check run was the app's own GitHub Actions workflow; the other commits were not looked at |
| Push to another branch | no preview deployment within 3 minutes |
| Source upload (`aws amplifygen3 deploy -e production`) of the same commit | built and deployed in 25 to 33 s |

Run again on 2026-12-09 in us-east-2 with AWS CLI 2.43.3, on a static app (an
`index.html` copied to `dist/` by its build script) in a new private
repository, to tell the Region apart from the rest:

| Check | Result |
|---|---|
| Git connection | one per Region: us-east-2 had none until GitHub was connected in its console, then listed the repository. The GitHub App is the same one in every Region (`aws-amplify-gen-3`, subscribed to `push` and `pull_request`). The ap-northeast-1 connection now answers `GitConnectionDisconnectedException`; when it changed is not known |
| Environment branches | set by `create --git <url> --git-branch main`: production tracks `main` with deploy on push enabled |
| Pushes to `main` | two (the generated `amplify.jsonc`, then an `index.html` change): no deployment in the 10 and 6 minutes watched, and no check run or commit status on either commit |
| `CreateDeployment` with `SourceConfig.GitSource.GitRef` `main` (an API field the CLI does not expose) | built and deployed the second pushed commit in about 8 s |
| App created in the console (same repository, after the CLI app was deleted) | the deployment the console starts on creation built `main`. Its environment read back the same as the CLI app's (production on `main`, deploy on push enabled). A push to `main`: no deployment in 10 minutes, no check run. The console could not create its own service role (the permission set lacks `iam:GetRoleTemplateVersion`), so it was given one made beforehand with a trust policy like the one the CLI writes |
| GitHub App uninstalled and installed again, with only this repository selected | a push to the console app's `main`, and a push after a second console app was created on the same repository: no deployment in 10 minutes each, no check run. The second app's creation deployment built `main` |

### Request identity and hosts (Open Question 5)

A route excluded from host authorization echoed `Host`, `X-Forwarded-Host`,
`X-Forwarded-For`, `X-Forwarded-Proto` and `resolveClientIp(ctx, { hops: 4 })`.
Each hostname was requested over IPv4 and IPv6, plain and with
`X-Forwarded-Host: evil.example` and `X-Forwarded-For: 203.0.113.9`.

| Check | Default domain | Deployment URL | Custom domain |
|---|---|---|---|
| Hostname | `<app>.amplify.app` | `<deployment-id>--<app>.amplify.app`, one per deployment, shown by `deployment get` and `deployment list` | `amplify-check.<zone>` added with `domain add --dns-type manual` (an ACM validation CNAME, a TXT challenge and a CNAME to the default domain, DNS only), active within the 15 minutes `domain verify --watch` waited |
| `X-Forwarded-Host` | the request's own host; a forged value replaced | same | same |
| `X-Forwarded-For` | four entries, client fourth from the end; a forged value prepended | same | same |
| `X-Forwarded-Proto` | `https` | `https` | `https` |
| `resolveClientIp(ctx, { hops: 4 })` | the client, IPv4 and IPv6, forged or not | same | same |
| Plain HTTP | 301 to HTTPS (Appendix A) | 301 to HTTPS | 301 to HTTPS |
| `GET /` with the stock `config/http.ts` | 200 | 403 | 403 |
| `GET /` with the hostname added to `allowedHosts` as the guide shows | 200 | 403 (not added) | 200, and 200 with a forged `X-Forwarded-Host` |
| A forged `X-Forwarded-Host` naming the allowed host | n/a | 403 | n/a |
| `/health` | 200 | 200 | 200 |

### Defect found

The guide's `bunx guren key:generate | aws amplifygen3 var set APP_KEY --secret`
stored `[log] base64:…` when `CI` was set, because `key:generate` printed
through consola's basic reporter. The deploy reported success and every request
answered 502 (`APP_KEY must be a base64-encoded 32-byte key`). Fixed in
`@guren/cli` by printing the key with `console.log`; with `CI` unset the
command was correct already.
