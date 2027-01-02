---
paths:
  - "packages/cli/src/dependency-*.ts"
  - "packages/cli/src/audit-deps*.ts"
  - "packages/cli/src/bun-runtime.ts"
  - "packages/cli/src/trust-boundary.ts"
  - "packages/cli/src/commands/deps.ts"
  - "packages/cli/tests/dependency-*.test.ts"
  - "packages/cli/tests/audit-deps*.test.ts"
---

# Dependency tree, exposure, advisories (RFC 0039)

## Commands

- `bunx guren deps:why hono`: Every installed version of a package from bun.lock, with the path each direct dependency brings it in by and whether a production install has it (RFC 0039 §3); --json, exits 1 when absent or the lockfile reads incomplete
- `bunx guren deps:exposure --package marked`: Which app files, placements (server/client/ssr/build/test) and routes reach each installed package, through runtime imports and the Application Graph (RFC 0039 §4); a package only @guren brings in is `framework`, --json, exits 1 while a reader is incomplete; also lists the Bun versions and the advisories each is inside (`runtime`, `coverage.runtime`, which the exit code does not count); ends with what the results rest on without checking (RFC 0039 §9, `trustBoundary`), which `guren audit` ends with too
- `bunx guren audit --deps-baseline audit-baseline.json`: Scheduled advisory watch (RFC 0039 §5): exits 1 on a `deps:*` advisory key the baseline (a previous --json report or an array of keys) lacks, ignored ones aside, and on a dependency scan that did not complete; each advisory carries `advisory` (GHSA, every affected range), `exposures` (the deps:exposure entries in range) and `exposureReason` when that list is empty; refused with --no-deps; each advisory also carries `fix` (`update`/`override`/`cooldown-exclude` steps from the npm registry, `verified` only after `bun install --lockfile-only` in a temporary copy of the app resolves no version in range, `--no-fix` skips it); the dependency scan also matches the Bun versions the app runs on (the process, `engines.bun`, `packageManager`, the root Dockerfiles' `oven/bun` images) against `oven-sh/bun`'s repository advisories (RFC 0039 §6): `deps:runtime:<GHSA>` per advisory a version is inside, `deps:runtime-unpinned` for an image short of `<version>@sha256:`, `deps:runtime-scan` when api.github.com did not answer (`GITHUB_TOKEN` lifts the 60-an-hour limit), and the baseline counts and requires that check too
