---
paths:
  - ".github/**"
  - "scripts/**"
  - "examples/*/e2e/**"
  - "examples/*/playwright*"
  - "packages/cli/src/vite/**"
  - "packages/create-app/templates/**/bin/serve.ts"
  - "packages/*/scripts/**"
---

# CI, smoke scripts and E2E

## CI Environment

- **Never use `bunx guren` in CI.** The npm `guren` package is a placeholder: its bin prints how to create an app with `bunx create-guren-app` and exits 1, so `bunx guren` works only where an installed `@guren/cli` provides `.bin/guren`. Use `bun packages/cli/src/bin.ts` directly. A smoke's `['bunx', 'guren', …]` passes locally only because the temp app's `file:` link to packages/cli provides that bin, a link CI cannot be trusted to have. `audit:workspace-scripts` covers three scopes: workspace `package.json` scripts, spawn shapes under `scripts/**/*.ts` (argv arrays, `$` shell templates, `exec`/`spawn` calls), and command lines in `scripts/**/*.sh`. It does **not** read `.github/workflows/*.yml` shell steps or `packages/*/src`, so the rule is wider than the gate there.
- **Vite route-types plugin resolves `@guren/cli/bin` and spawns it with `bun` directly** (never `bunx guren`; see the bullet above). It still skips generation when `process.env.CI` is set — CI runs codegen as its own step, and watcher-triggered regeneration during E2E would be nondeterministic.
- **E2E webServer in CI uses `bun run e2e:server`** — not `bun run dev` (triggers codegen) and not `bun run dev:server` (runs under `bun --hot`, so the server would reload mid-test if anything touched a watched file).
- **`bun run --cwd` with `bunx` can resolve from npm instead of local.** Use `cd dir && bun ...` or direct paths.
- **A gate that assumes the port it asked for is green on CI for a reason that does not hold locally.** The scaffolded `bin/serve.ts` walks the port forward (dev mode, up to +19) when the one it was handed is busy, and announces that only on stderr. A harness that addresses the port it *requested* therefore reaches whatever else is on it — a server leaked by an earlier run, or a second smoke beside it — while its own app sits one port up; the `/health` probe passes against the stranger, so every later assertion describes an app that was never under test. CI never sees this: fresh container, and the driver runs are sequential steps in one job. **Read the port the app reports binding and address that** (`smoke:golden-path` step 16 parses the startup banner). Checking instead for the *absence* of the "port is in use" warning fails open — it silently stops protecting the moment that warning is reworded, and the warning may not even be written yet when a stranger answers first. **Corollary: when a gate is red only on a developer machine, check what else is listening before reading the assertion literally.**
- **Pin the bind address as well as the port, and address that same literal.** `localhost` resolves to `::1` first on macOS while a `0.0.0.0` bind is IPv4-only, so name-vs-bind mismatches let a request reach a listener you did not mean. An ambient `HOST` moves the bind out from under a hard-coded URL too.
- **`$(curl ...)` under `set -e` dies before your error message runs.** A curl that cannot reach the server exits non-zero, the command substitution fails the assignment, and errexit kills the script — so the assertion's own diagnostic never prints and the run ends on a bare `exit 7`. Capture with `|| rc=$?` and report the code. The inverse is what makes body assertions lie: a 302 or a 500 gives curl exit **0** with a body that merely lacks the needle, so a substring check blames the app for a status it never inspected. Check the status before the body.
- **`bun test --isolate` on Bun 1.4.x runs a retired file's `FinalizationRegistry` cleanup.** JSC queues the cleanup as a `DeferredWorkTimer` ticket and Bun 1.4.0-1.4.2 run it with no realm check, so it lands after the file that created the registry is gone: in a retired realm it surfaces as `Unhandled error between tests` with `0 fail` and exit 1 (fixed upstream in oven-sh/bun#42110, unreleased), and once the retired global has been collected it reads a freed registry, `Segmentation fault at address 0x70` and exit 139 (oven-sh/bun#39994, open). Any registry does it: aws-cdk-lib's wasm-bindgen frees in the `plugin-lambda` CDK test, and one the CLI suite never names (Bun's own builtins carry several, `fs.promises` FileHandles among them). `scripts/test-finalization-registry-guard.ts` (a `test:bun` preload) swaps in an inert registry on 1.4.x; its header says when to delete it. Bun 1.3.14 did not hit either face (#969).

## E2E Tests

- **E2E needs `NODE_ENV=production` for Vite assets but runs over HTTP.** Two CI-specific issues: (1) `VITE_DEV_SERVER_URL` in `.env` forces dev-mode asset serving even with production NODE_ENV — remove the line in CI setup. (2) Cookie `Secure` flag must be disabled when `CI` is set (see `examples/blog/src/app.ts`), otherwise Inertia XHR POSTs fail (CSRF/session cookies rejected over HTTP).
- **Use `storageState` for authenticated tests** — login once in setup, share session across all tests.
- **Avoid asserting specific post titles in lists** — pagination may push them off page 1.
- **Use `page.waitForLoadState('networkidle')` after Inertia navigations** in CI.
