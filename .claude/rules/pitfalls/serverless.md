---
paths:
  - "packages/plugin-{vercel,lambda,amplify,cloudflare}/**"
  - "packages/server/src/lambda/**"
  - "packages/cli/src/plugin-{vercel,lambda,amplify}.ts"
  - "packages/core/src/index.ts"
  - "examples/deploy/**"
---

# Serverless bundling

## Serverless Bundling (Vercel / Lambda)

- **`bun build` inlines `process.env.NODE_ENV` at bundle time** (defaults to `"development"`, regardless of minification). Runtime `NODE_ENV=production` cannot override it. Always pass `--define 'process.env.NODE_ENV="production"'` when bundling server entrypoints for deployment (`@guren/plugin-vercel` does this).
- **Never let a bundle rename a class** — no bare `--minify` on Bun, no oxc `minify: true`, and no esbuild build without `keepNames`. Guren keys durable records on class names: the queue registry stores `JobClass.name` in every queued message, notifications persist `constructor.name` as their `type`, and `HttpException` reports `this.constructor.name`. Mangled, records written by one deploy stop resolving after the next. Use `--minify-whitespace --minify-syntax --keep-names` (or `minify: { whitespace: true, syntax: true, identifiers: false, keepNames: true }`, which both plugins take from `BUN_DEPLOY_MINIFY` in `@guren/core/internal/deploy-build`): syntax minification drops the name of a named class or function expression whose body never refers to it, so `register(class SendMail extends Job {})` reports `.name === ""` and `const Mailer = class SmtpMailer {}` reports `"Mailer"`. `keepNames` belongs *inside* `minify`: a top-level `keepNames` is not a `BuildConfig` field, which TypeScript rejects in a typed literal and Bun ignores in an untyped one. It is **not** a substitute for turning identifier minification off: on Bun 1.3.14 and 1.4.2 it is accepted and silently leaves class names mangled. No flag stops the other rename: when two modules declare the same top-level name, Bun bundles one class as `OrderShipped2`, picked by import order (measured on 1.3.14 and 1.4.2, with and without minification). `reportRenamedNameKeyedClasses` warns when that lands on an unpinned job, event, notification or agent, or on a model. A model has no name to pin and breaks within one deploy: attachments and `morphMany` write `Channel2` while `Model.morphMap` resolves `Channel` (in an in-repo bundle of `examples/blog`, an app `Channel` model collided with the top-level `Channel` broadcasting declares in `@guren/server`; an installed app hits it only when broadcasting stays in the bundle). esbuild is the other way round (measured on 0.28.1): `keepNames` keeps every name, under `--minify` and across such a collision too, while `minifyIdentifiers: false` alone still empties `register(class X {})` and bundles the collision as `OrderShipped2`. wrangler passes `keepNames: keep_names ?? true`, so a wrangler `"minify": true` is safe, and `cloudflare:build` refuses `"keep_names": false` instead. With rolldown/tsdown, `mangle: false` is not enough either: `compress` inlines single-use classes as anonymous expressions (`.name` becomes `""`); use `minify: { compress: { keepNames: { class: true, function: true } }, mangle: false }` (verified against rolldown 1.2).
- **Cold-start work must be measured on a bundle, and against `dist`.** Two traps, both of which produce a confident wrong number. First, running the app with `bun run` loads the module graph file by file, so anything that only lets a *bundler* drop code — `sideEffects`, an import moved behind a branch a `--define` settles — is invisible by construction; a flat result there means the profiler cannot see the change, not that the change did nothing. Measure by bundling with the deploy plugin's own stub set and options, then timing the bundle's cold start. Second, in this monorepo `@guren/*` resolve to `packages/*/src` through the root tsconfig paths, so an in-repo bundle measures a src (or mixed src+dist) graph that no installed app has. Build a fixture outside the workspace holding each package's `package.json` + `dist`, and confirm with `import.meta.resolve` that all three land on `dist/index.js`. Getting that fixture subtly wrong is easy and quiet: giving the copied packages their own `node_modules` lets `@guren/server` resolve back into the checkout, which reported a real -40.9% bundle win as -0.14%. Flatten third-party deps to the fixture's top level instead.
- **SSR bundles must be self-contained on serverless.** Function directories ship without `node_modules`, so externalized `react`/`@inertiajs/react` imports fail at runtime and Inertia silently falls back to CSR. The Guren Vite plugin defaults `ssr.noExternal: true` for SSR builds — don't re-externalize deps in `.guren/ssr` unless the deploy target has them installed.
- **A dependency's per-driver subpath split is undone by any root barrel downstream, and a stub list is the price.** `drizzle-orm/d1` reaches no client, but `@guren/orm`'s root barrel re-exports every dialect's factory, each holding a literal `import('postgres')` / `import('bun:sqlite')` a bundler resolves whether or not the branch can run. Measured (RFC 0022): a D1 worker importing `@guren/orm/d1` bundles with no stubs, and the same worker plus one `import { Model } from '@guren/orm'` fails on all five module specifiers again. `@guren/core`'s allowlist and `@guren/server`'s auth make that root import for every app, so adding subpaths *alongside* the barrel changes nothing; removing the factories from both roots is a major of orm and core. What does work without one is a `workerd` export condition pointing the root at a factory-free build with the same export names (measured, same RFC) — Workers-only, since `Bun.build` on Lambda/Vercel does not select it and the client is load-bearing there. The `vite` / `@guren/cli` stubs stay either way. Do not reopen this without re-running the probe in `packages/plugin-cloudflare/src/wrangler-bundle.test.ts` against a packed tarball.

## Serverless (AWS Lambda)

Guren supports AWS Lambda deployment via `@guren/server/lambda`:

```typescript
// lambda.ts
import app from './src/app'
import { createLambdaHandler } from '@guren/server/lambda'

await app.boot()
export const handler = createLambdaHandler(app)
```

**Key points:**
- `app.boot()` runs once at cold start; the handler reuses the booted app
- `Hash` (`DefaultHasher`) is the default hasher and writes `node:crypto` scrypt on every runtime; Argon2id rows are verified by prefix where `Bun.password` exists and rehashed to scrypt at the next login. `createApp({ auth: { hasher: 'argon2' } })` opts into Bun.password for Bun-only deployments. Never construct `ScryptHasher` or select `'argon2'` in code a Node runtime will run
- Static assets should be served via CloudFront/S3, not Lambda
- Use Redis-backed session/cache/queue stores (not in-memory)
- List providers explicitly in `createApp()` (auto-discovery requires Bun)
