# Project goals

**Status:** Draft. Targets are blank until the maintainer sets them.

A goal says how to tell whether a change helped. Each one has a measure anyone can repeat, the last reading, and what must not get worse while chasing it. The order is the priority. A reading that nobody has taken says "Not measured".

Commands run from this repository unless a line says otherwise. `agents-on-guren` is the public benchmark repository.

## 1. The checks tell right work from wrong work

- **Measure:** Of the versions that the hidden tests prove wrong, how many a plan step reads differently from the correct one.
- **Method:** In `agents-on-guren`: `python3 harness/verification/sweep.py ../agents-on-guren-app ./sweep-plan-run --jobs 3 --plan-tests`
- **Reading:** 15 of 19, with a test written for every planned behaviour. 2 of 19 with almost none. Recorded 2026-12-16 with CLI 2.46.1. Not measured on 2.49.0.
- **Target:** 19 of 19, on plans drafted again under the current rules. Writing the four missed cases into the old plans by hand does not count.
- **Must not get worse:** The correct version still verifies. In the same run, 18 of its 24 steps did. Five of the other six are red-run steps, which a single commit cannot show, and the sixth is a planned case that the reference itself fails.
- **Watch for:** The set covers three features of one application. Adding easy mistakes raises the number without helping anyone, so report a new set on its own.

## 2. An agent with the harness finishes more, in fewer turns

- **Measure:** Pass rate on hidden tests plus typecheck, and median turns, with the harness against without it.
- **Method:** In `agents-on-guren`: run a round as `RUNBOOK.md` describes, then `python3 harness/summarize-stage2.py`
- **Reading:** 2026-09-29 and 30, nine tasks, 27 runs for each cell.
- **Target:** To be set.
- **Must not get worse:** Median cost of a run. It rose for Sonnet 5.5 and Haiku 4.5.
- **Watch for:** Three of the four models pass 100% with the harness, so only the turns and the weakest model can still show a difference.

| Model | Pass, without → with | Median turns | Median cost, USD |
| --- | --- | --- | --- |
| Sonnet 5.5 | 96% → 100% | 37 → 29 | 0.57 → 0.61 |
| Opus 5.5 | 100% → 100% | 59 → 43 | 1.51 → 1.29 |
| Haiku 4.5 | 30% → 44% | 90 → 80 | 0.79 → 0.89 |
| Fable 5.1 | 100% → 100% | 99 → 78 | 6.27 → 5.42 |

## 3. A new app works from what npm serves

- **Measure:** The three starter smokes that install from the registry pass.
- **Method:** `bun run smoke:starter:npm`, `bun run smoke:starter:npm:api` and `bun run smoke:starter:npm:blog`, run nightly by the Published Package Drift workflow
- **Reading:** All three passed in the nightly run of 2026-12-29, and the workflow passed on 27 of its last 30 nights. On that day npm served the same versions as `main` for server, core, orm, cli, testing and `create-guren-app`.
- **Target:** To be set.
- **Must not get worse:** The number of commands in the README quick start, which is 5.
- **Watch for:** Red is correct between a template change and the release that carries it. Count the days it stays red after a release.

## 4. An upgrade keeps an app working

- **Measure:** The upgrade smoke passes, and breaking changes ship only in majors.
- **Method:** `bun run smoke:upgrade-existing-app`, and `grep -nE '^## [0-9]+\.0\.0$' packages/{server,orm,cli}/CHANGELOG.md`
- **Reading:** The smoke passed in CI on `main` on 2026-12-30. The last major is 2.0.0, tagged 2026-08-01. `@guren/server` has had 45 minors since, and no major.
- **Target:** To be set.
- **Must not get worse:** Old names waiting for the next major: 7, from `grep -c "removedIn: '3.0.0'" packages/cli/src/deprecations.ts`
- **Watch for:** A version number can hide a break. Server 2.0.0 reached users of `@guren/core` as the minor 1.5.0, which `audit:core-semver` now prevents.

## 5. Guren stays fast

- **Measure:** Requests per second against AdonisJS serving the same app, as a ratio, on the full page and on its JSON.
- **Method:** In `framework-comparison`: the `bench` workflow, or `RUNS=5 scripts/bench.sh` after the setup in `BENCHMARK.md`
- **Reading:** Not measured on the current version. The README's 2.3× on pages and 3.5× on JSON are from 2026-07-13, with a release candidate on Bun 1.3.14.
- **Target:** To be set.
- **Must not get worse:** `packages/server/tests/security-posture.test.ts` passes, so no protection is dropped for speed.
- **Watch for:** The benchmark app uses SQLite, so faster Postgres queries do not move this ratio. On 2026-12-29 the blog example on Postgres went from about 960 to 2,970 JSON requests per second with the changes of #1660 and `prepare: true`, on a shared cloud machine. The app is also locked to server 2.27.0, so update it before taking a reading. AdonisJS changes too, so record both versions. Compare readings only from the same kind of machine.

## Subsystems

A subsystem has its own row only where it could do well while the project fails, or the other way round. Plan verification has none, since goal 1 already measures it.

| Subsystem | Serves | Measure and method | Reading | Must not get worse |
| --- | --- | --- | --- | --- |
| Change review (`change:lane`) | 1 | The lane Guren gave against the lane a person chose: `bunx guren change:stats --remote`, in an application with the Change workflow | Not measured. RFC 0040 §8 already sets the bar for enforcing: 50 pull requests over four weeks | Low changes that were later reverted |
| Agent harness templates | 2 | Size of the text shipped to agents: `find packages/cli/templates/agent/core -type f -print0 \| xargs -0 cat \| wc -c` | 257,892 bytes on 2026-12-30. Most of it loads only when a skill or rule applies | The pass rate of goal 2 |
| Runtime (server, core, orm) | 5 | Bundle sizes and the time ratio to Hono: `bun run perf:baseline measure --out <file>`, after a build | Nightly of 2026-12-30, the first with Hono 5: minimal server bundle 293,720 bytes in 111 modules, 8.87 times Hono's request time. The night before: 293,680 bytes, 104 modules, 6.84 times. The job fails when a size or a count grows by more than 2%, and the module counts did | The throughput of goal 5 |
| Deploy targets | 3 | Targets whose build ran on the real platform for the current release. No command produces this yet | Not measured | `bun run audit:plugin-compat` passes |
| Docs | 3 | The courses run as written: `bun run smoke:tutorial` and `bun run smoke:agent-course` | Both passed in CI on `main` on 2026-12-30. English and Japanese have the same 107 pages | `bun run audit:prose` passes |

The ORM has no number of its own yet.

## Using them

- Before a change, name the goal it serves, or say that it serves none.
- After it, give the reading before and after, with the one that must not get worse.
- An agent may update a reading and its date. Goals, targets and their order are the maintainer's to change.

| Date | Change |
| --- | --- |
| 2026-12-29 | First draft. No target set, not confirmed. |
| 2026-12-29 | Speed added as goal 5. The maintainer decided that it is a goal; its place in the order and its target are open. |
| 2026-12-29 | The number of users is not a goal. The maintainer decided. Nothing measures it yet, and it cannot show whether one change helped. |
| 2026-12-30 | Target of goal 1 set by the maintainer: 19 of 19. |
| 2026-12-30 | Readings of goals 3 and 4, the runtime and the docs taken from CI and the nightly runs. |
