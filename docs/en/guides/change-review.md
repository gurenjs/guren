# Change Review

`bunx guren add review` installs a GitHub workflow that judges every pull request before a person reads it. For each change it records the facts that matter to a reviewer (a migration, a route that lost its policy check, a new dependency advisory) and the review lane they set as a floor: `low`, `medium` or `high`. The workflow runs the first four `change:*` commands below, and you can run each of them locally; `change:stats` counts what came out of the line afterwards.

| Command | What it does |
|---------|--------------|
| [`change:lane`](#changelane) | Reads the change between two commits and prints its facts and lane |
| [`change:evidence`](#changeevidence) | What CI runs: the gate plus the lane, written as files for the job summary |
| [`change:records`](#changerecords) | Prints each route's security record, the input `change:lane` compares |
| [`change:policy`](#changepolicy) | Regenerates the generated block of `REVIEW.md` |
| [`change:stats`](#changestats) | Counts reverts, closed plans, waivers and lessons over a window, and with `--remote` the floor against the lane label |
| [`sweep`](#sweep) | Reads the checks that report without writing, and with `--file` keeps one issue per finding class; `--numbers` adds the previous month's numbers, which `--file` keeps in one pinned issue |
| [`release:check`](#releasecheck) | Runs before a deploy: holds it while routes on the prototype fixture would make the production boot refuse to start |
| [`release:record`](#releaserecord) | Writes the record a deploy keeps: the commit, the pull requests since the previous release, the migrations added since then, the routes left on the prototype fixture and the landmark check after it |
| [`make:lesson`](#lessons) | Records a lesson that reviewers and agents read |

Each pull request is judged in this order:

```mermaid
flowchart LR
  Push["pull request<br/>pushed"]
  Facts["facts: git objects,<br/>audit of both sides,<br/>advisories"]
  Plans["open plans lower<br/>declared facts"]
  Policy["guren.review.ts<br/>raises or lowers"]
  Floor["floor: the<br/>highest lane"]
  Holds["holds: gate,<br/>plans, browser run"]
  Verdict["eligible for low:<br/>floor low, no hold"]

  Push --> Facts --> Plans --> Policy --> Floor --> Verdict
  Push --> Holds --> Verdict
```

## Set Up the Workflow

```bash
bunx guren add review
```

`add review` installs the Change workflow, which runs `bunx guren change:evidence` on every pull request and every push to `main`. It is for an application at the root of its repository, since GitHub reads workflows from there alone, and it refuses one below it. The command writes eight files once (ten for an app whose harness includes Cursor, with `APPROVAL_POLICY.md` and `.cursor/BUGBOT.md`), and a re-run leaves each one that exists alone unless you pass `--force`, which replaces every one but `REVIEW.md`:

- `guren.review.ts`, the review policy (below).
- `REVIEW.md`, which Claude Code Review reads: your rules for a reviewer, and a block `bunx guren change:policy` generates from the application (what `change:lane` always puts at `high`, the models with sensitive columns, the routes that change data with the middleware and the policies their action names, which says where to look rather than that a policy is enforced, and the routes agents can call on the surfaces they are exposed to). Once it exists, only its generated block is rewritten, by `change:policy`. It is not written when the application does not load, since a block describing nothing would read as current.
- `.github/workflows/change.yml` runs the evidence on the pull request's head commit (not GitHub's merge commit) with its full history. It fetches a base no branch keeps (after a force push) and runs again when a pull request is retargeted to another base. It downloads the record a push run on the default branch stored for the merge base and passes it as `--base-record` (with `actions: read`, and only from such a run, since a pull request writes none of them). It adds `evidence.md` to the job summary and uploads `record.json` as `guren-record-<head sha>`. It also uploads `change.json` as `guren-change-<head sha>` for 30 days, for the Dev Center's change page: the facts and the reading list, with no command output and no hold message. A workflow written before this step can add it by hand:

```yaml
      - name: Change
        if: ${{ !cancelled() && hashFiles('.guren/evidence/change.json') != '' }}
        continue-on-error: true
        uses: actions/upload-artifact@v7
        with:
          name: guren-change-${{ env.HEAD }}
          path: .guren/evidence/change.json
          retention-days: 30
          overwrite: true
```

When the run verifies the screens pages step of a plan ([Screens first](./implementation-plan-format.md#screens-first)), the evidence names the `dist/prototype/` its `build:prototype` wrote, under Prototype, and the workflow uploads that directory as `guren-prototype-<head sha>` for 30 days: download it and serve the directory statically to walk the screens before any of them reads the database. Anyone who can read the repository's workflow runs can download it, and Vite writes every `VITE_*` value the build sees into its JavaScript, so keep secrets out of those. An app whose `prototype.outDir` names another directory gets no artifact. The job fails only when the gate fails: the summary and the record are kept when it does, and a failed upload does not fail it. Add `--no-deps` to the evidence step if the runner cannot reach the npm registry.
- `.github/workflows/sweep.yml` runs `bunx guren sweep --file --numbers` every Monday and on demand, with `issues: write` and read access to pull requests and workflow artifacts, on the whole history ([`sweep`](#sweep)).
- `.github/workflows/deploy.yml` runs on demand for an environment you name (`production` by default) checks the release before deploying ([`release:check`](#releasecheck)) and keeps a release record of each deploy ([`release:record`](#releaserecord)). Its Deploy step is a placeholder that fails until you replace it with your own deploy command.
- `.github/pull_request_template.md` asks for the issue and the plan, and asks the reviewer, in text the pull request shows, for one `lane:` label: the review the change needed in their own judgement, whatever floor the workflow printed. The job summary repeats the request, since a pull request opened with `gh pr create --body` never uses the template.
- `.github/ISSUE_TEMPLATE/feature.md` and `defect.md`.
- For an app whose agent harness includes Cursor (`bunx guren agent:init --target cursor`), `APPROVAL_POLICY.md`, which Cursor's PR Routing & Approval reads: approve only a pull request whose Change evidence reads `eligible for low`. `change:policy` then also keeps `.cursor/BUGBOT.md`, which Bugbot includes on every review, with the same block, cut to what is always read by a person when the whole file, your rules included, would pass the 30,000 characters Bugbot reads; one that passes it even so is refused, and neither file is written.

The labels have to exist before a reviewer can pick one, so the command prints the three `gh label create` lines. The Change workflow runs the same gate as the scaffolded `ci.yml`, and the command says so when that file still has its `bunx guren gate` step, which can go once the Change workflow has passed on a pull request.

It also offers `GUREN_DECISIONS=1` for your `dev` script, which lets the Dev Center your dev server mounts approve plans, review pull requests and triage issues ([Dev Center](./application-diagnostics.md#dev-center)). It never writes the flag, and says nothing once the script sets it.

## Keep `REVIEW.md` Current

Run `bunx guren change:policy` after a change to routes, policies, models, lessons or `guren.review.ts`; `--check` writes nothing and exits 1 while the block is stale, and both exit 1 without writing when the application cannot be read.

The block describes the application as it registers without its env files (`.env` and the rest Bun would load, which a machine keeps out of git), so it reads the same on your machine and in CI: whatever an env file in the application or in the directory you run from sets, under any `NODE_ENV`, is left out, and a variable your shell exports at another value still applies, unless an env file builds its value from another variable (`${PORT}`), which is left out whatever it expands to.

`change:evidence` runs the same check where `REVIEW.md` exists and holds the change while its block is stale (`review-doc-stale`) or the application cannot be read for it (`review-doc-unchecked`), without failing the workflow. `change:lane` reads any edit to `REVIEW.md` as `high` (and to a `BUGBOT.md`, an `APPROVAL_POLICY.md` or `.cursor/approval-policies/`), the generated block included: the reviewer reads the whole file, and nothing in a change checks the block against the application.

## The Review Policy

`guren.review.ts` changes the lane `change:lane` and `change:evidence` give a change:

```ts manual
import { defineReviewPolicy } from '@guren/cli/review'

export default defineReviewPolicy({
  approvals: { low: 0, medium: 1, high: 2 },
  paths: { high: ['app/Billing/**', 'config/session.ts'], medium: 'config/**' },
  facts: { 'agent-tool': 'high', 'schema-changed': 'low' },
  identities: 'auto',
  merge: { low: 'person' },
})
```

- `paths` sets the floor of a change that touches a matching path, relative to the application root. `*` matches within one segment and `**` across any number, and a glob with neither names a file or a directory, as in CODEOWNERS. Any other glob syntax (an empty, `.` or `..` segment, braces, brackets, `?`, an extglob such as `@(a|b)`) makes the policy unreadable rather than match nothing. Each glob that matches is a `review-path` fact.
- `facts` sets the lane of a fact. Any fact can be raised. Only a fact a plan could declare can be lowered, and only as far as a declaration would take it: `schema-changed`, `migration`, `file-added` (an added source file, or an edit read as the plan's addition, which a raise set for `source-edited` still reaches), `policy-added`, `file-removed` (a deletion a plan declares, which a raise set for `source-removed` still reaches), the route facts (`route-added`, `route-changed`, `route-removed`, `agent-tool`) the application entry's list facts (`provider-added`, `config-added`), `env-added` and the navigation facts (`nav-added`, `nav-changed`, `nav-removed`) to `low`, `policy-changed` and `dependencies-changed` no lower than `medium`. The facts that are always high (a gate input, a destructive migration, an edited acceptance test, an audit failure) and the other edits to existing source cannot be lowered, and neither can an added file that is not source or a function inside a schema's tables and code beside them. The report prints `lowered by guren.review.ts` or `raised by guren.review.ts` beside each fact the policy set.
- `approvals`, `review`, `identities` and `merge` describe how a change of each lane is to be approved and merged. Nothing enforces them yet: `evidence.md` prints the approvals the floor would need.

The policy that applies is the one at the merge base, so a pull request that edits `guren.review.ts` is judged by the policy it started from, and the edit (a gate input, so `high`) takes effect once merged. The file is read as data and never run, so every value has to be written in place: a variable, a spread or a function call inside it, a key the policy does not know, or a lowering it does not allow makes the whole file unreadable. An unreadable policy is applied not at all, and the change is held at `high` with the reason under "Not judged", since a raise it holds would otherwise not show.

## `change:lane`

```bash
bunx guren change:lane --base 9f2c1ab --head 4e7d0c3
```

`change:lane` prints the facts of a change between two commits and the review lane they set as a floor (`low`, `medium` or `high`). The facts are read from git objects and never from the working tree: gate inputs, plan records, migrations, schema tables, acceptance tests, policies and dependencies. `--base` and `--head` take commit SHAs, and the change is read from their merge base. It exits 0 whatever the lane, and `--json` prints the versioned report.

### The Audit of Both Sides

It also audits both sides of the change and reports what the base did not have: an audit failure, a sensitive column in a response, a CSRF exemption, a security default switched off, a model rule's warning (`mass-assignment`, `owner-fillable`, `hidden-columns`) new on a model the change edits, or naming a column the base's did not, a suppressed finding. For that it exports each commit to a temporary directory and runs `guren audit` there with the install on disk, which loads the application's code under the environment of the shell that ran the command.

The audit is not taken when a commit's lockfile is not the one installed, when nothing is installed, when a package is installed from the repository itself (a workspace member, a `link:` or `file:` dependency), or when a commit tracks a symlink inside the application; `--no-audit` skips the step.

### Facts a Plan Declares

A fact an approved plan declares takes the lane the declaration gives: while a plan is approved at its current hash and not closed, and the change writes no plan record, an added source file that `plan:scaffold` writes for an element the plan adds and an added table of a model the plan adds are `low`, with the plan and the element beside the fact (`declared by docs/plans/comments/plan.json#model.comment`).

- **Files.** The file is at that path and exports the names the scaffold's own output exports; a policy's provider must be the one the scaffold writes, a policy or controller file must hold nothing but imports, types and the class, which extends the base the scaffold imports and has no member but the planned abilities or actions.
- **Tables.** The table must be declared as the scaffold writes it into that schema, columns, defaults, keys and indexes included; the code inside it that the schema reader does not follow (a `sql` default, the index callback) is then the scaffold's own and no longer keeps `db/schema.ts` at `medium`, and neither does listing it in an object of tables, while a table dropped from such an object does.
- **Migrations.** An added migration is `low` too when it does nothing but create the tables the plan adds, in the statements drizzle-kit writes, read both as a whole and as drizzle's migrator cuts it at `--> statement-breakpoint`: each `CREATE TABLE` has exactly the planned columns, each with the type, nullability, keys and default the scaffold's builders give it, every planned unique, index and foreign key (with its delete rule) is stated once, after its table, and nothing else is, its folder holds `migration.sql` and `snapshot.json` and nothing else, and the snapshot is the previous migration's plus what the SQL creates.

### Route Facts

When both sides' security records are compared (below), a route the head registers with no counterpart at the base is `route-added`, a base route no head route matches is `route-removed`, a matched route whose record differs in anything is `route-changed`, and a route gaining, changing or losing `.agent()` is `agent-tool`, each `medium`.

An added route is `low` when the plan adds it in the project root with the same method, path and name, and its record holds what the plan states: the planned controller action as the scaffold's controller file exports it, exactly the planned middleware by name (an `auth` that requires a user), the planned bindings by model file and export, the planned agent metadata, each contract as the planned validator's export from a plan model's validator file, rendered with the planned keys, types, requiredness and rules as `plan:status` judges them, and an `authorize()` call of the planned policy ability on the policy's model, `[Model, record]` where every route to the action binds one record and otherwise that or the bare class, awaited as a statement of the action's body, in a controller that imports that model under its own name from its file and binds the name nowhere else.

- A route whose name another registered route has is not declared.
- Since `--mount` registers the scaffold's routes first, a route is not declared while a route registered after it that the change does not add, of the same method or `ALL`, has a path some request could match too.
- A binding is read with its lookup column, so a planned `key` is held to it and an unplanned one shows as a changed route; on an older `@guren/core` the columns are unread, and no binding is declared.
- The routes file the scaffold writes is `low` when it is that file as the scaffold writes it against the head's model and validator files, and the edit to the routes entry no longer keeps the change at `medium` when it is exactly what `plan:scaffold --mount` writes, the mounted file is still what the scaffold wrote, and every route fact of the change is a declared addition of that file's routes, each once, unless an alias the mounted file sets is one another route uses, directly or through a group, and no top-level statement of the entry's registrar sets it on its router after the call.
- The `authorize()` call must be one the action awaits as a statement of its own body, with no statement before it that may return; the entry is read as written, so an entry statement that does not run reads the same, which the report says beside a declared route.

A route the `screens` task registered on the prototype fixture ([Screens first](./implementation-plan-format.md#screens-first)) and the change gives its action is a `route-changed`. It is `low` when its record holds the plan's added route as above, at the name, method and path it had on the fixture, and the base registers no second route of that name. The overlap rule does not apply, since the route answered the same requests on its fixture. A route on the fixture is recorded as an action that checks nothing, so the promotion compares as checks added, and moving a route back onto the fixture reads as `authorization-removed` and `validation-removed`.

- The edit to the routes file no longer keeps the change at `medium` when it only promotes routes: each `prototype` handler replaced by `[Controller, 'action']`, with a `bind` option (a model, or `[Model, 'column']`) and an `agent` option or `.agent()` call holding only literals and names, the imports of those controllers and bound models, resolving into `app/Http/Controllers/` or `app/Models/`, and the `prototype` import gone once no route uses it. Each promotion must be one declared `route-changed` at its method and path.

A file or table a second open plan also claims stays where it was.

### The Application Entry, Env Keys and Commands

- An edit to the application entry (`src/app.ts`, else `app.ts`) that only adds entries to the `providers` and `config` arrays of its `createApp()` literal (the factory imported from `@guren/core`, called at the top level), each a name, with the import binding it, is a `provider-added` or `config-added` fact per entry, `medium`. Anything else in the file keeps it `source-edited`, and so does a literal holding a spread, a computed key or `__proto__`, a method or accessor named after a list, or an added import of a name the rest of the file reads.
- A provider is `low` when the entry is exactly what `plan:scaffold` writes for one scaffold step's providers, and the provider and the policy it registers hold what the plan declares (the provider whole, the policy its planned abilities). A declared file with a twin of another extension beside it (a `P.js` beside `P.ts`, which Bun runs in its place) is not declared.
- An entry an open plan's `providers` or `config` element adds is `low` when the entry is a default import of the element's file (`app/Providers/<className>`, `config/<name>`) and one plan alone adds it ([Providers and config](./implementation-plan-format.md#providers-and-config)).
- A key added to `defineEnv()` in `config/env.ts` is `env-added`, `medium`, and `low` when an open plan's `env` element adds it and its builder chain declares what the element states ([Environment keys](./implementation-plan-format.md#environment-keys)).
- An entry of `config/navigation.ts` added, altered or removed, with the import its `can` model needs and nothing else in the file, is `nav-added`, `nav-changed` or `nav-removed`, `medium`, and `low` when an open plan's `navigation` element of that route and change states it ([Navigation entries](./implementation-plan-format.md#navigation-entries)).
- An added file that one open plan's `make:*` command writes is `low` while it is what the generator writes, or, where an element the plan adds in the command's module owns its class, while it passes that element's check; a provider and a routes file are always held to what the generator writes ([Commands](./implementation-plan-format.md#commands)).

### What Stays `medium`

A route changed or removed beyond what an open plan's `alter` or `drop` route states, a migration that does anything else, an altered table, a removed file no `drop` element of an open plan owns, what a blueprint or a generator writing several files writes, and an edited policy stay `medium` for now. An edit to a model or controller file an earlier task of the plan added is read as that plan's addition when the commit that added the plan's approvals did not have the file and every route's security record was compared.

### Dependency Advisories

When the change touches dependencies, it also runs `bun audit` on both sides of the `bun.lock` that governs each changed file (nothing is installed, the registry the base's `.npmrc` names is asked with no registry override from the environment, and both sides are read against today's advisories), and reports each advisory the head has and the base does not as `dependency-advisory`, always `high`; `--no-deps` skips it.

A manifest whose `bun.lock` did not change, a binary `bun.lockb`, a base with dependencies but no `bun.lock`, and a scan `bun audit` warned about (a registry it skipped) are listed as not judged. Any `.npmrc` is a gate input, since it names the registry an install asks.

### Security Records

In the same two exports it reads each route's security record (`guren change:records`) and compares base and head route by route, matched by controller action and then by method and path:

- A guard gone from the middleware chain, an `authorize()`/`can()` call or an `auth.userOrFail()` gone from the action, or an `authorize()` that no longer runs whenever the action does (now under a condition, after a statement that may return, in a `try`, behind `void` or `.catch()`, or in a helper) is `authorization-removed`, and one that never did is compared by the whole action, since a later statement may call it or act on its denial, and a contract schema or a validate call gone is `validation-removed`, both always `high`.
- A record it cannot order against the base (a reordered chain, a middleware with no capability removed, another ability or subject (a subject's class is followed through imports and re-exports to the file declaring it, so a class of the same name from another file is another subject), a validator replaced by another, a schema that lost a key or a bound, a schema an action validates with whose declaration changed, an action it could not read) is listed as not judged at `high`, as is a head the change made unreadable; one that only gained guards or bounds gives no fact.
- A call it cannot name (an ability built at request time, a gate asked by hand, a schema written in place) is compared by a digest of the action's body and of the declarations its arguments reach, so it is incomparable only when that source changed. An argument that names a local of the action widens the digest to everything the body names, and an inherited action is compared by its class statements along `extends`, so a change to either can read as incomparable though no guard moved; a schema or ability an inherited action names in another file is not followed. An import through an alias other than `./` or `@/` is compared by its specifier alone. The body of an inline route handler is not read.

Where the base cannot be rebuilt from this install, `--base-record <file>` takes the `record.json` an earlier run of `change:evidence` wrote for the merge base and compares its records with the head's, read alone; a record of another commit, format, deploy target or `NODE_ENV` is not compared and is listed as not judged with the run that would write a comparable one, and a record written by another version of `@guren/cli` or of the framework is compared and named beside the result.

### What It Does Not Judge

What it does not read (the records when the base cannot be rebuilt from this install and no stored record stands in, advisories it could not scan, a side it could not audit) is listed under "Not judged" and keeps the floor at `medium` or above.

## `change:evidence`

```bash
bunx guren change:evidence --base 9f2c1ab --head 4e7d0c3
```

`change:evidence` is what CI runs in place of the bare gate: it runs `guren gate --deps`, judges the change as `change:lane` does, and writes `evidence.json`, a compact `record.json` and `evidence.md` (a job summary) into the application's `.guren/evidence/` or `-o <dir>` (from where the command runs). It fails exactly when the gate fails: a file it cannot write is reported on stderr and changes no exit code.

What the evidence could not establish is a hold:

- a failed gate;
- a checkout that is not at `--head`, moved while the gate ran, or has uncommitted changes to tracked files;
- committed files the gate's codegen rewrote;
- a change it could not read (a shallow clone) or that holds no commit (a head behind its base);
- a plan the change is under that falls short of the table below;
- for a change to a page, a routes file or a translation catalog, a browser run that falls short (below);
- where `REVIEW.md` exists, a block `change:policy --check` finds stale or an application it cannot read for that check.

For each plan at the head that is not closed, `evidence.json` records the plan's evidence. The change's tasks have their steps run by `plan:verify` on the checkout as on a fresh clone: no `.guren/plans/` state file is read or written, and the red runs below are carried in its place. The evidence also records the red run of each behaviour of the tasks the change contains, which is what a fresh clone has no record of. A task is in the change when a commit of the change (one the head has and the base branch does not, merges aside) names one of its step ids in its message, as the `plan-implement` skill commits. With `--no-audit` nothing is run and the red runs are not observed. Each behaviour is one of:

- `exempt`: the plan marks it `alreadyHolds`.
- `landed`: at the merge base, a test titled with its id already requests its route (or runs its console command), the plan there states the same behaviour, and the change leaves that test as it was.
- `reproduced`: the evidence exported the first commit of the change where such a test exists, with that commit's own install (`bun install --frozen-lockfile` where its lockfile differs) and `codegen`, ran the test file there and saw every case of it fail, and in an export of the head the same cases (by file and title) pass in a run that exits 0. Between the two commits the case, the file's imports and its other top-level code are unchanged; a helper the test imports from another file is not compared.
- `passed-before`: the cases passed at that commit, so the test never showed anything.
- `unobserved`: anything else, with the reason: no commit has such a test, the test or its file was edited after it appeared, a test in the file has a title that is not literal, that commit also holds source (`app/`, `routes/`, `src/`, `config/`, `db/`, `resources/`), the file did not load there, codegen failed, the commit could not be prepared, or the head's run did not pass the same cases.

Each plan is held where a row is short:

| Condition | Hold |
| --- | --- |
| The plan is approved at its current hash and not closed | `plan-unapproved` |
| Every step of the change's tasks is `verified` | `plan-step-unverified` |
| No such step rests on context stale since approval | `plan-stale-context` |
| No element of those steps is left other than `verified` or `accepted` (a `waived` one is a person's to read) | `plan-element-open` |
| Every behaviour's red run is `reproduced`, `landed` or `exempt` | `plan-red-run-unobserved` |
| The plan reads at the head and is the checkout's, its steps could run, and its decision log reads | `plan-evidence-unavailable` |

A plan approved by merging its pull request (`plan:approve --propose`) has no cached approval in CI, since `.guren/plans/` is not committed. For each proposed plan at the head, `change:evidence` asks GitHub through `gh` what `plan:approve --from-merge` asks, before the gate, and reads a plan a merge approved as approved for this run, writing nothing: the gate's check treats it as open, its steps run as an approved plan's do, and `evidence.md` names the pull request and the reviewer. A plan GitHub does not show approved stays `proposed`, and its `plan-unapproved` hold says why. `--no-merge-approvals` skips the question, and `change:lane` asks it only under `--merge-approvals`. The workflow `guren add review` writes passes `GITHUB_TOKEN` and grants `pull-requests: read`, which a private repository needs for the reviews; a workflow written before needs that permission added.

Whatever tasks the commits name, the change is held (`plan-tasks-unnamed`) when it touches a task of the plan no commit names a step of: a fact of the change declared by one of its elements, or a test file the change adds, edits or removes carrying one of its behaviours. A plan the change touches in neither way holds nothing. The steps run in the checkout after the gate, so a checkout they move or files they rewrite hold the change too (`checkout-moved`, `plan-rewrote-tree`); running `change:evidence` locally runs them there, `db:migrate` included. No `.guren/plans/` state file is read, as a fresh clone has none, so the table's state-file row is the decision log's. With `--no-audit` the gate still runs, but no step of a plan does, and every plan that is not closed holds the change. `evidence.md` lists each plan with its tasks, steps, red runs and open elements under Plans.

For a change to a page, a routes file or a translation catalog, an application with `playwright.browser.config.ts` (`guren add browser-tests`) has its `test:browser` script run once, under a run `browser:record` opens, so the config writes `spec-report.json` there. `browser` in `evidence.json` counts its cases (`passed`, `failed`, `skipped`, `fixme`; a flaky case, an expected failure and an interrupted one count as failed) and names the features the change touches with no passing case, by the browser map. A feature is covered by its own case in the generated smoke spec, titled as the map titles it now, on a landmark that renders one page only. A routes file or a catalog touches every feature, a changed page no feature holds is named by its path, and so is a feature the merge base's `docs/browser/` documents and the head's map does not hold. The change is held:

- `browser-failed`: a case did not pass;
- `browser-report-unavailable`: the script is missing, did not finish, wrote no report of this run this version reads, exited non-zero with no case failing, or the browser map did not read or is incomplete;
- `browser-uncovered`: a touched feature has no passing case, or the application has no browser configuration;
- `browser-rewrote-tree`, `checkout-moved`: the run rewrote committed files or moved the checkout;
- `browser-evidence-unavailable`: under `--no-audit`, which runs no browser spec.

Where the application also has `e2e.browser.config.ts` (`guren add browser-tests --behaviours`), its `test:behaviours:ci` runs after them, whatever they showed, into a results directory of this run under `.guren/browser/` (so the app's own `.e2e/` is left as it was), and the runner's report is counted in the same `cases`. A behaviour passed when it passed with no expected failure and every agent step replayed its recording: `--strict-cache` still runs a step live where no recording answers, and such a pass is a failure (`LIVE_STEP`). A skip a generated spec declares, with no attempt that failed, is a skip; anything else failed, a skip for a failed setup, hook or limit included. A setup that did not pass is named but is no behaviour. Only a `report-1` report that started with the run, at the checkout's commit, with every generated spec in it, is read, and a run that ended in an error is read for the failures it shows. `browser.behaviours` names each spec that did not pass with the codes its attempts ended on (`REPLAY_STALE` for a recording that no longer replays, `MODEL_PROVIDER_FAILED` for a step that ran live where no model is logged in), and the change is held `browser-failed`, or `browser-report-unavailable` when the report did not read. Behaviour specs never decide which features are covered. Each run needs a browser: the workflow `guren add review` writes installs Chromium for the specs when `playwright.browser.config.ts` exists (`playwright install --with-deps`), and for the behaviour specs' engine when `e2e.browser.config.ts` does (`e2e-web install --with-deps`), since that engine pins its own Playwright. A workflow written before these steps needs them added, or `add review --force` to write it again. Run locally, the specs drive the app on the local database `browser:serve` accepts, the setup signs the browser account in, and Playwright's own `spec-report.json` under `.guren/browser/` is not redacted.

`evidence.json` and `evidence.md` open with a reading list: for each fact above low, what it points at and the question it leaves, nothing more of the file.

| Fact | What the list shows | The question |
| --- | --- | --- |
| An edit to existing source | Where each hunk is, with the declaration it falls in at the head (`DashboardController.index`) | Is this edit part of the work? |
| A schema or migration change | Where the schema's and the migration's hunks are; never a drizzle-kit snapshot | Did the plan leave this out, or did the change add it? |
| An added file | Its path, size, exports and the files that import it | Is this a helper of declared work? |
| A deleted file | Its name and the files that imported it at the base | Is anything left that needed it? |
| A changed policy | The abilities added, removed and rewritten | Who can do what now? |
| A changed dependency file | Each package whose range (`package.json`, overrides included) or locked version (`bun.lock`) moved, with both sides | Is this one meant? |
| A high fact | Where its hunks are, a deleted file's on the base side, with the acceptance ids the file carries | These are high: two people read them. |

Items come by lane, then edits outside the plan before those a declaration lowered, then server code, schema, added files, deletions, policies and dependencies; a file named by facts of two kinds gets an item for each. The list holds locations, never a changed line, so a secret a change removes does not reach the evidence files, and every text from the change is written to `evidence.md` as text. It shows 8 hunks a file and 200 items, counting what it leaves past them, and ends with how many facts at low it left out. In GitHub Actions each location links to its lines at the head, or at the merge base for a deleted file; elsewhere it is the path and lines. `record.json` does not carry the list. A list that could not be built is named in its place.

A change is eligible for low when its floor is low and nothing holds it. Credentials a failing command printed (a URL's user information, a secret-named `NAME=value`) are masked in every file.

`--routes` is the gate's, `--base-record` is `change:lane`'s, and `--no-deps` and `--no-audit` skip the dependency scans (the gate's and the advisories of both sides) and the audit of both sides. With the audit on, `record.json` carries the head's security records whatever the change touched, which is what a later change reads as its base record; the workflow `guren add review` writes downloads the one a push run on the default branch stored for the merge base and passes it, so a pull request stacked on another branch has none to read. `record.json` also carries each plan's evidence and the browser aggregate by ids, states, counts and codes, never a reason or a test's title. `plans.status` says whether the evidence was gathered: when it was, each plan the change touches has its tasks, step outcomes, red-run states and open elements, how many unnamed touches it has and whether its evidence was unavailable, and `untouched` counts the others; when it was not (an unreadable change, `--no-audit`), every plan that is not closed is listed as unavailable. `browser.coverage` says what its `uncovered` count is (features the map judged, the changed paths of an app with no browser config, or nothing judged), and behaviour failures are counted by the runner's codes, any other text recorded as `UNKNOWN`. The JSON files are redacted value by value, so they always parse.

## `factory:status`

```bash
bunx guren factory:status
```

`factory:status` reports, for each stage of the line, whether the application has what that stage needs: `ready`, `partial`, `missing` or `unknown`, with what it read and the command that moves the stage on. It writes no file and exits 0 whatever it finds. The review stage reads the application the way `change:policy --check` does, so the command runs the application's registration.

| Stage | What it reads | Ready when |
| --- | --- | --- |
| intake | `feature` and `defect` under the repository's `.github/ISSUE_TEMPLATE/`, as Markdown or an issue form | both exist and are not empty (`guren add review` writes them) |
| plan | `docs/plans/` and the root's `*.plan.json` | a plan file exists |
| implement | the agent harness and the `fix` skill of each installed agent | every installed agent has its `fix` skill (`agent:init`, `agent:sync`) |
| verify | every workflow under the repository's `.github/workflows/` | an enabled step's `run:` calls `change:evidence`; one calling only the bare gate is `partial` |
| review | `REVIEW.md` and the files `change:policy` keeps beside it | `change:policy --check` finds every generated block current; an application that does not read is `unknown` |
| merge | `guren.review.ts`, and with `--remote` the default branch's rulesets and branch protection through `gh` | the branch needs a pull request and the review policy reads; without `--remote`, with no `gh` or login, or with branch protection the token cannot read, `unknown` |
| release | every workflow under the repository's `.github/workflows/` | an enabled step's `run:` calls `guren release:record --environment` for this application, read as the sweep line is; a workflow whose Deploy step is still the template's placeholder is `partial` |
| operate | nothing yet | always `unknown` in this version |
| maintain | every workflow under the repository's `.github/workflows/` | an enabled step's `run:` calls `guren sweep --file --numbers` for this application (its `--app`, a `cd` into it on the same line, or the step's `working-directory` or the job's or workflow's default one); `--file` without `--numbers` keeps no month's numbers and is `partial`, and `guren sweep` without `--file` files nothing and is `partial` too |
| learn | `docs/lessons/` | a lesson is kept there |

At merge, it does not read who may bypass a ruleset, or whether agents open pull requests under the owner's login, which the native floor does not hold. For an application below the repository root, the hints name the files to add at the root, since GitHub reads `.github/` there alone.

`--json` prints the report, and `--app` names the application when it is not the current directory. The Dev Center's line page, `/_guren/line`, shows the same report read with `--remote`.

## `change:records`

```bash
bunx guren change:records --json
```

`change:records` prints each route's security record, the input `change:lane` compares: the middleware on its chain with the capabilities each declares (authentication, authorization), its contract schemas with the validator exports they are, its bindings and `.agent()` metadata, and the `authorize()`, `can()`, `auth.userOrFail()` and validate calls of its action.

It introspects the application without its env files, so the application's code runs, and reads nothing when a provider threw; what introspection skipped (a `createApp({ boot })` callback, a provider's `introspect()` hook) is listed beside the records, and `change:lane` reports it at `medium` while still comparing the routes both sides list; `--json` prints the versioned form, and it exits 1 when the application cannot be read.

## `change:policy`

```bash
bunx guren change:policy --check
```

`change:policy` regenerates the block of `REVIEW.md` that lists what a reviewer must read, from the application as registered (it introspects the app, as `browser:map` does), and creates `REVIEW.md` when there is none.

A stable lesson that names `paths` and no entity is listed there too, and written into a `lessons` rule for each installed agent (`.claude/rules/lessons.md`, `.agents/rules/lessons.md`, `.cursor/rules/lessons.mdc`, `.github/instructions/lessons.instructions.md`), scoped to the lessons' globs (relative to the application root, a module's lessons included; a `{a,b}` brace is expanded for Cursor and Copilot, whose lists are comma-joined) and removed once none stands; a file of that name it did not write is refused, and left alone while no lesson needs it.

Text outside the `guren:review` markers is yours and is kept; markers it cannot rewrite safely refuse the run with nothing written. `--check` writes nothing and exits 1 when a file it keeps is missing or stale.

## `change:stats`

```bash
bunx guren change:stats --since 2026-11-01 --until 2026-12-01
```

`change:stats` counts what git and `docs/` say about the line over a window, by default the 30 days up to now (`--until` is exclusive):

- the commits touching the application whose message says `This reverts commit <sha>`, by committer date, each with the commit it reverts (the `(#N)` either subject ends with is also given as `pull` in the JSON);
- the plans closed, from the closing documents under `docs/plans/`, placed in the window by the commit that closed each one (an earlier draft at the same path or a later re-close does not move it), with a close not committed yet listed apart;
- the waivers in each plan's decision log, placed by the date they were taken;
- the lessons by status as the working tree has them now, how many stable ones name a check in `enforcedBy` (whether that check exists is `check --docs`'s to judge), and which stable ones are past their `review:` date.

Both flags take an ISO 8601 date, or a date-time with its zone, since git would read any other text as a date; anything else exits 1. A history, closing document or decision log it cannot read, a shallow clone and two plans sharing a slug are listed under "Not read" rather than counted as zero. It writes nothing, runs no application code and otherwise exits 0; `--json` prints the report.

With `--remote`, it also reads the pull requests merged in the window through your own `gh`, 100 at most. For each one it reads the `record.json` the Change workflow uploaded for its head (`guren-record-<sha>`, found as the Dev Center's inbox finds it), its `lane:low|medium|high` label and its reviews, and prints:

- the floor against the label, which shows whether the floor matches the review people judged a change needed;
- the approvals by floor (people other than the author whose latest decisive review approves the merged head; a login ending in `[bot]` is not counted), the holds by code, and the review rounds (changes requested plus one);
- the low lane: how many low changes a person labelled higher, how many drew changes requested, and how many were reverted;
- the reverts by the lane the reverted change had. The pull request is the one GitHub ties to the reverted commit, and its record is read even when it was merged before the window. A low change that was reverted is printed first, before anything else;
- the default bar for enforcing the low lane, each condition with its number: at least 50 pull requests with a record over at least four weeks, no low change reverted or labelled high, and at most one in twenty labelled medium. A low change reverted or labelled high fails it at once. Otherwise it is not judged while a pull request in the window has no readable record or no `lane:` label, the list was cut at the limit, or the checkout's history may lack a revert (a shallow clone, or a pull request merged in the window that the current branch does not contain).

An expired record, a run that has not finished and a pull request GitHub did not return are counted as not read, with the reason, and never given a floor; what was not read on GitHub is listed after the numbers. Each record is downloaded to a temporary directory and removed, so the checkout is still not written. Without `--remote` the command does not call GitHub.

## `sweep`

```bash
bunx guren sweep
```

`sweep` runs the checks that report without writing, one after another, and groups what they find by class, one class per command:

| Class | What it reads |
| --- | --- |
| dependencies | the dependency advisories of `guren audit` (its `deps:*` findings), with the Bun versions the app runs on |
| harness | `guren agent:sync --dry-run`: managed harness files that differ from the installed `@guren/cli`'s templates |
| docs | `guren check --docs` |
| spec | `guren check --spec` |
| review | `guren change:policy --check` |
| line | `guren factory:status`, each stage `missing` or `partial`, or `unknown` with a command that moves it |

A command that throws or reads short (a dependency scan or Bun runtime check that did not complete, a directory `check --docs` could not list, a spec view that could not be regenerated, a line stage that did not read) is listed as not read with the reason, never as clean. Without `--file` the command writes nothing and exits 0; `--json` prints the report.

With `--file`, it keeps one GitHub issue per class through your own `gh`, labelled `guren:sweep`. A class with findings opens its issue, or rewrites the body of the one already open and adds a comment when a finding is new since the last run (the body marks it **new**). A class whose command did not report whole is filed too, saying so, and keeps the findings it missed counted as filed, so they are not announced again once it reads whole. A class that comes back clean closes its issue with a comment. Each issue is found by a marker on the first lines of its body, so an issue written by hand with the same title is left alone, and two applications in one repository keep separate issues. Where two open issues carry the same class's marker, the older is kept and the newer closed as its duplicate. The sweep fixes nothing: each issue reaches the Dev Center's inbox as intake, where a person plans it, assigns it or closes it. An issue whose only label is `guren:sweep` still counts as untriaged. The command exits 1 when `gh` cannot list the issues or an issue could not be written.

`--numbers` adds the previous calendar month (in UTC) as [`change:stats --remote`](#changestats) counts it. With `--file` it keeps those numbers in one issue, labelled `guren:sweep-numbers` and pinned when it is opened (GitHub pins three issues at most; a refused pin is reported and the issue kept). The issue lists first every change the floor called `low` that was then reverted, across all the months it holds, then a table with a row per month: pull requests merged and with a readable record, the floor counts, reverts, low reverts, plans closed, waivers, the low-lane bar, and whether the month read whole. A count that could not be read says so, never zero. The previous month's full `change:stats` output follows. Each run rewrites the previous month's row and keeps the others, so a run that failed is made up by a later run in the same month; a month that no run of the following month wrote stays absent. A rerun keeps what it read worse: the GitHub counts of an earlier run that read more change records (marked in the row), a low revert once listed, and the reverts of a history it could not read. A month's first row also adds a comment, once. The issue keeps 60 months and 100 low reverts; past GitHub's body limit the month in full gives way first, then the oldest low reverts, then the oldest months. Nothing here tightens a lane: the person who sees a low revert edits `guren.review.ts`. The issue holds no work, and its own label keeps it out of the inbox's intake. Closing it starts a new one on the next run, with no months.

The workflow `guren add review` writes runs it weekly with the job's token, on the default branch whichever branch a manual run starts from, one run at a time. A repository that ran `add review` before this file existed gets it by running `add review` again, which leaves the files that exist alone. A `sweep.yml` written before `--numbers` existed needs the flag added, with `pull-requests: read` and `actions: read` on the job and `fetch-depth: 0` on the checkout; `factory:status` reads it as `partial` until then.

## `release:check`

```bash
bunx guren release:check --json > release-check.json
```

`release:check` is what a deploy workflow runs before it deploys. Today it checks one thing: routes still answered from the prototype fixture, which a production boot refuses to start with. It reads them from the introspected app, the one reading that sees `prototype: { inProduction: 'skip' }`, and prints one of four results:

- `none`: no route is on the fixture. The app is introspected whatever its routes files say, since a provider or a module can register a route they never name. If the app cannot be introspected and no routes file passes the `prototype` handler, the result is still `none`, so a deploy environment that lacks what the app reads at import does not hold an app with no prototype route;
- `dark`: every such route has a name and is left dark by `skip`, so a production boot answers each with 404 ([prototype-first](./prototype-first.md));
- `refused`: a production boot would refuse them, the release holds, and the routes are listed;
- `unread`: the source passes the handler and the app could not be introspected, which holds the release too.

Registration a production boot runs and introspection does not (a `createApp({ boot })` callback, a provider's `introspect()` hook) is named beside the result, not held. The app is read as the runner registers it, so a route registered only under the deployed environment's settings is not seen. It exits 1 on `refused` and `unread`, and writes nothing. `GUREN_PROTOTYPE_ROUTES=1` on the deployed process is not visible from the checkout, so a server that sets it on purpose is still held. The Deploy workflow `guren add review` writes runs it before its Deploy step, so a hold skips the deploy and the record says why.

## `release:record`

```bash
bunx guren release:record --environment production --previous-from deploy.yml --deploy-outcome success --doctor doctor.json
```

`release:record` writes the record a deploy workflow keeps, as `release.json` and `release.md` in `.guren/releases/` (which ignores itself; `-o` names another directory), and prints the Markdown (`--json` prints the record). It holds:

- the commit checked out, the environment and how the deploy step ended (`--deploy-outcome`: `success`, `failure`, `cancelled`, `skipped`, or `unknown` when it is not given);
- the previous release: with `--previous-from <workflow file>`, the newest earlier run of that workflow for the environment whose own record says its deploy succeeded, read through your `gh`; with `--since <sha>`, the commit you name;
- the first-parent commits since the previous release that touch the application, up to 100, and through your `gh` the merged pull request each one came from with the floor and holds of the record its Change run uploaded (`--no-remote` skips GitHub). A pull request with no readable record is listed as not read, never with a floor;
- the migrations added since the previous release, judged statically by the destructive-migration rule `db:migrate` applies (with foreign keys taken as enforced, and no exemption for a table an earlier migration of the range creates, since a deploy recorded as failed may have migrated), and an applied migration that was edited or deleted, which counts as destructive. The migrations are read from the checkout, so one that differs from the commit is not judged. The impact is `none`, `additive` or `destructive`. The database is not read, so this is what the release had to apply if the previous release applied everything before it;
- the routes on the prototype fixture, read from the JSON `release:check --json` wrote before the deploy (`--check`): the routes left dark, or the ones that held the release;
- the landmark check, read from the JSON `browser:doctor --landmarks-only --json` wrote (`--doctor`), counted per feature.

With an empty `--since`, or a workflow with no earlier run for the environment, the record is a first release: it lists no commit and every migration of the commit. A previous release that could not be read (no `gh`, a run list that failed, an earlier run whose record expired after 90 days or was never uploaded) is not a first release: the record lists no change and no migration and says why. So does a previous release the checkout's history does not hold. The command exits 1 when the prototype routes held the release or did not read, or the landmark check failed, was inconclusive or did not read, after writing the record.

The Deploy workflow `guren add review` writes runs it after the deploy, whatever the deploy did, with `--previous-from deploy.yml` and the release check's output, and uploads `release.json` as `guren-release-<environment>-<sha>-<attempt>` for 90 days, with `release.md` in the job summary. A failed upload fails the job, since the next deploy reads that record. A run is found by its title, `Deploy <environment>` (the workflow's `run-name`), and its record by the last attempt's artifact; a run whose deploy failed or was cancelled is passed over, so the next record lists its changes and migrations again. Set the variable `GUREN_RELEASE_URL` to the deployed origin (for the environment or for the repository) to run the landmark check; without it the record says no check ran. To deploy every merge, uncomment the `push` trigger. A repository that ran `add review` before this file existed gets it by running `add review` again.

## Lessons

```bash
bunx guren make:lesson "Load a comment through its post" --entity Comment --from 412
```

`make:lesson` records a lesson as a numbered file under `docs/lessons/` with one rule line in its frontmatter (`rule:`, the title when `--rule` is omitted). It starts as `status: draft`, which reaches nobody; once a person merges it as `stable`, `guren context <Entity>` prints its rule under Lessons for each entity it names.

- `--entity` fills `entities:`, `--paths` the globs a lesson without an entity governs, and `--from <commit|pr>` records where it came from (`source:`, with `--kind`: `review-finding`, `escaped-defect`, `revert`, `stall`, `waiver` or `declined-finding`).
- Once a check catches it, name it with `--enforced-by <file>#<name>` (or add `enforcedBy:` by hand).
- With `--from <commit>`, the commit that removed the defect, the command runs that test at the commit and at its parent and records `reproduced`: `true` when a test titled with `[<name>]` fails at the parent and passes at the commit, `false` when it passes at the parent, and `not-run` otherwise (with the reason in `reproducedBecause`; `--no-reproduce` skips the run). It runs the application's tests under the current environment.

`guren check --docs` fails a rule past 160 characters or an `enforcedBy` the file does not hold, and warns once the `review:` date has passed.

## Next Steps

- [CLI Reference](./cli.md) lists every other command.
- [Implementation Plans](./implementation-plans.md) covers the plans whose declarations lower a fact.
- [Checks and Audits in Depth](./cli-checks.md) explains the audit that `change:lane` runs on both sides.
