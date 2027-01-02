---
paths:
  - ".oxlintrc.json"
  - "packages/cli/src/oxlint/**"
  - "packages/cli/templates/**/.oxlintrc.json"
  - "**/*.test.ts"
  - "packages/cli/src/add-lint.ts"
  - "packages/cli/src/env-declarations.ts"
---

# Lint

## Lint

- **`bun run lint` is oxlint with type-aware rules, and it needs Node on PATH.** The `oxlint` bin is a Node shim (`#!/usr/bin/env node`), and JS plugins go through Node's module loader — which is also why the plugin under `packages/cli/src/oxlint/` is JavaScript: a `.ts` plugin fails to load under Node. Running the shim with `bun` instead (`bun node_modules/oxlint/bin/oxlint`, or `bunx oxlint` in an app) needs no Node at all, plugins included. Type information comes from `oxlint-tsgolint` (typescript-go), the only type-aware linter that runs on the `typescript` 7 this repo pins; typescript-eslint needs the JavaScript compiler API that package no longer ships.
- **The repo lint runs with `--disable-nested-config`, and must.** `packages/create-app/templates/*/.oxlintrc.json` are scaffold output that name `@guren/cli/oxlint`; oxlint discovers nested configs by default, loads the plugin a second time under the same `guren` name, and fails the whole run with "Plugin name 'guren' is already registered". The flag is on the `lint` / `lint:fix` scripts and in `scripts/lint/hook.ts`; a bare `oxlint` from the repo root reproduces the failure.
- **`typescript/no-floating-promises` cannot see a bare `expect(...).rejects` on a `bun:test` file.** bun-types declares `rejects: Matchers<unknown>` and `toThrow(): void`, so the promise the matcher returns is typed away and the rule stays quiet; 22 such assertions shipped before one was noticed (#656). oxlint's `jest/valid-expect` is syntactic but only recognises `expect` imported from jest or vitest, not from `bun:test`. `guren/await-async-assertion`, a JS plugin under `packages/cli/src/oxlint/` (published as `@guren/cli/oxlint`), is the syntactic and import-agnostic rule that closes the gap. The same lie cuts the other way: `typescript/await-thenable` would flag every *correctly* awaited `bun:test` assertion (281 at the time), so it stays off.
- **`process.env.FOO ?? 'default'` keeps a blank `FOO=` as `''`.** `??` falls back only on `undefined`, so a key present but empty — idiomatic in a `.env.example` that ships `REDIS_URL=` blank, and what a hosting dashboard produces for a cleared variable — passes `''` through and names something that does not exist. Six scaffolded configs shipped it: a session store called `''` (failed the boot), a cache store called `''`, and `Number(process.env.SMTP_PORT ?? 587)` giving port **0**. `guren/no-nullish-env-default` reports a non-empty literal fallback; `?? ''` is left alone because both operators behave the same there. Where an empty value really is a choice (a display name), disable the line with that reason. The rule ships to scaffolded apps too, since the defect lives in scaffold output.
- **A rule the scaffold config enables also judges the docs' code.** `smoke:agent-course` (and `smoke:tutorial`) write each chapter's code blocks into a scaffolded app and run `guren gate`, whose lint stage reads that app's `.oxlintrc.json`. Turning on `guren/no-raw-color` for `resources/js/**` failed `agent-course-smoke` on a `text-white` in chapter 04's `MeetupForm.tsx`, while every template and generator passed. Before enabling a new error-level rule in the scaffold config, run `bun run smoke:agent-course` and `bun run smoke:tutorial` locally.
- **The dangerous auto-fixer rewrites rest-sibling destructuring.** `oxlint --fix-dangerously` turned `const { dependencies, devDependencies, peerDependencies, ...rest } = manifest` into `const { devDependencies, ...rest } = manifest`, which changes what `rest` holds. `no-unused-vars` runs with `ignoreRestSiblings: true` so those names are never reported, and `bun run lint:fix` applies only the safe fixes.
