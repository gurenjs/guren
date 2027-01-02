---
paths:
  - "packages/cli/src/deploy-runtime.ts"
  - "packages/server/src/lambda/index.ts"
  - "packages/server/src/auth/password/NodeHasher.ts"
  - "packages/cli/src/deploy.ts"
  - "packages/cli/tests/deploy*.test.ts"
---

# Deploy runtime verdicts

## Files

- `packages/cli/src/deploy-runtime.ts`: The one deploy-runtime reading *and* its verdicts (`readDeployRuntime()` then `judgeDeployVerdicts()`, both behind `checkDeployRuntime`): a Bun-only hasher, in-memory stores, filesystem provider discovery on Workers/Lambda/Vercel/Amplify, and for Amplify alone a mounted `webSocketMiddleware()` (`socket-route.ts`, the scan the live-props check shares; RFC 0045 §5). The Amplify label comes from `@guren/server/internal/serverless`, where `detectDeployRuntime()` reads the `GUREN_SERVERLESS_RUNTIME=amplify` marker the plugin's build sets, so the public `ServerlessRuntimeId` does not widen. `guren doctor` maps them onto its checks, `guren check` onto advisory results, and the three deploy builds print them through `@guren/core/internal/deploy-check` (RFC 0020 Part 0), so one app cannot get three different answers. Once a deploy target is found it reads the introspected app (RFC 0026 §5, one `introspectApp()` per run): the auth manager's hashers by `requiresBun`, the selected session store's `perProcess` (a plugin driver's from its `gurenPlugin` manifest), a `memory` cache default. Without them (no introspection, a failed one, a section `manifest-section.ts` calls unverified, or no user provider registered while the source calls `auth.attempt()`/`auth.useModel()` or constructs a `ScryptHasher`, which a `useModel()` in `boot()` explains) the verdict is `deploy-password-hashing-unverified` / `deploy-runtime-stores-unverified` with `evidence: 'none'`, never a source judgement. The source scan holds what the manifest does not carry: target detection (the plugin in `package.json`, or the Lambda adapter imported in source), provider discovery (a discovered provider registers as `app.register`, like an explicit one), OAuth state stores, explicit `Memory*Store` constructions, a hand-mounted `createSessionMiddleware`, `autoSession: false`, and the backed stores a `sessionOptions.store` factory could build. It reads *constructions*, never intent. `checkDeployRuntime(cwd)` introspects by default (a `fresh` run of its own, capped at 10 s); `readDeployRuntime()` only when given `introspect`. `analyzeDeployRuntime()` and `judgeDeployRuntime()` are the deprecated public names (`deploy-runtime-analysis`). The manifest is read with the local `.env`, so every verdict stays advisory
- `packages/server/src/lambda/index.ts`: AWS Lambda adapter
- `packages/server/src/auth/password/NodeHasher.ts`: Node.js-compatible password hasher
