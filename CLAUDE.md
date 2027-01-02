# Guren Framework

Guren is a Laravel-inspired fullstack TypeScript framework on Bun: Hono for HTTP, Drizzle ORM for the database, Inertia.js for the frontend. Status: stable (v2), breaking changes only in major releases.

**Design decisions:** when no RFC or rule covers a trade-off, read `contributing/principles.md` (which calls you may make alone, which go to the maintainer) and `contributing/goals.md`. Both are drafts.

## Structure

- `packages/core`: the public entry point, re-exporting the other packages. `packages/server`: HTTP, routing, controllers, middleware, auth. `packages/orm`: Drizzle adapter and Model. `packages/cli`: the `guren` bin.
- `packages/testing`, `packages/create-app` (scaffolder and its templates), `packages/inertia-client`, `packages/openapi`, `packages/plugin-*`
- `examples/blog`: the reference application. `web/`: the documentation site. `docs/en` and `docs/ja`: the docs. `rfcs/`: designs, cited as RFC NNNN.

## Where the rest of the instructions are

This file holds what every task needs. The rest loads by itself when you read or edit a matching file:

- `.claude/rules/internals/<area>.md`: what each command and module guarantees, one file per area of the index below
- `.claude/rules/pitfalls/<topic>.md`: known gotchas of CI, templates, security, serverless bundles, builds and lint
- `.claude/rules/*.md` and the `CLAUDE.md` in `docs/` and in each package

Two cases where nothing loads by itself, so open the file yourself:

- **You are about to write a new reader, scan or judgement.** Find its area in the index first: the rule probably has an owner, and a second copy can disagree with it.
- **You change a module other modules share a rule through** (an owner in the index). `grep -rl '<file name>' .claude/rules/internals` lists every area that describes it.

## Commands

```bash
bun run build            # every package, in dependency order (build:list prints it); needed after code changes
bun run build server     # one or more packages
bun run build:clean      # remove each dist/ first
bun run test:bun cli     # framework unit tests, narrowed to packages (none: all)
bun test path/to/file.test.ts
bun run test             # full suite, examples included
bun run typecheck
bun run lint             # oxlint, type-aware; needs Node on PATH. lint:fix applies the safe fixes
bun run dev              # the blog example
bun run db:up            # PostgreSQL on port 54322 (db:up:mysql, db:down, db:migrate, db:seed);
                         # the ORM's MySQL test skips unless MYSQL_URL is set
bun packages/cli/src/bin.ts <command>   # the CLI from this checkout; --help lists the commands
```

- **Use `build:clean`, not `build`,** after switching branches, after pulling large changes, or when a DTS build cannot find a declaration file. A stale `dist/` can also fail a test with no build error; `.claude/rules/common-pitfalls.md` says how.
- **Never run `bunx guren` in this repository or in CI.** npm's `guren` is a placeholder.
- New packages need no script wiring; the build and test scripts discover them.

## Conventions

- ESM only, strict TypeScript, Bun native APIs where applicable. `typescript` here ships no JavaScript compiler API (TypeScript 7).
- User-facing code, docs and templates import from `@guren/core`, never `@guren/server`. `@guren/server` exports reach core by themselves; ORM exports must be listed in `packages/core/src/index.ts`.
- A comment carries only what the code cannot: a constraint, a pitfall, a unit, a measured number, an RFC or issue reference. Limits are in `.claude/rules/coding-standards.md`; lint enforces the mechanical half after every edit.
- Something a check could not read, import or resolve is reported as unknown or unverified, never as a pass and never as absent.
- Prose anywhere, PR bodies and issues included, follows `.claude/rules/prose.md`.
- Commits: `<type>(<scope>): <summary>`, imperative, lower case, no period, under 60 characters. Types: feat, fix, docs, test, refactor, build, ci, perf, chore, revert. Scopes: server, orm, cli, testing, core, inertia, create-app, docs, examples. A breaking change takes `!` and a `BREAKING CHANGE:` footer. Examples are in `contributing/commit-messages.md`.

## Before opening a PR

1. `bun run build`, `typecheck`, `lint` (warnings fail too) and `test`
2. `bun run audit:core-first` and `bun run audit:docs`; `bun run audit:prose` if `docs/` changed
3. If `packages/create-app/templates/**` or `packages/cli/templates/**` changed: `bun run audit:starter-template`, `smoke:starter` and `smoke:starter:api`. The audits assert scaffold contents literally, so a harmless-looking change fails CI while the rest stays green. Judge the smokes by exit code; they take minutes.
4. If a template uses a framework API added in the same PR: `bun run smoke:starter:npm`, expected to be red until the release ships that API
5. Read the pitfalls that match the change, and `.claude/rules/common-pitfalls.md` before pushing

## Index of areas

Paths are under `packages/cli/src/` unless they start with `packages/`. "Owner" means the one implementation of that rule: call it, do not restate it. Details: `.claude/rules/internals/<area>.md`.

| Area | Owners, and the commands it covers |
|------|------|
| `application` | container of a request: `packages/server/src/http/request-container.ts`; ambient app: `http/default-application.ts` |
| `sessions` | named stores and drivers: `packages/server/src/http/middleware/session-manager.ts`; finding a `SessionConfig`: `session-config.ts`; `add session` |
| `navigation` | read `config/navigation.ts`: `navigation-file.ts`; write it: `navigation-writer.ts`; `nav:add`, `nav:remove` |
| `inertia-page` | the initial-page element, written and read: `packages/server/src/mvc/inertia/initial-page.ts` |
| `prototype` | the `prototype` handler, fixtures, `add prototype`, `make:feature --prototype`, `check --prototype` |
| `cli-process` | ending the process: `bin.ts`, `process-exit.ts`; walking files: `discovery.ts`; running an app's scripts: `command-output.ts` |
| `introspection` | app manifest: `introspect.ts`; routes joined to the routes file: `app-routes.ts`; fallback when a section is missing: `manifest-section.ts` |
| `context-docs-spec` | generated markdown blocks: `marker-blocks.ts`; acceptance ids: `docs-acceptance.ts`; `context`, `docs:graph`, `spec:generate`, `make:lesson` |
| `browser-map` | feature map: `browser-map.ts`; generated specs; `browser:map`, `add browser-tests` |
| `browser-run` | launch checks: `browser-serve.ts`; what may lower a result: `browser-record.ts`; `browser:doctor` |
| `schema` | static reader and aggregate object: `schema-parser.ts`; runtime reader: `schema-runtime.ts`; table bindings: `schema-binding.ts`; column builders: `schema-columns.ts`; plurals: `inflect.ts` |
| `migrations` | which drizzle-kit runs: `make-migration.ts`; destructive SQL: `packages/orm/src/migration-guard.ts`; pins: `drizzle-pins.ts` |
| `routes-imports` | route registrar: `route-registrar.ts`; where an import lands: `import-resolution.ts`; API-only apps: `app-surface.ts`; HTTP methods: `http-methods.ts` |
| `controller-scan` | action bodies and what they return: `controller-methods.ts`; deferred props |
| `events-live` | event flow: `event-flow.ts`; broadcastable classes: `broadcast-event-classes.ts`; live props |
| `test-requests` | which routes tests request, and whether two paths may overlap: `test-requests.ts` |
| `check-doctor` | `check` and its flags, `doctor` |
| `deploy` | runtime reading and verdicts: `deploy-runtime.ts`; Lambda adapter; password hasher on Node |
| `agents-ai` | tools derived from routes: `packages/server/src/agent/derive.ts`; in-process agents: `ai-agent-scan.ts`; plugin factory calls: `plugin-calls.ts`; `tool:*`, `add ai`, `ai:eval` |
| `mcp-skills` | published skills: `mcp-skills.ts`; `make:mcp-skill` |
| `attachments-forms` | attachment wiring, `.guren/forms.gen.ts` |
| `audit` | `audit`; policy rule: `authorization-audit.ts`; CSRF exemptions: `csrf-exemption-audit.ts`; shipped lint rules: `oxlint/` |
| `deps` | `deps:why`, `deps:exposure`, `audit --deps-baseline`, advisories and fixes |
| `generators` | `make:*`, `add ui`; static templates: `scaffold-templates.ts` |
| `agent-harness` | the harness shipped to apps: `agent:init`, `agent:sync` |
| `plan-read` | plan schema, `check --plan`, `plan:render`; which element names which: `plan/references.ts`; consumers of a change: `plan/impact.ts` |
| `plan-status` | element states: `plan/status.ts`; names judged against the app: `plan/app-targets.ts`; fields: `plan/field-readers.ts` |
| `plan-verify` | overlay shared by status and verify: `plan/verification.ts`; records and the active mark: `plan/state.ts`; Stop hook: `plan-stop-hook.ts` |
| `plan-approve` | baseline: `plan-approve.ts`; freshness: `plan/freshness.ts`; merged approval: `plan-approve-merge.ts`; waivers: `plan/decisions.ts`; `plan:revise` |
| `plan-next-close` | tasks and steps: `plan/tasks.ts`; open plans: `plan/open-plan.ts`; `plan:next`, `plan:close` |
| `plan-scaffold` | emitter: `plan/scaffold.ts`; routes file and action stubs: `plan/scaffold-controller.ts`; validators and resources: `plan/scaffold-http.ts` |
| `plan-scaffold-tests` | test skeletons and seeded rows: `plan/scaffold-tests.ts` |
| `plan-screens` | the screens task: `plan/screens-writes.ts`, `plan/screens-fixture.ts`, `plan/scaffold-additions.ts` |
| `plan-commands` | allowed commands: `plan/command-allowlist.ts`; what they write: `plan/command-targets.ts`, `plan/command-files.ts`; console commands: `console-commands.ts` |
| `board` | document: `board/schema.ts`; edits: `board/apply.ts`; files and lock: `board/store.ts`; `board:*` |
| `dev-center` | decisions listener: `dev-center-decisions.ts`; inbox: `dev-center-inbox.ts`; GitHub half: `dev-center-remote.ts`; `dev-center`, `inbox` |
| `change-lane` | what a change is: `change/resolve.ts`; facts and floor: `change/lane.ts`; fact codes: `change/fact-classes.ts`; `change:lane` |
| `change-audit` | both sides exported and audited: `change/revision-audit.ts`; advisories; security records: `change/security-records*.ts`; `change:records` |
| `change-evidence` | `change:evidence`, reading list, red runs |
| `change-policy` | `REVIEW.md` and `guren.review.ts`; `change:policy`, `add review` |
| `factory-ops` | `change:stats`, `factory:status`, `sweep`, `release:check`, `release:record` |

Only four skills live in `.claude/skills/`. The application-facing ones are in `packages/cli/templates/agent/core/skills/` and ship to scaffolded apps. For framework API questions read `docs/en/guides/` and `packages/*/src`.

## Keeping this file short

`scripts/agent-instructions.test.ts` fails when this file passes 200 lines or 20,000 characters, when a line here passes 400, or when a rule has no `paths`, names a path that does not exist, or passes 20,000 characters. When you add a module or a command:

1. Put what the code cannot show in the source file's header comment or in the area's rule, next to what it describes. Replace the old sentence instead of appending to it.
2. Touch the index only for a new area or a new owner.
3. If a lint rule, a type or a test can hold the rule, write that instead.
