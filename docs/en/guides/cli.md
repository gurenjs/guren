# CLI Reference

Guren ships with two companion CLIs:

- `bunx guren` for generating controllers, models, views, and running framework utilities inside an existing project.
- `bunx create-guren-app` for scaffolding a brand-new application.

## Basic Usage

```bash
# No global install required—run directly from the project root.
bunx guren --help
```

Commands follow a subcommand pattern such as `bunx guren make:controller UserController`.

## Find a Command

| To | Run | Details |
|----|-----|---------|
| Add a feature the starter app has (auth, queue, mail, …) | `add <feature>` | [High-Level Scaffolds](#high-level-scaffolds) |
| Generate one file (controller, model, policy, …) | `make:*` | [Core Commands](#core-commands) |
| Find out whether a change is done | `gate` | [`gate`](#gate) |
| Check wiring, security and project health | `check`, `audit`, `doctor` | [Inspection & Audit Commands](#inspection-audit-commands) |
| Judge a pull request's review lane | `change:*` | [Change Review](./change-review.md) |
| Test pages in a real browser | `add browser-tests`, `browser:map` | [Browser Tests](./browser-tests.md) |
| Design a change before writing it | `plan`, `plan:*` | [Implementation Plans](./implementation-plans.md) |
| See and call the tools agents get | `tool:*` | [Agent Tool Commands](#agent-tool-commands) |
| Migrate and seed the database | `db:*` | [Database Commands](#database-commands) |
| Write deploy files | `deploy` | [Deployment Recipes](#deployment-recipes) |

## High-Level Scaffolds

`bunx guren add <feature>` adds a feature the way the starter app has it: it creates the provider, config and runtime files and patches `src/app.ts` to use them. Reach for it before the lower-level `make:*` generators.

| Feature | Command | Guide |
|---------|---------|-------|
| Authentication | `bunx guren add auth` | [Authentication](./authentication.md) |
| Admin dashboard | `bunx guren add admin` | [below](#add-admin) |
| A CRUD resource | `bunx guren add resource posts --fields "title:string,body:text,published:boolean"` | [below](#add-resource) |
| Job queue | `bunx guren add queue` | [Queue](./queue.md) |
| Mail | `bunx guren add mail` | [Mail](./mail.md) |
| Events and listeners | `bunx guren add events` | [Events](./events.md) |
| Cache | `bunx guren add cache` | [Cache](./cache.md) |
| Notifications | `bunx guren add notifications` | [Notifications](./notifications.md) |
| File storage | `bunx guren add storage` | [Storage](./storage.md) |
| File attachments on models | `bunx guren add attachments` | [Attachments](./attachments.md) |
| Database-backed sessions | `bunx guren add session` | [Sessions](./sessions.md) |
| Broadcasting | `bunx guren add broadcasting` | [Broadcasting](./broadcasting.md) |
| Task scheduling | `bunx guren add schedule` | [Scheduling](./scheduling.md) |
| oxlint with the Guren rules | `bunx guren add lint` | [below](#add-lint) |
| Prototype mode | `bunx guren add prototype` | [below](#add-prototype) |
| In-process AI agents | `bunx guren add ai --provider anthropic` | [below](#add-ai) |
| OAuth sign-in | `bunx guren add oauth` | [OAuth](./oauth.md) |
| Browser tests | `bunx guren add browser-tests` | [Browser Tests](./browser-tests.md) |
| The Change review workflow | `bunx guren add review` | [Change Review](./change-review.md) |
| UI components | `bunx guren add ui` | [below](#add-ui) |
| Navigation in an app older than the module | `bunx guren add navigation` | [Navigation](./navigation.md#adding-the-module-to-an-existing-app) |

Start with `bunx guren add auth` and `bunx guren add resource`, then add more features as your app grows.

### Installing a plugin

```bash
bunx guren plugin @acme/guren-plugin-audit
```

`plugin` (also available as `add plugin`) installs the package with `bun add` when missing (pass `--no-install` to skip), verifies the plugin's declared Guren compatibility (`--ignore-compatibility` to override), wires the provider into `src/app.ts`, and applies any config stubs and env keys the plugin declares in its `gurenPlugin` manifest. `--force` overwrites already-published files.

### `add admin`

`bunx guren add admin` scaffolds:

- `app/Http/Controllers/Admin/AdminDashboardController.ts`
- `resources/js/pages/admin/Dashboard.tsx`
- `routes/admin.ts` (and auto-wires `routes/web.ts` when present)

The dashboard is **authenticated by default**: `routes/admin.ts` attaches
`requireAuthenticated({ redirectTo: '/login' })` to `/admin`, and the controller
calls `this.auth.userOrFail()`. Unlike `make:feature --public`, which only
affects mutating actions, `--public` here opens the whole dashboard:

```bash
bunx guren add admin --public
```

You can run `add admin` before `add auth`. The guard still holds: an app with no
authentication configured has no signed-in user, so every request is redirected
to `/login`, a route that only exists once you run `bunx guren add auth`. Add
authentication first if you want a usable dashboard, or pass `--public` and add
your own check later.

### `add resource`

`add resource` needs the two files it patches to be there: it appends its table to `db/schema.ts` and registers the CRUD
routes in `routes/web.ts`, and unless those routes are registered already,
`routes/web.ts` must export a route registrar it can patch. When one of those is
missing, the command names it and writes nothing, rather than leaving a scaffold
behind and a table appended for routes that were never registered. Use
`bunx guren make:feature` instead if you want the files without the two patches;
it prints the route block to paste and tells you which schema file to add the
table to.

### `add prototype`

`add prototype` installs prototype mode: a fixture under `resources/js/prototype/` that answers Inertia visits from seed data, the `dev:prototype` and `build:prototype` scripts, and the two loader lines in `resources/js/app.tsx` and `src/app.ts`. `--remove` takes the scripts and the loaders back out.

`make:feature <Entity> --fields "…" --prototype` then writes the visible half of a feature, and the same command without the flag promotes it. `bun run build:prototype` runs `check --prototype` before Vite, so a route with no fixture entry fails the build. [Prototype First](./prototype-first.md) walks through it.

### `add ai`

`add ai` sets up in-process AI agents with `@guren/plugin-ai`: `config/ai.ts` for one provider (`--provider anthropic`, `openai` or `gateway`), the provider's API key in `config/env.ts`, `aiPlugin()` in `createApp()`, and, in an app with a `db/schema.ts`, the conversation tables (`--no-conversations` skips them). It needs a `config/env.ts`, and `--no-install` prints the `bun add` command instead of running it. `make:ai-agent <Name>` then writes an agent class to `app/Ai/Agents`. [AI Agents](./ai-agents.md#install) lists what each step writes.

### `add lint`

Apps scaffolded by `create-guren-app` 1.12 or later already carry this setup; `add lint` is for apps created before that. It touches no application code:

- It writes `.oxlintrc.json`: oxlint with the Guren rules from `@guren/cli/oxlint`. `guren/await-async-assertion` is an error, `guren/no-unvalidated-env-read` an error in `app/`, `config/`, `routes/`, `src/` and `modules/`, `guren/no-raw-color` an error in `resources/js/` once the app has `resources/css/guren.css`, and the `guren/comment-*` rules are warnings.
- It adds `lint` and `lint:fix` scripts, and `oxlint` as a dev dependency on a tilde range (patch updates only: oxlint's JS plugin API is alpha). Run `bun install` afterwards.

`bunx oxlint` runs under Bun, so no Node install is needed. In an app created before `config/env.ts`, the rule also reports the `process.env` reads in its own `config/database.ts` and `src/app.ts` until they move to a schema or carry a disable.

### `add ui`

`add ui` copies the token-styled React components into `resources/js/components/ui/`: `Button`, `Label`, `Input`, `Textarea`, `Select`, `Checkbox`, `Field`, `Card`, `LinkCard`, `Alert` and `Pagination`. Asking for `field` also copies the five components it imports. Each one is a single file built from native elements and the `g-` utilities, and a `className` you pass is appended. The files are yours from then on, so a design change is an edit to one of them rather than to every page.

```bash
bunx guren add ui                 # every component
bunx guren add ui button card     # only these
bunx guren add ui button --diff   # print your copy against the current template; writes nothing
bunx guren add ui button --force  # replace your copy with the current template
```

A re-run writes only the components that are missing and lists the ones it left alone. Import each component from its own file (`import { Button } from '@/resources/js/components/ui/Button'`); there is no index file. `Button.tsx` also exports `buttonClass()`, for a `<Link>` or `<a>` styled as a button. `make:feature` and `make:auth` import these components in the pages they write and copy any that are missing, without touching one you already have. New apps from `create-guren-app` ship with all of them.

### `add review`

`add review` installs the Change workflow, which runs `bunx guren change:evidence` on every pull request and every push to `main`, and writes `guren.review.ts`, `REVIEW.md` and the pull request and issue templates. [Change Review](./change-review.md) lists every file it writes, the review policy and the `change:*` commands.

### `add browser-tests`

`add browser-tests` sets up Playwright browser tests that start your app through `bunx guren browser:serve`, and `bunx guren browser:map` keeps the generated specs current. [Browser Tests](./browser-tests.md) walks through them and lists [every file and option](./browser-tests.md#reference-add-browser-tests).

### Behaviour specs

`add browser-tests --behaviours --agent claude-code` also sets up tests that perform an approved plan's behaviours in the browser, recorded once and replayed in CI. See [Perform a Plan's Behaviours](./browser-tests.md#perform-a-plans-behaviours) and the [reference](./browser-tests.md#reference-behaviour-specs), which has the exit codes and how to give these runs a database of their own.

### On an API-only app

An app scaffolded from the `api` blueprint has no `@guren/inertia-client` dependency and no web routes entry (`routes/web.ts` or `routes/web.js`). Commands that would write Inertia pages react to those two signals:

| Command | On an API-only app |
|---------|--------------------|
| `add admin` | Refuses and writes nothing. Write an admin endpoint with `make:controller` and register it in `routes/api.ts` |
| `add auth`, `make:auth` | Refuses before patching `db/schema.ts` or generating a migration. For a token API, guard `routes/api.ts` with `createBearerTokenMiddleware` and issue tokens with `createApiToken` (see the [API tokens guide](./api-tokens.md)) |
| `add resource`, `make:feature` | Refuses before appending the table. Write a JSON controller with `make:controller` and wire it into `routes/api.ts` |
| `make:view` | Refuses: a page has no JSON shape to adapt to |
| `add prototype` | Refuses: prototype mode answers Inertia visits |
| `add browser-tests` | Refuses: the specs drive Inertia pages. Test the routes over HTTP with `TestApp` |
| `add ui` | Refuses: the components are for Inertia pages |
| `make:controller` | Adapts: the controller returns `this.json(...)` and can be wired into `routes/api.ts` as written |

When the signals cannot confirm an API-only app, every command behaves as on a fullstack one. Installing `@guren/inertia-client` is enough to switch back. `guren codegen` leaves page components out of `.guren/pages.gen.ts` on an API-only app, because that file imports `@guren/inertia-client`; `make:view`'s refusal exists to say so at the command that caused it.

### When files already exist

`add resource` and `make:feature` look for every file they would write before
writing the first one. When some are already there (a model you wrote by hand, say), the command
lists each of them and writes nothing, and `add resource` leaves `db/schema.ts` and
`routes/web.ts` unpatched. `--force` overwrites every file on that list, your own
among them. A file that only `--test`, `--factory` or `--policy` adds is marked
with its flag, and dropping the flag gets past it. Promoting a prototype keeps the
pages and validator the prototype run wrote, so those never count.

Every other command that writes several files refuses the same way before its first
write: `make:auth`, `make:module`, `make:ai-agent` (where `--test` or `--chat` is the flag),
`deploy`, and the `add` blueprints, their sample event, job or mailable included. A
single-file `make:*` command refuses in the same words. The blueprints meant to be
re-run to repair a partial install (`add session`, `add cache`, `add schedule`,
`add ai`, `add prototype`) keep the files already there and write the rest instead.

## Core Commands

| Command | Description | Example |
|---------|-------------|---------|
| `key:generate` | Generate a new `APP_KEY` value. Use `--write` to save it to `.env` | `bunx guren key:generate --write` |
| `deploy` | Generate deployment recipe files for Docker/Fly.io/Railway, or a Cloudflare deploy workflow | `bunx guren deploy --target all --app my-app --port 3333` |
| `make:controller <Name>` | Generates a controller in `app/Http/Controllers` (returns JSON instead of an Inertia page on an API-only app) | `bunx guren make:controller PostController` |
| `make:model <Name>` | Generates a minimal model class and type definition in `app/Models` (imports `camelCase(Name)s` from `db/schema`) | `bunx guren make:model Post` |
| `make:view <path>` | Generates a React component in `resources/js/pages` (refuses on an API-only app) | `bunx guren make:view posts/Index` |
| `make:auth` | Scaffolds login/logout, registration, and password reset controllers, providers, views, migration, seeder, and routes (`--minimal` skips registration and password reset, `--verify` also scaffolds email verification, `--oauth <providers>` also scaffolds OAuth login buttons for the given comma-separated providers, `--oauth-only` drops password login entirely and makes those providers the only way in) | `bunx guren make:auth --oauth github,google` |
| `make:middleware <Name>` | Generates a middleware file in `app/Http/Middleware` | `bunx guren make:middleware Auth` |
| `make:policy <Name>` | Generates an authorization policy in `app/Policies`: a signed-in user may list, view and create, and only the owner (matched on `userId`) may update or delete | `bunx guren make:policy Post` |
| `make:validator <Name>` | Generates Zod validation schemas (route params, list query, payload) in `app/Http/Validators`; `--fields` uses the same syntax as `make:feature` | `bunx guren make:validator Post --fields "title:string,body:text"` |
| `make:adr "<Title>"` | Records an architecture decision as a numbered file under `docs/adr/` with linkable frontmatter; `--entity <Model>` prefills the `entities:`/`related:` links, `--issue <ref>` (comma-separated for several) the `issues:` link to a GitHub issue or PR | `bunx guren make:adr "Billing cycle is end-of-month" --entity Invoice --issue 412` |
| `make:lesson "<Title>"` | Records a lesson as a numbered file under `docs/lessons/`, starting as `status: draft`; see [Lessons](./change-review.md#lessons) for its flags | `bunx guren make:lesson "Load a comment through its post" --entity Comment --from 412` |
| `make:mcp-skill <name>` | Writes `resources/skills/<name>/SKILL.md`, a skill the MCP endpoint serves to agents; `--description` fills in the frontmatter line an agent chooses the skill by. See [MCP Skills](./mcp-skills.md) | `bunx guren make:mcp-skill refunds --description "Process a refund per shop policy"` |
| `nav:add "<Label>" --route <name>` / `nav:remove <route>` | Adds an entry to `config/navigation.ts` or removes one; `--auth required\|guest` and `--can <ability>:<Model>` set who sees it. See [Navigation](./navigation.md#adding-an-entry-from-the-command-line) | `bunx guren nav:add "Jobs" --route jobs.index --auth required` |
| `make:seeder <Name>` | Generates a database seeder file | `bunx guren make:seeder UserSeeder` |
| `make:job <Name>` | Generates a queueable job class, its `jobName` pinned to the class name | `bunx guren make:job SendEmail` |
| `make:event <Name>` | Generates an event class | `bunx guren make:event UserRegistered` |
| `make:listener <Name>` | Generates an event listener class | `bunx guren make:listener SendWelcomeEmail` |
| `make:notification <Name>` | Generates a notification class, its `type` pinned to the class name | `bunx guren make:notification InvoicePaid` |
| `make:mail <Name>` | Generates a mailable class | `bunx guren make:mail WelcomeEmail` |
| `make:command <Name>` | Generates a console command in `app/Console/Commands`; `--command <name>` sets the invocation name. Register it in `src/console.ts` — see the [console commands guide](./console.md) | `bunx guren make:command SendDigest --command reports:digest` |
| `make:ai-agent <Name>` | Scaffolds an in-process AI agent in `app/Ai/Agents` (`@guren/plugin-ai`). `--tools` grants route-derived agent tools, `--output` adds a Zod output schema, `--test` writes a `fakeAi()` test, `--chat` writes a streaming chat page, controller and routes | `bunx guren make:ai-agent SupportTriager --tools tickets_show --test` |
| `make:agent <Name>` | Scaffolds a durable agent in `app/Agents`, registers it in `config/agents.ts`, adds the `guren.arch.ts` rule that keeps it off your models and ORM, and writes the `config/bindings.ts` and tsconfig `types` entry its class needs — see [Durable Agents](./durable-agents.md) | `bunx guren make:agent Triager` |

> **Note:** `make:*` commands avoid overwriting existing files. Use `--force` if you need to replace them.

## Inspection & Audit Commands

Validate your app before shipping. These commands are also designed for AI coding agents (add `--json` for machine-readable output).

[Checks and Audits in Depth](./cli-checks.md) explains the rules behind these commands, and how to suppress a false positive.

| Command | Description | Example |
|---------|-------------|---------|
| `check` | Validate the app's wiring (the full list follows the table) | `bunx guren check --json` |
| `audit` | Security audit: missing input validation, authentication or policy authorization on mutating routes, raw SQL with interpolation, hardcoded credentials, disabled security defaults, mass-assignment configuration, sensitive columns not listed in `hidden` or sent in a response, emailed links built from the request host, CSRF exemptions declared by the app or by an installed package, and in-process agents' local tools | `bunx guren audit --json` |
| `gate` | Every verification stage the scaffolded CI runs — codegen, typecheck, lint, `check` (the `--ci` rule), `audit`, tests — reported together; exits non-zero if any stage fails, and a stage that cannot run fails rather than skips | `bunx guren gate --changed` |
| `introspect` | Registers the app's providers and routes without booting or listening, then prints the manifest: providers and how each registered, routes with resolved middleware and controller files, the session, auth, cache, storage, queue and attachments configuration, and whether the database is local (never its connection string) | `bunx guren introspect --json` |
| `doctor` | Project health report (env, config, generated files) with actionable next steps | `bunx guren doctor --next` |
| `context [Entity]` | Project context map — or, with an entity name, everything about one model: table, relationships, `fillable`/`hidden`/`visible`/`casts`, routes with schemas (matched by `<Entity>Controller`, a `bind` naming the model, or an action body that uses it), pages with Props, resource, policy, linked docs and issues (`--module` disambiguates, `"app"` = project root; `--live` asks `gh` for issue state, `--repo owner/name` overrides the origin remote) | `bunx guren context User --json` |
| `docs:graph` | The OKF docs relation graph: documents, entities, event-storming boards and code paths as nodes, verified relations as edges. `--entity <Model>` or `--path <file>` narrows to a neighborhood — ask "what governs this?" before renaming | `bunx guren docs:graph --path app/Http/Controllers/PostController.ts` |
| `deps:why <name>` | Every installed version of a package, read from `bun.lock`, with the path each direct dependency brings it in by and whether `bun install --production` installs it. Exits 1 when the app does not have the package or the lockfile cannot be read in full | `bunx guren deps:why hono` |
| `deps:exposure` | For each installed package, the app files importing it or the direct dependency bringing it in, where those files run (server, client, SSR, build, test), and the routes that reach them through the Application Graph. A package only `@guren` packages bring in is reported once as `framework`. `--package <name>` narrows the output and `--json` prints the versioned document. The output ends with what the results rest on without checking (`trustBoundary` in the JSON); exits 1 while any reader is incomplete | `bunx guren deps:exposure --package marked` |
| `spec:generate` | Regenerates the derived spec views in `docs/spec/` (ER diagram, domain model, screens, module map, event flow) — see [Spec-Anchored Development](./spec-anchored.md) | `bunx guren spec:generate` |

The review commands, `change:lane`, `change:evidence`, `change:records`, `change:policy`, `change:stats` and `sweep`, are described in [Change Review](./change-review.md).

`audit` recognizes routes wrapped in named middleware (for example `router.middleware('auth').group(...)`) as protected, and leaves guest flows such as `/login` and `/register` out of its authentication checks.

### What `check` covers

`check` covers:

- routes, controllers, pages and models agreeing with each other;
- every file in `routes/` being reached from your entry registrar, and every file in a module's `routes/` from that module's own registrar;
- the durable-agent registry in `config/agents.ts`, and in-process agents' `appTools()` names and scopes;
- deferred Inertia props: a `defer()` passed for a prop the page's `Props` declares as required (advisory);
- doc links, spec-view freshness and architecture boundaries;
- for an app that declares a deploy plugin or the Lambda adapter, the deploy-runtime verdicts `guren doctor` reports (advisory).

### Exit codes and suite flags

`audit` exits with a non-zero status when it finds failures. Plain `check` is informational. Its suite flags each exit non-zero on
failures in that suite, and `gate` (below) is what the scaffolded CI
workflow runs:

```bash
bunx guren audit
bunx guren check --arch    # architecture boundaries (guren.arch.ts + module rules)
bunx guren check --docs    # doc links: OKF frontmatter (type/entities/related) + body links + @docs tags
bunx guren check --spec    # docs/spec/ views match a fresh regeneration
bunx guren check --prototype  # routes on the prototype handler have a named fixture entry, and the loaders are wired
```

Combining suite flags runs their union. `--changed` restricts any of
them to files changed against the merge base with `main`, the fast
path the agent harness's [edit hook](./agent-harness.md#hooks) uses.

### Regenerating with `--fix`

`check --fix` runs the commands that clear the findings regenerating files can fix (`guren codegen`, `guren spec:generate`), then checks again; it is refused under `--ci`. `doctor --fix` does the same for the generated files doctor reports. [Regenerating Generated Files](./cli-checks.md#regenerating-generated-files) has the details.

```bash
bunx guren check --fix          # regenerate what the findings name, then check again
bunx guren doctor --fix --next
```

### `gate`

`gate` is the one command that answers "is this change done?". It runs
codegen, typecheck, lint (when the app has an `.oxlintrc.json`),
`check` under the `--ci` rule, `audit`, and the test suite (the stages
the scaffolded CI workflow runs), reports every stage, and exits
non-zero if any failed. A stage that *cannot* run is a failure, not a
skip: an `.oxlintrc.json` with no oxlint installed, a missing
`typecheck` script, a routes entry that will not load. Only an app with
no `.oxlintrc.json` skips lint. The `check` and `audit` stages read the
introspected app: the app's providers and routes are registered in a child
process that never boots it (see [Checks that read the introspected app](./cli-checks.md#checks-that-read-the-introspected-app)).
That happens once per run, capped at 10 seconds, after codegen, so a fresh
clone's entry imports by then.

Two kinds of result are printed as [advisory](./glossary.md#plan-states)
lines, which never fail the gate:

- an introspection that fails adds one line to the stage that asked for it;
- each `-unverified` result (a verdict only the app could give, which
  introspection could not confirm) is printed on the check stage, naming why.
  A `--changed` run that changed no source does not introspect, so it prints
  none.

`guren plan:verify` prints the same lines on its check step.

```bash
bunx guren gate            # every stage, in full
bunx guren gate --changed  # check and lint on changed files only; typecheck, audit, tests still in full
bunx guren gate --deps     # add the dependency scan to the audit stage
bunx guren gate --json     # the per-stage report, for tools
```

The scaffolded `.github/workflows/ci.yml` is one `bunx guren gate --deps`
step, so a change that passes the gate locally passes CI. The agent
harness runs it when a Claude Code, Codex or Cursor turn ends (see
[Agent Harness](./agent-harness.md#hooks)), the MCP server exposes it as
`guren_gate`, and `AGENTS.md` tells every agent that reads it to run it before
declaring a change done.

More on these commands in [Checks and Audits in Depth](./cli-checks.md): the audit's [policy rule](./cli-checks.md#the-audits-policy-rule), what [`introspect`](./cli-checks.md#introspecting-the-registered-app) runs, the extra rules for [agent-exposed routes](./cli-checks.md#agent-exposed-routes) and [in-process agents](./cli-checks.md#in-process-agents), [suppressing a false positive](./cli-checks.md#suppressing-audit-findings), [architecture boundaries](./cli-checks.md#architecture-boundaries), and [how the checks read the app](./cli-checks.md#how-the-checks-read-the-app).

## Application Modules

As an app grows past a couple dozen routes, `guren make:module` gives you a self-contained slice of the app instead of piling everything into one flat `app/`, `routes/`, and `db/schema.ts`:

```bash
bunx guren make:module Billing
```

This scaffolds `modules/billing/{index.ts, routes.ts, db/schema.ts}` and wires it in automatically: `db/schema.ts` gets `export * from '../modules/billing/db/schema'`, and `src/app.ts` gets `billingModule` imported and added to `createApp({ modules: [...] })`.

If your root `db/schema.ts` keeps a schema object for drizzle (`export const schema = { posts, users }`, named `schema` or read by a `typeof`), the module gets one of its own, `export const billingSchema = {}`, and the root object spreads it (`{ posts, users, ...billingSchema }`). Declare the module's tables in `modules/billing/db/schema.ts` and list each one in `billingSchema`. `guren check` reports a table missing from either object, including a module table the root object neither lists nor spreads.

Most `make:*` commands accept `--module <name>` to scaffold inside a module instead of the project root:

```bash
bunx guren make:controller Invoice --module billing   # modules/billing/app/Http/Controllers/InvoiceController.ts
bunx guren make:model Invoice --module billing        # modules/billing/app/Models/Invoice.ts
bunx guren make:view invoice/Index --module billing   # resources/js/pages/billing/invoice/Index.tsx
```

Pages stay where codegen reads them. `make:view` and `make:feature` write a module's pages under the top-level `resources/js/pages/`, in a directory named after the module.

`guren check`, `guren audit`, `guren context`, `model:list`, and `doctor` all scan `modules/*/` automatically, with no extra configuration needed. Two exceptions: `make:auth` (authentication is an app-wide concern, not a per-module one) and `make:migration` (drizzle-kit driven; migrations are generated from whichever schema paths `drizzle.config.ts` points at, module or not).

A module's public API is its `index.ts` (the `defineModule()` descriptor it exports) plus `db/schema.ts` for table definitions shared across modules. Once a `modules/` directory exists, `guren check` enforces this automatically, with no `guren.arch.ts` required: a file inside one module reaching into another module's internals (anything other than its `index.ts` or `db/schema.ts`) is a failure, and so is top-level app code doing the same.

```typescript
// modules/billing/index.ts
import { defineModule } from '@guren/core'
import { registerBillingRoutes } from './routes'

export const billingModule = defineModule({
  name: 'billing',
  prefix: '/billing',            // optional URL prefix for every route the registrar declares
  routes: registerBillingRoutes,
  providers: [BillingServiceProvider],  // optional — appended to the app's provider list
  config: [],                    // optional — definitions in modules/billing/config/
})
```

A module can also carry config definitions for services only it uses: keep them in `modules/<name>/config/` and list them in `defineModule({ config: [...] })`. They bind after the app's `createApp({ config })` and share its keys, so a key defined in both places fails the boot (see [Configuration](./configuration.md#definitions-in-a-module)). `guren check` reads that list as wiring for any module `createApp({ modules })` lists.

Inertia pages are not colocated inside `modules/<name>/`. They stay under the top-level `resources/js/pages/`, namespaced by module name instead (`resources/js/pages/billing/Invoices/Index.tsx`). `make:feature Invoice --module billing` follows this convention automatically.

## AI Agent Harness

Apps scaffolded with `create-guren-app` include an agent harness: project guides, rules, skills and an MCP config for Claude Code, Codex, Cursor, GitHub Copilot and OpenCode, plus hooks for the agents that support them. [Agent Harness](./agent-harness.md) lists the files each agent gets and how the hooks work.

| Command | Description | Example |
|---------|-------------|---------|
| `agent:init` | Install the agent harness for the selected agents into an existing app (skips files that already exist; `--force` overwrites) | `bunx guren agent:init --target codex,cursor` |
| `agent:sync` | Refresh framework-managed files (rules, skills, subagents, hooks) for every agent detected on disk | `bunx guren agent:sync` |

## Deployment Recipes

Generate deployment config files directly from the CLI:

```bash
# Dockerfile only
bunx guren deploy

# Fly.io (Dockerfile + fly.toml)
bunx guren deploy --target fly --app my-app

# Railway (Dockerfile + railway.json)
bunx guren deploy --target railway

# Generate all recipes at once with a custom port
bunx guren deploy --target all --app my-app --port 4000

# GitHub Actions workflow running cloudflare:deploy, one deploy at a time
bunx guren deploy --target cloudflare
```

Supported targets are `docker`, `fly`, `railway`, `cloudflare`, and `all` (`all` covers the first three). `cloudflare` writes `.github/workflows/deploy-cloudflare.yml`, which needs the [cf CLI setup](./cloudflare.md#deploying-with-the-cf-cli-beta) and the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. When a file it would write already exists, the command lists every such file and writes none; pass `--force` to overwrite them.

Vercel and AWS Lambda use plugins, installed with `bunx guren plugin @guren/plugin-vercel` and `bunx guren plugin @guren/plugin-lambda`, and `--target vercel` is rejected. [Deployment](./deployment.md) walks through both.

## OpenAPI Commands

| Command | Description | Example |
|---------|-------------|---------|
| `openapi:generate` | Generate an OpenAPI 3.1 document from route definitions | `bunx guren openapi:generate` |

Requires the optional `@guren/openapi` package (`bun add @guren/openapi`).

### openapi:generate Options

```bash
# Generate with defaults (reads routes/web.ts, writes .guren/openapi.gen.json)
bunx guren openapi:generate

# Custom title, version, and description
bunx guren openapi:generate --title "Blog API" --version "1.0.0" --description "My blog"

# Custom routes file and output path
bunx guren openapi:generate --routes routes/api.ts --out docs/openapi.json

# Include a server URL
bunx guren openapi:generate --server "https://api.example.com"

# Overwrite existing file
bunx guren openapi:generate --force
```

| Flag | Default | Description |
|------|---------|-------------|
| `--routes` | `routes/web.ts` | Path to the route registration file |
| `--out` | `.guren/openapi.gen.json` | Output path for the generated document |
| `--title` | `package.json` name or `"Guren API"` | OpenAPI document title |
| `--version` | `package.json` version or `"1.0.0"` | OpenAPI document version |
| `--description` | `package.json` description | OpenAPI document description |
| `--server` | — | Server URL to include |
| `--app` | Current directory | Application root directory |
| `--force` | `false` | Overwrite existing files |

The command extracts Zod schemas and OpenAPI metadata (`summary`, `description`, `tags`, `operationId`, `deprecated`) from route contracts and produces an OpenAPI 3.1 JSON document. See [Routing — OpenAPI](./openapi.md) for details on annotating routes.

## Route Commands

| Command | Description | Example |
|---------|-------------|---------|
| `route:list` | List all registered routes | `bunx guren route:list` |

### route:list Options

Display all application routes with filtering and sorting capabilities:

```bash
# List all routes
bunx guren route:list

# Filter by HTTP method
bunx guren route:list --method GET

# Filter by path pattern
bunx guren route:list --path users

# Filter by route name
bunx guren route:list --name admin

# Sort routes
bunx guren route:list --sort path
bunx guren route:list --sort method
bunx guren route:list --sort name

# Reverse sort order
bunx guren route:list --sort path --reverse

# Output formats
bunx guren route:list --format table   # Default table format
bunx guren route:list --format json    # JSON output
bunx guren route:list --format compact # Compact single-line format
```

## Agent Tool Commands

Routes that declare `.agent()` metadata are exposed to AI agents as MCP tools (see [Agent Tools](./route-contracts.md#agent-tools)). These commands report what an agent would see, derived live from your route graph rather than read from `.guren/agents.gen.ts`, so they answer correctly even when that manifest is missing or stale.

| Command | Description | Example |
|---------|-------------|---------|
| `tool:list` | List the agent tools this application exposes, and below them the [skills](./mcp-skills.md) its MCP endpoint would serve | `bunx guren tool:list` |
| `tool:inspect` | Show one tool's full derivation | `bunx guren tool:inspect posts.store` |
| `tool:call` | Invoke one tool the way an agent would | `bunx guren tool:call posts.index` |
| `tool:dev` | Serve the tools locally with a throwaway token | `bunx guren tool:dev` |
| `tool:log` | Read the agent audit trail | `bunx guren tool:log --tail` |

```bash
# Every exposed tool, with its method, path, protocol exposure,
# authorization ability and MCP annotation hints
bunx guren tool:list

# The raw derivation, including any warnings, with the skills under `skills`
bunx guren tool:list --json

# One tool: input fields, output schema, authorization,
# annotations, approval and redaction
bunx guren tool:inspect posts.store
bunx guren tool:inspect posts.store --json

# Run the app's MCP endpoint locally with a token that lasts only as long
# as the command, and print the MCP Inspector invocation for it
bunx guren tool:dev
bunx guren tool:dev --as 42 --port 4000
```

`tool:list` and `tool:inspect` options:

| Option | Default | Description |
|--------|---------|-------------|
| `--routes` | The app's routes entry: `routes/web.ts`, else `routes/api.ts` — the same probe `check` and `audit` use | Path to the routes entry file |
| `--app` | Current directory | Application root directory |
| `--json` | `false` | Output the derived tools as JSON |

`tool:call` goes one step further and actually invokes a tool, through the same dispatch contract an MCP client's call goes through. It boots the application, so its tools come from the graph the running app serves, which is why it takes no `--routes`.

```bash
# Call a tool with arguments
bunx guren tool:call posts.store --input '{"title":"Hello agents"}'

# Rehearse it: run the middleware and validate the contract, stop before the handler
bunx guren tool:call posts.store --input '{"title":"Hello"}' --preflight

# Call as a user, and read the result as JSON
bunx guren tool:call posts.index --as user:42 --json
```

| Option | Default | Description |
|--------|---------|-------------|
| `--input` | `{}` | Tool arguments as a JSON object |
| `--as` | (unauthenticated) | Authenticate as a user (`user:42`). Development only: sets `GUREN_TESTING=1` for the process, so the app accepts an injected user instead of a real credential, and passwords hash with the cheap test parameters (see [Testing](./testing.md#password-hashing-in-tests)) |
| `--preflight` | `false` | Ask for a verdict instead of an execution — the handler does not run |
| `--confirm` | `false` | Run a tool that asks its caller to confirm, without being asked. A terminal is asked otherwise, and anywhere else the call is refused (see [Asking the calling user](./agent-tool-governance.md#asking-the-calling-user)) |
| `--app` | Current directory | Application root directory |
| `--json` | `false` | Output the call result as JSON |

The command exits non-zero when the call comes back as an error result, so a 422 or a 403 is not read as a success by a script. See [Agent Interface — Calling a tool yourself](./agent-interface.md#calling-a-tool-yourself).

When the application has an [audit trail](./agent-tool-governance.md#the-audit-trail) configured, the call is recorded in it as `surface: 'cli'`.

`tool:dev` serves the application's *own* endpoint, so it requires
[`@guren/plugin-mcp`](./agent-interface.md) to be installed and registered, and
says so if no endpoint answers. The token it issues lives in memory for that
process only: nothing is written to your app's token store, and stopping the
command revokes it. It refuses to run with `NODE_ENV=production`.

| Option | Default | Description |
|--------|---------|-------------|
| `--as` | a placeholder id | User ID tool calls authenticate as. The default matches no record, so listing tools works while a call whose policy loads a user fails visibly |
| `--path` | `/mcp` | Endpoint path, when the plugin is mounted elsewhere |
| `--port` | `3333` | Port to listen on (`0` picks a free one) |
| `--host` | `127.0.0.1` | Hostname to bind |
| `--app` | Current directory | Application root directory |

> [!WARNING]
> The printed token grants `tools:*`. The default bind is loopback, so it stays on your machine; `--host 0.0.0.0` makes the endpoint (and that token) reachable from your network for as long as the command runs.

`tool:log` reads the audit trail back. Unlike its neighbours it boots nothing. An audit trail has to be readable when the application it records is not startable.

```bash
# The last 50 records
bunx guren tool:log

# Follow, including the rollover into tomorrow's file
bunx guren tool:log --tail

# Only denials, only this tool, only the last two hours
bunx guren tool:log --denied
bunx guren tool:log --tool posts.store --since 2h -n 200

# Raw records, one per line, for piping
bunx guren tool:log --json | jq 'select(.status >= 400)'
```

| Option | Default | Description |
|--------|---------|-------------|
| `--file` | `storage/logs/agent-audit.log` | Base path of the trail; dated files sit beside it |
| `--tail`, `-f` | `false` | Follow the trail as records arrive, across the midnight rollover |
| `--tool` | (all tools) | Only records for this tool |
| `--surface` | (all surfaces) | Only `mcp`, `dev-mcp`, `cli`, `webmcp`, `durable`, or `in-process` |
| `--denied` | `false` | Only denials |
| `--since` | (no cutoff) | Only records newer than a duration such as `30m`, `2h`, `7d` |
| `-n` | `50` | How many records to show |
| `--app` | Current directory | Application root directory |
| `--json` | `false` | Output one raw record per line, for piping |

`-n` applies **after** filtering, so `--denied -n 50` is the last fifty denials rather than the denials among the last fifty records. Records only exist once a sink is configured: the trail is opt-in, and the command prints the configuration line to add when it finds none. See [Control and Audit Agent Tool Access — The audit trail](./agent-tool-governance.md#the-audit-trail).

Everything shown is derived from contracts the route already carries: the input schema merges its `params`, `query` and `body` schemas, the output schema comes from `output`, and the authorization ability comes from the policy its middleware chain checks. Nothing is declared twice, so a tool cannot advertise a schema the endpoint does not validate.

`bunx guren codegen` writes the same derivation to `.guren/agents.gen.ts` for apps that expose at least one tool, and removes that file for apps that expose none.

## Config Commands

| Command | Description | Example |
|---------|-------------|---------|
| `config:cache` | Cache all configuration files | `bunx guren config:cache` |
| `config:clear` | Clear the configuration cache | `bunx guren config:clear` |
| `config:show` | Display configuration cache info | `bunx guren config:show` |

### Configuration Caching

Cache your configuration files for improved performance in production:

```bash
# Cache all configuration
bunx guren config:cache

# Clear the cache
bunx guren config:clear

# View cache info
bunx guren config:show
```

The cache is stored in `bootstrap/cache/config.json`. Configuration files are loaded from the `config/` directory (including nested subdirectories).

**Note:** After modifying configuration files, run `config:cache` again to update the cache.

## Database Commands

| Command | Description | Example |
|---------|-------------|---------|
| `db:migrate` | Run pending database migrations | `bunx guren db:migrate` |
| `db:rollback` | Explain how to undo migrations (they only run forward) | `bunx guren db:rollback` |
| `db:reset` | Drop all tables and re-run migrations | `bunx guren db:reset` |
| `db:seed` | Run database seeders | `bunx guren db:seed` |

### db:migrate Options

`db:migrate` applies every pending migration in the folder `config/database.ts` configures as `migrationsFolder` (`db/migrations` in a scaffolded app). It never asks for confirmation, so a deploy pipeline can run it unattended.

Before applying anything it reads each pending `migration.sql` and refuses, with a non-zero exit, a statement that drops a table or column, narrows a column type, rebuilds a SQLite table, renames, truncates, or deletes every row, unless the migration carries a `-- guren:allow-destructive` comment. The refusal names each statement as `db/migrations/<folder>/migration.sql:<line>`, and holds in every environment. [Destructive migrations](database.md#destructive-migrations) explains what counts and how to acknowledge one.

```bash
# Run migrations
bunx guren db:migrate

# Check the pending migrations for destructive statements without applying them
# (exits 1 when one is not acknowledged; reads the database's migration tracker)
bunx guren db:migrate --dry-run

# Apply destructive statements no migration acknowledges, for this run only
bunx guren db:migrate --allow-destructive

# Output the result as JSON; `destructive` lists what the guard judged
bunx guren db:migrate --json
```

### db:rollback

Migrations are generated by drizzle-kit and only run forward, so there is no batch to roll back. `db:rollback` takes no options. It prints the alternatives below and exits with a non-zero status, which stops a script that calls it.

- In development, `bunx guren db:reset --seed` drops every table and re-applies all migrations.
- To discard a migration you have not committed, delete its folder under `db/migrations/`, then run `bunx guren db:reset`.
- In production, revert the change in `db/schema.ts` and generate a new migration with `bunx guren make:migration`.

### db:seed Options

`db:seed` runs every seeder in the folder `config/database.ts` configures as `seedersFolder` (`db/seeders` in a scaffolded app), in filename order. There is no option to run a single seeder. Prefix the filenames (`001_`, `002_`, …) when the order matters.

```bash
# Run all seeders
bunx guren db:seed

# Force seeding in production
bunx guren db:seed --force

# Show what would happen without executing
bunx guren db:seed --dry-run

# Emit the run summary as JSON
bunx guren db:seed --json
```

> [!NOTE]
> `--json` covers the command's own summary. Seeder stdout is not suppressed (the `make:seeder` template logs a line per seeder), so silence those before piping to `jq`.

## Queue Commands

| Command | Description | Example |
|---------|-------------|---------|
| `queue:work` | Start processing queued jobs | `bunx guren queue:work` |

### queue:work Options

```bash
# Process jobs from default queue
bunx guren queue:work

# Process specific queue
bunx guren queue:work --queue emails

# Limit number of jobs
bunx guren queue:work --max-jobs 100

# Stop when queue is empty
bunx guren queue:work --stop-when-empty

# Run up to 10 jobs at once (order is not guaranteed above 1)
bunx guren queue:work --concurrency 10
```

## Shared Options

`make:*` and `add` commands share one writer option:

- `--force` / `-f`: Overwrite files even if they already exist. `add ai` and `add prototype` take `--force` without the `-f` alias.

Run a command from the app's root directory; it acts on the current directory.

## Template Details

Generated files match the Laravel-inspired ergonomics of the framework:

- Controllers extend `Controller` and use helpers like `this.inertia()`.
- Models extend `Model<TRecord>` and prefill `static table`. Use the helpers for quick CRUD, or call Drizzle’s RQB directly. `Model.newQuery().toDrizzle()` lets you start from the model, scopes included, while still writing Drizzle queries.
- Views are React + TypeScript + Tailwind CSS functional components.

After generation remember to wire up routes and connect `static table` to the proper Drizzle schema. Complex queries can go through `toDrizzle()`, which keeps the model's scopes, or skip the model entirely with your Drizzle database (`getDatabase()`).

## Scaffolding New Apps

Use the dedicated bootstrapper when starting from scratch:

```bash
bunx create-guren-app my-app
```

The CLI copies the template, updates metadata, and asks a few questions. Each has a flag that answers it:

- `--mode ssr` (default) keeps server-side rendering enabled via `autoConfigureInertiaAssets`; `--mode spa` disables it.
- `--db sqlite` (default), `--db postgres` or `--db mysql` picks the database driver.
- `--agents codex,cursor` picks the coding agents to install the [agent harness](./agent-harness.md#choosing-agents) for; `--agents none` skips the harness.
- `--git` initializes a git repository with an initial commit. It is asked only in an empty directory outside another repository.

`--blueprint api`, `blog` or `worker` starts from another starter than `default` (an API-only app, a blog with sign-in, or queues and scheduling preconfigured). `--auth` adds authentication, and `--force` overwrites a non-empty directory.

## Troubleshooting
- `command not found: bunx`: Your Bun version may be outdated. Install the supported Bun 1.4.5 baseline.
- `Error: Port already in use`: The development server (default port 3333) is occupied. Update `PORT` in `.env` and restart.
- `Database connection failed`: A new app uses SQLite at `./data/guren.db`, so check `DATABASE_URL` in `.env`. On an app created with `--db postgres` or `--db mysql`, make sure the database is running (`bun run db:up`) and that `DATABASE_URL` points at it.

## Interactive REPL

Launch the framework-aware console with:

```bash
bunx guren console
```

> This is an interactive REPL, not your application's commands. To run those, use `bun run console <command>`. See the [console commands guide](./console.md).

The command boots your application (honouring `src/main.ts` and registered providers), then drops into a prompt preloaded with useful globals: `app`, `auth`, discovered models, database helpers, and utilities from `@guren/testing`. Use `:help` to explore console shortcuts, or `:editor` when you need a multiline buffer.

### Typical workflow

1. **Launch** – `bunx guren console` from your project root.
2. **Execute code** – Issue ad-hoc queries or inspect services already registered during bootstrap scripts such as `src/main.ts`. Because the REPL shares scope across commands (and auto-registers models), you can run statements like `await Post.all()` directly without re-importing classes.
3. **Reset state** – Exit with `Ctrl+D` (or `.exit`) and relaunch the console when you need a clean slate.

### Tips

- Press `Ctrl+D` (or type `.exit`) to leave the REPL.
- `reloadModels()` refreshes the discovered model list if you add a new class while the console is running.
- `:load path/to/script.ts` executes the contents of a file inside the current session.
- Need the plain Bun REPL? Run `bun repl` for a minimal prompt or `bun repl --inspect` to pair with DevTools.

## Application graph and runtime errors

| Command | Description | Example |
|---------|-------------|---------|
| `graph` | Print how the app is wired (routes, controllers, models, pages and the evidence linking them), read from the project on disk | `bunx guren graph --json` |
| `runtime:errors` | List the server errors the running development app hit recently (needs `GUREN_MCP=1`) | `bunx guren runtime:errors --json --url http://127.0.0.1:3333` |

[Application Graph and Runtime Errors](./application-diagnostics.md) covers both, the MCP tools that serve the same data to coding agents, and the Dev Center.
