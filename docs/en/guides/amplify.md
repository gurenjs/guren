# Deploy to AWS Amplify

AWS Amplify hosts a web app behind a CDN and runs its server on Node.js 24. `@guren/plugin-amplify` turns a Guren app into the artifact Amplify deploys: `guren amplify:build` bundles the server for Node 24, stages `public/` and the Vite assets for the CDN, and writes the deployment manifest into `.amplify/`.

Amplify runs one HTTP server per deployment and starts more instances as traffic grows, so the places where a Guren app changes are the ones where state or the client's identity used to come from the process:

| In your app | On Amplify | Where |
|---|---|---|
| Database | PostgreSQL or MySQL the compute can reach | [What runs on Amplify](#what-runs-on-amplify) |
| `APP_KEY`, `APP_URL` and other settings | Per-environment variables | [Environment variables](#environment-variables) |
| Sessions, OAuth state, rate limits | A shared store | [State shared across instances](#state-shared-across-instances) |
| The client's IP address | The fourth `X-Forwarded-For` entry from the end | [Client IP and rate limits](#client-ip-and-rate-limits) |
| `public/` and the Vite assets | The CDN | [Static assets](#static-assets) |

## What runs on Amplify

Every HTTP route of the app runs: Inertia pages with or without SSR, API routes, server-sent events and streamed responses. The API-only blueprint deploys the same way.

Some features need something Amplify hosting does not run:

- **WebSockets.** Amplify refuses connection upgrades, so `broadcast.webSocketMiddleware()` and [live props](./live-props.md) do not work there. `guren doctor` warns when a server file mounts the socket route. Send updates over [server-sent events](./broadcasting.md#server-sent-events-sse) or polling instead.
- **Queue workers and schedules.** The hosting process only answers requests. Dispatch jobs to SQS and run the worker and the scheduler on Lambda, as the [Serverless guide](./serverless.md) describes. An app can use both plugins.
- **SQLite.** The SQLite driver needs Bun, and Amplify serves on Node, so `amplify:build` refuses an app on SQLite. Move it to PostgreSQL or MySQL first.
- **Amplify's managed PostgreSQL and sign-in.** Guren does not connect to them yet. Point `DATABASE_URL` at a database you run elsewhere (a private one through Amplify's VPC connector), and keep the app's own authentication.

## Install

```bash
bunx guren plugin @guren/plugin-amplify
```

The command installs the package, registers `amplifyPlugin()` in `createApp()`, adds `.amplify` to `.gitignore`, scaffolds `src/amplify.ts`, and registers the `amplify:build` command. The entry boots the app once and serves it on the port Amplify assigns:

```ts
import app from './app.js'
import { serveAmplify } from '@guren/plugin-amplify/server'

await serveAmplify(app)
```

The installer then prints the `amplify.jsonc` settings, the variables `APP_URL`, `APP_KEY` and `TRUST_PROXY_HOPS`, and the deploy commands. It never writes `amplify.jsonc`, because the file needs an app name unique in your AWS account and may already hold your backend settings.

## Configure `amplify.jsonc`

If the app does not exist on Amplify yet, `aws amplifygen3 create` creates it and writes `amplify.jsonc` with Bun's defaults (`bun run build` and `dist`). Replace those two values so Amplify runs the Guren build and uploads its output:

```jsonc
{
  "deploy": {
    "build": "bunx guren amplify:build",
    "output_directory": ".amplify"
  }
}
```

A build that Amplify runs reads these values from the `amplify.jsonc` in your source, not from the app settings `aws amplifygen3 app get` shows.

## Environment variables

Set these per environment with `aws amplifygen3 var set`. `--secret` reads the value from standard input, so it never reaches your shell history:

```bash
bunx guren key:generate | aws amplifygen3 var set APP_KEY --secret -e production
printf '%s' "$DATABASE_URL" | aws amplifygen3 var set DATABASE_URL --secret -e production
aws amplifygen3 var set APP_URL https://my-app.amplify.app -e production
aws amplifygen3 var set TRUST_PROXY_HOPS 4 -e production
```

Replace `my-app` with your app's name.

- `APP_KEY` signs the session cookie, and under the cookie session driver encrypts the session itself. Keep one stable key per environment. To rotate it, list the old key in `APP_PREVIOUS_KEYS`; replacing it outright signs everyone out.
- `APP_URL` is the environment's canonical HTTPS URL. The app refuses to boot without it in production, and Amplify still reports the deploy as successful and then answers every request with 502.
- `TRUST_PROXY_HOPS` tells the login throttle where the client's address is ([Client IP and rate limits](#client-ip-and-rate-limits)).

A changed variable reaches the app only with the next deploy, so deploy again after `var set`.

The production URL is known in advance: `https://<app>.amplify.app`, with your app's name. Any other environment's URL carries a random part (`https://<env>-<random>--<app>.amplify.app`) and is known only after its first deploy. Deploy it once, read the URL, set `APP_URL`, and deploy again.

Leave `GUREN_TESTING` unset in every environment, previews included: it lets a request choose its own signed-in user.

## Build and deploy

Build locally and upload the artifact:

```bash
bunx guren amplify:build
aws amplifygen3 deploy --prebuilt -e production
```

With no path, `--prebuilt` uploads the directory `deploy.output_directory` names. Without `--prebuilt`, `aws amplifygen3 deploy` uploads your source and Amplify runs `deploy.build` itself.

`amplify:build` runs the app's `build` script when there is one, then bundles the server with its SSR chunks and migrations, stages the static files, and validates the manifest. Before it stages the artifact, it runs the deploy-runtime checks `guren doctor` reports and warns, without failing, on in-memory stores, a Bun-only password hasher, and filesystem provider discovery. Pending migrations apply when the server boots, as they do locally.

The bundle keeps the database client `config/database.ts` creates and leaves the others out. To choose the clients yourself, name them:

```bash
bunx guren amplify:build --database postgres,mysql
```

## State shared across instances

Requests for one user may reach different instances, so nothing that must survive between requests can live in process memory:

- **Sessions:** run `bunx guren add session`. Its `config/session.ts` uses the `database` store when `SESSION_DRIVER` is unset; Redis and the cookie driver work too.
- **OAuth state:** pass a `DatabaseOAuthStateStore` in `config/oauth.ts`, as the [Cloudflare guide](./cloudflare.md#sessions-and-oauth-state-must-be-database-backed) shows.
- **Rate limits:** the default store counts per process. Add `store: new RedisRateLimitStore(redis)` (from `@guren/core/redis`) to the `createRateLimitMiddleware()` call inside `authThrottle()` in `app/Http/Middleware/AuthThrottle.ts`, and to every limiter the app declares.

`guren doctor` reports an in-memory session or OAuth state store.

## Client IP and rate limits

The server sees Amplify's own proxy as the peer of every request. On every hostname an environment answers on (its `amplify.app` URL, a custom domain, and each deployment's own URL), the client's address is the fourth entry from the end of `X-Forwarded-For`: the three after it are Amplify's proxies, and a value the client sends is added in front of it, so the client cannot move it.

The login throttle that `guren add auth` generates reads `TRUST_PROXY_HOPS`. Set it to `4` on Amplify, as above. Without it, the throttle sees no client address and counts every attempt for an email together, so a few failed attempts lock that email out for everyone.

Pass the same setting to any limiter the app declares:

```ts
createRateLimitMiddleware({ limit: 60, trustProxy: { hops: 4 }, store: new RedisRateLimitStore(redis) })
```

An app generated before the throttle read `TRUST_PROXY_HOPS` has its own `clientIp()` in `app/Http/Middleware/AuthThrottle.ts`. Make it return `resolveClientIp(ctx, { hops: 4 })`, imported from `@guren/core`.

Never set `GUREN_ALLOW_UNVERIFIED_PEER` on Amplify. With no peer address, the development endpoints refuse every caller, which is the right answer there.

## Hosts and HTTPS

Production host authorization in `config/http.ts` admits only `APP_URL`'s hostname and answers any other `Host` with 403 (`/health` is exempt). An Amplify environment answers on more hostnames than that:

- each custom domain you add;
- one URL per deployment (`https://<deployment-id>--<app>.amplify.app`, shown by `aws amplifygen3 deployment get`), which changes with every deployment.

The CDN replaces a client's `X-Forwarded-Host` with the hostname it was reached on, so an unlisted hostname answers 403. Leave deployment URLs unlisted, and add each custom domain the app should serve to the production branch of `config/http.ts`:

```ts
    : env.APP_URL
      ? { allowedHosts: [`${new URL(env.APP_URL).hostname}:*`, 'www.example.com:*'], exclude }
      : false,
```

Do not add a wildcard such as `*.amplify.app`: it admits every other Amplify app. Give an OAuth provider one redirect URI per environment.

The CDN redirects plain HTTP to HTTPS before a request reaches the app, and the plugin hands each request to Guren with an `https:` URL. The app already sends `Strict-Transport-Security` in production, so `createForceHttpsMiddleware()` is unnecessary.

## Caching

The CDN caches a server response only when its `Cache-Control` allows shared caching, and cookies are not part of its cache key. So `serveAmplify()` sends `Cache-Control: private, no-store` with every response that sets none, redirects included.

To have a response cached at the edge, send your own `Cache-Control` with `s-maxage`. That header is then your promise that the response is the same for every visitor: a partial Inertia reload or a JSON response for a bearer token may set no cookie, and the CDN would then serve it to the next visitor of the same URL.

## Static assets

`public/` and the Vite build are served by the CDN, ahead of the app. Vite's hashed chunks are sent with `Cache-Control: public, max-age=31536000, immutable`, and a missing chunk is a 404 without it. The types a browser renders as a document (`.html`, `.htm`, `.svg`, `.xhtml`, `.xml`) get `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, as when the framework serves `public/` itself.

For `GET` and `HEAD`, a static file wins over an app route at the same path. A route the app registers under a static directory's name still reaches the app when no file matches, except under `/public/assets/`, where a miss is a 404.

## Limits

Measured on the Basic plan, ap-northeast-1:

| Limit | Value |
|---|---|
| Time to the first response byte | 25 s; later, the CDN answers 504. A response that starts streaming earlier may run longer |
| Request body | Bodies above about 6 MB are refused with 400 |
| Response body | At least 20 MB, buffered and streamed |
| Compute package | 512 MB (AWS quota) |
| Memory | 2,048 MB (AWS quota) |

Send work that takes longer than 25 s to a queue, or to a response that starts streaming early.

## The `tar` advisory

`@aws-amplifygen3/adapter-nodejs` 1.0.0, which the build uses, still pulls in `tar` 7, and `guren audit` reports its advisories as high. The packager loads `tar` only in commands the build never runs. To clear the report, override it in `package.json` and run `bun install`:

```json
{
  "overrides": {
    "tar": "^8.0.5"
  }
}
```

## Next steps

- Read the [Deployment guide](./deployment.md) for the checks that apply to every target.
- Follow the [Production Operations Runbook](./operations.md) once the app is live.
