# Canary Failure Triage Rules

This document defines how to respond when the nightly canary workflow fails.

## Severity Levels

### P0 — Blocking (fix within 24 hours)
- **Build failure**: `bun run build` fails → core framework is broken
- **Test regression**: previously passing tests now fail → code regression
- **Fresh app smoke failure**: `smoke:starter` fails → new users cannot scaffold apps

### P1 — High (fix within 48 hours)
- **Golden path smoke failure**: `smoke:golden-path` fails → primary workflow broken
- **Upgrade smoke failure**: `smoke:upgrade-existing-app` fails → upgrade path broken
- **Typecheck failure**: `bun run typecheck` fails → type regression

### P2 — Medium (fix within 1 week)
- **Audit failure**: any `audit:*` step fails → convention drift
- **Bundle budget failure**: `audit:bundle-budgets` fails → output size regression
- **Performance baseline failure**: `perf-baseline` fails → a server bundle, the core import graph or the blog build grew, or requests got slower (see below)
- **Packed artifact failure**: `smoke:starter:packed` fails → npm packaging issue

### P3 — Low (fix in next sprint)
- **Docs audit failure**: `audit:docs` fails → documentation out of sync
- **Web app build failure**: web site build fails → docs site issue only

## Performance Baseline

The `perf-baseline` job runs `bun run perf:baseline measure --out <file>` (`scripts/benchmarks/perf-baseline.ts`) and compares the result with the baseline the last accepted run on `main` uploaded. Except for the last item, it records only numbers that do not depend on how fast the runner is:

- the size and module count of a deploy-shaped server bundle (the `lambda:build` options and stubs, for an app with no database client) for a minimal app and for one that uses Redis, built against the packages' `dist` in a fixture outside the workspace
- the modules and bytes in the static import graph of the built `@guren/core` entry
- the client JavaScript and CSS bytes (raw, gzip, brotli) and the SSR bytes of a production `vite build` of `examples/blog`
- the ratio of a minimal Guren app's `app.fetch()` time to a bare Hono app's, measured in one process (reported, never gated; "Request Speed" below is the gate)
- the two times that ratio divides, `request.gurenNs` and `request.honoNs`, which do follow the runner's speed (reported, never gated): when the ratio moves, they show which side did

Two runs on one commit with one lockfile and one Bun version give the same byte and count values, so a change in them is a code or dependency change. The job fails when one grows by more than 2% and by more than 2 KB (3 for counts). A run against a baseline taken with another Bun version prints the table and passes, since the bundler's output changes with it.

When the job fails, the job summary names the metrics. Find the commit that grew them; the `perf-baseline-rejected` artifact holds the measurement. If the increase is intended, run **Nightly Canary** by hand on `main` with `accept_size_increase` checked: the comparison reports the increase, passes, and that run's measurement becomes the baseline. Until then the job keeps failing, because a failed run uploads no baseline.

Growth below the threshold each night never fails, so compare against an older baseline (the artifacts are kept 90 days) when a release looks heavier than expected.

## Request Speed

`bun run perf:request-speed --base <commit>` (`scripts/benchmarks/request-speed.ts`) builds another commit beside the checkout and times both on the same machine, since the times of two CI runs are not comparable: for one commit, the nightly's Guren/Hono ratio ran from 5.61 to 7.20. It runs in two places:

- CI's `request-speed` job, on every pull request, against the base branch
- the nightly `perf-baseline` job, against the commit of the last accepted run on `main`

It times three requests through a small app's `app.fetch()`: a text response, a controller returning JSON for a path parameter, and a POST with a validated body. Each sample is a fresh process, and the two commits alternate for 25 pairs. A case fails when the newer commit is more than 5% slower in at least 19 of the 25 pairs. When the built packages and their dependencies are the same bytes on both sides, nothing is timed and the check passes.

It does not cover the database, page rendering, startup, the network, or a slowdown that comes from Bun itself, since both sides run on one Bun version. A slowdown of 5% or less passes, so small ones can add up over several nights. Before a release, compare with the previous one: `git fetch --tags`, then `bun run build` and `bun run perf:request-speed --base <release tag>`.

When it fails:

1. Run the same command locally against the base commit in the job summary.
2. If it is slower there too, fix it, or say in the pull request why the slowdown is worth it.
3. After an intended slowdown is on `main`, run **Nightly Canary** by hand with `accept_slowdown` checked. Until then the nightly job keeps failing, because a failed run does not move the commit it compares with.

### How much is left to gain

`bun run perf:request-floor` (`scripts/benchmarks/request-floor.ts`) times the same three requests against Hono handlers that do the same work: the same headers and the same validation, checked by comparing the responses before anything is timed. Between that floor and Guren it adds the framework's own steps one at a time, so the gap comes with a breakdown. Bare Hono is in the table too, but it sends no security headers, so the difference from it is not all overhead. It needs `bun run build`, takes `--processes <n>` (20 by default), and gates nothing. Run it with nothing else busy on the machine.

The steps are written by hand after the framework's code. When that code changes, update `request-floor-sample.ts` with it: what the steps do not cover ends up in the last row.

## Triage Process

1. **Check the nightly run**: Review the failed GitHub Actions run
2. **Identify the failing step**: Note which step failed first (earlier steps are higher priority)
3. **Reproduce locally**: Run the same command locally to confirm
4. **Check recent commits**: Use `git log --since="24 hours ago"` to find potential causes
5. **Open an issue**: Tag with `canary-failure` and the appropriate priority label
6. **Fix or revert**: For P0/P1, either fix forward or revert the offending commit

## Escalation

- P0 failures should be announced in the team channel immediately
- If a P0/P1 failure persists for 2+ days, consider reverting recent changes
- Recurring P2/P3 failures should be converted into backlog items

## Flaky Test Policy

- If a test fails intermittently (passes on retry), mark it as flaky
- Flaky tests must be fixed or quarantined within 1 week
- Do not disable flaky tests without opening a tracking issue

## Monitoring

- Nightly canary runs at 02:00 UTC daily
- Results are visible in GitHub Actions → "Nightly Canary" workflow
- Consider setting up Slack/email notifications for failures via GitHub Actions notification settings
