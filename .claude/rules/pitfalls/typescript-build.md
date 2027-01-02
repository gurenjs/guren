---
paths:
  - "**/tsconfig*.json"
  - "**/tsdown.config.ts"
  - "scripts/*.ts"
  - "package.json"
---

# TypeScript 7, ESM and the build scripts

## TypeScript 7

- **`typescript` ships no JavaScript compiler API** — `require('typescript')` throws. Anything that needs to parse or type-check drives the `tsc` binary (`packages/cli/tests/helpers.ts` `checkTypes` / `resolvedCompilerOptions` and `scripts/check-build-configs.ts` via `tsc -p`, `tsc --showConfig`) or parses with `@babel/parser` (`scripts/fix-dts-extensions.ts`). A new dependency that imports `typescript` at runtime (an old `rollup-plugin-dts`, `typescript-eslint` below its TS 7 line) fails at first use, not at install. `ts-morph` is not in that class: `@ts-morph/common` bundles its own compiler (`dist/typescript.js`, TypeScript 6.0.2 in ts-morph 28, about 12.8 MB unpacked), so it runs beside `typescript` 7 (measured under Bun and Node). What it costs is that bundle in every app that installs the package, a second parser next to the `@babel/parser` scanners, and a compiler one major behind the syntax this repo writes.
- **`rootDir` defaults to the tsconfig directory and is enforced under `noEmit` whenever `rootDir` or `outDir` is explicit.** The root `paths` pull sibling packages into every program, so no `packages/*/tsconfig.json` sets `outDir`/`declaration` any more (tsdown passes its own `--outDir`/`--rootDir`; only `packages/server/tsconfig.build.json` emits, and it clears `paths`). A gate that compiles files from two trees must likewise leave `rootDir` unset. `baseUrl` is gone (TS5102): `paths` resolves from the tsconfig directory, so write targets with `./`.
- **The native declaration emitter writes out-of-`rootDir` files beside their sources.** tsdown runs `tsgo --emitDeclarationOnly --outDir <tmp> --rootDir <package>`; any file the program reaches *outside* that package (a sibling pulled in by the root `paths`) lands as `src/*.d.ts` next to the sibling's source, not in the temp dir, silently (`--noCheck` hides TS6059). One `bun run build cli` used to leave 260 such files across four packages. Every package whose sources import a sibling therefore points tsdown at a `tsconfig.build.json` that layers `tsconfig.build-base.json` (`paths: {}`) over its own config, resolving siblings through `node_modules` to their built declarations; the build order guarantees those exist. Only `tsconfig.build.json` may clear the root `paths`: Bun resolves `@guren/*` per importing file through the nearest `tsconfig.json`, so `paths` in a package's runtime config loads siblings from `dist` while the app loads `src` (two `DrizzleAdapter`s and `database has not been configured`, #558), and `typecheck:build-configs` fails any `packages/*/tsconfig.json` that sets `paths` or extends anything but the root config. `scripts/build-packages.ts` fails a build that leaves untracked `packages/*/src/**/*.d.ts` behind — fix the config, do not add them to `.gitignore`. The other half of the same trade: with `paths: {}`, a sibling the package never *declared* is unresolvable, and `tsgo --noCheck` turns every type inferred from it into `any` rather than failing. `bun run typecheck:build-configs` (part of `typecheck`) runs `tsc -p tsconfig.build.json --noEmit` per package with checking on so that drift fails; a genuinely optional sibling reached only through a dynamic `import()` is **declared as an optional peer** (`peerDependencies` + `peerDependenciesMeta.optional`), which is what makes `paths: {}` resolve it to the sibling's real `.d.ts` instead of leaving it `any` — `@guren/cli` → `@guren/openapi` and `@guren/testing` → `@guren/core` are the two. Neither npm nor bun installs an optional peer automatically, so a user's install is unchanged, and a wide range (`>=1.3.0`) keeps changesets' `onlyUpdatePeerDependentsWhenOutOfRange` from starting a release chain. An optional peer is a *soft* edge for the topological sort: `scripts/workspace-packages.ts` keeps it wherever it can (so `bun run build:list` shows `@guren/core` before `@guren/testing`) and drops it only between packages on a cycle, which is how `@guren/cli` → `@guren/openapi` → `@guren/core` → `@guren/cli` builds without an ignore list. On such a dropped edge a fresh `bun run build` may emit the dependent's declarations before the sibling's `dist/index.d.ts` exists and `tsgo --noCheck` infers `any` there, so keep every value read across it behind an explicit type (`Promise<OpenApiModule>`) and rely on `typecheck:build-configs` after a full build to catch the drift. A *required* dependency that would close a cycle still cannot be declared (that is what `deps.neverBundle` is still for: `@guren/server` → `@guren/cli`). Declaring it also makes it external to the bundle by default, so the matching `neverBundle` entry goes away with the `@ts-ignore`. Subset builds (`bun run build cli`) resolve siblings to whatever `dist/` is on disk — the gate, not the build, is what catches a missing or stale one.

## ESM Compatibility

- **No `require()` in ESM packages.** Use top-level `import` or dynamic `import()`. Bun tolerates `require()` but Node ESM does not.
- **Keep `"type": "module"` and spread `tsdownPreset` (`scripts/tsdown-preset.ts`) in every tsdown config.** It carries `fixedExtension: false` (every `exports` map names `dist/*.js` / `dist/*.d.ts`; tsdown otherwise emits `.mjs` / `.d.mts` on node) and `target` — the header explains both once.

## Build Order & Troubleshooting

`bun run build` runs `scripts/build-packages.ts`, which discovers every package
under `packages/` that has a `build` script, topologically sorts them by their
`dependencies`/`peerDependencies`, and builds them in dependency order —
independent packages run in parallel (`--sequential` opts out). **New packages
(plugins included) need no script wiring** — they are picked up automatically.

```bash
bun run build:list    # print the resolved order without building
```

Discovery and the topological sort live in `scripts/workspace-packages.ts`, shared
with `scripts/test-packages.ts` (which backs `test:bun`). Runtime dependencies
and required peers determine build order. Optional plugin
peers are loaded on demand and do not impose build order. The CLI reads shared
contracts from the server package; core supplies the public facade and CLI bin.
Any dependency cycle fails the build with an explicit error.

The same module also answers "what version did this manifest declare at a git
rev" (`manifestAtRev` / `versionOf`), which is how the release gates in
`scripts/` tell a version that moved from one that did not. `versionOf` carries
the rule that an unreadable manifest is *not* a version — a gate that lets one
stand in for a number silently stops gating.

**Stale `.d.ts` issue:** If DTS build fails (e.g., `@guren/core` cannot find `@guren/server` types), old `dist/` artifacts are likely interfering. Run:
```bash
bun run build:clean   # remove each package's dist/ then build
```

**Rule:** Always use `bun run build:clean` instead of `bun run build` when:
- Building after switching branches
- Building after pulling large changes
- DTS build fails with "could not find declaration file" errors

## Package-Specific Builds

```bash
bun run build server   # Build @guren/server only
bun run build cli orm  # Build a subset, still in dependency order
```

Named shortcuts (`bun run build:server`, `build:orm`, `build:cli`, …) remain for
the long-standing packages.
