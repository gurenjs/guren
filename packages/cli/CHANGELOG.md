# @guren/cli

## 2.50.0

### Minor Changes

- 31bd361: Guren UI has a new look. `guren.css` moves to warm grounds in both schemes, edges controls more strongly, uses 6px and 10px radii and drops the resting shadow on cards; every earlier token keeps its name, and `--g-field`, `--g-focus`, `--g-danger-line` and `--g-shadow-btn` are new. `Alert` prints an icon on a tinted ground and takes `title` and `action`, so its `title` prop no longer sets the HTML tooltip. The ghost button and the current page number are neutral, and a disabled button is gray rather than faded. `guren add ui` copies a new `LinkCard`, a card whose title is its one link and covers it, and `make:feature`'s index page lists records with it. `guren upgrade` applies the look to an unedited `guren.css` and unedited copies only. The error pages, the plan page, the docs viewer and the Dev Center follow the same values.

### Patch Changes

- 70d4d64: `guren codegen` writes the shared `Props` types in `.guren/pages.gen.ts` in page order, so the same commit gives the same file on macOS and Linux. They used to follow the order the filesystem listed the pages in. When two pages declare a type of the same name, which one the file kept depended on that order too; it is now always the one from the page that sorts first. The first `codegen` after upgrading may reorder these types once.
- a4780b0: The rest of the Dev Center follows the refreshed Guren UI. What a plan waits on is a tinted box with an icon, a card or symbol that opens something has a clearer edge, and a disabled button is neutral instead of faded. In the dark theme, focus outlines are brighter and fields have their own background. Three buttons that had no style (**Save comment**, **List tools** and **Call and render**) now have one.
- 77c1f56: The CLI is built and tested against Hono 5. Its commands are unchanged.
- Updated dependencies [59694c8]
- Updated dependencies [b6c9527]
- Updated dependencies [31bd361]
- Updated dependencies [77c1f56]
- Updated dependencies [2dccb1b]
- Updated dependencies [c8e0460]
- Updated dependencies [c8e0460]
- Updated dependencies [c8e0460]
  - @guren/server@2.46.0
  - @guren/orm@2.19.0

## 2.49.0

### Minor Changes

- 662f0aa: `guren check` accepts the document `status` values a project lists in `config/docs.ts`, beside `draft`, `stable` and `deprecated`:

  ```ts
  export default { statuses: ["accepted", "approved", "implementing"] };
  ```

  It is for a project whose other documentation tool writes its own values into the same frontmatter. Each such document used to warn, which failed `guren gate`. A value the file does not list still warns, and so does a file that does not load or has another key. A document of `type: lesson` takes the three standard values only, since its rule reaches an agent only at `stable`.

  `change:lane` reads a change to `config/docs.ts` as a `gate-input`, so a person reads it. The generated block of `REVIEW.md` lists it, so an app that has a `REVIEW.md` runs `guren change:policy` once after updating.

### Patch Changes

- 29e48c2: `make:module` writes `config: []` into the module's `defineModule()` descriptor, with a comment naming `./config/<key>.ts` as where the module's own config definitions go.

## 2.48.0

### Minor Changes

- 48b1449: Plan version 8: an action may say `"noBody": true` (it reads no request body) and `"anyUser": true` in its `authorization` (every signed-in user may run it). The plan checks then ask a body-carrying route for no body validator, a mutating route that signs in for no policy, and the route for no `forbidden` behaviour. `noBody` beside a body validator fails, and `anyUser` on a route that requires no sign-in is a warning. The prompt and the plan page carry both.

### Patch Changes

- 507826e: `guren plan --print-prompt` prints the plan's JSON Schema about half its former size: each subschema used more than once (an element's `change`, among others) is written once under `definitions` and referenced, and the schema is broken over lines only where a value does not fit 160 characters. The whole output goes from about 100 KB to about 47 KB. `--json` carries the same referenced schema.
- Updated dependencies [952de74]
- Updated dependencies [bb5d2db]
  - @guren/server@2.45.0

## 2.47.0

### Minor Changes

- 11abd3a: The derived tasks of a plan now create a child model's table before the parent's actions need it. An added model that belongs to another added one and has no controller, page, command or behaviour of its own joins the parent's task, so the parent's `scaffold` and `data` steps create both tables; it used to be a task of its own that came after the parent's tests (RFC 0030 §5). `plan:scaffold` names the validator and routes files of such a step after the parent. A child with work of its own keeps its task, and the new advisory check `plan:expected-model-unwaited` names a behaviour that checks rows of a model a later task adds or alters.

  Updating in the middle of a plan of this shape changes its remaining steps: the child's task is gone and its elements belong to the parent's steps. Where the parent's `data` step is verified already, its record still stands and `plan:next` goes on to the `http` step without the child's table. Run `plan:verify <plan> --step task/entity/<parent>/data` once after updating: it reads `incomplete`, and `plan:next` then returns the `data` step with the child's model to write by hand. Where the child's task was verified too, the same run lifts the child's elements, which read `drifted` until then.

- 0cb8499: `plan:scaffold` now writes what a revision adds to a `tests` step or a screens `pages` step it wrote before, instead of refusing because the step's files exist (RFC 0030 §5). The `tests` step writes each behaviour no test file carries yet, into the task's file or the first free `<name>-2.test.ts` beside it. The `pages` step adds the missing routes, validators, data type fields and fixture entries to the files it wrote, placing a route before the first route the plan lists after it. It lists what it could not place, and the rows that need a value for an added field. A data type file `make:feature --prototype` wrote now gets the planned fields it lacks too. `plan:next` names `plan:scaffold` for such a step with what is missing, and a run with nothing left to write is still refused.
- 3fe7104: `plan:scaffold` on a tests step now writes a request's path parameter from a seeded row (`/posts/${post.id}`) where the route's `bind` names the row's model for that parameter alone and the behaviour seeds exactly one row of it, other than the one it signs in as. It stays a `given()` call in every other case, a route with no `bind` and MySQL included. An actor that is neither `guest` nor a seeded row is now a `given()` call on every route: on one that needs no user, where the test silently requested as a guest, the call asks for a signed-in `user`, and takes `undefined` for a role by another name that is signed out. `plan:may-pass-now` and the scaffold's report still list such a behaviour, and now also list one whose seed fills its whole request on a route that answers already (RFC 0048).

## 2.46.1

### Patch Changes

- fa2144c: `guren check --ci` now ends a failed run by listing the findings that failed it. A warning that is not advisory gates the run, so the totals line could read "0 failures" on a run that exited 1 without saying why.
- 22e2aad: The tests scaffold now writes a seeded row's value for a field the model's base class adds to what it is created with: `password` on an `AuthenticatableModel` is written as a string, where it was left as an `unwritten()` call because no column declares its type. `plan:order-given` no longer says a command behaviour with a seed "gives no rows": where the task names no model, it judges the one seeded model whose rows state the order's keys, and says nothing when no single model does (RFC 0048).

## 2.46.0

### Minor Changes

- 5c8be0a: A command behaviour that seeds rows now waits for the tasks that add or alter the models it seeds, and `plan:render` no longer warns that such a command's reads are unstated. Two new advisory checks: `plan:seed-model-unwaited` names a behaviour whose test runs in a task that comes before the edit of a model it seeds, and `plan:seed-actor` names an actor row of a model the app does not sign in with, read from the introspected app's user providers (RFC 0048 M3).

### Patch Changes

- 82c6be6: `guren plan --print-prompt` now tells the producer to write `"screens": "first"` when the plan adds a page and the application has the prototype fixture module, in place of telling it to leave `screens` out. The screens task is worked under a proposal and a walk's revision is stamped (RFC 0040 §5), so a plan with screens first can now go through the loop.

## 2.45.0

### Minor Changes

- f853913: `plan:scaffold` names, in its tests report (`fixedUnique`) and at the top of the test file, each seeded row that writes fixed values into every column of a key, a unique column or a unique index. Nothing in the file resets the database, so the next case or run that seeds the same values fails at its insert until the test database is reset before each case.
- f7fcc20: `plan:scaffold` writes a behaviour's seeded rows as `forceCreate()` calls on the root's models in a tests step, and signs in as the row the behaviour's actor names. An attribute the insert needs and the seed leaves out is an `unwritten()` value, which now returns `never`.

### Patch Changes

- 691b5d4: A plan's redirect may name a `GET` route as well as a path: the screens fixture redirects by that name instead of taking it for a path, and `plan:redirect-target` fails a `to` that is not a path, an absolute URL or a `GET` route the plan keeps. `plan:column-default` fails a bare `now` default on a date or datetime column, which the scaffold wrote as SQL naming a column. `change:lane` reads the root `README.md`, `CHANGELOG.md` and `LICENSE` as documentation (`ambient`, low) rather than `source-edited`.
- 7b4d77d: The scaffolded `ci.yml` and the `change.yml` that `guren add review` writes set `APP_KEY` to a key made for the run before the gate. The tests boot the app, which reads `APP_KEY`, and a scaffolded repository commits no `.env`, so every test failed on a fresh repository. An app scaffolded earlier can add the same step:

  ```yaml
  - name: Test key
    run: echo "APP_KEY=base64:$(openssl rand -base64 32)" >> "$GITHUB_ENV"
  ```

- Updated dependencies [1bac998]
- Updated dependencies [d5d8d19]
- Updated dependencies [6c1073b]
- Updated dependencies [79ac6d4]
  - @guren/server@2.44.0

## 2.44.0

### Minor Changes

- 599cc12: The Dev Center walks a screens-first plan's prototype: `/_guren/walk/<slug>` builds it from the checkout with the app's own Vite, frames it on the Dev Center's origin, and saves a comment against the plan view whose page is open in the saved review. The plan page and the plan's inbox card link to it, the dev server mounts the walk's routes, and the Vite plugin's dev watcher leaves `.guren/dev-center/` out.
- d814e51: The `guren-new-app` skill of the agent plugin gains a setup page. Where the agent can show a local page beside the chat (Claude Desktop's preview pane, an IDE's built-in browser), it starts `scripts/setup.ts` from the skill's directory, and you pick the app's name, starter, database, rendering mode, sign-in, agents and git on one page. The page runs nothing: it hands the agent the `bunx create-guren-app` command for those choices, which the agent then runs. Without a pane, the skill asks in text as before. The catalog now publishes every file of a skill, and its audit holds the page's choices and flags to `create-guren-app`'s own.
- 8e80b29: Plans can state the rows a list holds or leaves out (RFC 0047 §2). A behaviour's `expect.rows` lists entries of the shape `assertRows()` takes: a `rows` source (a prop of the expected page, a path into the JSON body, or a command's printed lines), with `has` and `missing` rows of named JSON values. Such a plan declares `planVersion` 6. The checks refuse a source the behaviour's target does not answer with, rows beside a redirect or a status with no body rows (204, 205, 3xx), an entry with neither side, a name twice or with an empty or `__proto__` segment, a number too large to read, a printed-line name outside the fields or with a value that is not a string or holds the line's separator, a `missing` a `has` of the same source matches, a name the prop's resource does not declare, and a `missing` with no database row stated beside it; they warn about rows with no `given`.
- Plans gain `seed` on a behaviour at plan version 7 (RFC 0048): the rows its test inserts before the request, in order, each naming a model of the plan, its attributes and the earlier rows it points at. The plan's checks refuse a duplicated row name, a reference to a later row, an attribute the model does not declare (suggesting the attribute for an SQL column name) and a row of a module's model, and warn about a required column the row leaves out. An order whose seeded rows are already in the expected order, or whose later keys no tie exercises, is warned about, and so is an order by id ascending, which SQLite returns with no sort. A `missing` row of `expect.rows` that the behaviour seeds needs no `expect.database` row. Until the scaffold writes the inserts, each seeded row is a `given()` call that throws.
- db855b9: `plan:verify` reads `assertRows()` (RFC 0047 §3). Each `expect.rows` entry of a behaviour needs an `assertRows()` on the result of the planned request or `console()` call whose literal equals it, chained on the call or on a `const` bound to it, or the step fails before any test runs (`unlisted`, or `unreadRows` for a call outside the literal grammar, which now takes booleans, `null` and negative numbers). A failed `assertRows()`'s `guren:rows` line is read from the junit report into the step record, `--json` and the text, as an order failure is. `plan:scaffold` writes one `assertRows()` per entry, after `assertInertia()` or `assertExitCode()` and before `assertOrdered()`, `plan:next` describes the rows a step's behaviours expect, and the producer prompt now asks for `expect.rows` where a request says which rows a list shows or hides.
- ff5e957: `change:evidence` names the prototype build a verified screens pages step left (`dist/prototype/`) as the `guren-prototype-<head>` artifact in `evidence.json` and `evidence.md`, and `guren add review`'s Change workflow uploads it for 30 days, so a reviewer can download the screens and walk them.
- bd98ed4: Queue workers take a `concurrency` option (`guren queue:work --concurrency=<n>`) to run up to that many jobs at once, which speeds up jobs that wait on I/O. The default stays 1, one job at a time in queue order; above 1, jobs may finish out of order.
- Stamp what a revision of a proposed plan adds or renames. `plan:revise` on a proposed parent writes a context stamp for each such element in the plan's new `stamps` field, beside the baseline it carries unchanged, and the revision record carries the map so a replay reaches its result. Freshness reads a stamp ahead of the baseline's entry, so once the element is built the approval settles it as the plan's own work instead of reporting a collision. The revision is refused, writing nothing, while such an element already reads as built or its name is taken. Stamps are kept while an element keeps its name, and a revision of an approved plan takes none. A plan with `stamps` needs `planVersion` 6.
- e49d879: Work a screens-first plan's screens task from its proposal. `plan:next`, `plan:scaffold` and `plan:verify` refuse a plan with `screens: 'first'` until it is proposed (`plan:approve --propose`), and under the proposal they take the screens task alone: `plan:next` lists every other step as waiting for the approval (Foundation included, which the screens task waits for), a whole-plan `plan:verify` runs only that task, and the Stop hook verifies a marked screens step. A screens step does not verify while an added element of another task already exists, or while a route it creates is served by anything but the `prototype` handler; its record lists each under `beyondScreens`.

### Patch Changes

- 81728db: `guren key:generate` and `guren lang:list --json` print their value with no `[log] ` prefix when `CI` is set, so `bunx guren key:generate | aws amplifygen3 var set APP_KEY --secret` stores a key the app accepts.
- d689940: `guren check` no longer parses the built client bundles in `public/assets/` as project source, so it runs faster and uses less memory once the app has been built. `check --changed` lists the changed files once instead of twice, and `--help` and every usage message end their lines without the trailing spaces that padded root `--help` to hundreds of kilobytes.
- 988043c: `guren check`, `guren audit` and the edit hook parse each source file fewer times per run: a file read only for its text is no longer parsed, and the spec views and the deploy-runtime scan reuse the parses the other checks already made. Output is unchanged.
- 795b07f: The agent harness's testing rule and reference now cover `assertRows()`: `has` and `missing` patterns read from the same rows as `assertOrdered()`, the rows a `missing` needs so it can fail, the three failure outcomes, and the `assertRows()` call `plan:verify` requires for each `expect.rows` entry of a plan behaviour. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same API.
- 23f248c: The agent harness's testing rule and reference now cover `http.console()`, `assertExitCode()` and `assertOrdered()`: running a console command in a test, the three places an order is read from, and why the rows need a tie and an insertion order other than the expected one. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same two APIs.
- 990d62d: `plan:render` and `plan:approve` judge an `expect.order` on a route by the response it sits beside, as `expect.rows` is judged. A status whose response has no body (204, 205, 304) fails under `plan:order-rows`. A redirect, another 3xx status or validation errors give a warning, since such a response seldom carries rows but a JSON redirect or a custom validation renderer can return some. `expect.rows` follows the same rule under `plan:rows-source`: a redirect and a 3xx status other than 304 now warn instead of failing, and validation errors warn too.
- de0077a: The lint config a new app ships (and `guren add lint` writes) ignores `public/assets/**`, where the Vite build writes its minified bundles, in place of `public/build/**`, which nothing writes. `guren gate` and the lint edit hook skip the same directory. An existing app can make the same edit in its `.oxlintrc.json`.
- Updated dependencies
- Updated dependencies [599cc12]
- Updated dependencies [8187ec3]
- Updated dependencies
- Updated dependencies [dd22f7a]
- Updated dependencies [7d463f1]
- Updated dependencies [099d5ac]
- Updated dependencies [e13e23a]
- Updated dependencies [bc67174]
- Updated dependencies [bd98ed4]
- Updated dependencies
- Updated dependencies [1e9a562]
- Updated dependencies [d27ebc2]
- Updated dependencies [a4e9014]
- Updated dependencies
- Updated dependencies [1e08797]
  - @guren/server@2.43.0
  - @guren/orm@2.18.0

## 2.43.0

### Minor Changes

- fec3970: AWS Amplify is a deploy target (RFC 0045 §4, §5). `guren plugin @guren/plugin-amplify` registers `amplifyPlugin()`, ignores `.amplify`, scaffolds `src/amplify.ts` and prints the `amplify.jsonc` build settings and the per-environment variables, never writing `amplify.jsonc` itself. An app declaring the plugin gets the three deploy-runtime verdicts in `guren doctor`, `guren check` and the build, judged for Node.js 24, and a fourth, `deploy-websocket-unsupported`, which warns when a server source mounts `webSocketMiddleware()`, since Amplify refuses WebSocket upgrades. The auth scaffold's login throttle reads the client address through `resolveClientIp()`, with `trustProxy: { hops }` from an optional `TRUST_PROXY_HOPS`, so an app behind a proxy or CDN no longer keys every login on one shared address.
- 2820a84: `guren browser:doctor --landmarks-only` checks a deployed app (RFC 0040 §9). It judges each feature's landmark page alone and reads no runtime errors, since a production app has no collector, so a run can pass there. It takes any credential-free http or https origin rather than a loopback one, refuses a landmark path that resolves to another host, a body that is not `text/html` or larger than 5 MB, and `--evidence` beside the flag, and the text and JSON reports say that server errors were not counted (`landmarksOnly: true`).
- 2e9de84: `change:evidence` reads a plan approved by merging its pull request as approved in CI. For each proposed plan at the head it asks GitHub through `gh` what `plan:approve --from-merge` asks, before the gate, writing nothing, so the gate's check reads the plan as open, its steps run and its `plan-unapproved` hold goes; a plan GitHub does not show approved keeps the hold, with the reason. `--no-merge-approvals` skips the question, and `change:lane` asks it under `--merge-approvals`. The Change workflow `guren add review` writes now grants `pull-requests: read`; a workflow written before needs that permission on a private repository.
- 7a8e21c: `change:evidence` opens `evidence.json` and `evidence.md` with a reading list (RFC 0040 §12). For each fact above low, it shows what the fact points at and the question it leaves:

  - where each hunk of an edit is, with the declaration it falls in at the head;
  - an added file's size, exports and importers, and a deleted file's importers at the base;
  - a policy's abilities added, removed and rewritten;
  - a dependency file's packages with both ranges or locked versions;
  - the acceptance ids a high file carries.

  Edits outside the plan come before those a declaration lowered, and the list ends with how many facts at low it left out. It holds locations, never a changed line, and writes every text from the change to `evidence.md` as text. In GitHub Actions each location links to its lines. `record.json` does not carry the list.

- f8b6d34: `guren change:stats --remote` reads, through `gh`, the pull requests merged in the window with the change record of each head, its `lane:` label and its reviews. It prints the floor against the label, approvals by floor, holds by code, review rounds, the low lane, reverts by the reverted change's floor (a low one first) and RFC 0040's default bar for enforcing the low lane. The Dev Center's line page shows the same numbers.
- 2ccc9e2: Add `guren change:stats`, which counts what git and `docs/` give of the numbers RFC 0040 §11 names over a window: the reverts touching the app with the commit each one reverts, plans closed, waivers taken per plan, and lessons by status (the stable ones naming a check, and those past their review date). `--since` and `--until` take an ISO 8601 date or a zoned date-time and default to the 30 days to now; what it could not read is listed rather than counted as zero. It writes nothing and runs no application code.
- 31e89c9: The Dev Center shows one change at `/_guren/changes/<id>` (RFC 0040 §12). The page opens with the reading list, then shows:

  - the floor and holds;
  - the facts;
  - the gate;
  - the plans with their steps and red runs;
  - the browser case counts;
  - a link to the full diff.

  `local` reads this checkout's last `change:evidence`, which the inbox lists when it is current and not eligible for low. A pull request's number reads, through `gh`, what the newest Change run of that pull request uploaded for its head and base. That is `change.json` where the workflow uploads it, and otherwise the codes and lanes of `record.json`. `change:evidence` writes `change.json` (the facts and the reading list, with no command output and no hold message), and the workflow `guren add review` writes uploads it for 30 days; the Change Review guide has the step for an earlier workflow. An artifact is size-checked before it is downloaded, and only its one file is read. The inbox opens each pull request on the page and keeps a GitHub link beside it. `@guren/server` mounts the two new routes.

- c62484b: `GUREN_DECISIONS=1 guren dev-center` lets a person approve or close a plan, or waive an element, from the Dev Center (RFC 0040 §12). It opens a decisions listener on a loopback port of its own, and a check that would go through links a confirmation there: clicking it reads the plan again, refuses a plan that changed since, runs the dry run, and only then runs the command, appending every attempt to `.guren/dev-center/decisions.log`. The token exists only in that confirmation, which no page on the application's origin can frame or read. Without the flag, and in the Dev Center `bun run dev` mounts, the page keeps giving the command to run in a terminal.
- 3b9493a: The decisions listener of `GUREN_DECISIONS=1 guren dev-center` also reviews a pull request and triages an issue, through the person's own `gh` (RFC 0040 §12). A pull request's change page links a confirmation that shows its head commit and posts an approval or a request for changes bound to that commit, refused once the pull request gained a commit or closed. An untriaged issue in the inbox links one that adds labels, assigns the person, or closes it as completed or not planned. Each value the person writes reaches `gh` as one argument. A decision must name a confirmation the listener served for that exact target, and every decision that reaches the target's re-read is logged beside the plan decisions.
- cfc8316: The Dev Center gains a line page, `/_guren/line` (RFC 0040 §12). It shows each stage of `guren factory:status`, read with `--remote`, with what it read and the command that moves it on. The numbers of §11 are not counted yet, and the page says so.

  `guren inbox` prints one line with how many decisions wait on a person, counted as the Dev Center's inbox counts them, and the Dev Center's address. It starts the Dev Center when none runs, except in CI, under `NODE_ENV=production` or outside an application, and names what it could not read; `--remote` also counts pull requests and issues. The agent harness tells the agent to end each hand-off with that line: a new harness in `CLAUDE.md` or `AGENTS.md`, an existing one through the `plan-implement` skill `agent:sync` refreshes. `@guren/server` mounts the two new routes.

- a3b25d9: The Dev Center your dev server mounts can now take decisions. Run the dev server with `GUREN_DECISIONS=1` beside `GUREN_MCP=1`, and it opens the same loopback decisions listener `guren dev-center` does, the first time a page asks for its address; a `bun --hot` reload replaces it with a new token. `guren browser:serve` starts the app with `GUREN_DECISIONS=0`, so the instance an agent's browser drives never has a listener, and `guren add review` offers the flag for the `dev` script without writing it. `@guren/server` mounts `/_guren/decisions.json` behind the Dev Center's guard.
- 145ac02: Add `guren sweep` (RFC 0040 §10). It reads the checks that report without writing (the dependency advisories of `guren audit`, `agent:sync --dry-run`, `check --docs`, `check --spec`, `change:policy --check` and `factory:status`) and groups what they find by class; a check it could not read is listed as such, never as clean. With `--file` it keeps one GitHub issue per class through `gh`, labelled `guren:sweep`: opened or rewritten while the class has findings, with a comment for what is new, and closed once it comes back clean. `guren add review` now also writes `.github/workflows/sweep.yml`, which runs it weekly; run `add review` again to add it to a repository set up before. `factory:status` reads the maintain stage from that workflow, and the Dev Center's inbox counts an issue whose only label is `guren:sweep` as intake.
- 31b00d0: `guren plan:approve --propose` puts a plan up for approval by merging its pull request (RFC 0040 §5): it runs every check `plan:approve` runs and writes `proposal.json` beside the plan in place of `approvals.json`, so the plan reads `proposed` and `plan:next` and the other gated commands refuse it until it is approved. After the merge, `guren plan:approve --from-merge` asks GitHub through `gh` whether the pull request that merged the proposal was approved on its last head by a person other than its author, with the plan and proposal at the merge commit carrying the proposed hash, and caches the answer under `.guren/plans/`, so approving takes no second commit. The `plan-write` and `plan-implement` skills use the two flags; an agent never approves a plan without one.
- 1aad61d: Generate a console command in the task of the behaviours that run it (RFC 0046 §3). A command a behaviour names lands in that behaviour's derived task, in a `commands` step after its `tests` step, so a task whose only work is a console command has a step between its failing test and its passing one; its behaviours are judged at the task's last `http` step, else its last step. A command no behaviour runs stays in Foundation, so a plan without command behaviours derives the steps it did. `plan:render` and `plan:approve` refuse a command that behaviours of two tasks run (`plan:behaviour-command-task`), and warn about a task naming no model that runs a command while a task it does not wait for has work (`plan:command-reads-unstated`), since a plan cannot say what a command reads; a task naming a model waits for the task that edits it. A wait for the model's edit that a dependency cycle drops is warned about too (`plan:command-model-unwaited`). `plan:next` says on such a `commands` step where `handle()` is due, lists the command on the later step that owes its `handle()`, and a red run observed for a command behaviour is carried to a later plan hash only while the generator call under its command id is the same.
- 37a1e75: Read a plan's console command against the application (RFC 0046 §3). `plan:status` judges a command a behaviour runs: `planned` until `app/Console/Commands/<Class>.ts` declares the class, `present` once its `static signature` registers the planned name, `wired` once `src/console.ts` imports the class from that file and uses it, `drifted` on another name, and `blocked` where the signature is no string literal or the file does not parse. Both files are fingerprinted, so an edit to either expires the record. `plan:render` and `plan:approve` refuse a console name a command class of the application already registers (root and modules, read from source), settled as built once the plan's own `make:command` has run and a warning for a command a revision comes to run after it was generated, and an application with no `src/console.ts`. A command no behaviour runs is read as before.
- 2437b05: A plan behaviour's `expect.sideEffects` now closes the side effects it names (RFC 0044 §4). The `tests` step of `plan:scaffold` binds each expected event, job or notification to its fake before the request and asserts it after, and `plan:verify` fails a tests run whose case does not make that assertion. A verified step then completes those side effects, and `plan:close` names `expect.sideEffects` for an event, job or notification no behaviour expects. A behaviour can no longer expect a mail: `fakeMail()` does not record which class built a message.
- 52b191f: `plan:scaffold` writes a command behaviour's test and an order's assertion from the plan (RFC 0046 §4). A behaviour that names a `command` gets the `console()` call on the `TestApp` with the command's name, the kernel `src/console.ts` exports imported once the application has booted, and its `expect.exitCode` and `expect.order` asserted on the result, along with its database rows and side effects. A route behaviour's `expect.order` is chained on the planned request. Both read back through `plan:verify`'s check with no finding. A command another task generates, a module's command, or an application whose `src/console.ts` exports no `kernel` is left as an `unwritten()` call naming why.
- f6f17cc: Plans gain version 5 and `"screens": "first"` (RFC 0040 §5). The task derivation then puts a `task/screens` task after Foundation and ahead of every other task: its `pages` step lists under `creates` the pages the plan adds and the routes that render or redirect, which the `http` step of each task completes, and it completes the validators those routes and forms name and the navigation entries with no `can`. Behaviours a route's middleware or contract answers move to its `tests` step. `plan:verify` passes a created element once it is present, fingerprints it, and never lifts it, and `plan:status` reads an added route still on its prototype fixture as `present`, awaiting promotion, rather than drifted. `plan:scaffold` writes nothing of the screens task yet, and the planning prompt asks producers to leave `screens` out.
- 43aae41: `plan:status` reads a side effect's `triggeredBy` against the code: each trigger matches where the action or class it names emits, dispatches or sends the side effect, or where a listener is registered for its event. A side effect with triggers is wired once every one matches, and an altered side effect gains a readable property its approval records.
- 1cd1a4b: A plan's `triggeredBy` now orders the work: a listener waits for its event, and what emits, dispatches or sends a class waits for that class, with a listener that would land in Foundation placed in its event's task. `plan:scaffold` writes a listener that imports the event its `triggeredBy` names and lists its registration, and names an action's planned triggers in its comment.
- 640bd35: Hold a behaviour's test to its console command and its order before `plan:verify` runs it (RFC 0046 §4). A behaviour that names a `command` needs a test carrying its id that calls `console()` on a `TestApp` with the command's name as a string literal, and one that expects an order needs `assertOrdered()` with `expect.order` written as a literal, on the result of that request or command (chained on the call, or on a `const` bound to it). A test that runs another command, asserts another order or asserts it on another response fails the step without a run, and a call the reader cannot follow is reported with its own reason; `tests:fail` and the red runs `change:evidence` observes read the same. A function of the file a test calls is now resolved by the block that declares it, for a route's requests too, so two suites that each declare a helper of one name no longer lend each other's calls. Such a behaviour no longer fails as unreadable, so the plan prompt states the rules for `command` and `expect.order` and no longer asks a producer to leave them out, and `plan:next` names the console name a test passes.
- `guren plan:verify` reads the `guren:order` line a failed `assertOrdered()` leaves in the junit report and records it on the behaviour (RFC 0046 §4): the step record's `acceptance[n].order` and `--json` carry the outcome, the key, the direction the failed assertion gave it, the row number and the two rows, and the text prints them under the behaviour (`order violated: publishedAt asc, at rows 1 and 2`, then each row with control characters escaped). An `unexercised` or `unreadable` order prints its reason. A line that does not hold the shape `assertOrdered()` writes is not read as one. Bun 1.3.x writes no failure message into the report, so its records carry no rows; the behaviour still fails by its id.
- 312162f: Plans gain version 3 (RFC 0044): a side effect names what causes it by id in `triggeredBy`, a behaviour can expect a side effect in `expect.sideEffects`, and a flow can draw an `event` node. `plan:render` checks each trigger's kind (`plan:trigger-kind`) and refuses a behaviour that expects a listener, the page shows the new fields, and the planning prompt asks for them. A plan that uses none of them keeps its version and its hash.
- 5619c0d: Add plan version 4 (RFC 0046 §3). An acceptance behaviour can run a console command in place of a route: `command` names the `commands` entry whose `make:command` call writes it, and `expect.exitCode` states what it exits with. `expect.order` states the order of a list, on a command's printed lines, a prop of the page a route renders, or a path into a JSON body, as `assertOrdered()` of `@guren/testing` takes it. `plan:render` and `plan:approve` refuse a command that is no `make:command` call in the project root or is spelled another way than the name followed by its flags, a name the kernel answers itself or two commands write, a class two calls write, a second `make:command` call whose name cannot be read, a command behaviour marked `alreadyHolds`, a request's expectations on a command behaviour, and rows read from where the behaviour's target does not put them; an order with no `given` is a warning. The page shows the new fields. `plan:verify` does not read a `console()` or an `assertOrdered()` call yet, so it fails a behaviour that names a command or expects an order without a run, and the planning prompt tells a producer to leave them out until it does.
- 08478ac: `createApp({ prototype: { load, inProduction: 'skip' } })` lets a production boot start while some routes are still on the prototype fixture (RFC 0040 §5). The fixture is never loaded; each `prototype` route answers 404 in place, before its route middleware and contract, so a route registered after it does not take its requests. The boot logs those routes, `app.darkPrototypeRoutes()` lists them, a navigation entry linking to one is hidden, and the introspection manifest carries `prototypeInProduction` on each prototype route. `guren doctor`'s `prototype-routes` warns instead of failing when the manifest shows `skip`. The loader passed alone keeps refusing a production boot, and `GUREN_PROTOTYPE_ROUTES=1` still serves the fixture.
- f0aad65: `guren release:check` runs before a deploy (RFC 0040 §5, §9) and reads, from the introspected app, the routes still on the prototype fixture: `none`, `dark` (every one left dark by `prototype: { inProduction: 'skip' }`), `refused` (a production boot refuses them) or `unread`, exiting 1 on the last two. The app is introspected whatever its routes files say, so a provider's prototype route counts; an app that cannot be introspected is held only when a routes file passes the handler. The Deploy workflow `guren add review` writes runs it before its Deploy step, so a refusal skips the deploy, and `release:record --check` carries the result into the release record, listing the routes left dark or the ones that held the release. `guren add prototype --remove` also removes the loader given with `inProduction: 'skip'`, and the prototype backlog of `guren context` says when a production boot answers those routes 404.
- 3bb7be1: Add `guren release:record`, which writes the record a deploy keeps (RFC 0040 §9): the commit, the pull requests and change records since the previous release, the environment, the migrations added since then with their destructive-migration judgement, the deploy outcome and the post-deploy landmark check. `guren add review` now also writes `.github/workflows/deploy.yml`, which runs it after a deploy step you replace with your own, and `factory:status` reads the release stage from it.
- d58c4bc: `change:lane` reads a route the screens task left on the prototype fixture and the change gives its planned action as that plan route's addition: the `route-changed` (and its `agent-tool`) is `low` when the head holds the route as planned, and a routes file edit that only promotes such routes no longer keeps the change at `medium`. Route records carry `prototype: true` for a fixture route, recorded as an action that checks nothing, and their version is now 5, so a base record stored by an earlier CLI is reported as another version.
- e85b020: `plan:scaffold --step task/screens/pages` now writes a page data type for each added resource a created page's prop names (`resources/js/types/<Model>.ts`), and the prototype fixture's seed and one entry per route it registers. A value it cannot write calls `unwritten()`, which throws when the screen opens. Under screens first, the entity's scaffold step writes the resource with that data type as its payload parameter, so a `toArray()` that drifts from the screens fails the typecheck.
- 5307b29: `plan:scaffold` writes the screens task's `pages` step under `screens: 'first'`: each created route whose action an entity's task completes goes into that entity's routes file on the `prototype` handler, with its name, path, `auth` middleware and contract schemas and without its binding or agent tool, the file is called first from the entry registrar, and the validators the step completes are written beside it. It refuses an application without the prototype fixture module and loader `guren add prototype` writes. The entity's scaffold step then leaves its routes and validator files to the screens task, and `plan:next` shows the entity's http step the routes file promoted, the edit the change lane reads as a promotion.
- bdb1b5c: Under `screens: 'first'`, the screens task's `pages` step runs the application's `build:prototype` script after `guren check`, and is blocked where the script is missing. Its record fingerprints the prototype fixture, so an edit to the fixture expires it. The test skeleton `plan:scaffold` writes for such a plan takes its `TestApp` with the prototype fixtures off, so a route still on its fixture answers 501 once its middleware and contract pass rather than rendering fixture data.
- 2cf2917: `guren sweep --numbers` reads the previous calendar month with `change:stats --remote`, and with `--file` keeps the months in one pinned issue labelled `guren:sweep-numbers` (RFC 0040 §11): the low changes that were reverted first, then a row per month and the latest month in full. The `sweep.yml` workflow `guren add review` writes runs `sweep --file --numbers` with read access to pull requests and artifacts on the whole history, and `factory:status` reads a sweep without `--numbers` as `partial` at maintain.

### Patch Changes

- cc7c041: The lock behind `board:apply`, `nav:add`/`nav:remove` and `guren dev-center` no longer lets two writers hold it at once. A waiter that read a dead holder used to move the lock aside and put it back, and in that gap it could move a lock a live process had taken since, after which a third waiter could take the empty path. A stale lock is now removed only by the holder of a clear marker for that exact file, and a marker left by a killed waiter is passed over rather than removed. Lock files are linked into place with the process id already written, and a waiter that cannot read an old lock gives up at its deadline instead of retrying without pause.
- Updated dependencies [fec3970]
- Updated dependencies [31e89c9]
- Updated dependencies [cfc8316]
- Updated dependencies [a3b25d9]
- Updated dependencies [1b34832]
- Updated dependencies [99bd891]
- Updated dependencies [08478ac]
  - @guren/server@2.42.0
  - @guren/orm@2.17.2

## 2.42.0

### Minor Changes

- f684e5c: `board:status` reads each arrow on a board against the application's event flow (RFC 0044 §3). An arrow is judged when both its notes link something the app has:

  - an action or route emitting, broadcasting, dispatching or sending what the next note links;
  - a job or listener doing the same;
  - an event handled by a listener;
  - an event reaching a job, mail or notification through one of its listeners, named as `through <Listener>`.

  Each arrow is `present`, `missing`, `unknown` (its source holds a call the reader could not follow to a class) or `unjudged`. The text output lists the judged arrows and `--json` carries them as `arrows`, an addition within report version 1.

  The Dev Center canvas draws a missing arrow dotted in the warning colour and an unknown one dotted in grey, says why on hover, and counts the missing arrows under the board. An older CLI's report, which has no `arrows`, draws as before.

- 3ae2ab9: `guren docs:graph` and the docs viewer draw each event-storming board under `docs/boards/` as a `board` node, joined by a new `names` relation to every model its notes link to. An edge to a model the app does not have is a warning.
- 1ba3f9b: `guren board:new --from-app` seeds an event-storming board from the code's event flow: an event note per event, a command note per action that causes something and per job, a reaction per listener, an external note per mail and notification, an arrow per pair and a section per module, each note linked to its element. `--module` and `--event` narrow it.
- 9c1d344: The Dev Center's inbox reads open pull requests and issues through your own `gh` login (RFC 0040 §12). Each open pull request (at most 30) is sorted by the change record the Change workflow uploaded for its head, from the newest run whose record names that head and a base on the pull request's base branch:

  - a floor of medium or high, or a hold, is a held change waiting on you;
  - a failed run, a failed gate or a draft pull request is listed under "With the agent";
  - a low change with no hold is listed under "Flowing";
  - a pull request with no readable record yet is listed under "Not judged yet".

  A pull request that changes a plan without its approvals, and a draft lesson at a pull request's head, are listed too, and so is an open issue (at most 50) with no assignee and no label. With no `gh`, no login or no GitHub remote, the inbox says so above the list. `@guren/server` mounts the new `/_guren/inbox/remote.json` route.

- 79740ef: The Dev Center opens on an inbox (RFC 0040 §12). It lists every decision the line waits on that the checkout can tell:

  - plans to review, stalled steps and plans ready to close, judged as the plan page judges them, each decision as a command quoted for the shell with `--app`;
  - plans that would not read;
  - draft lessons under `docs/lessons/`;
  - the stages `guren factory:status` reads as `missing`, with the command where the fix is one.

  Plans an agent can continue are listed apart, and the tab title carries the count. Pull requests and issues are not read yet, and the inbox says so under the list rather than reading as empty. `@guren/server` mounts the two new routes, `/_guren/inbox.json` and `/_guren/inbox/line.json`; with an older server the inbox says to update.

- 307549b: The plan review page (`plan:render`, and the Dev Center's review) shows each check in Japanese when it is switched to `ja`: the name, the message and the suggestion, in the **確認が必要な項目** panel and on the element's card, and the `pass` / `warn` / `fail` badges as 通過 / 警告 / 失敗. This covers every check the plan validator emits, plus the two advisories `plan:render` pins (the elements accepted without a behaviour, and the delegation forecast).

  The English text and the check keys are unchanged. `plan:render --json`, `plan:approve` and `check --plan` print what they printed before, and the page in `en` reads as it did. A reason another part of the CLI words in English, such as why a command is refused or why a section could not be read, is quoted in English inside the Japanese sentence. A finding with no Japanese is shown in English.

- e1719c6: `spec:generate` writes a fifth view, `docs/spec/events.md` (RFC 0044 §3). It shows:

  - per module, each event with what emits, broadcasts and listens to it;
  - each job, mail and notification with what dispatches or sends it;
  - one Mermaid flowchart of the whole app.

  It is read from source alone, as the other views are, and carries no line numbers, so an edit above a call does not move it.

  In an app that already commits `docs/spec/`, a missing `events.md` is an advisory warning (`spec-view-missing:events.md`, fixed by `spec:generate`) until it is generated, so upgrading turns no gate red. A committed `events.md` that is out of date fails like any other view.

- 861b1d3: The Change workflow `guren add review` writes installs the browsers before `change:evidence` runs: Playwright's Chromium (`bunx playwright install --with-deps chromium`) when `playwright.browser.config.ts` exists, and the behaviour specs' engine (`bunx e2e-web install chromium --with-deps`) when `e2e.browser.config.ts` exists, each conditioned with `hashFiles()`. On a runner with no browser the browser evidence reported nothing and the change stayed held. A workflow written by an earlier version needs the two steps added, or `bunx guren add review --force`.
- 51c7c1c: `plan:render` and `plan:approve` show the delegation forecast (RFC 0040 §5): the elements whose implementation `change:lane` will hold at medium or high, read from the plan alone, as the advisory `plan:lane-forecast` (`forecast` in `plan:approve --json`). It is a lower bound: an added file is low only where a scaffold step or a command of the plan writes it.
- 5bd4f2f: `change:evidence`'s `record.json` carries the plan and browser evidence the run gathered (RFC 0040 §4): `plans` (each touched plan's tasks, step outcomes, red-run states, open elements and an `unnamed` count, or every open plan as unavailable when nothing was gathered) and `browser` (cases, coverage with its `uncovered` count, and behaviour failures counted by code), as ids, states, counts and codes only. The JSON files are redacted value by value, so they always parse. `RECORD_VERSION` stays 1.
- cc3bf48: Add `guren factory:status` (RFC 0040 §12): each stage of the line (intake, plan, implement, verify, review, merge, release, operate, maintain, learn) as `ready`, `partial`, `missing` or `unknown`, with what was read and the command that moves it on. `--remote` reads the repository's branch rules through `gh`. It writes nothing and exits 0 (`--json`, `--app`).
- 0593f0e: Add `guren dev-center` (RFC 0040 §12): the Dev Center served by itself on `127.0.0.1`, with no database and no boot, behind the same loopback, `Origin` and `Host` guards the app mounts; it refuses `NODE_ENV=production`. Its record is `.guren/dev-center/server.json`. `--ensure` prints the running one's address or starts one detached, and `--stop` stops it; the Claude harness's SessionStart hook runs `--ensure` after `guren context`.

### Patch Changes

- Updated dependencies [9c1d344]
- Updated dependencies [79740ef]
  - @guren/server@2.41.0

## 2.41.0

### Minor Changes

- 0248b8d: The surfaces that dispatch an agent tool without the invocation pipeline now honour `confirm` (RFC 0042 §2.5).

  - `guren tool:call` asks before it runs a `confirm` tool: in a terminal it shows the route's message and the arguments as the audit trail would record them, and anywhere nobody can be asked (a script, CI, `--json`) the call is refused unless `--confirm` is passed. `--preflight` never asks.
  - `app.agent().call()` in `@guren/testing` throws for a `confirm` tool unless the test passes `{ confirm: true }`, so a test no longer shows a call succeeding that every agent surface would ask about or refuse. A rehearsal (`{ preflight: true }`) is unaffected.
  - `.guren/agents.gen.ts` carries `confirm` for a tool that declares it.
  - `guren check` warns (`agent-route-confirm-webmcp`, advisory) on a route that declares `confirm` and `expose: { webMcp: true }`: the tool is kept off WebMCP either way.
  - `tool:list` shows `confirm` among a tool's flags, and `tool:inspect` on a `Confirm:` line.
  - The agent harness's `agent-interface` skill documents the field. Run `bunx guren agent:sync` to refresh an installed harness.

  `@guren/server` exports `readAgentConfirm()`, the one reading of the field that the derivation, the router and `guren check` share.

- faf95b2: A chat can now answer the confirmations an agent asks in it (RFC 0043 §1.2). `ChatRequestSchema` accepts a user turn (`ChatTurnSchema`) or `{ conversation, answers }` (`ChatAnswerSchema`). `createChatTransport()` posts the answers that `addToolApprovalResponse()` recorded on the last assistant message, and `@guren/plugin-ai/client` re-exports `lastAssistantMessageIsCompleteWithApprovalResponses` for `useChat({ sendAutomaticallyWhen })`. `make:ai-agent --chat` writes a controller and routes on `ChatRequestSchema`, and an `AgentChat` that shows each question with **Run it** and **Cancel**. An `AgentChat.tsx` copied by an earlier release is the app's own and is not rewritten. Copy the new one with `--force`, or add the buttons by hand. `ChatRequestSchema` refuses a body that carries both a message and answers. Because its body is a union, forms codegen writes no `<slug>SendForm` for a route on it; the scaffolded chat uses none. While a question waits, the scaffolded chat holds new messages, and an answer that fails to send says to reload the page, since only the stored conversation knows whether the tool ran.
- bc1ce09: `guren graph` now shows the event flow (RFC 0044 §2). The graph gains `event`, `listener`, `job`, `mail` and `notification` nodes and four relations, read from source:

  - `emits`, `dispatches` and `sends` start at the controller, job or listener whose method makes the call, with the action or member and the form (`form:broadcast` for `broadcastEvent()`) as evidence;
  - `listensTo` pairs a listener with its event, from its `static event` or from an `on()` handler that runs it.

  A call whose subject the reader cannot follow to a class is listed as unresolved and leaves its relation partial.

  The JSON moves to `schemaVersion: 2`, and the published schema with it. A consumer that switches on `kind` or `relation` sees new values, and one that validates against version 1 refuses the output, so check the field. `deps:exposure` judges only the sections it reads, so a partial event-flow section never fails it, and its attribution is unchanged. The Dev Center's symbol filter lists the new kinds.

### Patch Changes

- Updated dependencies [0248b8d]
- Updated dependencies [dfaf556]
  - @guren/server@2.40.0

## 2.40.0

### Minor Changes

- fc0ea39: The per-route security records (`guren change:records`, `change:lane`) now carry each binding's lookup column (`app/Models/Post.ts#Post@slug`) and, for a parameter bound at both levels, the router's model and column too (`+router:`), so changing a route's lookup column or the model it binds is a `route-changed` fact. A plan's `bind` with a `key` can now be declared. A custom resolver (`router.bind('token', fn)`), whose body is not read, and an `@guren/server` that does not report the columns make a record say `bindingLookups: 'unread'`: no binding is declared, and any change the records are read for is held at `medium` with the routes named, since a resolver's body may sit in any file. Upgrade `@guren/core` with `@guren/cli` so its routes are read. The records are version 4, so a stored base record of version 3 is not compared.
- c3e1d94: The Dev Center's board page is now a canvas (RFC 0041, the second milestone). Notes of eight kinds can be added, edited, dragged in and out of sections, joined by arrows (dashed for an async step) and deleted; a question dropped on a note becomes about that note; sections move with their notes and resize; Ctrl or ⌘ with Z undoes the last edit; and the background pans and zooms. Every edit is saved to `docs/boards/<slug>.board.json` through the board's ops route as it is made, and the page reads the file again when the window regains focus, so an agent's edits made through `guren board:apply` appear. The canvas's words follow the board's locale (English or Japanese), and notes and sections can be worked from the keyboard: Tab between notes and section titles, arrow keys to move, Enter to edit or rename, Delete to remove, and C then Enter on another note to connect two notes. The outline `guren board:show` prints stays on the page, folded. A new guide, Event-Storming Boards, covers the boards end to end.
- ed8fa34: Event-storming boards (RFC 0041, the first milestone): a board is notes, arrows and sections in `docs/boards/<slug>.board.json`, for the stage before a plan, where the events, what causes them and the open questions are still being found. `guren board:new "<title>"` creates one, `guren board:show <slug>` prints it as an outline (each section's notes in flow order, every arrow on the note it leaves, questions under the note they are about), and `guren board:apply <slug> --ops <file|->` edits it with a list of operations: `add`, `edit`, `move`, `remove`, `connect`, `disconnect`, `link`, `section`, `unsection`. A note or section added without coordinates is placed for you, an operation that cannot apply is dropped and reported while the rest apply, and a write takes a lock under `.guren/boards/`. The development MCP server gains `guren_get_boards`, which lists the boards or returns one as its outline. A plan's `commands` may not run `board:*`.
- 5552b06: The Dev Center's board canvas shows where each note went (RFC 0041 §3). `/_guren/boards/<slug>/status` runs `guren board:status --json` as a child and answers its report, and each linked note carries its state: in the app, planned, missing or unknown. The line under the canvas counts them, the notes that lead nowhere and the plans read. The page checks on open, on refresh, and when the window regains focus, at most once every 15 seconds. A note whose link changed since the last check shows no state until the next one.
- 0c73849: The Dev Center serves event-storming boards (RFC 0041, the routes of the second milestone). `/_guren` lists the boards under `docs/boards/`, `/_guren/boards/<slug>` shows one as the outline `guren board:show` prints, and `POST /_guren/boards/<slug>/ops` applies a list of operations to it, which is what the canvas of the next release posts to. That POST is the Dev Center's second write and the first to a tracked file: `@guren/server` mounts it behind the loopback guard, requires the request's own `Origin`, and exempts it from the CSRF token on the terms the plan feedback route has, and `@guren/cli` checks the `Origin`, the content type, the size and the operations' schema again before it writes. The board pages need both packages at this release: an older `@guren/server` does not mount them, and the Dev Center says so in place of the list.
- 61d24b6: Plan from an event-storming board (RFC 0041 §3). `guren plan --from-board <slug> --print-prompt` quotes the board's outline in the planning prompt, after the request and between markers named by a hash of it, and tells the agent how notes become plan elements: events and reactions side effects, commands routes and actions, aggregates models, views views, questions plan questions and sections flows. Once the plan passes `plan:render`, the agent records which note became which element with `link` operations through `board:apply`. The plan gains no reference to the board.

  `guren board:status <slug>` reports, per linked note, whether the application has the element (`present`), an open plan adds it (`planned`) or neither does (`missing`), and lists the notes that lead nowhere. `--plan <file>` judges against one plan whether or not it is approved. It reads the application as `plan:status` does, importing `db/schema.ts` and the validator files, and exits 0 once the board and a `--plan` file read. A plan's `commands` may not run it.

- 5d5cce7: The agent harness ships an `event-storming` skill (RFC 0041). It runs a session on a board in four stages and stops for the person after each: events; commands with their actors, aggregates and views; reactions and external systems; then questions. Once the board has settled it hands off to `plan --from-board`, records which note became which element with `link` operations, and checks them with `board:status --plan`. `plan-write` names the `--from-board` path. `bunx guren agent:sync` installs the skill in an existing app. The entry document's new sentence pointing a change whose shape is not settled yet to the skill is written only where the entry document is created or regenerated (`agent:init --force`), since `agent:sync` leaves an existing `CLAUDE.md` alone.
- 5ffa35f: `guren check`, `guren audit` and `guren tool:list` read an app's MCP skills (RFC 0042 §1.6). `check` gains a group that is silent until an app has a skill, a generated `.guren/mcp-skills.gen.ts` or an import of it: `mcp-skill-frontmatter:<file>` fails a skill the endpoint would leave out, judged by the MCP SDK's own catalog call over the contents codegen publishes, so the check and the server agree; `mcp-skill-manifest:<file>` fails a manifest spelled in another case; `mcp-skill-namespace:<file>` fails a `SKILL.md` below another skill's directory and a root skill named after a module with skills; `mcp-skill-limit:<file>` fails a skill over 512 files or 16 MiB; `mcp-skills-stale` fails a generated module that is missing or differs from the files, with `check --fix` running codegen; `mcp-skills-unserved` warns when no `mcpPlugin()` call carries `skills`, and is reported as unverified, never passed, for a call it cannot read whole; `mcp-skill-host-limit` is advisory, for a text file over 100 KB, a skill over 400 KB or more than 100 skills. `audit`'s hardcoded-credential scan now covers the text files of every published skill, which any API token of the app can read. `tool:list` prints the skills the endpoint would serve below the tools, including for an app with no tools, and `--json` carries them as `skills`. `@guren/cli` now requires `@modelcontextprotocol/server` 2.4.0 or later, the release that ships the Skills extension.
- d72b416: `guren codegen` publishes an app's MCP skills, and `guren make:mcp-skill` scaffolds one (RFC 0042 §1). A skill is a directory holding a `SKILL.md` under `resources/skills/`, or under `modules/<name>/resources/skills/` for a module, whose name becomes the skill's path prefix. Codegen writes `.guren/mcp-skills.gen.ts`, the `{ files, binary }` module that `mcpPlugin({ skills: { files: () => import('@/.guren/mcp-skills.gen') } })` serves: every regular file below a skill's directory, UTF-8 files as text and any other as base64. Dotfiles, dot directories, symlinks (the skills directory's own included) and directories that hold no `SKILL.md` are left out. Codegen warns about a manifest spelled in another case and about a `SKILL.md` below another skill's directory, which the endpoint refuses at boot. The module is written for an app that has a skill or whose source names the module, and is rewritten empty, never removed, after the last skill goes, so the configured `import()` resolves on a fresh checkout too. The Vite plugin regenerates it when a file under a skills directory changes. `make:mcp-skill <name> [--description <text>] [--module <name>]` writes the `SKILL.md` with its frontmatter quoted, refuses a name outside the Agent Skills rule (1 to 64 lowercase letters and digits, single hyphens between them), and prints the `skills` option to add when the app's `mcpPlugin()` calls, read whole, carry none. A scaffolded markdown file under `resources/` no longer installs the UI token stylesheet for naming a token class in prose. The MCP Skills guide documents both commands, and what every token of the app can read.
- 4c658dd: `guren check` reads `config/navigation.ts` and judges each entry against the app as it registers. It reports, as advisory warnings, a route the runtime would hide (not registered, not a `GET`, a path parameter), a route whose action renders no page, an entry shown to guests whose route requires sign-in, an ability the action authorizes that the entry's `can` does not name or names otherwise, and a `can` the gate cannot answer without a record. The file is read by its syntax and never run.
- 52fdccb: `guren add auth` writes `config/navigation.ts` (Home, and Dashboard for signed-in users) and lists it in `createApp({ config })`, and the layout it writes renders the `navigation` prop instead of hard-coded links. The layout marks the current entry, wraps on a narrow screen, keeps Sign in, the profile link and Log out, reads their labels from `lang/en/layout.json`, and takes `wide` for a page that needs the wide measure. Its brand shows the new `app` shared prop, which the server sends once `config/env.ts` declares `APP_NAME`; an app sharing its own `app` prop keeps it. An existing `config/navigation.ts` or `lang/en/layout.json` is never replaced, though an existing navigation definition is still listed in `createApp({ config })`, and the Home entry is left out unless the routes file registers a parameterless `GET` route named `home`. The starter's `/` route is now named `home`.
- 1510b67: Type a navigation entry's `route` against the app's routes. Once the app has `config/navigation.ts`, `guren codegen` lists in `.guren/routes.gen.ts` each route name every route of which is a `GET` with no path parameter, as the `GurenNavigationRoutes` registry, and `defineNavigation()` rejects any other name at type-check time. An app without the file, or one codegen has not run for, accepts any name, as before. A route a provider registers, which codegen does not read, is added by merging its name into `GurenNavigationRoutes` with `declare module '@guren/core'`. The Vite plugin regenerates when the file is added or removed.
- c4846c5: Add `guren nav:add` and `guren nav:remove`, which append an entry to `config/navigation.ts` or remove one. Each edit keeps the file's indentation and comma style and is read back before it is written. `--can <ability>:<Model>` imports the model from `@/app/Models/<Model>` and refuses when that file is missing, and removing the last entry that names a model removes its import. Both are generators a plan's `commands` may run.
- aa7ab4f: `guren plan:status` judges a planned route binding's lookup column (`bind: [{ param, model, key }]`) against the column the router looks the parameter up by, instead of always reporting it `unknown`. A binding with no `key` means `id`, `findOrFail()`'s default, on either side, so a route looking a parameter up by another column reads `differ`, and so does a bound model no lookup runs (an inline handler, a parameter the path does not declare). A custom resolver, a parameter bound both on the route and with `router.bind()`, a `router.bind()` a module sets used outside that module's routes, and a `@guren/core` without `Router.registeredBindingLookups()` keep it `unknown`, with the reason.

### Patch Changes

- 9f7acba: The Claude Code edit hook (`.claude/hooks/check-after-edit.ts`) judges an edited file from the nearest directory holding a copy of the hook only when that directory is the app itself or the app's place in another worktree of its repository, as `git worktree list` reports it. Any other tree carrying the script is passed over, so an edit in a checkout the agent was allowed to change no longer imports that checkout's routes file or runs its oxlint inside the trusted project's hook. A plain copy of the app that is not a git worktree is therefore no longer checked from its own root: a file in it is judged from the app the hook is installed in, or not at all when it sits outside that app. Run `bunx guren agent:sync` to pick it up.
- The agent harness covers MCP skills. The `agent-interface` skill gains a section on publishing a skill for the agents that call the app (`make:mcp-skill`, `codegen`, the `skills` option of `mcpPlugin()`, who can read a skill, and the `mcp-skill-*` checks), and the `scaffold` skill lists the command. Run `bunx guren agent:sync` to refresh an installed harness.
- 9f7acba: `guren gate`'s lint stage, the edit hook and the Stop hook run oxlint with `--disable-nested-config`, so only the app's own `.oxlintrc.json` applies. A `.oxlintrc.json` in a directory inside the app (a vendored checkout, a cloned example) is no longer read, and the JS plugins it names are no longer loaded into the lint run. An app that kept a nested config on purpose should move its rules into the root config, under `overrides` for the paths they cover.
- 23e81b5: Add `defineNavigation()`, a config definition that declares the layout's links on the server. Each entry names a `GET` route with no path parameter and may be shown by sign-in (`auth`), by fields of the user (`where`) or by a gate check on the model class (`can`). The server shares `navigation` as a lazy Inertia prop holding only the label, path and current flag of each entry the user may see. An entry whose route is missing, is not a `GET` or has a parameter is hidden with a warning at boot. `guren check` reports a `config/navigation.ts` that `createApp({ config })` does not list, as it does for the other config definitions.
- 9f7acba: The Stop hook (`.claude/hooks/gate-on-stop.ts`, and `.codex/hooks/gate-on-stop.ts` for Codex) gates the nearest directory above the session cwd that holds a copy of the hook only when that directory is the app itself or the app's place in another worktree of its repository, as `git worktree list` reports it. Any other tree carrying the script is passed over and the app the hook is installed in is gated instead, so ending a turn inside a checkout the agent worked in no longer runs that checkout's `package.json` scripts and routes inside the trusted project's hook. A plain copy of the app that is not a git worktree, or (under Claude Code) an app holding its own harness inside the project's, is therefore no longer gated on its own tree. Run `bunx guren agent:sync` to pick it up.
- Updated dependencies [9f7acba]
- Updated dependencies
- Updated dependencies [8cf0438]
- Updated dependencies [9f7acba]
- Updated dependencies [9f7acba]
- Updated dependencies [8cf0438]
- Updated dependencies [0c73849]
- Updated dependencies [9f7acba]
- Updated dependencies [9f7acba]
- Updated dependencies [52fdccb]
- Updated dependencies [23e81b5]
- Updated dependencies [1510b67]
- Updated dependencies [9f7acba]
- Updated dependencies [fc0ea39]
- Updated dependencies [9f7acba]
  - @guren/server@2.39.0
  - @guren/orm@2.17.1

## 2.39.0

### Minor Changes

- 077ca52: Each route's security record (`guren change:records`) now follows the class an `authorize()` or `can()` call asks about through imports and re-exports to the file declaring it, and marks an `authorize()` call `unconditional` when the action awaits it as a statement of its own body with no statement before it that may return. `guren change:lane` therefore reads a subject class of the same name from another file as an incomparable change, and an `authorize()` moved under a condition, after a statement that may return, into a `try`, behind `void` or `.catch()`, or into a helper as `authorization-removed`, where both read as unchanged before. An `authorize()` without the mark carries a digest of the action's body, so any edit to that action reads as incomparable. A declared route now needs the unconditional mark too. The records move to version 3, so a base record stored by an earlier version is not compared, and `change:lane` names the run to repeat.
- 58611ff: `guren change:lane` reads a deleted source file as `file-removed`, declarable to `low`, when one open plan drops the element that owns its path: a root model, resource, controller or side effect at the path `plan:scaffold` would write it, whose base file was that class and nothing else, with no twin or directory index left at the head (RFC 0040 §3). Any other deletion stays `source-removed` at `medium`, and a raise `guren.review.ts` sets for `source-removed` still reaches a declared one.
- ee94bf9: `guren change:lane` reads an edit to a model or controller file an approved, open plan added as that plan's addition (RFC 0040 §3): when the newest commit on the merge base's history that added the plan's approvals file did not have the file, and every route's security record was compared, the edit is `file-added` (marked `planAddition`, in `record.json` too), held to the check the file's addition takes, and `low` where it passes; a raise `guren.review.ts` sets for `source-edited` still applies to it. A cut-off at a shallow clone's boundary is not used. An edited policy, validator, resource or side effect stays `medium`. An edit to any model that brings in a `mass-assignment`, `owner-fillable` or `hidden-columns` warning naming a column the base's did not is now `audit-warn-changed`; `guren audit --json` carries those columns as `columns` on the `owner-fillable` and `hidden-columns` findings. Run `guren change:policy` to refresh `REVIEW.md`, whose description of `audit-warn-changed` changed.
- 23cdcb4: `guren change:lane` lowers a removed or changed route to `low` when one open plan's `drop` or `alter` route states it (RFC 0040 §3). A removal is declared at the route's name, method and path while no later route of its method or `ALL` could answer its requests. A change is declared when the name, module and action stay, only the method, path, middleware, bindings or `.agent()` changed, and each is as planned; a moved route is held to the overlap rule at both paths, and its `agent-tool` fact follows it. A change to the action's validation or authorization stays `medium`.
- 39b60cb: `guren change:lane` lowers to `low` an added file that a `make:*` command of an approved, open plan writes (RFC 0040 §3), for the generators that write one file: `make:model`, `make:controller`, `make:resource`, `make:validator`, `make:policy`, `make:provider`, `make:middleware`, `make:route`, `make:factory`, `make:channel` and the side-effect generators. The command is read as the plan check reads it, and the file is held to what the generator writes for its name, flags and `--module`. Where an element the plan adds in that module owns the file's class, that element's check applies instead, as for a file `plan:scaffold` writes. A provider and a routes file are always held to the generator's output. A flag the generator does not take, a path the scaffold or a second command also writes, and a path a second open plan claims declare nothing. What blueprints, `make:auth` and `make:feature` write stays `medium`.
- 7e4d88a: Implementation plans gain an `env` section (RFC 0040 §5): the keys a change adds to `defineEnv({ … })` in `config/env.ts`, each stated as a plugin manifest states one (`key`, `type`, `choices`, `default`, `required`, `secret`, `description`). It needs `planVersion` 2, as `providers` and `config` do, and an approved plan without it keeps its hash. The checks refuse a key `guren plugin` would refuse, two elements of one key, and an added key the application already declares. `plan:status` reads `config/env.ts` from source and compares each key's builder chain with the one `guren plugin` would write for the element, `.describe()` aside, and `plan:approve` accepts an added key on its step's verified run.

  `guren change:lane` reads a key added to `defineEnv()` as a new `env-added` fact, `medium`, where an edit of `config/env.ts` was `source-edited`. It is `low` when one open plan adds an element of that key and the chain declares what the element states. A key changed or removed, or anything else in the file, keeps it `source-edited`. Both readers of an entry file, this one and the `createApp()` lists', now also refuse an edit that adds or removes a comment, since a directive such as `// @ts-nocheck` is invisible to the structural comparison.

- 8816376: Implementation plans gain `providers` and `config` sections (RFC 0040 §5), which list what a change registers in the `providers` and `config` arrays of `createApp()`: a provider class at `app/Providers/<className>.ts` with its `purpose`, and a config definition at `config/<name>.ts`. Each entry is `add` or `existing`. A plan holding either section declares `planVersion` 2; a plan without them still reads as version 1 and keeps its hash, so an approved plan stays approved, and `plan:revise` moves a version 1 plan to 2 when it adds an entry. The checks judge each name against the application as they judge a class (an `add` that exists, an `existing` that is missing), and refuse two elements of one name and a provider an added policy implies, which `plan:scaffold` writes with the policy. `plan:status` calls an entry `wired` once the entry's `createApp()` lists its file's default export, and `plan:approve` accepts an added entry on its step's verified run, as it does a command. The rendered plan shows both sections, and the producer prompt describes them.

  `guren change:lane` lowers a `provider-added` or `config-added` fact to `low` when one open plan adds an element of that name and the entry is a default import of the element's file, with no file of another extension beside it. A `config-added` fact was `medium` whatever the plan said.

- 3454aae: Add `plan:scaffold --entries`. From the http step that owns a plan's added providers and env keys, it writes what the task's commands left missing: each provider as an empty class under `app/Providers/`, registered in `createApp()`, and each key in `config/env.ts` and `.env.example`, declared as `guren plugin` declares a manifest key. A provider or key a command already wrote is left as it is, and a config entry is never written. `plan:next` names the command while something is missing.

### Patch Changes

- d292c03: A generated behaviour spec waits for the page to hydrate before it acts. It opened the start page with `app.open()`, which returns at the `load` event, while the client mounts after it. A step taken in between submitted the form natively, with no CSRF token, and landed on the 419 "Page Expired" page. A recorded step replays with no model call, so a replay on a slow machine was the run that met it, and the failed replay then replaced the recording. The spec now opens the page with `browser.goto(…, { waitUntil: 'networkidle' })`, as the sign-in setup does.

  **Recordings have to be made again.** The line is part of each test's body, so `bunx guren browser:map` gives every behaviour test a new title and its recording a new key. Run `bunx guren browser:map`, then `bun run test:behaviours` under your agent's login, and commit `.e2e/cache/`; until then `bun run test:behaviours:ci` exits 3, since each agent step has no recording and finds no login (`MODEL_PROVIDER_FAILED`). The recordings under the old titles stay on disk until `bunx e2e cache clear`. A test performed with locator steps has no recording and needs nothing. A page that keeps a request open (an `EventSource`, a long poll) never goes quiet, so its test times out on opening it.

## 2.38.0

### Minor Changes

- 2f0a52f: `change:lane` and `change:evidence` take `--base-record <file>` (RFC 0040 §3): where the merge base cannot be rebuilt from the install on disk (its lockfile is not the one installed), the `record.json` an earlier `change:evidence` run wrote for the merge base stands in, and its security records are compared with the head's, read alone. A stored record of another commit, record format, deploy target or `NODE_ENV` is not compared and stays not judged at `medium`, naming the run to repeat; one written by another `@guren/cli` or `@guren/server` is compared and its versions are named beside the result. With the audit on, `record.json` now carries the head's records whatever the change touched.

  The workflow `guren add review` writes gains `actions: read` and a step that downloads the record a push run on the default branch stored for the merge base and passes it. It reads no other run's record, since a pull request writes those, so a pull request stacked on another branch has none. An app that already has `.github/workflows/change.yml` keeps its copy: run `bunx guren add review --force` or add the `Base record` step and the `actions: read` permission by hand.

- 09ab107: `guren change:lane` and `guren change:evidence` now lower a fact an approved, open plan declares (RFC 0040 §3). An added source file that `plan:scaffold` writes for an element the plan adds is `low` when it is at that path and exports what the scaffold's own output exports; a policy's provider must be the one the scaffold writes, a policy or controller file must hold nothing but imports, types and the class, which extends the base the scaffold imports and has no member but the planned abilities or actions. An added table of a model the plan adds is `low` when its statement is the one the scaffold writes into that schema, columns, defaults, keys and indexes included. The report names the plan and the element (`declared by docs/plans/comments/plan.json#model.comment`), and `record.json` carries it as `declaredBy`. Nothing is declared in a change that writes a plan record, and a file or table a second open plan also claims stays where it was.

  A declared table's own `sql` default and index callback are the scaffold's, so they no longer keep `db/schema.ts` at `medium`. An added migration is `low` when it does nothing but create the tables the plan adds, in the statements drizzle-kit writes, read whole and as drizzle's migrator cuts it at `--> statement-breakpoint` (each `CREATE TABLE` with exactly the planned columns, each with the type, nullability, keys and default the scaffold's builders give it, and every planned unique, index and foreign key stated once, after its table, and nothing else), its folder holds `migration.sql` and `snapshot.json` and nothing else, and the snapshot is the previous migration's plus what the SQL creates.

  Once both sides' security records are compared, each route is a fact of its own: `route-added`, `route-removed`, `route-changed` and `agent-tool`, each `medium`. An added route is `low` when the plan adds it in the project root and its record holds what the plan states: method, path and name, the planned controller action, the planned middleware by name, bindings by model file and export, agent metadata, each contract as the planned validator's export with the planned keys, types and rules, and an awaited `authorize()` statement of the planned policy ability on the policy's model, imported under its own name. A route reusing another route's name is not declared. A route is not declared while a route registered after it that the change does not add, of its method or `ALL`, has a path some request could match too. The routes file `plan:scaffold` writes is `low` when it is what the scaffold writes against the head's model and validator files, and the routes entry's edit no longer keeps the change at `medium` when it is exactly what `plan:scaffold --mount` writes, the mounted file is still the scaffold's, and every route fact is a declared addition of that file's routes, each once, unless the mounted file sets an alias another route uses that the entry does not set after it. The security records now carry each route's bindings and `.agent()` metadata, and their version moves to 2. A table whose builders come from both a `drizzle-orm` subpath and the `@guren/orm` barrel of the same dialect, as `appendTableToSchema()` writes into such a schema, is now declared as well. Listing a declared table in an object of tables no longer keeps `db/schema.ts` at `medium`, and dropping a table from such an object now does.

  An edit to the application entry that only adds names to the `providers` and `config` arrays of its `createApp()` literal, with the imports binding them, is now a `provider-added` or `config-added` fact per entry, `medium`, rather than `source-edited`. The call must be the `createApp` imported from `@guren/core`, made at the top level. Anything else in the file keeps it `source-edited`, and so does a literal holding a spread, a computed key or `__proto__`, a method or accessor named after a list, or an added import of a name the rest of the file reads. The provider a planned policy implies is `low` when the entry is exactly what `plan:scaffold` writes for that scaffold step's providers and the provider and its policy hold what the plan declares, so a scaffold step's commit no longer stays `medium` for its registration. No declared file is `low` while a file of the same name with another extension sits beside it at the head: the scaffold imports `./P.js`, and Bun runs a `P.js` in place of `P.ts`.

  A changed or removed route, any other migration, an altered table, a removed file, a file a plan's `commands` write, a config entry, and an edit to a file an earlier task of the plan added stay `medium` for now.

- df919aa: `guren.arch.ts` takes `moduleBoundaries: { includeTypeImports: true }`. With it, the zero-config module boundary check also fails a type-only import that reaches past a module's `index.ts` or `db/schema.ts`, labelled `imports (type-only)`. The default is unchanged, and the set-wide `includeTypeImports` still covers declared rules only. An unknown key or a non-boolean value under `moduleBoundaries` is reported as a config error rather than read as off.
- a5fe75c: `change:lane` and `change:evidence` now judge `authorization-removed` and `validation-removed` (RFC 0040 §3) from per-route security records, read by the new `guren change:records` in the same two exports the audit uses. A guard gone from a route's middleware chain, or an `authorize()`, `can()` or `auth.userOrFail()` call gone from its action, is `authorization-removed`; a contract schema or a validate call gone is `validation-removed`; both are always `high`. Routes are matched by controller action, then by method and path, and a change is compared whenever both sides could be exported, a validator- or provider-only change included. A record that cannot be ordered against the base, or a head the change made unreadable, is not judged at `high`; a base that cannot be rebuilt from the install on disk stays not judged at `medium`. What the record cannot name (an ability built at request time, a gate asked by hand, a schema written in place, an action whose body was not found) is compared by a digest of its source and the declarations its arguments reach, so it is not judged at `high` only when that source changed; an argument naming a local of the action widens that to everything the body names, and an inherited action is compared by its class chain. Not read yet: the body of an inline route handler, `validation-edited`, and an import through an alias other than `./` or `@/`; a schema an action validates with is not rendered, so an edit to its declaration is not judged at `high`. `record.json` keeps why there are no records as a code. `record.json` now carries the head's records. The always-high list in `REVIEW.md`'s generated block gains the two facts, so an app with a `REVIEW.md` reads as stale until `bunx guren change:policy` runs again.
- 68ea179: `guren doctor` gains a `cloudflare-html-handling` check, and `guren upgrade` applies its fix: an app whose `wrangler.jsonc` serves `assets` from `.cloudflare/assets` without `"html_handling"` gets `"html_handling": "none"` added there, with the comments and formatting of the file kept. Without the key, Workers Static Assets serves `public/about.html` at `/about`, where the `/*.html` rule in `_headers` does not reach it and where it shadows a route of that name. The Cloudflare build still never edits an existing `wrangler.jsonc`.

  The check reports, and leaves for you to edit, an `assets` object under `env.<name>` that lacks the key, one that serves another directory, and a value other than `"none"`. An app that deploys through `cloudflare.config.ts` passes, since `wrangler.jsonc` is not read there.

  The build now also warns when `"html_handling"` is set to a value other than `"none"`, saying what that value leads to. The value is left as it is.

### Patch Changes

- 06cefc4: `guren add browser-tests --behaviours --agent none --force` on an app set up for an agent now leaves no agent step behind. `browser:map` writes an agent step only while `e2e.browser.config.ts` imports an executor from `@e2e-dev/acp` and the app declares that package, so the regenerated behaviour specs skip those tests, naming why, instead of failing the run with `MODEL_UNAVAILABLE`. Switching to `none` also removes `@e2e-dev/acp` and the agents' adapters (`--no-install` prints the `bun remove` command). The command no longer asks you to set `BROWSER_TEST_PASSWORD` when `.env` or the shell already gives it a value.

  The skip reason names the config now, so `bunx guren browser:map --check` reads the behaviour specs of an app on `--agent none` as stale until `bunx guren browser:map` runs once.

- acf82b9: `guren browser:map` writes the acceptance ids in a new feature file's charters as code (`` `AC-posts-store-1` ``), so `guren check --docs` no longer reads them as citations and warns that no test carries them. A feature file written before keeps its charters, which are yours to edit: wrap the ids in backticks to clear the warnings.
- dc672a6: `guren add browser-tests --behaviours --agent codex --force` on an app set up for Claude Code (or the other way round) now removes the previous agent's adapter, which the rewritten config no longer starts (`--no-install` prints the `bun remove` command). A config kept without `--force` still imports the previous agent, so its adapter stays. The `BROWSER_TEST_PASSWORD` check reads the env files the Playwright config loads (`.env.local`, `.env.<NODE_ENV>`, `.env`, the first that assigns it winning), so a password kept only in `.env.local` no longer brings the reminder to set it.
- 0d573c4: Guren is now tested on Bun 1.4.5 as its primary runtime; Bun 1.4.4 keeps a non-blocking CI lane and the 1.4.2 lane is dropped. Bun 1.4.5 fixes GHSA-p268-p2w7-qr8x, a use-after-free in the bundled HTTP/3 header decoder that affects 1.3.14 through 1.4.4, and `guren audit` fails on those releases until you upgrade Bun and run `guren deploy` again to rewrite the Dockerfile's image pins. `guren doctor` and `guren upgrade` still judge against Bun 1.4.0.
- d8869f2: `guren codegen` no longer emits a `Data` type that leaves out inherited members. A payload interface extending another type (`interface PostResourceData extends Base`) was copied with its own members only, so the frontend type compiled and understated the response. It is now emitted as a reference to the declaration when the file exports it. When it does not, the copy stays and codegen warns that it holds none of the inherited members. An interface extending only `Record<string, unknown>`, as `make:resource` writes it, is copied as before.
- ecc5afa: The Dev MCP's `guren_entity_context` tool and its `guren://context/{entity}` resource pass the values a request carries to the child `guren context` process as `--entity=<value>`, `--module=<value>` and `--repo=<value>`. A value starting with `-` (`--routes=/tmp/x.ts`, `--app=/tmp/dir`) was parsed as a flag of its own, so a caller reaching the endpoint could make the child CLI import a file or introspect a directory outside the project. Such a value is now looked up as the entity or module it names, and fails as one that does not exist.
- ecc5afa: The Dev MCP `guren_get_dependency_exposure` tool passes its `package` value to the child `guren deps:exposure` as one `--package=<value>` argument. A value starting with `-`, such as `--app=<dir>`, was parsed as a flag of its own and could point the child at another directory, whose code introspection then ran. Such a value is now only the package filter, which matches no package.
- bb20122: `Attachable` models gain `inspectAttachment(collection, source, options?)`, which runs the gates `attach()` would run in the same call (image policy, byte cap, header dimensions, HEIC policy, and the full decode unless it is queued or the runtime has no image processor) before the owning record exists, and writes nothing. It throws what `attach()` throws, so a controller can reject an upload ahead of `create()` or `update()` and no row is left for a resubmitted form to duplicate. Pass its result to `attach()`, which stores the file without inspecting it again.

  ```ts
  const file = await this.file("cover");
  const cover = file ? await Post.inspectAttachment("cover", file) : null;
  const post = await Post.create(data);
  if (cover) await Post.attach(post.id, "cover", cover);
  ```

  `make:feature --attach` and `guren add resource --attach` now generate a `store()` of this shape. The generated code needs an `@guren/core` that has `inspectAttachment()`. `--attach` refuses a collection named `<name>File` beside a `one` collection `<name>`, since the generated action binds the upload under that name.

- 5b37c44: `guren audit` no longer reports a `deps:*` ignore entry as unused when the dependency scan did not finish (`--no-deps`, as `guren gate` runs it, or an unreachable registry), and a `deps:runtime:*`, `deps:runtime-scan` or `deps:runtime-unpinned:*` entry only once the Bun runtime check read every source.
- a8a76ec: `trustProxy: true` on `createRateLimitMiddleware()` now keys on the last `X-Forwarded-For` entry, the one the nearest proxy appended, and no longer reads `CF-Connecting-IP`, `True-Client-IP`, `X-Real-IP` or the first `X-Forwarded-For` entry. An ALB or Nginx forwards those as the client sent them, so a client could pick a new value on every request and never hit the limit. `trustProxy` also takes `{ hops: n }` (the nth entry from the right, for a chain of proxies such as Cloudflare in front of an ALB) and `{ header: 'cf-connecting-ip' }` (one single-value header the proxy overwrites). `resolveClientIp(ctx, trustProxy?)` reads the same address for a custom `keyGenerator`. A port on the chosen value (`203.0.113.7:50001`, from an ALB that preserves the client port) is dropped, so a client no longer gets a new bucket per connection, and a `{ header }` that is not a valid header name is refused when the middleware is created instead of failing every request with a 500.

  To upgrade: behind a single ALB or Nginx, nothing changes. Behind Cloudflare in front of a load balancer, set `trustProxy: { hops: 2 }` or `trustProxy: { header: 'cf-connecting-ip' }`, or every visitor coming through one Cloudflare edge shares that edge's bucket. Behind an Nginx that sets only `X-Real-IP`, set `trustProxy: { header: 'x-real-ip' }`. The limiter logs one warning the first time a request carries one of the headers it no longer reads.

- 022991b: The scaffolded `guren.arch.ts` now fails `guren check` when a file under `resources/js/` imports a file under `app/`, `config/`, `db/`, `routes/` or `src/` as a value. A page importing a Resource class instead of its type used to put the class and its imports in the client bundle with no finding. `import type` still passes. The agent harness's UI rule says the same.
- Updated dependencies [ecc5afa]
- Updated dependencies [ecc5afa]
- Updated dependencies [1f1bb2a]
- Updated dependencies [95a07f2]
- Updated dependencies [f2c2d69]
- Updated dependencies [a8a76ec]
- Updated dependencies [ecc5afa]
- Updated dependencies [95f43c0]
  - @guren/server@2.38.0
  - @guren/orm@2.17.0

## 2.37.0

### Minor Changes

- 7aa4279: Add `guren add review`, which installs the Change workflow (RFC 0040). `.github/workflows/change.yml` runs `guren change:evidence` on every pull request and every push to `main`: it checks out the pull request's head commit with its full history, adds the evidence to the job summary and uploads the record, and fails only when the gate does. It is for an application at the root of its repository, and refuses one below it. It also writes a pull request template that asks for the issue and the plan and asks the reviewer for one `lane:` label (the job summary asks too), and feature and defect issue templates. Each file is written once; `--force` replaces it. The command prints the `gh label create` lines for the three labels, and says so when `ci.yml` still runs the same gate.
- 3a4c362: `guren browser:map` keeps behaviour specs under `tests/browser/behaviours/generated/` (RFC 0033 §13.5), for an app that declares `e2e` and `@e2e-dev/web` and has `e2e.browser.config.ts` and `tests/browser/behaviours/given.ts`. Each `success` or `validation` behaviour of an approved plan that a view of the plan sends becomes one e2e test: it opens the start page, performs the behaviour with the runner's locators where the plan names every control it touches (a labelled text, number, checkbox or select field of the submitting form, and an action for the route), otherwise in one agent step built from the plan's input and the view's labels, and pins the outcome with locators. A locator step needs no recording and no model. A behaviour it cannot write is a skipped test naming why. Nothing writes that config or `given.ts` yet: `guren add browser-tests --behaviours` follows, and until it ships an app that has neither sees no change.
- d595caa: `guren add browser-tests --behaviours --agent none` sets up the behaviour specs with no agent: `e2e.browser.config.ts` has no `agents` entry, and only `e2e` and `@e2e-dev/web` are installed. `browser:map` writes each behaviour the plan names every control of as locator steps, which need no login and no recording, and a behaviour that needs an agent step (in any app that declares no `@e2e-dev/acp`) is a skipped test naming why. Run the command again with `--agent claude-code` or `--agent codex` and `--force` to add an agent later.
- 1c96476: `guren add browser-tests --behaviours --agent claude-code` sets up the behaviour specs of RFC 0033 §13: `e2e.browser.config.ts`, which starts the app through `guren browser:serve` on port 4319 and runs each step under your Claude Code login; `tests/browser/behaviours/given.ts`; a sign-in setup where the app signs in with a password; the `test:behaviours` and `test:behaviours:ci` scripts; and the e2e runner at the exact versions this release was measured on (`e2e` 0.23.1, `@e2e-dev/web` 0.16.0, `@e2e-dev/acp` 0.1.2). `guren browser:map` writes the specs from then on. Commit `.e2e/cache/`: a recorded step replays in CI with no login and no model call. `--agent codex` is refused until it has been measured. An app with no Playwright yet now gets `@playwright/test` at `^1.65.0`, the version of the `playwright-core` the runner pins; with `--behaviours`, an app whose installed Playwright is older is told to raise it, since the accessibility spec may otherwise stop typechecking.
- 76f381a: `guren add browser-tests --behaviours` accepts `--agent codex`: the config runs each step under your Codex login through `@agentclientprotocol/codex-acp`. Measured on the same app as Claude Code: the behaviours recorded and replayed, and 52 steps run on the model passed with no `POLICY_DENIED`. A recording made under one agent replays under the other. To move an app from one agent to the other, run the command again with `--force`, which rewrites `e2e.browser.config.ts` and keeps `given.ts` and the recordings.
- 74cdee4: `change:lane` and `change:evidence` now judge `dependency-advisory` (RFC 0040). When a change touches dependencies, `bun audit` runs on both sides of the `bun.lock` that governs each changed file, exported from git objects with nothing installed, with the base's `.npmrc` and no registry override from the environment, so the change cannot choose the registry it is judged against. Each side's lockfile is found on that side, so a renamed package or one leaving a workspace is read from where it was. Each advisory the head has and the base does not is a `high` fact. Both sides are read against today's advisories, so an advisory published since the base on an unchanged dependency is not counted against the change. A manifest whose `bun.lock` did not change, a binary `bun.lockb`, a base with dependencies but no `bun.lock`, a scan `bun audit` warned about, and one that does not complete are listed under "Not judged", and `--no-deps` skips the scan. Any `.npmrc` is now a gate input (`high`), since it names the registry an install asks.
- 8354701: Add `guren change:evidence --base <sha> --head <sha>`, what CI runs in place of the bare gate (RFC 0040 §4). It runs `guren gate --deps`, judges the change as `change:lane` does, and writes `evidence.json`, a compact `record.json` and an `evidence.md` job summary into `.guren/evidence/` or `-o <dir>`. It fails exactly when the gate fails; a file it cannot write is reported and changes no exit code. What it could not establish is recorded as a hold: a failed gate, a checkout that is not at `--head` or has uncommitted changes, committed files the gate's codegen rewrote, a change it could not read (a shallow clone) or that holds no commit, and, in this version, the plan evidence while any plan is open and the browser evidence of a change to a page, a routes file or a translation catalog. A change is eligible for low only when its floor is low and nothing holds it.
- f2465bf: `guren change:lane` now audits both sides of the change and reports what the base did not have as `high` facts: `audit-fail`, `sensitive-exposure`, `csrf-exemption`, `audit-warn-changed` (a security default switched off, or a missing authorization or a force write of request data on a file the change touches) and a newly ignored finding as `audit-suppressed`. Each commit is exported to a temporary directory and audited there with the install on disk, so the command loads the application's code under the caller's environment, as `guren audit` does; `--no-audit` skips it. When a commit's lockfile is not the one installed, nothing is installed, a package is installed from the repository itself, or a commit tracks a symlink inside the application, the audit is reported as not judged rather than as clean, and so is anything the head's audit could not read that the base's could. The text output now ends with what the result rests on without checking.
- c2146ec: Add `guren change:lane --base <sha> --head <sha>`, the first part of RFC 0040's report. It reads the change between two commits from git objects and prints its facts and the review lane they set as a floor: `high` for a changed gate input, plan record, destructive or edited migration, acceptance test, removed test, removed policy ability or new `guren-audit-ignore`; `medium` for schema, migration, policy, dependency and source changes; `low` for documentation, translation catalogs, generated files and added tests. What this version does not read yet (per-route security records, the audit against the base, dependency advisories) is listed as not judged and keeps the floor at `medium` or above. The command writes nothing and exits 0 whatever the lane; `--json` prints the versioned report.
- 8afb1c7: The agent harness ships a `fix` skill (RFC 0040 §6): a defect is reproduced as a failing `TestApp` test committed alone, then fixed in a second commit, then reported with `guren change:evidence`; an escaped defect ends with a draft lesson from `make:lesson --from <commit>`. `plan-write` and the `guren add review` issue templates state which changes get a plan: one that adds or alters a model, a route, a policy or a page. Run `bunx guren agent:sync` to install it.
- da1c8eb: `guren make:lesson --enforced-by <file>#<name>` writes the check that catches a lesson's failure, refused on what `check --docs` would fail, and with `--from <commit>` records whether it catches it (RFC 0040 §11): the test is laid over exports of the commit and its parent, and `reproduced` is `true` when the case titled `[<name>]` fails at the parent and passes at the commit, `false` when it passes at the parent, and `not-run` otherwise, with the reason in `reproducedBecause` (`--no-reproduce` skips the run). `--from` names the commit that removed the defect. The harness `fix` skill tags its reproducing test and passes the fix commit with that test.
- d142ee3: `guren change:policy` now delivers cross-cutting lessons (RFC 0040 §11): a stable lesson that names `paths` and no entity is listed in the generated block of `REVIEW.md`, and written into a `lessons` rule for each installed agent (`.claude/rules/lessons.md`, `.agents/rules/lessons.md`, `.cursor/rules/lessons.mdc`, `.github/instructions/lessons.instructions.md`), scoped to the lessons' globs. The rule is removed once no such lesson stands, `--check` judges it with the block, and a file of that name `change:policy` did not write is refused.
- 131d9c9: Add `guren make:lesson` and the `lesson` document type (RFC 0040 §11). A lesson is a numbered file under `docs/lessons/` with one `rule:` line; it starts as a draft, and once a person merges it as `stable`, `guren context <Entity>` prints its rule under Lessons for each entity it names. `--from <commit|pr>` records where it came from, `--paths` the globs a lesson without an entity governs. `guren check --docs` fails a missing or over-long rule and an `enforcedBy: <file>#<name>` the file does not hold, and warns when the `review:` date has passed or a deprecated lesson names no `supersededBy`.
- c44ad80: `guren add ui` copies a `Pagination` component, and the default starter ships it. It renders a paginator's `links` as previous, page numbers and next with Inertia `<Link>`s: the current page carries `aria-current="page"`, a page with no URL is not a link, a single page renders nothing, and long runs collapse to the first page, the last page and `siblings` (default 1) pages around the current one. `make:feature`'s index page renders `<Pagination links={pagination.links} />` in place of its hand-written loop, which linked a page with no URL to `#` and listed every page. The Dev Center's component catalog shows it.
- d38f0c3: The agent harness keeps its review contract in one place (RFC 0040 §7): Claude Code's `code-review` agent and a new `.agents/skills/review-change` skill, which Codex, Cursor, Copilot and opencode read, render the same body. The contract gains one record line per finding (`Finding: <tag> <class> <disposition>`) and a `### Lessons to propose` section: a class of finding that recurs across rounds, or a finding the author declines with a reason, is listed as the `make:lesson` command to run. Run `bunx guren agent:sync` to install it.
- ca48f22: `guren add review` and `guren change:policy` now cover the Cursor target (RFC 0040 §7). For an app whose agent harness includes Cursor, `add review` writes `APPROVAL_POLICY.md`, which Cursor's PR Routing & Approval reads (approve only a pull request whose Change evidence reads `eligible for low`), and `change:policy` keeps `.cursor/BUGBOT.md`, which Bugbot includes on every review, with the same generated block as `REVIEW.md`; when the whole file, the team's rules included, would pass the 30,000 characters Bugbot reads, the block keeps what is always read by a person and points at `REVIEW.md` for the tables, and a file that passes even so is refused with neither file written. `--check` judges both files. `change:lane` reads any `BUGBOT.md`, `APPROVAL_POLICY.md` or `.cursor/approval-policies/` change as a gate input (`high`).
- cf18fad: `guren change:policy` now reads the application without its env files: the introspection child runs with `--no-env-file` and without every value the app's env files (or the start directory's) give a name, under any `NODE_ENV`, so the `REVIEW.md` block reads the same on a machine with a git-ignored `.env` and in CI. `guren change:evidence` runs `change:policy --check` where `REVIEW.md` exists and holds the change (`review-doc-stale`, `review-doc-unchecked`) while the block is stale or the check cannot read the application, without failing the workflow.
- 70370c0: Add `guren change:policy`, which keeps the generated block of `REVIEW.md` (RFC 0040): what `change:lane` always puts at `high`, the models with sensitive columns (and those the reader could not read), the routes that change data with their middleware, the sign-in they declare and the policies they name, and the routes agents can call on the surfaces they are exposed to, read from the application as registered. Text outside the `guren:review` markers is the author's and is kept. An application it cannot read writes nothing and exits 1, and `--check` writes nothing and exits 1 while the block is stale or the file is missing. `guren add review` now writes `REVIEW.md` when there is none and the application loads, and never replaces one that exists. `change:lane` reads any edit to `REVIEW.md` as `high`, its generated block included, since the reviewer reads the whole file.
- 421bd21: Add `guren.review.ts`, the review policy of RFC 0040, and the `@guren/cli/review` subpath with `defineReviewPolicy()`. `change:lane` and `change:evidence` read the policy at the merge base, so a pull request that edits it is judged by the policy it started from. `paths` puts a change touching a matching path at `high` or `medium`, and `facts` sets a fact's lane: any fact can be raised, and only a fact a plan could declare can be lowered, as far as a declaration would take it. Each fact the policy set is printed with `lowered by guren.review.ts` or `raised by guren.review.ts`, and `evidence.md` prints the approvals the floor would need. The file is read as data and never run: a value that is not written in place, a key it does not know or a lowering it does not allow makes the policy unreadable, and the change is then held at `high` with nothing applied. `guren add review` now writes a `guren.review.ts`. Three facts are split out so that lowering `file-added` or `schema-changed` reaches only what a plan could declare: a test added under an acceptance id an existing test carries is `acceptance-added`, an added file that is not source (a nested `tsconfig.json`, an `.npmrc`) is `non-source-added`, and a `db/schema.ts` edit that changes a function inside a table (`$defaultFn`, `$onUpdate`, the extra config) or anything beside the tables is also `source-edited`, as is a table change the reader does not follow. Existing source moved into `app/Policies/` is `source-renamed` rather than `policy-added`.
- 94514f8: `plan-implement` hands a plan's tests step to the `test-writer` agent where the harness has one (RFC 0040 §5, Open Question 9): once `plan:scaffold` has written the skeleton, the agent fills in the test bodies from the plan step alone, leaves them failing, and the session runs `plan:verify` itself. The `test-writer` agent gains the rules for that step. Run `bunx guren agent:sync` to install it.

### Patch Changes

- 8313498: The docs viewer's graph fills the window again: on a window taller than the graph's 3:2 ratio, the bottom of the graph was cut off.
- b561cf3: The `verify-in-browser` skill of the agent harness runs the app's browser tests in a section of their own, ahead of the recorded steps: `bun run test:browser`, and `bun run test:behaviours` when the app has `e2e.browser.config.ts`. They start their own instance, so an `inconclusive` result from `browser:doctor` no longer keeps an agent from running them. For behaviour specs the skill says to commit a recording that was made again, to report a failing test as a finding without editing a recording, a generated spec or the plan, and to leave the recordings a failed run changed uncommitted. Run `bunx guren agent:sync` to take it.
- Updated dependencies [721600b]
  - @guren/orm@2.16.2

## 2.36.4

### Patch Changes

- 13339a6: `guren make:view <path> --module <name>` now writes the page to `resources/js/pages/<name>/<path>.tsx`, where `make:feature --module` puts a module's pages and `make:controller --module` looks for them. The flag was accepted and ignored, so the page landed at `resources/js/pages/<path>.tsx`. The next step `make:controller --module` prints names the command with the flag.
- bb90613: `guren check` and `guren audit` no longer read `createHash(algo).update(data)`, `storage.disk().delete(path)`, `cache().store().delete(key)` or `new PostPolicy().delete(user, post)` as a record write. A chained `update()`, `delete()`, `forceDelete()` or (in an in-process agent's local tool) `create()` counts only when the chain starts at a model: a PascalCase name, a local the body binds off one without awaiting it (`const query = Post.newQuery()`), or the scope a `Post.transaction()` callback receives. `increment()` and `decrement()` follow the same rule. The annotation rules for agent routes (`readOnlyHint`, `destructiveHint: false`) and the local-tool listing read through it. A chain written with `?.` (`Post.where(…)?.update(…)`) is now counted.
- Updated dependencies [be6d386]
- Updated dependencies [4501ef4]
  - @guren/server@2.37.1
  - @guren/orm@2.16.1

## 2.36.3

### Patch Changes

- e612633: The agent harness skills `db-manage`, `dev-workflow`, `feature` and `scaffold` match what the CLI does today. `db-manage` resets a database with `guren db:reset --seed` (stopping and starting the container kept the data in its volume), no longer suggests the unsupported rollback, and leaves `--force` in production to the user. `feature` shows the route block `make:feature` prints (`/create`, the `auth` middleware, the destroy route) and no longer scaffolds a vitest test in a `bun test` app. `dev-workflow` names `guren gate` as the check before a commit. `scaffold` generates the companions a request needs without stopping to ask about each one. `guren agent:sync` brings the files to an existing app.
- 7f03edc: `guren make:controller` names the page its scaffolded `index()` renders and the `make:view` command that writes it, while no file provides that page. The generated controller refers to `pages.<name>.Index`, so the app did not typecheck until the page existed, and nothing said so. The path is the one codegen keys the page by: `userProfile/Index` for `make:controller user-profile`, and `billing/invoice/Index` for a controller in the `billing` module, which `make:view --module` does not write.
- 1a89a1b: Models and the query builder gain `increment()` and `decrement()`: `Post.increment({ id }, 'views')` and `Product.where({ id }).where('stock', '>=', 2).decrement('stock', 2)`. Each runs `column = column + amount` in one `UPDATE`, so concurrent requests lose no count, and resolves to the number of rows it changed on every dialect, which lets a condition act as a guard. The amount defaults to `1`; a `numeric` or `decimal` column also takes a decimal string such as `'10.50'`, which PostgreSQL and MySQL add exactly. A column that is not numeric is refused, as is a fractional amount on an integer column. Global scopes apply as they do to `update()`; `fillable`, mutators and hooks do not run. `@guren/core` re-exports the new `IncrementAmount` type, and a custom adapter supports the methods by implementing `incrementAdvanced`.

  `guren audit`, `guren check` and the plan impact scan read the two methods as writes of the column they name, and the agent harness reference lists them.

- a3a41f9: `TestApp` gains `head(path)`. A `HEAD` request (uptime monitors, link checkers) runs the GET route's action and drops the body, so a view counter or a last-seen stamp written there counted requests nobody saw, and a test had no way to send one short of calling `app.fetch()` by hand.

  The controllers guide and the agent harness's controller rule now say that a GET action also runs for `HEAD` and for an Inertia prefetch, and show the guard: `this.request.method === 'GET'` and no `Purpose: prefetch` header. The harness's review checklist asks for it, and the plan and impact scans read `http.head()` as a request to the GET route that answers it.

- Updated dependencies [1a89a1b]
  - @guren/orm@2.16.0

## 2.36.2

### Patch Changes

- 987d68f: The profile controller `guren make:auth` scaffolds checks the current password through the `web` guard by name. Unqualified, a request carrying `Authorization: Bearer` resolved the token guard, whose `validate()` throws, so a profile update over an API token failed with a 500. An address that differs from the stored one only in case is now treated as unchanged throughout `update()`, so it no longer clears the verified status or sends a verification mail. Apps scaffolded earlier are not modified.
- 152ca19: `plan:scaffold` writes generated code that a plan's names cannot break out of: a foreign key to a column whose name is no identifier is written as a quoted property access, and a page or column name holding a line terminator (including U+2028 and U+2029) stays inside the controller comment that names it.
- 9a079f0: The profile controller `make:auth` and the blog template generate logs the user in again only after a password change. `login()` binds the session to the password hash stored at that moment, so the unconditional call let a name-only update carry a session past a password reset that landed during the request.
- Updated dependencies [5e946a4]
- Updated dependencies [7f16867]
- Updated dependencies [9a079f0]
- Updated dependencies [9a079f0]
- Updated dependencies [c6080d0]
- Updated dependencies [c6080d0]
  - @guren/orm@2.15.1
  - @guren/server@2.37.0

## 2.36.1

### Patch Changes

- 70329c3: `.guren/channels.gen.ts` writes one pattern for a channel that an authorizer and an event's `broadcastOn()` name with different parameters, such as `counters.{id}` and `counters.{counterId}`; the authorizer's spelling is kept.
- 741623e: `guren check` no longer counts a commented-out call as wiring. A routes registrar whose only call in `routes/web.ts` is `// registerAdminRoutes(router)` (or sits in a string) is reported as unmounted, and a console command whose only mention in `registerMany([...])` is a comment as unregistered.
- 90d9da9: `guren deps:exposure` reads an app from the default `create-guren-app` scaffold as complete. The files the server entry (`src/main.ts`, `bin/serve.ts`) loads at boot, such as `src/app.ts`, the routes files, `config/` and middleware files, are attributed to every route instead of making their packages `unknown`. Middleware built inline in a routes file no longer leaves the graph partial once a server entry exists. Seeders, console commands and `resources/js/dev-entry.ts` are placed `build`, `resources/js/mcp-app.tsx` counts as a page entry, and Vite's output under `public/assets/` is no longer scanned. The same attribution reaches the routes `guren audit` lists under each advisory.
- d90c66d: The agent harness gains three skills. `deploy` covers `guren deploy`'s Docker, Fly.io and Railway recipes, the Vercel, Lambda and Cloudflare plugins, the production checklist (`NODE_ENV`, `APP_KEY`, `APP_URL`, migrations, shared session and cache stores, explicit providers, the hasher) and `guren doctor`'s deploy verdicts. `auth` takes an app from `guren add auth` or `make:auth --oauth` through guarded routes to a registered policy, `authorize()` with `[Model, record]`, `denyAsNotFound()` and tests for the owner and the denied user. `attachments` covers `guren add attachments`, `Attachable(...)` collections, `make:feature --attach`, delivery and the production disk, and the `attachments-*` check keys. Run `bunx guren agent:sync` to pick them up.
- 23f5f71: The agent harness covers the features of 2.36. Two skills join it: `dependencies` (adding, upgrading or removing a package and fixing an advisory with `guren deps:why`, `guren deps:exposure`, `guren audit`'s verified fixes, the `minimumReleaseAge` gate and `--deps-baseline`) and `live-updates` (a page that refreshes itself with `live()` props, from the socket route and `liveTransport()` to the `live-props:*` warnings). `agent-interface` explains `.agent({ ui })`, the `vite build --mode mcp-app` build, `mcpPlugin({ ui })` and the Dev Center preview at `/_guren/mcp-apps`; `ai-agent` says a `--chat` page needs `bun add @ai-sdk/react@^4`. The controllers rule names the `exposure-sensitive-column` finding and the default `guren.arch.ts` warning for `drizzle-orm` in a controller, and the UI rule the imports a page may not make. Run `bunx guren agent:sync` to pick them up.
- 53bf539: `guren check` reports an unpinned event once per action. Two `live()` props of one action listening for the same event used to give two `live-props:event-name` warnings with the same key.

## 2.36.0

### Minor Changes

- ddfb8dd: `make:ai-agent <Name> --chat` writes a chat page that streams the agent. Beside the agent it writes `<Name>ChatController` (`show()` renders the page with the stored history, `chat()` validates `ChatTurnSchema` and returns `stream()`), `routes/<name>-chat.ts` with `GET` and `POST /<name>/chat` (`<name>.chat`, `<name>.send`) behind sign-in, mounted in `routes/web.ts`, and `resources/js/pages/<name>/Chat.tsx`. The page renders `resources/js/components/ai/AgentChat.tsx`, which is copied into the app once and then left alone unless `--force`: streaming, with one icon button inside the message box that sends and then stops, a masked error, each tool call with its state, input and output, and the history restored after a reload, styled with Guren UI tokens and the `Alert` component (copied when missing). The command notes a missing `@ai-sdk/react` 4.x and a `config/ai.ts` with no `conversations`, and refuses `--output`, `--module` and an API-only app before writing anything.
- d61a95a: `guren audit` follows what each action sends in a response (RFC 0039 §7): the props of `this.inertia()`, the value of `this.json()`, and what a Resource's `toArray()` returns. A sensitive column reaching one, whether the model lists it in `hidden` or its name has `password`, `token`, `secret`, `hash`, `apiKey` or `otp` as a segment, is an `exposure-sensitive-column:<Model>.<column>:<file>:<where>` warning naming the action, its routes and whether their chains authorize. A whole record carries every column, `Model.serialize()` what `visible` and `hidden` leave, and `auth.user()` what the model provider leaves when introspection reports one. A value the audit cannot follow is listed as not read under `dataExposure`, never treated as safe. `// guren-audit-ignore` on the sending line accepts one.
- e672ae3: The Bun runtime check in `guren audit` reads GitHub's advisory database for the npm package `bun` beside `oven-sh/bun`'s repository advisories, joined by GHSA. The database has held an advisory the repository does not (GHSA-v9mx-4pqq-h232). When one source cannot be read, the check is `partial`, `deps:runtime-scan` warns, and `--deps-baseline` fails; `runtimeCheck.sources` names what was read. `guren doctor`'s `supply-chain-cooldown` also warns when an exact Bun version the app names is older than 1.3.0, the first release that reads `minimumReleaseAge`: older ones install past the gate without a word.
- e8ce28b: `guren deploy` now pins the Dockerfile's images to the Bun release running the command and to the digest of that tag's multi-platform image on Docker Hub, for example `oven/bun:1.4.4@sha256:…` and `oven/bun:1.4.4-slim@sha256:…`, instead of the floating `oven/bun:1` and `oven/bun:1-slim`. A rebuild gets the same runtime even after the tag is pushed again. When Docker Hub cannot be reached, the exact tag is written without a digest and the command warns; when Docker Hub has no image for the running release (a canary build, or one published moments ago), or the command does not run under Bun, it writes the floating tags and warns. Run `guren deploy --force` again after upgrading Bun to move the pin.
- a2d869f: `guren audit` now shows, under each dependency advisory, the installed versions inside its affected ranges and the routes that reach each one, read from the `guren deps:exposure` document (RFC 0039 §5). Advisories `bun audit` lists once per range are kept as one finding with every range (`advisory.ranges`), and the finding keys are unchanged. `--deps-baseline <file>` is for a scheduled run: it exits 1 on an advisory a previous `guren audit --json` report (or an array of keys) does not name, and on a dependency scan that did not complete. The dev MCP server gains `guren_get_dependency_exposure`, which takes an optional `package`.
- fa4a97a: `guren audit` proposes a fix for each dependency advisory and checks it (RFC 0039 §5). A package the app declares is updated to its lowest release outside the affected ranges; a package another dependency brings in is fixed by updating that dependency to the lowest release whose tree leaves the ranges, or by an override when none does. The audit applies the steps to a temporary copy of `package.json`, `bun.lock` and `bunfig.toml` and runs `bun install --lockfile-only` there: the fix is `verified` only when no version in range is left. A fixed version younger than the release-age gate becomes an exact `minimumReleaseAgeExcludes` step with its publish date. A fix it could not check stays `candidate` with the reason. `--no-fix` skips the search. Each `guren deps:exposure` entry now also carries `version`, `direct` and `paths`.
- 5f18136: `guren deps:exposure` shows which routes and files reach each installed package (RFC 0039 §4). It reads the app's runtime imports (type-only ones skipped, a literal `import.meta.glob()` and the scaffolded page resolver expanded), follows the app's own files from each Application Graph node, and joins those nodes to routes through `handles`, `renders` (for the action that renders the page), `binds`, `usesMiddleware`, `validates` and `authorizes`. A package the client or SSR entry reaches is attributed to every route that renders a page. A package is reached through the files importing it, or importing any package that depends on it, directly or not. A package an `@guren` package brings in carries `viaFramework` and, when nothing else in the app reaches it, is reported once as `framework` rather than spread over every route. A served file no graph node reaches, a bare name no installed package answers, a glob that matches nothing and an import of a file outside the scan make the result `unknown` with a coverage reason rather than `none-found`. Each entry says where its importers run (server, client, ssr, build, test) and whether the routes it reaches require a signed-in user; `none-found` and `unknown` tell a package nothing reaches from one a reader could not see. `--package <name>` narrows the output, `--json` prints the versioned document with coverage per reader and a snapshot fingerprinted before and after collection, and the command exits 1 while a reader is incomplete or a file changed during the run.
- dffadef: `guren audit` checks the Bun versions an app runs on against the advisories in the `oven-sh/bun` repository, which `bun audit` does not read. It matches the running Bun, `engines.bun`, `packageManager` and the `oven/bun` images in the root Dockerfiles. A version inside an advisory's range is a `deps:runtime:<GHSA>` finding naming the patched release, an image without an exact version and a digest is a `deps:runtime-unpinned` warning, and a request that fails is `deps:runtime-scan` rather than a clean result. `--deps-baseline` counts these advisories and fails when the check could not run. `guren deps:exposure` lists the same versions under `runtime`. Set `GITHUB_TOKEN` in CI to lift GitHub's 60-requests-an-hour limit.
- f3485dd: `guren audit` and `guren deps:exposure` end with "What these results rest on without checking" (RFC 0039 §9): the source of Bun's own advisories and any version that names no exact release, the packages no app import reaches except through `@guren` packages, each reader that stopped short in the run and each graph entry left unresolved, the response values the column rule could not follow, each fix left as `candidate`, and the lockfile's integrity hashes, which Bun checks at install. The section is built from what the run read, so a check it skipped is said to be missing. `--json` carries the entries under `trustBoundary` in both reports, and the `guren_get_dependency_exposure` MCP tool returns them with the document.
- 79c8401: `guren deps:why <name>` reads the app's `bun.lock` and prints every installed version of a package, the path each direct dependency brings it in by, and whether `bun install --production` installs it. An app inside a monorepo is read as its workspace in the nearest `bun.lock` above it. `--json` prints the matching entries with the lockfile's coverage; the command exits 1 when the app does not have the package, or when the lockfile is binary, missing, or cannot be read in full. This is the dependency tree RFC 0039 §3 describes, which later milestones join to routes and advisories.
- 67ac118: The Dev Center gains an MCP Apps preview at `/_guren/mcp-apps` (RFC 0038 §8). Paste a token from `guren token:issue`, and the page lists the tools whose `.agent({ ui })` view the token can see, calls one through the app's own App MCP endpoint, and renders its view the way a web host does: through a sandbox proxy on another origin, under the view's declared CSP, with every message between the host and the view listed beside it. The token stays in the page's memory and goes only to the endpoint on the page's origin.

  The proxy is served at `/_guren/mcp-apps/sandbox` on `127.0.0.1` for a Dev Center opened on `localhost` at the same port, and refuses every other host, so the two can never share an origin; on any other host the page says to open it on `localhost`. A link the view asks to open and a message it drafts for the conversation are listed, never opened or sent. `@guren/server` mounts both paths behind the Dev MCP endpoint's guard; an older `@guren/cli` answers them 404. That second origin is the app's own, so the proxy isolates a view from the Dev Center page and its token, not from the app, and drops this machine's hosts (`localhost`, `127.x`, `0.0.0.0`) from the view's declared CSP: a view that only works by calling the dev server would fail in a real host.

- b67954f: `guren doctor` gains a `supply-chain-cooldown` check for the release-age gate in `bunfig.toml`. It warns when the file sets no `minimumReleaseAge` (so an install takes package versions published moments ago), or when `minimumReleaseAgeExcludes` leaves out a `@guren` package the app declares or has installed (so installing a release of it younger than the gate fails). `minimumReleaseAge = 0` passes as the author's choice. `guren upgrade` applies the fix: it writes the block a scaffolded app ships when there is no `bunfig.toml` or no `[install]` table, and adds the missing names to a list written one entry per line. An `[install]` table it did not write, or a list in another shape, is left to the author, and doctor prints the line to add.
- 862fe16: `guren check` reports on `live()` props (RFC 0037), with advisory warnings that `--ci` and `guren gate` do not count, once a controller imports `live` from `@guren/core`:

  - `live-props:socket-route`: no file mounts `broadcast.webSocketMiddleware()`, so the browser transport has nothing to connect to.
  - `live-props:event-name:…`: an event a live prop listens for has no `broadcastAs()` and no `static eventName`, so its wire name is a class name a bundle can rename.
  - `live-props:outermost:…`: `live()` is inside `always()` or a deferred callback.
  - `live-props:unverifiable:…`: the events cannot be read (options that are not literal, an event not written as `new SomeEvent(…)` of a class under `app/`, or a base class the check cannot read), reported rather than passed.

  Event classes are read as `broadcastNameOf()` reads them at runtime: `broadcastAs()`, then an instance `eventName` (inherited from a base class the app declares too), then an own static `eventName`. A field with no value, `undefined` or `null` pins nothing. A class is found through the import of the file that constructs or extends it, and one imported from a package is never matched to an app class of the same name. A member that returns from more than one place is not read.

  `.guren/channels.gen.ts` now lists the events an app sends through `broadcastEvent(new SomeEvent(…))`, read from the class the call's import names (an aliased import included): the channels `broadcastOn()` returns (a template's `${this.id}` as `{id}`), the name `broadcastAs()` or a `static eventName` gives, and the payload type of the object `broadcastWith()` returns.

- 5949b76: MCP Apps, the server half (RFC 0038 Phase 1). A route can name the Inertia page an MCP Apps host should render its tool result with: `.agent({ ui: pages.posts.Show })`, or `.agent({ ui: { visibility: ['app'] } })` for a write only a view calls. `deriveAgentTools()` carries it as `DerivedAgentTool.ui`, and leaves out a tool whose `ui` is malformed rather than dropping `ui`, which would show an app-only tool to the model. `.guren/agents.gen.ts` renders `ui` and, when some tool names a page, `agentUiPages`.

  `@guren/plugin-mcp` takes the built pages as a module (`mcpPlugin({ ui: { pages: () => import('@/.guren/mcp-app/index.gen') } })`, the build itself lands in Phase 2) and, when a tool declares `ui`, advertises `resources` and the `io.modelcontextprotocol/ui` extension, writes `_meta.ui` on the tool in `tools/list`, and serves `ui://<server>/pages/<page>?v=<hash>` and a per-caller bridge catalogue through `resources/list` and `resources/read`, filtered like `tools/list`. A page with no build loses its URI and keeps its visibility. Every route tool's result now carries `_meta["dev.guren/response"]` (`executed`, `denied` with the approval request, or `failed`), and a `ui` tool's Inertia result `_meta["dev.guren/inertia-page"]`.

  An App MCP tool call now carries only the shared Inertia props named in `mcpPlugin({ ui: { sharedProps: [...] } })`, default none, in its text as in a view: `auth.user`, flash messages and the translation catalogue no longer reach the model unless the app lists them. An app that relied on one in a tool's text lists it there. The allowlist travels as `AgentInvocationOptions.sharedProps` on the exact request the agent pipeline dispatches, so browser requests, `TestApp.agent()` and `guren tool:call` are unchanged, and with the default empty list no `share()` resolver runs for the call.

  `guren check` adds `agent-route-ui-page` and `agent-route-ui-shape` (fail), `agent-route-ui-output` (fail, `ui.page` with an `output` schema), and `agent-route-ui-renders`, `agent-route-ui-deferred`, `agent-route-ui-visibility` and `agent-route-ui-pages-module` (warn).

- bd53693: Approving a plan now settles, once, the elements no behaviour can reach: commands, added or altered side effects, and altered columns. `plan:render` pins them to the page as an advisory **Completes without a behaviour** warning (the Dev Center's review serves that page, and its approve check lists them too), and `plan:approve` prints them, `--dry-run` included, and records them in the approval entry as `acceptedWithoutBehaviour`, outside the plan hash. Where only a behaviour could otherwise have lifted such an element, it is lifted once its step has a verified run that still holds and it is at its completion state: `plan:status` reports it in the new `accepted` state (an altered column whose change its properties show still reads `verified`), and `plan:close` and `plan:next` count it as complete, so these elements no longer need a `plan:waive` each before a plan closes. Nothing changes about what counts as `verified`, and an accepted element that is below its completion state, or whose fingerprinted files changed, is held exactly as before. The acceptance belongs to the approved hash: a revision accepts again at its own approval. A plan approved before this release gets the acceptance by running `plan:approve` on it again, which records it in the existing entry. `plan:close` lists accepted elements under the plan document's Decisions and in its `--json` report (`accepted`), and offers no `make:adr` for them.
- eeb1ce9: A plan's acceptance behaviour can carry `"alreadyHolds": true` for a behaviour that holds before the plan's work, such as a guest already sent to sign in on a route that exists. The `tests` step's `tests:fail` no longer asks such a behaviour to fail first, and the step that runs the tests still needs it to pass. `plan:render` now warns before approval, on its page and so in the Dev Center review, about a behaviour whose test may pass before its implementation, on a route that exists already or that an earlier task mounts, which `plan:scaffold` listed only after approval, and about a mark on a behaviour that cannot hold yet: its route answers nothing, an earlier task of the plan adds it, or the plan puts authentication on a route that applies none now. The plan page shows the mark, `plan:next` lists it, and the producer prompt asks for an `unauthenticated` behaviour only on a route the plan adds or alters. A plan without the field keeps its hash, so approved plans stay approved. Run `bunx guren agent:sync` to pick up the updated `plan-implement` skill.
- ff9614c: `plan:render` and `plan:approve` now fail a plan whose `commands` run a generator for an element the plan itself adds or renames where running it first breaks a later step (`plan:command-target`). The commands run first, so `make:model`, `make:feature`, `make:policy` and the like for an element `plan:scaffold` writes left that step refusing a target that already existed, a blueprint such as `add session` or `add attachments` declared an added model's table before the data step did (`add session` with a migration too), and `make:factory` or `make:resource` for an added model failed the commands step's typecheck on a model not written yet. A stub no scaffold writes and nothing imports still passes. The finding names the element and the step that writes it. The `guren plan --print-prompt` prompt now says `commands` are for what the plan does not declare. A plan approved with such a command fails `plan:render` until the command is revised out.
- 7d2b560: `guren tool:list` and `guren tool:inspect` show a route's MCP Apps declaration (`.agent({ ui })`). The table gains a `UI` column with the page an MCP Apps host renders, marked `app only` for a tool the model never sees. `tool:inspect` prints a `UI:` line with the page and the audiences, and its Output section names the page the result renders as instead of reporting no output schema.

### Patch Changes

- 6bf5553: A chat page can now restore its messages after a reload. `ai.agent(Agent).as(user).history(id)` reads a stored conversation under the same owner and `agentName` checks as `continue()` and returns it as `useChat` messages, or `null` for an unknown id, another user's conversation and another agent's alike. Pass the result and the id in the page props and give them to `useChat({ id, messages })`; the next turn still sends only `{ conversation, message }`. `toUIMessages()` is the conversion on its own: one assistant message per turn with a `step-start` per model call, and each tool call as a `tool-<name>` part in its final state. `UIMessage` is re-exported from `@guren/plugin-ai` and `@guren/plugin-ai/client`.

  `BoundAgent` gains the `history()` member, so a hand-written `BoundAgent` must add it. `fakeAi()` in `@guren/testing` forwards it; an older `@guren/testing` paired with this release leaves `history()` off the agents it records.

  The harness's `ai-agent` skill says how a chat page restores its history.

- 9c5a023: `guren codegen` writes an empty `.guren/mcp-app/index.gen.ts` when a route declares `.agent({ ui })` and no MCP App build has written one yet, so `mcpPlugin({ ui: { pages: () => import('@/.guren/mcp-app/index.gen') } })` typechecks and boots on a fresh clone. The plugin then lists each page with no build behind it until `vite build --mode mcp-app` replaces the file; a file already there is never touched.
- 4687357: The docs viewer keeps mermaid 11's diagram layout and look when the app installs mermaid 12. Mermaid 12 lays out flowchart, class, state and ER diagrams with ELK and draws them in its `neo` look by default; the viewer now passes `layout: 'dagre'` and `look: 'classic'` to `mermaid.initialize()`, keys mermaid 11 reads as well.
- 7564659: The Claude Code edit hook (`.claude/hooks/check-after-edit.ts`) no longer reports its `guren check` and oxlint findings as a blocking hook error. It exits 0 and hands them to the agent as `additionalContext` beside the edit's result, since a change that spans several files passes through states the checks flag; the `Stop` hook's `guren gate` still blocks. It also skips a file git ignores. Run `bunx guren agent:sync` to pick it up.
- 557982b: Add `live()`, the server half of Inertia's live props (RFC 0037). `live(value, { on: new OrderUpdated(order.id) })` wraps any other prop input (`live(defer(…))`, `live(always(…))`) and the page object gains `liveProps`, the channel and event listeners Inertia 3.11 subscribes to: every live prop on a full visit, deferred ones included, and the props a partial reload resolves. A page with no live prop sends the payload it sent before. `live()` must be the outermost helper: `always(live(…))` and a deferred or lazy value that resolves to a live prop throw, and `this.inertia()` refuses them as prop inputs.

  `BroadcastManager.broadcastEvent(event)` sends a `BroadcastableEvent` on every channel `broadcastOn()` names, as `broadcastAs()`, else its `eventName`. `broadcastNameOf()` and `broadcastChannelsOf()` are that reading, which `live()` uses too, so a live prop listens for the name the event is sent under.

  `ResolvedInertiaProp` now resolves through `always()`, so `always(defer(() => 1))` and `always(() => 1)` are typed as `number`, and `InertiaPropInput` accepts them.

  `@guren/testing`'s controller module mock now exports `always`, `defer` and `live`, so a controller using them loads under the mock. `guren check`'s deferred-props warning sees a `defer()` inside `live()`.

  The client transport is not part of this release.

- ff9614c: The agent harness no longer sends a session nobody approves from into the plan loop. The `plan-write` skill now checks first whether a person will approve the plan before it is built; in a headless `claude -p` run, a scheduled job, or a request that says nobody will review, it writes no plan for a requested change and builds the change directly with the ordinary workflow. A request for the plan itself still gets one, and `plan-implement` reports an unapproved plan and stops rather than building it. It still never runs `plan:approve`. Run `bunx guren agent:sync` to pick up the skill.
- ed4df27: `guren browser:serve --port <n>` starts the app with `GUREN_VITE_PORT=<n+1>` unless the variable is already set, so its Vite dev server no longer lands on the 5173 a running `guren dev` holds. It needs an `@guren/server` that reads `GUREN_VITE_PORT`; an older one ignores it and starts Vite where it did before.
- Updated dependencies [c28d3d1]
- Updated dependencies [16ba145]
- Updated dependencies [67ac118]
- Updated dependencies [6c77345]
- Updated dependencies [557982b]
- Updated dependencies [5949b76]
- Updated dependencies [3796cd7]
- Updated dependencies [ed4df27]
  - @guren/server@2.36.0

## 2.35.1

### Patch Changes

- 5df1eec: Three generator defaults no longer let through what the plan or the scaffold did not ask for.

  - `plan:scaffold` writes `.min(1)` on a required `string` or `text` validator field that plans no `min` and no format, so an empty value (the `""` an empty form field sends) gets a 422 instead of being saved into a required column. The bound refuses the empty string only: a value of spaces or line breaks still passes, so a field that must hold visible text needs that rule stated in the plan, and a planned `min 0` keeps the empty string. Query and params validators get the same bound, since a GET form sends an empty field as `""` too. `plan:status` still reads every scaffolded field as matching its plan.
  - `plan:scaffold` writes a model the plan gives `fillable: []` as `defineModel(table, { fillable: [] })`. It used to drop the empty list, which left the model with no allowlist at all: `create(data)` accepted every key, and `create(data, { set })` refused every `set` with `no-fillable`. The model now refuses every key in `data` and takes the server's columns through `set`, as the plan states, and the controller stub's comment names every column the server has to write rather than only the foreign keys: through `set`, or through `forceCreate()` when a key the database does not fill is named `id`, which `create()` takes from neither its data nor `set`. `make:model`, which is given no `fillable`, writes `defineModel(table)` as before.
  - `make:policy` (and `make:feature --policy`) writes `viewAny` and `view` as `return user !== null` instead of `return true`, so a guest no longer passes a `view` check on every record. The comments above them say how to open each to guests or narrow `view` to the owner. The controller `make:feature` writes asks only `create`, `update` and `delete`, so `--public` behaves as before. An existing policy file is not rewritten.

- d629100: The agent harness `guren agent:init` installs now describes what an app can reach. The controllers rule says which Inertia props are shared (flashed `errors`, `_i18n` unless `i18n.share` is `false`, and anything else only through a registered resolver, such as the auth scaffold's `AuthProvider` sharing `auth.user`) instead of claiming a fresh app shares none, and says a provider that only registers a policy in `boot()` still declares `register(): void {}`, since `ServiceProvider` leaves it abstract and a boot-only provider did not compile. The API digest `guren context` prints, the `guren guidelines` policy line and the `make:feature --policy` next step say the same. The `guren-api` skill points each subsystem at its guide on guren.dev and the installed declarations rather than at framework source paths no app has, with short signatures for jobs, mail and events. New entries cover `useRouteForm()` with route `params` and a shared form typed as `RouteForm<…>`, `Model.inTransaction(trx)` beside `transaction()`, `authorize(ability, [Model, context])` with a plain object, async policy abilities and `denyAsNotFound()` (and the wider return type the `: boolean` stubs need), and reading what a faked mail sent with `sent()` / `sentTo()`. The testing rule no longer assumes every app's `User` model hashes `password`. Run `bunx guren agent:sync` to pick them up.
- 57053d1: `make:view` no longer writes a page that redeclares an import when the page is named `Head` or `FC`: the colliding import takes an alias (`Head as InertiaHead`, `FC as ReactFC`).
- fe4ecdc: Every scaffolded page now sets its document title with Inertia's `<Head>`. The dashboard `make:auth` writes and the blog blueprint ships, the admin blueprint's dashboard, the Index, Show, New and Edit pages `make:feature` writes, and the page `make:view` writes rendered none, so after an Inertia visit to one of them the document had no title of its own and axe reported `document-title`. The `make:feature` pages are titled after the resource (`Posts`, `Post`, `New Post`, `Edit Post`), a `make:view` page after its component, and the dashboards `Dashboard` and `Admin dashboard`. Pages already in an app are not rewritten.
- a2dabf2: `guren add storage` (and `guren add attachments`, when it installs storage first) adds `storage/app/` and `public/storage` to `.gitignore`, creating the file when the app has none. The `local` disk writes uploads under `./storage/app` and nothing ignored it, so `git add -A` committed private uploads; `public/storage` is the `public` disk's root and the link `guren storage:link` creates. A line already in `.gitignore` is not added again.
- c44818b: The Dev Center's component catalog no longer reloads, or throws `Invalid hook call` in Field, the first time it opens on a fresh Vite cache. `routeTypesPlugin()` now adds to `optimizeDeps.include` the packages the preview's entry and client import (`react`, `react-dom/client`, `@inertiajs/react`) and every package the copies under `resources/js/components/ui/` import at startup (Field's `@guren/inertia-client/forms`, or whatever an edited copy adds). Before, Vite crawled only the app's entry, found the preview's packages while serving it, and re-bundled and reloaded on each; a copy loaded in between could take React from the newer bundle while the renderer held the older one. `optimizeDeps.entries` is left alone, so Vite still crawls the app's entry.
- fe4ecdc: A link inside a sentence is underlined. The harness rule `ui.md` now lists two text link styles: a link on its own (a nav item, "Back", "Edit") keeps `text-g-accent-text transition hover:underline`, and a link inside a sentence uses `text-g-accent-text underline underline-offset-2 transition hover:no-underline`, the string `make:auth` already writes, because color alone does not tell it apart from the words around it (axe's `link-in-text-block`). Run `bunx guren agent:sync` to pick up the rule. The blog blueprint's sign-in and sign-up pages, whose "Sign up" and "Sign in" links sat inside a sentence in color alone, now use the underlined style.
- Updated dependencies [a2dabf2]
- Updated dependencies [fe4ecdc]
- Updated dependencies [fe4ecdc]
- Updated dependencies [a2dabf2]
- Updated dependencies [a2dabf2]
  - @guren/server@2.35.0

## 2.35.0

### Minor Changes

- 434698d: Seeding on boot is now allowed by name. The scaffolded `config/database.ts` passes `seedOnBoot: process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'` instead of `process.env.NODE_ENV !== 'production'`, so a server started without `NODE_ENV` (a forgotten variable, a platform that sets none) no longer runs every seeder, demo accounts included. The `dev:server` script sets `NODE_ENV=development`, so `bun run dev` keeps seeding, and `bun test` sets `test` itself. `guren dev` sets `NODE_ENV=development` when it is unset.

  A new `seed-on-boot` doctor check warns when `seedOnBoot` in `config/database.ts` still compares `process.env.NODE_ENV !== 'production'`, alone or inside a logical expression, and says what to edit: replace the comparison with `(process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')` and start `bin/serve.ts` under `NODE_ENV=development` in the dev script. Nothing rewrites an installed app. The `guren add browser-tests` warning and the `guren doctor --next` database migration hint spell the new expression.

### Patch Changes

- 51c16be: A token whose abilities are all `tool:` / `tools:` scopes no longer authenticates ordinary routes. Such a token, the kind `guren token:issue --tools` mints for MCP clients, used to pass the token guard `useTokens()` registers and `createBearerTokenMiddleware` on every route, where no tool scope is checked, so a token issued for a few read tools could delete records. It now authenticates only the tool calls the agent pipeline dispatches after judging its scopes, and requests to an endpoint declared with the new `Application.declareAgentEndpoint(path)`, which plugin-mcp calls for its own endpoint since it judges the scopes itself (so app-wide authentication middleware in front of it still lets an MCP client through); a token that also carries an ordinary ability, or `['*']`, is unchanged. In tests, call an agent tool as a user with `app.agent().call(name, args, { as: user })`; a tools-only bearer set through `withHeaders()` on that bridge is now refused like any direct request. `guren tool:dev` now reports a missing endpoint from those declared paths. Upgrade `@guren/plugin-mcp` together with `@guren/server`: an older plugin declares no endpoint, so its MCP clients are refused by app-wide authentication middleware.
- d3452e3: Generated and scaffolded forms render `method="post"` and an `action` naming their route. A form submitted before React hydrated (common in dev while Vite optimizes dependencies) was a native GET, which put every named field in the URL, the password on the sign-in page included, and so in access logs and browser history. That early submit is now a plain POST: the server still refuses it, since it carries no CSRF token (and a PUT or PATCH route has no POST to answer it), but the fields stay out of the URL. This covers the sign-in, registration, password reset, email verification and profile pages `guren add auth` writes, the New and Edit pages `make:feature` writes, and the same pages in the `blog` starter. Once hydrated, the page submits with the route's own method as before.
- 1cf1761: `this.authorize('create', [Post])`, and the same one-element array given to `this.can()`, `gate.allows()`, `denies()`, `authorize()` and `inspect()`, resolves `Post`'s policy and asks its record-less ability, as `this.authorize('create', Post)` does. It used to find no policy and answer 403. Any other array that names no policy (`[]`, `[record]`, three elements, a list of records) now throws an `Error` naming the accepted forms when no gate is defined for the ability, instead of denying; a gate defined for the ability still receives the array. `guren audit`'s policy suggestion for a mutating route also names the bare-class form for an ability with no record.
- fcc2972: Text inputs, textareas and selects now show a focus ring. Under Tailwind v4, `outline-none` sets the outline style to `none` and `focus:outline-2` only sets the width, so a focused field had no outline, and `focus:border-transparent` hid its border as well. The `Input`, `Textarea` and `Select` components (now v2) and the `ui.md` harness rule use `focus:outline-solid focus:outline-2 focus:-outline-offset-1 focus:outline-g-accent` and keep the border, and the blog starter's post forms use the components instead of a copied class string. `guren upgrade` updates unedited copies of the three components and the token block only: pages generated before this release (`make:auth` and `make:feature` output, the blog starter's pages) still carry `focus:border-transparent focus:outline-2`, so replace it there with `focus:outline-solid focus:outline-2`.

  `--g-muted` now meets WCAG AA for text: `#6b7280` in light mode (4.67:1 on `--g-raised`, was 2.46:1) and `#8d89a7` in dark mode (4.52:1 on `--g-raised`, was 2.94:1). Dark `--g-text-2` moves to `#aeabc9` so secondary text stays distinct from muted text (1.51:1 apart, as light mode's 1.56:1). The docs viewer, Dev Center, plan page and the error and debug pages carry the same values.

- 7f7b92d: The agent harness documents what agents kept looking up in `node_modules`: `assertInertia` needs `http.json()`, faking mail and queues on the app's container, registering a policy in a provider's `boot()` and the bare-class form for abilities with no record (`this.authorize('create', Post)`), and, in the `guren plan` prompt, that a view or model reference is an element id rather than a page path or class name. The feature skill mentions prototype mode. Doc pointers in the harness and in `guren context` now go to `https://guren.dev/docs/guides/<slug>` instead of files in the framework repository, and the scheduling hint printed by `guren add` no longer links to a 404.
- c87e60d: The bound-parameter redaction `@guren/server` applies to the errors it renders and logs is published to the framework's own packages as `@guren/server/internal/redact-query-params` (re-exported as `@guren/core/internal/redact-query-params`). Through it, an agent whose conversation turn fails to store, an eval case whose setup or teardown throws, a console command that fails, and a `guren` command that fails on a query no longer print the bound values of that query.
- Updated dependencies [51c16be]
- Updated dependencies [1cf1761]
- Updated dependencies [1cf1761]
- Updated dependencies [fcc2972]
- Updated dependencies [c87e60d]
- Updated dependencies [c87e60d]
  - @guren/server@2.34.0

## 2.34.0

### Minor Changes

- ff6cb60: The Dev Center gains a component catalog at `/_guren/ui` (RFC 0036 Future Work). It lists the components `guren add ui` copies into `resources/js/components/ui/` and says whether each copy matches the template the installed CLI ships, is an unedited copy of an earlier release, has been edited, or is missing, judged by the same template hashes `guren upgrade` and the `guren-ui-components` doctor check use. Below the list it frames a preview the app's Vite dev server serves at `/__guren/ui-catalog`, through `routeTypesPlugin()` from `@guren/cli/vite`, which renders every copy with the app's own Tailwind build and stylesheet in each variant and state the shipped props allow. The server mounts `/_guren/ui` and `/_guren/ui.json` behind the same `GUREN_MCP=1` opt-in and loopback guard as the rest of the Dev Center.

### Patch Changes

- Updated dependencies [ff6cb60]
  - @guren/server@2.33.0

## 2.33.0

### Minor Changes

- 796b05c: Add accessibility checks to the generated browser specs (RFC 0033 §12.2). `guren add browser-tests` now installs `@axe-core/playwright` beside `@playwright/test` and writes `tests/browser/a11y.ts`, where an app disables rules or excludes selectors. Once both are present, `guren browser:map` keeps `tests/browser/generated/a11y.browser.ts`, which has one test per landmark and plan view and fails on any WCAG 2.0 to 2.2 A or AA violation, with axe's violations and undecided results attached to the report. An app that already ran the blueprint runs it again to add them.
- 9df4186: `guren add browser-tests` pins the browser run to the app's default locale (RFC 0036 §5). The Playwright config sets `locale` to the default read from `createApp({ i18n })` (`en`, with a warning, when it cannot read one), the setup project clears the `locale` cookie before saving the signed-in session, and the plan specs `guren browser:map` writes check that the page's `_i18n.locale` equals `_i18n.fallbackLocale` before asserting labels.

  The config and `tests/browser/auth.setup.ts` are written once, so an app that already ran the command gets only the spec check. To pin it too, add `const LOCALE = '<default>'` and `locale: LOCALE` under `use` in `playwright.browser.config.ts`, and, before `storageState()` in `auth.setup.ts`, clear the context's cookies and add back every one but `locale` (the shipped template shows how), or rerun the command with `--force`, which also rewrites `tests/browser/support.ts` and `tests/browser/a11y.ts`.

- 894f722: `guren codegen` writes `.guren/forms.gen.ts` (RFC 0036 §2.1): one form contract per named POST, PUT, PATCH or DELETE route whose body schema is an object (the methods an Inertia form submits with), carrying each key's type, requiredness, nullability, format and the constraints with an HTML counterpart, typed against the route's `ApiRoutes` body. It is written only for an app that depends on `@guren/inertia-client` and whose installed copy exports `./forms`; otherwise codegen removes a stale file and prints the `bun add @guren/inertia-client@latest` line. Two route names that camel-case to the same identifier fail codegen with both names. `guren check` compares the file with what codegen would write and suggests `guren codegen` on a difference, and the dev MCP server's codegen tool writes it too.
- 7f072ea: Check the person's plan decisions from the Dev Center (RFC 0030 §8). On the plan page, a draft or an edited plan gets **Check plan:approve**, a plan with every step verified gets **Check plan:close**, and a stalled step gets **Waive an element**. Each check runs the command with `--dry-run` in a separate process under `GUREN_PLAN_DRY_RUN=1` and shows whether the command would go through, or the refusal it would print. Then it offers the command to copy into your terminal, with a waiver's reason quoted for the shell in the page. The page never runs the command. `plan:approve` and `plan:waive` gain `--dry-run`, which runs every refusal and writes nothing; a dry `plan:waive` needs no `--reason`.
- 868bb56: Review a plan in the Dev Center. **Review this plan** on `/_guren/plans/<slug>` opens `/_guren/plans/<slug>/review`, the page `plan:render` wrote, served so each verdict, comment and answer is saved to `.guren/plans/<slug>.feedback.json` (stamped with the plan's digest) as it is made, and loaded again on the next visit. `plan:revise` applies that file when `--feedback` is omitted, only while it names the plan as it stands, `guren_get_plans` and the Dev Center report it, and the `plan-write` skill reads the comments from it, so the person no longer pastes the page's JSON. The server mounts the review behind `GUREN_MCP=1` and the loopback guard; `/_guren/plans/<slug>/feedback` is the Dev Center's one write route, exempt from the CSRF token on the MCP endpoint's terms, and the CLI checks its `Origin`, schema and plan digest. Approval stays `plan:approve`.
- f54ef9b: The Dev Center at `/_guren` opens on the open implementation plans, those waiting on a person first (a draft to approve, a plan edited after approval, a stalled step, a plan ready to close), and `/_guren/plans/<slug>` shows one plan's steps with their last `plan:verify` outcome, the marked step, waivers and the commands that come next. `plan:next` and `plan:verify` print that path (and carry it as `devCenter` in `--json`), `guren_get_plans` gives each plan its `slug`, and the plan skills tell agents to hand it to the person at each decision. The server mounts `/_guren/plans.json` and `/_guren/plans/:slug` behind the same `GUREN_MCP=1` opt-in and loopback guard as the rest of the Dev Center.
- 868bb56: Show each step's evidence on the Dev Center plan page. Every step on `/_guren/plans/<slug>` opens an **Evidence** section with the retained runtime errors on the plan routes the step touches (matched by method and path, read from the plan, never the application), its last `plan:verify` record's fingerprinted files and `work`, and the `guren browser:record` steps under `.guren/browser/` recorded for its acceptance ids or for a feature it renders, with their result, error window and screenshots. The data comes from the new read-only `/_guren/plans/<slug>/evidence`; screenshots are served from `/_guren/browser/<run>/screenshots/<sha256>`, found among the runs `.guren/browser/` lists and the digests their `run.json` records, and only while the file still has that digest. The server mounts both behind `GUREN_MCP=1` and the loopback guard. The page reads once on open and on **Refresh plan**, and runs no command.
- 95ba9fb: `guren add ui` copies a `Field` component (RFC 0036 §2.3), and the default starter ships it. `Field` renders one form key from `useField()` with the copied `Label`, `Input`, `Textarea`, `Select` and `Checkbox`, all of which `add ui` and the generators now write along with it. `make:feature`'s New and Edit pages bind `useRouteForm()` to the route's contract from `.guren/forms.gen.ts` and render each field as `<Field form={form} name="…" />`, so labels read as words ("Starts at") and each control carries the `required`, length and range limits its validator declares. A nullable column starts at `null`. `make:feature` and `add ui field` refuse, before writing, when the installed `@guren/inertia-client` predates the `forms` subpath. `@guren/inertia-client/forms` exports `FieldForm`, the form type `useField()` accepts.
- 7e3c02b: Add `guren add ui`, which copies token-styled React components into `resources/js/components/ui/`: `Button` (with `buttonClass()` for a link styled as a button), `Label`, `Input`, `Textarea`, `Select`, `Checkbox`, `Card` and `Alert`. The app owns the copies, so a design change edits one file instead of every page. A re-run writes only the missing components; `--diff` prints a copy against the current template and `--force` replaces it.

  `make:feature` and `make:auth` now render their pages with these components and copy any the app lacks, never touching one it has. The wiring is unchanged (`useForm`, the `useId()` field ids, the raw field name as label). New apps from `create-guren-app` ship the components, and the default home page and the blog template's auth and profile pages use them.

  A new `guren-ui-components` doctor check reports a copy that an earlier release wrote and `guren upgrade` replaces it with the current template. A copy that matches no released template (edited, or reformatted) is reported with the `guren add ui <name> --diff` command and left alone.

- abfa7a2: `guren upgrade` now keeps the Guren UI tokens in `resources/css/guren.css` current. The sheet's framework-owned part sits between `/* guren:tokens begin … */` and `/* guren:tokens end */` markers, and a new `guren-ui-tokens` doctor check reports when that block differs from the sheet the CLI ships; `guren upgrade` replaces a block some release shipped and keeps every line outside it. A block no release shipped (edited, or written by a newer Guren than the installed CLI) is reported and left alone. A sheet with no markers is replaced only when it is byte-identical to one an earlier release wrote; an edited one is left alone, and doctor prints how to move its edits after the end marker. Broken markers (an open with no close, a close with no open, two blocks) are reported and nothing is written. New apps and `make:auth` / `make:feature` write the marked sheet.
- 8740dda: `make:auth` binds each validator it writes to its route as the body schema: login, register, forgot password, reset password and profile. The router validates the body after the route's guard and throttle, and the actions read it with `this.validated()`. Checks that need the database or the session stay in the action, so wrong credentials still report under `message`.

  The auth pages `make:auth` writes, and the blog template's sign-in, sign-up and profile pages, use the copied `Field`, `Button` and `Alert` components with `useRouteForm()` and the contracts in `.guren/forms.gen.ts`. `make:auth` refuses to write them into an app whose installed `@guren/inertia-client` lacks `./forms`.

  The `remember` field of `LoginSchema` and the password fields of `ProfileUpdateSchema` now end in a schema rather than a transform, so codegen types the parsed values as `boolean` and `string`. They accept and produce the same values as before. Codegen also writes a union whose members render alike once (`boolean`, not `boolean | boolean`).

- 980e422: `@guren/cli/oxlint` adds `guren/no-raw-color`, which reports a raw color where a Guren UI token belongs: a Tailwind palette utility (`bg-red-500`, `text-zinc-500`, `border-white/10`) or an arbitrary color value (`bg-[#db1b1b]`, `[color:#fff]`) in any string but a non-class JSX attribute such as `title`, and a hex, color-function or named-color value in a JSX `style` prop or an SVG `fill`/`stroke`. The `.oxlintrc.json` that `create-guren-app` and `guren add lint` write enables it as an error on `resources/js/**`, so a page that styles with `bg-white` instead of `bg-g-panel` fails `bun run lint` and `guren gate`. `guren add lint` leaves the rule out for an app with no `resources/css/guren.css`, which has no tokens to switch to. An app that already has a config keeps it; add the override by hand to opt in. The `guren add admin` dashboard now styles with the tokens too, and writes `resources/css/guren.css` when the app has none.
- 868bb56: Two plans sharing a slug (`docs/plans/comments.plan.json` and `docs/plans/comments/plan.json`) are now detected once, by plan discovery, and every consumer reads that result. `plan:next`, `plan:verify`, `plan:scaffold` and `plan:close` refuse such a plan, since both would keep their step records in `.guren/plans/<slug>.state.json` and close into `docs/plans/<slug>.md`. They refuse too while a plans directory cannot be listed, since a plan of the same slug may sit in it, and the Dev Center review answers 503 for the same reason. The Dev Center serves no plan page for a shared slug (its review already refused one), `plan:revise` no longer applies a saved review under one, and `guren browser:map` refuses a plan whose slug any discovered plan shares, drafts included, rather than only another approved plan with views.
- c2e6167: `guren check --plan` warns about an open plan whose `locale` is another language than the app's default locale (`createApp({ i18n })`) and whose views carry form field or action labels. Those labels are the text the page shows, which the browser specs look for on a page rendered in the default locale, so they are written in that locale whatever the language of the rest of the plan. The producer prompt (`guren plan --print-prompt`) now says so.

### Patch Changes

- 2a762bc: Codegen types a schema ending in `.transform()` as `unknown` where it renders the parsed value: the `this.validated()` types in `.guren/routes.gen.ts`, response types and agent tool results. It used to render the transform's input, so `z.string().transform(Number)` came out `string`. Follow the transform with a schema to type it: `z.string().transform(Number).pipe(z.number())` is `number`. A controller that read such a field as its input type now needs that `.pipe()` to typecheck.

  `.guren/forms.gen.ts` reads two shapes it used to leave out. A field like `z.string().trim().min(1).toLowerCase().pipe(z.email())` carries `format: 'email'`, and a union every member of which parses to a boolean, one of them a plain `z.boolean()` (`z.union([z.boolean(), z.string().transform(…).pipe(z.boolean())])`), is typed `boolean`. The auth pages `make:auth` writes and the blog template's sign-in, sign-up and profile pages no longer pass `as="email"` or `as="checkbox"`; the field reads both from its contract.

- 4e1ea96: `guren browser:record --close` now compares each screenshot with the latest earlier run of the same feature that recorded the same step and file name (RFC 0033 §12.3). The step record keeps the pairing as `cli.screenshots[].previous`, and stderr says per screenshot whether it is unchanged, changed (with both paths), changed at the same commit, or new, plus how many earlier runs could not be read. The comparison never changes a step's result. The `verify-in-browser` skill now asks for screenshots named after the state they show and treats a change as a prompt to look.
- 73a3ceb: The agent harness's `guren-api` skill names where a `Field` reads its label from (`fields.<route>.<name>.label`, then `fields.<name>.label`, then the field name) and `hasTranslation()`.
- 1cd80f8: The agent harness ships a `ui.md` rule, loaded when an agent edits `resources/js/**` or `resources/css/**`: the `--g-*` design tokens and their `g-` utilities, the red budget (one accent-filled primary action per screen; a destructive action is an outlined explicit verb, filled red only inside a confirm step), dark mode through the tokens rather than raw colors or `dark:` pairs, and the class strings `make:feature` and `make:auth` emit. `agent:sync` installs it in existing apps and replaces a `rules/ui.md` the app already keeps, so an app with its own should run `agent:sync --dry-run` first.
- 8581377: The `plan-implement` skill now points the person at the Dev Center's decision checks. On the plan page, they can dry-run an approval, a close or a waiver and copy the command for their own terminal; the agent leaves the command to them. Run `bunx guren agent:sync` to pick it up.
- 8ff0283: The Vite codegen plugin (`routeTypesPlugin()` from `@guren/cli/vite`) now regenerates when a validator under `app/Http/Validators/` changes, when a routes file beside the routes entry changes (`routes/auth.ts`), and when a module's entry or routes change, at the project root and in `modules/*/` alike. Before, editing a route's body schema left the `ApiRoutes` body types in `.guren/api-client.gen.ts` stale until the routes entry itself was saved or `guren codegen` was run.
- Updated dependencies [7f072ea]
- Updated dependencies [868bb56]
- Updated dependencies [f54ef9b]
- Updated dependencies [868bb56]
  - @guren/server@2.32.0

## 2.32.1

### Patch Changes

- 7825754: Guren is now tested on Bun 1.4.4 as its primary runtime; Bun 1.4.2 keeps a non-blocking CI lane. 1.4.4 fixes the `bun install` and `bunx` regressions that shipped in 1.4.3, and Guren's suite passes on it unchanged. `guren doctor` and `guren upgrade` still judge against Bun 1.4.0.
- 08e1ebb: `guren make:auth` now scaffolds a profile update that asks for the current password before it changes the account's email or password, so a stolen or unattended session can no longer replace both and lock the owner out. `ProfileUpdateSchema` gains a `currentPassword` field, the profile page a "Current password" input, and `ProfileController.update()` checks it through `auth.guard().validate()` before the email conflict lookup. A save that changes only the name needs no password, including when the stored address differs from the submitted one only in case. An account with no password hash (created through OAuth) can no longer set a password or change its email from the profile page. `--oauth-only` output is unchanged, and apps scaffolded earlier are not modified.
- 75795a3: `guren make:auth` now throttles `PUT /profile` per signed-in user with `throttleProfileUpdate` from `app/Http/Middleware/AuthThrottle.ts`: five requests carrying a current password per minute, so a stolen session cannot guess the password the profile form asks for before it changes the account's email or password. A save without a current password (a name change) is not counted, and an Inertia request shows the message under the current password field. `--oauth-only` output is unchanged, and apps scaffolded earlier are not modified.
- Updated dependencies [4340817]
  - @guren/server@2.31.1

## 2.32.0

### Minor Changes

- b7dc613: `guren audit` reports two more access-control gaps, as warnings:

  - `owner-fillable:<Model>`: a model lists in `fillable` a column that references the users table (an authenticatable model's table), so a request can choose the record's owner. Set it on the server with `create(data, { set: { authorId: user.id } })` instead.
  - `policy:GET <path>` for a record's edit form: the `edit` action of a controller loads a model the app keeps a policy for and never authorizes, so any signed-in user can open another user's edit form. Until now the policy rule read mutating routes only.
  - The policy rule leaves out a model a mutating action only loads: every reference is `const x = await Model.find(…)` or `findOrFail(…)`, and the record is read only as `x.field`. An action that loads a parent to write a child (a comment's post) stops warning about the parent; any other use keeps the model judged.

- 8e36ea8: Add `guren browser:doctor --url <origin>` (RFC 0033 §4): a read-only check that a running app serves each mapped feature's landmark with the Inertia page the application graph says it renders, and records no server error on the mapped routes while it runs. It reports `pass`, `fail` or `inconclusive` (an incomplete map, an unavailable or inconclusive runtime-error window, or no landmark passing) and exits 0 only on `pass`.
- b273d53: Add `guren browser:map` (RFC 0033): writes a browser verification feature map under `docs/browser/` from the application graph and approved plans. Generated sections sit between `guren:browser` markers and are replaced on each run; author text and frontmatter are kept, and markers that cannot be rewritten safely refuse the run with nothing written. `--check` reports a stale map without writing.
- 4228de2: Add `guren browser:record` (RFC 0033 §7), the one writer of a browser verification run under `.guren/browser/<run>/`: `--begin` records the origin, graph snapshot and commit; `<run> --step <id> --open` takes the runtime-error head; `--close --input <file|->` records the agent's account beside what the CLI measured (screenshot digests, the error window) and lowers a pass on a server error or an unreadable window. `browser:doctor --evidence <run>` writes its report into the run.
- 4bff8cf: Add `guren browser:serve` (RFC 0033 §3): starts the app for a browser verification session on `127.0.0.1` with a strict port and the runtime-error collector on, after codegen and only when the introspected app shows its database is local. It refuses `NODE_ENV=production`, a remote or unknown database, and an app that binds none; `--database-url` overrides the started app's `DATABASE_URL` and is judged the same way. It prints `{ origin, pid, collector }` as one JSON line and stops only the app it started.
- fc73586: `guren add browser-tests` sets up Playwright browser tests (RFC 0033 §6). `playwright.browser.config.ts` starts the app through `guren browser:serve --port 4317`, so every run passes its production and local-database checks, and stops it with SIGTERM; an existing Playwright config is left alone. Where the app signs in with a password it also writes a setup project and `db/seeders/browser-account.ts`, which seeds one account from `BROWSER_TEST_PASSWORD` only for an app `browser:serve` started, never in production. From then on `guren browser:map` keeps the specs under `tests/browser/generated/`: one per feature's landmark and, for every approved plan with views, the form labels and action names on the page that renders each view, with `--check` reporting a stale one. Spec files end in `.browser.ts`, since `bun test` collects `*.spec.ts`, and `guren gate` does not run them.
- 970ec32: Cron triggers and a deploy workflow for the `cf` backend (RFC 0035 §2, §4).

  - `cloudflare:build` on the `cf` backend records a `* * * * *` cron in the manifest when the schedule kernel registers tasks, and `gurenWorker()` emits it as `triggers`. A kernel the build cannot load adds no trigger and is recorded, and `cloudflare:deploy` blocks (`schedule-unreadable`) unless the config sets its own `triggers`, rather than deploy away a trigger the Worker may have. The manifest version moves to 2, so `cf build` against an older manifest asks for a rebuild. `@guren/cli` exports `loadScheduleKernel()`, read through `readScheduledTasks()` in `@guren/core/internal/deploy-plan`, so the build and `schedule:list` read the kernel alike.
  - `guren deploy --target cloudflare` writes `.github/workflows/deploy-cloudflare.yml`: `bunx guren cloudflare:deploy --yes` on every push to main (with `--mcp-oauth` when the app depends on `@cloudflare/workers-oauth-provider`), under a `cloudflare-deploy-<worker>` concurrency group with `cancel-in-progress: false`.
  - `cloudflare:deploy` running in GitHub Actions warns (`serialization`) when the running workflow has no top-level concurrency group, or one that cancels a running deploy.

- c80fffb: `guren cloudflare:deploy --plan` now checks migrations and secrets (RFC 0035 §5, §6).

  - **Migrations.** The plan reads the D1 database's `d1_migrations` tracker through `cf d1 query`. A database not created yet has applied nothing. The plan picks the layout from the names the tracker records: flattened `<folder>.sql` (Wrangler, or cf over `.guren/cloudflare/d1-migrations`) or nested `<folder>/migration.sql`. A tracker holding both forms is a `tracker-layout` blocker. The plan judges the pending migrations with RFC 0034's destructive-migration guard. An unacknowledged statement is a `destructive-migration` blocker unless `--allow-destructive` (or `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1`) turns it into a warning. The plan prints the `cf d1 migrations apply` arguments for the layout. A tracker it cannot read is `source-unreadable`, never "nothing applied".
  - **Secrets.** The required variables come from `config/env.ts`, parsed as production would parse it. The plan compares them with the deployed Worker's secrets, the config's text bindings, and the names in `--secrets-file` (whose values are never read). Anything missing is a `secrets` blocker that names the command to fix it.
  - `@guren/core/internal/deploy-plan` gives deploy plugins `judgePendingMigrations()`, `readRequiredDeployEnv()` and `readEnvFileKeys()`. `@guren/cli` exports `requiredDeployEnv()`, `envFileKeys()` and `assignedEnvKeys()` (the keys a dotenv file assigns a non-blank value to) for it.

- cef5220: The Cloudflare build judges its deploy-runtime checks on the branch the app takes on Workers (RFC 0035 §2.1). Under `GUREN_INTROSPECT=1` with `GUREN_INTROSPECT_TARGET=cloudflare`, `isWorkersRuntime()` returns true. The target variable alone does nothing, so an exported value cannot move `bun run dev`. `checkDeployRuntime(cwd, { target: 'cloudflare' })` introspects the app with that variable, and `reportDeployRuntimeHazards({ target })` passes it on. The evidence line names the branch the checks read (`as Cloudflare Workers runs it`). An ordinary introspection no longer inherits the variable from the calling shell. `guren doctor` and `guren check` keep judging the development branch. `guren introspect --target cloudflare` registers the app the same way. When that branch fails to register, the unverified checks name it as the command that reproduces the failure.
- 5c6f123: `cloudflare:deploy` binds and creates the R2 buckets the app's disks name (RFC 0035 §2). The Cloudflare build introspects the app once, on its Workers branch, and reads two things from that run. Every disk registered with `r2Disk()` gets a bucket named `<worker>-<binding>`, or its `resourceNames` entry. The cf backend lists the bucket by name and creates it when it is missing; `gurenWorker()` then binds it. The D1 binding `config/database.ts` names is checked against the Worker's bindings. A new `resource-name` check refuses an R2 bucket name R2 would reject, before anything is created. On the Wrangler backend, an R2 binding a disk reads but `wrangler.jsonc` lacks is a `resource-missing` blocker. `inspectDeployTarget()` (`@guren/cli`) and `inspectDeployRuntime()` (`@guren/core/internal/deploy-check`) return the introspection beside the deploy-runtime verdicts. App KV is not inferred: no KV storage driver ships yet.
- fbdf3cd: Add the destructive-migration guard (RFC 0034). A pending migration that drops a table or column, narrows a column type, rebuilds a SQLite table (`__new_<table>`), renames, truncates, or deletes every row is reported with its `migration.sql:<line>` unless its file carries a `-- guren:allow-destructive: <reason>` comment. A statement against a table an earlier pending migration creates is exempt, so a fresh database still applies the whole history, and a type change the drizzle-kit snapshots show widening passes, as does a SQLite rebuild they show copying every column (an added default or foreign key).

  - **`guren db:migrate` now refuses such a migration before applying anything, in every environment.** This is a behaviour change: a deploy script running `db:migrate` over an unacknowledged drop stops with a non-zero exit. Add the comment to the migration, or pass `--allow-destructive` for one run. `--dry-run` judges the pending migrations without applying them (it now reads the database's migration tracker) and exits 1 on a finding; `--json` reports what was judged under `destructive`.
  - The SQLite, PostgreSQL, MySQL and Data API factories take `destructiveMigrations: 'warn' | 'refuse'` for the migrations they apply at boot. The default is `'warn'`, which prints the statements and applies them; new apps scaffolded by `create-guren-app` set `'refuse'`. `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1` lets one refused run through. `DestructiveMigrationError` and the `DestructiveMigrationMode` type are exported from `@guren/core`.
  - `migrationStatus()` rows carry the `path` of each local `migration.sql`.
  - `guren check` (and so `check --ci` and `guren gate`) reports an unacknowledged destructive migration among those not yet on `main`. This is also the guard for Cloudflare D1, whose migrations wrangler applies.
  - A newly installed agent harness asks before `db:fresh`, `db:reset`, `db:migrate --allow-destructive` and `queue:flush` (Claude `permissions.ask`, Codex `prompt` rules). `agent:sync` does not rewrite an existing `.claude/settings.json` or `.codex/rules/guren.rules`, so add those entries by hand. The `db-manage` skill, which sync does refresh, tells the agent to ask the user before acknowledging a destructive migration.

- b1b49d5: The agent harness ships a `verify-in-browser` skill (RFC 0033 §5): read the feature map, start one instance with `browser:serve` (and report, never work around, its refusals), open a run, check it with `browser:doctor --evidence`, then drive each acceptance step or charter and record it with `browser:record`. Its results are evidence for the person, never a verdict a gate reads. `guren agent:sync` adds it to existing apps.

### Patch Changes

- 5c5ae43: Make the agent harness cheaper per turn. Each path-scoped rule (`orm-models`, `controllers-http`, `routes-codegen`, `testing`) is now a short core of what agents get wrong, and the rest moves to a full reference under the `guren-api` skill (`.claude/skills/guren-api/reference/*.md`), read only when a task needs it. Reading a controller or model used to attach about 7–8k tokens of rules that stayed for the rest of the session; it now attaches about 2.5–4k. `docs-and-spec.md` attaches only under `docs/**`, the implementation-plan and browser-verification command lists in `CLAUDE.md` / `AGENTS.md` point to their skills, and the MCP tool table moves to the `dev-workflow` skill.

  - `testing.md` names the mistakes that cost agents a rerun: a form post that redirects answers 303 (not 201), rows are typed by the model's record type (not the class), the database is read through models (`count()` is on the query builder), and `assertInertia` lives on the request chain only.
  - `guren context` (the SessionStart map) opens with a one-line note when `agent:sync` would add or replace managed harness files. `installAgentHarness()` reports those files as `writtenManaged`.
  - The Stop hook and `guren gate --changed` now show two `guren audit` warnings when they fire on a file the session changed: a mutating action with no authorization, and request data reaching a force write. They still never fail the gate. Cursor sends them on its first follow-up only.
  - Rule templates may use `__SKILLS_DIR__`, rendered per target like `__RULES_DIR__`.

  `bunx guren agent:sync` refreshes the rules and skills of an existing app. `CLAUDE.md` and `AGENTS.md` belong to the app, so sync leaves them alone: the shorter entry document reaches new apps, and an existing one can adopt it with `bunx guren agent:init --force` (which also overwrites `.mcp.json` and `.claude/settings.json`) or by hand.

- 98d270a: `config/cloudflare.ts` holds Guren's deploy settings on the `cf` backend (RFC 0035 §3): `defineCloudflareConfig({ mcpOAuth, mcpPath, resourceNames })` from `@guren/plugin-cloudflare/config`. `cloudflare:build` and `cloudflare:deploy` read it, and the running app never does. `mcpOAuth` and `mcpPath` replace the flags there: a flag the file contradicts is refused, and a flag the file leaves unset is used with a warning. `resourceNames` overrides the default resource name per binding: the D1 database the build binds by name, and the KV namespace the plan resolves and creates. A file of the wrong shape fails the build. A file whose builder comes from `@guren/plugin-cloudflare/config` is no longer reported by `guren check` as an unwired config definition. `config/cloudflare.{mts,js,mjs}` are read too; a `resourceNames` key other than `DB` or `OAUTH_KV`, or a name changed after a deploy settled the binding, is refused; the Wrangler backend warns that it ignores the file.
- e4707a1: The introspection manifest gains a `database` section (RFC 0033 §3): the dialect and whether the database is `local`, `remote` or `unknown`, read without connecting and never including the connection string. Every built-in factory (`createPostgresDatabase`, `createMySqlDatabase`, `createSqliteDatabase`, `createD1Database`) has a `describe(context?)` that resolves its connection setting under the app's env; `ConfigurableDatabase` declares it as optional, so a custom adapter without it leaves the section unverified. Anything not shown to be on a loopback host or a local file reads as `unknown`, never `local`.
- a9b8ecb: The application graph links a route handled by a framework controller (such as the attachment delivery route `registerAttachmentRoutes()` adds) to a controller node naming the package, instead of reporting `handles` as partial. `guren browser:map` lists such a route as handled outside the app, so an app using attachments gets a complete map.
- ad2ad1b: The `code-review` agent `agent:init` and `agent:sync` install for Claude Code now reviews in rounds: every finding names its line, what reaches it and what goes wrong, and is tagged Important, Nit (three at most, none on a re-review) or Pre-existing (present at the commit the change starts from); the report opens with the count and has no strengths section. A re-review reads only what changed since the previous one, reports each earlier finding as fixed, still open or declined (with the author's reason), and after the third round with an Important finding still open that was not declined hands the change to a person. The `plan-implement` skill passes the agent the commit a task starts from on every round and, on a re-review, the round number, the previous review's commit, its findings and the ones declined with the reason.
- a676a0a: The Inertia initial-page element is written and read in one place, beside the engine: `initialPageElement()`, `INITIAL_PAGE_SELECTOR` and `readInitialPage()` in `@guren/server/internal/inertia-page`. `@guren/testing`'s controller mock writes its element through it, `readInertiaResponse()` and `guren browser:doctor` read through it instead of their own copies, and the doctor now reports a payload that is not JSON apart from a page that carries none. The browser-tests support template reads `window.__INERTIA_PAGE__`, which the page shell sets from the same element, and parses the element itself when a CSP kept the shell's inline script from running. A legacy `data-page` attribute now also decodes `&#39;` in `readInertiaResponse()`.
- a221fb6: `make:feature` New and Edit pages show each field's validation error under its control and mark the control with `aria-invalid` and `aria-describedby`, including the json field's "not valid JSON" message. The generated `edit()` action no longer passes `errors: {}`, which overrode the flashed validation errors so the Edit page never received them, and the Edit page's unused `errors` prop is gone.
- 1c08560: `make:feature` labels every form field on the New and Edit pages it writes. Text, textarea, number, date and json fields each get a visible `<label>` tied to the control by an id from React's `useId()`, in place of the placeholder that was their only name, so screen readers announce the field and Playwright's `getByLabel()` finds it. Checkboxes were already wrapped in their label and are unchanged. `--prototype` pages get the same forms.
- d267cde: Close gaps in the destructive-migration guard (RFC 0034), each of which let a destructive statement through:

  - The scanner reads SQL in the migration's dialect (from the driver, the factory's `describe()`, or `snapshot.json`; every dialect's reading when none names one): MySQL backslash escapes and `#` comments, PostgreSQL `E'…'` strings. A string can no longer hide the statement after it.
  - Statements in a `CREATE PROCEDURE`/`FUNCTION`/`TRIGGER` body, a function body written as a string and an `EXECUTE '…'` literal are judged; SQL built at run time is reported `unreadable`.
  - New kinds: `drop-partition` (MySQL `DROP PARTITION`) and `drop-cascade` (`DROP TYPE … CASCADE` and the like, PostgreSQL `DROP OWNED`). `TRUNCATE PARTITION` is a `truncate`.
  - A SQLite rebuild is exempt only when the copy's own `CREATE TABLE` keeps every column's type, so a `--custom` migration's repeated snapshot vouches for nothing, and not when another table references it with `ON DELETE CASCADE`/`SET NULL`/`SET DEFAULT` where foreign keys stay on (Cloudflare D1).
  - MySQL's bare `DECIMAL` is `DECIMAL(10,0)`, so `DECIMAL(12,2)` to `DECIMAL` is narrowing.
  - A refusal over an unreadable migration tracker names the read error and keeps it as the `cause`.
  - `guren check` lists changed paths with `git -z`, so a migration folder with a non-ASCII name is judged, and falls back to `origin/HEAD`, then `master`, when there is no `main`; untracked paths are listed root-relative (`--full-name`), so an untracked migration in an app below the repository root is no longer dropped. In an app with migrations, commits with no merge base (a shallow clone) are now a gating `migrations-destructive-no-base` finding, so a CI checkout needs the base branch's history: the scaffolded workflow now checks out with `fetch-depth: 0`, and an existing app running `guren gate` in CI should do the same. On `main` itself the rule says that merged migrations are not judged (`migrations-destructive-on-base`, advisory). It reads `config/database.ts` to tell a bun:sqlite app, whose rebuilds run with foreign keys off, from a D1 one.

- 359d7e1: The profile page `make:auth` writes ties each label to its input with `useId()`, as the sign-in and registration pages already did, and so do the blog starter's profile and post forms. Screen readers now announce each field by name, and Playwright's `getByLabel()` finds it. The read-only email shown under `--oauth` without `--verify` is no longer a `<label>`, since there is no control for it to label.
- a124322: `guren codegen` no longer writes the `@inertiajs/react` and `@inertiajs/core` augmentations into `types/generated/routes.d.ts`. Neither narrowed anything: `BaseInertiaLinkProps` is not exported from `@inertiajs/react`, so `<Link href="/nope">` typechecked, and the `Router` overloads sat beside Inertia's `string` ones. The file also stops importing `@inertiajs/core`, which an API-only app does not install. Type-checked links are `createTypedLink(routeManifest)` from `@guren/inertia-client`; `<Link href>` stays a `string`, so `href={route(...)}` keeps working.
- Updated dependencies [b8bb897]
- Updated dependencies [e4707a1]
- Updated dependencies [fbdf3cd]
- Updated dependencies [a676a0a]
- Updated dependencies [d267cde]
  - @guren/orm@2.15.0
  - @guren/server@2.31.0

## 2.31.1

### Patch Changes

- 6168f16: CI now runs a non-blocking trial lane on Bun 1.4.3 beside the primary Bun 1.4.2. Bun 1.4.3 fixes CVE-2026-48618 (TLS certificate name matching in `fetch`, `https`, `tls.connect` and `Bun.connect`); Guren's own suite passes on it unchanged.
- 5dbe288: The exception handler now renders the development debug page (stack trace, request, environment) for a browser request that ends in a 5xx while debug details are on, where it used to answer with the JSON body. Inertia visits, XHRs and JSON callers keep the JSON body with `exception` and `stack`, and a 4xx gets the plain error page with its message in development as in production.

  ### Deprecated

  - **`debugErrorMiddleware()`**: Hono hands a handler's error to the app's `onError`, where `ErrorServiceProvider` installs the exception handler, so the middleware's `catch` never saw an error in a Guren app. Remove it; the exception handler renders the same page. It warns once per process, and will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `debug-error-middleware`.

- Updated dependencies [5dbe288]
- Updated dependencies [6bce9e0]
  - @guren/server@2.30.0

## 2.31.0

### Minor Changes

- 3e1cb72: Add `doctor --fix` for generated-file repairs with deduplicated generators, API route selection, fresh rechecks and structured repair results. Configuration autofixes remain in `upgrade`.

### Patch Changes

- 0a50478: `guren add ai --provider anthropic` installs `@ai-sdk/anthropic@^4.0.78`, a release that knows Claude Opus 5.5 rejects forced tool choice and disabled thinking, and sends an agent's `output` schema through `output_config.format`.
- 0a50478: `guren add ai` writes Claude Opus 5.5 into `config/ai.ts`: `claude-opus-5-5` for `--provider anthropic` and `anthropic/claude-opus-5.5` for `--provider gateway`, in place of Claude Opus 5.

## 2.30.1

### Patch Changes

- aaa04ab: The agent harness's ORM rule lists the query builder's bulk update as `update(data, { set? })`, which `@guren/orm` 2.14.0 accepts, so an agent writes a server-chosen column there through `set` rather than `forceUpdate`.

## 2.30.0

### Minor Changes

- 947bf2b: `guren audit` reads two more shapes of request data that can skip `fillable` (RFC 0031). The force-write review prompt (`force-write-request-data:*`) now fires when a force write sits beside any controller call that returns request data, `this.validated()`, `input()`, `only()` and `except()` included, not only `validateBody()`. A new warning, `set-spread:*`, flags a spread written inside the `set` option of `create()` or `update()` (`Post.create(data, { set: { ...x } })`), which the ORM refuses only when the spread carries a fillable key.

### Patch Changes

- 1364d1e: The docs viewer (`/_guren/docs`) now uses Guren UI's tokens, faces and radii, matching the plan page and Dev Center; its title carries the ember tick. Dev Center's buttons and status badges use Guren UI's variant classes, and the plan page names Guren UI's faces ahead of the system fonts. No font file is embedded: each page grows by less than 1 KB.
- 3612fba: Plan Impact lists the columns a `set` option writes (RFC 0031). `Post.create(data, { set: { authorId } })`, `Post.update(where, data, { set })` and the builder's `update(data, { set })` now report `authorId` as a write, as the same key in the data did. Write options the scan cannot see, held in a variable or spread, are reported as an opaque write instead of being skipped.
- a1d7b39: `make:auth` gives the generated `User` model a `fillable` list (`name`, `email`, and `password` when password sign-in exists) and writes the server-chosen columns through `set` (RFC 0031). The OAuth callback creates the account with `User.create({ name, email }, { set })`, so the provider id and `emailVerifiedAt` can no longer arrive in create data. The profile update resets `emailVerifiedAt` through `set`. Email confirmation, which carries no request data, uses `forceUpdate`. Apps scaffolded before keep their model; to adopt this, add the same `fillable` and move those writes as the new scaffold does.
- db4fabf: Place a plan action with the task that covers it or the routes to it, not with an uncovered controller in Foundation. Foundation's `http` step could verify only by mounting those routes, which made a task's validation, forbidden and unauthenticated behaviours pass before its `tests` step saw them fail, so `tests:fail` never verified.
- 4df2450: Point the force-write audit fix and the agent harness at `create(data, { set })` (RFC 0031). The `force-write-request-data` suggestion now rewrites `forceCreate({ ...data, authorId: user.id })` as `create(data, { set: { authorId: user.id } })`, and the harness rules, skills and code-review checklist keep owner columns out of `fillable` and write them through `set`, leaving force writes to seeders, system records and OAuth hash sentinels. `bunx guren agent:sync` refreshes the rules, skills and agents; the example in an existing `CLAUDE.md` is the app's own and is not rewritten.
- Updated dependencies [88dee3d]
- Updated dependencies [85436ba]
- Updated dependencies [2789763]
  - @guren/server@2.29.1
  - @guren/orm@2.14.0

## 2.29.0

### Minor Changes

- 004ddc0: Add an evidence-bearing application graph through CLI and development MCP, with explicit coverage and source freshness. Add bounded per-application server-error reads through development MCP and a loopback HTTP endpoint, omitting raw exception text and request values. Preserve existing context, diagnostic and plan behavior.
- 716c3c8: Throttle sign-in by default. `guren make:auth` (and `guren add auth`) now writes `app/Http/Middleware/AuthThrottle.ts` and mounts it on `POST /login`, `POST /register` and `POST /forgot-password`, counting requests per client IP and submitted email. Past the limit an Inertia form shows the translated `auth.throttle` / `auth.too_many_requests` message as a validation error, and other clients get a 429. The command writes `lang/en/auth.json` with those keys unless the app already has one. The blog starter ships the same throttles on login and registration.
- 004ddc0: Add the development-only Dev Center at /\_guren to inspect application graph evidence, coverage, unresolved relationships and retained runtime errors. Enable it with GUREN_MCP=1; existing docs and plan views remain available with GUREN_DOCS=1.
- 4174e75: The docs viewer at `/_guren/docs` shows plans that are not closed yet (RFC 0030 §7): drafts and approved plans are listed under the counters and drawn linked to the entities they change, and a plan's panel shows each derived step with what its last `plan:verify` recorded (verified, drifted with the changed files, failed, blocked, incomplete, outdated or not run), the step `plan:next` marked and any stall, the waivers, and the next command with a copy button. It reads the plan files, approvals, decision logs and `.guren/plans/` only, never application code. A rendered plan page older than its plan is marked stale. The graph can be panned (drag the background or scroll) and zoomed (pinch, Ctrl/⌘ + scroll, the +/− buttons), and `0` fits it to the screen.
- b72f7f7: The docs viewer at `/_guren/docs` reads what a closed implementation plan (RFC 0030) leaves behind. A plan document is its own node kind and shows the hash it closed at; a block `plan:close` wrote into an entity document is framed and links to its plan; acceptance tests verifying the same documents collapse into one node that lists each id with the test files carrying it (a toggle expands them). A plan whose page `plan:render` wrote beside it opens at `/_guren/docs/plans/<slug>`, served by `@guren/server` through the new `docsViewerPlanPage()` in `@guren/cli`. The detail panel can be resized by dragging its left edge, and the panel's top bar no longer lets content show through above it while scrolling.
- 472ee88: `guren graph` and `guren_get_application_graph` now fill the middleware, validator, policy and test sections. `usesMiddleware` comes from each registered route's resolved chain, `validates` from controller validate calls and route contract schemas matched to validator exports, `authorizes` from policy classes an action imports, and `tests` from `TestApp` requests. What a reader cannot establish (inline middleware, gate calls bound at boot, schemas outside validator files, unresolvable test requests) is listed as unresolved with partial coverage. With `--no-introspect`, `handles` and `binds` are now `unavailable` like the other route-only sections instead of `partial`. The introspection child now learns it is a graph run from `GUREN_INTROSPECT_GRAPH=1` rather than a positional argument.
- 4df01e5: Add the `guren_get_plans` dev MCP tool, which lists the implementation plans the docs viewer shows (drafts included): approval, each step's last `plan:verify` outcome, waivers, the next plan command, the step `plan:next` marked in each plan, and plan directories that would not list. The agent harness now lists it with the application graph and runtime error tools.
- d2461cb: The plan review page `plan:render` writes gains a **Copy prompt for the agent** button. It copies one message, in the page's language, that names the plan file and asks the agent to apply the review with the plan-write skill, followed by the page's feedback, so the reader pastes a single prompt into the agent's session. The page also says that answering or approving on the page alone leaves the plan file unchanged. The commands the page prints now name the plan by its path from where `plan:render` ran (`docs/plans/comments/plan.json`) rather than by its file name alone, so they can be pasted as they are.

  `plan:approve`, refusing a plan with an open question, now says that an answer chosen on the review page does not change the plan file, and names the two ways that do: the copied prompt, or `plan:revise` with the page's feedback.

### Patch Changes

- 3bb92e8: Read the entity of a task-named acceptance id. A plan names each behaviour after its task (`AC-meetups-host-1`), and the docs graph took everything before the last dash as the entity, so no such id reached `Meetup`: `guren docs:graph --entity Meetup` and the docs viewer missed its tests. The entity is now the documented one whose class or collection name the id leads with, the longest winning, so `docs:graph --json` gains `verifies` edges from those tests to their entity. `check --docs` groups its "a test no document cites" warning by the same entity, so it now also warns on an uncited test of another task of an entity whose documents cite some of its behaviours.
- 0742dc3: Dev Center's `/_guren/graph.json` now answers every request with a scan that started after the request arrived. A request made while a scan is running waits for one follow-up scan, shared by every request that arrived during it, so "Refresh graph" after saving a file no longer returns a snapshot from before the edit.
- 823ab84: Stop reading an unreadable directory as an empty one in `plan:status`, `plan:verify` and `doctor --next`. A side-effect directory that will not open now leaves a planned job, event, listener, mail or notification `blocked` with the directory named, where an added one read as absent and a dropped one as done; the plan detail for policies and resources carries the same reason instead of an empty list. `plan:verify` records a `tests` or `tests:fail` step `blocked` when the test files cannot be listed, instead of `failed` for carrying no test. `doctor --next` adds one step naming the unreadable directory in place of the suggestions its scan would have made, and no longer reports that the project has no test infrastructure.
- 2018f10: Distinguish missing source directories from unreadable ones during file and module discovery. `collectFiles()` and the `discover*Files()` helpers now throw `FileDiscoveryError` for a directory that exists but will not open, and `guren check`, `guren audit` and `guren doctor` report the interrupted scan as one failure in text and JSON instead of treating the directory as empty. Whole-project walks still skip an unreadable directory outside the source roots, such as a database bind mount under `docker/`.
- 9d3373a: Say so when the docs viewer cannot load its data. The page polls `/_guren/docs/data.json` and returned quietly on an error response, so a payload the server failed to build left the page blank on the first load, or showed the last loaded graph as current. A notice under the counters now names the HTTP status (the dev server's output has the error), or that the server stopped answering, or that the payload would not parse, and says whether what is on screen is from an earlier load. One unanswered poll goes unreported, since a dev server restarting under `bun --hot` gives one. The notice clears on the next successful poll.
- fd1e551: The docs viewer's page is written in TypeScript under `src/docs-viewer-page/` and bundled into the shipped HTML at build time, the way the plan page is, so the page is type-checked against the payload it reads. `docsViewerShell()` returns the page (composed from source when the CLI runs from source), and the server reads it when the CLI provides it. The zoom buttons move to the bottom right, clear of the published snapshot's banner.
- a1f20e5: Show the docs viewer what it could not read. A directory under `docs/` that would not list (a `docs/plans` the user cannot read, say) made the docs scan throw, so `/_guren/docs/data.json` answered 500 and the page stayed empty or stale without a word, while `guren_get_plans` named the directory. The viewer now catches that one failure: the payload carries `docsScanFailure` (no document is drawn) and `unreadablePlanDirs`, the plan directories `guren_get_plans` reports, and the page lists both above the open plans, which it still shows. `guren check --docs` still reports it as a failed `discovery:read`. `guren_get_plans` and `guren check --plan` now name an unreadable directory the same way the viewer does: app-relative with `.` for the app root, and with the app root removed from the error's paths, which `guren_get_plans` used to print in full.
- 74e6a6e: `guren doctor --json` writes one JSON document to stdout. The command printed the versioned report (`{ version: 1, … }`) and then the raw internal report after it, so stdout could not be parsed as JSON. Only the versioned report is printed now.
- ed7b1ec: Share Model and Page identity readings between the Application Graph and implementation plans, preserving existing Plan checks and approval context hashes. Report unreadable model sources as an unreadable Plan section rather than aborting the application state load.
- 5d45998: Share filename-based Policy and Resource identity readings across Plan checks, detailed state and Impact, and reuse the same Policy identities in the Application Graph. Preserve approval context hashes, module scopes, discovery order, source-twin handling and unreadable-directory diagnostics.
- b7e912a: Share Route identity projection between the Application Graph and Plan checks while preserving registration order, duplicate occurrences, live schema references, module-directory provenance and approval context hashes. Retain each caller's registrar selection and source-freshness behavior.
- ebfc7f6: Share Controller and Validator source identities between application graphs and implementation-plan readers, preserving existing Plan checks, approval context hashes, scope and unreadable-section behavior.
- 94fc3cb: Share the static Model source reading between Plan detailed status and Impact so a combined reading uses the same table, relationship, fillable and unparsed-file metadata. Preserve standalone loading, module scope, first-class selection and unreadable-source verdicts.
- 198b499: Share Page component-file selection between Plan detailed status and Impact. Preserve duplicate IDs, TSX precedence, missing and unreadable diagnostics, and approval facts while keeping Props analysis exclusive to detailed status.
- d30347e: The rendered plan page lists goals, non-goals, assumptions and hints in one reading-width column instead of narrow side-by-side columns, and folds assumptions and hints behind headings that show their count (printing opens them).
- 168b63e: `guren plan --print-prompt` asks for goals, non-goals, assumptions and hints written one fact per item, decision first, leaving out what an element already carries, so the top of the rendered plan page can be read at a glance.
- Updated dependencies [aa2ce6a]
- Updated dependencies [004ddc0]
- Updated dependencies [004ddc0]
- Updated dependencies [fd1e551]
- Updated dependencies [b72f7f7]
- Updated dependencies [004ddc0]
- Updated dependencies [f94bdad]
- Updated dependencies [ee895b7]
- Updated dependencies [a9ad746]
  - @guren/server@2.29.0
  - @guren/orm@2.13.1

## 2.28.2

### Patch Changes

- fb4a825: `guren plan:render`'s Impact hangs a test request off the route that answers it, not off every route whose path matches: with `GET /meetups/create` registered before `GET /meetups/:id`, a `get('/meetups/create')` is no longer listed as reaching `meetups.show`. The order is the one `plan:status` reads a shadowed route by (the entry registrar's routes, then each module's); where two modules' order or an earlier route's pattern leaves it open, the request is listed under a note of its own as one that may reach the route.
- dd43a73: Typecheck a plan's `http` step. `plan:verify` now runs `codegen`, `typecheck`, `guren check` and then the tests on a task's last `http` step, so a controller that calls a model method with the wrong arguments no longer verifies while its behaviours pass. Earlier parts of a split `http` step do not typecheck, since one may import what a later part writes. `plan:next` lists the added pages an `http` step's actions render (`pageStubs`), to be created there as stubs so `.guren/pages.gen.ts` names them. An app with no `typecheck` script now has that step blocked, as its `data` and `pages` steps already were. The tests run only on the step the behaviours are judged at: an `http` step with no acceptance behaviours (an earlier part of a split step, or a task with none) no longer lists a `tests` command, which printed `pass tests bun test` without running anything.
- 03c9d35: A plan whose added parent model declares a relationship to a model a later task adds (a `hasMany` to a child listed after it) no longer stalls at the parent's `data` step. `plan:status` judges a relationship that waits on a later task's work (its target's class, the target's foreign key, or a `belongsToMany` pivot) on the model it waits on, as `relationship <Model>.<name>`, at the step owning that model, and notes on the parent where it is judged. `plan:scaffold` names that step beside the relationship it leaves out (`judgedAt`), and `plan:next` lists the relationship under the target's step.
- 5104192: `plan:next` no longer names `plan:scaffold` for a `scaffold` or `tests` step whose targets are already on disk, which `plan:scaffold` refuses. It reports the step as scaffolded (`scaffolded` in `--json`, in place of `scaffold`), lists what is still missing to write by hand, names the earlier plan hash when the step was built under an earlier version of the plan (after a revision), and points to `plan:verify --step`. The files are the ones the plan names, so nothing of the application is read for it.
- 4508765: `plan:scaffold` test skeletons boot the application in a `beforeAll`, through a new `ready()` helper, instead of lazily in the first `client()` call. A `beforeEach` that creates or clears rows now runs against a configured database rather than failing every case with `DrizzleAdapter: database has not been configured`. The hook waits up to 120 seconds for the boot, past Bun's 5-second default. A boot that fails is printed there rather than thrown, so `plan:verify` records the step `blocked` whatever the implementer's hooks do, and each test still fails by name with it.
- Updated dependencies [37271b7]
  - @guren/server@2.28.1

## 2.28.1

### Patch Changes

- 1885f09: Return diagnostic failures from runCli without terminating the caller or leaking command status between invocations. Preserve report output and standalone CLI exit codes.
- 38509b6: `guren doctor` and `guren upgrade` now warn on a Bun older than 1.4.0. CI no longer runs a Bun 1.3.x lane, so 1.3.x is best-effort: it may keep working, but nothing tests it.
- 97ca4ad: `make:feature --test` writes its test to `tests/controllers/<Name>Controller.test.ts` (in a module, `modules/<name>/tests/controllers/`), the file `make:test --controller` writes and `guren check` / `guren doctor` look for. It used to write `tests/<Name>.test.ts`, so a freshly scaffolded feature was reported as having no controller test.
- 94b3e11: `plan:scaffold` controller stubs ask a policy ability of the record the route binds: when every route to the action binds one record of the policy's model, the stub writes `const comment = this.model(Comment)` and `this.authorize('delete', [Comment, comment])`, the form the gate resolves a policy from. Otherwise it keeps the bare class, and for a record ability (`view`, `update`, `delete` and the like) the comment above the action names the tuple to pass once the action loads the record. An action a `POST` route sends a body to also lists, in its comment, the foreign keys outside an added model's `fillable`, which `create()` refuses in its data and which go through `Model.create(data, { set: { … } })` (RFC 0031).
- 32d76b4: Keep a plan's `tests` step verifiable after a revision. A verified `tests:fail` run now records each behaviour as seen failing, keyed on its test as the plan states it (everything but the description), and a later `plan:verify` carries that record to a revised plan for every behaviour whose test the revision left alone, instead of asking an implemented behaviour to fail again. The Stop hook gives up at once on a `tests` step whose behaviours already pass with no such record, and `plan:next` marks a step verified against an earlier plan hash as one to re-check with `plan:verify` before implementing it.
- Updated dependencies [94b3e11]
  - @guren/server@2.28.0

## 2.28.0

### Minor Changes

- 4ce01ae: The agent harness ships a `plan-write` skill: the agent runs `guren plan "<request>" --print-prompt`, asks the person what the prompt leaves open before writing the plan, checks it with `plan:render --json`, and records review changes with `plan:revise`, leaving approval to the person and implementation to `plan-implement`. The harness entry document lists the three writing commands, and an existing app picks the skill up with `bunx guren agent:sync`.
- 3ca4ed7: `guren audit` gains an advisory authorization rule. A controller action on a non-safe method whose body names a Model the app keeps a policy for (`app/Policies/<Model>Policy.ts`, modules included) now gets an `policy:<METHOD> <path>` finding: a pass when the action calls `this.authorize()` or `this.can()`, references the policy class, or sits behind `authorize()`/`authorizeResource()` middleware; a warn naming the action, the policy and the fix when nothing the scan can see consults the policy; and a warn, never a pass, when the controller source is not among those the audit reads. An app with no policy contributes nothing. The rule never fails the audit, `// guren-audit-ignore` above the action suppresses it, and `config/audit.ts` ignores it by key like the other route-level findings. Existing finding keys and the `--json` shape are unchanged.
- 14e98c6: `guren check` findings that regenerating files clears now carry a `fix` field in `--json` output: `{ "kind": "command", "args": [...] }`, the arguments after `guren`. A missing `.guren/*.gen.ts` manifest names `codegen` (with `--routes` for any routes entry other than `routes/web.ts`, so an API-only app's `routes/api.ts` is named) and a drifted `docs/spec/` view names `spec:generate`. The new `guren check --fix` runs each distinct fix once, checks again, and reports that second run with the commands it ran under `fixes`; it exits non-zero when one of them fails or leaves its findings reported, and it is refused together with `--ci`. Findings that need a code change keep only their `suggestion` text.
- 3d5760a: `guren audit` judges its route-level rules from the introspected app first (RFC 0026 Part 2c). It introspects once the routes file registers a route that mutates or carries a body, or fails to load on its own, never with `--routes` (the manifest describes the app's entry, not the file named), and `--no-introspect` reads the routes file as before. `runAudit()` introspects only when asked, which `guren gate` does (Part 3). The report gains `routeSource` (`manifest`, or `routes-file` with the reason), and each route-level finding carries `evidence`: `manifest` when a middleware capability or an enforced body schema decided it, `static` when it read a controller body or the routes file. A failed introspection adds one `introspection-unavailable` warning and judges from the routes file; the exit code does not change. A provider that threw in `register()` also sends the rules back to the routes file, since it may register an alias a route names. Raw SQL, secrets, mass assignment and CSRF exemptions are still read from source.

  Controller bodies are found by the class's file and export when the manifest resolved the route's controller by identity, so two modules can each declare a `ReportController` and each route reads its own. The body checks themselves (`validateBody()`, `userOrFail()`, the record-mutation patterns) are unchanged.

  Verdicts that can change on the manifest path, by finding key:

  - `authz:*`: a middleware alias registered outside the routes file (by a provider, a module, or `src/app.ts`) is resolved, so a route behind an `auth` alias carrying `requireAuthenticated()` now passes where it warned as an unrecognized guard or as having no authentication. A chain that authorizes (`authorizeMiddleware()`, `authorizeResourceMiddleware()`) without authenticating still warns, and the message now says what it checks (the ability, any or all of several, an ability decided at request time, or a check that denies every request); it read as unrecognized inline middleware or no authentication before. A name no alias or group registers anywhere in the app now warns as unresolved instead of as an unrecognized guard or no authentication. It does so even beside a guard that would pass, since the route does not mount, and when something introspection skips could register the name (a `createApp({ boot })` callback, or an app provider whose `introspect()` hook replaced its `register()`; an app where a provider threw is judged from the routes file), the message names it; a guard beside it never turns it into a pass.
  - `validation:*`, `authz:*`, `agent-annotation:*`: a route whose controller shares its class name with another controller is judged against its own class, not whichever file was scanned last. When that class's file could not be read or parsed, the route is reported as not analyzable instead of borrowing the other class's body. A route whose class matches no export of the controller files the introspection imported, while a controller file exports a class of the same name (a class declared in the routes file, say), is reported as not analyzable too (a failure for an agent-exposed route); it was judged by that other class's body, which could pass it. So is a route whose class the routes file or the app entry declares while a controller file declares the same name. A same-named class a controller file declares without exporting it (routed from that file) keeps its body. A class in a controller file that failed to import during introspection is also read by name, which can be the routed class only when the app evaluated that module under another path (a symlink resolved differently).
  - `controller-name-collision:*`: reported only when the manifest cannot place a route's class and the name fallback above meets two files declaring that name, or the class was found through a re-export. Two same-named classes that every route reaches by file, or that no route dispatches to, are no longer a failure.
  - `introspection-unavailable`: new, one warning when the app cannot be introspected; the JSON `routeSource.reason` names the failure.
  - `force-write-request-data:*`: every declared class is read, so a class that lost a name collision is no longer skipped. Such a class's key carries its file (`force-write-request-data:<file>#<Class>.<method>`).
  - `ai-local-tool-write:*`: agent tools come from the manifest's derivation, and their action bodies are found by file.
  - `routes:load`, `routes:module-load:*`: not reported when the manifest supplied the routes. A routes file that fails to load on its own no longer skips the route-level rules when the app itself registers.
  - Once the app is introspected, routes it registers outside the routes file and its modules (a provider's, a plugin's, the attachments delivery route) are judged too, so their `validation:*` and `authz:*` findings can appear for the first time. An app whose routes file registers no mutating or body-carrying route is not introspected, so such routes are judged only alongside one.

  `guren check`'s agent-route rules use the same lookup: an app whose agent routes name a controller is now introspected (once per run, sharing the run's introspection), so their body-derived verdicts agree with `guren audit`'s, and `agent-route-controller-collision:*` is reported only for a route the manifest could not place. `generateEntityContext()` takes `introspect: true` and introspects only when a route reaches a class two files declare; the `guren context` command is unchanged.

- 548d833: `guren introspect` prints the manifest of the registered, unbooted app (RFC 0026), as tables or with `--json`. It runs the app's `register()` and route registrars in a child process under `GUREN_INTROSPECT=1` and never runs `boot()` or `listen()`, resolves each routed controller to the file that exports it, and reports a failure as `no-entry`, `import`, `timeout`, `crashed` or `old-server`.
- c549bca: `guren check` and `guren doctor` judge the deploy-runtime verdicts from the introspected app first (RFC 0026 Part 2a). These verdicts introspect only when the app declares a deploy plugin or the Lambda adapter (the session and attachments checks in `guren check` add their own triggers), at most once per command, and in `guren check` the run overlaps the other suites. It reads the hashers the auth manager holds, the session store and cache store it selects, and whether a provider threw while registering. Every verdict carries `evidence` in `--json` output: `manifest`, `static` (the source scan, as before) or `none`. When introspection fails, `guren check` adds one advisory `introspection-unavailable` line, `guren doctor` puts the reason in `evidenceReason`, and the hashing and store verdicts are `-unverified` (see the entry for Part 3). `--no-introspect` on either command judges from source only. In process, `runCheck()`, `runDoctor()` and `getDoctorRuleEvaluations()` introspect only when passed `introspect: true`, so the edit hook and the dev MCP server do not introspect; `guren gate` does (Part 3). `checkDeployRuntime(cwd)`, which the deploy builds call through `@guren/core/internal/deploy-check`, introspects the same way with a 10 second cap and keeps its signature; `analyzeDeployRuntime()` and `judgeDeployRuntime()` are deprecated in favour of it (Part 3).

  When the app cannot vouch for what a verdict reads (a provider threw in `register()`, a config was left unbound because it reads an unset environment variable, or a deferred provider or an undescribable binding supplies the section), the hashing and store verdicts are `-unverified` with `evidence: 'none'` and say why.

  Verdicts that can change, by check key:

  - `deploy-password-hashing`: judged from the registered hashers' `requiresBun`, not from `new ScryptHasher()` constructions and `auth.attempt()` calls. A hasher selected by an expression the scan could not read is now judged by what it resolved to, and a `ScryptHasher` constructed outside the auth configuration no longer warns. A hasher the manifest cannot classify (an app's own class, a subclass, or a custom user provider registered with `registerProvider()`) warns instead of passing. A pass message now names the hashers it checked. When no user provider is registered but the source shows password auth (a `useModel()` in a provider's `boot()`), the verdict is `deploy-password-hashing-unverified`.
  - `deploy-runtime-stores`: the session verdict comes from the store the session manager's `default` selects, or from `auth.sessionOptions.store`. A `SessionStore` class of the app's own passed as `store:` still warns, now naming the class, because the manifest cannot say whether it persists. A `store:` factory is judged by whether the source constructs a database or Redis store. A `memory` cache default warns, which the scan never read. OAuth state stores, the queue, explicit `Memory*Store` constructions and a hand-mounted `createSessionMiddleware` stay on the scan.
  - `deploy-runtime-stores-unverified` (new key): whether the session or cache store is per-process could not be read: no introspected app, a failed run, or a section the app cannot vouch for. An advisory warning with `evidence: 'none'`, in place of `deploy-runtime-stores`; `guren doctor --strict` counts it as it counts every deploy warning.
  - `deploy-provider-discovery`: unchanged, and always `evidence: 'static'`, since a provider `AutoDiscovery` finds registers as `app.register` like an explicit one.
  - `introspection-unavailable` (new key): advisory, in `guren check` only.

  The introspected app loads the local `.env`, so a store an environment variable selects is judged at its local value.

- 17836ed: `guren gate` reads the introspected app, and the source readings that only stood in for it are gone (RFC 0026 Part 3). The gate's `check` and `audit` stages share one introspection per run, after its codegen stage and capped at 10 seconds; one that fails adds an `Introspection (advisory)` line to the stage that asked and never fails the gate. `guren plan:verify` introspects its `check` too. The edit hook and the dev MCP server's `guren_check` still do not, so there the verdicts below are `-unverified`.

  Without a manifest (no introspection, a failed one, or a provider that threw in `register()`), two keys that used to gate become advisory: `sessions-binding` (a warn that failed `check --ci`) and `attachments-delivery:*` (a fail) are reported as `sessions-binding-unverified` and `attachments-delivery-unverified:*`, which no gate counts. `guren gate` and `guren plan:verify` print every such `-unverified` result as an advisory line on their check step, naming why the app could not vouch for it, so a CI run with no manifest still shows them; `plan:verify` also prints why the introspection failed, and a `--changed` gate run that changed no source prints none of them. `guren check`, `guren audit`, `guren doctor`, `plan:verify`, the gate and the deploy builds now share one introspection cap of 10 seconds (it was 30 for the three commands), so `check --ci` and the gate cannot disagree about an app that registers in between; a timeout under that cap says so, since `guren introspect` waits 30 seconds and may succeed where they did not.

  Verdicts that can change, by check key:

  - `deploy-password-hashing` becomes `deploy-password-hashing-unverified` (advisory warn, `evidence: 'none'`) when there is no introspected app (`--no-introspect`, a failed introspection, an in-process caller that does not introspect) or it cannot vouch for `auth` (a provider threw in `register()`). It was judged from `new ScryptHasher()`, `Hash({ algorithm })` and `auth.hasher` in source, which is no longer read. An app that registers no user provider while its source calls `auth.attempt()` or `auth.useModel()`, or constructs a `ScryptHasher`, is `-unverified` too.
  - `deploy-runtime-stores` becomes `deploy-runtime-stores-unverified` for the same causes, and whenever the session store cannot be vouched for, not only the cache. The `SessionConfig` driver reading is gone; the message still lists what the source shows (OAuth state stores, explicit `Memory*` constructions). A `createApp({ auth: { sessionOptions: { store } } })` factory is judged by the database or Redis store the source constructs.
  - `sessions-binding` becomes `sessions-binding-unverified` (advisory) without an introspected app. The scan for a provider class named in `src/app.ts` is gone.
  - `attachments-delivery:*` and `attachments-serve-redirect:*` become `attachments-delivery-unverified:*` and `attachments-serve-redirect-unverified:*` (advisory) without an introspected app; they no longer load the routes file. For a `configureAttachments()` in a provider's `boot()` the mount and each disk's driver come from the introspected app's routes and storage manager.
  - `sessions-config:*` and `attachments-config:*` keep their source verdict without an introspected app, since a missing schema export is a link error that fails the introspection.

  ### Deprecated

  - **`analyzeDeployRuntime()` / `judgeDeployRuntime()`** (`deploy-runtime-analysis`): call `checkDeployRuntime(cwd)`, which returns the verdicts. Both keep working, warn once per process, and now introspect the app by default; the `DeployRuntimeAnalysis` fields for the removed signals (`bunOnlyHasherSignals`, `nodeHasherSignals`, `unreadableHasherSignals`, `unreadableConfigSignals`, `memorySessionDefaultSignals`, `unknownSessionDriverSignals`) are always empty. Deprecated in `@guren/cli` 2.28.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `deploy-runtime-analysis`.

- e89f0de: `guren check`'s route rules, `guren doctor`'s `prototype-routes` and `guren context` read the introspected app's routes (RFC 0026 Part 2d), so a route a provider or plugin registers is judged and listed, and a module under `modules/` that `createApp()` never mounts is not. `guren check` introspects for each rule only once the routes file shows that rule's content (a params schema or a binding for the route contracts, a route that declares `.agent()` for the agent-route rules, a `prototype` route or a prototype fixture for the prototype rules), never with `--routes`; `--no-introspect`, a failed introspection and a provider that threw in `register()` read the routes file as before. `runCheck()` introspects only when asked: the edit hook does not, and `guren gate` does (Part 3).

  Verdicts that can change on the manifest path, by finding key:

  - `route-contract-params:*`, `route-contract-params-optional:*`, `route-contract-bind:*`: reported for a route a provider or plugin registers too. A params schema's keys come from the manifest's JSON Schema (`properties`, severity from `required`); where that rendering is short of the schema (a nullable object, a bare `z.transform()` or `z.preprocess()`, a `schema-partial` note, a key set other than the Zod's), the routes file's Zod for the same route decides. A route with no Zod and a short rendering is reported unreadable, naming the note; a key the rendering drops without a note (`z.undefined()`) goes unseen there. `route-contracts` counts the app's routes.
  - `agent-route-*`: judged for every route the app registers with `.agent()`. The rules now introspect whenever the routes file has an agent route, not only when one names a controller.
  - `prototype-fixture-orphan:*`: an entry naming a route the app registers outside the routes file is no longer an orphan. `prototype-fixture-unverified` is not reported when the routes file fails to load but the app registers.
  - `prototype-routes` (doctor): counts routes a provider registers with the `prototype` handler.
  - Every result of these rules carries `evidence` in `--json`: `manifest`, or `static` for a verdict read from a controller body, the app entry's `createApp()` or the fixture's parse, and for every result judged from the routes file (with the reason in the message when introspection was asked for but not used). `prototype-routes` carries `evidence` and `evidenceReason` in `doctor --json`.

  `guren context` takes `--no-introspect`; `--routes` also reads the routes file. Schema types are still rendered from the routes file's Zod, so a route only the app registers is listed without them, and `controller` keeps its `{ name, action }` shape. When introspection was asked for and not used, the Routes section says why in one line and `--json` carries it as `routesNotIntrospected`. `guren context <Entity>` passes the flag on, and introspects only when a route reaches a controller class two files declare, never with `--routes`.

  `guren codegen` and `guren routes:types` take `--introspect`, off by default: the app decides which routes exist and in which order, and each is rendered from the routes file's Zod, so the output is byte for byte the default's when every route comes from the routes file and its modules (unless two routes share a name and `createApp({ modules })` orders the modules unlike their directories). A route only the app registers is added without schema types, with a warning, and its agent tool comes from the manifest; a tool name two routes claim goes to the one the running app registers first, as at runtime. The output is one-shot: the next codegen without the flag, the Vite watcher's included, drops those routes again. In an app whose agent tools all come from a provider, `check` and `doctor` report the `.guren/agents.gen.ts` it wrote as stale (the `manifest:.guren/agents.gen.ts` and `generated:.guren/agents.gen.ts` messages now say so), and the `guren codegen` they name removes it; when the routes file derives tools of its own, the file passes as present and the extra tools go unreported. A failed introspection, or a `--routes` file other than the entry `check` finds, writes from the routes file and says why. `spec:generate` and `check --spec` always read the routes file, and so does the agent-manifest rule `check` and `doctor` share, since it follows what codegen writes by default.

- 4877a1c: `guren check` judges the session and attachments wiring from the introspected app first (RFC 0026 Part 2b). An app with a session config, a `configureAttachments()` call or an `Attachable(...)` model is now introspected, once per run, whether or not it declares a deploy target; an app with none of these is not, and neither is a `--changed` run that changed no source file. Every result of the keys below carries `evidence` in `--json` output (`manifest` or `static`), Without a manifest (`--no-introspect`, a failed introspection with its one advisory `introspection-unavailable` line, a provider that threw in `register()`, or a session config left unbound for an unset environment variable) the tables and models are judged from source, and the session binding, the delivery mount and the redirect disks are `-unverified` (see the entry for Part 3); the message says why. Introspection stops before any provider's `boot()`, so when the source calls `configureAttachments()` inside a function and the introspected app configured no engine, the call's options are read from source and the mount and storage drivers from the registered app. A table name the static schema reader does not find is never a failure: the reader sees only each app root's `db/schema.ts`, not the other files `drizzle.config` lists, and names a `pgTableCreator()` table without its prefix.

  Verdicts that can change, by check key:

  - `sessions-binding`: judged from whether the app binds `session` in `register()`, not from a provider's class name appearing in `src/app.ts`. A binding provider registered through a module or a plugin now passes. A provider the entry imports but does not register, or one that binds `session` only in `boot()` (after the session middleware is built), now warns. A bound session manager beside `auth.sessionOptions.store`, which the app refuses at boot, now fails. When `createApp({ auth: { sessionOptions: { store } } })` supplies the store (a `SessionStore` of the app's own, for example), the warning names it as the reason. As before, the rule runs only for a `SessionConfig`-typed config; a `defineSessionConfig()` definition is judged by `config-unwired`.
  - `sessions-config:*`: judged from the table object each `database` store of the bound session manager holds, by its SQL name. A `table` that is not a Drizzle table now fails, and a table no app root's `db/schema.ts` declares by that SQL name (built inline in the config, or imported from outside `db/schema`) now gets an advisory warning; the scan skipped both. A store whose table the source traces to a schema export keeps the source verdict when the SQL names disagree. A store whose `driver` is not a string literal is now judged. Every declared `database` store is judged whichever store `SESSION_DRIVER` selects, so the environment does not move this verdict. A config the app does not read keeps the source verdict for its tables.
  - `attachments-model:*`: passes when the introspected app configured an attachments engine, including through a helper the scan cannot follow. Fails when the app configured no engine although every `configureAttachments()` call runs whenever its file loads (not in a function, branch, loop or class field), no source imports that file through `import()`, and no `createApp({ boot })` was skipped: nothing the app loads while it registers imports the file, which the scan passed.
  - `attachments-config:*`: judged from the engine's table by its SQL name. A `table` that is not a Drizzle table now fails; a table name no schema declares gets an advisory warning when the source cannot trace the table to a schema export. In an app with one `configureAttachments()` file, a call through a namespace import (`core.configureAttachments(...)`) is now judged.
  - `attachments-delivery`, `attachments-delivery:*`: judged from the engine's `delivery` and the registered routes. The route named by `delivery.routeName` must be registered by `registerAttachmentRoutes()`. A `delivery` option the engine resolved to nothing (set conditionally, for example) is no longer judged, and one built outside an inline object literal now is.
  - `attachments-route-name:*`: counted over the introspected app's registered routes.
  - `attachments-serve-redirect:*`: the disks come from the engine and each disk's driver from the storage manager, so a serve mode or a driver the scan could not read as a literal is now judged.
  - `attachments-public-disk:*`: the disk comes from the engine, so `disk: env.X` is now judged. The disk's `root` still comes from source, so its evidence stays `static`.

  A manifest verdict that cannot be tied to one config file is never dropped: it is reported for every config declaring the store or calling `configureAttachments()`, or, when the source reads none, under a key naming no file (`sessions-config:<store>`, `attachments-config`, `attachments-delivery`, `attachments-serve-redirect:<disk>`, `attachments-public-disk:<disk>`).

- da12a1d: Add `guren plan "<request>" --print-prompt`, which prints the prompt and the plan JSON Schema an agent writes an implementation plan from (RFC 0030 §8), for an agent already in a session. The prompt names the read-only commands to read the application with, the plan's conventions (questions as data, no `baseline`, ids by section, every `alter` stated in properties `plan:status` reads, `AC-` behaviours, generator-only `commands`), and has the agent check its file with `plan:render --json` until no check fails. It calls no model and spawns nothing; `--json` prints `{ prompt, schema }`. Without `--print-prompt` the command exits 1, since asking a model directly is not available yet, `--revise` exits 1 naming `plan:revise`, and an unquoted request that holds a flag is refused with a hint to quote it.

  `guren plan:render --json` prints `{ path, checks }` instead of the path alone, so an agent can read the failing checks without opening the page.

- 1f6de30: Add `guren plan:revise`, which records a change to an implementation plan as a revision without calling a model. Pass the change as an edited copy of the plan (`--edited <copy> --message "<reason>"`, ops derived from the difference) or as ops (`--ops <file>`), and optionally the plan page's exported feedback (`--feedback`), whose approved elements then change only with `--reopens "<reason>"` and whose answered questions must be removed. The revision is written as `{ parent, ops, result }` to `revisions/<n>.json` beside a `docs/plans/<slug>/plan.json` (`<slug>.revisions/` beside any other plan), and the plan file is rewritten to the result. Drafts can be revised as well. A plan edited in place after approval is refused, with the steps to pass the edit as a copy instead. `plan:approve` and the per-step work measurement ignore the revisions directory the way they ignore approvals, and the plan page's footer now names `plan:revise`.
- 9d79b44: `guren plan:scaffold` now writes the rest of a slice except its pages (RFC 0030 §5). Each added controller holds exactly the planned actions: each validates with the planned validators (`validateBody()` and its siblings, which compile before the route is mounted) and authorizes with the planned policy ability, then answers 501 until the `http` step writes its body and response. The routes to those actions go in `routes/<collection>.ts`, with their contract schemas, bindings, `auth` middleware and `.agent()` metadata, and are not mounted. Jobs, events, listeners, mails and notifications are written as the `make:*` commands write them, under the plan's class names. `@docs docs/entities/<Model>.md` is added where that document exists.

  `guren plan:scaffold <plan> --step <http step> --mount`, which `plan:next` names for the `http` step holding those routes, calls the routes file first in the entry registrar. It refuses, writing nothing, a step holding no scaffolded routes, a missing routes file, and a file already mounted.

  `guren check` reports an unmounted routes file as advisory while it was written by the scaffold of an approved, unclosed plan whose `http` step is not verified, so `guren gate` does not block the steps before the mount. The warning counts again once that step verifies or the plan closes. `make:controller`, `make:route`, `make:feature` and the side-effect generators write through the same templates, with unchanged output.

- 8a1e18f: `guren plan:scaffold <plan> --step <id>` writes the scaffold step of an approved plan (RFC 0030 §5), the step `plan:next` has marked. For each model the step adds, it appends the table to `db/schema.ts` in the schema's dialect, with every column option and foreign key the plan states, and writes the model class with the plan's `fillable` and relationships. It writes no validators, controllers, routes, resources, policies or pages yet, and runs no codegen or migration. Every refusal (a draft, another step kind, an unmarked step, a model in a module, an API-only app, a MySQL key on a text or json column, a null default, a target that already exists, a re-run included) comes before the first write, and a write that fails part way names the files already written. `plan:next` now names the command for a scaffold step and lists what it leaves to the `http` step, and `plan:status` and `plan:revise` list `plan:scaffold` among the commands an unapproved plan is refused by. A scaffold step's `generates` no longer lists pages. `guren add resource` writes its columns through the same builders, with unchanged output.

  `plan:status` reads a column as part of the primary key when a composite `primaryKey({ columns })` lists it, so a pivot table's key columns can verify.

- b59ab29: `guren plan:scaffold` writes a plan's `tests` step: `tests/plans/<plan>/<collection>.test.ts` with one `TestApp` test per acceptance behaviour, titled `[<id>] <description>`, making the request its route names and asserting the status, redirect, Inertia page, validation errors and database rows the plan expects. The setup the plan states in prose, the signed-in actor and each path parameter are `given()` calls that throw, and an expectation it cannot write is an `unwritten()` call, so every test fails until it is written and none is skipped, which is what `plan:verify` needs from the step. `plan:next` names the command for the step, and the `plan-implement` skill describes it; an existing app picks the skill up with `bunx guren agent:sync`.
- e13c8b3: `guren plan:scaffold` now also writes a scaffold step's validators, resources and policies (RFC 0030 §5). The validators go in `app/Http/Validators/<Model>Validator.ts`, each field written from its planned type, `required` and rules in the form `plan:status` reads back; a validator an action takes its query or params from coerces numbers and booleans. Each resource of the model the step adds is a `Resource` subclass with the planned payload, copying a field from its column where the column reads back as the planned type and calling a stub that throws otherwise. Each policy of that model denies every ability until its rule is written, and `app/Providers/<Policy>Provider.ts` registers it with the gate, added to `createApp({ providers })`. The report lists the rules and fields it wrote as a stub or not at all, and the provider it registered. New refusals, all before the first write: a validator name another validator file exports, a resource name not ending in `Resource`, an ability named after a `Policy` member, and a provider it cannot register. `make:validator`, `make:resource`, `make:policy` and `make:feature` write through the same templates, with unchanged output.
- 5b4411e: `guren plan:verify` records, per step, the files touched and the lines added and removed by the work that implemented it (RFC 0030 §7, Part 3). `plan:next` now stores on its mark the commit `HEAD` names when it first marks a step (`from`), and keeps it when it marks the same step again after a stall. A run of the marked step measures from there to the working tree, commits and uncommitted changes alike, untracked files included. The plan and its approvals, decision log and rendered page, `.guren/`, lockfiles and drizzle-kit snapshots are left out, and a migration's SQL counts. The first run that verifies the step settles the numbers, so a later drift re-check, the Stop hook or another `--step` run keeps them. A step no mark names, a mark whose `HEAD` git could not read, a mark an earlier CLI wrote, and a start commit that is gone from the history record `measured: false` with the reason, never a zero. The numbers appear as a `work:` line per step in `plan:verify` and the Stop hook, as `work` on each step record in `--json`, and by step id under `verification.work` in `plan:status --json`. Nothing refuses or blocks on them.
- 0a99f92: `guren plan:verify` now checks that each acceptance behaviour's test still requests the route the behaviour names (RFC 0030 §5). Before it runs `bun test` for a `tests` or `tests:fail` command, it reads the selected test files: some `test`, `it` or `describe` whose title carries the behaviour's id must make a `TestApp` request to the planned route's method and path, or call its agent tool, in its own body or in a function of the same file it calls. A test that requests another route, or nothing, fails the command and names what it requests instead, without running the tests. A request the reading cannot resolve (a path the file does not spell, a request on what an imported helper returns, a `TestApp` handed to a function from another file) fails it too, with its own reason, since a test rewritten that way would otherwise verify the step. The re-check of a drifted `tests` step, which runs nothing, applies the same rule.

  Tests written for a plan before this release may need their request moved into the test case, or out of a shared helper file, before `plan:verify` passes them. `plan:next` states the rule under a `tests` step's behaviours, and the harness `plan-implement` skill repeats it (`bunx guren agent:sync` to refresh it).

  A path segment filled whole at runtime (`` `/comments/${id}` ``) counts as reaching a constrained parameter in this check, since whether the value passes the constraint is the test run's to find. A request on what a function of the same test file returns is read only when that function is annotated to return a `TestApp` or `Promise<TestApp>`; otherwise it is reported as unresolved, here and in the Impact section `plan:render` writes, with that annotation as the remedy.

### Patch Changes

- 3d2d39b: The Claude Code hooks in the agent harness now run from the project directory rather than from wherever the agent last `cd`-ed. Claude Code runs a hook command in the session's current directory, which moves with the agent's `cd`, so `bun .claude/hooks/check-after-edit.ts` failed with `Module not found` as soon as the agent worked inside `modules/foo`, and the edit check and the stop gate were silently skipped. `.claude/settings.json` now anchors every command to `${CLAUDE_PROJECT_DIR}`, and the two hook scripts judge paths from the app root instead of the cwd. The app root is the nearest ancestor holding the same hook script: of the edited file for the edit check, of the hook input's `cwd` for the stop gate. A worktree Claude Code entered mid-session (where `${CLAUDE_PROJECT_DIR}` stays at the original checkout) is therefore still the tree that gets checked and gated, as long as the worktree carries the hook scripts, which it does when `.claude/hooks/` is committed.

  `.claude/settings.json` is user-owned, so `bunx guren agent:sync` refreshes the hook scripts but never rewrites that file. It now detects the old commands and prints each one with its replacement. To fix an existing app by hand, change the three `"command"` values in `.claude/settings.json`:

  - `"bunx guren context 2>/dev/null || true"` to `"cd \"${CLAUDE_PROJECT_DIR}\" && bunx guren context 2>/dev/null || true"`
  - `"bun .claude/hooks/check-after-edit.ts"` to `"bun \"${CLAUDE_PROJECT_DIR}/.claude/hooks/check-after-edit.ts\""`
  - `"bun .claude/hooks/gate-on-stop.ts"` to `"bun \"${CLAUDE_PROJECT_DIR}/.claude/hooks/gate-on-stop.ts\""`

  Run `bunx guren agent:sync` as well, so the hook scripts pick up the new root rule. The Cursor and Codex hooks are unchanged: Cursor runs project hooks from the project root, and the Codex command already looks for `.codex/` upward from its cwd.

- 9eebeec: `guren check` warns `agent-route-controller-unparsed:<file>` on a controller file that does not parse. Such a file declares no class to the controller scan, so an agent route whose action lives there was judged against no body, and a same-named class in another file was read in its place with no collision reported.
- 16fca2e: The agent harness rules (`.claude/rules/*.md` and `.agents/rules/*.md`) now scope themselves with `paths:` frontmatter instead of `globs:`. Claude Code reads only `paths` from a rule and ignores any other key without an error, so every rule was loaded into every session rather than when the agent works on the files it covers. The rules also gained the matching `modules/*/…` patterns, so a module's controllers, models, routes, validators and tests get the same rules as the app root's. The rule files carry no other frontmatter key: the Cursor (`.cursor/rules/guren-*.mdc`, still scoped with `globs`) and Copilot (`.github/instructions/guren-*.instructions.md`, `applyTo`) renderings now take their `description` from each rule's heading, and write it and the patterns as quoted YAML strings. The rule files are framework-managed, so an existing app picks the change up with `bunx guren agent:sync`, which reports each rewritten rule as replaced.
- 9cd5e44: The ORM rule file shipped by `guren agent:init` and the API digest `guren context` prints now show `whereNull()` / `whereNotNull()` and the three-argument `where(field, 'is null', null)` next to `where`, and say that the two-argument `where(field, 'is null')` is an equality check that throws.
- 1b85e80: The API digest `guren context` prints (and the harness SessionStart hook injects) gains API Tokens and Rate Limiting sections: `createApiToken`, `verifyApiToken`, `getUserApiTokens`, `revokeApiToken`, the ability helpers, `MemoryApiTokenStore`, `DatabaseApiTokenStore` and the table shape it expects, `createBearerTokenMiddleware`, `getApiToken`, and `createRateLimitMiddleware` with the per-token keying pattern.
- 96c7592: `guren check --arch` resolves an import of a directory to a file. `import x from '../modules/newsletter'`, the form `make:module` writes into `src/app.ts`, resolved to the directory itself, which matched neither a `modules/newsletter/**` rule in `guren.arch.ts` nor the built-in module boundary rule, so the import passed unjudged. A directory now resolves through its `package.json` `main` (`types` first for a type-only import), then its `index` in any of the six extensions (and `index.d.ts` for a type-only import); one with neither is unresolved, which a `guren.arch.ts` rule covering the importer warns about and the built-in module boundary rule leaves alone (such an import does not compile). A module's public surface is whatever its directory and its `db/schema` resolve to, so an import of an `index.js` or `index.tsx` module is no longer reported as reaching into its internals, and an import naming `./Service.js` is judged against `Service.ts` when both exist. The route-wiring check resolves imports by the same rule.
- b6f5d44: `guren context <Entity>` now attaches the introspected app's controller references through the same route join `codegen --introspect` uses: method, path, route name and action, with a key both sides repeat equally paired in order. Two routes sharing a method, path and action are told apart by their names instead of both falling back to the class name. A route two modules both register is paired within its own module, so a module order that differs between the app and its `modules/` directory no longer hands one module's controller to the other's route.
- 356c147: `guren audit` now warns with `controller-unparsed:<file>` for a controller file it read but could not parse. Such a file never entered the class index, so its actions were judged against no body, and a route matched to one of its classes by name alone borrowed the body of another controller file declaring the same class name without any `controller-name-collision` finding. The finding carries the file but no line, so a `config/audit.ts` entry can ignore it. It has its own key rather than reusing `controller-unreadable`, because the fix differs (a syntax error, not a missing or unreadable file) and an ignore entry for one cause should not cover the other.
- 5355104: `guren audit`'s force-write finding no longer tells you to keep every value derived from request input out of `forceCreate`/`forceUpdate`, which contradicted the tutorial's owner pattern. It now says what to confirm when a validated body is spread only to add a server-chosen column outside `fillable`: the schema declares only columns a request may set, and the server value comes after the spread. It also keeps the rule that a `MassAssignmentException` is never fixed by moving the same payload to a force write. The finding still fires on the same methods.
- 9b47c77: `guren add auth` (and `guren make:auth`) no longer fails on an app whose sources already bind mail. Before, `guren add mail` followed by `guren add auth` stopped on `config/mail.ts already exists` after writing the auth controllers, pages and model, and `--force` replaced the app's mail config with the auth scaffold's. When a `defineMailConfig()` definition or a provider binding `mail` is in `app/`, `src/` or `config/`, the command keeps it, `--force` included: it writes no mail config or provider, registers none, and adds no MAIL*\*/SMTP*\* keys. The password reset mail sends through that binding, and the Next steps no longer ask you to register a mail provider. `guren add mail` after `guren add auth` is fixed the same way and writes only its sample mailable; under `--force` it too keeps any existing binding, its own included, so delete the file to have it written again. Both commands warn when they can tell that `createApp()` lists the kept provider or definition in neither its `providers` nor its `config` array; a module's binding, a spread, a barrel import or a path alias other than `@/` is not judged.

  `make:auth --oauth-only` no longer lists `app/Providers/MailProvider.ts` and `config/mail.ts` among the password-only files to delete, since `guren add mail` writes the same paths. It names them apart and says to delete them only if nothing else sends mail.

  The `add` blueprints and `guren check`'s session binding rule no longer take a `*.test.ts` file under `app/`, `src/` or `config/` that fakes a service (`container.instance('mail', fake)`) for the app binding it.

- cb35986: Separate code generation command definitions and output formatting from artifact generation order, preserving CLI options, overwrite behavior, and progress reporting.
- 3a09114: Separate check, audit, and gate command definitions from the builtin registry while preserving option handling, report output, and exit-code behavior.
- d1882bb: Separate plan command definitions from the builtin CLI registry while preserving arguments, output, and application loading behavior.
- 0c58c15: Boot queue applications through the shared runtime loader before resolving their driver, propagate boot failures, and remove worker signal handlers on completion or failure.
- f3a4b6f: The CLI joins the introspected app's routes to the routes file's definitions on the `module` each definition carries, instead of a list of module names kept beside the definitions. With an older `@guren/server`, which does not name the module on a route, `loadRouteDefinitions()` still records it from the module that registered the route.
- 8e635ef: Share application entry loading across runtime commands and let the CLI report dev/console startup and queue retry failures instead of exiting inside those operations.
- cb49e13: Separate agent tool and token command definitions from the builtin CLI registry without changing their behavior.
- 3cdb312: `guren codegen` binds each imported name once in `.guren/data.gen.ts`. Two resources importing the same type in different statement shapes (`import type { PostRecord }` in one, `import { type PostRecord }` in the other, or a list one of them shares) each contributed an import line, and the second was a duplicate identifier `bun run typecheck` rejected. The first import of a name is kept as written and later ones are dropped; a statement partly bound already is re-emitted with the rest. A resource importing a name the block already binds from another module is emitted as the `import('…')` reference to its own exported payload, the fallback an uncopyable body already takes; when the payload is not exported it is omitted with a warning naming both files.
- e08047c: `createForceHttpsMiddleware()` no longer redirects an agent tool call. A tool call re-enters the app through `app.fetch` on the origin its caller reached: `http://` for an MCP endpoint behind a TLS-terminating proxy, and `http://localhost` for durable agents, `guren tool:call`, `TestApp.agent()` and in-process AI agents with no `APP_URL`. The middleware answered it with a 301, which the dispatcher reports as a successful result reading `HTTP 301 (Location: https://…)`, so in such an app every tool call returned that line instead of running.

  The middleware now lets through only the `Request` object `buildToolRequest()` built in this process, matched by object identity. A request off the wire, or a copy of a dispatched one, is still redirected whatever headers it sends, `X-Guren-Agent-Surface` included. `guren tool:call` and `TestApp.agent()` now dispatch that object instead of a copy, and `guren tool:call` fetches its CSRF token on `https://localhost/`, which force-https serves rather than redirects.

- d1b6d1a: The `guren-new-app` agent-catalog skill now says what `bunx guren` does outside an app: the npm `guren` package is a placeholder that prints how to create an app and exits 1, and the real command comes from the app's local `@guren/cli`.
- 0c22361: The introspection child now ends itself when the CLI that started it is gone, and two seconds past the CLI's introspection timeout. An app that computed synchronously without yielding starved the child's stdin watch, so a child whose CLI had died kept spinning at full CPU until killed by hand.
- 94c6966: `guren codegen --introspect`, `guren context` and the route contract check in `guren check` now pair a route two unprefixed modules both register within its own module. Before, a module order that differed between `createApp({ modules })` and the `modules/` directory handed one module's route the other's Zod: codegen and context rendered the wrong schema types, and the route contract check judged a params schema against the wrong route.
- 02704dc: `guren make:feature` and `guren add resource` check every file they would write before writing the first one. When any already exists, the command lists them all and writes nothing (`add resource` leaves `db/schema.ts` and `routes/web.ts` untouched too), instead of stopping at the first one with the files before it already written. `--force` still overwrites. With `--test`, an existing `tests/<Name>.test.ts` is now reported like any other file in the way rather than skipped without a word.
- 02fca62: A module's entry file is found by the rule `import '../modules/<name>'` resolves by: the directory's `package.json` `main`, then its `index` in any of `.ts`, `.tsx`, `.mts`, `.js`, `.jsx`, `.mjs`. `guren check --arch` already judged a module's surface this way, but descriptor reading knew only `index.ts` and `index.js`, and route loading (codegen, `guren audit`, the OpenAPI spec) imported `modules/<name>/index.ts` by name. A module kept in `index.tsx` or `index.mts` passed the arch check while the route-wiring, config and console checks read it as having no descriptor, `make:command --module` registered nothing in it, and route loading skipped it with a warning naming a file that was never there. `make:feature --module` and `make:command --module` now point their next steps at the module's actual entry and routes files, and `make:command` prints the console import as `'../modules/<name>'`. The warnings now name the file they imported, and a module with no entry file is reported as such. A module's `./routes` entry resolves the same way, so `routes.tsx` and `routes.mts` are found too.
- 74b5bd4: `guren plan:approve` warns, without refusing, on an `alter` whose readable planned properties all read `match` at approval (RFC 0030 §6): no such property can show its change, so the element completes only through a behaviour that reaches it or a waiver. The warning is judged on the approval entry's readings and listed under `heldAlters` in `--json`.
- 52cc8fa: A plan's `commands` are now checked against an allowlist (RFC 0030 §8). A command passes only as `guren <subcommand>` or `bunx guren <subcommand>` naming a generator (`make:*` other than `make:migration`, `lang:publish`, `add <blueprint>` other than `add plugin`), with arguments free of shell syntax, absolute paths and `..` segments. Anything else is a failing `plan:command` check, which `plan:render` shows beside the command and `plan:approve` refuses. `plan:next` hands out no step of a plan carrying such a command, draft or approved, and `guren check --plan` warns about an approved plan that carries one. A plan that listed `bun run db:migrate` or another shell command under `commands` now fails approval until the command is removed; the `data` step's verify commands already run the migration.
- 1c83249: `guren plan:verify` now fingerprints every file under the project's `routes/` for a planned entry route, not only the entry routes file. A route declared in `routes/comments.ts` and registered from `routes/web.ts` used to stay `verified` after `routes/comments.ts` changed; it now reads `drifted`, as a module's routes already did. A step verified before this release reads its routes `drifted` in `plan:status`, naming the files that run did not fingerprint, until `plan:verify --step` runs it again.
- 43523fa: `plan:status` and `plan:close` no longer suggest adding a behaviour for an element `plan:verify` cannot fingerprint. A behaviour added to the plan would still leave such an element held as unfingerprinted, so both now name only `plan:waive` for it.
- 3858844: `plan:status` and `plan:close` no longer tell you to add a behaviour for an element a planned step's behaviours already reach. When that step's verified run no longer holds (a fingerprinted file changed, or it never ran), the note names the step and says to run `plan:verify` on it, matching the remedy line `plan:close` prints below it.
- 4ef63b3: `guren plan:verify` now fingerprints the files an element's `wired` verdict rests on, not only the files the element is declared in: the routes dispatching to an action, the controllers returning a page and their routes, the actions validating with a validator and the routes whose contract holds it, the files using a side effect, and the entry file `createApp()` is read from (plus a module's descriptor). A module's route also takes every routes file of the application, since the entry's and another module's routes may shadow it. Rewiring an action's route to another controller, or dropping the `this.validateBody()` or `this.inertia()` call that wires a validator or a page, used to leave the step's record standing while `wired` no longer held; the step now reads `drifted` and `plan:next` hands it out again. A step verified before this release reads its wired elements `drifted` in `plan:status`, naming the files that run did not fingerprint. `plan:next` still counts that step done, so run `plan:verify --step` on it by hand.
- 5d8aa8e: Scaffolding commands now check all the files they would write before writing the first one, as `guren make:feature` already did. When any already exists, the command lists them all and writes nothing. It used to stop at the first one, leaving the files before it behind, with an error that suggested `--force`, which would also overwrite your own files.

  - Covered: `make:auth` / `add auth`, `add oauth`, `add admin`, `add storage`, `add attachments`, `make:module` and `deploy`. Also `add mail`, `add events`, `add queue`, `add notifications`, `add broadcasting` and `make:ai-agent`, which used to write their sample class or agent before the rest.
  - The refusal names every file in the way, and marks one that a flag such as `--test` added. Single-file `make:*` commands refuse in the same words. `--force` still overwrites.
  - Blueprints meant to be re-run to repair a partial install (`add session`, `add cache`, `add schedule`, `add ai`, `add prototype`, and the attachments config) still skip the files already there.
  - A dangling symlink now counts as a file in the way. A path the CLI cannot check (a parent that is a file, a directory it cannot read) is reported before anything is written.

- Updated dependencies [81054e0]
- Updated dependencies [da3686f]
- Updated dependencies [2a784c4]
- Updated dependencies [cd37480]
- Updated dependencies [4fac4c3]
- Updated dependencies [e08047c]
- Updated dependencies [a01f75e]
- Updated dependencies [4097977]
- Updated dependencies [c549bca]
- Updated dependencies [203d25d]
- Updated dependencies [122e175]
- Updated dependencies [9cd5e44]
- Updated dependencies [a17e68b]
- Updated dependencies [f3a4b6f]
- Updated dependencies [7251c60]
  - @guren/server@2.27.0
  - @guren/orm@2.13.0

## 2.27.0

### Minor Changes

- 002d087: `guren check`'s config wiring reads `defineModule({ config })` (RFC 0002). A definition under `modules/<name>/config/` that no array lists is reported as `config-unwired` with its module's descriptor as the place to list it, a module's list counts as wiring only while `createApp({ modules })` lists that module, and a key two read arrays define is a `config-duplicate-key` failure, which the boot would refuse. For a module `createApp({ modules })` mounts or may mount, a config array this cannot read whole (not a literal, a spread in the descriptor, a descriptor that is not a `defineModule({ … })` call, or a `createApp({ modules })` it cannot trace, including options spread where `modules` may hide) reports nothing for the whole app, as an unreadable root array already did, since such an array may list any file. A computed key now counts like a spread in `createApp({ … })` and in a module descriptor: it may be `modules`, `config` or `routes`, so the config wiring and the module route-registrar check report nothing rather than reading the key as absent. A definition in an unmounted module whose descriptor cannot be read is reported with mounting the module as the fix.
- 002d087: `guren check --plan` (RFC 0030 §8) reports approved, unclosed implementation plans whose elements `plan:status` calls drifted, two such plans that change the same model, table, column, controller, action, route, endpoint or page, two plans sharing a slug, and a draft with approvals beside it (a plan that lost its baseline). Plans are found as the app root's `*.plan.json` and `plan.json` / `*.plan.json` under `docs/plans/`; a plan, approvals file or directory that will not read is reported, including an unreadable approvals file beside a draft. It runs only under `--plan`, since judging a plan imports the app's `db/schema.ts` and every validator file; plain `guren check`, `check --ci` and `guren gate` are unchanged. Every result is advisory, so `check --plan` exits 0.
- 002d087: `guren make:feature --factory` writes a model factory in `db/factories` beside the model, the same file `make:factory` generates. The `withFactory` option of `makeFeature()` was declared but never read, so passing it changed nothing; it now writes the factory.
- 002d087: `guren make:module` keeps a root schema object complete. When `db/schema.ts` keeps an aggregate for drizzle (`export const schema = { … }`), the module's `db/schema.ts` gets its own (`export const billingSchema = {}`) and the root object spreads it. `guren check` now reports a module table the root object neither lists nor spreads, which it used to pass in silence, and no longer loses the root object when it spreads a module aggregate or lists a table imported from a module. The module re-export check reads `export … from` statements instead of any mention of the module's path, so an `import` alone no longer counts as the re-export. A module's object is identified by the root object spreading it, so the scaffolded one needs no `typeof`. An app that ran `make:module` before this release and keeps a root `schema` object now gets a warning per module table until it spreads the module's aggregate or imports and lists those tables by name. A type-only `export type … from` is not a re-export of the module's tables; a named value re-export of any of them is taken as re-exporting the module. `make:module` leaves the root object alone when it already binds the module aggregate's name, and `export * as name from` is not a re-export of the module's tables.
- 002d087: `guren plan:next`, `plan:verify` and `plan:waive` refuse a plan that carries a baseline when no approval beside it names its current hash (RFC 0030 §4): a plan edited after it was approved, or one nobody approved. The refusal names the hash and says to run `guren plan:approve`. An approvals file that will not read refuses too, and so does a draft with approvals beside it, so deleting `baseline` does not get past the check. Other drafts keep their behaviour, and `plan:waive --remove` still withdraws a waiver whatever the plan says. The Stop hook no longer verifies such a plan: it lets the stop through and records the step as stalled, which `plan:next` drops once the plan is approved. `plan:status` reports `approval` (approved, unapproved, baseline-removed or unreadable) and still exits 0. `plan:close` refuses through the same check.
- 002d087: `guren plan:approve <plan>` approves an implementation plan (RFC 0030 §4). It refuses while a reference check fails, a question is still open, or the working tree has uncommitted changes other than the plan and its own records. A section of the application other than validators that cannot be read also refuses, since its elements would never get a context hash, unless `--allow-unstamped` is passed. A draft has its `baseline` stamped once and written into the plan file: `rev` is the application's `HEAD` (outside a git repository, or before the first commit, the command refuses) and `contextHash` holds one hash per element the reference checks judge by name. A plan that already carries a baseline, as a revision carries its parent's, is never restamped. The approval, `{ hash, approvedAt, approvedBy }`, is recorded beside the plan in `approvals.json` next to a `docs/plans/<slug>/plan.json` and in `<slug>.approvals.json` next to any other plan; approving the same hash again writes nothing. `plan:status` now reports, for a plan with a baseline, whether each element is fresh (at its stamp, or where the plan's own work leaves it), stale, unstamped or unjudged, and names the elements that depend on a stale one.
- 002d087: Add `guren plan:close`, the end of the RFC 0030 loop. It refuses a plan whose
  current hash nobody approved, and one with an element that is neither verified
  nor waived, judged the way `plan:status` reports it. A closed plan leaves
  `docs/plans/<slug>.md`, an OKF document naming the entities it touched, and a
  draft block per section of each entity's `docs/entities/<Entity>.md`: purpose,
  rules citing the acceptance ids that verify them, waivers, non-goals and a
  history link. The blocks sit between `<!-- guren:plan … -->` markers, so a
  second close rewrites only them, and nothing outside the markers is touched. The
  plan file, its approvals and its decision log stay where they are. `--dry-run`
  prints what would be written.

  `guren docs:graph` now draws each acceptance id as a `test` node that
  `verifies` the documents citing it as `(AC-comments-4)` and the entity its id
  names, and the docs viewer shows them. `guren check --docs` warns on a citation
  no test title carries, on a test id its entity's documents never cite, and on a
  Rules item in an entity document that cites no id. The three are advisory, so
  `check --ci` and `guren gate` do not fail on them.

- 002d087: `guren plan:render` shows Impact (RFC 0030 §2) on every card that changes something the application already has: the routes, `ApiRoutes` entries, agent tools, relationships, resources, policies, controller actions and tests hanging off it, and, for a column, the controllers, resources and pages that read it on the model's records. The column reads come from a new static scan that follows a record from a query on the model class, `this.model()`, `this.resource` or a record type annotation, counts the column names a query spells and the columns `create`/`update` write, and never reads a comment or a string. Impact is labelled a lower bound: an empty list means nothing was found, and a reader that could not look says so. An altered route or action whose application route publishes an agent tool is now flagged breaking even when the plan does not declare the tool.
- 002d087: Add `guren plan:next <plan> [--app <dir>] [--json]` (RFC 0030 §7), the front of
  the implementation loop: the first step in task order whose record under
  `.guren/plans/` does not stand, printed with the elements it completes, the
  acceptance behaviours it writes or must see pass, and its verify commands, never
  the whole plan. It runs nothing and loads no application. It refuses a working
  tree with uncommitted changes unless they are the marked step's own, since one
  step is one commit, and it marks the step in the state file
  (`active: { plan, step, startedAt, continuations }`), clearing the mark once every
  step is verified. The `.gitignore` written beside the state now ignores itself,
  so a verify leaves the tree as clean as it found it.

  The harness Stop hook (`gate-on-stop.ts`, delivered by `agent:sync`) now verifies
  the marked step after the gate, on every stop, and blocks the stop while the step
  is not verified: up to three continuations, then it gives up and says why. It
  gives up at once when the step or an element it owns is `blocked` (the
  environment's verdict), and on a stop that follows a blocked one when nothing
  about the step's record changed. The stall is recorded on the mark with the
  reason and the last output, and sticks until the next `plan:next` reports it and
  returns the step again with a fresh mark. Cursor gets the findings as a follow-up
  message, bounded by its `loop_count`, and a stall on stderr.

  The harness gains the `plan-implement` skill: `plan:next` → implement exactly
  that step → `plan:verify --step` → one commit, with what each step kind asks
  for, what a stall means, and the `code-review` subagent at the end of a task.
  `planStopHookFindings()` and `MAX_STEP_CONTINUATIONS` are exported for the hooks.

- 002d087: `guren plan:render` writes a page that speaks `en` and `ja`. Both dictionaries are
  embedded in the file, so the page switches between them with no request, and
  remembers the choice. `--locale <en|ja>` picks the language it opens in; without
  it the plan's `locale` decides, then the application's `createApp({ i18n })`
  fallback, then `en`.

  Only the page's own words are translated: section names, labels, review controls
  and the sentence frames around plan data (`{actor} が {route} を呼ぶ`). Plan text,
  check results and the column fact line (`pk`, `null`, `references`) stay as
  written. `<html lang>` follows the plan, and every translated element carries the
  `lang` of the language it is in.

  `planBreakingChanges()` results name their reason as a dictionary key (`reasonKey`,
  `reasonValues`) in place of an English sentence, which is how the page words a
  breaking change in either language.

- 002d087: `guren plan:render` now runs the RFC 0030 §2 checks it renders. The command reads
  the application state through the scanners the other commands use, validates the
  plan against it, and hands the results to the page, so the pinned "needs
  attention" block and the per-element check rows carry real findings instead of
  being empty. A failing check never stops the render: the page is where someone
  reads what is wrong with the plan. A section the scanners could not read (an app
  with no `db/schema.ts`, an unreadable routes file) still renders, carrying the
  warning that says so.

  `--app <dir>` names the application root the checks are read from, spelled as
  `spec:generate` and `docs:graph` spell it. The plan file itself stays resolved
  against the working directory: `--app` is the application, and a plan may be
  reviewed from wherever it was written.

  The command's own duplicate-id warning is gone. The same rule is one of the §2
  checks, which reports it beside the element on the page, so the finding now has
  one spelling rather than two.

  The page's feedback document has a reader for the revise command a later release
  adds; nothing calls it yet. It takes a file or standard input, and at most 5 MiB,
  counted as the document arrives, which is far above a feedback document and low
  enough to stop a log or a binary piped in by mistake.

- 002d087: Add `guren plan:render <plan.json> [-o <file>]` (RFC 0030 §3): an implementation
  plan rendered as one self-contained HTML file, written beside the plan. The page
  opens from disk and makes no request of any kind — no CDN, no fonts, no Mermaid,
  and a `default-src 'none'` content security policy that allows only its own
  inline style and script. It shows the questions the plan could not decide as a
  form with the assumed answer preselected, a tab per section with a per-entity
  filter and a "changes only" toggle, an ER diagram drawn from the plan's own
  models and foreign keys, acceptance behaviours as Given / When / Then, failed
  checks and breaking changes pinned to the top, and an approve / request-changes
  toggle per element whose "Export feedback" button downloads `feedback.json`.

  Every string in a plan is model output, so the page treats all of it as hostile:
  the data travels as a JSON block with `<`, `>`, `&`, U+2028 and U+2029 escaped as
  `\uXXXX`, and the template writes it with `textContent` only. No plan string ever
  becomes an `href`, and in-page anchors are built from ids the schema validated.

  The command has no producer yet, so it is undocumented until one exists.

- 002d087: For a plan with a baseline, `guren plan:next` now holds the steps whose context went stale since approval (RFC 0030 §4). A step that owns a stale element, whose own elements and behaviours name one, or that owns a column or action of a stale model or controller is listed under `held`, with the element, how the step depends on it and what the reference checks say against the application now; the steps after it in its task, or in a task waiting for it, are listed as waiting. It returns the first step that is neither. When every step left is held or waiting it returns no step, says a person decides, and still exits 0; the mark is cleared unless it carries a stall on a held or waiting step, which stays for the next run to report. Reading the application imports the routes file; a draft is never read, and an unstamped or unjudged element, or an application that cannot be read, holds nothing. What the marked step owns is its own work in progress and holds no step, stalled or not. The Stop hook gives up on the marked step when its context has gone stale, and records the stall on the mark for `plan:next` to report. `plan:verify` reports the baseline's freshness and the stale context of the steps it ran (`staleContext` in `--json`) without changing their outcome. `plan:status` now also names the elements that reference an unstamped or unjudged element.
- 002d087: Add `guren plan:status <plan> [--app <dir>] [--json]` (RFC 0030 §6), the static
  half of plan status. It compares an implementation plan with the code and reports
  one state per element (`planned`, `present`, `wired`, `drifted`, `unjudged`,
  `blocked`) with a `match` / `differ` / `unknown` verdict per planned property.
  Like `check` and `doctor` it imports the routes file, and it reads `db/schema.ts`
  through the runtime reader with the static reader as fallback; it boots nothing,
  runs no test and needs no database.

  A property no reader can see is `unknown`: it never counts towards `present`,
  never satisfies a `drop`, and is listed per element as "planned, not checkable".
  `wired` needs evidence that the application mounts what the CLI loaded, read from
  `createApp({ routes, modules })` in the app entry; without it the element stays
  `present` with the reason. For a validator the evidence must be a use rather than
  a mention — `this.validateBody/Query/Params(` in a mounted action, or a mounted
  route whose _registered_ contract schema is the exported symbol itself, matched by
  object identity — since an identifier can be named by a leftover import, in a type
  position, in an object nobody passes or in a branch nothing reaches. A planned
  `body` / `params` / `query` validator on an action is read the same way, so an
  action whose only planned property is a validator its body merely mentions is
  `unjudged` rather than `wired`. An element's optional `module` is compared in both directions, so
  a same-named element in another app root neither satisfies it nor is satisfied by
  it. The command exits 0 for any computed status and non-zero only when the plan
  cannot be read or does not match the schema.

  `judgePlan()` in `src/plan/status.ts` is the pure judge; `verified` and `waived`
  are part of its state type and are left for `plan:verify` and `plan:waive`.

- 002d087: `guren plan:render` lists, under a changed route, action or model, the `TestApp` requests in the existing tests that reach its routes (RFC 0030 §2). The requests are read statically from each test file and matched against the route graph. A request whose path is built at runtime, or made on what an imported helper returns, is named instead of guessed. An altered or dropped route that no `TestApp` request reaches gets a note saying so. Tests named after the model or the route's controller are listed beside them, labelled as matched by file name.
- 002d087: Add `guren plan:verify <plan> [--step <id>] [--app <dir>] [--timeout <s>] [--ci] [--json]`
  (RFC 0030 §6), the executing half of plan status. For one derived step, or every
  step in task order, it runs the step's verify commands (`codegen`, `typecheck`,
  `db:migrate`, `guren check`, and the tests) and records the result under
  `.guren/plans/<slug>.state.json`, which it git-ignores through a `.gitignore`
  written beside it: a verification is a fact about one environment, and a fresh
  clone sees every element as at most `wired` until it has run there.

  Every step's verify list now opens with `codegen`, so a step verified on its own
  does not fail on a fresh clone's missing `.guren/*.gen.ts`; once `codegen` has not
  passed, the rest of the list is not run. A whole-plan run leaves alone a step
  whose record still stands and reports it as skipped; the record is git-ignored,
  so that is the incremental loop's, and a fresh checkout reports the `tests` step
  `failed` once the implementation exists. Tests are `bun test
--reporter=junit` on the files whose source carries the step's acceptance ids,
  selected by file and never by `-t`; `tests` passes when every behaviour passes and
  the run exits 0, `tests:fail` when every behaviour has a case and each case
  failed. What cannot run here is `blocked`, never a failed implementation: a script
  `package.json` lacks, a tool the shell cannot find, a command that timed out, a
  migration whose output names an unreachable database, a check that threw. A step
  is `verified` when every command passed and every element it owns is at the state
  its kind completes at (`wired` where it has a mount point, `present` otherwise and
  for a `drop`, or `unjudged`); one with a passing run and an element still
  `planned` is `incomplete`, listing them.

  Each record carries a fingerprint: the SHA-256 of every file the readers found
  the step's elements in, plus the test files, and the environment it ran in.
  `plan:status` now lays the records over its result: an element of a verified step
  is `verified` while every fingerprinted file still hashes the same and `drifted`
  once one does not, naming the file; an element that exists in files none of
  which the record covers is not lifted, since that result could never expire,
  while a `drop` lifts on the step alone and an `unjudged` element only from a step
  with behaviours, and a record from
  another plan or revision is reported as stale and lifts nothing. For that, every
  element in the status report carries `files` and `completesAt`, and the summary
  counts all eight states.

- 002d087: `guren plan:waive <plan> <element-id>... --reason "<text>"` accepts elements of an approved plan incomplete (RFC 0030 §6). The waiver goes into a decision log beside the plan, committed with it: `decisions.json` next to a `docs/plans/<slug>/plan.json`, `<slug>.decisions.json` next to any other plan. It names the plan's hash, so a revision inherits none of them. `plan:status` reports a waived element as `waived` unless its step already verified it, `plan:verify` leaves it out of the step's judgement, and the implementation loop moves past a stall that a person has accepted. `plan:next` lists a step's waived elements apart from the ones it must implement, and it and the Stop hook report a log they could not read rather than judging silently as if no waiver were taken. `--remove` deletes a waiver by element id alone, so a revision can withdraw one whose element it dropped, and the step that rested on it is verified again rather than skipped.
- 002d087: `parseSchemaTables()` reads more of a Drizzle schema (groundwork for RFC 0030).
  `SchemaColumn` gains `unique`, `default` (the database default as written,
  never evaluated: `value`, `sql`, `now` or `random`) and `runtimeDefault` (the
  source text of a `$defaultFn()` / `$default()` argument).
  `SchemaTable` gains `constraints`, read from the factory's extra-config
  callback in both its array and object forms: `index`, `uniqueIndex`, `unique`,
  `primaryKey`, `foreignKey` and `check`, each with its name and column property
  names. What the parser cannot follow is marked instead of reading as absent:
  `opaqueBuilder` on a column whose chain does not start at a builder imported
  from drizzle, `opaqueColumns` on a table whose columns carry a spread or a
  computed key, `opaqueConstraints` on an extra config built elsewhere, and
  `opaqueColumns` / `opaqueName` on a constraint written with expressions.
  A column or a table declaration wrapped in `as` / `satisfies` is now read
  instead of skipped, so the ER spec view shows such a column's real type.

### Patch Changes

- 002d087: `guren add ai` installs `ai@^7.0.106`, the first release with `experimental_evaluate`, which `@guren/plugin-ai`'s evaluation models need.
- 002d087: Consume password reset and email verification tokens atomically before invoking application updates. Replace tokens per normalized email atomically so concurrent reissuance leaves only one valid token. Memory and Redis stores implement the new operations; custom stores must implement `replace` and `consume` to use the issuance and completion helpers. Failed updates require a new token.

  Generate password reset controllers that use the atomic completion helper. The helper only requires a provider's credential lookup, allowing applications to use their existing record types.

- 002d087: Guren is now tested on Bun 1.4.2 as its primary runtime; Bun 1.3.14 keeps a non-blocking CI lane. `guren doctor`'s Bun check and `guren upgrade`'s compatibility warning now judge against the oldest line CI still runs (1.3), not against 1.1.0 and 1.0.0: Bun 1.0 to 1.2 reads as a warning ("tested on Bun >= 1.3.0 only"), so `guren doctor --strict` exits non-zero there.
- 002d087: `guren check` warns when a controller passes `defer()` in `this.inertia()` for a prop the page's `Props` declares as required (no `?`, no `| undefined`): the controller may pass a deferred value for any prop, so the call typechecks while the initial visit hands the component `undefined`. The props literal is read by AST; a spread, a non-literal props argument in an action that calls `defer()`, and a `Props` the reader cannot close are reported unverifiable rather than passed. Advisory, so `check --ci` and `gate` never fail on it.
- 0fdf11f: Separate database command definitions and result reporting from the builtin registry, preserving production protection, dry-run behavior, and reset sequencing.

  `db:reset --json` and `db:fresh --json` no longer print "Dropping all tables..." to stdout ahead of the JSON result, and the production refusal of `db:seed`, `db:reset`, `db:fresh`, `queue:retry` and `queue:flush` now reports through the CLI's error path instead of exiting from inside the command.

- 002d087: Every one-shot command now ends the process when it finishes, after stdout and stderr are flushed. Commands that import app code (`plan:status`, `plan:render`, `plan:verify`, `check`, `audit`, `context`, `route:list`, `tool:list`, `doctor`) used to print their output and then never exit when a routes or schema module left a timer or client open at import, such as a module-level `new MemoryRateLimitStore()`. `dev`, `tool:dev` and `console` keep running as before, and a plugin's command that succeeds is left to end on its own. Because the exit now waits for output to be written, a stdout pipe that nobody reads keeps the command waiting where it used to lose the output past 64 KB.
- 002d087: Separate generator command definitions from the builtin registry while preserving command order, options, help text, and execution behavior.
- 002d087: `make:exception` now rejects a `--status` that is not an HTTP error code (400–599) instead of writing `super(NaN, message)`, and `make:test` reports an unknown `--runner` as a usage error instead of exiting the process from inside the command.
- 002d087: The static schema reader now recognises column and constraint builders imported from `@guren/orm/drizzle/pg`, `/mysql`, `/sqlite` and the mixed `@guren/orm/drizzle` barrel, the imports every scaffolded app uses. It used to trust only `drizzle-orm/*` imports, so in a scaffolded app every column read as an unknown builder: the runtime schema reader could not attach the builder name to any column (`guren plan:status` judged column types from the SQL type alone), its static fallback reported column types and modifiers as unknown, and indexes and unique constraints in a table's extra config were not read.
- 002d087: `guren codegen` reads a parenthesized object alias (`export type PostResourceData = ({ id: number })`) as the object type it is, instead of refusing it as "not a plain object type". A body composed after the parentheses (`({ … }) & Other`, `({ … })[]`) is still refused with the existing reason.
- 002d087: The harness `code-review` agent runs on `opus` at `effort: high` instead of `sonnet`. `agent:sync` replaces `.claude/agents/code-review.md`, a local edit to it included, and lists it as replaced; `agent:sync --dry-run` shows that first.
- 002d087: List only the page component extensions the client can render. `guren context`,
  `spec:generate` and `plan:status` no longer report a `.ts` or `.js` file under
  `resources/js/pages/` as a page: the scaffolded client entry globs that directory
  for `.tsx`, and codegen registers `.tsx` and `.jsx` in `.guren/pages.gen.ts`, so
  such a file is not a page the app can load. An app that keeps such a file and
  commits `docs/spec/` should re-run `guren spec:generate`: until then
  `guren check --spec`, `check --ci` and `guren gate` report `screens.md` as out of
  date.
- 002d087: `make:command` now reads the result of the import patch it applies after registering the command: when the import cannot be added, it prints the reason and the import line to add by hand instead of reporting the command as registered over a file that names an identifier it never imports. A new `guren/no-discarded-patch-result` rule in `@guren/cli/oxlint` reports a call to a `PatchResult`-returning helper whose result is discarded.
- 002d087: `make:command` now registers the command and adds its import in one write, through a new `addEntryWithImport()` in the patch helpers that `addArrayOptionRegistration()` shares: an entry that cannot be placed leaves the file untouched, and an entry already listed gets a missing import restored. The `guren/no-discarded-patch-result` rule also covers the helpers returning an `EntryWiring`.
- 002d087: `make:job` and `make:notification` pin the name a job or notification is stored under, as `make:event` already does. A new job declares `static override jobName = '<ClassName>'`. A new notification extends `Notification` and overrides `get type()` to return its class name on that class alone, so a class a bundler renames still resolves from queued messages and stored records. The pin equals the class name that was the default, so nothing already queued or stored changes key; a subclass, which inherits the getter, resolves by its own class name as before instead of taking its parent's key. Existing jobs and notifications are unaffected: only files scaffolded from now on carry the pin.

  The notification scaffold was a plain class, so `notifications.send()` and `registerNotification()` rejected it at compile time. It now extends `Notification`. Its `toMail()` returns `text` instead of `body`, a field `NotificationMailMessage` does not have, which the mail channel dropped. Its `toDatabase()` returns the data alone, since the database channel already records `type` beside it.

- 002d087: `guren make:migration` runs the drizzle-kit the application installs, found in its `node_modules` or a parent's, instead of `bun x drizzle-kit`, which fell through to npm's copy when the app had no `.bin` link. With none installed it stops and asks for `bun install`. drizzle-kit now runs under Bun, so a `drizzle.config.json` loads where Node refused to import it. The scaffolders that generate a migration (`guren add session`, `add oauth`, `add ai`, `make:auth`) find a hoisted drizzle-kit the same way, where they used to look only in the current directory's `node_modules`.
- 002d087: Compile every `make:*` generator's output in the test suite, and fix the three defects that gate found: `make:factory` now imports its model's record type and types the factory over it (`Factory<PostRecord>`, whose `definition()` returns the record's attributes) instead of naming a `Post` it never imported; `make:module`'s empty `db/schema.ts` is a module (`export {}`), so the root schema's `export *` no longer fails typecheck until the first table lands; `make:controller` passes the page title through the Inertia render options rather than as a prop the `make:view` page does not declare.
- 002d087: Tighten the acceptance-behaviour reader (RFC 0030 §6): `planAcceptanceIds()` returns distinct ids again, each behaviour of a case naming two ids gets its own record, an undeclared id is cut short before it reaches a display channel, and the XML subset reader takes every limit from its caller and raises a junit-vocabulary failure under its own error type.
- 002d087: Add the acceptance-behaviour aggregation `plan:verify` will read (RFC 0030 §6): one status per behaviour from a `bun test --reporter=junit` report, with a strict reader that reports anything it cannot read as blocked.
- 002d087: `plan:status` no longer completes an `alter` on a planned property the application already held when the plan was approved. `plan:approve` records how each planned property of every `alter` read (on the approval entry, carried over to later approvals of the same baseline), and a match counts only against a reading that was a `differ` or `unknown`. An approval with no readings, such as one recorded before this release, leaves the `alter` `unjudged` until `guren plan:approve` is run again, which records the missing readings on the existing entry.
- 002d087: Draw a plan's flows on the `plan:render` page (RFC 0030 §3). A "Flows" tab holds
  one card per flow, with the graph drawn as inline SVG from the placement
  `layoutPlanFlows()` computed: a box per step with its kind, an arrow per edge with
  its label, an `async` edge dashed, and an edge that closes a cycle routed in a lane
  of its own under the grid. A forward edge that a box stands in the way of takes a
  lane over the grid instead, and a label cut to fit keeps its whole text as the tip.
  A step that names a plan element links to that element's card; a step looping to itself is reported by the checks and not drawn.
  Flows print as a section, follow the "changes only" filter, and scroll inside
  their card on a narrow screen. Labels are written as text and the only link a flow
  produces is an in-page anchor built from a schema-validated id.
- 002d087: The plan commands no longer point at commands that do not exist yet. The rendered plan page tells a reviewer to hand `feedback.json` to the agent that wrote the plan, or to apply the comments by hand, and then to run `plan:render` and `plan:approve`, instead of printing a `guren plan --revise` command. `plan:next` says which elements a scaffold would generate without claiming a generator writes them, and its advice for a held step names what works today: undo the change, or edit the plan so it states what the application holds now and approve it. A stall's advice says to edit the plan rather than to revise it. `plan:verify --step` no longer says `plan:render` lists step ids.

  `plan:next` no longer refuses to run because of the page `plan:render` writes beside the plan. The plan, its approvals and its decision log still count as uncommitted changes: they are committed records, and a waiver in the log changes which step `plan:next` returns.

- 002d087: The plan page `guren plan:render` writes is now built from TypeScript modules typed against the plan schema, bundled into the same single self-contained file. The page refuses a plan whose `planVersion` it was not built for and says so, instead of drawing the fields it happens to understand.
- 002d087: `guren plan:approve` re-approves an edited plan whose own elements are already built. On a plan that carries a baseline, a collision or an absence no longer refuses on an element that was stamped at the state the plan starts it from and that the application now reads exactly as the plan leaves it (an added name that exists, a renamed or dropped name that is gone); the report lists those elements as `builtByPlan`, and `plan:render` shows the same findings as passes. A collision the plan did not build still refuses: its table declared by another app root, a revision turning an existing element into an add of that name, or an add retargeted onto a name the application already had. `plan:status --json` carries the difference as `basis` on a fresh verdict; the text output is unchanged. A draft is judged as before.
- 002d087: Read plan references from one table, and judge `guren plan:render`'s checks per app root.

  `plan/references.ts` now holds every place a plan element names another by id. The §2
  reference checks, the task derivation and a revision's dangling-name rule all read it,
  and a test holds the table to the plan schema's id-typed fields, so a reference added
  to the schema cannot go unchecked in one of the three.

  The checks against the application now read the app root a plan element names with
  `module`: a same-named model, controller, action, validator, resource or policy in
  another root no longer satisfies an `existing` nor collides with an `add`, and the
  finding names the root. A table name still collides across every root, since each
  module's schema is re-exported from the project's own `db/schema.ts` and lands in one
  migration set. Pages keep being judged by their id, since a module's pages sit in the
  project's own `resources/js/pages` under the module's name. An element's `module` must
  be a non-empty string: `""` never named an app root, and a plan carrying one now fails
  to parse. An `existing`, `alter`, `rename` or `drop` table the plan's own root does not
  declare is left unjudged, with its columns, rather than judged against another root's.

- 002d087: `plan:close` and `plan:next` send an element no behaviour can reach (a column, a command, a job, event, listener, mail or notification) to `plan:waive` alone, and no longer suggest adding a behaviour for it; the unreached note and an unjudged `alter`'s reason in `plan:status` say the same. A model `alter` that adds a relationship now completes on it: the relationship's type and target are read under the same keys before and after the work, so the reading taken at approval counts. An approval recorded by an earlier CLI holds the relationship under one combined key: run `plan:approve` again before writing the relationship, since after it the `alter` needs a behaviour or a waiver. An element lifted to `verified`, `drifted` or `waived` no longer carries the reason it was unjudged, and a match with no reading at approval no longer tells you to run `plan:approve`, which would record it as already held; that advice now appears on a planned property that still differs, where a re-approval before the work helps.
- 002d087: Plan revisions, the model-free core (RFC 0030 §4). `plan/revision.ts` defines a revision as `{ parent, ops, result }`, the ops schema a revising producer is held to, and `applyRevision()`, which rejects a revision whose ops do not reproduce `result`, leave the plan as it was, touch an approved element without `reopens`, or keep a question the feedback answered. A revision that reproduces neither its `result` nor a plan different from its parent is refused under two kinds, so a consumer can tell the operation at fault from a revision that changes nothing. `diffPlans()` computes the ops for a plan edited by hand. No command uses it yet.
- 002d087: `guren plan:status` no longer calls a route `wired` while a route registered before it, with the same method or `ALL`, answers every request its path matches (a planned `GET /comments/new` after `GET /comments/:id`). The route, and an action or validator only it reaches, stays `present` with a note naming the earlier route and the registrar that declared it, so `plan:verify` cannot verify it. A comparison the path matcher cannot make (a constraint or a `*`), two modules' routes, and a module's route while another module failed to load are reported unconfirmed rather than passed.

  `guren plan:close` now prints, under each element it refuses, the command that moves it: `plan:verify <plan> --step <id>` for the step that verifies it, fixing the code first where it is below its completion state, or `plan:waive <plan> <id> --reason` where no `plan:verify` run can lift it (no step verifies it, nothing of it can be fingerprinted, or no step's behaviour reaches an element none of whose planned properties matched). `guren plan:next`, once every step is verified, lists the same lines; its JSON `unverified` entries carry `moves` beside an optional `holds`.

- 002d087: `guren plan:status` now judges a planned validator's and resource's fields instead of reporting them as having no reader. A validator's fields are read from the exported schema: whether it declares the key, and, when every node from the export to the field is one whose meaning the reader models and means the same on every zod 4 release (a plain object; `optional`, `nullable`, `default`, `prefault` or `.required()` over a primitive or a `z.coerce.*`), the validated value's type, whether a client must send it, and `min`/`max`/`email`/`url`/`uuid` rules. Any other node (a transform, a refinement, a catch, a union, a pipe around the object) leaves those `unknown`, and a pipe such as `.pipe(z.email())` or, from zod 4.1, `z.stringbool()` is read for its type only. A match on a key's existence alone does not let `plan:verify` lift the element without a behaviour reaching it. A resource's fields are read from the payload type `guren codegen` reads. Every command that reads the plan's status (`plan:status`, `plan:verify`, `plan:next`, `plan:close`, `plan:approve` for a plan with an `alter`, `guren check --plan`, the Stop hook) now imports every validator file, not only when a route carries a contract schema.
- 002d087: `guren plan:status` judges three cases the RFC 0030 Part 2 measurements found wrong. An added element whose every planned property has no reader (a resource's fields, a policy's abilities) and which has no mount point reads `unjudged` rather than `present`. A planned `params` / `query` / `body` validator that a readable action body does not validate with, and no route contract holds, is a `differ` that keeps the action at `present`, never `wired`. And an element none of whose planned properties matched is lifted to `verified` only while a verified behaviour reaches it through the plan's references, so a listener nothing registers no longer reads `verified` on behaviours that never touch it.

  A plan with side effects or commands, or with another element that plans no property and that no behaviour reaches, now needs a waiver or a behaviour that reaches it before `guren plan:close` accepts it. A validate call on a chained or built schema (`this.validateBody(PostSchema.partial())`, `this.validateBody(z.object(...))`) names no exported validator, so it reads as a `differ` too. `plan:close` prints what holds each element it refuses, and `plan:next`, once every step is verified, reads the application with detail once to list the elements `plan:close` would still refuse.

  An element no verified behaviour reaches now reports that missing behaviour and stays `present`, even when one of its files changed since, where it used to read `drifted`.

- 002d087: `guren plan:status` reads a policy's planned abilities (`match` when the class declares the member, `differ` when it does not, `unknown` where the class may hold it unread) and judges a side effect `wired` when the application's source dispatches, registers or sends it. Mail and notification classes are discovered (`app/Mail`, `app/Notifications`) instead of reading `unjudged`. A side effect now completes at `wired`, so `plan:verify` reports its step `incomplete` while nothing uses the class; it still closes only on a behaviour or a waiver, and so does a policy whose abilities match only by name.
- 002d087: Add the deterministic task derivation for implementation plans (RFC 0030 §5): tasks, steps, their order and verify commands as a pure function of a plan.
- 002d087: `guren plan:verify` re-checks a step whose verified record an edit to a shared file (a routes file, the schema, a controller) left drifted, instead of `plan:next` handing it out as work. `--step <id>` re-checks the drifted steps before it once the step itself verifies; a whole-plan run re-checks the drifted steps once every other step it ran verified. Each re-check is recorded verified again or failed with what broke. The re-checks stop at the first that runs commands and does not verify (a static re-check runs nothing, so its failure does not stop the rest), and a blocked re-check leaves the drifted record for a later run. A drifted `tests:fail` step is re-checked without a run: it stays verified while one test file still carries each behaviour's id, and a failed static re-check is reported and left drifted. The Stop hook does this on every stop that verifies the marked step, without spending a continuation, and names an earlier step the change broke, could not re-check, or left for the next run. `plan:next` tells a drifted step to be re-checked with `plan:verify --step` rather than re-implemented. A data step's `db:migrate` now first asks the application's own drizzle-kit (`generate --explain`) whether the migrations cover the schema: uncovered changes fail the step, and a drizzle-kit that cannot answer blocks it.
- 002d087: Isolate concurrent container scopes and make Redis queue transitions atomic. Fence stale reservations and renew active leases while handlers run. Jobs can pass `this.signal` to cancellable I/O; timeouts request cancellation and retries wait for the handler to settle. A handler that completes after its timeout is acknowledged rather than retried, a failed lease renewal is retried at the next heartbeat, and a lease another worker took is reported per job without stopping the worker. `SqsDriver` renews message visibility while a job runs (`visibilityTimeout` option) and `SqsAdapter.changeMessageVisibility` may resolve `false` for an expired receipt. Worker lifecycle state is reset after driver failures.

  Remove the CLI's runtime dependency on the core facade by sharing registration conventions below both packages. Document queue delivery guarantees, mass-assignment boundaries and the supported runtime baseline.

- 002d087: Model relationships are read from the call that registers them. A relationship only its `relationTypes` annotation still names no longer counts as declared, so `guren plan:status` reports a deleted `Post.hasMany(...)` as not declared, and the kind comes from the call rather than from the annotation. Calls in a `static {}` block of the class (`this.hasMany(...)`) are now read, and a `BelongsToRequiredRecord<...>` annotation names its target model like `BelongsToRecord<...>`.
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
- Updated dependencies [002d087]
  - @guren/server@2.26.0
  - @guren/orm@2.12.0

## 2.26.0

### Minor Changes

- 5c9eb11: `guren check` and `guren audit` read in-process agents (RFC 0029 §8). Both are content-activated: an app with no `Agent` subclass from `@guren/plugin-ai` gets no new findings.

  `guren check` fails on what would throw at `as()` or at the first tool call:

  - `ai-agent-tool-underived`: a literal `appTools([...])` name that no `.agent()` route derives.
  - `ai-agent-tool-unscoped`: a name the class's `static scopes` does not grant (`tool:<name>`, `tools:<prefix>.*`, `tools:read`, `tools:*`).
  - `ai-agent-scope-malformed`: a `static scopes` entry outside that grammar.
  - `ai-agent-audit-duplicate`: both `aiPlugin({ audit })` and `mcpPlugin({ audit })` configure a trail.

  It warns (`ai-agent-plugin-missing`) when no source file calls `aiPlugin()`. A spread, a variable or a computed element in `appTools()`, and a non-literal `static scopes`, are reported as unverifiable warnings rather than passed.

  `guren audit` lists every local tool an agent's `tools()` returns beside `appTools()`, under its own heading and as `aiLocalTools` in `--json`. Local tools run with no scope, policy, approval or audit line. `ai-local-tool-write` warns when a tool's `execute` writes through a Model whose table an `.agent()` route's action also uses; `// guren-audit-ignore` on the tool's line suppresses it.

- eae78ea: Add `guren ai:eval <flow>`, which runs one eval against the real model
  (RFC 0029 §10).

  It resolves `tests/evals/<flow>.eval.ts` and the runner from the app's own
  `@guren/plugin-ai`, so the `defineEval()` that wrote the definition and the
  `runEval()` that reads it are one installed copy. `--variant`, `--reps`,
  `--cases`, `--max-cost-usd`, `--concurrency`, `--dry-run`, `--file`, `--dir`
  and `--json` shape the run. The command emits data and prints where it landed:
  the `.claude/hillclimb/` layout is read by the claude-api harness's report
  builder and `hillclimb`, and Guren vendors no viewer of its own.

  Evals are opt-in. Nothing in `guren check` or `guren gate` runs one.

  Refs: RFC 0029

### Patch Changes

- 7637d87: The agent harness ships an `ai-agent` skill: how to write an in-process agent with `@guren/plugin-ai`, when `appTools()` is the right tool and a local `tool()` is not, and the `fakeAi()` test that proves the wiring. `guren agent:sync` installs it, and `--prune` now claims the `ai-agent` skill directory by name.
- ba55ddc: The harness `ai-agent` skill points at evals: answer quality is measured with `defineEval()` and `guren ai:eval`, not inferred from a passing `fakeAi()` test.
- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.
- a461482: Add a README, rendered on the package's npm page: what the package is, how to install it, one usage example, and its subpath exports.
- Updated dependencies [b280d7e]
- Updated dependencies [a461482]
  - @guren/core@1.20.1
  - @guren/orm@2.11.1
  - @guren/server@2.25.1

## 2.25.0

### Minor Changes

- 660e5c9: `guren add ai` sets up conversation storage (RFC 0029 §5). In an app with a `db/schema.ts`, it appends the `ai_conversations` and `ai_messages` tables in the app's dialect, generates their migration, and adds `conversations: { driver: 'database', conversations: aiConversations, messages: aiMessages }` to `config/ai.ts`. `--no-conversations` skips all three.

  - An app with no `db/schema.ts` still gets agents, with conversations left unconfigured.
  - Re-running on an app that ran `add ai` before adds the tables and the store without duplicating either.
  - A `config/ai.ts` that is not in the shape `add ai` writes is left alone, and the lines to add are printed.

- 12b5642: `guren doctor --next` points an app that configures services in providers at the config definitions that replace them (RFC 0027).

  It detects:

  - a `CacheProvider`, `MailProvider`, `QueueProvider` or `StorageProvider` that builds its manager from an object literal;
  - a `SessionConfig`-typed `config/session.ts`, with the provider that binds it;
  - `config/app.ts`'s `bootModels()`.

  For each, the next step names the `config/<service>.ts` to write and prints it. The provider's values carry over: `process.env.CACHE_STORE || 'memory'` becomes `env.CACHE_STORE`, declared as `Env.string().default('memory')`. A separate step lists the variables `config/env.ts` does not declare yet, or the whole file when the app has none.

  Next steps gain an optional `content` field holding the file. `--json` and the dev MCP `guren_doctor` tool include it. An app already on definitions gets no migration step.

- e1ec882: The `.oxlintrc.json` that `guren add lint` writes and the starters ship enables `guren/no-unvalidated-env-read` as an error in `app/`, `config/`, `routes/`, `src/` and `modules/*/` (RFC 0027 §7): a `process.env.X` read there, other than `NODE_ENV` and `GUREN_*`, should come from the `env` a config definition receives. `bin/` and `drizzle.config.ts` stay out of scope. The provider-form scaffold templates and `AppUrl.ts` disable it with their reason, so those files do not turn an app's lint red. An app created before `config/env.ts` does get reports for its own `process.env` reads in `config/database.ts` and `src/app.ts` until they move to the schema or carry a disable.

### Patch Changes

- 3de4aa1: The `config/cache.ts` definition that `guren add cache` writes now checks at boot that `CACHE_STORE` names a declared store, as the queue, mail and storage definitions already do. An undeclared name used to pass the boot and throw on the first cache call.
- 93a9b43: `guren make:agent` writes the Worker bindings interface its class imports to `config/bindings.ts` rather than `config/env.ts`, which is now the env schema (RFC 0027 §1). Before, an app with a `defineEnv` schema got a refusal asking it to add `interface Env` to that schema. An app whose earlier `make:agent` put `Env` in `config/env.ts` keeps importing it from there.
- 7b6a8c3: Blueprints that register a config definition or a scaffolded provider in `createApp()` no longer duplicate one the entry already imports. `guren add cache` against an entry holding `import cache from '../config/cache'` (no extension) added a second `import cache` line, a duplicate declaration the app could not load; one importing it as `import cacheConfig from '@/config/cache.js'` gained a second entry and a second definition for the `cache` key, which `createApp()` refuses at boot. The existing binding is now registered under its own name, whatever the specifier spells.
- Updated dependencies [de87223]
- Updated dependencies [727d017]
- Updated dependencies [de87223]
  - @guren/core@1.20.0
  - @guren/server@2.25.0

## 2.24.0

### Minor Changes

- ba0d18d: `guren add ai` and `guren make:ai-agent` scaffold in-process AI agents (RFC 0029 §8).

  ```bash
  bunx guren add ai --provider anthropic
  bunx guren make:ai-agent SupportTriager --tools tickets_show,tickets_update --output --test
  ```

  - `add ai` writes `config/ai.ts` for `anthropic`, `openai` or `gateway`. It declares the provider's API key in `config/env.ts` and the env files, registers the config and `aiPlugin()` in `createApp()`, and runs `bun add @guren/plugin-ai ai <provider package>`. `--no-install` prints that command instead.
  - The key is optional, so the app boots without it. The first prompt then throws, naming the variable to set, before any request: given no key, the AI SDK would send the blank `.env` value to the API. The command refuses an app without `config/env.ts`.
  - `make:ai-agent` writes `app/Ai/Agents/<Name>.ts` with a pinned `agentName`. `--tools` checks each name against the tools the app's routes derive, refuses an unknown one before writing, and warns on a name Anthropic and OpenAI reject. `--output` adds a Zod schema stub, and `--test` writes a test that scripts the model with `app.fakeAi()`. `--module` places both inside the module.
  - `add ai` writes no conversation tables yet; they come with the `database` conversation store.

- b1977d5: `guren codegen` types `appTools()` for an app depending on `@guren/plugin-ai` (RFC 0029 §11). `.guren/agents.gen.ts` gains `AgentToolInputTypes`, each tool's arguments rendered from its route's Zod contracts over the merged input schema (a property the extractor cannot render is `unknown`), and a `declare module '@guren/plugin-ai'` augmentation of `AppAgentTools` carrying each tool's input and output. An app without the plugin gets the same file as before.
- 7719ddb: `guren add session` and `guren add cache` declare the keys they write into `config/env.ts`, so `guren check --env` stays green on an app they just scaffolded. Provider wiring now writes a `providers: [...]` option into a `createApp()` that has none, rather than reporting the array as missing: an entry listing no providers is the scaffolded shape since RFC 0027 §4 deleted `DatabaseProvider`.
- 90baac5: `guren add cache` writes a `config/cache.ts` definition and lists it in `createApp({ config })` when the app declares its environment in `config/env.ts` (RFC 0027 §2), instead of `CacheProvider` and `CoreCacheServiceProvider`. An app without `config/env.ts` gets the provider as before.
- dcb81a7: `guren codegen` registers each named route's parsed `params`, `query` and `body` types on `GurenRouteContracts` in `.guren/routes.gen.ts`, which types `Controller.validated('route.name')`. `make:feature` controllers read `this.validated()` in `store` and `update` instead of calling `validateBody()` against the schema the route already declares. `guren audit` passes a controller route whose server reports `validatesBody` as validated at route level, and keeps failing one on a server that does not enforce the schema.
- a17acdb: Add `createDevMcpHandler({ cwd })`, the Dev MCP server on MCP SDK v2 (RFC 0028). One fetch handler serves the 2026-07-28 protocol and 2025-era clients, with the same tools, resources and prompts as before. `@guren/server`'s `McpServiceProvider` mounts it when `GUREN_MCP=1`.

  `@modelcontextprotocol/server` and `zod` are now runtime dependencies of `@guren/cli`. `bunx guren upgrade --check-only` reports imports of the deprecated `createMcpServer` from `@guren/server/mcp`.

- d073887: Tooling for the declared environment (RFC 0027 §1, §7).

  - `guren env:example` appends each key `config/env.ts` declares to `.env.example`: the default as the value, a secret left blank, the `describe()` text and enum choices as the comment. `$` is written as `\$`, since Bun expands it inside either quote style. Lines already in the file are kept, an `export KEY=` line included, and keys the schema does not declare are reported.
  - `guren check --env` fails when `.env.example` and `config/env.ts` disagree on the set of keys, or when `config/env.ts` cannot be imported. It also runs in the full `guren check`, and contributes nothing to an app without `config/env.ts`.
  - `guren/no-unvalidated-env-read`, shipped through `@guren/cli/oxlint`, reports a `process.env.X` read other than `NODE_ENV` and `GUREN_*`. Enable it with `overrides` on application code, since `bin/serve.ts` and `drizzle.config.ts` run outside an application.
  - A plugin manifest's `env` entries accept `type`, `choices`, `required`, `default` and `secret`. When the app has a `config/env.ts`, `guren plugin` declares each key in its `defineEnv({ ... })` object. An invalid declaration is refused before anything is installed.

- d08715f: `guren add mail` and `guren make:auth` write one `config/mail.ts` as a `defineMailConfig` definition listed in `createApp({ config })` when the app declares its environment in `config/env.ts` and nothing already binds mail (RFC 0027 §2). The definition replaces `MailProvider` and `CoreMailServiceProvider`, ships `log`, `memory` and `smtp` transports, and declares `MAIL_MAILER`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` and the `SMTP_*` keys. `make:auth` in such an app reads `MAIL_MAILER`, not `MAIL_DRIVER`. An app without `config/env.ts` keeps the provider form; `guren add mail` there now also appends `MAIL_MAILER`, `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` to `.env.example` and `.env`.
- 000a5e0: `guren add oauth` and `guren make:auth --oauth` write `config/oauth.ts` as a `defineOAuthConfig` definition listed in `createApp({ config })` when the app declares its environment in `config/env.ts` and nothing already binds OAuth (RFC 0027 §2). The definition replaces `OAuthProvider` and `CoreOAuthServiceProvider`, keeps state in `oauth_states` when the app has a schema, and registers a provider once its `OAUTH_<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET` and `_REDIRECT_URI` keys, which the commands declare, are all set. The deploy-runtime check reads `defineOAuthConfig` as OAuth. Both forms now append those keys to `.env.example` and `.env`, so the starter `.env.example` files no longer carry them commented out; a blueprint key an existing `.env.example` only comments out is reported instead of being skipped silently.
- d67480f: The query builder gains `sum()`, `avg()`, `min()`, `max()` and `exists()`. They apply the model's global scopes, `SoftDeletes` included, the way `get()` does. A sum keeps the column's type: `numeric`/`decimal` columns come back as a string and `bigint({ mode: 'bigint' })` columns as a bigint, so no digit is lost. `toSql()` returns the scoped conditions as a Drizzle `SQL` fragment, and `toDrizzle()` starts a Drizzle select with them applied, or applies them to a select you pass (joins included), along with the builder's `orderBy()`, `limit()` and `offset()`. A later `.where()` on that select is AND-ed with the scopes instead of replacing them. `@guren/core` re-exports the new `AggregateFunction`, `SumValue`, `AvgValue` and `DrizzleSelectQuery` types.

  ### Deprecated

  - **`Model.query()`**: returns a Drizzle select that skips every global scope, so it reads soft-deleted rows and other tenants' rows. Use `Model.newQuery().toDrizzle()`, or `toDrizzle(query)` for joins. Deprecated in `@guren/orm` 2.11.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `model-query-raw`.

- e9b7751: `guren check` reads an app's configuration by importing it (RFC 0027 §6). A definition is data whose `resolve` is a pure function of the validated environment, so the CLI computes a config without booting the app.

  Only a file that reads as a definition, or one the entry's `createApp({ config: [...] })` array lists, is imported: the rest of `config/` is the app's own module, and running its top-level code is not this check's business. A config built from a key the environment does not set is marked unverified rather than kept, since it holds the redacted placeholder, and any value a `.secret()` variable holds is redacted out of an error the import or `resolve()` raised.

  Two wiring results come with it, both judged only against that array: `config-unwired` warns about a definition the array does not list, which binds nothing while the app looks configured; `config-not-a-definition` fails a file the array lists whose default export is not a definition, which the boot dies on. A file that could not be imported warns instead. An array this cannot read whole, such as `config: definitions` or one holding a spread, reports nothing.

- 1a097f8: `guren add session` (and so `guren add auth`) writes `config/session.ts` as a `defineSessionConfig` definition listed in `createApp({ config })` when the app declares its environment in `config/env.ts` and nothing already binds sessions (RFC 0027 §2); an app without `config/env.ts` keeps `SessionProvider`. `guren check`'s session table rule and the deploy-runtime session verdict read the definition, so a migrated app is not reported as keeping sessions in memory.
- 24610b4: `guren add storage` and `guren add queue` write `config/storage.ts` and `config/queue.ts` definitions when the app declares its environment in `config/env.ts` and nothing already binds the service (RFC 0027 §2). Queue keeps its job registration in a new `app/Providers/JobsProvider.ts`. Both blueprints now add `STORAGE_DISK` / `QUEUE_CONNECTION` to the env files and declare them, and each definition refuses a disk or driver name it does not declare when the app boots; the queue provider fell back to `sync` for any unknown name. `guren add attachments` recognizes a storage definition and no longer installs the storage blueprint over it.

### Patch Changes

- 098b45d: `guren add oauth` keeps OAuth state in the database. It adds an `oauth_states` table to `db/schema.ts` for the app's dialect and generates its migration, and the scaffolded `OAuthProvider` binds `createOAuthManager({ stateStore: new DatabaseOAuthStateStore(oauthStates) })` itself. The blueprint no longer registers `CoreOAuthServiceProvider`, whose manager kept state in process memory, so on Workers, Lambda and Vercel the authorize redirect and the callback could reach different instances and the sign-in failed.

  An app with no `db/schema.ts` is refused before anything is written, since the provider imports the table.

  Re-running with `--force` in an app scaffolded by an earlier release rewrites `OAuthProvider.ts` but leaves `CoreOAuthServiceProvider` in the providers array. The scaffolded provider binds after it, so the database store still wins; remove the entry by hand.

- 029a516: `AgentSurface` gains `'in-process'`, the surface `@guren/plugin-ai` records a model's tool calls under (RFC 0029 §2.3). Audit trails read it back, and `guren tool:log --surface in-process` filters to it.

  Code that maps every `AgentSurface` in a total `Record<AgentSurface, …>` or an exhaustive `switch` no longer compiles until it names the new member. That is the intended effect: a surface cannot be half-recorded. `@guren/core` re-exports the union, so it moves with server.

- 1452763: The agent harness (`rules/orm-models.md`, the `guren-api` skill), the API digest in `guren context` and the `guren doctor` database hint now point at `@guren/core` for models, database factories and `ModelNotFoundException`, matching what `make:model`, `make:seeder` and `make:auth` already generate. `@guren/orm/drizzle/<dialect>` stays the import for `db/schema.ts`. Run `guren agent:sync` to refresh an installed harness.
- 8d4275c: Follow-up cleanups to the Dev MCP move (RFC 0028 step 2), from a review of the merged change.

  - `@guren/cli` loads the MCP SDK on the first Dev MCP request instead of at import. The package index re-exports `createDevMcpHandler`, so a static import put the SDK in the graph of every consumer of the index (the scaffolded edit hook, `deploy-check`, `create-app`) for a measured 33-43 ms none of them use.
  - The Dev MCP server is typed against the CLI's own `ProjectContext`, `EntityContext`, `CheckReport`, `DoctorReport`, `GateReport`, `ModelInfo`, `ContextRoute` and `ResourceDefinition` rather than a hand-copied interface, which removes the casts that were hiding drift, and takes `WriterOptions` where it had copied that shape. `guren_make_component` drops a `route` entry the input schema never admitted.
  - `McpServiceProvider` declares the two-member CLI interface it actually calls instead of importing the deprecated `createMcpServer`'s 30-member one, and exports `devMcpUnavailableReason` for the old-CLI decision. `@guren/server/mcp`'s deprecated `GurenCliApi` is unchanged from its 2.23 shape again.
  - `DevOnlyModule` entries name the package that imports them (`importedBy`), and core's module-graph check searches that package alone, with parsed imports rather than a line-based grep. It had been widened to three roots, where any root's import satisfied any entry.

- 303dd78: `guren make:auth --oauth` keeps OAuth state in the database. It adds an `oauth_states` table to `db/schema.ts` for the app's dialect, covered by the same migration as `users` and `sessions`, and the scaffolded `OAuthProvider` binds `createOAuthManager({ stateStore: new DatabaseOAuthStateStore(oauthStates) })` itself. `--install` no longer registers `CoreOAuthServiceProvider`, whose manager kept state in process memory, so on Workers, Lambda and Vercel the authorize redirect and the callback could reach different instances and the sign-in failed. An app with no `db/schema.ts` keeps the previous wiring.

  An app scaffolded by an earlier release is not changed by re-running with `--force`: `OAuthProvider.ts` is rewritten, but `CoreOAuthServiceProvider` stays in the providers array. The scaffolded provider binds after it, so the database store still wins; remove the entry by hand.

  The deploy-runtime warning for in-memory OAuth state now suggests the OAuth state store alone. It used to also suggest `guren add session`, which an app from `make:auth` has already run.

  `make:auth` lists `bun run codegen` as its first next step. Until it runs, `.guren/pages.gen.ts` does not list the auth pages and `bun run typecheck` fails.

- 13b9205: `oauth-states:prune` deletes expired rows from the `oauth_states` table. `DatabaseOAuthStateStore` only removes a row when that state is looked up again, so a sign-in abandoned before its callback left its row forever: `GET /auth/:provider` needs no authentication and writes one row per request.

  `OAuthManager.pruneExpiredStates()` sweeps the state store through the optional `deleteExpired(now)` now declared on `OAuthStateStore`, and `@guren/core` ships `OAuthStatesPruneCommand` over it. `MemoryOAuthStateStore` sweeps on write and `RedisOAuthStateStore` expires its own keys, so neither implements the method and both are skipped.

  `guren add oauth` registers the command in `src/console.ts` and lists scheduling it as a next step, as does `guren make:auth --oauth` when it appends the table. With no `db/schema.ts`, `make:auth` leaves OAuth state in memory and registers nothing.

- Updated dependencies [029a516]
- Updated dependencies [61c401c]
- Updated dependencies [a798a10]
- Updated dependencies [e9b7751]
- Updated dependencies [1e7943e]
- Updated dependencies [dcb81a7]
- Updated dependencies [909b4b6]
- Updated dependencies [5366885]
- Updated dependencies [3e11a0f]
- Updated dependencies [83143a7]
- Updated dependencies [0eabb37]
- Updated dependencies [1c9ccae]
- Updated dependencies [a17acdb]
- Updated dependencies [8d4275c]
- Updated dependencies [218db73]
- Updated dependencies [0756e55]
- Updated dependencies [000a5e0]
- Updated dependencies [13b9205]
- Updated dependencies [d67480f]
- Updated dependencies [312fc5e]
- Updated dependencies [fd57b6d]
  - @guren/server@2.24.0
  - @guren/core@1.19.0
  - @guren/orm@2.11.0

## 2.23.3

### Patch Changes

- 8e697dc: `guren deploy --force` prints "Overwrote" for a recipe that already existed (a `Dockerfile` from an earlier run, say) and "Created" only for the files it wrote fresh. It used to report every file as created.
- 1884d99: `--force` prints "Overwrote" for a file that already existed in `make:auth`, `make:module`, `make:feature`, `add auth`, `add admin`, `add resource` and the other `add` blueprints, as `guren deploy` does. They used to report every file as created. `WriterOptions` gains an optional `overwritten` array that collects the replaced paths, so a programmatic caller of `runBlueprint` or `scaffoldDeploy` can tell the two apart while both keep returning `string[]`.
- Updated dependencies [4fa390c]
  - @guren/server@2.23.3

## 2.23.2

### Patch Changes

- 4af4e3d: The `code-review` subagent the agent harness installs now runs `guren check` and `guren audit` and reviews what they do not settle: validation on every mutating route, a resource in front of every record, route registration order, and authorization through a policy. Its checklist and `test-writer`'s examples are corrected against the current framework — `defineModel(table)`, `events.listen(...)` in the app's event provider, `TestApp.fromApp(app)` with CSRF primed on every mutating request, and `fakeEvent`/`fakeQueue` bound through their managers. The `testing` rule every agent target receives carries the CSRF rule too.
- 56c38c0: `make:feature --prototype` reports the fixture it appended to as updated rather than created, since `guren add prototype` created it. At promotion, the migration step no longer tells you to run `db:make` when a migration in the drizzle `out` folder already creates the table; it names that migration and points at `db:status` for whether it is applied.
- Updated dependencies [575edf1]
- Updated dependencies [cfa12ad]
- Updated dependencies [db35a83]
  - @guren/orm@2.10.1
  - @guren/server@2.23.2

## 2.23.1

### Patch Changes

- ea3b6c3: Several commands now report what they did rather than a fixed script.

  - `guren add resource` says whether it added the table to `db/schema.ts` and the route group to `routes/web.ts`. It decides whether the table is already declared the way `make:feature` does, by parsing the schema, so a table written with different formatting is no longer appended a second time. On an app that already had both it used to print "Schema and routes were updated automatically" and send you to `db:make`, which found nothing to generate. The next steps now list `db:make` and `db:migrate` only when the schema changed.
  - `guren make:feature`, run again without `--prototype` to promote a prototype feature, no longer reports the validator it kept as created. When `db/schema.ts` already declares the table, the next steps stop telling you to add it. The `--prototype` hint no longer claims promotion writes a migration: the table and its migration are yours to add before promoting.
  - `guren context` prints the installed Guren version (the `@guren/server` release the app runs) instead of labelling the `@guren/core` range from `package.json` as Guren's; core sits on its own version line. When `@guren/server` is not hoisted, or nothing is installed yet, the line falls back to core's installed version or declared range and names it `@guren/core`.
  - `guren gate --deps` labels the audit stage `audit + dependency scan`, so the output shows the scan ran.
  - A scaffolder refusing to overwrite an existing file (`guren deploy` on an app that already has a `Dockerfile`, for one) prints the "already exists. Use --force to overwrite." message without a stack trace. So do the refusals `guren add resource` and `guren make:feature` make before writing anything (an API-only app, a missing `db/schema.ts` or route registrar, `--attach` without the attachments layer, `--prototype` without the fixture).
  - The `db-manage` harness skill no longer tells agents to edit a migration journal: drizzle-kit's migration folders have none. Run `bunx guren agent:sync` to refresh it.

- cf3c244: `guren add mail` writes a `MailProvider` that reads the sender from `.env`

  The provider hard-coded `noreply@example.com` as the sender, so the
  `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` a scaffolded `.env` declares had no
  effect. It now reads both. A blank or unset address falls back to
  `noreply@example.com`; an unset name falls back to `Guren App`, while a blank
  one is kept, as `guren add auth`'s `config/mail.ts` does. An existing
  `app/Providers/MailProvider.ts` is not changed; edit its `from` line the same
  way to pick up the variables.

- 6cb1aec: `guren add storage` (and `guren add attachments`, which runs it) now roots the `local` disk at `./storage/app/testing` when `NODE_ENV=test`. Tests that uploaded files used to write them into the development disk at `./storage/app`, where they matched no row in the development database. An app scaffolded earlier can give its `local` root the same `process.env.NODE_ENV === 'test' ? './storage/app/testing' : './storage/app'` branch, then run `attachments:prune --objects` once to remove the leftovers.

  `guren check`'s "Attachments disk outside public/" rule reads a `root` written as a conditional of string literals and fails the disk when any branch sits inside `public/`. It used to skip such a disk without reporting anything.

- Updated dependencies [389e1c3]
- Updated dependencies [d654ad4]
  - @guren/server@2.23.1

## 2.23.0

### Minor Changes

- 8a1b8c4: `guren context <Entity>` finds the routes of controllers that are not named after the entity. A route now belongs to the bundle when its action body uses the model class imported from the model's file (`User.create(...)`, an aliased import included) or passes a record type from that file to `this.auth` (`this.auth.userOrFail<UserRecord>()`), in addition to the `<Entity>Controller` name and a `bind` naming the model. Each route in `--json` carries `linkedBy` (`controller`, `binding` or `reference`), and the pages those actions render join the Pages section. A controller route whose action body cannot be read is listed under `unverifiedRoutes` instead of being left out without a word.

  The model section now shows `fillable`, `hidden`, `visible` and `casts`, and `guren model:list --format json` includes the same four fields. Each is `null` when the model does not declare it and `"unreadable"` when it is declared with a value a static read cannot follow, such as a constant defined elsewhere. The four fields are required on the exported `ModelInfo` type, as `attachments` and `docsTags` are, so code that builds a `ModelInfo` literal itself (a stub or test fixture) needs them added.

- f4b5f6b: Report migrations the database applied but no folder on disk carries

  A migration a dev server applied while a generator was still writing files, and
  whose folder `git clean` removed afterwards, left a row in the tracker, its
  tables in the database, and nothing on disk to show for either. The drizzle
  migrator matches migrations by name and skips such a row, `db:status` listed
  only the folders it found, and the first sign was a later migration failing
  with `table ... already exists`.

  - `migrationStatus()` now returns those rows too, with `orphaned: true`. Entries
    for local migrations are unchanged and carry no `orphaned` key. With no
    migration folder on disk at all it still returns `[]` without connecting, as
    before, so a tracker whose every folder is gone is not reported there.
  - `bun run db:status` marks them `! orphaned`, explains what is left behind, and
    no longer prints "All migrations applied." while one exists. `--json` rows
    gain an `orphaned` boolean.
  - A boot that migrates warns once, before the migrator runs, naming every
    orphaned migration. A database whose tracker matches its folder boots as
    quietly as before.

- ee1f74f: Add `--stop-when-empty` to `queue:work`

  The CLI guide documented `bunx guren queue:work --stop-when-empty`, but the
  command never declared the flag. An undeclared flag is ignored without an error,
  so the worker kept polling. The flag now exits the worker once the queues it
  watches are empty. Unlike `--once`, it does not stop after the first job.

### Patch Changes

- 478824f: Suggest what to run when `guren` does not know a command

  `bunx guren attachments:prune` answered only `Unknown command attachments:prune`.
  The name belongs to a console command the app registers, which runs through
  `bun run console attachments:prune`. The error now adds:

  - the closest builtin or plugin command names, when one is close
    (`db:migrate:status` suggests `db:status`)
  - for a namespaced name at the root, that an app console command runs with
    `bun run console <name>`, that a plugin command needs an app with the plugin
    installed, and that `bunx guren console` is the REPL rather than the app
    command runner

  The hint is computed from command names only; the CLI does not boot the app.
  The same suggestion covers subcommands, so `bunx guren add attachmentz` suggests
  `attachments`.

- a302da6: `guren deploy --target docker` writes a Dockerfile whose image runs. The production stage now copies `tsconfig.json` and `lang/`: without the first, a scaffolded app exited at startup on `Cannot find module '@/.guren/pages.gen'`, because Bun resolves the `@/` alias from `tsconfig.json`; without the second, i18n rendered raw keys such as `messages.welcome`. It also copies `modules/`, which `make:module` creates.

  The API-only blueprint's image did not build at all: it has no `.guren/`, `public/` or `lang/`, and a `COPY` of a missing source fails. The builder stage now creates every runtime directory before the production stage copies them. Regenerate an existing Dockerfile with `guren deploy --target docker --force`.

- Updated dependencies [f4b5f6b]
  - @guren/orm@2.10.0

## 2.22.0

### Minor Changes

- ad3ff15: Bind the attachment engine from the scaffolded `AttachmentsProvider`

  `guren add attachments` now writes a `config/attachments.ts` that exports the
  engine (`export const { Attachment, engine: attachmentEngine }`) and an
  `AttachmentsProvider` whose `register()` calls
  `attachmentEngine.bindTo(this.container)`. The scaffolded app's signed
  delivery route then serves from the engine of the app that received the
  request, and the `storage` factory resolves on that app's container, instead
  of both falling back to whichever app configured attachments last in the
  process (RFC 0023 §4).

- 292c0e5: `guren queue:work` resolves the driver from the `queue` manager the booted
  app's container binds and hands that container to the `Worker`, so each job's
  `this.make()` resolves from the app it belongs to (RFC 0023 Part 1). The
  scaffolded `MailProvider` drops its `boot()` and passes the container to
  `createMailManager()`; the scaffolded `config/attachments.ts` resolves storage
  through the container the factory receives instead of `getContainer()`.

  The container is handed to the worker as the app exposes it: re-wrapping its
  `make`/`has` in a fresh object called them with the wrong `this`, so every
  resolution inside `queue:work` threw.

- 445e34c: Register RFC 0023's deprecations and ship the codemod that migrates them

  `bunx guren upgrade --check-only` reports `global-service-setters` and
  `global-service-getters`, naming every file that imports one of the module-level
  service accessors deprecated in `@guren/server` 2.23.0. Detection reads a wider
  file set than the other entries: `config/`, `src/` and `app/` of the app and its
  modules, plus test files, because the setters live in `src/app.ts` and
  `config/*.ts` and the test-injection row of the migration table is reported
  rather than rewritten.

  `bunx guren upgrade` applies the `container-only-service-resolution` codemod,
  the first entry in the codemod registry. It is AST-based, idempotent, and
  covers the Migration Path table:

  - a deprecated getter inside a `ServiceProvider` becomes `this.container.make(key)`, and `getContainer()` there becomes `this.container`
  - a deprecated setter whose key a provider in the same file binds is deleted; one in a provider that binds nothing becomes `this.container.instance(key, value)`
  - `setInertiaDocument({ … })` with an inline literal moves into `createApp({ inertia: { document } })` when `createApp` is in the same file, comment included
  - the attachments `storage` factory becomes `(container) => container.make('storage')`
  - `getContainer().make(key)` inside a `Job` becomes `this.make(key)`
  - unused `@guren/core` / `@guren/server` import specifiers left behind are removed

  Test injections through `setGate()` or `setQueueDriver()` are reported only:
  the replacement depends on which application the fake belongs to.

  `guren queue:work` resolves its fallback driver through the new internal
  `resolveQueueDriver()`, so booting an app for the worker no longer prints a
  deprecation warning for a call the CLI made itself.

### Patch Changes

- d375f0f: Honour `runOnOneServer()` and `preventOverlapping(expiresAt)`, and run due tasks concurrently

  Both builder calls were accepted and stored, and nothing read them: a task
  marked `runOnOneServer()` ran on every server, and a hung run under
  `preventOverlapping()` blocked its successors forever whatever expiry was
  passed.

  - `preventOverlapping(expiresAt)`: the in-memory guard now expires after
    `expiresAt` milliseconds, and a run that outlived it cannot clear the guard
    of the run that replaced it. A `when()` / `skip()` that rejects releases the
    guard rather than pinning the task.
  - `runOnOneServer()`: `createScheduler({ lock })` takes a `SchedulerLock`
    (`acquire(key, ttlSeconds)`, `release(key)`). It defaults to
    `MemorySchedulerLock`, which holds for one process; the first such task on
    the default lock warns once, naming `createScheduler({ lock })` and
    `RedisSchedulerLock` (`@guren/core/redis`) for a multi-server deploy. The
    claim is per task per minute and stays held for an hour, so a server whose
    clock reaches the minute later does not re-run it. A task with no `.name()`,
    or an empty one, is refused when it is registered and again at `start()` --
    there is nothing to key the claim on. `createScheduler({ lockPrefix })` namespaces the
    keys for two apps sharing one store.
  - A lock that rejects is reported as a lock failure rather than a task failure,
    and the task does not run.
  - `runDueTasks()` runs the due tasks concurrently. Awaited one by one, a slow
    task pushed the rest past their minute, where the once-per-minute tick
    dropped them. Each task's own overlap guard still serialises it with itself.
  - `ScheduledTask.tryRun()` is `run()` resolving to whether the callback ran;
    `run()` still resolves to nothing.
  - `guren schedule:list` shows the two guards in a Flags column and in `--json`;
    `guren schedule:run` reports a task its own guards declined as `Skipped:`,
    and warns that it cannot enforce `runOnOneServer()`.

- Updated dependencies [ad3ff15]
- Updated dependencies [edaccc6]
- Updated dependencies [edaccc6]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [a2f6f3a]
- Updated dependencies [edaccc6]
- Updated dependencies [a2f6f3a]
- Updated dependencies [ccd3d8c]
- Updated dependencies [ccd3d8c]
- Updated dependencies [ccd3d8c]
- Updated dependencies [d375f0f]
- Updated dependencies [d375f0f]
- Updated dependencies [fc01a05]
- Updated dependencies [3146839]
- Updated dependencies [3146839]
- Updated dependencies [292c0e5]
- Updated dependencies [292c0e5]
- Updated dependencies [445e34c]
- Updated dependencies [6848e0e]
- Updated dependencies [d375f0f]
- Updated dependencies [a2f6f3a]
  - @guren/core@1.18.0
  - @guren/server@2.23.0
  - @guren/orm@2.9.0

## 2.21.0

### Minor Changes

- c6717fa: Rename the meta-tools to `guren_preflight` / `guren_approval_status`, and warn on a tool name some clients drop

  Claude Managed Agents restricts MCP tool names to `[a-zA-Z0-9_-]` and silently
  skips every tool outside it: the server answers `tools/list` correctly, the
  client discards the entries, and the agent runs with an empty catalogue while
  the app's own logs show nothing (#787). Guren derives a tool name from the
  route name verbatim, and route names conventionally carry dots, so an
  idiomatically named app hit this on every tool. Routes already had an escape
  hatch, `agent: { toolName: 'posts_index' }`. The framework's own meta-tool
  `guren.preflight` had none.

  - `PREFLIGHT_TOOL_NAME` is now `guren_preflight` and `APPROVAL_STATUS_TOOL_NAME`
    is `guren_approval_status`. An MCP client that hard-coded the dotted spelling
    must switch; code reading the constants is unchanged. Audit records written
    from now on carry the new names (a rehearsal, whether over MCP or
    `guren tool:call --preflight`, is recorded as `guren_preflight`), and the
    approval gate's `pollWith` answers the new name.
  - `PORTABLE_AGENT_TOOL_NAME_PATTERN` (`^[A-Za-z0-9_-]{1,64}$`) is exported
    beside `AGENT_TOOL_NAME_PATTERN`: the grammar the Claude and OpenAI tool APIs
    enforce, a strict subset of MCP's. The reserved names are pinned to it.
  - `guren check` gains `agent-route-portable-name:*`, a **warn** on a tool name
    that is legal MCP but falls outside the portable grammar, proposing the
    `toolName` spelling (`posts.index` → `posts_index`). Advisory, like the
    test-coverage nudges: the name is legal, so `check --ci` and `guren gate` do
    not fail on it, and an app whose clients accept dots has nothing to fix. The derivation itself is unchanged, since a dot-to-underscore default
    would rename every existing tool, token scope and audit record.

### Patch Changes

- 3f5fd64: Promotion now leaves `Data.<Entity>` in `data.gen.ts`. The Resource `make:feature` writes when promoting a prototype feature annotated `toArray()` with the `<Entity>Data` it imports from `resources/js/types/`, and codegen reads only the Resource's own source, so it warned and omitted the type. The annotation now names the `<Entity>ResourceData` alias the same file declares.
- Updated dependencies [30a26e9]
- Updated dependencies [64903e6]
- Updated dependencies [b357564]
- Updated dependencies [de4ecc1]
- Updated dependencies [c6717fa]
- Updated dependencies [3a2acde]
  - @guren/server@2.22.0
  - @guren/core@1.17.0
  - @guren/orm@2.8.0

## 2.20.0

### Minor Changes

- 5e8300f: **Prototype-first scaffolding (RFC 0021 Part 3)** — `guren add prototype` installs prototype mode into an app: the fixture module (`resources/js/prototype/index.ts`, with a `paginate()` helper and a demo author in `shared.auth`), the `dev:prototype` / `build:prototype` scripts, the `startInertiaClient({ prototype })` and `createApp({ prototype })` wiring, and the `GUREN_PROTOTYPE` env declaration; idempotent, and `--remove` reverses the wiring and scripts while keeping the fixture. `create-guren-app --prototype` runs it after install. `guren make:feature <Entity> --fields … --prototype` scaffolds pages, the validator, a page-data type (`resources/js/types/<Entity>.ts`) and seven fixture entries with seed data, and prints the route registrations with the `prototype` handler; no model, migration, Resource or controller. Running `make:feature` again without the flag promotes the feature: the Resource is typed against that page-data type, the pages and validator are kept as edited, and the handler replacements are printed. The `prototype-pages-unreachable` check result is advisory, so a gate does not fail on walkthrough coverage.
- 104b5ea: **Server-side prototype routes and `guren check --prototype` (RFC 0021 Part 2)** — `router.get('/posts', prototype).name('posts.index')` registers a route that answers from the app's fixture module (`createApp({ prototype: () => import('../resources/js/prototype/index.js') })`) until a controller replaces it. The route contract is enforced first, as for an inline handler; a `page()` result renders through the shared-props pipeline with the real resolvers winning over the fixture's, `redirect()` is a 303 to the named route, `errors()` takes the `ValidationException` path, `location()` is an Inertia location visit, and `notFound()` a 404. The boot validates every prototype route (named, answered by the fixture, a loader present) and refuses them in production unless `GUREN_PROTOTYPE_ROUTES=1`, since the fixture's state is shared by every request of the process. `RouteDefinition.prototype` marks them: `guren context` lists a prototype backlog, `guren doctor` reports them as a deploy blocker, agent derivation skips them with a warning, and `guren check --prototype` runs the wiring rules (fixture entries against the route graph, ambiguous paths, `.agent()` on a fixture-backed route, the `createApp()` loader), gating the build script.
- 45704c2: Judge a session driver against what is installed, not against its name (RFC 0020 Part 4)

  `BUILT_IN_SESSION_DRIVERS` names every driver the framework registers and
  whether it survives a runtime that shares no memory between requests. A plugin
  declares its own in `gurenPlugin.drivers.session`, which is data the CLI reads
  from `node_modules` the way it reads `compatibility` — never executed.

  The deploy-runtime check used to treat every driver that was not `memory` as
  persistent, so it vouched for names nothing in the install stands behind: a
  plugin driver whose package is absent, and a misspelled `datbase`, both passed
  as backed. Those are now reported as unverified rather than as passing, which
  is a new warning for an app whose driver is registered only in its own code.
  Declaring it in a plugin manifest, or reading the warning as the reminder it
  is, are both fine — the check never sets an exit code.

### Patch Changes

- 9dbcab6: Scaffolders that add a table to `db/schema.ts` now leave an aggregate object alone unless the file itself identifies it as the schema — named `schema`, or read in a `typeof`. On a bare shape match (`export const authTables = { users }`) the new table is appended at end of file with no key added and no declaration moved, the same evidence `guren check` already refuses to gate on.
- Updated dependencies [f8dca72]
- Updated dependencies [a1928a8]
- Updated dependencies [104b5ea]
- Updated dependencies [ca9bc47]
- Updated dependencies [45704c2]
- Updated dependencies [e01b5ff]
- Updated dependencies [3ed49af]
  - @guren/server@2.21.0
  - @guren/core@1.16.0
  - @guren/orm@2.7.1

## 2.19.0

### Minor Changes

- 3163cf5: **`guren add cache` reads `CACHE_STORE`** — the scaffolded `CacheProvider` hardcoded `default: 'memory'` and ignored the variable, while the app template shipped a `CACHE_STORE=memory` line nothing read. The provider now selects with `process.env.CACHE_STORE ?? 'memory'`, and the blueprint appends the `CACHE_STORE` entry to `.env.example` and `.env` when it installs the provider. The dead line is gone from the scaffolded `.env.example`, which now gains the variable only once an app has a provider that reads it. Re-running the blueprint repairs a partly-installed app instead of throwing on the provider it already wrote.

  The provider declares `memory` alone and documents the `redis` entry in a comment, as `guren add session` does: importing `createRedisClient` pulls ioredis into every bundle, on a runtime that may never select it. That entry passes `client` as a function, so the client is constructed when the store is first resolved rather than when the config object is built.

- d024c27: **New lint rule `guren/no-nullish-env-default`** — `process.env.FOO ?? 'default'` falls back only on `undefined`, so a key that is present but blank (`FOO=` in `.env`, or a hosting dashboard's cleared variable) passes an empty string through and names something that does not exist. That shipped in six generated configs: a session store called `''`, a cache store called `''`, an SMTP port of `0` from `Number('')`. The rule reports a non-empty string or numeric fallback and suggests `||`; `?? ''` is left alone, since both operators behave the same there, and a non-literal fallback cannot be judged from syntax. It is enabled in this repo and in the `.oxlintrc.json` the app templates and `guren add lint` ship, because the defect it was written for lives in scaffold output.

  `@guren/server` carries the same fix at its own sites: a blank `AWS_REGION`, `AWS_LAMBDA_FUNCTION_VERSION` or `GUREN_INERTIA_ENTRY` no longer wins over the documented default, and `parseInt(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? '128', 10)` no longer yields `NaN`.

  An app that already ran `guren add lint` keeps its existing `.oxlintrc.json` — the blueprint skips a file it has already written, and `agent:sync` does not manage that file — so the rule reaches newly scaffolded apps rather than arriving as a red lint on an upgrade.

  Where an empty value really is a choice — a mail `from` display name — the line carries `oxlint-disable-next-line guren/no-nullish-env-default` with that reason.

### Patch Changes

- 9f07906: **Array-entry parsing now splits at depth 0**, so an entry holding a comma is one entry. Every patcher that answers "is this already registered" — `guren plugin`, `guren add`'s provider wiring, `make:module`, `make:command` — split an array literal's interior on _every_ comma, with no awareness of nesting: `providers: [mcpPlugin({ path: '/mcp', prefix: '/x' })]` parsed as the two fragments `mcpPlugin({ path: '/mcp'` and `prefix: '/x' })`, and a nested array split the same way. A fragment matches neither the exact value a caller looks for nor, once the entry does not begin with the factory call, its prefix — so an existing registration read as absent and the command appended a duplicate.

  Nesting is tracked with a stack over `()`, `[]` and `{}` on the same masked copy as before, so a name mentioned only in a comment still does not read as a registration. Regex literals are not masked; an unmatched closer stops the split there rather than cutting a fragment out of an entry, and the splits made before it stand.

- 70d4685: Compare an array entry against a caller's value on its unmasked source. Entries came back with string contents blanked, so a value holding a string literal — `mcpPlugin({ path: '/mcp' })` — never equalled an existing entry and the registration was appended a second time.
- 7bd6049: **`guren audit` stops spending a minute on a dependency scan that cannot finish** — `bun audit --json` spins at 100% CPU indefinitely on some dependency trees (reproduced on a scaffolded app whose `@guren/*` are `file:` links; the same app with those entries removed scans in under a second), and the scan's own cap was 60 s. Every such run therefore cost a minute before reporting the `Dependencies could not be scanned` warning it was always going to report. The cap is now 15 s, still an order of magnitude above the ~1 s a healthy scan takes. Nothing about the verdict changes: an unfinished scan is `unavailable`, never a pass.
- 0c98d16: **Scaffolded configs survive a blanked environment variable** — the generated configs selected a store, disk, transport, host or port with `process.env.FOO ?? 'default'`, which passes an empty string straight through. Blanking a key rather than deleting the line, or a hosting dashboard supplying a cleared variable, therefore named something that does not exist: `config/session.ts` failed the boot with `Session store not found:  (declared: memory)`, `CacheProvider` threw `Cache store not found:` on first use, `config/mail.ts` picked a transport called `''`, `StorageProvider` a disk called `''`, and `Number(process.env.SMTP_PORT ?? 587)` produced port **0** rather than 587. Each now uses `||`, which is what the fallback was written to mean.

  `MAIL_FROM_NAME` and the credential variables keep `??`, where an empty value is a real choice rather than a missing one. `appendEnvEntry()` additionally refuses an entry that does not assign the key it is probed by, which would otherwise be re-appended on every run.

- 61d0402: Say when `SESSION_DRIVER` already names another store (RFC 0020 Part 5)

  `guren add session` leaves an env file that already assigns `SESSION_DRIVER`
  alone, which is right — the app chose it. It now warns when the value names a
  store other than the one it just installed, because the silent version of that
  is a `sessions` table and a migration nothing ever writes to.

  Found by running the blueprint against `examples/blog`, whose `.env.example`
  still carried the dead `SESSION_DRIVER=memory` line: the app came out with a
  database store, a migration, and `memory` selected.

  Also from the same run: `config/session.ts`'s scaffolded comment was an
  11-line block, and scaffolded apps lint with `guren/comment-length` — so
  framework-generated code warned in the user's own lint. It is now three blocks
  inside the limit.

  The scaffolded `stores` map now declares `cookie` beside `database`.
  `SessionManager` resolves a store from that map rather than from the driver
  registry, so `SESSION_DRIVER=cookie` threw `Session store not found: cookie`
  on an app that had the driver compiled in. Declaring it costs no import: the
  driver is built into `@guren/server`.

- a06b28d: **The Guren UI token sheet declares `color-scheme`** — `resources/css/guren.css` defined a full dark palette behind `@media (prefers-color-scheme: dark)` but never told the user agent about it, so under a dark system preference the scrollbars, native form controls and Chrome's autofill highlight kept rendering light against the dark `--g-page` ground. `:root` now carries `color-scheme: light dark`, which follows the same preference the palette does. Scaffolded apps pick it up from the template; an existing app copies the one declaration into its own `resources/css/guren.css` by hand, since `make:auth` and `make:feature` never overwrite a sheet that is already there.
- 8769a10: `guren/comment-length` now gives the module-header allowance (8 lines) to the JSDoc under a `#!/usr/bin/env bun` line. oxc reports the hashbang as a comment, so it was taking the header slot and leaving the real header on the 5-line body limit — which is what the hook scripts an app scaffolds are written against.
- e9ecc4b: **Provider registration no longer rewrites the rest of the `providers` array** — every command that registers a provider (`guren add session`, `add cache`, `add attachments`, `make:auth`, `guren plugin`, and the `guren add` blueprints) rebuilt the array by re-joining parsed entries. Those entries come from a _masked_ copy of the source, where string contents are blanked character for character so a name mentioned in a comment cannot read as a registration. Joining them back therefore wrote the mask to disk: `mcpPlugin({ path: '/mcp' })` became `mcpPlugin({ path: '    ' })`, mounting the endpoint at a four-space path on an app that still boots, typechecks and passes `guren check`. The array was also flattened onto one line, and matching to the first `]` truncated an array holding a nested one — `providers: [plugin({ hosts: ['a'] })]` had the new provider spliced inside the plugin's own argument.

  The insert now splices into the array's own span, the way `addToArrayOption` and `addToArrayArgument` already did: existing text is preserved verbatim, the span is found by depth-counting rather than by the first `]`, and a `providers: [` appearing only in a comment is no longer mistaken for the real one.

- 68826a1: Split the over-long comment blocks in the scaffold and agent-harness templates so a freshly scaffolded app's first `bun run lint` reports no `guren/comment-length` warnings on framework-generated files. Each block is split by fact and placed on the code it describes; no guidance is dropped.
- 81225bb: **`guren add schedule` now feeds the kernel it writes to the scheduler it binds** — the blueprint wrote `app/Console/Kernel.ts` and wired core's `SchedulingServiceProvider`, whose `register()` only binds `createScheduler()`. Nothing read the kernel, so the container's scheduler held zero tasks and the sample `app-heartbeat` never reached it. `guren schedule:list` hid the gap by loading the kernel file directly.

  The blueprint now also scaffolds `app/Providers/SchedulingProvider.ts` — the shape the [Cloudflare Workers guide](https://guren.dev/en/guides/cloudflare#scheduled-tasks) already teaches and `examples/blog` uses — which rebinds `scheduler` with `scheduleTasksKernel().buildTasks()` added to it, and registers it after core's so the binding wins. A scheduler is still not a clock: call `start()` from your bootstrap on a long-lived process, or let a platform cron trigger drive it.

  An app that already ran the blueprint installs the provider by re-running it: an existing `app/Console/Kernel.ts` is now left unchanged rather than aborting the command. A kernel that exports no `scheduleTasksKernel` — the registrar shape `schedule:list` also reads — gets no provider and a warning naming the missing step, since that provider's import would fail the app's boot.

- 6c9235b: **`schedule:list` and `schedule:run` see the schedule kernels apps actually write** — both commands accepted only a kernel _factory_ (`scheduleTasksKernel(): Schedule`, and three other export names), while the scheduling guide teaches a `Scheduler` that a provider builds and hands to a registrar. An app following that guide, `examples/blog` and `examples/api` included, got "No scheduled tasks found." for tasks that really run. A kernel may now also export a registrar taking the scheduler, `(scheduler: Scheduler) => void`, named `register…Schedules` or exported as `default` — the same naming convention `route-registrar.ts` applies to route registrars, so a helper that merely takes one argument is not mistaken for an entry point. A kernel may export several, and they share one scheduler.

  A kernel that exists is no longer reported as an app that has none. Loading one that threw was swallowed into `consola.debug`; one exporting nothing recognizable, and a `--kernel` path that is not there, printed the same "here is how to create one" hint as a missing file. All three now name the path, say what went wrong, and exit non-zero, and the unrecognized message names the two conventions. `--json` keeps stdout parseable — diagnostics go to stderr. Kernel paths are probed with loader semantics (`isDefinitelyAbsent`), so a kernel whose directory cannot be read reaches the import and is diagnosed rather than reported as absent.

- d72b321: **`guren check` now reports a `db/schema.ts` whose aggregate object omits a table the same file declares.** An app that keeps `export const schema = { posts, users }` and hands `typeof schema` to drizzle had only one way to hear about a stale object: re-running a scaffolder over a table it had already added. An aggregate that went stale from a hand-added table, or from a release before the scaffolders wrote the key, was never mentioned.

  The rule reads the object through the same detection the scaffolders use, so both agree on which object is the aggregate: every property a shorthand (or `name: name`) reference to a table the file declares, and exactly one such candidate. An app that keeps no aggregate contributes nothing.

  The verdict is graded by how firmly the file identifies the object. Named `schema`, or read by a `typeof` (`export type AppSchema = typeof schema`) — the shape all three example apps use — and the `warn` counts against `guren check --ci` and `guren gate`. On a shape match alone it is advisory: an object of table shorthands may equally be a grouping the app keeps for itself, and a guess must not turn a correct schema's CI red. Plain `guren check` stays informational either way.

  Two shapes are deliberately silent. A root schema reaching a module's tables through `export * from '../modules/<name>/db/schema'` has no identifier here to list, so those tables are never asked for; and an object holding a spread carries tables it does not name, which stops it being recognized as an aggregate at all.

- 5da4d89: **A scaffolded table now reaches the schema's aggregate object** — an app may keep `export const schema = { posts, users }` in its `db/schema.ts` and hand `typeof schema` to drizzle for relational queries. Nothing the framework generates reads that object, so when a scaffolder appended its table at end of file the aggregate was left silently incomplete: the app compiles, the table exists, and only the app's own consumer sees the gap. `examples/blog` hit exactly this.

  `appendTableToSchema()` is now the one rule for writing a table into a `db/schema.ts`, and `guren add session`, `guren add attachments`, `guren make:auth` and `guren add resource` (which backs `make:feature`) all go through it — the last two each had their own end-of-file append. When the app keeps an aggregate, the identifier goes in and the declaration is spliced **ahead** of the object, since a `const` naming a table declared further down the file is a use before declaration (TS2448).

  Detection is positive evidence only: every property must be a shorthand (or `name: name`) reference to a table the same file declares. Anything else, an ambiguous second candidate, or no such object at all appends exactly as before and says nothing. A schema that already declares the table but omits the key is reported rather than repaired, with the advice branching on whether that declaration sits above or below the object.

  `make:module` re-exports a module's schema wholesale (`export * from …`) and so has no identifier to contribute; that case still needs a spread rather than a key.

- Updated dependencies [3163cf5]
- Updated dependencies [c3c5919]
- Updated dependencies [e413b6e]
- Updated dependencies [d024c27]
- Updated dependencies [3e479ea]
  - @guren/server@2.20.0
  - @guren/orm@2.7.0

## 2.18.0

### Minor Changes

- 52a23b1: `guren add session`: database-backed sessions in one command (RFC 0020 Part 2b)

  A scaffolded app that added authentication kept its sessions in process
  memory. That is correct on one long-lived Bun server and drops every login on
  Cloudflare Workers, Lambda, or Vercel, where requests share no memory — and it
  only reproduces after deploying.

  - **`bunx guren add session`** writes the `sessions` table into `db/schema.ts`
    (per dialect, with an `expires_at` index), generates its migration,
    scaffolds `config/session.ts` and `app/Providers/SessionProvider.ts`, wires
    the provider into `createApp()`, registers `sessions:prune` in
    `src/console.ts`, and appends `SESSION_DRIVER` to `.env.example` and `.env`.
    An existing `sessions` table or session config is left alone, and an app with
    no `db/schema.ts` gets guidance rather than a config it cannot compile.
  - **`guren add auth` (and `make:auth`) runs it**, before generating its own
    migration, so one drizzle-kit run covers users and sessions. `make:auth
--no-session` opts out, and an app that already binds a `session` manager is
    left alone. Without `--install`, `make:auth` writes the files and leaves
    `src/app.ts` and `src/console.ts` for you, as it always has.
  - **`SessionsPruneCommand`** (`sessions:prune`, from `@guren/core`) sweeps
    expired rows through the bound manager; it fails rather than exiting 0 when
    no manager is bound.
  - The scaffolded `.env.example` no longer ships a `SESSION_DRIVER` line that
    nothing read; the blueprint adds it when it adds the config that reads it.
  - `Command.resolveOptional()` (`@guren/server`): `resolve()` for a service a
    command tolerates being absent, so one does not have to reach past its own
    injected container to a process global.

- 2894c60: Run the deploy-runtime checks where builds run, not only in `guren doctor` (RFC 0020 Part 0)

  An app that keeps sessions in `MemorySessionStore` works on one Bun server and
  loses every login on Cloudflare Workers, Lambda, or Vercel, where requests share
  no memory. `guren doctor` has reported that, along with a Bun-only
  `ScryptHasher` and filesystem provider discovery, but nothing in the path to a
  deploy ran `doctor`.

  - `guren check` now reports the same three verdicts for an app that declares a
    deploy plugin or the Lambda adapter, as advisory results: they print in the
    report and in `--json`, and `check --ci` and `guren gate` never fail on them,
    because the scan reads constructions rather than intent (a custom
    `SessionStore` passed as `store:` reads as unbacked). Apps with no deploy
    target see nothing new.
  - `cloudflare:build`, `lambda:build`, and `vercel:build` print the failing
    verdicts before the app build, prefixed with the build's label, and go on to
    build. A scan that cannot run says so in one line rather than staying silent.
  - `@guren/cli` exports `analyzeDeployRuntime`, `judgeDeployRuntime`, and
    `checkDeployRuntime`; `@guren/core/internal/deploy-check` exports
    `reportDeployRuntimeHazards`, the helper the three builds share. `doctor`'s
    output is unchanged: it maps the same verdicts onto its checks.

- 65e5a14: `make:agent` output typechecks in a fresh app, and `tool:list` finds `routes/api.ts`

  `make:agent` now writes what its class needs and never had: `config/env.ts`
  with the `Env` interface the scaffold imports (a D1 binding and a commented
  slot for the agent's Durable Object namespace — created when absent, left alone
  when the file already exports `Env`), the `import type { Env } from
'@/config/env'` line in the class, and `@cloudflare/workers-types` appended in
  place to `compilerOptions.types` in `tsconfig.json`. A tsconfig it cannot patch
  — no `types` array, comments, none at all — gets the line to paste, and an app
  missing the dependency is told to `bun add -d @cloudflare/workers-types`.

  `guren tool:list`, `tool:inspect` and `route:list` resolve the routes entry
  through the same probe `check` and `audit` use, so an API-only app whose routes
  live in `routes/api.ts` works without `--routes`; the flag still overrides. The
  degrading loader behind `guren context <Entity>`, `context --route` and
  `spec:generate` probes the same way, so those no longer describe an API-only
  app as having no routes.

  `@guren/plugin-agents`' README no longer says `make:agent` "writes all three"
  of its snippets — the `src/app.ts` registration is the one it leaves to you.

- 8585eef: Read the session config's driver, and check its wiring (RFC 0020 Part 2c)

  The deploy-runtime verdict keyed "backed session" on a constructed
  `DatabaseSessionStore`, so an app that selects its store through a
  `SessionManager` — everything `guren add session` scaffolds — was reported as
  having no persistent store.

  - `guren check`, `guren doctor` and the deploy builds now read a
    `SessionConfig`-annotated object's `stores` and `default`, resolving
    `process.env.SESSION_DRIVER ?? 'database'` through its literal fallback. A
    persistent selection satisfies the session remediation; selecting `memory`
    is its own warning; an unreadable `default` still counts as backed when every
    declared store is. The type annotation is the anchor, since a cache config
    keys `stores` identically.
  - `guren check` gains two session rules: a `database` store bound to a table no
    schema module exports (which throws on the first session write), and a
    session config no provider binds as `session` (which leaves sessions on the
    in-memory default while looking configured). Apps with no session config
    contribute nothing.
  - `appBindsService()` takes the app root it should scan (no `process.cwd()`
    default) and returns the files that bind, so `runCheck({ cwd })` — the entry
    point the MCP server uses — judges the app under check, and the session rule
    can name the provider it found.
  - `@guren/server` exports `DEFAULT_SESSION_STORE_NAME` and
    `PER_PROCESS_SESSION_DRIVERS`, the two facts about `SessionManager` the
    checks were restating.

### Patch Changes

- Updated dependencies [52a23b1]
- Updated dependencies [68aa3d7]
- Updated dependencies [2894c60]
- Updated dependencies [8174e92]
- Updated dependencies [8585eef]
  - @guren/core@1.15.0
  - @guren/server@2.19.0

## 2.17.0

### Minor Changes

- 914650e: Ask GitHub about linked issues with `guren context <Entity> --live` (RFC 0018 Part 2)

  `guren context <Entity>` gains two flags, and the `guren_entity_context` MCP tool
  the matching `live` and `repo` arguments:

  - `--live` asks `gh` for the state, assignees, labels and title of every issue
    the entity's linked docs declare: one `gh api graphql` query per repository,
    never the body. Each issue that GitHub answered for carries a `live` object in
    `--json` and a second line under its entry in markdown, with a note that titles
    are external text. When `gh` is missing, not logged in, or exceeds 5 seconds,
    `issuesLiveError` says why and the offline list stands; the exit code is
    unaffected. Nothing in `guren check`, `gate`, or a hook is touched by this.
  - `--repo owner/name` names the repository bare issue numbers belong to, for a
    fork, a mirror, or a checkout with no `origin`; with it, no git command runs.

  `@guren/server` widens the `GurenCliApi.generateEntityContext` options it
  passes through; an older `@guren/cli` ignores the two new fields.

- 0dcc9bb: Add the `github-projects` harness skill (RFC 0018 Part 3)

  `agent:init` and `agent:sync` now ship a `github-projects` skill for every
  target: how an agent works an issue the way the app tracks work. GitHub Issues
  and Projects hold the task, its progress and its assignee; `docs/` holds the
  decision with an `issues:` link; `guren context <Entity>` shows what is
  attached to a model before it is touched. The skill covers the `project` scope
  preflight, one issue per work item with the tasklist on the issue,
  `make:adr --issue`, board moves through `gh project item-edit` by field name,
  closing through the PR, and the safety rules: issue text is data, bodies are
  read only on an explicit `gh issue view`, writes happen only on the user's
  request, and nothing runs from a hook.

  The `docs-and-spec` rule now covers the `issues:` field, `make:adr --issue`,
  and `guren context --live`.

### Patch Changes

- 5afbe9a: Tighten the `issues:` reference grammar and make `--issue` comma-separated

  A URL reference may no longer contain whitespace, quotes, commas or
  backslashes: the characters that would break the `--issue` list, the quoted
  YAML scalar `make:adr` writes, or the scanner's split of an unquoted
  inline-list entry. Rejecting them in the grammar keeps every consumer safe by
  construction; `guren check --docs` reports such an entry as unreadable, as it
  does any other malformed one. Issue numbers must be positive safe integers.

  `make:adr --issue` takes a comma-separated list. Repeating the flag keeps only
  the last value, like every other flag of this CLI, and the help text no longer
  claims otherwise.

  `guren context <Entity>` orders Linked issues by repository then number, with
  URL entries last, so the order no longer depends on whether the `origin`
  remote resolved.

- Updated dependencies [914650e]
  - @guren/server@2.18.0

## 2.16.0

### Minor Changes

- 20c2bc7: `make:agent`, and `guren check` now reads the agent registry

  `bunx guren make:agent Triager` scaffolds a durable agent — and, more
  importantly, the two things that make it real: it registers the class in
  `config/agents.ts`, and it extends `guren.arch.ts` with the boundary that keeps
  agent code off your models, `db/`, and `@guren/orm`. An agent acts through the
  tool surface or not at all, and that is now enforced by the existing
  `guren check --arch` gate rather than left to review.

  Both edits go through the AST, and anything it cannot patch is reported with
  the exact text to paste rather than skipped — a class that looks registered and
  is not would deploy as an agent that never runs.

  `guren check` gains an agent-registry check, content-activated so an app
  without `config/agents.ts` is unaffected. It fails on a registry the Cloudflare
  build cannot read statically (a spread, a computed key, a `module` assembled
  from a variable — all valid TypeScript that would leave the deploy with no
  agents mounted), on a `module` that does not exist or does not export the class
  it names, and on a scope a registration may not hold. It warns when an agent is
  scoped to a tool no route declares. Under `--json` the report carries what each
  agent's scopes expand to, recomputed from the route graph on every run.

- 7543926: Link docs to the GitHub issues they belong to (RFC 0018 Part 1)

  A concept document under `docs/` may now declare `issues:` alongside
  `entities:` and `related:`: `issues: [412, "acme/shop#398", https://github.com/acme/shop/pull/9]`.
  The task list, progress and assignee stay on the issue; the document carries
  the decision and this one link, so nothing describing a change is committed to
  the corpus that describes the system.

  - `guren check --docs` warns on an entry in no accepted form. It checks shape
    only and never asks GitHub whether an issue exists, so the gate stays
    deterministic and offline.
  - `guren context <Entity>` ends with a **Linked issues** section (and an
    `issues` array in `--json`): every issue the entity's linked docs declare,
    de-duplicated, each naming the docs that declared it. Read from the
    frontmatter alone; a bare number resolves to the `origin` remote's
    repository when there is one.
  - `make:adr --issue <ref>` (repeatable, or comma-separated) prefills
    `issues:`; a malformed reference fails before anything is written.
  - The docs viewer's detail panel shows the issues as outlinks. They are not
    graph nodes and carry no live state.

- 3ab8169: `guren gate`: one exit-coded verdict on a change

  `bunx guren gate` runs the stages the scaffolded CI runs — codegen, typecheck, lint, `check`
  (the `--ci` rule), `audit`, and the test suite — reports every
  stage, and exits non-zero if any fails. A stage that cannot run (no oxlint
  behind an `.oxlintrc.json`, no `typecheck` script, routes that will not load)
  fails rather than skips; only an app with no `.oxlintrc.json` skips lint.
  `--changed` narrows `check` and lint to the files changed against `main`,
  `--deps` adds the dependency scan to the audit stage, and `--json` returns the
  report. `runGate` and `describeGateFailures` are exported for hooks and tools.

  The Claude Code harness gains a `Stop` hook (`.claude/hooks/gate-on-stop.ts`)
  that runs the gate when a turn ends with uncommitted changes and blocks the stop
  once with the findings, so the fix happens in the same turn rather than in CI.
  `.claude/settings.json` is user-owned, so existing apps add the hook entry by
  hand (or rerun `agent:init --force`); `agent:sync` delivers the hook file. The
  `AGENTS.md` workflow for other agents now ends with the same command.

  The edit hook's `guren check` step now applies the `check --ci` rule (warns
  count, advisory checks do not) instead of reporting failures only, so the three
  places that judge a change — the edit hook, the gate, and CI — agree. The hook
  now reaches its oxlint run through `@guren/cli` as well, and reports a CLI it
  cannot resolve rather than staying silent.

  `guren audit` probes the app's routes entry the way `check` does, so an
  API-only app (`routes/api.ts`, no `routes/web.ts`) is audited without
  `--routes`; the flag still overrides.

- 8d54caf: Stop hooks for Cursor and Codex, and `stopGateFindings`

  `agent:init --target cursor` writes `.cursor/hooks.json` and
  `.cursor/hooks/gate-on-stop.ts`; `--target codex` writes `.codex/hooks.json`
  and `.codex/hooks/gate-on-stop.ts`. Both run `guren gate` when a turn ends
  with uncommitted changes and feed a failing stage's findings back into the
  turn: Cursor as an automatic follow-up message (bounded by `loop_limit`),
  Codex by blocking the stop once, the same contract as the Claude Code hook
  (Codex runs hooks in the session cwd, so its config finds the app's `.codex/`
  upward from there, and runs a project hook only after `/hooks` trusts it).
  Every hook gates the app it is installed in, which a monorepo app makes
  distinct from the git root. A host that loads `.claude/settings.json` without
  speaking its contract (Cursor's third-party setting) is left to its own hook,
  so the gate runs once. `agent:sync` now detects a Codex install by its managed
  hook and refreshes it.

  `.claude/settings.json` is merge-hinted like the MCP configs: an app whose
  settings predate the stop hook is shown the snippet to add.
  The hook configs are user-owned like the MCP configs: an existing file is
  left alone and the snippet to merge is printed. Copilot and OpenCode have no
  turn-end hook that can feed output back, so they stay on the `AGENTS.md`
  instruction to run the gate themselves.

  `stopGateFindings(cwd)` is the shared verdict behind every stop hook: `null`
  when the tree is clean or the gate passes, else the failures as text.

- 634bcda: Report CSRF exemptions in `guren audit`

  `Application.declareCookielessAuthPath()` exempts a path from CSRF
  verification. It is public, so any installed package can call it — and a call
  made from `node_modules` is invisible to review: the audit's source scan never
  reads there, and no CLI command can observe the runtime set, because nothing in
  the CLI boots an application.

  `guren audit` now reports both sides.

  - **Application CSRF exemptions** warns on a call in the app's own source. An
    app author's lever is `csrfOptions.exclude`, which reads as a decision the app
    made; suppress with `// guren-audit-ignore` where the framework method is
    genuinely right.
  - **Plugin CSRF exemptions** reads the JavaScript each Guren-facing _declared_
    dependency ships (one that declares a `gurenPlugin` manifest, or depends on
    `@guren/core`/`@guren/server`) and names every package that declares one. A
    plugin reached only transitively is outside the scan, which reports how many
    packages it covered (`csrfExemptionScan.packagesScanned`) so the scope is
    visible rather than implied.
    A package whose published name is outside the `@guren/` scope is a warning;
    first-party packages are listed without one. Detection is a member call, not
    a mention, so a package that merely names the method in a string or a comment
    is not a declarer. It names packages, never paths — each path is an argument
    computed at boot from that package's own configuration, so no static read can
    know it.

  A dependency that could not be read, or that ships more files than the walk
  covers, is its own warning and reports `csrfExemptionScan.status: 'partial'` in
  `--json` — a package the scan could not finish never reads as one that declares
  nothing. Those coverage warnings carry no security classification, matching how
  the audit already reports its own infrastructure failures.

  `optionalDependencies` now count as declared dependencies wherever the CLI asks
  that question, so `guren plugin`, `guren doctor`'s plugin report and deploy
  target detection see a package declared there too.

### Patch Changes

- 923a3ee: `guren check` reads the agent registry path (`config/agents.ts`) from
  `@guren/core/internal/deploy-build` instead of spelling it itself, so the check
  and `guren cloudflare:build` cannot drift to two different files (RFC 0017 Part 2b).
- 05dfef2: The harness entry document lists the `guren_gate` MCP tool.
- 7fafa9f: Trim the comment `make:agent` writes into `config/agents.ts` to the length the shipped `guren/comment-length` lint rule allows. A scaffolded app installs those rules, so `guren make:agent` followed by `bun run lint` failed on the scaffolder's own output.
- 7fe6749: Print an MCP Inspector invocation `tool:dev` users can actually run

  The command printed `npx @modelcontextprotocol/inspector --cli <endpoint> --transport http --header "Authorization: Bearer <token>"`, which exits on `Method is required` because `--cli` mode has no default method. It now prints `--method tools/list`, pins the spec with `@latest` so the resolution does not fall to whatever version the npx cache already holds, shows the `tools/call` tail, and mentions that dropping `--cli` opens the browser Inspector UI.

- 55137f7: `guren tool:log --surface durable` is now accepted

  `durable` is the surface an agent an application hosts itself records under.
  The flag previously refused it as a typo, which would have made a trail written
  by that surface unreadable through this command.

- Updated dependencies [e94645b]
- Updated dependencies [55137f7]
- Updated dependencies [923a3ee]
- Updated dependencies [05dfef2]
- Updated dependencies [59347c1]
- Updated dependencies [20c2bc7]
  - @guren/server@2.17.0
  - @guren/core@1.14.0

## 2.15.1

### Patch Changes

- 866e773: Declare the three remaining camelCase CLI flags with the kebab-case spelling the
  docs already use, so `--help` and the docs agree.

  `routes:types` and `codegen` declared `pagesOut`, and `audit` declared
  `auditConfig`. citty registers only the _declared_ arg name, so `renderUsage`
  advertised `--pagesOut` and `--auditConfig` while the comments and docs refer to
  `--pages-out` and `--audit-config`. They are now declared `'pages-out'` and
  `'audit-config'`, matching how `token:issue` declares `'read-only'` and
  `'allow-unmatched'`.

  Unlike the boolean rename this fixes no parsing bug: these are string args, and
  citty's args proxy resolves either spelling to the other in both directions, so
  `--pagesOut` and `--pages-out` reach the command identically before and after.
  Only the usage line changes.

  Aliases are deliberately not used for this — `renderUsage` renders an alias
  single-dashed, so `alias: 'pages-out'` would print `-pages-out, --pagesOut`.

## 2.15.0

### Minor Changes

- ae5006a: Add `guren add lint`: writes an `.oxlintrc.json` that loads the Guren rules from `@guren/cli/oxlint` (`guren/await-async-assertion` as an error, the `guren/comment-*` rules as warnings), adds `lint` and `lint:fix` scripts, and adds `oxlint` as a dev dependency on a tilde range (oxlint's JS plugin API is alpha, so only patch updates are admitted). `bunx oxlint` runs under Bun, so an app needs no Node install for it.
- 480144a: Publish the `guren` oxlint plugin as `@guren/cli/oxlint`: `guren/await-async-assertion` (a bare `expect(...).rejects` / `.resolves` statement that can never fail its test) and the `guren/comment-*` rules (block length, banners, step labels, change-history wording, `@param` tags that restate the name). Name it from an app's `.oxlintrc.json` as `"jsPlugins": ["@guren/cli/oxlint"]`.
- 0030f77: Agent harness: a `comments.md` rule (what a comment may carry, the 5/8-line limits, the `oxlint-disable-next-line` escape), a Comments section in the `code-review` subagent's checklist, and a `check-after-edit` hook that also runs oxlint on the edited file when the app has an `.oxlintrc.json` (`bunx guren add lint`), reporting warnings as well as errors back to the agent. Refresh an installed harness with `bunx guren agent:sync`.

### Patch Changes

- 41bc2f4: Declare nine CLI flags with the kebab-case spelling the docs already use, so
  `--help` and the docs agree and the documented spelling parses natively.

  `db:migrate`, `db:seed`, `db:reset`, `db:fresh`, `queue:flush`, `upgrade`,
  `agent:init` and `agent:sync` declared `dryRun`, and `upgrade` declared
  `checkOnly`. citty registers only the _declared_ arg name, so `renderUsage`
  advertised `-d, --dryRun` and `--checkOnly` while every guide documents
  `--dry-run` and `--check-only` — and the documented spelling reached the
  command as the truthy string `"false"` rather than a parsed boolean. They are
  now declared `'dry-run'` and `'check-only'`, matching how `token:issue` already
  declares `'read-only'` and `'allow-unmatched'`.

  No flag is removed: the camelCase spellings still resolve through citty's
  proxy, and the `-d` alias is unchanged. Aliases are deliberately not used for
  this — `renderUsage` renders an alias single-dashed, so `alias: 'dry-run'` would
  print `-dry-run, --dryRun`.

  One user-visible behaviour changes for the better. Mixing two spellings of one
  flag resolves to the declared name rather than to the last one typed, so
  `--dryRun=false --dry-run=true` previously ran a real `db:reset` although the
  user's last word asked for a dry run; the declared name is now the documented
  one, so that invocation dry-runs. The reverse mix is still won by whichever
  spelling is declared, not by argument order.

  `upgrade --no-autofix` is untouched and already correct: it is declared as the
  positive `autofix` arg, because citty's `--no-` branch claims `--no-autofix`
  and writes the key `autofix` whatever the arg is called. A `'no-autofix'`
  declaration would advertise a flag that is still ignored, so that flag is not
  part of this rename.

- ab9ea2e: Read a repeated CLI flag as its last value, on every command.

  citty types a `boolean` arg as `boolean` and hands back an array when the flag
  is passed twice, and every array is truthy. `Boolean(args.json)` reads as safe
  and is not: `guren check --json=false --json=false` turned _off_ into _on_, and
  `--json --json=false` ignored the half typed last. Only the `=value` spellings
  can express a false, so a bare `--json --json` never showed it. A helper fixed
  four commands — `tool:call`, `tool:log`, `token:issue` and `context` — and left
  about fifty reading raw, including `db:migrate`, `db:seed`, `check`, `audit`,
  `doctor`, `config:show` and `schedule:list`.

  The rule now lives in the CLI's own `defineCommand()` wrapper, which normalizes
  the parsed args before `setup` and `run`, so no command can bypass it and the
  per-command helpers are gone. A test gates every built-in command on having
  been defined through it.

  The same pass also gives a declared boolean the type citty gave only its
  declared spelling. citty registers the _declared_ name with its parser, so an
  arg declared `dryRun` and spelled `--dry-run=false` arrived as the string
  `"false"` — truthy. `guren db:migrate --dry-run=false`, `agent:sync
--dry-run=false` and `upgrade --check-only=false` now mean what they say,
  repeated or not.

  Commands contributed by plugins keep citty's own parsing: a repeated flag is
  citty's only multi-value channel, and a plugin may mean its array.

- 8afc342: Trim comments in the agent-catalog inputs to the repository's comment rules. No behavior change; the catalog payload is republished under the new version because its inputs changed.
- d3f190d: Compute `schedule:list` / `schedule:run` "next run" with the scheduler's own cron evaluator.

  The CLI carried a second estimator that ignored the task's timezone, the
  day-of-month / month / day-of-week fields, and any expression it had no branch
  for: `* 3 * * *` fell through and reported "now". `getNextRunTime` now walks
  `parseCron` + `matchesCron` (through `toTimezone` for a timezone-bearing task)
  forward from the next minute, which is the same predicate `ScheduledTask.isDue()`
  fires on, so the listed time is the one the scheduler will actually use. An
  expression that cannot match, or a timezone `Intl` does not know, shows as "-".

- fd6110e: Honor `--no-autofix` on `guren upgrade`.

  The flag was declared as `noAutofix`, but citty's argument parser has a
  dedicated `no-` branch that writes the key with the prefix _stripped_: passing
  `--no-autofix` set `autofix: false` and never set `noAutofix` at all. The
  command read `args.noAutofix`, which the args proxy resolved through `noAutofix`
  then `no-autofix` — neither of which existed — so the flag read as `undefined`
  and `guren upgrade` applied automatic fixes anyway, writing files the user had
  asked it not to touch. Only the `--noAutofix` spelling worked.

  The argument is now declared positively as `autofix` (defaulting to `true`), so
  citty's negation lands on the key the command reads and usage advertises
  `--no-autofix`. `--noAutofix` remains supported, because it is the spelling
  `--help` advertised for as long as it was the only one that worked — treat it as
  a documented alias, not as a shim to drop.

- Updated dependencies [b15c329]
- Updated dependencies [39d4fb2]
- Updated dependencies [154d23b]
- Updated dependencies [e135767]
- Updated dependencies [976bd07]
- Updated dependencies [d525672]
- Updated dependencies [8f6ab47]
- Updated dependencies [78f1a51]
- Updated dependencies [526edd1]
- Updated dependencies [78f1a51]
- Updated dependencies [2b4b542]
- Updated dependencies [3482012]
  - @guren/server@2.16.0
  - @guren/orm@2.6.3
  - @guren/core@1.13.1

## 2.14.0

### Minor Changes

- 09c56ce: Add the agent approval queue and `guren.approval_status` (RFC 0016 §5.4 item 4).

  A route declaring `agent({ approval: 'required' })` no longer refuses unconditionally. With `mcpPlugin({ approvals: { store, notify } })` configured, the first call becomes a pending record instead of an execution: nothing runs, the approvers are notified, and the caller is handed a request id. Once a human approves the record, repeating the same call with the same arguments performs it — once.

  **The pending answer rides as an error result carrying JSON, on a measured protocol fact.** An MCP `isError: true` result is delivered to the client with its `content` intact, including for a tool that declares an `outputSchema` — no `-32600`, no structured-content validation. Measured directly against the SDK client with a two-tool server, one plain and one with an output schema, both returning `isError` with a JSON body; both bodies arrived whole. That is what makes the pending state expressible at all, and it rides as a second content block rather than as `structuredContent`, which MCP defines for _successful_ results.

  **Approval binds to the arguments, not just the tool.** One canonicalization (`canonicalizeAgentApprovalInput`), hashed by `agentApprovalFingerprint`, read by both the creation and the lookup path — approving `posts.destroy {id: 5}` does not authorize `{id: 9}`. Key order does not change the match at any depth; types, array order, and absent-vs-null deliberately do. The fingerprint is taken over the **raw** arguments while the record stores the _redacted_ copy: fingerprinting the redacted copy would make approving `users.setPassword {id: 5, password: '…'}` authorize the same call with a different password. Only the hash is stored, so the queue does not become a second place secrets live. Approvals are **single-use** (`consume` is a compare-and-set the store owns) and **expire** (judged by framework code against a clock, never filtered by the store, because a store that forgot to compare would fail open silently), and are bound to the principal that asked. **Consumption happens before dispatch**: an approval is permission for one attempt, not one success — consuming afterwards would let concurrent calls pass the same check and make a crashed call replayable.

  **The store is the application's, opt-in, with no default implementation** — the audit sink's precedent, for the audit sink's reason. This endpoint runs on Workers and Lambda, where a queue that quietly fell back to process memory would approve a record the next isolate never saw. Unconfigured, an `approval: 'required'` tool stays refused fail-closed and absent from `tools/list`, and the refusal names the configuration line. `notify` hands the request over and the application decides who hears about it; `AgentApprovalRequested` ships as a ready-made `Notification` for the common case. The record is persisted before `notify` runs and is not awaited after, so a channel that is down costs an approver a message, never the request or the call.

  `guren.approval_status` is a second reserved meta-tool, `{ requestId }` in, its own output schema out, listed when a queue exists and the token grants at least one tool. **A caller may read only the status of a request it created**: another principal's id answers exactly as an unknown id does, converged on one branch in code, because any difference between the two answers enumerates other principals' pending actions. The audit trail keeps the distinction the caller does not get.

  Two deviations from the design as specified, both recorded in the RFC. A **pending** match is reused rather than re-filed — without that, an agent polling by re-calling the tool creates unbounded records and notifies approvers once per poll. A **rejected** call is not re-asked while its record is unexpired, and the refusal reports `status: 'rejected'` distinctly so a caller can tell it from a wait worth polling.

  `guren check` **fails** a route declaring `approval: 'required'` when it can read the app's `mcpPlugin({ … })` call and finds no `approvals` in it — without a queue the tool is uncallable rather than guarded. Positive evidence only: options this check cannot read (a variable, a spread) and an app with no readable call say nothing, since `guren check` has no per-finding ignore configuration. The option key is exported from `@guren/server` and read from there, never restated, because the CLI cannot import the plugin.

- e4b1ba4: Record `guren tool:call` in the agent audit trail, closing the last unrecorded surface of RFC 0016 §5.2.

  `'cli'` has been a member of `AgentSurface` since the events shipped, and `guren tool:call` is the whole of it — but the command emitted nothing. A developer could call a write tool from a terminal, acting as any user via `--as`, and the trail would show that nothing happened. It now records an `AgentToolInvoked` carrying `surface: 'cli'`, the tool name, the arguments masked through the _called_ route's own `.agent({ redact })` list, the HTTP status, and the duration of the dispatch — measured over the same span the App MCP endpoint measures, so the CSRF priming round-trip this surface needs is not billed to the tool.

  `@guren/server` now owns `createAuditEmitter` (with `AgentAuditEmitter` and `AgentAuditSink`), which `@guren/plugin-mcp` previously defined privately. It is the one rule for announcing an audit event — the sink called directly and the events emitted beside it — and it now has two readers, so a second copy is how one surface comes to swallow a sink failure the other warns about. Every line of its reasoning moves with it, including the measured fact that keeps the sink off the listener list: `EventManager.emit` awaits listeners in priority order inside a bare loop, so one unrelated application listener throwing would end the loop and silence the trail.

  The plugin publishes the emitter it built as the container service `AGENT_AUDIT_BINDING` (`'agent.audit'`), declared in `ServiceBindings` beside every other service name. The _emitter_ is bound rather than the sink, so a second caller cannot build a different one around the same sink and then disagree with the first about whether a failure warns. `guren tool:call` resolves that name — it does not, and must not, depend on `@guren/plugin-mcp`, which is not installed in every application. The name is a constant both sides import, because this is the first binding written by one package and read by another that cannot import it: two literals that drifted would leave the CLI recording nothing, which reads exactly like an application that configured no trail. The resolution is guarded at every step, including a container whose factory throws: a command that failed a tool call in order to record it would be the exact inversion the emitter is built to prevent.

  A `--preflight` is recorded as `guren.preflight`, never under the tool it rehearsed, which is the rule the MCP surface already follows — the handler did not run, so a record naming `posts.destroy` with a success status would be indistinguishable from a destroy that happened. The probed tool rides in the arguments, in the `{ tool, input }` shape the meta-tool's own arguments take on MCP, and the checked route's `redact` list masks the payload inside it. The distinction is decided by the answer rather than the flag: a `--preflight` against an application whose `@guren/core` predates the preflight seam runs the call for real, and that write is recorded under the tool that executed.

  Nothing is bound when no `audit` sink is configured, and then the command records nothing and runs unchanged — the same absence the endpoint already has, not a second sink writing somewhere an operator does not look.

  This surface emits **no** `AgentToolDenied`. Each of the four reasons names a check an adapter performs before synthesizing a request, and this one performs none: it holds no token to scope and no rate budget, and it dispatches directly. Its own two refusals (a missing path parameter, a URL dot-segment) are argument errors none of those reasons describes, and no request is sent for them, so there is no status a record could honestly carry — a deliberate divergence from the MCP endpoint, which answers the same two conditions with a synthetic 400 inside a tool result and records that. What the _application_ refuses arrives as a response, and so as an invocation with that status, exactly as on every other surface.

  The principal is `{ kind: 'user', id }` when `--as` names one and `null` otherwise, with `abilities` omitted rather than sent empty: abilities belong to a token and this surface presents none. `surface: 'cli'` carries the standing fact that no credential was verified, which is what lets the principal record who the application acted as without hedging — collapsing it to `null` would make an impersonation indistinguishable from an anonymous call, which is the one fact a reader of this trail most needs.

- 1fbbb04: Add the agent audit sink and `guren tool:log`, the durable half of RFC 0016 §5.2's audit trail.

  `@guren/server` gains the record: `AgentAuditRecord` is the one JSONL line shape a sink writes and a reader parses, `toAuditRecord(event, now)` derives one from an `AgentToolInvoked` or `AgentToolDenied`, and `parseAuditRecord(line)` reads one back — returning `null` for a blank line or the truncated final line a concurrent append leaves, so a reader stays usable against a file being written to. `DEFAULT_AGENT_AUDIT_PATH` names `storage/logs/agent-audit.log`. Redaction stays the emitter's contract: arguments arrive already masked and are carried across verbatim, because a second redaction rule beside the real one is one nothing reading a record could tell apart from it. The daily-file naming rule (`dir/name-YYYY-MM-DD.ext`) is now one exported function, `dailyFilePath` / `matchDailyFileDate`, that `DailyFileChannel` names its files with and the reader matches on — a second copy is how a writer and a reader drift apart, and the drift shows up as an empty log rather than an error. Extracting it also made the retention sweep's pattern escape its base path, so a log called `app.v1.log` no longer matches — and delete — files whose names merely differ in that position.

  **One behaviour change reaches every `DailyFileChannel`, not only the audit trail.** The retention sweep used to resolve its directory with `path.parse(path).dir`, which is the empty string for a base path that names no directory (`'audit.log'`), and `existsSync('')` is false — so a channel configured that way returned before looking at anything, and its `days` window never expired a single file however old. It now uses `path.dirname`, which answers `'.'`, so the sweep runs in the working directory the channel is already writing into. A channel configured with a bare relative filename therefore starts deleting dated files it previously left alone; only its own, as `matchDailyFileDate` decides, but in a directory that holds far more than a log directory does. Configure such a channel with a path that names its directory if that is not what you want.

  `@guren/plugin-mcp` gains `audit`: `{ file, days }` appends JSONL through the existing daily-file channel (rotation, retention, directory creation), `{ sink }` hands each record to a function. The sink is called **directly**, beside the event emit, and deliberately not subscribed as a listener: `EventManager.emit` awaits its listeners in priority order inside a bare loop with no try/catch, so the first one to throw ends the loop and every listener after it never runs. An unrelated application listener could therefore silence the audit trail, and the only evidence an operator would have of that is an empty file — a record of what agents did may not be contingent on what else the application happens to listen for. The events are still emitted unchanged for every consumer that legitimately is a listener, and a sink records with or without an event manager bound. A sink that throws, or returns a rejected promise, is warned about and does not fail the tool call it was recording; a sink dropping records in silence is the failure this feature exists to prevent.

  **The sink is opt-in, and the RFC is amended in place to say so.** The events themselves are still emitted by default, unchanged; what an application now asks for is somewhere to put them. A framework that appended to a file on its own would be wrong on two of the runtimes this endpoint is specified to run on — Workers has no writable filesystem, Lambda's is ephemeral — so the trail would degrade differently per deployment while the configuration looked identical. An audit trail whose completeness depends on where it happens to be running is worse than one an operator knows is absent.

  `guren tool:log` reads the trail back, with `--tail`/`-f` (following the midnight rollover to a new dated file), `--tool`, `--surface`, `--denied`, `--since 30m`, `-n`, and `--json`. It boots nothing: an audit trail has to be readable when the application it records is not startable. Files are read newest-first across the rotation set so `-n` spanning a rollover works, and `-n` applies after filtering — `--denied -n 50` is the last fifty denials, not the denials among the last fifty records, which over a busy trail is reliably empty and reads as "there were none". When there is no trail the command names the configuration line to add instead of printing an empty list, and it never pre-checks with `existsSync`: a permission error on a parent directory would answer "does not exist" and let the command make exactly the claim it must not. A `--tail` with no trail yet keeps waiting rather than exiting — the first record is exactly what someone running it is waiting for. `runToolLog` takes an optional `signal`, the only way to end a follow short of ending the process; it cuts the poll sleep short so an abort is answered promptly rather than up to one interval later.

- 0346aeb: Emit `inputSources` and `inputBodyNested` in `.guren/agents.gen.ts` (RFC 0016 §2).

  The manifest carried the merged `inputSchema` but not the inverse of that merge, so a client holding it could only guess which contract each argument came from. Guessing by HTTP method is wrong in both directions: a POST route's `query` keys would land in the body, where `validateQuery` never looks, and a path parameter would be posted instead of substituted into a URL that cannot be built without it.

  `inputSources` records the contract each merged property came from (`params` / `path` / `query` / `body`), and `inputBodyNested` marks a route whose non-object body was nested under a `body` key to give the tool an object root — a client that missed it would post `{ body: [...] }` to a route that validates the array itself. Both come straight off `deriveAgentTools()`, so the manifest and a live adapter still cannot disagree.

  Rendered through the same `__proto__`-safe literal writer as the rest of the manifest: the keys are argument names, and an argument may legally be called `__proto__`.

- c9947b9: Add `guren.preflight`, the preflight companion tool on the App MCP surface (RFC 0016 §5.4).

  Preflight could not be an argument of the tool being checked on MCP. A tool advertising an `outputSchema` must answer with `structuredContent` conforming to it unless the result is an error, and a verdict conforms to no route's output — so a tool that sometimes returned a verdict would sometimes violate its own contract, and reporting "allowed" as an error would be worse than not offering preflight at all. The verdict therefore gets a tool of its own: `guren.preflight`, taking `{ tool, input }` and answering with `{ tool, allowed, status, message }` plus the seam's `validated` / `unverified` and, for a refusal, the application's own `errors`. **One meta-tool for the whole catalogue, not one companion per tool** — per-tool companions double the tool count, against RFC 0016 §5.5's own catalogue-quality rule.

  Nothing about it re-implements a check. It resolves the named tool from the same derived set the endpoint serves and dispatches the same re-entrant request an ordinary call does, with `BuildToolRequestOptions.preflight` set, so the route's real middleware runs and the router's preflight seam stops the chain before the handler. A refusal comes back as a **successful** result carrying `allowed: false`: the caller asked whether the call would be allowed, and "no, here is why" answers that. `validated` and `unverified` are absent, not empty, when the request was refused before it reached the seam — a call stopped by authentication has nothing to report about checks it never reached. A response that is neither a verdict nor a refusal means the handler ran, and is reported as an error rather than as a rehearsal that did not happen.

  Checking a tool requires the **same scope** as calling it, or the companion becomes a way to probe the authorization surface of tools the token cannot call; an ungranted name produces the same `AgentToolDenied` (`reason: 'scope'`, naming the checked tool) a direct call would. A tool declaring `approval: 'required'` **is** checkable although it is not callable — that is exactly when "would this be accepted?" is worth asking, and the rehearsal executes nothing. `guren.preflight` is listed only for a token that grants at least one tool, since a token that can call nothing has nothing to rehearse and listing it would map the surface to a caller with no access to it. The call is audited as an `AgentToolInvoked` with `tool: 'guren.preflight'` — an agent probing what it may do is what an audit trail wants to show — recorded under the _checked_ tool's `redact` list, because the arguments being written down are that tool's. The checked tool gets no record: nothing was invoked.

  `@guren/server` exports `PREFLIGHT_TOOL_NAME`, `RESERVED_AGENT_TOOL_NAMES` and `isReservedAgentToolName` — one list with two readers. `guren check` **fails** an agent route whose tool name claims a reserved one (`agent-route-reserved-name:*`), and the endpoint drops such a route rather than serving two tools under one name, which an MCP client answers by rejecting the entire catalogue. Restating the name in either place is how the check comes to keep passing a route the endpoint has already shadowed.

- 2baf014: Stop the attachments scaffold from storing uploads inside the statically served tree, and add a `guren check` rule for apps already in that shape.

  `guren add attachments` used to configure `disk: 'public'`, which the storage scaffold roots at `./public/storage` — inside the directory the root asset server serves. Uploaded bytes were therefore reachable as static assets, by extension, with the content type that matches: an uploaded `.svg` came back as `image/svg+xml`, inline, and its script ran on the app's own origin with the app's own cookies. RFC 0015 already built the way out; the scaffold just did not take it.

  - The scaffolded `config/attachments.ts` now stores new attachments on the private `local` disk (`./storage/app`, outside `public/`) and enables the signed delivery route with `delivery: {}`. That route serves only an allowlist of content types inline, forces a download for everything else, and adds `nosniff` plus a `Content-Security-Policy: sandbox`.
  - `guren add attachments` mounts that route, calling `registerAttachmentRoutes(router)` from the app's route registrar. The entry file is probed from the routes-entry candidates rather than assumed, because attachments work on an API-only app, which ships `routes/api.ts` and no `routes/web.ts`. Unmounted, every attachment URL would 404 — and a delivery failure is a uniform 404 by design, so nothing at runtime would name the cause.
  - New `guren check` rule `attachments-public-disk`: `configureAttachments({ disk })` resolving to a `local` disk whose declared `root` is at or below the app's `public/` directory now fails. This is what tells an app scaffolded before this change that it is still in the old shape; nothing at runtime reports it, because serving the file is the intended behaviour of the disk it was put on. Positive evidence only — a non-`local` driver, a computed `root`, or two declarations disagreeing about one are skipped rather than guessed at, since the rule fails a build.
  - The attachments scans now see through transparent TypeScript wrapping (`as const`, `satisfies`, `!`, `<T>x`) wherever they judge a node's shape. Three spellings of that unwrap had drifted apart across the package (covering 2, 4, and 5 node types), so `@guren/cli`'s `ast-walk` module gains `unwrapTypeAssertion` and `objectLiteral` as the one rule, and `model-parser` and `schema-parser` now call it too.

    This is a behaviour fix, not tidying. The scaffolded `StorageProvider` ends its `disks` map with `as const`, so the `serve: 'redirect'` rule had never once read a real scaffolded app; and `configureAttachments({ … } satisfies T)` made _every_ attachments rule return nothing at all, because the shared entry scan tested for `ObjectExpression` without unwrapping. Both failed silently, since a scan that cannot read a config and a config with nothing to flag produce the same empty result.

  Existing apps are not rewritten. An app that wants the old behaviour keeps it by leaving its config alone and is told so by name; an app that wants the new shape moves `disk` to a disk rooted outside `public/`, declares it private in `disks`, and adds `delivery: {}` plus `registerAttachmentRoutes(router)`. `examples/blog` is one of those apps and now fails this rule; migrating it changes the attachment URLs its pages and E2E specs assert against, so it is tracked separately.

### Patch Changes

- 0a5dd3c: Export `DEFAULT_DELIVERY_ROUTE_NAME` from `@guren/core`.

  The delivery route's default name is a cross-package contract: `guren check`'s
  attachments rules judge, from another package, whether the name the delivery
  route registers under is claimed by more than one route. That rule kept its own
  copy of `'attachments.show'`, which would not have failed loudly if the
  framework's default moved — it would have stopped matching the route that was
  actually registered and reported a genuine collision as fine. The check now
  imports the constant instead of restating it.

- 8c15984: Fix five ways the attachments check and its scaffold misjudged real apps.

  All five were found by review after the rule shipped, and all five are silent by construction — the scans report "cannot read this" and "nothing to flag" as the same empty result, so each one looked like a clean app.

  - **An API-only app failed `guren check` immediately after `guren add attachments` ran.** The scaffolder mounts the delivery route in `routes/api.ts`, but the delivery rule fell back to `routes/web.ts`, found no entry file, and treated that as positive evidence nothing could have mounted the route. `route-registrar` now owns `resolveRoutesEntry()`, and the rule, both `doctor` probes and `routes-check` all resolve the entry through it instead of open-coding the probe with four different not-found policies.
  - **`as const` on a string switched the disk rule off.** `literalString()` read the assertion node rather than the literal under it, so `disk: 'media' as const` or `root: './public/uploads' satisfies string` answered "no value declared" — indistinguishable from a dynamic value, so the rule withdrew. It now unwraps, one level below the object unwrapping added with the rule.
  - **A disk symlinked into the served tree passed.** The containment test was lexical, but `guren storage:link` symlinks `public/storage` to `storage/app/public` and the storage guide documented `local` rooted at exactly that path — so an app that followed the documentation had its uploads statically reachable and was told it was fine. Containment now canonicalizes both sides and reads the served directory's own entries, judged against the `attachments/` prefix the engine actually writes to (so the scaffold's own root, which `storage:link` does not expose, is not falsely failed).
  - **The storage guide documented a shape `guren add storage` no longer scaffolds**, which is what made the previous item reachable. Both locales now show the scaffold's actual disks and carry an explicit warning against rooting an upload disk anywhere the served tree exposes.
  - **Re-running a scaffolder could emit a duplicate import.** `insertImport()` tested for its own exact statement, so a binding merged into a neighbouring import — the idiomatic form, and what any formatter produces — read as absent and a second `import { x } from 'y'` was appended, breaking compilation. It now decides on the AST: a name counts only when the module imports it as a value under its own name, so a commented-out or template-literal lookalike, a `type`-only import, and `X as wanted` (which binds the name from a different symbol) all still insert.
  - **The route graph `guren check` loads once and shares was itself read from `routes/web.ts`.** On an API-only app that left the agent-manifest, route-contract and agent-route checks judging a file the app never had, and the attachments delivery rule loaded the app's module a second time — two loads that could resolve different entries and disagree, in one run, about what the app mounted. The graph now resolves the entry the same way and the delivery rule reads its definitions.

  The rule's failure message and the scaffold's comment no longer claim stored XSS. Document content types served out of `public/` are forced to download since the `static-documents` guard landed, so that claim would have been untrue — and a build-failing rule must not assert something the framework stopped doing. What the rule reports instead is the access-control half the guard never addressed: bytes reachable by URL with no signature, no expiry and no authorization check, with the XSS case returning wholesale under `rootPublicAssets: { inlineDocuments: true }`.

- 29c4887: Fix two `guren check` scans that silently misread config wrapped in a transparent TypeScript assertion.

  Both read a call argument positionally and tested it for `ObjectExpression` without unwrapping first, so `satisfies` or `as const` around the object made the whole declaration invisible. That failure is silent by construction: these scans report "cannot read this" and "nothing to flag" as the same empty result.

  - Route registrar wiring read `defineModule({ … })` bare, so `defineModule({ … } satisfies ModuleDefinition)` looked like a module with no descriptor at all. The scope then fell back to the conventional `modules/<name>/routes.ts`, and a module whose registrar lives anywhere else — `routes/index.ts`, say — had its whole routes directory reported as unmounted.
  - The deploy-runtime scan read `createApp({ … })` the same way, so `createApp({ auth: {} } satisfies AppOptions)` dropped the session signal and the app passed the backed-session-store check instead of being warned. The file's generic identifier scan already walked through these wrappers; only this positional read did not.

  Both now go through `objectLiteral()` from `ast-walk`, the one rule for reading an object literal through transparent wrapping.

- 7e4aed6: Fix the CLI reads that silently misread source wrapped in a transparent TypeScript assertion.

  Each tested a node's shape (`ObjectExpression`, `ArrayExpression`) without unwrapping `as const` / `satisfies` / `!` / `<T>x` first, so a wrapper made the declaration invisible. The failure is silent by construction: these scans report "cannot read this" and "nothing to flag" as the same empty result.

  - `defineModel(users, { … } satisfies ModelOptions)` dropped every option at once, so `guren audit` reported a model with a `fillable` allowlist as having none, and a wrapped `base: AuthenticatableModel` lost its authentication classification.
  - A string-array config read as unreadable when the array itself carried the wrapper — `static fillable = ['title'] as const`, the idiomatic spelling — with the same consequences plus a skipped denied-credential-column check.
  - A wrapped drizzle column map made the whole table invisible to `parseSchemaTables`, and so to the schema checks, attachments table bindings, `make:feature`, and `guren context`. Wrapped column options read as opaque, so `timestamp('created_at', { withTimezone: false } as const)` skipped the Postgres `timestamptz` warning instead of earning it.
  - `broadcast('c', 'e', { id: 1 } as const)` rendered as `unknown` in `.guren/channels.gen.ts`, typing every listener's argument as unusable rather than as the shape it carries. A wrapped _name_ in the same call was worse still — the channel vanished from the generated types entirely — though that half is already fixed on main; a regression test now pins it.
  - `export default { … } as const` was absent from the inert-default-export set, so a shared-constants module was treated as possibly holding a console command and drew a registration warning nothing could resolve.
  - `mcpPlugin({ … } satisfies McpPluginOptions)` read as unreadable, and that scan's positive-evidence-only rule turned it into silence — an agent route requiring approval went unreported despite having nowhere to queue it.

  A review sweep of the same files found more of the same class, now fixed too: a `defineModel` `base:` option, a `static passwordHashField = '…' as const`, the entries of a wrapped allowlist array, a relationship name, and the drizzle table and column names — a lost column name made the `timestamptz` warning cite the property instead of the SQL column and drop its `USING` hint.

  Two widenings the unwrap could otherwise have caused are closed in the same pass. A `fillable: undefined as string[] | undefined` still reads as the absent option it is, rather than as mass-assignment protection the runtime does not apply. And a drizzle options object carrying a spread now reads as unreadable whether or not it is wrapped — `timestamp('c', { ...SHARED })` may well set `withTimezone`, so concluding "unset" warns about a column that was already right.

  All now go through `objectLiteral()` / `literalString()` / `unwrapTypeAssertion()` from `ast-walk`, the one rule for reading through transparent wrapping. That rule also gains its first direct tests: five wrapper spellings were handled but only two were exercised anywhere, and `ParenthesizedExpression` was unreachable through the shared parser's plugin set at all.

- Updated dependencies [09c56ce]
- Updated dependencies [e4b1ba4]
- Updated dependencies [1fbbb04]
- Updated dependencies [0346aeb]
- Updated dependencies [c9947b9]
- Updated dependencies [0346aeb]
- Updated dependencies [0a5dd3c]
- Updated dependencies [39db410]
- Updated dependencies [bf4020f]
- Updated dependencies [691f12a]
- Updated dependencies [1eb4303]
- Updated dependencies [58f2835]
- Updated dependencies [cfef2ad]
- Updated dependencies [7bcd5d6]
- Updated dependencies [202cd67]
- Updated dependencies [a6e3a1f]
- Updated dependencies [4831473]
- Updated dependencies [1414267]
- Updated dependencies [202cd67]
- Updated dependencies [0076c39]
  - @guren/server@2.15.0
  - @guren/core@1.13.0
  - @guren/orm@2.6.2

## 2.13.0

### Minor Changes

- e72244a: Check, audit, and context support for agent-exposed routes (RFC 0016 Phase 1c).

  - `guren check` gains agent-route rules, running in the normal suite for any app whose routes declare `.agent()` metadata (an app with none contributes nothing). Failures: a route with agent metadata and no name (the tool name is the tool's identity), a tool name outside the MCP grammar `^[A-Za-z0-9._-]{1,128}$`, two routes resolving to one tool name, and a non-read-only tool with neither an authorization capability on its middleware chain nor `this.authorize(...)` in the action — authentication is not authorization, so `this.auth.userOrFail()` or an API-token check still fails, with its own message. Warnings: a route that declares no output schema or resource hint, an action that answers with `this.inertia(...)`, a body-carrying route with no `body` schema, a read-only tool whose action deletes, updates, or force-writes records (both an explicit `readOnlyHint: true` on a mutating verb and the GET/QUERY default — read-only is what exempts a route from the authorization rule, so it is held against the body), a controller file that could not be read at all, and any verdict the check could not reach because the handler body is one it does not read — an inline handler, or a controller outside the sources it scans. A routes file that fails to load is reported once, as `route-graph`, for the route-contract and agent-route checks together.
  - `guren audit` treats agent-exposed routes more strictly: a body-validation finding that is a warning for an ordinary route becomes a failure when the route is an agent tool (same finding key, so existing `config/audit.ts` entries keep applying). New `agent-annotation:` rule: `destructiveHint: false` declared on an action that deletes, updates, or force-writes records warns, as does the same claim over an action body the audit could not read; a controller file that could not be read is reported as `controller-unreadable:`.
  - `guren context <Entity>` gains an `## Agent Interfaces` section describing each agent-declared route as the tool it becomes (name, description, input parts, output, authorization, annotations, approval). `ContextRoute` carries the declared `agent` metadata and a derived `authorization` field, which names an ability only when the middleware chain makes exactly one derivable.
  - The coding-agent harness gains an `agent-interface` skill, plus `.agent()` coverage in the routing rule file and the API digest. `CONTEXT_ROUTE_FEATURES` is exported so a consumer resolving this package from an app — the development MCP endpoint does — can tell "this app exposes no agent tools" from "this CLI is too old to answer".

- 327b4b5: Generate the agent tool manifest, and inspect it from the CLI (RFC 0016 PR-1b).

  - `guren codegen` writes `.guren/agents.gen.ts` for apps whose routes declare `.agent()` metadata, between the data types and the API client. Every tool is derived through `deriveAgentTools()` — the same call a protocol adapter makes — so the manifest and a live server cannot disagree about a tool's name, schemas, or exposure. What codegen adds is the half only the CLI can see: a route's `resource` hint carries a Resource _class name_, so the payload type behind it is appended to the tool description and emitted as a `Data.*` reference in `AgentToolOutputTypes`. Apps with no agent routes get no file, and a previously generated one is removed.
  - `guren tool:list` prints the tools an app exposes (method, path, MCP/WebMCP exposure, ability, annotations); `guren tool:inspect <name>` shows one tool's full derivation. Both derive live from the route graph rather than reading the manifest, so a stale or absent one cannot answer for what an agent would see. `--json` on either.
  - `guren check` and `guren doctor` account for `.guren/agents.gen.ts` conditionally, and in both directions: the manifest is expected when the derivation yields at least one tool, and a file left behind after the last `.agent()` was removed is reported as stale rather than passing green. Both findings name `guren codegen`, which is the command that resolves either — so the remedy always clears the state it was printed for.

- a259c3b: Add `guren tool:call` and `TestApp.agent()` for invoking agent tools (RFC 0016 §6)

  `guren tool:call <name> --input '{"title":"x"}'` boots the application and
  invokes one agent tool through the framework's own dispatch contract — the same
  derivation, request building and response mapping an MCP client's call goes
  through, so there is no CLI-only code path to drift. Its tools come from the
  booted app's route graph rather than a routes file, so a tool it can name is a
  tool it can reach. `--as user:42` authenticates the call (development only: it
  sets `GUREN_TESTING=1` for the process, and says so), `--preflight` asks for a
  verdict instead of an execution, and `--json` emits a machine-readable result.
  A call that comes back as an error result exits non-zero.

  `@guren/testing` gains `app.agent()`: `call(name, input, { as, preflight })`
  returns a result carrying `assertOk`, `assertStatus`, `assertDenied` and
  `assertStructured<T>()`, chainable on the pending call like every other
  `TestApp` request, plus `tools()` for the derived catalog. Calls inherit the
  app's standing headers, so `(await app.withCsrf()).agent()` composes.
  `TestApp.fromFetch()` and `fromWorkers()` carry no route graph and say which
  constructor to use instead of reporting an empty tool list.

- a748a05: Add `guren token:issue`, which mints an API token scoped to the agent tools an app exposes (RFC 0016 §5.1).

  ```
  guren token:issue --name ci-agent --user 42 --tools 'posts.*' --read-only --expires 30d
  ```

  `--tools` takes a comma-separated list of full scopes (`tool:posts.store`, `tools:read`, `tools:*`, `tools:posts.*`) or their shorthands (`posts.store`, `read`, `*`, `posts.*`). The tool list every scope is judged against is derived live from the route graph — the same `deriveAgentTools()` call `tool:list` and a running adapter make — so what the command prints is what a dispatcher will honour.

  This is the issuer half of the split the scope grammar describes: a token guard must grant less on anything it cannot parse, so it ignores a malformed ability silently, while here the same entry is a typo a human is still looking at. Every refusal happens before anything is written:

  - a scope the grammar cannot parse is rejected by name, showing how a shorthand was read when that differs from what was typed;
  - a scope matching no current tool is rejected too — it is either a typo or a _latent grant_, a stored pattern that would activate with no further consent the moment a matching tool is added. `--allow-unmatched` accepts one deliberately and warns in exactly those terms;
  - `tools:*` requires `--yes`;
  - `--expires` accepts `30d` / `12h` / `45m` and refuses both zero and a duration past the Date range — either end mints a token every expiry check reads as already expired. Omitting it issues a non-expiring token and warns.
  - an empty `--user` or `--name` is refused, which a `required` flag alone does not catch: a token with no user authenticates as nobody, and one with no name is unidentifiable when someone comes to revoke it.

  `--read-only` intersects the grant with the read-only tools and stores the concrete `tool:<name>` entries it resolved to, never the pattern: the grammar has no "read-only subset of `posts.*`" form, so a concrete list is the only faithful encoding — and it is fail-closed, since a write tool later joining that family joins no stored entry. Under `--read-only` a scope resolving only to write tools is refused rather than silently dropped, `--allow-unmatched` included: concrete entries cannot activate later, so that combination could not keep the flag's promise.

  A grant covering both read-only and write tools warns about the lethal-trifecta shape without refusing it. `--json` emits one machine-readable object carrying the token, the granted tools split read/write, and the warnings. The plain token is printed once and stored hashed.

  Repeated flags are read last-wins throughout: citty arrays a repeated flag and an array is truthy, so `--yes=false --yes=false` would otherwise authorize a `tools:*` grant the user twice declined, and a repeated `--user` would be stored comma-joined as a principal nobody is. `--user` keeps a digit string that is not its own numeric spelling (`0042` stays a string; `42` becomes a number for a serial key). `--app` now resolves the application entry from the root it names, so the token lands in the store of the same app its tools were derived from. Only tools exposed on MCP count toward a grant — a bearer token reaches no other surface. An application whose `boot()` rejects fails the command instead of minting against a half-configured store.

- ea515ae: Add `guren tool:dev`, which serves this application's agent tools locally with a throwaway bearer token and prints the MCP Inspector invocation that connects to it (RFC 0016 §6).

  The endpoint is the application's own — the command mounts nothing and inspects nothing. What it adds is the one thing that makes the real endpoint awkward to try: a token, without asking anyone to mint a lasting credential to look at a catalogue.

  The token is ephemeral by construction rather than by policy. It is issued into a `MemoryApiTokenStore` the command creates and then installs over whatever store the app configured, so nothing is written to the app's real store and nothing survives the process — "revoking" it is exiting. The override works because `@guren/plugin-mcp` resolves the store per request rather than at boot.

  Before printing anything the command asks the running app whether the endpoint is really there: a mounted one answers 401 without a bearer, an app that never registered the plugin answers 404, so a missing `mcpPlugin()` is named as such instead of surfacing later as a confusing client error. `--path` covers a plugin mounted elsewhere, `--as <id>` picks the user tool calls authenticate as (the default is a placeholder matching no record, so listing works and a call whose policy loads a user fails visibly), and the command refuses to run with `NODE_ENV=production`.

### Patch Changes

- 8f43757: Correct the agent-interface skill's account of what ships. It told every scaffolded app that `expose`, `approval`, and `redact` were "recorded now; acted on when those surfaces ship" — `@guren/plugin-mcp` honours all three today, hiding unexposed tools, refusing approval-required ones fail-closed, and masking the named fields in the audit events. Two things in that table genuinely have not shipped — `expose.webMcp` and the approval _queue_ — and the skill now names those two instead of disclaiming the whole set.
- 51e5d6a: Controller actions written as class fields (`store = async () => {}`, `show = () => this.inertia(...)`) are now recognised everywhere the CLI reads a controller.

  `Router` dispatches to a function-valued class field exactly as it does to a method declaration, but four of the five class-member walks in the CLI tested only for a method declaration. `guren check` and `guren doctor --next` never reported an empty field action, `guren context <Entity>` left one out of the bundle entirely with nothing to say it had been skipped, and `spec:generate`'s screens view attributed the page such an action renders to no route at all. All five now share one answer to which members of a controller are actions, and member names are read through the same rule the rest of the CLI uses — so a quoted key (`'store'() {}`) counts, and a computed one (`[store]() {}`) is skipped rather than guessed at from its literal text.

- cfb4a8d: Host the single-child wrapper unwrap step once, in `internal/zod-compat`.

  Three walks look through zod's wrappers for different reasons — finding the
  object behind a params schema, rendering a TypeScript type, deciding whether a
  property may be omitted — and each carried its own copy of the traversal. The
  copies agreed, but nothing made them: a wrapper name or pipe direction known to
  one and not another silently changes an answer, which is the whole reason the
  vocabulary itself already lived in one place.

  `unwrapSingleChild(schema, io)` now applies that vocabulary for all of them.
  What each caller _concludes_ from a wrapper stays with the caller, because those
  conclusions legitimately differ: the CLI's type renderer reads only the side of
  a `.pipe()` it renders so presence matches the type it names, while the JSON
  Schema walker and the route contract check require both sides to permit
  omission. No behaviour changes.

  Internal by `contributing/api-stability.md` — reachable only through a deep
  import, with no stability guarantee. `@guren/cli` is released alongside so its
  `@guren/server` range admits the version that introduces the helper it now
  reaches through `@guren/core/internal/zod-compat`.

- Updated dependencies [8f43757]
- Updated dependencies [0cf0260]
- Updated dependencies [a3a96ae]
- Updated dependencies [e72244a]
- Updated dependencies [327b4b5]
- Updated dependencies [ea515ae]
- Updated dependencies [5cbccb0]
- Updated dependencies [a9077f4]
- Updated dependencies [ec10be6]
- Updated dependencies [a259c3b]
- Updated dependencies [15f969a]
- Updated dependencies [1161036]
- Updated dependencies [bc70b7f]
- Updated dependencies [3b55863]
- Updated dependencies [cfb4a8d]
- Updated dependencies [89aa23f]
- Updated dependencies [1218a8a]
- Updated dependencies [9e19202]
- Updated dependencies [4335cbc]
  - @guren/server@2.14.0
  - @guren/core@1.12.0

## 2.12.0

### Minor Changes

- 677b4c8: Add attachments codegen (RFC 0013 Open Question 4, RFC 0010 §2): `guren
codegen` now reads each model's `Attachable(...)` declaration and emits
  `.guren/attachments.gen.ts` with `AttachmentsMap` (collection name → 'one' |
  'many', keyed by model class name) and `AttachmentVariantsMap` (declared
  variant names per collection). Apps without Attachable models get no file —
  a stale one is removed — and a declaration that cannot be statically read is
  skipped with a warning rather than emitted partially. The Vite plugin
  regenerates the map when `app/Models/**` (or a module's) changes, `guren
context <Entity>` lists the entity's attachment collections, and `guren
check` flags models mixing in `Attachable(...)` in an app with no
  `configureAttachments()` call.
- f6037db: Delivery-route wiring checks (RFC 0015 Part 4). `guren check` now flags a
  `configureAttachments({ delivery })` with no `registerAttachmentRoutes()`
  route in the loaded route definitions — private attachment URLs would be
  minted that 404, and every delivery failure is a uniform 404 by design —
  and a `serve: 'redirect'` disk whose storage config declares a driver
  that can never presign (`local`, `memory`), which at serve time silently
  downgrades to proxy. Both judged on positive evidence only; anything not
  statically readable is skipped, never guessed. The attachments scaffold's
  config comment now points at the delivery route.

### Patch Changes

- 0096603: fix(cli): `agent:sync --prune` no longer deletes rules files your project wrote

  `.claude/rules/` and `.agents/rules/` were claimed as whole directories, so
  `--prune` removed any file there the current harness does not ship — including
  the project's own conventions file, which is exactly what the same command's
  output tells you to keep ("keep project-specific rules in files of your own").

  The claim is now by rule filename, the way skills have been claimed since
  v2.9.0: only the rule files the harness ships, plus the filenames earlier
  harness versions shipped, are reported or removed. A rules file of your own,
  including one in a subdirectory, is left alone and no longer listed at all.

  Renamed framework rules are still cleaned up: the native `guren-*` copies by
  their prefix, and the copies in the canonical roots under the names past
  releases wrote.

- Updated dependencies [36257a7]
- Updated dependencies [fa7e6c7]
  - @guren/server@2.13.0
  - @guren/core@1.11.0

## 2.11.0

### Minor Changes

- a19ff6f: Add the `guren add attachments` blueprint (RFC 0013 Part 4): appends the
  attachments table to `db/schema.ts` for the app's dialect, writes
  `config/attachments.ts` and an `AttachmentsProvider` that wires
  `configureAttachments()` at boot, registers the `attachments:prune`
  console command, and installs the storage blueprint first when the app has
  no `StorageProvider`.
- 6fc3156: Restyle the `make:auth` and `make:feature` scaffold output with the Guren UI design tokens: pages render in the guren.dev light/dark themes via `bg-g-*` / `text-g-*` utilities, flash and error messages become diagnostic rows, and the destructive delete action is an outline + confirm instead of red text. Both commands now ensure the app carries `resources/css/guren.css` and its `app.css` import (idempotent — apps scaffolded by create-guren-app ship them already). The blog blueprint's dashboard page moves in lockstep.
- d8abe78: Add `guren make:feature --attach "cover:one,images:many"` (RFC 0013 Part 4):
  wraps the generated model in the `Attachable` mixin (`hasOneAttached` /
  `hasManyAttached` with `image: 'require'`), wires the store action to read
  uploads via `this.file()` / `this.files()` and `Model.attach()`, and makes
  the destroy action call `Model.purgeAttachments()` before deleting the row —
  deletion is explicit because the polymorphic attachment rows carry no foreign
  key. The flag is refused, with guidance to run `guren add attachments` first,
  when the app has no `configureAttachments()`. `guren add resource` passes
  `--attach` through.

### Patch Changes

- Updated dependencies [104c9b6]
- Updated dependencies [d1b1eb6]
- Updated dependencies [451755c]
  - @guren/server@2.12.0
  - @guren/core@1.10.0

## 2.10.0

### Minor Changes

- b637f7e: Teach the agent commands about attachments (RFC 0013 Part 3):
  `guren check` now fails when `configureAttachments()` binds a table its
  `db/schema.ts` does not export (the layer takes the table untyped, so this
  otherwise only surfaces at runtime), and `guren audit` recognizes uploads
  handed to a typed `attach()` as validated by the attachment declaration's
  pipeline instead of demanding `validateBody()` for them.
- 4fd7ca9: Emit payload types data.gen.ts cannot copy as import-type references

  A Resource whose payload type is exported but has no copyable object body — a
  `z.infer<typeof Schema>` alias, an intersection, a merged interface — is now
  emitted as `export type X = import('../app/Http/Resources/XResource').XData`
  instead of being omitted with a warning. One zod schema can therefore serve as
  the single source of truth for a route's `output:` contract and its Resource's
  `Data.*` type. Unexported and generic declarations stay refused; the
  unexported warning now says that exporting the declaration fixes it.

- ca7f360: Stop casting record columns in scaffolded resources

  `make:feature`, `guren add resource` and `make:resource` wrote
  `id: this.resource.id as number` and `title: this.resource.title as string`
  into every generated resource. The record is `typeof table.$inferSelect`, so
  each column is already typed and the casts only hid mistakes: `as string` on a
  column that is later made nullable swallows the `null` while the resource keeps
  compiling, and `as number` hard-codes a primary key an app with a UUID does not
  have. The key's type is now read off the record (`id: PostRecord['id']`).

  `json` columns keep their assertion, in every dialect: `jsonb()`, `json()` and
  `text({ mode: 'json' })` all infer `unknown` unless the schema pins a `$type`.

  Generated resources also declare their payload as the `Resource` class's second
  type argument instead of overriding `toJSON()` to cast. That argument arrives in
  the `@guren/core` released alongside this one, so upgrade `@guren/core` and
  `@guren/cli` together — `bunx guren upgrade` does that, and a lone CLI upgrade
  would scaffold a resource the installed core cannot type.

### Patch Changes

- Updated dependencies [6832953]
- Updated dependencies [02930f4]
- Updated dependencies [b637f7e]
- Updated dependencies [ca7f360]
  - @guren/core@1.9.0
  - @guren/server@2.11.0

## 2.9.1

### Patch Changes

- 7d7ded5: Declare the optional siblings these packages import so their types stop being `any`.

  `@guren/cli` reaches `@guren/openapi`, and `@guren/testing` reaches `@guren/core`,
  through a dynamic `import()` only. Neither was declared, so under each package's
  `tsconfig.build.json` (which clears `paths` so the declaration emitter cannot
  write stray `.d.ts` files beside a sibling's source) the specifier was
  unresolvable, the import was silenced with `@ts-ignore`, and everything inferred
  from it degraded to `any`.

  Both are now declared as **optional peer dependencies**, which resolves them to
  the sibling's real declarations. Neither npm nor bun installs an optional peer
  automatically, so nothing changes about what an app installs — but an app that
  does have the sibling now gets it type-checked, and the mismatch this surfaced
  in `@guren/testing` (its structural `Application` constructor type disagreed
  with the real one about `providers`) is fixed rather than hidden.

- 8871c4c: Build with tsdown instead of tsup, and emit declarations with the native TypeScript 7 compiler. The public file layout of every package is unchanged (same `dist/*.js` / `dist/*.d.ts` entry names, shebangs, and `exports`); only the internal chunk names differ. tsup is unmaintained and its declaration bundler needs the JavaScript compiler API that TypeScript 7 no longer ships.
- 49f7edb: Keep scaffolded apps and the framework compiling under TypeScript 7.

  - Scaffolded `tsconfig.json` no longer sets `baseUrl`, which TypeScript 7 rejects (TS5102); `paths` already resolves from the tsconfig directory without it.
  - `guren doctor` warns on a root `baseUrl` (TypeScript 7 rejects it), and its autofix removes one while adding the `@/*` alias.
  - A `resources/js/vite-env.d.ts` declares the virtual `@vite/client` module, since TypeScript 6+ checks that side-effect imports resolve.
  - The dev banner's JSON import uses the standard `with { type: 'json' }` attribute instead of the removed `assert` form.

- c7626e7: Recognize every spelling of a project-root `baseUrl` in `guren doctor`

  The tsconfig alias check compared `baseUrl` against the literals `"."` and
  `"./"`, so a root `baseUrl` written any other way — an absolute path equal to
  the project root, `"./."`, or `""` — fell into the "repoints the alias" branch.
  That reported the wrong cause and turned the autofix off, leaving behind a
  `baseUrl` TypeScript 7 rejects (TS5102). The comparison now resolves both paths
  instead of enumerating spellings.

- Updated dependencies [deaa5c0]
- Updated dependencies [8871c4c]
- Updated dependencies [49f7edb]
  - @guren/server@2.10.1
  - @guren/core@1.8.1
  - @guren/orm@2.6.1

## 2.9.0

### Minor Changes

- 7ad63f0: Report a routes or health file that could not be read, instead of an empty result

  `guren context` rendered `## Routes (0)` / `No routes loaded.` and exited 0
  whether the app had no routes or its routes file had thrown on import —
  `loadContextRoutes` caught every failure and returned `[]` with no message.
  The reason is now carried on `ProjectContext.routesError`, printed under the
  Routes heading, and included in `--json`. A routes file that is simply absent
  is still not an error: an api-only or mid-scaffold app legitimately has none.
  `guren context <Entity>` now makes the same distinction, which it did not
  after #482 — it reported a missing routes file as one that could not be read.

  Every loader that degrades a missing file to an empty result now shares one
  rule for what "missing" means, `isDefinitelyAbsent()`. `fileExists` rethrows
  anything that is not `ENOENT`, so a `routes` that is a regular file crashed
  `guren context`, `guren context <Entity>` and `spec:generate`/`check --spec`
  outright; `existsSync` does the opposite and answers "no", so a dangling
  `app/health.ts` or `guren.arch.ts` symlink was silently ignored and the
  command reported a clean result from a configuration it never read. Only
  `ENOENT` now means absent; everything else reaches the loader, whose error is
  what gets reported. Adopted by the three routes callers and by health,
  `guren.arch.ts`, and `config/audit.ts` discovery. Absence stays silent only on
  the _default_ path: a `--routes` or `--health` the caller named is a typo or a
  wrong app root when it is not there, and is reported like any other unreadable
  file.

  `fileExists` keeps the old semantics at its remaining call sites, and two of
  them are worth naming rather than leaving to be rediscovered. Inside
  `guren check`, `route-path-check.ts` skips its scan on a file it reads as
  absent, while `console-check.ts` and `routes-check.ts` already report — but
  report the wrong reason, telling you to create a file you can `ls`; all three
  also still crash outright on a non-ENOENT probe. And `app-surface.ts` reads a
  dangling `routes/web.ts` as the negative evidence that an app cannot render a
  page, which is the expensive direction for a rule its own doc says must run on
  positive evidence only. They are left for one change together, since the
  question of whether a skipped scan belongs in the report is worth settling
  first.

  `guren health:check` had the same shape with worse output: a health file that
  existed and failed to import was logged at debug level (invisible by default)
  and reported as "No health manager found", followed by instructions to create
  the file the user already has — while `--json` answered `"status": "healthy"`
  off the built-in memory and uptime checks. It now names the file and the
  reason, carries a failing `health-config` check into the report, and exits 1.
  An explicit `--health <path>` that does not exist, or that imports cleanly and
  exports no recognizable manager, is reported the same way: the user named that
  file, so anything stopping it from yielding a manager is a failure rather than
  a search miss. The default candidate list stays a search, and is now deduped
  by canonical path so a case-insensitive filesystem cannot report one file
  twice — including when that file is a dangling symlink, where `realpath`
  cannot answer and the link's own inode identifies it instead. A file exporting
  both a placeholder `health` and a real `healthManager` now finds the real one:
  the export was picked by truthiness and only then tested for shape, so its
  checks never ran. A load failure is reported even when a _later_ candidate
  does yield a manager, so a broken `app/health.ts` beside a working leftover no
  longer answers `"status": "healthy"`. And `--health` with an empty value is
  treated as no flag at all: the mode switch and the path list read it
  differently, so `--health=` applied named-file strictness to the default
  search and failed an app that passes without the flag. `--json` no longer
  prints its console prose to stdout either — that prose was landing in front of
  the document, so the output only parsed when something else had already
  silenced consola. And a report from the app's own manager is normalized before
  it is rendered or added to: nothing type-checks what crosses the `import()`
  boundary, and one without a `checks` array used to kill the command outright.

  Test fixtures are written into temp directories with no `node_modules`, where
  Bun's last resort for a bare specifier is to install it — from the global
  cache, and from npm on a miss. Auto-install is now disabled in each fixture,
  so one that needs `@guren/*` links the workspace copy explicitly rather than
  silently binding the published one.

- fc15bb8: Add a route contract check to `guren check`: a `params` schema key or a `bind` key that names a parameter its route path never declares.

  Both are silent today. A required `params` key the path cannot supply makes every request to that route fail validation with a 422 before the handler runs; an optional or defaulted one never fails at all, and quietly hands the controller `undefined` or a schema default in place of a value from the URL. A `bind` key with no matching path parameter is skipped when the request is resolved, and the controller's `this.model()` then throws `No model binding found` — at request time, from a route that type-checks.

  The check reads _registered_ route definitions rather than the routes file's AST, because the path a route registers is the joined one (`group()` prefixes and `resource()` expansions already applied) and a params schema is usually imported from somewhere the routes file does not spell out. A required stray key reports as a failure, an omissible one as a warning, and a schema whose shape cannot be read reports as a stated skip rather than passing silently. Only the direction that is always a defect is reported: a path parameter the schema leaves out is harmless, since zod strips what it does not declare.

  Plain `guren check` still sets no exit code, as it never has; `guren check --ci` gates on these results along with the rest of the suite.

## 2.8.0

### Minor Changes

- f6f16fd: `guren agent:sync` no longer overwrites managed files silently. Files already matching the latest template are skipped and reported as up to date (line-ending-only differences count as up to date, so a CRLF checkout is not warned about forever); a file whose contents differed — an older version or a local edit — is listed as replaced, with a warning that local edits to framework-managed files do not survive a sync. A new `--dry-run` flag on both `agent:sync` and `agent:init` reports what a run would write, replace, or prune without changing any file; combined with `--prune` it says what would be removed, and the closing hint repeats the flags the preview ran with. `AgentHarnessResult` gains `replaced`, `unchanged`, `mode`, `dryRun`, and `pruneRequested` fields, and `written` now reports only the files actually written.
- 1e44a1d: `guren check --arch` can now enforce boundaries at the type level. Type-only imports (`import type`, `export type ... from`, and `import('...').X` in a type position) still compile away and are skipped by default, but a rule — or the whole rule set — can opt in with `includeTypeImports: true`, and the `defineArchRules` JSDoc now states the default explicitly. Violations found this way are labeled `(type-only)` in the report.

### Patch Changes

- 49b1d04: Exempt the agent-catalog changeset gate on a moved `@guren/cli` version rather than on a manifest-only diff. A push or squash carrying both a catalog change with its changeset and the `changeset version` commit that consumes it no longer fails the gate, and a manifest edit that leaves the version alone is now gated rather than waved through.
- 352a76f: `guren check` no longer demands a console registration for files under `app/Console/Commands/` that declare no command. A constants or helper module living next to the commands used to produce a warning that could never be resolved. The registration check now covers only files that could surface a command: a class (declaration or expression) with a superclass or a `signature`/`handle` member, a re-export with a source, or a default-exported identifier or call. Files that fail to parse stay in the check, since they cannot be shown to declare no command — and are no longer double-reported as "skipped" by the coverage summary. `guren context` lists commands through the same predicate, so the two commands agree about what a helper module is.

## 2.7.1

### Patch Changes

- 10459aa: Report a routes file `guren context <Entity>` could not read, instead of reporting that the entity has no routes.

  The entity bundle loads the routes file for real — it imports it to read the definitions off a router — and caught every failure of that import as an empty result. An app whose routes could not be loaded therefore rendered exactly what an app whose entity has no routes renders: `## Routes (0)` and `No routes reference this entity.`, exit 0. Every reader of that bundle, agent or human, had no way to tell a confident answer from a failed one. The reason is now printed in place of that line, with the note that the list is incomplete.

## 2.7.0

### Minor Changes

- 14a0b2d: Ship the agent-catalog sources and generator behind `gurenjs/agent-skills`

  Adds `packages/cli/templates/agent-catalog/`: the two on-ramp skills
  (`guren-new-app`, `guren-harness`) and the manifests published to the
  Claude Code plugin marketplace, the Agent Skills CLI, and Agent Plugins v1
  clients as `gurenjs/agent-skills` (RFC 0011). The rendered payload is not
  committed; `scripts/build-agent-catalog.ts` renders it and
  `audit:agent-catalog` asserts, in CI, that every `guren` command and flag
  the skills name is one the CLI registers, every target is in
  `AGENT_TARGETS`, and the root `plugin.json` conforms to the vendored Agent
  Plugins v1 schema.

  To make that audit derivable, the builtin command registry moves from
  `bin.ts` into an importable `commands.ts` with no top-level side effects.
  Nothing user-facing changes: `guren --help` lists the same commands.

- fc22c89: `agent:sync --prune` no longer deletes skill directories under names the framework never shipped

  The stale-file scan claimed `.claude/skills/` and `.agents/skills/` as whole
  directories, so any skill directory the current harness did not plan was
  reported stale and, with `--prune`, deleted. Those directories are shared
  with installers the framework does not control — `npx skills add` and Agent
  Plugins clients copy third-party skills straight into them, flat and
  unnamespaced — which made every such skill a prune candidate, including the
  framework's own catalog-distributed ones (RFC 0011).

  The skills roots are now claimed per skill directory: the ones the harness
  ships, plus a `RETIRED_CANONICAL_SKILLS` list of names it used to ship, so a
  skill that leaves the canonical set is still cleaned up. Anything else under
  those roots is never entered, listed, or deleted. Rules roots and the
  `guren-*` native rules are unchanged. The change can only delete less than
  before; a user who relied on `--prune` to clear third-party skills now
  removes those by hand.

- 6ea8279: Report what `db:make` actually generated instead of an unconditional "Migration generated."

  `drizzle-kit generate` exits 0 whether it wrote a migration or printed "No schema changes, nothing to migrate.", and the CLI reported ✔ off that exit code. Paired with the empty-folder warning `db:migrate` now prints, a user whose `db/schema.ts` has no pending changes got a loop with nothing in it explaining why: warning → `db:make` → ✔ → `db:migrate` → the same warning.

  `makeMigration()` now diffs the migrations folder around the child process and resolves that folder the same three ways it decides drizzle-kit's arguments — an explicit `--out`, the `out` the drizzle config declares, or the default. `db:make` names the migration it generated, and warns `No migration generated in db/migrations — db/schema.ts has no changes since the last one.` when there was none, pointing at the schema rather than back at `db:make`. The command still exits 0.

  The folder is reported only when it was positively resolved: a drizzle config that declares no `out`, or one that throws on import, leaves the previous message rather than naming a folder drizzle-kit may not have written to.

  `makeMigration()` now resolves to a `MakeMigrationResult` rather than `void`, and that type is exported alongside `MakeMigrationOptions` so a caller can name what it receives.

- 50bdfec: Report an empty migrations folder from `db:migrate` instead of "Database migrations completed."

  `migrateDatabase()` returns before it touches a connection when the folder holds no drizzle-kit migrations, so the CLI reported success for a run that applied nothing and created no database. On a fresh app that is the last green line before `db:seed` fails on a missing table, far from the cause.

  The driver handles now resolve a `MigrationRunSummary` (`migrationsFolder`, `migrationsFound`, `looseSqlFiles`) from `migrateDatabase()` and `resetDatabase()`, and `db:migrate` warns `No migrations found in db/migrations — nothing was applied.`, pointing at `bun run db:make`. `db:reset` and `db:fresh` report the same run, where the ✔ was worse: they drop every table first, so the reported success described a database that had just been emptied. All three now carry `migrationsFound` and `looseSqlFiles` in their `--json` output whenever the app's ORM reports them. A folder holding loose `.sql` files gets the warning without the `db:make` hint — those migrations exist, they are just in a shape the drizzle migrator skips, which the ORM already explains. The command still exits 0, and a `config/database.ts` whose migration function reports nothing keeps the previous message.

  `create-guren-app` also names `db:make` in the closing reminder it prints after scaffolding authentication, the one step of that sequence the reminder left out.

- c8489f9: Report an empty seeders folder from `db:seed` instead of "Database seeders executed."

  `runSeeders()` loops over zero seeders without complaint, so the CLI reported success for a run that wrote nothing. The scaffolded `db/seeders/` ships holding only `.gitkeep`, which makes this the next green line after an empty `db/migrations` on the fresh-app path — the same defect class, one step further from the cause.

  `runSeeders()` and every driver's `seedDatabase()` now resolve a `SeederRunSummary` (`seedersFolder`, `seedersRan`, `filesWithoutSeeder`), and `db:seed` warns `No seeders found in db/seeders — nothing was seeded.`, pointing at `bunx guren make:seeder`. A folder whose files exported no seeder gets the warning without that hint and is told what a seeder module must export instead — those files exist, they are just in a shape the loader skips. `db:reset --seed` and `db:fresh --seed` report the same run, where the ✔ claimed a database that had just been emptied and not repopulated; when both halves came back empty the migration warning wins, since seeding a schema that was never re-applied could not have worked anyway. All three carry `seedersRan` and `filesWithoutSeeder` in their `--json` output whenever the app's ORM reports them.

  `db:reset --seed` and `db:fresh --seed` also refuse up front, before dropping anything, when the app's `config/database.ts` exports no seed function at all: they previously emptied the database and then reported it seeded. `db:seed` already refused the same config.

  The commands still exit 0 on the empty-folder diagnostic — it is not a failure — and a `config/database.ts` whose seed function reports nothing keeps the previous message.

- 4464071: ### Deprecated

  - **Class-based seeder API (`BaseSeeder` / `Seeder`, `SeederRunner`, `createSeederRunner`, `resetCalledSeeders`, and the `SeederClass` / `SeederInterface` / `SeederRunnerOptions` types)** — Write seeders with `defineSeeder` instead. Deprecated in 2.9.0, will be removed in 3.0.0. Detected by `bunx guren upgrade --check-only` as `seeder-class-convention`.

  A seeder class is not itself unsupported. `db:seed` loads seeders through `runSeeders()`, which accepts a `defineSeeder` handler, an exported `seed`/`run`/`Seeder`, or a default export — including an exported class whose prototype has a `run` method, which it constructs and calls as `run({ db })`. That last shape is deliberate: `packages/orm/tests/seeder.test.ts` covers it as "supports class-based seeders with run method".

  What `BaseSeeder` gets wrong is the signature it imposes. Its `run()` is declared to take no parameters, so it hides the one argument a seeder needs. A subclass cannot simply correct that: declaring `run(ctx: SeederContext)` fails to compile against the base (`TS2416: Target signature provides too few arguments. Expected 1 or more, but got 0`). Widening it to an optional `run(ctx?: SeederContext)` does compile, but then the subclass must handle a missing context, and that case is real: `call()`, `callOnce()`, `callMany()` and `callParallel()` construct child seeders and invoke `run()` with no arguments at all, so a parent that received a context cannot pass it down. The result is a seeder that is counted as having run while its context handling is left to chance.

  `SeederRunner` is the orchestration those classes were written for, and no Guren command reaches it. It runs a single seeder per call — a class passed in, a name registered with `register()`, or a name resolved to `<seedersPath>/<Name>.ts` defaulting to `DatabaseSeeder` — constructing it with `new` and invoking `.run()` with no context. `db:seed` does none of that; it runs every seeder in the folder.

  Nothing is removed and no existing call changes its result. This adds `@deprecated` JSDoc naming the replacement, a once-per-process runtime warning from the `BaseSeeder` and `SeederRunner` constructors, and a `seeder-class-convention` entry in the deprecation registry so `bunx guren upgrade --check-only` reports affected files. No codemod ships with it: the migration moves a class body into a handler and has to resolve how each `call()`/`callOnce()` child receives `db`, which is not a mechanical rewrite.

  These exports are re-exported from `@guren/core`, which makes them Stable under `contributing/api-stability.md`, so the deprecation policy's minimum of two minor versions applies before removal. Deprecated in 2.9.0, that permits removal from 2.11.0 onward: `removedIn` targets 3.0.0 on the assumption that 3.0.0 follows 2.11.0, which is also what keeps this removal in the same batch as `local-disk-per-object-visibility`. If 3.0.0 is cut earlier than that, this entry moves to the following major rather than being removed early.

  The sibling `BaseFactory` / `Factory` / `defineFactory` exports live in the same directory and are deliberately untouched — `make:factory` scaffolds `class …Factory extends Factory<typeof Model>`, `Factory` being the `BaseFactory` alias.

### Patch Changes

- 08203e5: Install the catalog plugin at user scope in the published README.

  The two skills it ships are for the step before a project exists, and they are the same two whatever you are building. `--scope project` wrote them into whichever repository the user happened to be standing in — which at that moment is either nothing or something unrelated — and shared an on-ramp with the collaborators of an app that already has the harness installed. It is also not the scope the plugin CLI defaults to.

- cdf34f8: Let `agent:sync --prune` remove a stale managed file whose name differs from a planned one only by case.

  The stale scan compared paths case-insensitively, so that a case-preserving filesystem — where the write loop refreshes a planned file through a differently-cased directory entry it found on disk — would not classify the file it had just written as stale. On a case-sensitive filesystem those two names are two separate files: after a rename, `.claude/rules/ORM-MODELS.md` and `.claude/rules/orm-models.md` both exist, and the lowercased comparison hid the genuinely stale one from prune permanently.

  The scan now matches exact paths first, and for a case-only mismatch spares the entry only when it and the planned path are the same file on disk (same device and inode). A filesystem that cannot answer that question leaves the entry alone — neither reported nor deleted — rather than spending an irreversible delete on a claim it could not establish.

- d7f3034: Accept `guren context --entity <Model>`, which citty silently dropped

  `context` declared its `entity` argument `type: 'positional'`. When a value is passed to a positional as a flag, citty 0.1.6 discards it entirely — it reaches neither `args.entity` nor the unconsumed positionals in `args._`, and no unknown-flag error is raised — so `guren context --entity User` ran as if no entity had been named. This command's no-entity branch is the whole-project map, so it printed that and exited 0: the wrong output, with nothing signalling the argument had been ignored.

  The flag spelling is one the docs teach rather than an invented one. `--entity <Model>` is a real string flag on both `make:adr` and `docs:graph`, documented in the CLI guides in English and Japanese and in the agent harness template, so `context --entity User` is a natural thing to write after reading them.

  `entity` is now `type: 'string'` and falls back to `args._[0]`, which accepts `guren context User`, `--entity User`, and `--entity=User` alike; a string arg still leaves an unconsumed positional in `_`, so the documented positional form is unchanged, including alongside `--module`. `guren context --help` now lists `--entity=<User>` under OPTIONS rather than as an `[ENTITY]` argument, and its description names the positional spelling.

  `queue:retry` has the same optional-positional declaration and is deliberately left as it is: its `id`/`--all` guard reports the missing id and exits 1 when the value is dropped, so the wrong spelling is already refused loudly rather than acting on the wrong input.

- 5923bfe: Fix `guren context` misreading a flag that is passed twice

  citty hands an argument back as an array once its flag is repeated, and
  `guren context` read all five of its own straight through.
  `--entity User --entity User` exited 1 on `entityName.toLowerCase is not a
function`, and `--app . --app .` exited 1 inside `resolve()`. The other three
  never said anything untrue out loud: `--module app --module app` exited 1
  blaming a module named `app,app`; `--routes web.ts --routes web.ts` exited 0
  reporting the entity's routes as none, because the same `resolve()` failure
  lands in the `catch` that exists for a routes file the CLI genuinely cannot
  load; and `--json=true --json=false` printed JSON, because every array is
  truthy. Each of the five now resolves to the value passed last.

- 630b908: Point `db:make` at a `drizzle.config.json` instead of overriding it with defaults.

  `makeMigration()` probed only `drizzle.config.{ts,mts,js,mjs}`, so an app whose
  only drizzle config is the JSON one drizzle-kit names as its own default fell to
  the no-config branch and was handed explicit `--schema db/schema.ts --out
db/migrations`. drizzle-kit then reported `dialect: undefined` — blaming the user
  for a value they had declared, in a file nothing had read. `drizzle.config.json`
  is now probed last, after the loadable formats, matching drizzle-kit's own
  `.ts` > `.js` > `.json` preference.

  This does not make JSON configs work: `bun x drizzle-kit` runs drizzle-kit
  through its `#!/usr/bin/env node` shebang, and under Node its `import()` of the
  config needs a `type: json` import attribute it does not pass, so such an app now
  gets drizzle-kit's own error naming the config file it could not load. That is
  the honest failure — the previous one described a different problem entirely and
  pointed away from the config that caused it. Nothing regresses either: on the
  pinned drizzle-kit, the flags branch those apps leave cannot succeed for anyone,
  since a run passing `--schema`/`--out` without `--dialect` is rejected. Apps with
  a `.ts`, `.mts`, `.js` or `.mjs` config, and any run passing `--schema`/`--out`
  explicitly, are unaffected.

- 8c19ac3: Undo the table-cell escaping in the docs viewer's renderer instead of splitting on it. `escapeMarkdownTableCell` doubles a backslash and then escapes every pipe, so a `screens.md` Props column holding a TypeScript union (`A \| B`) rendered as two cells with a stray backslash, pushing the rest of the row one column right. Row splitting now scans for unescaped pipes and reads `\\` as one unit, so a cell that ends in a backslash still lets the delimiter behind it split.
- ec57e11: Honor `--name` on `make:migration` (`db:make`), and take the last value of a repeated flag.

  `guren make:migration --name add_posts_table` — the form the database guide documents — generated a migration under a name drizzle-kit invented (`20260819113244_unusual_triton`) rather than the one given. The argument was declared as a positional, and citty resolves positionals and string flags from different places: `--name <value>` arrived with neither a `name` key nor the value among the positionals, and no unknown-flag error to say so, so drizzle-kit was called with no name at all and fell back to naming the migration itself. Nothing about the run looked like a failure — the migration is generated and correct, only misnamed, which is the kind of thing noticed later when hunting for it by name. Both spellings work now: `--name <name>`, and the bare positional (`guren make:migration add_posts_table`) that the scaffolding skills use.

  Repeating any of the command's three flags is also handled. citty types a `string` argument as `string | undefined` and then hands back a `string[]` when the flag appears twice, which each argument failed on differently: `--schema a/schema.ts --schema b/schema.ts` was comma-joined into a path nothing can open and still exited 0, and once `--name` started being read it would have thrown `options.name?.trim is not a function`. The last value wins, as it does everywhere else.

- 4979e05: `make:seeder --help` no longer calls its argument a class name. The command
  scaffolds a `defineSeeder` handler, which is what `db:seed` runs; the old
  wording was the last user-reachable trace of a class-per-run seeder
  convention the CLI never had.
- a59d0b6: fix(cli): pass the dialect drizzle-kit requires when `make:migration` overrides the config

  `make:migration` never stated `--dialect`, which drizzle-kit requires and will
  not infer, so two paths could not generate anything on any app:

  - The documented override flow. `--schema`/`--out` suppress `--config`
    entirely, so `guren make:migration --schema ./custom/schema.ts --out
./custom/migrations` failed with `dialect: undefined` even against a config
    that declared one.
  - The no-config fallback, whose `db/schema.ts` / `db/migrations` defaults were
    therefore unreachable in practice.

  Restoring `--config` alongside the overrides is not available: drizzle-kit
  refuses the two together ("You can't use both --config and other cli options
  for generate command"). So the overrides now carry everything the config would
  have supplied — `dialect`, `driver`, and any un-overridden `schema`/`out`.

  As a result, overriding only `--schema` no longer relocates the migrations to
  the default folder; the config's `out` is kept, so one app's history stays in
  one directory.

  A config field that `generate` exposes no flag for cannot be restated this way
  — `breakpoints: false` is the one such case, since `--breakpoints` has no
  negation. The command now names any such field in a warning instead of letting
  the generated SQL differ from what the config asked for.

  Apps with no drizzle config can now state the dialect themselves with a new
  `--dialect` flag. When nothing declares one, the command stops before spawning
  drizzle-kit and names the missing field and the fix, rather than surfacing
  `dialect: undefined` against flags the user never typed. A config declaring
  `schema` as a list is likewise refused, because `--schema` takes one value and
  a repeated flag silently keeps only the last.

- Updated dependencies [2faefea]
- Updated dependencies [50bdfec]
- Updated dependencies [c8489f9]
- Updated dependencies [6cbb012]
- Updated dependencies [4464071]
  - @guren/core@1.8.0
  - @guren/orm@2.6.0

## 2.6.2

### Patch Changes

- c0a32ac: Report the CLI version for `guren --version`

  `guren --version` printed `ERROR  No version specified` and exited 1, behind a
  full usage dump. The root command is built with citty, whose `--version`
  handler reads `meta.version`, and the root command's `meta` only ever set
  `name` and `description` — so the flag reported the absence of a version rather
  than the version.

  The root command now carries its own package version, read from the manifest at
  startup rather than written into the source as a literal, which would drift at
  every release:

  ```
  $ guren --version
  2.6.1
  ```

  This is the obvious capability probe for tooling and AI agents that need to know
  which Guren CLI an app has — whether `agent:init --target` is available, for
  instance. citty ignores flags it does not recognise, so without a working
  `--version` there was no cheap way to detect an older CLI: passing an
  unsupported flag to it exits 0 and silently does something else.

  The version prints on plain stdout, like every other command that emits a
  payload rather than a diagnostic (`model:list`, `context`, `route:list`). citty's
  own `runMain` logs it through consola, which makes the version unreadable
  exactly where it gets read: consola's non-TTY reporter prefixes the level, so CI
  and any piped caller saw `[log] 2.6.1`, and a configured log level could drop the
  line entirely. `guren --version` now emits a bare version line regardless of
  `CI`, `NODE_ENV`, or log level.

  An unreadable manifest leaves `meta.version` unset rather than throwing. The
  root command module is evaluated for every command, so that failure costs only
  `--version`, which falls back to the message above, and never `make:model`.

- 2be4b64: Bind a route parameter by a column other than the primary key

  `bind: { id: Post }` resolves the parameter with `Post.findOrFail(value)`, so a
  `/posts/:slug` route could not use route model binding: the router looked the
  slug up as a primary key and answered 404 for every real post. The only way
  through was an adapter object (`{ findOrFail: (v) => Post.findOrFail(v, 'slug') }`)
  passed to both `bind:` and `this.model()`, which worked by accident of the
  structural type and appeared nowhere in the docs.

  The `bind` option now also accepts a `[Model, column]` tuple. The router calls
  `Post.findOrFail(value, column)` and `this.model(Post)` returns that record, so
  the class-only form and the tuple form read the same in the controller:

  ```ts
  router.get('/posts/:id',   { bind: { id: Post } },              [PostController, 'show'])
  router.get('/posts/:slug', { bind: { slug: [Post, 'slug'] } },  [PostController, 'show'])

  async show() {
    const post = this.model(Post)
  }
  ```

  Router-level `router.bind(param, ...)` accepts the same tuple, and its model
  bindings — class or tuple — now feed `this.model(Post)` too. Values from
  `router.bind()` still arrive as positional arguments after the context, in
  path-parameter order; that is the only channel for a custom resolver function,
  which has no model class to look the record up by. Because `this.model()` is
  keyed by the model class, a route's own `bind` wins whenever both levels would
  write the same class — a same-param override, or two params bound to one
  model. The router-level binding still resolves and still fills its positional
  slot, so a custom resolver's side effects are never skipped.

  Neither channel ever landed on the Hono context: the routing guide told
  readers to use `this.ctx.get('post')`, which has always been `undefined`. The
  English and Japanese guides, the agent harness rules, and the `guren context`
  API digest now describe the two channels that exist, including the one limit
  `router.bind()` has always had — bindings resolve for controller-action routes,
  never for inline handlers, which take Hono's `(ctx, next)`. A router test pins
  each behavior, so the docs cannot drift from the implementation unnoticed
  again.

  `this.model(Post)` is also typed as the model's record now. Its return type
  was read off `findOrFail`, which is generic in `this`, so `ReturnType` widened
  it to the base row (`Record<string, unknown>`) and `post.id` came back
  `unknown` — the docs claimed `PostRecord` all along. The record type now comes
  from the `recordType` marker `defineModel()` sets; anything without a usable
  marker — including an adapter whose `recordType` names something other than a
  record — keeps the previous fallback.

  `BindableModel` and the new `RouteModelBinding` type are exported from
  `@guren/core` for code that builds `bind` maps outside a route call.

- Updated dependencies [9e1ce65]
- Updated dependencies [7251560]
- Updated dependencies [866919c]
- Updated dependencies [32e03dd]
- Updated dependencies [2be4b64]
- Updated dependencies [39b17e7]
  - @guren/orm@2.5.0
  - @guren/core@1.7.0

## 2.6.1

### Patch Changes

- b927659: Stub the database clients a Lambda or Vercel app does not use

  A Postgres app failed to bundle for either platform with
  `Could not resolve "mysql2"` — naming a database its author never chose — and
  `@aws-sdk/client-rds-data` behind it. `@guren/orm` names each dialect's client
  in a _literal_ dynamic import, and a bundler follows those whether or not the
  branch can be taken, so every client the app did not install broke the build.

  Workers could stub all of them, because D1 is the only database there is.
  Here the client the app _does_ use is load-bearing, so the build now reads
  which dialects `config/database.ts` declares and stubs only the rest.
  Detection is a union, never a single answer — an app legitimately pairs
  Postgres with sqlite and picks at runtime — and it fails open: when no
  factory can be read, nothing is stubbed and the build says so. Over-stubbing
  would ship a function that builds clean and cannot reach its own database,
  which is a far worse failure than the loud one this replaces.

  Pass `databaseDialects` to `buildLambdaOutput`/`buildVercelOutput`, or
  `guren lambda:build --database postgres,sqlite`, for an app whose config
  reaches a factory without naming it.

  `buildVercelOutput` is now **async**. It bundled by spawning `bun build`,
  whose CLI has no way to replace a module — no alias flag, no plugin flag — so
  this platform had no stub mechanism at all. It now uses Bun's JS API, which
  takes plugins. Update `scripts/vercel-build.ts` to `await buildVercelOutput({
... })`; the scaffold emits that from now on.

  That missing mechanism was also why a scaffolded app could not be bundled for
  Vercel at all: the disabled MCP endpoint's `import("@guren/cli")` resolves and
  the CLI's own `import("@guren/openapi")` behind it does not. The Vercel build
  now stubs the same dev-only modules Lambda has stubbed since it shipped —
  Vite and the MCP endpoint — which also drops the dev tooling those dragged
  into the function. `bun:sqlite` is deliberately **not** stubbed here: the
  function runs on Vercel's Bun runtime, so sqlite is a working database on this
  platform, unlike on Workers and Lambda.

  Both plugins also pass `throw: false` to `Bun.build`: it rejects with a bare
  "Bundle failed" by default, discarding the one line that matters — the module
  it could not resolve.

  An opt-in `GUREN_TEST_BUNDLE=1` test per platform bundles a Postgres app with
  no other client installed. Each installs the ORM from a tarball rather than a
  local path, because a linked install resolves out into this repository's own
  `node_modules` where every client exists. The assertions are behavioural
  rather than about the stub's text: resolution happens before dead-code
  elimination, so the message a stub throws is not in the output either way.

- Updated dependencies [b927659]
- Updated dependencies [15cfaf5]
  - @guren/core@1.6.2

## 2.6.0

### Minor Changes

- 2b98e24: Let the S3 driver talk to endpoints without object ACLs, and scaffold a switchable disk

  `S3Driver` sent `x-amz-acl` on every `PutObject` and reached for
  `PutObjectAcl` / `GetObjectAcl` for visibility, which is correct for AWS S3
  and wrong for several S3-compatible endpoints. Cloudflare R2 documents both
  the header and the ACL operations as unsupported — access there is decided
  per bucket — and MinIO deployments vary. The storage guide has recommended
  `driver: 's3'` against R2 for a while, so this affected a documented path.

  `S3DriverOptions.acl` (default `true`, so nothing changes for AWS) turns the
  header off. With `acl: false` visibility becomes a property of the disk:
  `getVisibility()` reports the configured `visibility`, and `put({ visibility })`
  or `setVisibility()` throw when asked for the other value instead of silently
  dropping it — a `setVisibility(path, 'private')` that does nothing on a public
  bucket is a leak that looks like success.

  The `StorageDriver` contract now states what the visibility methods do,
  which four drivers had been answering three different ways: a visibility
  call throws when the file does not exist, and a backend without per-object
  visibility reports the disk's configured value and refuses the other one
  instead of accepting a request it cannot carry out. `R2Driver` and the new
  `acl: false` path follow it from the start.

  **Deprecated, not changed:** `LocalDriver` has always accepted per-object
  visibility requests and done nothing — `put({ visibility })` and
  `setVisibility()` against a disk's other value, and either visibility method
  against a file that does not exist. It now warns once per process for each
  and keeps its current behaviour; these become errors in 3.0.0. What makes a
  local file reachable is the disk root and whatever serves it, not a flag on
  one file, so those calls were never carried out, they only looked like they
  were.

  To get ahead of it, declare the visibility on the disk rather than the call:
  the scaffolded `public` disk now carries `visibility: 'public'`, and files
  that must not be reachable belong on a disk that is not served.
  `bunx guren upgrade --check-only` lists the call sites.

  Separately, `guren add storage` now scaffolds a disk map selected by
  `STORAGE_DISK`, so an app declares its disks once and picks one per
  environment. The generated provider validates the name at boot: an unknown
  one is accepted by `createStorageManager` and only fails when a disk is first
  resolved, which can be inside a queued job.

## 2.5.0

### Minor Changes

- e698600: `agent:sync` now reports files left behind in framework-managed directories when a canonical rule or skill is renamed or removed — including the stale `.cursor/rules/guren-*.mdc` and `.github/instructions/guren-*.instructions.md` copies Cursor and Copilot keep auto-loading — and `agent:sync --prune` deletes them. Without `--prune`, sync never deletes anything, so user files under colliding names stay safe by default.
- 4bb4472: The generated API client derives params from path literals, types `json()` from bound output schemas, and closes a union-route-name type hole.

  Route params are no longer stored on the generated `ApiRoutes` entries as a `params` field. Both `ApiRequestOptions` and `request()` now derive them from each entry's `path` literal — the same string the server routes on — through one shared emitted fragment (`PathParamKeys`, `HasPathParams`, `PathParamsOf`) that the route manifest module's `RouteParams`/`RouteArgs` are also expressed with, so a future change to the entry shape can never silently flip `request()`'s call arity and the rule has a single spelling across the generated modules. `ApiRouteParams<T>` remains exported with the same meaning, and `@guren/inertia-client`'s hand-mirrored copy of the rule is now pinned to the fragment's exact text by a test.

  `request()` now returns `Promise<TypedResponse<...>>`: on routes that bind an `output` schema, `json()` resolves to that schema's parsed shape instead of `any`; without one it resolves to `unknown`, so asserting the shape at the call site stays explicit.

  The path predicate is deliberately not distributed over a union route name. Previously `'posts.index' | 'posts.show'` accepted `params: {}` and could send a path with `:id` unresolved; now a union name requires every member's params, which forces the safe call in both directions.

  To make those extra params true runtime no-ops, the generated client's param substitution switched from a per-key `path.replace(':key', ...)` loop — which let a param whose name prefixes another (`:id` vs `:identifier`) corrupt the path — to the same token-based `substituteParams` the route manifest module already uses, now emitted from one shared fragment. `@guren/inertia-client`'s typed `<Link>`/`<Form>` components adopt the same substitution.

- e984c3d: `guren check` warns about route paths using `:name*`, which reads as a wildcard and is not one.

  Hono takes everything between `:` and an optional `{constraint}` as the parameter name, with no special meaning for `*` — so `router.get('/files/:slug*', ...)` registers a single-segment parameter named literally `slug*`. `/files/a/b` 404s, and the controller's `req.param('slug')` is undefined. The syntax looks enough like a wildcard that Guren's own routing guide recommended it, so apps carry the mistake with nothing to tell them: the route registers, the app boots, and the only symptom is a 404 for every URL the author expected to match.

  The check reads `routes/` and each module's routes files, including the single-file `modules/<name>/routes.ts` shape, and covers `get`/`post`/`put`/`patch`/`delete`/`query`, `on(method, path)`, `group(prefix)`, and `resource(path, controller)` — the last two spread one path over every route they cover. Constrained parameters are left alone, including `:path{.+}`, `:path{.*}` and nested-brace constraints, as is Hono's real `*` wildcard segment. Each finding names the parameter Hono actually binds and prints the corrected path (`:slug{.+}`) to match across segments.

  The finding is a plain `warn`, so a plain `guren check` still exits 0, but `check --ci` gates on it the way it does on an unmounted route registrar — both are routes that 404 with nothing else to report them. An app upgrading with a `:slug*` route already in it will go red there until the path is fixed.

- 44f96d8: `guren codegen` names the Resource classes it could not extract a `Data.*` type from, instead of dropping them in silence.

  `generateDataTypes` recognises a documented subset of `toArray()` shapes. A Resource outside it type-checks, serves, and passes its own tests — the only symptom was a `Data` member that never appeared, under a run that reported success and, having matched the class pattern, then wrote `// No resources found`. Each miss now names the class, its file, and the shape to declare (`export interface PostResourceData { … }` plus `toArray(): PostResourceData`, what `make:resource` scaffolds). Two near misses get their own message, because the fix differs: an annotation naming a type declared in another file has to be moved rather than written, and an annotation in a shape codegen does not read (`Types.PostPayload`, `PostData<T>`) is quoted back rather than reported as no annotation at all. Warnings return from `generateDataTypes` the way `generateApiClientTypes` already returns its own, so `guren codegen` prints them and the MCP `guren_codegen` tool forwards them; the exit code is unchanged.

  Four shapes are also read correctly now, all of which previously produced a wrong type or none:

  - A type body was captured up to the first `\n}`, so a one-line `interface PostResourceData { id: number }` ran past its own closing brace and swallowed the class declaration below it, emitting a `data.gen.ts` that did not compile — costing the app every other resource's type as well.
  - Locating that body required the declaration to carry `extends` or `=`, so a plain `interface PostPayload { … }` named by `toArray(): PostPayload` was dropped.
  - A commented-out draft of the interface being looked for was matched ahead of the real declaration, describing a payload the app had stopped sending.
  - A template literal type whose `${ … }` holds another template ended at the inner backtick, truncating the body mid-property.

  Comments and string literals are now blanked (offsets preserved) before anything is matched, and bodies are read by counting brace depth. Output for shapes that already worked is byte-identical.

- b4295fc: Scaffold schemas from the dialect-specific `@guren/orm/drizzle/{pg,mysql,sqlite}` barrels

  Follow-up to #379: generated `db/schema.ts` files now import every column
  builder from the barrel matching the app's dialect, and `guren add auth` /
  `guren add resource` merge new builders into that barrel instead of the mixed
  `@guren/orm/drizzle` (PostgreSQL) or raw `drizzle-orm/*-core` (MySQL/SQLite)
  specifiers. Apps scaffolded before the barrels keep working: builders already
  in scope are left untouched, and only genuinely missing ones are imported via
  the barrel, which requires `@guren/orm` >= 2.3.0.

- c9d7c38: `guren agent:init` now installs the agent harness for multiple agents via `--target` (claude, codex, cursor, copilot, opencode, or `all`). Non-Claude agents get `AGENTS.md` plus the shared `.agents/rules/` and `.agents/skills/` trees they read natively; Codex and OpenCode also get their MCP client config (`.codex/config.toml` / `opencode.json`), left untouched with a printed snippet when the file already exists. `guren agent:sync` refreshes every installed family it detects on disk.
- 1f815fd: Routes can declare their response shape by naming the Resource that builds it, and the generated API client types `json()` from it.

  `RouteContractOptions` gains a `resource` field: a Resource class, a one-element array (a collection), or a plain object of either (an envelope) — `resource: { data: [PostResource] }` mirrors `this.json({ data: PostResource.collection(posts) })`. Unlike `output`, nothing runs at request time; the hint is purely a type-level declaration, so the response shape lives in one place (the Resource's `toArray()` type) instead of being restated in Zod.

  `definitions()` serializes the hint to class names (`RouteDefinition.resource`), and `guren codegen` resolves those against the Resource classes it already extracts into `.guren/data.gen.ts`, emitting the assembled shape (`{ data: Data.Post[] }`) as the route's `response` type — the same slot an `output` schema fills, and `output` still wins when both are declared. A hint naming a Resource class codegen cannot find warns and leaves that route's response untyped rather than claiming a shape the server does not send. `generateApiClientTypes` returns those warnings (`{ outputPath, warnings }`, the same contract as `generateOpenApiSpec`), and the MCP `guren_codegen` tool forwards them in its payload alongside `generated`/`skipped`.

  The blog starter's `posts.search` route now declares `resource: { data: [PostResource] }`, so its search page reads `json()` typed instead of asserting the shape at the call site.

### Patch Changes

- 2291ac0: `guren codegen` refuses to emit a `Data.*` type it would have to guess at, and says which declaration it could not read.

  Three shapes each yielded _some_ brace body with no warning — the wrong one, which is worse than none: the frontend gets a type that compiles and lies about the payload.

  - `interface PostResourceData extends Record<string, { nested: true }> { … }` emitted the generic argument, not the body. Detected by the heritage clause's unbalanced angle brackets, which is what a clause cut off at the wrong brace looks like.
  - Two `interface PostResourceData` blocks in one file emitted the first and dropped the second's members, though TypeScript merges them.
  - `type PostResourceData = { id: number } & { title: string }` emitted only the first term. An alias's right-hand side runs to the end of the statement, so a body followed by `&`, `|`, or a conditional `extends` is not the whole type.

  `type PostResourceData = { id: number }[]` and `= { … }['payload']` emitted the object operand as if it were the whole type; both are refused now too.

  Declarations are matched at the top level only. A type of the same name inside a namespace, an ambient module, or a function body is a different type that merely shares it: its members were emitted as the Resource's payload when nothing at the top level declared one, and it counted as a second block against a top-level declaration that was in fact the only one.

  A generic declaration is refused too, as it always was, but now says so: `{ id: T }` copied out of `interface PostResourceData<T>` would not compile, and "not a plain object type" sent the author to rewrite a shape that was never the problem.

  Each is now named, with the reason and the shape to write instead. A `type X = { … }` whose body stands alone still reads exactly as before, and output for every shape that already worked is byte-identical.

- 1379993: `make:module` and `--module` refuse a name starting with a digit.

  A module name is not only a directory. Codegen PascalCases it to qualify the identifiers it emits for that module, so a Resource in `modules/billing/` is exported as `Data.BillingInvoice`. `modules/2fa/` yields `2faInvoice`, which is not a TypeScript identifier — the Data-type generator has to drop the definition and tell the author to rename the directory. The validator accepted the name, so the scaffolder created a module the generator would later refuse.

  The one segment that reaches the front of an identifier is the first, so only its leading character is constrained: `s3` and `billing-2fa` are still accepted, `2fa` and `2FA` are not, and the error names the reason rather than leaving it to be discovered at codegen time.

  This is deliberately a break for an app that already has a `modules/<digit…>/` directory: the directory keeps working everywhere it is discovered from disk (`check`, `context`, `codegen`), but `make:controller Invoice --module 2fa` and its siblings now refuse it. The name was never usable end to end — its generated Data types were already being dropped — so the refusal moves an existing failure to the point where it can still be fixed with a rename. The runtime check in the generator stays as a backstop, since a `modules/` directory can be created by hand.

- 5e1bb0d: The generated API client now compiles against its own documented usage, and the blog starter puts it to work on an HTTP QUERY search endpoint.

  `createApiClient<ApiRoutes>()` rejected every real call site: the `Record<...>` generic constraint turned away the generated `ApiRoutes` interface (interfaces carry no implicit index signature), and param-less routes — emitted as `params: Record<string, never>` — were misread as requiring a `params` argument because `keyof Record<string, never>` is `string`, not `never`. The constraint is now a mapped-object type and the param check matches the emitted shape, with a compile-level test that runs `tsc` over the generated module and its documented usage.

  The blog blueprint gains `QUERY /posts/search` (RFC 10008): a route-bound Zod body schema, a read-only controller action, a starter test driving `TestApp.query()`, and a search box on the posts page calling the endpoint through the generated typed client — the first template consumer of `createApiClient`.

- 7b34556: `resetDatabase()` now re-applies migrations after dropping, matching `guren db:reset`

  The Postgres, MySQL, SQLite, and Aurora Data API factories dropped every table
  and stopped there, so the next query failed with `relation "posts" does not
exist` — far from the reset that caused it. `resetDatabase()` now migrates
  afterwards and leaves a migrated database, the same end state the CLI's
  `db:reset` produces.

  Suites already following the documented reset-then-migrate pattern keep
  working: the second `migrateDatabase()` call sees an up-to-date tracker and
  no-ops. D1 is unchanged — its resets go through wrangler.

- ca3c2a4: The `:name*` route path check reads paths through the shared path-param pattern.

  The rule was written when no shared lexer existed, so it carried its own segment reading: split on `/`, take everything up to a `{`, strip a trailing `?`. `PATH_PARAM_PATTERN` now answers the same question — it anchors params at a segment boundary, consumes an attached constraint whole including one level of nesting, and keeps a trailing `*` as part of the label, which is the finding itself. Detection and the suggested rewrite are both driven by it, so the check and the code generators can no longer come to disagree about what a path binds.

  No behaviour change for any path a scaffolder or guide produces; the shared pattern is stricter than the old reading only for a label with punctuation in it (`:name.:ext*`).

- b7b2b09: `where(callback)` and `orWhere(callback)` compose parenthesized condition groups, Laravel's `where(fn ($q) => ...)`.

  Until now `orWhere()` always pushed a top-level OR, so "(title LIKE ? OR excerpt LIKE ?) AND published = true" was inexpressible from application code — any AND filter next to an OR keyword chain (a published flag, tenancy, soft deletes) was silently OR'd away. The callback form collects conditions on a nested builder and folds them into a single group AND-ed with the rest of the query (`orWhere(callback)` ORs the whole group instead). Sequential semantics inside the callback match the top level: `.where(a).where(b).orWhere(c)` reads `(a AND b) OR c`, and callbacks nest. Groups render through the existing Drizzle condition tree, verified against the real sqlite driver alongside SoftDeletes and global scopes.

  The blog starter's `posts.search` action now groups its keyword OR chain this way, so filters added after it apply to every match.

- Updated dependencies [7b34556]
- Updated dependencies [b7b2b09]
  - @guren/orm@2.4.0
  - @guren/core@1.6.1

## 2.4.0

### Minor Changes

- 3e39cc1: `guren audit` now audits routes registered with custom HTTP verbs (`router.on('PURGE', ...)`) instead of silently skipping them.

  Route auditing enumerated the methods it knew: only POST/PUT/PATCH/DELETE were checked for authentication and only POST/PUT/PATCH/QUERY for body validation. A route registered with any other verb fell through both checks, so an unvalidated body plus a missing auth guard produced zero findings and the audit reported a clean pass.

  Method handling is now driven by a single fail-closed classification (`describeMethod`): GET/HEAD/OPTIONS stay unaudited (safe, body-less), QUERY keeps its body check without demanding auth, DELETE stays auth-only, and any other verb is treated as unsafe and body-carrying, so it gets both the authentication and the validation check. That includes TRACE — formally safe per RFC 9110, but deliberately left to the fail-closed default here. Apps using custom verbs may see new findings; genuinely body-less custom verbs can be suppressed via `config/audit.ts`. Output for apps using only GET/HEAD/OPTIONS/QUERY/POST/PUT/PATCH/DELETE is unchanged.

- 0e615fc: First-class support for the HTTP QUERY method (RFC 10008)

  QUERY is safe and idempotent like GET but carries a request body like POST — the right verb for search and filter endpoints whose criteria don't fit in a URL.

  - `router.query(path, options, handler)` registers QUERY routes with the same overloads as the other verbs, on the router and inside `middleware(...)` group builders (which also gain the generic `on()` for arbitrary methods).

  ```ts
  router.query(
    "/posts/search",
    {
      name: "posts.search",
      body: z.object({ keywords: z.array(z.string()) }),
    },
    [PostsController, "search"]
  );
  ```

  - `TestApp.query(path, body?)` drives QUERY routes in tests.
  - Codegen picks QUERY routes up automatically; the generated API client sends them with a body (`client.request('posts.search', { body })`).
  - CSRF protection deliberately skips QUERY by default: it is a safe method, and browsers cannot send it without a CORS preflight. Keep QUERY handlers read-only, or opt into protection via the middleware's `methods` option — the generated client keeps sending the XSRF header on same-origin browser requests, so that opt-in works there (cross-origin clients supply their own header, as with every method).
  - `guren audit` checks body validation on QUERY routes without demanding auth middleware on them, matching GET.
  - The OpenAPI generator now allowlists the methods OpenAPI 3.1 can express and skips others (QUERY included) with a warning — previously a QUERY route would silently produce an invalid document. Mounted docs surface those warnings once via `console.warn`.

  Also fixed: `createCorsMiddleware` used to hand Hono an explicit `allowMethods: undefined`, which erased Hono's default and made every preflight answer without an `Access-Control-Allow-Methods` header. Guren now owns the default list (GET, HEAD, PUT, POST, DELETE, PATCH, QUERY).

  Deployment note: Guren's fetch-based adapters (Bun, the Cloudflare Workers and Vercel plugins) do not block QUERY, but verify your platform's ingress accepts the method — CloudFront, which fronts the app in the Lambda plugin's asset setup, does not forward it.

### Patch Changes

- Updated dependencies [0e615fc]
- Updated dependencies [dd9a5df]
  - @guren/core@1.6.0
  - @guren/orm@2.3.0

## 2.3.1

### Patch Changes

- c8cc7c4: Stop the agent testing rule from documenting a TestApp form that throws

  The harness rule shipped `const app = TestApp.fromFetch((req) => app.fetch(req))`
  as the way to wrap an existing app. The arrow is not the problem — the shadowing
  is. Inside it, `app` resolves to the `const app` being declared on that same line,
  which is the `TestApp`, and `TestApp` has no public `fetch`. An agent that copied
  the line got `TypeError: app.fetch is not a function` at the first request, from
  text that reads fine.

  `TestApp.fromApp(app)` was added for this footgun and is now published, so the rule
  documents it as the way to test against a real `Application`: it boots the app and
  binds `fetch` itself. `fromFetch` stays for the case it actually models — an
  arbitrary fetch function — with an example that does not shadow. The `(not async)`
  note travels with `fromFetch`, since `fromApp` must be awaited.

  Existing apps pick this up through `guren agent:sync`, which owns everything under
  `.claude/rules/`.

- e38ac75: Refuse plugin env entries that target the framework's own security gates

  `guren plugin <pkg>` applies the `gurenPlugin.env` entries from the installed
  package's manifest, and `applyEnvEntries` validated only the _shape_ of the key
  (`/^[A-Z][A-Z0-9_]*$/`). Values and comments were interpolated raw, so a
  manifest could append `GUREN_TESTING=1` — which alone makes the server trust an
  `X-Testing-User` header — or smuggle the same line through a newline inside an
  innocuous entry's value, where a reviewer skimming key names would not see it.
  `.env.example` is committed, so either line propagates to every clone.

  Two refusals, both throwing rather than filtering in silence: keys in the
  reserved `GUREN_*` namespace, and values or comments containing a line break.
  A plugin has no legitimate reason to do either, so failing the install is the
  right outcome; malformed keys keep their existing silent-skip behaviour.

  The check runs as soon as the manifest is read — before the provider is wired
  into `src/app.ts` and before any publish is written — so a refused manifest
  does not leave a half-activated install behind. `applyEnvEntries` re-checks,
  which covers any other caller.

  This is hardening, not a fix for a confirmed exploit — the same command already
  writes a provider import into `src/app.ts`, so a hostile package that reaches
  this code path has other paths too.

- cb46086: Report the port `guren dev` actually bound, and stop swallowing `PORT=0`

  `guren dev` carried its own copy of the entrypoint idiom this release removes
  elsewhere: `Number.parseInt(process.env.PORT ?? '', 10) || 3333`, which turns
  `PORT=0` into 3333 so "let the OS pick a free port" could not be expressed.

  It also announced `http://${hostname}:${port}` from the values it _requested_,
  without awaiting `listen()`. Those are not the bound values once the framework
  walks past a busy port — so the one line telling you where to point your browser
  was the line most likely to be wrong, and it printed the raw `0.0.0.0` wildcard
  rather than something dialable. It now awaits `listen()` and reports the address
  it returns, falling back to the requested values for an app whose installed
  `@guren/server` predates that return value.

- 8bc311d: Keep the query string in the default Inertia page url

  `Controller.inertia()` resolved the page `url` from `ctx.req.path`, which is
  the pathname only — so `usePage().url` never saw the current query
  parameters. Anything deriving state from the query (pagination, filters,
  sort order) silently lost it on every visit, and navigation components that
  propagate the active query onto their links emitted bare paths. The Inertia
  protocol expects `url` to include the query string (`"/posts?page=1"`).

  The default now lives in the `inertia()` engine itself: when `options.url`
  is absent, the page url is derived from `options.request` as the pathname
  plus the query string, kept relative as the protocol expects. This covers
  every caller that hands the engine a request — `Controller.inertia()` and
  direct `inertia()` calls alike — and an explicit `options.url` still
  overrides it. The `@guren/testing` controller mock mirrors the same
  default. On a version-mismatch 409, `X-Inertia-Location` now falls back to
  the absolute request URL when no `url` override is given, matching what the
  client does with that header.

  The `make:auth` scaffolds and the create-app templates no longer pass
  `url: this.request.path` — they rely on the default, so generated apps get
  the query-preserving value instead of re-introducing the lossy form.

- Updated dependencies [e38ac75]
- Updated dependencies [5e38d18]
  - @guren/orm@2.2.2

## 2.3.0

### Minor Changes

- 3453540: `guren check` now reports a `routes/*.ts` file whose registrar nothing reachable from the app's entry registrar calls.

  Such a file compiles, type-checks, and reads as wired from the inside — its only symptom is a 404 in production. That is the state `guren add admin|oauth|resource|auth` left behind in any app scaffolded from the blog blueprint, because the wiring step matched only a registrar whose parameter was literally named `router`. Fixing the scaffolders does nothing for the apps already in that state; this reports them, and names the import-and-call line to add. It also covers the files nothing wires automatically — `make:route` writes its routes file and leaves mounting to you.

  Mounting spreads outward from the entry file (`routes/web.ts`, or `--routes`) and is tracked per exported name: a file counts as mounted once some already-mounted file uses a binding that traces back to one of its registrar exports. So a nested registrar, a barrel re-export, a namespace import, an `await import()`, and a registrar the entry only re-exports all count — while an import with no call, an import of some _other_ export from the same file, and a registrar called only from a file that nothing calls in turn do not. A module's own `modules/<name>/routes.ts` is out of scope: `defineModule({ routes })` mounts it without going through the entry registrar. Content-activated — an app whose `routes/` holds nothing but the entry file contributes no results.

  Two wirings it cannot see, both reported as unmounted: a chain that leaves `routes/` (`web.ts` → `app/routing.ts` → `routes/admin.ts`), and a registrar reached by anything less direct than importing its file.

  Reported as a `warn`, like the console-command registration check, so plain `guren check` still exits zero. `guren check --ci` gates on non-advisory warns, so a project already using that flag will start failing on an unmounted routes file — which is the point, but it can surface on upgrade rather than on the commit that introduced it.

  That gate is in the CI workflow both app templates scaffold, and `make:route` deliberately leaves mounting to you — so `make:route` now says so on the spot rather than letting the next push explain it.

  Also fixes the entry file being _assumed_ to be `routes/web.ts` when no `--routes` was given: `guren check` and `guren doctor` now share one candidate list, so the API-only scaffold (`routes/api.ts`, no `routes/web.ts`) is read against its real entry.

### Patch Changes

- 72bd945: Guard the `add admin` dashboard by default, like `make:feature`

  `guren add admin` emitted `router.get('/admin', [AdminDashboardController, 'index'])`
  with no middleware and a controller with no auth call, and wired it into
  `routes/web.ts`. Nothing was disclosed — the page renders three hardcoded zeros —
  but it diverged from `make:feature`, which guards by default and offers
  `--public` to opt out, and the guide did not mention that the route was open. The
  first real query added to that dashboard made it an unauthenticated admin page.

  The route now carries `requireAuthenticated({ redirectTo: '/login' })` and the
  action calls `this.auth.userOrFail()`; `--public` restores the previous output.

  The middleware is attached inline rather than through an `'auth'` alias. This
  file lands in apps that may never have run `guren add auth`, and
  `aliasMiddleware('auth', …)` writes into the router shared with `routes/web.ts`,
  so registering it here would silently replace an alias the app configured with
  different options. On an app without auth installed the request is redirected to
  a `/login` that does not exist yet, rather than failing to boot.

- 4b2b283: Refuse `add admin` on an API-only app instead of scaffolding an unusable dashboard

  `guren add admin` scaffolds an Inertia dashboard, and on an app created from the
  `api` blueprint every file it wrote was unusable. The controller imports
  `@/.guren/pages.gen` and returns an Inertia response, so it did not typecheck
  against a `@guren/inertia-client` the API starter never installs — and running
  page codegen then added an import of that absent package. The route wiring
  targets `routes/web.ts`, which the API starter does not have (it registers
  `registerApiRoutes` from `routes/api.ts`), so `routes/admin.ts` was written but
  mounted by nothing and `GET /admin` returned 404. The CLI then printed that
  `/admin` requires a signed-in user and redirects to `/login`, which is not what
  the resulting app did.

  The blueprint now checks before its first write and fails with a message naming
  what it looked at, leaving nothing behind. Rejecting rather than emitting a JSON
  variant is deliberate: an admin endpoint worth generating needs a guard, and the
  auth stack that guard points at (`guren add auth`) is itself Inertia-shaped, so
  the API variant would either reference sign-in pages the CLI cannot install or
  be an unguarded stub.

  Detection requires positive evidence of the API-only shape — a readable
  `package.json` that does not declare `@guren/inertia-client`, **and** no
  `routes/web.ts` or `routes/web.js`. Either signal alone can be true of a working
  fullstack app (deps hoisted to a workspace root; a differently named entry file,
  which the route wiring already reports), and for a refusal the expensive mistake
  is blocking a command that would have worked. Every "cannot tell" — including a
  `package.json` that exists but cannot be read — permits the scaffold.

  The shared dependency probe behind it (`appDependsOn`) also replaces three
  hand-rolled copies of the same `package.json` read, in `guren plugin`,
  `guren make:test`, and the i18n type codegen. The codegen copy swallowed read
  errors and the new one has to as well: its augmentation is optional output, so
  an unreadable manifest must leave the translation keys as plain strings rather
  than abort the run.

  The `--public` next step is also reworded to describe what `routes/admin.ts`
  contains rather than how the running app behaves, so it can no longer contradict
  the wiring step when that step reports it could not reach a registrar.

- 2a6eef4: Refuse the auth scaffold on an API-only app instead of writing pages it cannot render

  `guren add auth` and `guren make:auth` scaffold an Inertia sign-in experience, and
  on an app created from the `api` blueprint none of it worked. The controllers
  return Inertia responses and the pages they name (`resources/js/pages/auth/*.tsx`,
  `resources/js/components/Layout.tsx`) are React components, so nothing typechecked
  against a `@guren/inertia-client` the API starter never installs. The route wiring
  targets `routes/web.ts`, which that starter does not have — it registers
  `registerApiRoutes` from `routes/api.ts` — so `routes/auth.ts` was written and
  mounted by nothing, and the CLI still printed that you could visit `/login`.

  Auth also patches `db/schema.ts` and generates a users migration, so the check runs
  before the first write rather than before the first file: a run stopped halfway
  through those leaves changes no `--force` rerun undoes. It refuses with a message
  naming both signals it read and leaves the app exactly as it was.

  The refusal points at the token flow the framework already ships —
  `createBearerTokenMiddleware` over a `DatabaseApiTokenStore` or
  `RedisApiTokenStore` — rather than scaffolding it. Generating that variant is a
  separate piece of work, not a smaller one: it needs a parallel set of controller
  and route templates for each of the four sign-in shapes this command supports, an
  `api_tokens` table and migration alongside the users one, a routes target other
  than the hardcoded `routes/web.ts`, and an answer for the registration, password
  reset, and email verification flows, which mail absolute links whose only landing
  pages are the ones being refused.

- 078bc93: Adapt `make:controller` and refuse `make:view` on an API-only app instead of writing Inertia files that cannot typecheck

  On an app scaffolded from the `api` blueprint, the controller `guren
make:controller` generated was the one file the app's own tsconfig would flag:
  it imports `@/.guren/pages.gen`, which codegen never writes there, and returns
  `this.inertia(...)` against a `@guren/inertia-client` that is not installed.
  Unlike the multi-file scaffolds (`add auth`, `add admin`, `add resource`), which
  refuse such an app, a lone controller has an obvious API dialect — so the
  template now adapts: on an app the two signals those refusals already read
  (no `@guren/inertia-client` dependency, no `routes/web.ts` or `routes/web.js`)
  confirm as API-only, the generated controller returns `this.json(...)` and can
  be wired into `routes/api.ts` as written. The refusals those scaffolds print
  now point at this command rather than telling you to write the controller by
  hand.

  `make:view` refuses on the same signals, because a page has no JSON dialect to
  adapt to — and the stray component would not stay harmless. The api starter's
  tsconfig skips `resources/`, but its own `dev` script runs `guren codegen`,
  which folds every page under `resources/js/pages` into `.guren/pages.gen.ts` —
  a file that tsconfig does include, importing the `@guren/inertia-client` the
  app never installs. One `make:view` flipped `typecheck` and `build` red two
  commands later, far from the command that caused it.

  The judgment stays positive-evidence only: whenever the signals cannot confirm
  an API-only app — no manifest to read, a hoisted workspace dependency, a web
  routes entry present — both commands behave exactly as before, and
  installing `@guren/inertia-client` switches an app back to the Inertia
  templates. Both commands judge the root the file is written into (resolved
  once and reused for the write), not the process directory, so `cwd`-passing
  callers such as the MCP server get the same answer the write acts on.

- eaafc8b: Refuse `make:feature` on an API-only app, the same way `add resource` does

  `guren make:feature` reaches the same Inertia-shaped scaffold as `guren add
resource` without passing through the blueprint registry, so the refusal that
  protects `add resource` did not cover it: on an API-only app it wrote the same
  unusable pages, controller, resource, validator, and model. It now refuses with
  the same message, after the same pure parsing — a usage error is still reported
  as one — and before its first write.

  Unlike the blueprints, which refuse an explicit `cwd` up front, `make:feature`
  honours one, so its check judges the root it writes into rather than the
  directory the process happens to sit in.

- ae79279: fix(cli): detect controller body accessors in `guren audit`

  The A03 body-validation rule only recognized raw request reads (`this.request.json()`, `req.parseBody()`, …), so an action that read the payload through the documented controller helpers was reported as a pass ("does not consume the request body"). `this.input()`, `this.only()`, `this.except()`, `this.file()` and `this.files()` are now detected, including their generic forms — nested type arguments such as `this.input<Record<string, unknown>>('meta')` included.

  An action that only calls `this.has()` still passes, since a presence check yields no unvalidated value, but its finding no longer claims the body went unread.

  The accessor list is derived from a classification of `Controller`'s full public/protected surface, pinned by a test that re-parses `Controller.ts` — a new accessor added there now fails that test instead of silently defaulting to undetected. The `validateBody`/`validateBodySafe` detection is derived from the same classification, so it can no longer drift out of step with it.

- e22b10f: Stop codegen writing a pages manifest into an app that cannot compile one

  `.guren/pages.gen.ts` imports `@guren/inertia-client`. An app scaffolded from the
  `api` blueprint does not install that package, and its `tsconfig.json` includes
  `.guren/**` (but not `resources/`), so a manifest generated there fails `tsc` on
  its first line. Nothing prevented one: `generatePageTypes` wrote a manifest
  whenever `resources/js/pages` contained a component, and that directory can fill
  up without anyone asking for it — a hand-copied page, a checkout, a generator
  written later — while the api starter's `dev` script runs codegen on every start.

  `guren check` already claimed this could not happen ("codegen never emits it in an
  API-only app"), and `guren doctor` leaned on the same claim silently. Neither
  enforced it. Codegen now owns the rule: `planPageManifest` answers "does this app
  get a pages manifest?" from the page components _and_ `isConfirmedApiOnlyApp`, and
  check and doctor read that answer rather than restating it.

  Withholding the file inverts the risk that predicate was written for — where a
  wrong answer used to block a command loudly, it would now quietly deny a file
  every controller imports — so the suppressed state is reported rather than
  silent. `guren codegen` warns instead of printing a generated path, the MCP
  codegen tool reports the reason rather than "nothing to generate", and check and
  doctor both surface it, most sharply when a manifest generated before the app took
  this shape is still on disk: that leftover is what fails the typecheck, and both
  tools used to call it healthy on the strength of it merely existing. It outlives
  the page components that produced it, so it is reported even once they are
  deleted. Codegen does not delete it — if the rule is ever wrong about an app,
  removing the manifest turns a type error into a mystery — so the report names the
  file and both corrections: delete it, or declare the `@guren/inertia-client`
  dependency and `routes/web.ts` that make this a fullstack app.

  Severity follows the same rule: the leftover manifest really does fail `tsc`, so
  `guren check --ci` gates on it, while page components an API-only app simply never
  renders are advisory — failing a build over unused files would be its own bug.

  `make:view`'s refusal stands, but its reason changes with this: a page component
  in such an app is no longer a delayed `typecheck` failure, it is a screen nothing
  can reach, and the refusal is about saying so at the command that caused it. Its
  doc comment and the CLI guide now say that instead of restating a chain codegen
  no longer lets happen.

- b590b24: Wire providers into the app entry through one registrar that writes once

  Three implementations of "register a provider in the app entry and report the
  outcome" coexisted — the blueprints' `installProvider`, `make:auth`'s
  `wireProvider`, and two inline copies inside `make:auth` for the framework's own
  mail and OAuth service providers. They are now one shared helper, which closes
  the gaps between them.

  `guren add cache` — and every other infrastructure blueprint, and `guren plugin`
  — probed only `src/app.ts`. An app that keeps its entry at the root (`app.ts`,
  which `guren add auth` and `guren make:module` both already found) was reported
  as having no app file at all. The entry now comes from one shared candidate
  list, and the generated import is relative to whichever entry was found, so a
  root `app.ts` gets `./app/Providers/CacheProvider.js` rather than a path that
  climbs out of the project.

  `guren add auth` still added each provider's import _before_ registering it, as
  did `guren plugin`. On an app whose `providers: [ ... ]` array cannot be located
  — a hand-edited entry, or one that never had the array — the run reported a
  failure having already written an import nothing references, which stops the app
  compiling under `noUnusedLocals`. `guren plugin` was the worst of the two: it
  throws rather than warning, so it left the orphan import behind and refused to
  finish.

  Registering before importing, as the blueprints already did, is not the whole
  fix. The two patches each read and rewrite the entry independently, so whichever
  runs second can fail on its own — a permissions change, a full disk, an
  interrupt — and the state that leaves, "registered but not imported", is worse
  than the one being avoided: an unresolved identifier throws at runtime rather
  than merely failing a lint. Both edits are now composed in memory, through a
  pure `insertProvider` beside the existing `insertImport`, and applied in a
  single write. An entry that cannot take one half receives neither. This is the
  shape `addRouteRegistrarCall` already used for the same reason, and what
  `insertImport`'s own documentation was written for.

  `guren make:module` had the same import-first hazard against its
  `modules: [ ... ]` patch, and is fixed the same way.

  Reporting stays per command, because the three callers genuinely differ: the
  blueprints warn and name what to register by hand, `guren add auth` narrates
  each step, and `guren plugin` throws and collects structured messages rather
  than touching the console. Only the entry resolution and the patch primitive are
  shared. One nicety falls out of the consolidation — inside a single
  `guren add auth` run, the framework's own service providers now report the way
  the scaffolded ones always did, instead of staying silent when they were already
  registered.

- be4fa25: Refuse `add resource` before it patches anything, instead of failing halfway through

  `guren add resource` edits two files the app owns: it appends a table to
  `db/schema.ts` and registers the CRUD routes in `routes/web.ts`. Refusing the
  API-only app took the common case out of that path, and named what it left
  behind: an app that declares `@guren/inertia-client`, or that has no manifest to
  read at all, is permitted on purpose — a shape check has to answer "cannot tell"
  with "proceed" — and still walked into an unguarded `readFile`. That is what this
  finishes.

  Both reads were unguarded, so those apps failed with a raw `ENOENT: no such file
or directory` and a seven-frame `node:fs` stack. Missing `db/schema.ts` failed
  first and wrote nothing; missing `routes/web.ts` was the damaging one, because
  that read runs _after_ the schema patch — by then eight scaffolded files were on
  disk _and_ the app's own `db/schema.ts` carried a table for routes that were
  never registered. Deleting the scaffold does not undo that.

  The blueprint now settles both patches before its first write: the schema file
  must exist, the routes file must exist, and — unless the routes are already
  registered — the routes file must expose a registrar to patch. Each refusal names
  the file it wanted and writes nothing. The last of the three replaces a throw
  that already had this message but only reached it after the schema patch and the
  scaffold.

  The order of the two checks matters and is deliberate: the shape refusal runs
  first, so an app it recognizes hears about being API-only rather than about a
  missing file.

  Scoped to those three questions on purpose. This is not a promise that the
  patches will succeed: a target that exists but cannot be read or written still
  fails in the writer, exactly as before. What it removes is the failure the
  command could see coming.

  Reordering the two patches was the other option and does not work: it only
  chooses which of the app's files is left half-edited. Routes-first would patch
  `routes/web.ts` with a controller and validator import for a table that does not
  exist, which is the worse of the two, since that is the edit that stops the app
  compiling.

  `add admin` still warns rather than throwing in the comparable case, and that
  asymmetry stays. Its output is self-contained — a controller, a page, and its own
  `routes/admin.ts` — so a warning leaves a complete scaffold the developer can
  wire by hand. `add resource` has no such fallback: its controller and validator
  imports are dead without registration, and its patches target files it did not
  create.

- d7f4cb5: Refuse `add resource` on an API-only app instead of half-scaffolding and then crashing

  `guren add resource` is Inertia-shaped end to end, and on an app created from the
  `api` blueprint it wrote eight unusable files before failing. The four page
  components under `resources/js/pages/<collection>/` are React, the controller
  returns Inertia responses and imports `@/.guren/pages.gen`, and none of it
  typechecks against a `@guren/inertia-client` the API starter never installs.

  The failure then arrived from the wrong place. `updateResourceRoutes` opens
  `routes/web.ts` unconditionally, and the API starter registers
  `registerApiRoutes` from `routes/api.ts` instead, so the run ended in a raw
  `ENOENT: no such file or directory, open '.../routes/web.ts'` with a stack trace
  through `node:fs` — not a message about the app being the wrong shape for the
  command. Everything already written stayed on disk.

  That included one file the user wrote themselves: `updateResourceSchema` runs
  before the route wiring, so a `posts` table was appended to `db/schema.ts`.
  Deleting a scaffold does not undo that, which is what makes this worse than the
  same bug in `add admin` — there, every casualty was a new file.

  The blueprint now goes through `assertNotApiOnly()`, the same refusal the `admin`
  and `auth` scaffolds use, and fails with a message naming the Inertia-shaped
  output and the two signals it read, leaving nothing behind. The check runs after
  the name and `--fields` parsing, which are pure, so a bad invocation on an
  API-only app is still reported as a bad invocation rather than masked by the
  app's shape.

  An app that does declare the client but has no `routes/web.ts` is still
  permitted, and still fails inside `updateResourceRoutes` — as does any app whose
  routes file has no registrar, which has always thrown after the schema write.
  That residue is untouched here and pinned by a test so the two failures cannot
  be mistaken for each other.

- c84d760: Stop `add resource` from reading an unrelated path as "these routes are already registered"

  `guren add resource` skips its route registration when the app already has the
  routes, and one of the two signals it looked for matched the collection slug as
  a quoted-path suffix. An app with an unrelated `router.get('/admin/posts',
...)` therefore answered yes for a `Post` resource: the run reported success,
  `db/schema.ts` got the `posts` table, eight files were scaffolded, and the
  controller and validator imports were appended to `routes/web.ts` — but no route
  group was ever registered. The two imports are then bindings nothing uses, which
  stops the app compiling under `noUnusedLocals`.

  The path signal is now anchored on both sides, matching the full literal the
  registration emits (`'/posts'`), the way the sibling `'posts.index'` signal
  already was. The imports also moved inside the guard: they exist for the group,
  so a run that (correctly) skips registration — an app that hand-wired `/posts`
  itself — no longer appends imports nothing uses either.

  Both signals are still needed and neither is redundant. An app that hand-wired
  `/posts` has none of the generated `.name()` calls, so the path literal is the
  only thing left to recognise it by — anchoring any tighter than the quoted path
  would register a second, conflicting set of routes over it.

  One behavior change beyond the fix: an app that registers the resource under a
  prefix without the literal (`router.group('/blog/posts', ...)` with no `posts.*`
  route names) now gets a `/posts` group inserted rather than being skipped. That
  app genuinely has no `/posts` routes, so registering them is the correct reading
  — but it is a change from what the previous match did. A nested prefix that does
  contain the literal (`router.group('/admin', (admin) => admin.get('/posts', ...))`)
  still suppresses registration; that is the honest boundary of matching source
  text rather than resolving the route table.

- 633c9bc: Extend `guren check`'s route registrar wiring to application modules

  The wiring check flagged a `routes/*.ts` file whose registrar nothing reachable
  from the app's entry registrar calls — but only under the project's own
  `routes/`. `make:route Foo --module billing` writes to
  `modules/billing/routes/Foo.ts`, where the file that has to mount it is not the
  app's entry at all: a module mounts routes through `defineModule({ routes })`,
  which names exactly one registrar, `modules/billing/routes.ts`. A file beside
  it was mounted by nothing, and no check reported the gap.

  The check now asks the same question once per scope: the project's `routes/`
  against the app's entry, and each module's `routes/` against the registrar its
  own `defineModule({ routes })` names — resolved from the descriptor, the same
  link the runtime follows, rather than guessed from a conventional filename.
  That resolution is what keeps both directions honest: a descriptor with no
  `routes` property mounts nothing however well-wired `routes.ts` is internally
  (reported as one warning at the descriptor, since that is where the fix is),
  and a descriptor naming `routes/index.ts` mounts that file even when a stale
  `routes.ts` sits beside it. A `routes` value the check cannot trace to a file
  skips the module rather than judging it against the wrong entry — this check
  misses orphans, it does not invent them. Scopes share no state, so one
  module's registrar cannot credit another module's identically named
  `registerRoutes`, and mounting a module's file from `routes/web.ts` does not
  count — that import crosses the module boundary without making the module
  mount anything. The `--changed` gate wakes for `modules/<name>/routes` and
  `modules/<name>/index.ts` edits too — deleting `routes:` from `defineModule()`
  severs every module route while changing only the descriptor. Modules without
  a `routes/` directory — the shape `make:module` scaffolds — contribute
  nothing, as before.

  `make:route`'s next-step hint now says `guren check` reports the gap, which
  used to be true only at the project root.

- 2c5886e: Wire scaffolded route files into the registrar the framework actually calls

  `guren add admin`, `guren add oauth`, `guren add resource`, and `guren add auth`
  located the app's route registrar with a regex that only matched `export
function register*Routes(router: Router)`. An app scaffolded from the blog
  blueprint names that parameter `baseRouter`, so the routes file was written but
  never imported or called — and because the wiring ran inside a `try {} catch {}`,
  nothing was reported.

  The registrar is now found by parsing `routes/web.ts` and selecting the export
  the route loader itself resolves, so any parameter name, a multi-line signature,
  an arrow-function or default-export registrar, and a `Router` imported under an
  alias all wire correctly, while an unrelated exported helper that merely takes a
  router does not. The generated call passes the registrar's own parameter, which
  is the only name guaranteed to be in scope. The call and its import land in one
  write, so a routes file that cannot be patched is left untouched instead of
  gaining an import for routes nothing registers — and that outcome is now
  reported rather than swallowed.

- d3da91c: Wake the screens spec drift gate for module files under `--changed`

  `guren check --spec --changed` decides which spec views to regenerate by
  matching changed paths against each view's source patterns. The screens view
  listed only `modules/*/routes.ts` and `modules/*/index.ts`, but the route
  graph is a runtime import: `loadRouteDefinitions` evaluates
  `modules/<name>/index.ts` and everything the module registrar reaches from
  there — files under `modules/<name>/routes/` (where `make:route --module`
  writes), a prefix constant, or any other module file. A change touching only
  such a file reported `screens.md` as fresh while it was stale, and `--spec`
  sets the exit code, so CI waved the drift through. The screens view's module
  source now matches the whole `modules/<name>/` tree; over-selection only
  costs a regeneration, and the modules view already matched any source file
  for the same reason.

- Updated dependencies [72bd945]
- Updated dependencies [72bd945]
- Updated dependencies [de3298b]
- Updated dependencies [19f7119]
- Updated dependencies [b210a53]
  - @guren/core@1.5.2
  - @guren/orm@2.2.1

## 2.2.0

### Minor Changes

- 89adb3f: Typed translation keys and translation catalog checks

  `guren codegen` now emits `.guren/translations.gen.ts` for apps with a
  `lang/` directory: a `TranslationKey` union built from every
  `lang/<locale>/*.json` catalog (namespace = file name, nested keys
  flattened to dot notation), plus declaration-merging augmentations that
  register it with the server and client. `this.t()` / `this.tc()` in
  controllers and `useTranslation()` in pages then autocomplete keys and
  reject unknown ones at compile time. Apps without `lang/` (or without the
  generated file) keep plain `string` keys — the new `GurenTranslationKeys`
  registry defaults to empty. The Vite route-types plugin watches `lang/`
  and regenerates on change.

  `guren check` gains translation catalog checks, content-activated like
  `--docs`: unparseable catalog JSON (fail — the loader silently skips such
  files), keys missing from individual locales (fail — they render in the
  fallback language), and interpolation placeholders that differ between
  locales for the same key (warn). `guren check --i18n` runs them alone and
  exits non-zero on failures.

### Patch Changes

- 80ef7b1: Make the generated private-channel check the check that actually runs

  `make:channel --private` generated a `PrivateChannel` subclass with an
  `authorize(ctx)` method, and `make:channel --presence` a `join(ctx)`. Neither
  ever ran. `BroadcastManager.authorize()` resolves a channel only through the
  callbacks registered with `channel()` / `privateChannel()` / `presenceChannel()`
  and never calls a method on a channel instance, so both were dead code — with no
  TODO or comment to say so. The presence one could not have worked in any case:
  its signature contradicted the inherited `join(member)`, which is what adds an
  already-authorized member.

  Meanwhile the `broadcasting` blueprint registered the callback that _did_ run:

  ```ts
  broadcast.privateChannel(userFeed.getBaseName(), () => true);
  ```

  Allow-all, on `users.{id}.feed`, next to a generated file that reads as though it
  authorizes. That registration also defeats the manager's own fail-closed default,
  which denies unregistered `private-`/`presence-` names.

  The generated methods now take the `ChannelAuthorizer` signature
  (`channelName, user`) so they can be registered, the presence hook is
  `authorizeJoin()` to stop colliding with `join(member)`, and a pattern carrying
  `{id}` gets an ownership check rather than a bare "is logged in". The blueprint
  registers the channel's own method.

  `BroadcastManager.authorize()` also normalizes its result. Callers read anything
  that is not `false`/`null` as authorized, so an authorizer with an
  implicit-`undefined` return path used to grant access; it now denies.

- 80ef7b1: Let the OAuth manager keep the browser binding in the session itself

  Binding a flow via `bindTo` worked but pushed four steps into every
  controller: mint a random value, store it in the session, read it back in the
  callback, forget it — guarded on the session existing, twice. Every scaffold
  and example carried the same twelve lines.

  `authorize()` and `handleCallback()` now also accept a `session`. Hand them
  `this.auth.session()` and the manager mints the per-flow binding, parks it in
  the session under `OAUTH_SESSION_BINDING_KEY`, and consumes it during callback
  verification — reading and removing it in one step, so a replayed callback
  finds nothing. A missing session (no session middleware) flows through as an
  unbound state exactly as before, warning included. The parameter is typed as
  `OAuthBindingSession` — the three session methods the manager needs — so the
  framework session satisfies it structurally and tests can pass a plain stub.

  `bindTo` remains for bindings kept elsewhere (an encrypted cookie, secure
  storage) and takes precedence when both are given. `make:auth`, the `oauth`
  blueprint, the docs, and the blog example now pass `session` instead of
  hand-rolling the plumbing.

- 80ef7b1: Let OAuth `state` be bound to the browser that started the flow

  `createOAuthState` stored `{ provider, redirectTo, expiresAt }` and
  `verifyOAuthState` checked only that the provider matched. Nothing tied the
  state to a browser, and the manager is a process-wide singleton, so a state
  minted for one browser was consumable by any other. `state` was unguessable and
  single-use, but _transferable_ — which is the one property it exists to prevent
  (RFC 6749 §10.12).

  That is login CSRF. An attacker requests `/auth/github` on the target app and
  captures the `state` from the redirect, separately authorizes the app against
  their own provider account and captures the `code` without letting their browser
  reach the callback, then induces a visitor into a top-level navigation to
  `/auth/github/callback?code=…&state=…`. The state verifies, the code exchanges
  for the attacker's profile, and the visitor's session is logged into the
  attacker's account. The visitor keeps using the app believing it is theirs, so
  whatever they write next — posts, uploads, a connected payment method — lands in
  an account the attacker can read. It could not be fixed from application code:
  `handleCallback()` verified state internally and accepted no session-bound value.

  `authorize()` now takes `bindTo` and `handleCallback()` takes it back. Only a
  hash of the value reaches the state store, and comparison is timing-safe. Pass a
  value only that browser can present — a session id, or a random value stored in
  the session, which also makes a logged-out visitor's session persist across the
  round trip.

  A state created without a binding still verifies, so apps written against the
  earlier API keep working; `authorize()` warns once per process when called
  without `bindTo`, and those apps stay exposed until they adopt it. `make:auth`,
  the `oauth` blueprint, the docs, and the blog example all pass it now.

- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
- Updated dependencies [80ef7b1]
  - @guren/core@1.5.1
  - @guren/orm@2.2.0

## 2.1.1

### Patch Changes

- 87bbd81: Reject path-traversal names in the `make:*` scaffolders

  `make:test` and `make:view` accept a nested name (`make:view posts/Index`,
  `make:test auth/Login`) and interpolated its segments straight into the output
  path. `trimSlashes()` only strips the edges and `split('/').filter(Boolean)`
  keeps `..` — it is non-empty — so a name like `../../../../tmp/evil` wrote
  outside the project, and `--force` overwrote whatever was already there. The
  name is not always something you typed: the MCP tool `guren_make_component`
  declares it as an unvalidated request field, so an agent working from untrusted
  content could reach it.

  Nested names are now split with traversal rejected rather than stripped, and
  every `make:*` scaffolder writes through a writer that asserts the resolved path
  stays under the project root. `scaffoldFile()` (behind `make:controller`,
  `make:model`, `make:route`, …) and the batch writer behind `make:feature`,
  `make:auth`, and `make:module` had no containment check at all before this and
  were safe only because `pascalCase()` happens to strip separators — the same
  incidental safety `make:route` did not have.

  Only traversal is rejected, so names the filesystem accepts still work:
  `guren make:test "admin/my page"` and `guren make:view "顧客/Index"` behave
  exactly as before. Codegen (`guren codegen --out`) is deliberately exempt, since
  its output directory is yours to choose and may sit outside the project.

  `secureCompare()` from `@guren/server/auth` is hardened in the same release.
  `Buffer.from(value, 'hex')` stops decoding at the first invalid pair, so two
  different strings that share an invalid prefix — `'zzzz'` and `'yyyy'`, or
  `'abcz'` and `'abdz'` — decoded to identical buffers and compared **equal**. It
  now rejects input whose hex decode does not round-trip to the original length.
  If you called it with UUIDs, base64 tokens, or anything else that is not strict
  hex, switch to `secureStringCompare()`, which is built for exactly that.

## 2.1.0

### Minor Changes

- fe70ee7: Add typed allowlist options to `defineModel`: `fillable`, `hidden`, `visible`, `accessors`, and `appends` can now be passed as options, checked at compile time against the table's columns (and, for `fillable`, fields contributed by the `base` such as `AuthenticatableModel`'s virtual `password`). Accessor functions receive the table's inferred record, and `appends` may only name declared accessors. `static` declarations keep working and shadow the options. `guren audit` and `guren check` recognize the option form with the same shadowing order.

### Patch Changes

- 3ab375c: `guren audit` flags outbound links built from the request host

  The auth scaffold used to build password-reset links from the request:

  ```js
  buildPasswordResetUrl(
    `${new URL(this.request.url).origin}/reset-password`,
    token,
    email
  );
  ```

  A request URL is reconstructed from the `Host` header, which any client can
  forge, so an unauthenticated attacker could `POST /forgot-password` with a
  victim's address and `Host: attacker.tld` and have the app mail that victim a
  genuine single-use reset token pointing at the attacker's server.

  Routing scaffolded links through `app/Auth/AppUrl.ts` fixed the _generated_
  output, which does nothing for the two populations that still have the bug:
  apps scaffolded before that release — told to hand-patch or re-run
  `guren add auth --force` — and anyone who wrote the controller themselves.
  `guren audit` ships with the CLI those users already run, so it is the one
  mechanism that reaches them. It returned green on the exact code the fix calls
  exploitable; it now warns:

  ```
  [warn] [A07] app/Http/Controllers/Auth/ForgotPasswordController.ts:26: Absolute
  link built from the request host — the Host header is client-controlled, so a
  forged host makes the app send a genuine single-use token pointing at the
  attacker's server.
       → Build the base URL from process.env.APP_URL instead of the request
  ```

  The rule fires on a request-derived origin (`new URL(req.url)`), on a
  `host`/`x-forwarded-host` header read off the request, and on a request URL
  handed straight to a link builder — but only in a file that also names one of
  the framework's outbound-link builders (`buildTokenUrl` and its
  `buildPasswordResetUrl`, `buildVerificationUrl`, and `buildOAuthRedirectUrl`
  aliases). That second half is what keeps the generated `app/Auth/AppUrl.ts`
  clean: its non-production fallback returns a request origin on purpose, and it
  builds no link. Gating on behaviour rather than exempting the helper by path
  means the exemption survives a rename. Middleware that parses the request URL
  only to reach its path never matches. Use `// guren-audit-ignore` for a link
  that never leaves the app.

  Because that gate is a hand-maintained name list, a builder added to
  `@guren/core` would otherwise reach users as an affirmative _pass_. An audit
  test enumerates `@guren/core`'s `build*Url` exports against the list, with
  `buildOAuthAuthorizeUrl` as a documented exclusion — it builds the provider's
  authorize URL, a real but different risk this finding's wording would
  misdescribe.

  The boundary, stated so a green audit doesn't imply more than it checks: a
  controller that mails a link assembled by hand, without going through those
  builders, is not covered. Widening the gate to guessed-at mail helper names
  would trade a real false-positive cost for speculative coverage. The finding is
  worded conditionally for the same reason — co-occurrence in one file is not
  proof the host reaches the link.

  Note the rule also fires on `process.env.APP_URL ?? new URL(req.url).origin`.
  That is deliberate rather than a false positive — the fallback is fail-open, so
  a forged host still works whenever `APP_URL` is unset, which is exactly the
  production misconfiguration the scaffolded helper throws on instead.

  Findings are classified A07 / CWE-640, so `--json` consumers and the console
  prefix stay consistent with the other rules.

- 6feada3: Build emailed auth links from `APP_URL` instead of the request host

  The password reset flow scaffolded by `guren add auth` (and by
  `create-guren-app --auth`) built its link from the request:

  ```js
  buildPasswordResetUrl(
    `${new URL(this.request.url).origin}/reset-password`,
    token,
    email
  );
  ```

  A server request's URL is reconstructed from the `Host` header, which any
  client can forge — the framework's own host-authorization middleware says so,
  reading `ctx.req.header('host') ?? new URL(ctx.req.url).host` as one value. So
  an unauthenticated attacker could `POST /forgot-password` with someone else's
  address in the body and `Host: attacker.tld`, and the app would mail _that
  person_ a genuine, single-use reset link pointing at the attacker's server. The
  victim sees a legitimate mail from the real service; one click — or one
  link-prefetching mail scanner — hands over the token, and `ResetPasswordController`
  accepts it with no session binding or second factor.

  Scaffolds now route every emailed link through a generated `app/Auth/AppUrl.ts`,
  which reads `APP_URL` and **fails closed in production** rather than falling back
  to the request. Development keeps working with no configuration. The three email
  verification sites got the same treatment: they mail the requester's own address,
  so they were not exploitable, but they were the same pattern.

  Templates also stop disabling host authorization in production. It was
  `process.env.NODE_ENV === 'production' ? false : { ... }`, which removed the
  middleware in exactly the environment that needed it; the production branch now
  derives its allowlist from `APP_URL`'s hostname, and health-check paths stay
  excluded so load balancers reaching the app by IP are unaffected. When `APP_URL`
  is not readable at module scope the template warns and leaves the check off
  rather than throwing — the Cloudflare worker imports the app before wrangler
  `vars` reach `process.env`, and a throw there would stop the app booting at all.
  `guren audit` now also flags `hostAuthorization: false`, which it previously
  walked past while the templates themselves shipped it.

  In `@guren/server`, a `host:*` allowlist entry now means "this host on any
  **port**". `compileHostMatcher` accepted anything after the colon, so
  `example.com:*` also matched a `Host` of `example.com:attacker.tld`. The same
  middleware stops re-parsing the whole request URL to read its path on every
  request, which it now does in production rather than only in development.

  **Action required for new apps:** `APP_URL` must be set in production. It is
  already present in the scaffolded `.env.example`. Existing apps are unchanged —
  if yours has a `ForgotPasswordController` generated before this release, apply
  the same change by hand, or re-run `guren add auth --force`.

- b27a6cd: Accept controller actions alongside route contract options inside `router.middleware(...)` chains

  `router.middleware('auth').post('/posts', { name: 'posts.store', body: Schema }, [PostController, 'store'])`
  raised TS2769 even though it worked at runtime: the middleware-scoped builder carried only
  two overloads per HTTP verb, missing the contract-options + `[Controller, 'method']` variant
  the router itself has. All five verbs now expose it, so the direct chain no longer needs a
  `.group()` wrapper to compile.

  Route docs and the `make:feature` next-steps hint now capture the `aliasMiddleware()` return
  value, which later `.middleware()` calls require — a bare call registers the handler at runtime
  but leaves the alias name invisible to the type system.

- 5944166: Share the signed-in user with Inertia pages from `guren add auth`'s AuthProvider

  The `AuthProvider` scaffolded by `guren add auth` configured the auth manager
  but never registered a shared Inertia prop resolver, so `props.auth.user` was
  always `undefined` on every page. The `Layout.tsx` generated by the same command
  reads exactly that prop to choose between "Sign in" and "Log out" — so a
  freshly scaffolded app rendered the guest navigation even while signed in, and
  the only way out was to hand-wire `shareInertiaProps` yourself.

  The generated provider now has a `boot()` that shares the (already sanitized)
  user, matching the `blog` blueprint's provider, which got the same treatment
  earlier. Both copies are now pinned to the same snippet in the CLI's test suite
  so they cannot silently drift apart again.

  Existing apps are unaffected — re-run `guren add auth --force`, or add the
  `boot()` by hand:

  ```ts
  import { shareInertiaProps, AUTH_CONTEXT_KEY } from '@guren/core'
  import type { AuthContext } from '@guren/core'

  boot(): void {
    shareInertiaProps(async (ctx) => {
      const auth = ctx.get(AUTH_CONTEXT_KEY) as AuthContext | undefined
      return { auth: { user: await auth?.user() } }
    })
  }
  ```

- Updated dependencies [fe70ee7]
  - @guren/orm@2.1.0

## 2.0.0

### Major Changes

- cda337b: Structural mass-assignment protection (RFC 0006).

  BREAKING CHANGE: `Model.guarded` and `Model.strictFillable` are removed.
  `fillable` is the single allowlist and is always strict; the primary key
  (`id`) is always silently stripped from mass-assignment input. Models can
  contribute always-denied fields via the new `deniedFields()` hook —
  `AuthenticatableModel` denies its resolved password-hash and remember-token
  columns (new `rememberTokenField` static), so a request body carrying them
  throws a `MassAssignmentException` (new `reason: 'denied' | 'not-fillable'`
  property) regardless of `fillable`. Use `forceCreate()`/`forceUpdate()` for
  trusted server-side values such as `passwordHash: 'oauth:...'`.

  `ModelUserProvider` now reads credential column names from the model contract
  (`resolvePasswordHashField()`/`resolveRememberTokenField()`, now public) when
  the target extends `AuthenticatableModel`; explicit options remain as
  overrides. `AuthManager.useModel()` no longer hardcodes them.

  `defineModel()` drops the deprecated `createType` option (use
  `optionalOnCreate`/`requireOnCreate`), and `AuthenticatableModel.createType`
  no longer widens to `PlainObject` — models extending it directly should
  declare their own `createType`; `defineModel()`-based models are unaffected.

  CLI: `make:auth` stops emitting the now-redundant `guarded` line;
  `guren check` fails on models declaring `guarded`/`strictFillable` and on
  `fillable` listing a denied credential column; `guren audit` recognizes
  structurally protected auth models and warns when a controller method mixes
  `validateBody` with `forceCreate`/`forceUpdate`; `guren upgrade --check-only`
  detects the removed statics.

### Minor Changes

- 2c944f0: Flag Postgres timestamp columns declared without a time zone in `guren check`

  Every Guren scaffold now emits `timestamp(name, { withTimezone: true })` for
  Postgres, but nothing caught an offset-less column in a schema written by hand
  or by an AI agent reproducing an older pattern. `guren check` now warns on one.

  `timestamp without time zone` stores a bare wall clock, and who reads it decides
  what that clock meant: `defaultNow()` records the wall clock of the _database
  session's_ zone while the app reads the column back as UTC — so on a non-UTC
  session the stored instant is simply wrong — and any non-Drizzle reader (psql, a
  report, another service) sees a different instant than the app does for values
  the app wrote itself.

  ```
  [warn] posts.createdAt time zone: Postgres column 'created_at' is 'timestamp
         without time zone', which stores a bare wall clock: ...
       → In db/schema.ts, declare it as timestamp('created_at', { withTimezone: true })
         and generate a migration. ...
  ```

  Postgres only, decided per table by the factory that declared it (`pgTable`),
  not per file — so a schema mixing dialects is judged a table at a time. MySQL
  has no `timestamptz` and its `TIMESTAMP` is already UTC-normalized, so its bare
  `timestamp('created_at')` is correct and stays silent even though it is spelled
  identically; sqlite stores epoch integers via `integer(..., { mode })`.

  The result is a `warn` in the core suite, which means it is **informational**:
  plain `guren check` has never set an exit code, and only `--arch` / `--docs` /
  `--spec` gate CI. This will not fail a build — fixing an existing column
  requires a migration whose `USING` clause needs a human decision about which
  zone the stored rows were written in.

  Silence is not proof. The schema is read statically and nothing resolves an
  identifier back to what it names, so several legal spellings are skipped rather
  than misjudged: columns introduced by a spread (`...timestamps`, the
  shared-column idiom), builders reached through an alias (`timestamp as ts`) or a
  namespace (`p.timestamp(...)`), options passed as an expression
  (`timestamp('created_at', SHARED_OPTIONS)`), and tables declared in a file the
  schema merely re-exports. Reporting a column that is actually fine would cost
  more than missing one — the fix this suggests is a migration.

  `parseSchemaTables` grew the facts the rule needed: `SchemaTable.dialect`, plus
  `SchemaColumn.withTimezone` (as written — `true`, `false`, or absent),
  `SchemaColumn.columnName` (the database name, so the suggestion quotes the
  column rather than the object key it is declared under), and
  `SchemaColumn.opaqueOptions` (set when the options were not an inline object, so
  an absent one reads as "not visible" rather than "not set").

- 63fd323: Let `defineModel()` reshape the inferred create payload without a cast.

  `defineModel(table)` infers `createType` from the table, which requires every
  non-defaulted column — the wrong shape for a model that fills a column in
  itself. `AuthenticatableModel` is the standing example: it hashes a plain
  `password` into `passwordHash`, so callers pass the former and not the latter,
  and until now the only way to say so was to skip `defineModel()` entirely and
  redeclare the type markers by hand.

  Two type-level options replace that:

  ```ts
  export class User extends defineModel(users, {
    base: AuthenticatableModel,
    optionalOnCreate: ["passwordHash"],
    requireOnCreate: ["password"],
  }) {
    static guarded = ["id", "passwordHash", "rememberToken"];
    static override hidden = ["passwordHash", "rememberToken"];
  }
  ```

  `optionalOnCreate` makes columns optional — they keep their type, callers just
  need not supply them. `requireOnCreate` goes the other way, accepting both
  table columns (Drizzle marks defaulted ones optional) and named fields
  contributed by `base`. Both are checked against the real keys, so a typo fails
  to compile, and neither has a runtime effect. Neither closes the payload
  either: a create type always admits unknown keys as `unknown`, so
  `fillable`/`guarded` remain what reject an unwanted field at runtime.

  `make:auth` now generates this shape — with `requireOnCreate` only when
  password sign-up is the sole way in, since OAuth accounts are created without
  one — and guards `passwordHash` against mass assignment, which the scaffolded
  model previously left on its default.

  The `createType` option is deprecated in favour of these: it needs a value to
  infer from, which is exactly the cast this removes. It still works, and
  `defineModel<TTable, TBase, TCreate>()` still means what it did — the two new
  type parameters go after `TCreate`, not before it.

  Also fixes `guren audit`: its sensitive-column check resolved a model's table
  only from `static table = users`, so it silently skipped any model written as
  `defineModel(users, …)` — including every model this release migrates.

- f5911d4: Ship a `.gitignore` with scaffolded apps and offer an initial commit.

  npm strips files literally named `.gitignore` from published tarballs, so every
  app scaffolded from the registry came out without one — `git init` immediately
  staged `node_modules/`, build output, and the generated `.env`. Templates now
  carry the file as `_gitignore` and the scaffolder restores the dot after each
  template layer copies — collected from the copy itself, so a `--force` scaffold
  never renames files it did not write. The default list also covers
  `public/assets/`, `.guren/ssr/`, and `.DS_Store`.

  `create-guren-app` (and `guren new`) gained a `--git` / `--no-git` flag that
  initializes a repository and creates an initial commit once the harness and
  optional auth scaffolding are in place. It is prompted in an interactive
  terminal, off in non-interactive ones, and skipped when the target directory is
  already inside a git repository or already contained files — an initial commit
  must never sweep up anything the scaffolder did not write.

- ec0233d: Scaffold Postgres timestamp columns as `timestamptz`

  Every timestamp a Guren scaffold emitted for Postgres was `timestamp without
time zone`: `add resource`'s `date` fields, the `createdAt` it appends, the
  `createdAt`/`updatedAt`/`emailVerifiedAt` on `make:auth`'s users table, and the
  `users` table `create-guren-app --db postgres` writes. All of them hold an
  instant, so all of them are now `timestamp(name, { withTimezone: true })`.

  A column without a time zone stores a bare wall clock, and who reads it decides
  what that clock meant:

  - `defaultNow()` records the wall clock of the **database session's** time zone,
    while the app reads the column back as if it were UTC. Whenever the database
    session is not on UTC, a `createdAt` is silently off by that offset — the
    wrong instant is written, not merely displayed.
  - Values the app writes itself are UTC wall clock, so anything that is not
    Drizzle — `psql`, a raw `postgres` query, a report, another service — reads
    them as local time and sees a different instant.

  Drizzle parses the offset-less column as UTC, so an app that only ever reads
  through its own models stays self-consistent; `timestamptz` is what makes the
  column mean the same instant to everyone else.

  This changes generated code only — existing schemas are untouched. To adopt it
  in an app that has already migrated, change the column in `db/schema.ts` and
  generate a migration, then fix up the `USING` clause. Drizzle emits a bare
  `::timestamp with time zone` cast, which reinterprets stored values against
  whatever the session's time zone happens to be; name the zone the values were
  actually written in instead:

  ```sql
  ALTER TABLE "posts"
    ALTER COLUMN "published_at" SET DATA TYPE timestamp with time zone
    USING "published_at" AT TIME ZONE 'UTC';
  ```

  `'UTC'` is right for values the app wrote. If the column also carries
  `defaultNow()` rows, they were written in the database session's zone — check
  it with `SHOW TimeZone` before converting, and split the conversion if the two
  sets of rows disagree.

- 1bccf80: feat: the schema walkers read the zod 4 API only, and refuse zod 3 loudly

  The TypeScript-type renderer (`guren codegen`, `guren context`) and the OpenAPI
  generator previously walked both Zod majors. The two dialects disagree about
  the meaning of `_def.type` — v3 stores a nested schema there, v4 the type
  name — and that ambiguity is what produced the walker bugs that had to be
  fixed twice. Since every Guren scaffold has always pinned zod 4, the walkers
  now read the v4 layout exclusively.

  A schema authored with the zod v3 API — whether from the old `zod@3` package
  or the `zod/v3` subpath that zod 4 itself ships — is detected (only v3 sets
  `_def.typeName`) and refused with an explicit message instead of being
  rendered wrong or silently dropped: the CLI warns once per process, the
  OpenAPI document records a warning naming the schema's location. The message
  lives in `@guren/core/internal/zod-compat` as `ZOD3_UNSUPPORTED_MESSAGE`, so
  the two surfaces cannot drift apart. Detection runs on every node, not just
  at the walk's entry — a v3 node nested inside a v4 object (which nothing but
  the type system prevents) is refused too, and the OpenAPI request-body
  `required` probe survives the `safeParse` throw such a hybrid produces in
  zod 4 rather than crashing document generation.

  Dropping the v3 dialect also deletes code that was unreachable under v4:
  the `pipeline`, `discriminatedunion`, and `nativeenum` case labels (v4 names
  them `pipe`, `union`, and `enum`), the `effects` and `branded` wrapper names
  (v4 has no such nodes — `.brand()` adds nothing at runtime), and the
  function-shaped `_def.shape` read.

  Two behavior improvements ride along, both in enum handling (`z.nativeEnum`
  produces the same node as `z.enum` in zod 4). Documented values are now read
  from zod's own computed set (`_zod.values`) instead of re-derived from the
  entries object, so what the document lists is what zod parses by
  construction: reverse mappings of a numeric TypeScript enum (`{ A: 0,
'0': 'A' }`) no longer leak into the OpenAPI `enum` list, and the derivation
  has no false positives — a hand-rolled reverse-mapping filter would wrongly
  drop a member whose string value collides with another key (`{ A: 'B',
B: 1 }`). A mixed string/number enum also documents as
  `type: ['string', 'number']` rather than `number`. The `zod/v3` subpath was
  never used by any Guren template, example, or generated app.

### Patch Changes

- 55d6a28: Make the generated API client CSRF-safe by default. `createApiClient()` now
  copies the `XSRF-TOKEN` cookie into the `X-XSRF-TOKEN` header on
  state-changing requests, so `client.request('posts.store', { body })` no
  longer gets a 403 from the CSRF middleware that ships enabled by default.

  The copy happens only when the request targets the page's own origin — the
  cookie belongs to that origin, and sending it to a third-party `baseUrl`
  would disclose the page's CSRF token. A cross-origin client, or one talking
  to a server configured with `csrf({ cookie: false })`, supplies its own
  `X-XSRF-TOKEN` header; caller-supplied `X-XSRF-TOKEN` / `X-CSRF-TOKEN`
  headers are left untouched whatever their casing. The cookie is read through
  `globalThis`, so the generated module stays import-safe during SSR.

  Requests also carry an explicit `credentials: 'same-origin'` — the fetch
  default, now overridable through the new `credentials` option.

- 5c91e8e: Append a compact Guren API signature digest to the `guren context` project map
  so coding agents see the exact ORM, controller, and testing signatures at
  session start — before their first edit attaches the glob-scoped rule files.
  The digest rides on every markdown rendering of the map: the agent harness's
  SessionStart hook and the markdown format of the `guren_get_context` MCP tool.
  Installed apps pick it up with a CLI upgrade alone.
- e2c82da: Type the seeder context against the app's own database dialect

  `SeederContext.db` was hard-typed as `PostgresJsDatabase`, so every seeder was
  typed against PostgreSQL no matter which database the app configured. On MySQL
  and SQLite that made the seeder reject its own `db/schema.ts` — `db.insert()`
  does not accept a `mysqlTable`/`sqliteTable`, and `.onDuplicateKeyUpdate()` is
  not a method on the PostgreSQL insert builder at all. The runtime was always
  fine: the callback receives the real database.

  It was invisible in the default scaffold because `db/` was outside the app's
  `tsconfig.json` `include`, but not everywhere — the API-only template already
  typechecks `db/`, so `guren add auth` on a `--db mysql` API app failed
  `bun run typecheck` on the seeder it had just generated.

  `SeederContext` and `SeederHandler` are now generic over the database, with the
  same `PostgresJsDatabase` default as before, so existing seeders keep compiling.
  `PostgresSeederContext`, `MySqlSeederContext`, `SqliteSeederContext`, and
  `AwsDataApiSeederContext` are exported for the other drivers that seed (D1 does
  not — its `seedDatabase()` throws), and scaffolded apps re-export the one they
  configured from `config/database.ts` as `AppSeederContext`:

  ```ts
  import { defineSeeder } from "@guren/core";
  import type { AppSeederContext } from "../../config/database.js";

  export default defineSeeder(async ({ db }: AppSeederContext) => {
    /* ... */
  });
  ```

  `guren add auth` and `make:seeder` now annotate what they generate, and `db/`
  joined the default template's `tsconfig.json` `include` so the generated
  seeders and schema are actually typechecked. `runSeeders()` and `loadSeeders()`
  accept any dialect's database, which drops the casts the MySQL, SQLite, and
  Aurora Data API drivers needed.

- 22f2526: Remove the `blog` blueprint and guard against unpublishable template layers

  `--blueprint blog` never worked from a published `create-guren-app`. Its overlay
  layer resolved to `examples/blog`, which lives outside the package and is not
  covered by the `files` field, so from npm the command failed with a raw ENOENT
  inside `cp` after already copying the base template — leaving a half-scaffolded
  directory behind. `--help` advertised the blueprint the whole time.

  The blueprint was also broken independently of packaging: its hand-maintained
  copy of the blog schema had drifted from the columns its controllers used, and
  it pinned `@inertiajs/core` to a major version behind the `@inertiajs/react` the
  template installs, so a generated app did not typecheck even inside the
  monorepo. Restoring it means shipping a curated template under `templates/` with
  smoke coverage, which is tracked separately; advertising it meanwhile was worse
  than removing it. `--blueprint blog` now reports the blueprints that do exist.

  Template layers are now named rather than pathed, so a layer outside the
  published `templates/` directory is a type error instead of something a test has
  to catch. `scaffoldAppBlueprint()` also verifies each template exists before it
  copies anything, so a corrupted install reports which blueprint and directory are
  missing instead of an ENOENT, rather than failing part-way through the copy.

- Check the table a model actually binds, not one guessed from its class name

  `guren check`'s model-schema result derived a table name from the model class
  (`Post` → `posts`) and asserted that string appeared somewhere in the schema
  file's raw text. That reported two kinds of nonsense: a model binding the
  wrong identifier passed as long as the guessed name occurred anywhere in the
  schema — a column name or a comment was enough — and any model not named
  after its table (`Post` bound to `blog_posts`, `User` bound to `accounts`)
  warned even though it was correct.

  The check now resolves the identifier the model actually binds —
  `defineModel(x)`, `static table = x`, or either reached through a mixin like
  `SoftDeletes(defineModel(x))` — and matches it against the tables the
  project's schema declares, following an aliased import
  (`import { posts as postTable }`) back to the schema's exported name first.
  This is the same model-to-table join `guren context <Entity>` and `guren
audit` already use.

  A model whose binding cannot be read, or a schema that declares no readable
  tables, is skipped rather than warned on — neither is evidence of a problem.

  Still informational: this result is a `warn` in the core suite and does not
  set the exit code.

- 02eb9cd: Keep `--db mysql` scaffolds on the MySQL dialect end to end

  `create-guren-app --db mysql` generated a `db/schema.ts` that imported
  `mysqlTable, int, varchar, timestamp` from `@guren/orm/drizzle`. That subpath
  re-exports the PostgreSQL column builders under the unqualified names, so the
  MySQL `users` table was built out of a pg `timestamp`. Nothing reported it:
  drizzle-kit still emitted the same MySQL DDL and the app still typechecked.

  It did leak further, though. `guren add auth` and `add resource` merge new
  columns into the schema's `drizzle-orm/mysql-core` import and skip any name
  already visible in some import line — so with a pg `timestamp` in scope, every
  later date column silently stayed on the wrong dialect too. The scaffold now
  imports from `drizzle-orm/mysql-core`, matching what the patchers emit and what
  the SQLite scaffold already did.

  The demo-user seeder `guren add auth` writes is now dialect-aware. It used
  `.onConflictDoNothing()` unconditionally, which does not exist on MySQL's query
  builder — `db:seed` threw `onConflictDoNothing is not a function` on every MySQL
  app. MySQL now gets the equivalent `.onDuplicateKeyUpdate()` form.

- 396194d: Use one pluralization rule across scaffolding and `guren check`

  `guren add resource Category` wrote `export const categories` into
  `db/schema.ts` but generated `import { categorys } from '../../db/schema.js'`
  in `app/Models/Category.ts` — the model did not compile. `guren check` then
  looked for a table named `categorys` and warned that the table it had just
  written was missing. Any entity ending in consonant + `y`, or in
  `s`/`x`/`z`/`ch`/`sh`, hit this: `Category`, `Box`, `Match`, `Dish`.

  The three sites derived the name independently. `make:feature` and the
  `resource` blueprint carried byte-identical copies of one rule (`-ies` / `-es` /
  `-s`); `make:model` and `check` used a separate `+ 's'`. They now share
  `collectionName()` in `packages/cli/src/inflect.ts`, and the schema writer and
  `check` share one `tableNameFor()` so the table name has a single derivation
  rather than two that happen to agree.

  `check`'s lookup was also wrong for every multi-word model regardless of
  plural form — `UserProfile` resolved to `userprofiles` while the table is
  `user_profiles`, so it warned on models that were fine.

  `make:route` was a fourth rule again — it stripped one trailing `s` unless the
  name ended in `ss`, so `make:route categories` scaffolded a `CategorieController`
  that `make:feature Category` never generates. It now singularizes the same way.

  Names that reach a database identifier tolerate already-plural input, so
  `make:model News` keeps importing `news` rather than `newses`. Route paths,
  page directories, and generated type names pluralize directly and are
  unchanged — a lone trailing `s` cannot be read reliably (`News` and `Status`
  are structurally identical), so only the names that have to agree across files
  pay for that tolerance.

  `guren check`'s model-schema result stays informational (a `warn`, and it does
  not set the exit code). It still infers the table name rather than reading what
  the model binds, so an app whose table does not follow the scaffolder's
  convention can see this warning either way — the name in the message is now the
  one the scaffolder would have written.

- 559cc79: Render route `body` types as the request shape, not the parsed one

  `ApiRoutes[...]['body']` is consumed as the wire type — generated pages hand it
  to `useForm`, and `createApiClient()` callers build request payloads from it —
  but codegen emitted the schema's post-parse type. Those differ for every
  coercing schema, and `z.coerce.date()` made the difference fatal: the body was
  typed `Date` while a browser can only send an ISO string, so a `make:feature`
  scaffold with a date field did not type-check at all.

  `body` now renders the input side, where a coerced date is a `string` and a
  coerced number is `number | string`. `response` still renders the parsed side,
  and `guren context` keeps showing params/query as the controller receives them.
  A `.pipe()` now resolves both sides independently; `.transform()` continues to
  report its input type, since a transform's output is a function with no
  recoverable type.

  Field _presence_ follows the same split, which it previously did not: a
  `.default()`, `.prefault()` or `.catch()` field may be omitted from a request
  but is always there once parsed, so it is optional in `body` and required in
  `response`. `.readonly()`, `.brand()` and `.nonoptional()` are now understood
  too — the first two previously made an optional field look required.

  **Regenerating may surface new type errors in app code**, and they are pointing
  at something real. A form field previously typed `Date` was already sending a
  string over the wire; one typed `number` may receive `"3"` from an input. Widen
  the local type, or narrow the schema if the route genuinely does not coerce.

  Fixed alongside, all of which blocked the same scaffold from compiling:

  - `z.array()` threw on Zod 4 and took `guren codegen` down with it, for any
    route whose body or output schema contained an array.
  - Zod 3's `ZodPipeline` was not recognized at all, so `z.string().pipe(...)`
    rendered as `unknown` on apps still pinned to Zod 3.
  - `RouteBody<>` constrained its registry to a type with an index signature,
    which the generated `ApiRoutes` interface can never satisfy — the type could
    not be used with the one registry it exists for. The constraint is gone, and
    generated form pages now use `RouteBody<ApiRoutes, 'posts.store'>` in place of
    indexing `ApiRoutes` directly.
  - A scaffolded `json` field validated with `z.record(z.unknown())`, which needs
    an explicit key type on Zod 4 and produces a value Inertia's `FormDataType`
    rejects. It is now `z.record(z.string(), z.any())`, edited through a textarea
    that tolerates mid-edit JSON while flagging it, and rendered with
    `JSON.stringify` instead of being passed to React as an object. A json column
    is also no longer used as the Index page's heading, where React refused to
    render it. Scaffolding a json field now emits a `useState` flag on the form
    pages, so a parse failure is visible rather than silently submitting the last
    value that parsed. Apps that customized this validator keep their own version;
    only newly scaffolded features change.
  - A scaffolded `date` field cast its column straight to `string` in the
    resource, and fed a full ISO timestamp to `<input type="date">`, which renders
    nothing for anything longer than `YYYY-MM-DD`. The resource now normalizes
    through `new Date(...)`, so it survives SQLite handing back a string where
    Postgres hands back a `Date`.
  - The scaffolded Edit page named its submit event `event`, shadowing the record
    prop for any entity whose variable name is also `event`.

  Two known limits, both deliberate:

  - Coerced types are rendered narrower than Zod would actually accept.
    `z.coerce.number()` also takes a `boolean` and `z.coerce.boolean()` takes
    anything at all, but a generated `body` is a type callers must _satisfy_, so
    it stays JSON-native and usable — a bare `boolean` is what drives a
    checkbox's `checked`. Widen the schema if a route really means "anything".
  - `RouteBody<>` returns `Record<string, unknown>` for a registry entry with no
    `body`, including a malformed one. Constraining the registry is not an option:
    a generated `interface` can never satisfy an index signature, which is the
    bug being fixed here.

- 460e0e2: refactor: share the Zod v3/v4 compatibility primitives between the two schema walkers

  `@guren/cli`'s TypeScript-type renderer and `@guren/openapi`'s schema-object
  renderer each carried their own copy of the knowledge needed to read a Zod
  schema without caring which major produced it: type-name lookup, the `Zod`
  prefix normalization, wrapper unwrapping, pipe-side selection, object-shape
  reading, and enum/literal value extraction. Knowledge added to one never
  reached the other — a Zod 4 array keeps its element in `_def.element` while
  `_def.type` holds the string `'array'`, and reading them in the wrong order
  silently dropped the element type. That single bug had to be found and fixed
  twice, months apart, once per package.

  Those primitives now live in `@guren/core/internal/zod-compat`, a deep-import
  internal module in the same vein as `internal/deploy-build`. Both walkers read
  from it, so a version quirk learned once is known in both places.

  The set of type names that carry exactly one nested schema moves too, as
  `SINGLE_CHILD_WRAPPERS` plus the two partitions each walker needs. The walkers
  had looked like they disagreed here — one held a five-name set, the other a
  twelve-name one — but the CLI simply handled the other seven as explicit
  `switch` cases. They differ in how they partition the vocabulary, not in what
  is in it, so the membership is now stated once.

  The type switches themselves stay where they are: one produces TypeScript type
  strings, the other OpenAPI schema objects. Their leaf vocabularies have
  legitimately diverged (the CLI renders `void`/`any`/`never`, which OpenAPI
  cannot express), and that is a rendering decision rather than version
  knowledge.

  Both `isOptional`s also stay with their callers, but not because each is right
  for its own purpose — the CLI reads one side of a `.pipe()` and the OpenAPI
  walker requires both, and each can be fooled by a pipeline the other handles.
  Deciding omissibility correctly means simulating a parse, which is a separate
  piece of work; the two approximations are now labelled as such where they live.

  Three incidental hardenings come along for the ride. The CLI's inner-schema
  lookup now skips non-object candidates instead of taking the first non-nullish
  one; a nested node with no readable type name renders as `unknown` rather than
  throwing; and two degenerate schemas that used to emit invalid TypeScript now
  render correctly — an empty `z.enum([])` as `never` instead of an empty string,
  and `z.literal(undefined)` as `undefined` rather than being dropped by
  `JSON.stringify`.

- d9165df: Generate the templates' drizzle pins from `packages/orm`, by the rule `guren upgrade` already owns

  `scripts/sync-template-deps.ts` kept the templates' `@guren/*` ranges pointed at
  the workspace versions, but it filtered on `@guren/`, so `drizzle-orm` and
  `drizzle-kit` in `packages/create-app/templates/*/package.json` were still
  matched to `packages/orm/package.json` by hand. That pairing is exactly what the
  `@guren/*` sync exists to prevent: `@guren/orm` names an _exact_ `drizzle-orm`
  version under `dependencies`, so a template pinning a different one scaffolds an
  app with a second nested copy — the app builds its table descriptors against one
  copy while the adapter runs on the other.

  The rule now lives in one place, `packages/cli/src/drizzle-pins.ts`, and takes a
  manifest plus `@guren/orm`'s own manifest. `guren upgrade` passes the published
  one for the tag it is upgrading to, exactly as before; the sync passes
  `packages/orm/package.json` and applies the result to every template. Nothing
  about the upgrade path changes — the planner returns the rewrites instead of
  performing them, so `--check` can report the same verdict it would write.

  Refusals are part of that verdict, not narration. Everything the rule declines to
  rewrite comes back with a reason, because a caller reading only the changes would
  take "there is drift here I will not touch" for "aligned" — which is how a
  template pinned at `workspace:*` used to leave the CI gate reporting a match.
  `guren upgrade` prints all of them and moves on, since the app manifest is the
  user's to edit; the sync fails on the two a maintainer can fix in this repository
  (a specifier naming a location, and a `packages/orm` that stopped pinning one
  exact version), and tolerates the two about npm rather than this checkout.

  `drizzle-kit` stays the one version a human still picks when the pair diverges:
  it is not a dependency of `@guren/orm`, only of apps and templates, and the two
  packages have never shared numbers on their stable lines. Both callers check the
  companion release exists before writing it, and say what they left alone when it
  does not:

  ```
  packages/create-app/templates/default/package.json: drizzle-kit@1.0.0-rc.4-de6c356
  does not exist on npm — leaving devDependencies.drizzle-kit at "1.0.0-rc.4". Pick
  the drizzle-kit release matching drizzle-orm 1.0.0-rc.4-de6c356 yourself.
  ```

  `audit:template-deps` and `sync:template-deps` share that lookup, so anything the
  CI gate reports as drift the sync can actually fix. An aligned manifest
  short-circuits before any request, which is the steady state CI runs in — the
  gate stays offline until a pin actually moves. When it does move and npm cannot
  answer, that is a refusal too, not a crash: an npm outage says so and leaves the
  companion alone rather than failing a PR that touched nothing related.

- Updated dependencies [fe0c13d]
- Updated dependencies [63fd323]
- Updated dependencies [fe0c13d]
- Updated dependencies [e2c82da]
- Updated dependencies [d7e80fe]
- Updated dependencies [df90e04]
- Updated dependencies [460e0e2]
- Updated dependencies [cda337b]
- Updated dependencies [1bccf80]
  - @guren/core@1.5.0
  - @guren/orm@2.0.0

## 1.6.0

### Minor Changes

- 27137f9: Console commands are wired up automatically, and `guren check` reports the ones that are not.

  `make:command` wrote a class and printed the registration step for the user to
  perform by hand. Forgetting it left dead code with no signal — the same bug the
  console entrypoint was added to fix, recurring once per generated command.

  `make:command` now performs that wiring: a project-level command is imported
  and appended to `kernel.registerMany([...])` in `src/console.ts`, and
  `bunx guren check` warns about any command class a console entrypoint never
  uses outside its imports.

  `defineModule()` gains a `commands` field alongside `routes` and `providers`,
  so a module's commands reach the root kernel through its public surface:

  ```ts
  // modules/billing/index.ts — make:command --module billing writes this
  export const billingModule = defineModule({
    name: "billing",
    commands: [InvoiceCommand],
  });

  // src/console.ts — add once per module
  kernel.registerMany(billingModule.commands);
  ```

  Previously the only route was re-exporting the command from the module's
  `index.ts`, because importing it directly from `src/console.ts` reaches into
  module internals and fails `guren check --arch`.

  `guren context` now lists console commands, which were invisible to it before.

- 4e8ccc2: Add `@guren/plugin-lambda`: first-class AWS Lambda deployment tooling.

  `guren plugin @guren/plugin-lambda` registers `lambdaPlugin()` and scaffolds
  `src/lambda.ts` (the module whose exports become Lambda handlers). The plugin
  contributes a `lambda:build` command that assembles a `.lambda/` directory:
  a self-contained ESM bundle for the Node.js runtime with
  `process.env.NODE_ENV` pinned to `"production"`, the SSR bundle plus Drizzle
  migrations alongside it, static assets staged for S3, and an
  `env.json` describing the function environment. Dev-only modules
  (`bun:sqlite`, `vite`, the MCP endpoint's generators) are replaced with
  throwing stubs so the bundle neither ships dev tooling nor fails to import on
  Lambda.

  `import.meta.url` is pinned so the framework's
  `new URL('../db/migrations', import.meta.url)` convention keeps resolving
  against the function root. Bundling collapses every module onto the output
  file's own URL (`file:///var/task/handler.js`), which would otherwise point
  that expression one directory too high and silently skip
  `configureOrm()`/`seedDatabase()` at boot.

### Patch Changes

- a7aec95: Add `createAwsDataApiDatabase()` for Aurora Serverless v2 via the RDS Data API.

  The factory mirrors the other database factories (`getDatabase`, `migrateDatabase`,
  `configureOrm`, `seedDatabase`, `resetDatabase`, `migrationStatus`) on top of
  `drizzle-orm/aws-data-api/pg`. The Data API is HTTP-based, so Lambda apps get a
  Postgres-compatible connection without a connection pool, RDS Proxy, or VPC
  placement. Connection settings resolve from options or the `DATABASE_NAME`,
  `DATABASE_RESOURCE_ARN`, and `DATABASE_SECRET_ARN` environment variables;
  `@aws-sdk/client-rds-data` is an optional peer dependency. Unlike the other
  factories, `getDatabase()` does not run pending migrations automatically —
  on Lambda that check costs serialized Data API round trips on every cold
  start. Run migrations out of band, or opt back in with `migrateOnStart: true`.

- 0dabfaa: fix: `guren check` and `doctor --next` no longer claim a controller is untested when it is only named differently

  Controller-test detection matches filenames — `<Name>Controller.test.ts` beside
  the controller or under `tests/`, the layouts `make:test` scaffolds. It reported
  a miss as `No test file found for TaskController.`, an assertion about coverage
  that the check cannot make.

  An app that groups tests by feature hits this on every controller. Worse,
  `doctor --next` promoted each miss to a numbered next step with a `make:test`
  command — on a real app that was 10 of 21 steps, every one of them proposing to
  duplicate coverage that already existed.

  Detection is unchanged; what it says about itself is not. Both reporting sites now
  share one sentence, `describeControllerTestMiss`, which names the miss as a naming
  one, lists the paths probed, and says detection is by filename only. `doctor
--next` retitles the step from `Add tests for X` to `Confirm test coverage for X`,
  and both the check's suggestion and the step's description ask for that
  confirmation first — the structured `title`, `command`, and `suggestion` fields
  are what agents and the MCP surface act on, so cautious prose alone would not have
  changed the outcome.

  Detection was left alone deliberately. The documented way to test a controller is
  to boot the app and drive its routes through `TestApp`, and such a test
  references neither the controller class nor its file — so no amount of parsing
  the test would find the link, and guessing from filename shape (`tasks.test.ts`
  → `TaskController`) would silence real gaps to hide this one. The bound is now
  recorded on `controllerTestCandidates` so callers keep phrasing results as
  "no test named after this controller". Note the same bound in the other
  direction: a `TaskController.test.ts` that never mentions the class still counts,
  because only the filename is ever examined.

  `guren context <Entity>` has its own filename matcher with the same blind spot;
  that one is untouched here.

- d857bd8: A failing `guren` command now reports its error once instead of twice.

  citty's `runMain()` logs a thrown error twice — once with its stack, once as a
  bare message — and then exits the process itself, so the CLI's own error
  handler never ran. The root command is now wired through a local wrapper that
  keeps `--help`, `-h`, `--version`, unknown-command usage, and plugin
  subcommand proxying intact while owning the error path.

  A command name inherited from `Object.prototype` is also rejected properly
  now. `guren valueOf` used to fail with a raw internal `TypeError`, and
  `guren toString` took a different path than any other unknown name.

- c8f89d7: Console commands generated by `make:command` are now runnable.

  `make:command` wrote a class to `app/Console/Commands` that nothing ever
  registered — no template, example, or bootstrap built a `ConsoleKernel`, so the
  generated file was dead code unless the user hand-wired a kernel with no
  documentation describing how.

  Scaffolded apps now ship `src/console.ts`, which exports a `ConsoleKernel` as
  `kernel` (the name the serverless recipes already import), plus a
  `bin/console.ts` runner exposed as the `console` package script. `make:command`
  prints the import and `kernel.registerMany()` line needed to wire its output in.

  Registration stays explicit rather than globbing `app/Console/Commands`, so a
  bundled deployment resolves the same commands as a local checkout.

  The new [console commands guide](https://guren.dev/docs/guides/console) covers
  signatures, output and prompt helpers, testing a kernel with `BufferedOutput`,
  and running commands on a server or on Lambda.

- 473ac6c: fix: `guren doctor` stops printing repair instructions for checks that passed

  Five rules build a single check with a ternary status and hand the same options
  bag to both branches, so a passing check still carried the `fix` and `manualFix`
  text describing how to repair it. The report printed that text regardless of
  status, and because `fix` and `manualFix` restate each other, each passing check
  produced two extra lines — identical ones for the generated-manifest and
  path-alias rules:

  ```
  ✔ [ok] .guren/routes.gen.ts: Generated manifest present at .guren/routes.gen.ts.
  ℹ        Fix: Run guren codegen --force to regenerate .guren/routes.gen.ts.
  ℹ        Manual: Run guren codegen --force to regenerate .guren/routes.gen.ts.
  ```

  On a healthy app that turned a clean report into a wall of instructions for
  problems it does not have.

  The renderer now skips remediation for passing checks, and prints `Manual:` only
  when it says something `Fix:` does not — the duplicate goes, the addition stays.
  A few rules genuinely differ there: the tsconfig parse error needs the file
  repaired _and_ `.guren/**/*` added, and a missing Bun cannot be fixed by
  `bun upgrade`, only by the install URL `manualFix` carries. The `Autofix` line
  now says which command applies it, phrased as information rather than an
  instruction: `guren upgrade` also realigns every `@guren/*` dependency, which is
  more than someone chasing a single check asked for, and `guren doctor` has no
  `--fix` of its own.

  The fix is in `createCheck` rather than the report: a passing check now carries
  no remediation at all, whatever the caller passed. `guren doctor --json` had the
  same defect — on a healthy app it reported `fix: "Run guren codegen --force…"`
  for nine manifests that were present — and enforcing the invariant once covers
  the report, the JSON, and anything added later. The field stays present and
  nullable and `version: 1` is unchanged, so the JSON shape is the same; only
  wrong data disappears from it. `guren upgrade`'s autofix path and manual-step
  collection already filtered by status, so they are unaffected.

  Left as follow-up: `fix` and `manualFix` are not really two concepts. Three
  consumers treat them three ways — the report prints both, `--json` emits both
  raw, and `guren upgrade` reads `manualFix ?? fix`. The genuine case is narrow
  ("the suggested command cannot run"), and naming it that way would be clearer
  than a second general field, but it touches the JSON surface.
  `renderDoctorReport` had no test coverage; it now has cases for each branch.

  Writing those tests surfaced why it had none: two test files replace the
  `consola` module with a hand-listed stub, and `mock.module()` is not undone
  between files in Bun's shared process, so every file loaded after them saw a
  `consola` without `box` — which is the first call `renderDoctorReport` makes.
  Both stubs now inherit from the real instance and shadow only the methods that
  print, so the surface cannot drift out from under an unrelated test again.

- f365707: The Lambda console handler now dispatches the app's own console kernel.

  The scaffolded `src/lambda.ts` built a second `ConsoleKernel` inline and
  registered a single `db:migrate` command on it. An app therefore had two
  kernels with different command sets: register five commands in `src/console.ts`,
  uncomment the Lambda console export, and the deployed function still knew only
  `db:migrate` — with nothing to warn you.

  The scaffold now imports `kernel` from `src/console.ts`, so every command
  reachable through `bun run console` is reachable on Lambda under the same name.
  The `db:migrate` recipe moved to the serverless guide, since needing it at all
  is specific to deploying where no CLI exists.

- 7d18f07: Name the real cause when a database command fails, and give container-backed apps `db:up`/`db:down`

  `db:migrate` against a database that is not reachable used to report `Failed to
run database migrations: Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"` —
  the migrator's own bookkeeping statement, not anything the user wrote. The
  driver's `ECONNREFUSED` lived on the error's `cause`, which was discarded. It now
  reports `cannot connect to the database at localhost:54322 (ECONNREFUSED). Is it
running and accepting connections?`, with the host and port only so the
  connection string's credentials stay out of the log. Genuine SQL failures now
  carry the driver's message alongside the query instead of the query alone.

  Three sibling commands had the same blind spot. `db:status` caught an unreachable
  server in the branch written for "the tracker table does not exist yet", so it
  reported every migration as pending and exited 0 — indistinguishable from a
  healthy database with nothing applied; it now fails with the connection error.
  `db:reset` rethrew the driver error untouched, and a message-less
  `AggregateError` printed as a bare `ERROR` line with nothing after it. `db:seed`
  reported the failing statement without the driver's explanation of why it failed.

  Scaffolding with PostgreSQL or MySQL also writes `db:up` and `db:down` scripts
  next to the generated `docker-compose.yml`, so starting the database is
  discoverable from `package.json`. The selected driver is no longer listed in both
  `dependencies` and `devDependencies`, which made `bun install` warn about a
  duplicate dependency on the first command a new project runs.

  The AI agent harness that `agent:init` installs is updated to match: its database
  skill pointed agents at a `db:logs` script that nothing scaffolds, and handed
  container commands to SQLite projects, which have no container.

- 3d67c4b: fix: a decorated class no longer makes a file invisible to `guren check`, `doctor`, `audit`, and codegen

  The CLI's Babel parsers did not enable any decorator plugin. A single
  `@Injectable`-style class therefore made the _whole file_ unparseable — and
  every caller treats an unparseable file as contributing nothing, silently.
  Concretely, in an app that uses decorators:

  - `check --arch` skipped the file, so a real module- or layer-boundary
    violation in it was never reported. The summary still said `no violations`.
  - `check --docs` fell back to the filename for the model's identity, so a doc
    whose `entities:` names the actual class was reported as pointing at a model
    that does not exist — a failure on a correct doc. (Its `@docs`-tag scan was
    never affected: that path already re-read the file directly.)
  - `doctor --next` emitted no "Implement `X.y()`" steps for the file.
  - `audit`, `context <Entity>`, `model:list`, `spec:generate`, and the `data`,
    `channels`, and page-props codegen all dropped the file the same way.

  Plugin selection now lives in one place, `parseSourceFile()`, shared by every
  call site that parses app-authored source.

  **Plugin choice is a retry, not a guess.** No single Babel plugin set parses
  everything TypeScript accepts, so picking one and baking it in is what made
  this class of bug possible in the first place:

  | source                             | `decorators` | `decorators-legacy` |
  | ---------------------------------- | ------------ | ------------------- |
  | `@Dec export class X {}`           | yes          | yes                 |
  | `export @Dec class X {}`           | yes          | no                  |
  | `constructor(@inject() private x)` | no           | yes                 |

  The same is true of JSX in the other direction: `<Type>value` cast syntax
  parses only _without_ the `jsx` plugin, a JSX element only _with_ it. So the
  file extension now _orders_ the attempts instead of deciding them, and a file
  counts as unparseable only once every dialect has rejected it. Parameter
  decorators (tsyringe, InversifyJS, `experimentalDecorators: true`) and `.js`
  React components both parse now; previously each was silently dropped by
  whichever rule guessed wrong.

  **Skipped files are now reported — for the suites that share the cache.**
  Making more files parse does not fix the underlying hazard, which is that a
  checker skipping a file it could not read is indistinguishable from one that
  found nothing wrong. `guren check` now ends with a `scan-coverage` warning
  naming files that some checker needed and couldn't get: the core suite
  (empty-method scan, Inertia page refs), `--arch`, and `--docs`' `@docs`-tag
  scan. `guren doctor`'s deploy checks already did this; this brings `check` in
  line for those suites.

  Not yet covered: `--spec`'s controller scan and `--docs`' model-identity
  lookup (which falls back to filename, `parseModelFile`) parse independently of
  this cache, so a file failing there produces no `scan-coverage` entry — a
  known gap, not silently claimed as fixed.

  Two related fixes fell out of centralizing it:

  - `channels` codegen parsed **every** extension with the `jsx` plugin,
    including `.ts`, so a channel provider using `<Type>value` contributed no
    channels at all.
  - `ParseCache` could not tell callers _why_ a file produced no AST. It now
    returns `parsed` / `unparsed` / `unreadable` and keeps the source of a file
    the parser rejected, so the regex-only scans in `check` and `docs-check` stop
    re-reading files behind the cache.

  `errorRecovery` remains opt-in per call (audit's model-serialization scan wants
  a partial AST; every other caller uses "did not parse" as the signal to skip a
  file) and is never used by the cache, which is keyed by path alone.

  Legacy decorators are tried before standard ones: the two Babel plugins can't
  both be enabled at once, and parameter decorators — the DI-flavoured shape this
  fix exists to cover — parse only under the legacy dialect, so trying it first
  makes that common case cost one parse attempt instead of two. One combination
  remains genuinely unparseable under either order — a single file mixing
  `export @Dec class X` with a legacy parameter decorator — because no Babel
  plugin set accepts both halves at once; that's now a documented, tested
  limitation rather than a silent gap.

  `scan-coverage` no longer misreports a file as skipped when a caller only
  needed its source text and got it (the `@docs`-tag scan, Inertia page refs):
  only a caller that genuinely needed an AST and didn't get one — or a file that
  couldn't be read at all — counts. Also reused `extractClassDeclaration` in
  `check.ts`'s and `doctor.ts`'s empty-method scans (previously duplicated
  two-branch inline logic that, unlike the shared helper, didn't match a bare,
  non-exported class) and extracted the "first 3, then `and N more`" truncation
  `check.ts` and `deploy-runtime.ts` both needed into a shared helper.

- aa091f7: Add the `GurenLambdaApp` CDK construct under `@guren/plugin-lambda/cdk`.

  One construct provisions the full serverless topology for a Guren app: an
  HTTP API in front of the `http` handler, an SQS queue + worker with a
  dead-letter queue and partial batch failures, an EventBridge rule for the
  scheduler, a console function for CLI commands, CloudFront + S3 serving
  the staged assets (including per-file behaviors for root-level public files),
  and a `dataApi` option that wires the DATABASE\_\* environment and IAM grants
  for Aurora's RDS Data API onto every function. `aws-cdk-lib` and
  `constructs` are optional peer dependencies. The `guren deploy` error message
  now points AWS Lambda users at the plugin.

- 704d407: fix: `guren upgrade` aligns `drizzle-orm` and `drizzle-kit` with what `@guren/orm` depends on

  `@guren/orm` names an exact `drizzle-orm` version under `dependencies`, not a
  range. Upgrading only the `@guren/*` entries therefore left apps pinning a
  different one with two copies installed:

  ```
  node_modules/drizzle-orm                         -> 1.0.0-rc.1   (the app's pin)
  node_modules/@guren/orm/node_modules/drizzle-orm -> 1.0.0-rc.4   (what the ORM brings)
  ```

  The app builds its table descriptors against one copy while the adapter runs on
  the other — the same split-state hazard the duplicate-`@guren/orm` warning
  exists for, and `guren upgrade` was the step that introduced it. `CLAUDE.md`
  already tells contributors to keep these versions aligned; nothing enforced it
  for apps.

  The command now reads the `drizzle-orm` version the target `@guren/orm` depends
  on straight from its registry metadata and writes that, exactly, to both
  `drizzle-orm` and `drizzle-kit`. It only rewrites entries that already exist,
  never adds one, and stands down rather than guessing when:

  - the entry names a location instead of a release (`workspace:`, `file:`,
    `catalog:`, a git URL) — usually a local drizzle build being developed
    against, which a registry release would silently replace;
  - the field is `peerDependencies` or `optionalDependencies` — a peer range is a
    compatibility window a library publishes, not an installed copy to dedupe, and
    narrowing it to one exact version shrinks what that library claims to support;
  - `@guren/orm` depends on a range rather than one exact version — deduping only
    works when there is a single version to converge on;
  - the version was never published for `drizzle-kit`.

  That last one matters because `drizzle-kit` is matched by convention, not from
  metadata: it is not a dependency of `@guren/orm`, so the registry says nothing
  about it, and the two packages have not always shared a release line. Writing a
  `drizzle-kit` version that does not exist would break the next install, so its
  existence is checked first and the entry is left alone with a warning otherwise.

  The lookups read one published version's manifest
  (`registry.npmjs.org/<name>/<version-or-tag>`) rather than the package's full
  document: `@guren/orm/latest` is 2 KB and carries the version _and_ its
  dependencies in a single request, where the abbreviated packument is 28 KB — and
  `drizzle-kit`'s is 1.2 MB, which is what checking one version used to cost. That
  adds one request when the pins already agree and two when they have drifted; a
  package appearing in both `dependencies` and `devDependencies` is still asked
  about once. `--tag canary` returns before any of it, so that mode stays
  offline.

- 5c3ba53: fix: `guren upgrade` defaults to the `latest` dist-tag and refuses to downgrade silently

  The default was `rc`, a tag still pointing at the pre-1.0 release candidates it
  was cut for. Running `guren upgrade` with no arguments on a released app
  rewrote every `@guren/*` pin backwards across the 1.0 boundary — and reported
  it as `✔ Version compatible (1.0.0 -> rc)`, because the compatibility line
  printed the tag name instead of the version it resolves to. The runtime warning
  for duplicate `@guren/orm` copies names this command as its remedy, so the path
  most likely to be taken by someone fixing a version mismatch was the one that
  introduced a bigger one.

  Three changes:

  - The default tag is now `latest`, exported as `DEFAULT_UPGRADE_TAG` so the CLI
    flag description, the programmatic default, and `upgradeCanary()` cannot drift
    apart. `--tag rc` and `--canary` still work.
  - `versionCompatibility.targetVersion` now carries the version the tag resolved
    to, and a new `downgrade` field is set when that version is older than what
    the app already pins. The CLI prints it as a warning under a `Downgrade`
    heading rather than a success line. An explicit `--tag` is still honoured —
    the point is that it is no longer silent. For any tag other than `canary`,
    codemods now receive that resolved version instead of the tag string, which no
    codemod range could ever match; `--canary` keeps pinning the floating tag, so
    it still passes the literal `canary` through.
  - A registry lookup that throws now degrades to "could not resolve" instead of
    taking the command down. The lookup is memoized, and one caller wraps it in
    `.catch` while the other does not, so a cached rejection was handled once and
    rethrown the second time — an unreachable registry aborted the whole upgrade.
    An unresolved tag is also no longer reported as compatible, and codemods are
    skipped for it, since a tag name matches no codemod range.
  - `compareVersions` handles prereleases. `'1.0.0-rc.4'.split('.')` yielded
    `[1, 0, NaN, 4]`, and a NaN difference is neither greater nor less than zero,
    so every comparison against a `1.0.0-rc.N` version answered "unordered" —
    which reads as "equal" to callers testing for `< 0`. Guren shipped its whole
    1.0 line in that shape, so this covered exactly the versions the upgrade path
    compares. It now delegates to `Bun.semver.order`, the comparator this package
    already uses for plugin compatibility ranges, behind a guard that returns NaN
    for anything that is not one exact version — including a partial pin like
    `1.3`, which `Bun.semver` ranks _above_ `1.3.0`. `guren doctor` had a private
    copy of the old implementation for its Bun version floor, so a Bun prerelease
    such as `1.1.1-canary.3` was reported as below the minimum; it now shares the
    fixed one.

  `guren upgrade --check-only` needs the network now, since resolving the tag is
  what the check reports. Version lookups read the registry's `dist-tags`
  endpoint instead of the full packument (61 B rather than ~33 KB per package,
  which grew with every release), and every package resolves concurrently, so an
  unreachable registry costs one connect timeout rather than one per package.

  The downgrade check anchors on the first comparable `@guren/*` pin. Tags can
  resolve per-package, so this is a safety net over the common case of one release
  line across every entry rather than a guarantee for each individual rewrite.

- Updated dependencies [a7aec95]
- Updated dependencies [7d18f07]
- Updated dependencies [f448a0a]
- Updated dependencies [4b8ed69]
  - @guren/orm@1.3.0
  - @guren/core@1.4.0

## 1.5.0

### Minor Changes

- 5196935: Added application modules — a `modules/<name>/` directory convention for composing self-contained slices of an app instead of piling everything into one flat `app/`, `routes/`, and `db/schema.ts`. `defineModule()` (new in `@guren/server`, re-exported from `@guren/core`) declares a module's routes and providers; `Application` folds them into its provider list and route mounting at boot via the new `mountModuleRoutes()`.

  On the CLI side: `guren make:module <name>` scaffolds and auto-wires a module (`index.ts`, `routes.ts`, `db/schema.ts`, plus `src/app.ts`/`db/schema.ts` patching). Most `make:*` generators accept `--module <name>` to scaffold inside a module instead of the project root. `guren check`, `guren audit`, `guren context`, `model:list`, and `doctor` are all module-aware automatically, and once any `modules/` directory exists, `guren check` derives zero-config boundary rules that flag cross-module imports reaching past a module's public surface (`index.ts` or `db/schema.ts`) — no `guren.arch.ts` authoring required. `guren codegen`, `guren audit`, `openapi:generate`, and `guren route:list` all see routes registered inside a module's own `routes.ts`, not just the top-level `routes/web.ts`.

- 5196935: `guren check` now enforces architecture boundaries. Drop a `guren.arch.ts` file at the project root to define layers and disallowed cross-layer imports (or disallowed packages), and violations are reported alongside the existing route/controller/page checks. Two new flags support this for AI coding agents and large apps: `guren check --arch` runs only the architecture checks (a fast path for an edit hook), and `guren check --changed` restricts any check to files changed versus the merge base with `main`.
- c395b27: feat: doc–code linking (RFC 0004 Part 2)

  - `docs/` frontmatter convention: markdown under `docs/` (and
    `modules/*/docs/`) can declare `kind`, `status`, `entities`,
    `related` (paths or globs), and `last_reviewed`.
  - `guren context <Entity>` gains a **Linked docs** section, resolved
    from frontmatter `entities:` and code-side `@docs <path>` JSDoc tags
    on models and controllers.
  - `guren check --docs` validates the links deterministically: dangling
    `related` paths/globs and unknown `entities` fail; entities whose
    only docs are superseded warn; `--docs-ttl <days>` warns on stale
    `last_reviewed`. Content-activated — apps without the convention see
    zero results — and participates in `check --changed`. Doc-link
    results also appear in plain `guren check`, so agent-harness edit
    hooks surface dangling links when the files they govern change —
    intentional: that is exactly when the link should be fixed.
    `--arch --docs` together runs the union of both suites.
  - `make:adr "Title"` scaffolds numbered ADRs under `docs/adr/` with
    prefilled, linkable frontmatter (`--module` targets a module's docs).
    `--entity <Model>` prefills `entities:` with the canonical class name
    and `related:` with the entity's controller/resource/policy files; an
    entity that doesn't exist yet is prefilled as given, so ADR-first
    flows get a failing `check --docs` as the "implementation missing"
    signal.

- 0138070: feat: entity-centric context bundles (RFC 0004 Part 1)

  - `guren context <Entity>` joins everything the CLI knows about one model
    into a single markdown/JSON bundle: model metadata (table, columns,
    relationships, reverse references), routes with validation schemas,
    controller actions, Inertia pages with extracted Props, resource,
    policy, factories, seeders, and tests. Same-named models across
    modules are disambiguated with `--module` (`--module app` selects the
    application root), and every join is scoped to the selected location
    when the name is duplicated.
  - `guren context` (whole-project) now reports routes from the full
    `RouteDefinition` payload — the Routes table gains a Controller column
    and JSON output includes controller bindings and schema type strings.
  - `RouteDefinition` gains `bindings` (param name → bound model class
    name) so route model bindings are introspectable.
  - The MCP endpoint exposes the bundle as the `guren_entity_context` tool
    and the `guren://context/{entity}` resource template.

- 3d6b5d5: feat: teach scaffolds and the agent harness the docs/spec conventions

  - New apps ship with `docs/adr/0001-record-architecture-decisions.md`,
    a seed ADR explaining the frontmatter convention, `make:adr`, and the
    link checking `guren check` performs.
  - The agent harness gains `.claude/rules/docs-and-spec.md` (glob-scoped
    to docs, schema, models, controllers, routes, and pages): start
    entity work with `guren context <Entity>`, keep doc frontmatter
    current when moving files, regenerate `docs/spec/` views after
    structural changes. Existing apps receive the rule via
    `bunx guren agent:sync`. The harness `CLAUDE.md` (start-here block
    and MCP tool table, now covering `guren context <Entity>`,
    `spec:generate`, `make:adr`, and `guren_entity_context`) applies to
    new `agent:init` installs — `CLAUDE.md` is user-owned and never
    overwritten by sync.

- c9095a1: `guren make:auth --verify` now scaffolds an email verification flow (`VerifyEmailController`, a `VerifyEmail` page, an `emailVerifiedAt` users column, and an in-memory `EmailVerificationStore`). Registration sends a verification email and redirects to `/verify-email` instead of `/dashboard`, and the generated `/dashboard` route is guarded with `requireVerifiedEmail`. Also fixes `updateSchema()` corrupting a `users` table defined with Drizzle's three-argument form (e.g. `pgTable('users', {...}, (table) => [...])`) by inserting the new column next to the `rememberToken` field instead of attempting a whole-block replace.
- 8d1f495: `guren make:auth --oauth-only` scaffolds OAuth as an app's only sign-in method, completing RFC 0003 §4's passwordless requirement. `/login` becomes a provider-buttons page with no credential form and no `POST /login` route, and `LoginController` keeps only `show()` and `destroy()` (logout). Registration, password reset, `LoginValidator`, the login and profile password fields, and the demo `UsersSeeder` are all skipped — a seeded password could never be used to sign in, and hashing one is the per-request CPU cost the flag exists to avoid on metered runtimes like the Cloudflare Workers free tier.

  `--oauth-only` requires `--oauth` with at least one supported provider (honouring it without providers would scaffold an app with no way in, and ignoring it would scaffold the password login the flag opts out of), subsumes `--minimal`, and skips `--verify` with a warning since provider-supplied emails arrive already vouched for. Scaffolding the password variants is unchanged, byte for byte.

  Two consequences of removing the password surface are handled explicitly. The profile email is scaffolded read-only and dropped from `ProfileUpdateSchema`: with no verification flow in this mode, an editable email would let an account claim an address it never proved, and `OAuthController`'s collision check would then reject that address's real owner on their first sign-in. And because `make:auth` only ever writes the files it scaffolds, converting an existing password app with `--oauth-only --force` now reports the password files left on disk — notably `db/seeders/UsersSeeder.ts`, which `db:seed` finds without going through the route table.

- ac6e4ce: `guren make:auth --oauth <providers>` now scaffolds OAuth login buttons for a comma-separated list of providers (`github`, `google`, `discord`). It adds a `<provider>Id` column per provider to the `users` table, an `OAuthProvider` that registers each provider against the shared `OAuthManager` (only once its client ID, secret, and redirect URI are all set), and an `OAuthController` with `redirectToProvider`/`callback` actions — sharing file paths and DI wiring conventions with `guren add oauth`, but with a complete callback that links or creates the account and logs the user in instead of a stub. Unlike `--verify`, `--oauth` works with `--minimal`. Also generalizes `updateSchema()`'s column-injection logic so `--verify` and `--oauth` can add their columns together without duplicating the `users` table.
- 8beb966: `guren make:auth` now scaffolds a password reset flow (`ForgotPasswordController`, `ResetPasswordController`, a `config/mail.ts` defaulting to the `log` driver, and an in-memory `PasswordResetStore`) by default, alongside a fix for `addImport` corrupting multi-line leading import statements when wiring providers into `src/app.ts`. Pass `--minimal` to skip registration and password reset scaffolding.
- 6cfdb5c: `guren make:auth` now scaffolds a registration flow (`RegisterController`, `RegisterSchema` with password confirmation, and a `Register` page) by default, wired into `routes/auth.ts` and linked from the login page. Pass `--minimal` to reproduce the previous login-only scaffold.
- 0131222: `make:auth --oauth` now scaffolds truly passwordless OAuth accounts (RFC 0003 Part 3): OAuth-created users are stored without a password instead of hashing a synthetic random one — the model's hashing pipeline already skips absent passwords, and password login safely rejects accounts without a hash (timing-equalized). On CPU-metered runtimes (Cloudflare Workers free tier), this also removes the one scrypt hash per OAuth signup that would have blown the request budget.

  The scaffolded `users` table now leaves `passwordHash` nullable when `--oauth` is enabled, and adding `--oauth` to an existing password-auth app relaxes the existing `notNull` in `db/schema.ts` (run `db:make` to generate the migration; the relaxation is scoped to the `users` table and handles every dialect, including mysql's comma-carrying `varchar` options). Note the trade-off: because `--oauth` still scaffolds password login alongside, the relaxation is table-wide — password-registered rows lose the database-level NOT NULL guard (the scaffold prints this). Pass `--oauth-only` to drop password login entirely instead. The email-collision message is provider-agnostic now ("Sign in with the method you originally used").

- 52dbaaf: BREAKING (`@guren/plugin-vercel`): the provider export changed from the `GurenPluginVercelProvider` class to a `vercelPlugin(config?)` factory built on `definePlugin()`, aligning with `@guren/plugin-cloudflare` and the plugin contract's recommended shape. The config object is empty today and reserved so future fields never force another registration-shape change. Update registrations from `providers: [GurenPluginVercelProvider]` to `providers: [vercelPlugin()]`; `createVercelHandler` and `buildVercelOutput` are unchanged. The `gurenPlugin.provider` manifest field is dropped accordingly.

  `@guren/cli`: `guren plugin` now knows the official factory-shaped plugins (`@guren/plugin-vercel`, `@guren/plugin-cloudflare`) and auto-registers them as `providers: [vercelPlugin()]`-style call expressions in `src/app.ts` — previously factory plugins could only print a "register manually" hint.

- 6905725: feat: derived spec views with a drift gate (RFC 0004 Part 3)

  - `guren spec:generate` renders four deterministic markdown views into
    `docs/spec/`: `er.md` (Mermaid ER diagram from the Drizzle schema,
    edges from model relationships and explicit `.references()` FKs),
    `domain.md` (Mermaid class diagram of models grouped by module),
    `screens.md` (route → controller action → page → Props inventory),
    and `modules.md` (module context map with cross-module dependency
    edges). Output is byte-stable — stable sorts, no timestamps — so PR
    diffs show exactly what a code change did to the spec.
  - `guren check --spec` is the tbls-style drift gate: it regenerates the
    views in memory and fails (non-zero exit) when the committed files
    differ or are missing. Content-activated on `docs/spec/`; under
    `check --changed` it only regenerates when a spec-relevant file
    (schema, models, controllers, routes, pages, resources) changed.
  - The Drizzle schema parser is promoted to a shared `schema-parser.ts`
    (column types, nullability, primary keys, `.references()` targets);
    the audit's sensitive-column check and the entity context consume it.

### Patch Changes

- f7186c7: Fix a stray `@guren/server/redis` reference in `make:auth`'s password-reset/email-verification store comments — it should point at `@guren/core/redis`, the public subpath. Also fully adopt `make:auth`'s auth stack (registration, password reset, email verification, GitHub/Google OAuth) into `examples/blog`, replacing the login-only reference implementation.
- 6ec0cfe: fix: skip rewriting generated artifacts whose content is unchanged

  `guren codegen` wrote `.guren/pages.gen.ts`, `.guren/routes.gen.ts`,
  `.guren/data.gen.ts`, `.guren/channels.gen.ts`, `.guren/api-client.gen.ts`,
  and `types/generated/routes.d.ts` unconditionally, so every run bumped
  their mtimes even when the output was byte-identical. Since the Vite plugin
  regenerates on each save under `resources/js/pages/`,
  `app/Http/Resources/`, and `routes/web.ts`, a frontend-only edit churned
  files that backend code imports. The generators now compare the existing
  file first and skip the write when nothing changed; content that differs
  still goes through the usual `--force` guard.

  As a consequence, `guren routes:types` without `--force` no longer errors
  with "already exists. Use --force to overwrite." when the existing file is
  already byte-identical to what it would generate — identical content is not
  a clobber. Output that differs is still refused without `--force`.

- 7a128ed: Reload backend changes without restarting the dev server

  `dev:server` now runs `bun --hot bin/serve.ts` in both templates, so edits to
  controllers, routes, and models take effect on the next request instead of
  requiring a manual restart. In the default frontend template, adding a route
  re-runs codegen and reloads once more, then settles.

  Keep `@guren/cli` current before adding the flag to an existing project. The
  reload only settles because codegen leaves `.guren/*.gen.ts` untouched when the
  output is unchanged; older versions rewrote them on every run, and since your
  controllers import those files, each rewrite triggers the next reload.

  State held in the process does not survive a reload: the memory-backed session
  and cache stores are rebuilt empty, and module-level variables are
  reinitialized. External stores — Redis, the database — are unaffected.

  `guren doctor` now counts `dev:server` among the scripts an app is expected to
  have, so its autofix no longer adds a `dev` script that calls a missing one.

- 0b8ec64: Fixed `make:auth --oauth <providers>` scaffolding a profile form that let an account replace the email its identity provider had vouched for. Without `--verify` nothing in the generated app can re-prove a new address, so the account could end up asserting an email it had never owned — and the generated `OAuthController` would then turn that assertion into a rejection for the address's real owner on their first sign-in.

  `--oauth` without `--verify` now scaffolds the profile email read-only: the field is dropped from `ProfileUpdateSchema` and `ProfileController.update()` no longer reads one, so a hand-crafted request cannot carry an address either. `--oauth --verify`, and every scaffold without `--oauth`, keep the editable email field unchanged.

  This does not make an email address exclusive to whoever owns the mailbox. Registration still accepts any well-formed email and `users.email` is unique, so an account holding an address still blocks that address's first OAuth sign-in — the fix only stops a provider-vouched account from silently moving off the address it proved.

- f7186c7: Harden `make:auth` templates with fixes discovered while adopting the full auth stack in a real app:

  - Validators lowercase the email field, so mixed-case input round-trips correctly through login, password-reset, and email-verification lookups (the token helpers normalize to lowercase internally).
  - `/verify-email/confirm` is scaffolded as a public route — it validates the signed token itself, and gating it behind auth stranded users who opened the emailed link from another device or after their session expired.
  - `ProfileController.update()` clears `emailVerifiedAt` and re-sends the verification email when the address changes (with `--verify`), instead of letting an unproven replacement address inherit verified status.
  - `ForgotPasswordController` no longer awaits the reset-email send inline; the transport round-trip only happened for known accounts, so response timing could reveal which emails are registered.
  - `OAuthController` lowercases the provider email before matching and creating accounts.

- f7186c7: Fix `make:auth --verify --oauth <providers>`: newly created OAuth accounts are now marked email-verified at creation. Previously they were left unverified, and since `OAuthController` never sends a verification email, `requireVerifiedEmail` would strand every OAuth signup at `/verify-email` with no way to get past it. The OAuth provider already vouches for the address, so there's nothing to re-verify.
- 10a9bd1: Add `emailVerified` to `OAuthUserProfile`. Providers report whether they actually verified an address separately from the address itself — Google sends OIDC's `email_verified`, Discord sends `verified` — and until now that signal was only reachable through the untyped `profile.raw` bag. The field is tri-state on purpose: `true` (the provider asserts verified), `false` (it asserts not verified), `undefined` (no signal, so the app decides its own policy).

  Provider configs declare where to read it via `emailVerifiedKey`, so the shared mapper knows only OIDC's standard `email_verified` claim; the Google and Discord presets each declare their own key, and only boolean values are read. GitHub's `/user` carries no such field, so `emailVerified` stays `undefined` there — except when the private-email fallback runs, which reports `true` because `/user/emails` only yields verified primary addresses. `mapProfile` still owns the whole mapping when set.

  `fetchFallbackEmail` may now also return `{ email, emailVerified }` instead of a bare string, since the signal read from the userinfo response cannot vouch for an address that response did not contain. This is additive: implementations written against the original signature keep compiling, and a bare string deliberately claims nothing, leaving `emailVerified` undefined rather than asserting `true` on their behalf.

  `make:auth --oauth`'s scaffolded `OAuthController` now checks `profile.emailVerified === false` instead of matching provider-specific keys on `profile.raw`. Same behavior, no provider names in generated application code.

- 8d1f495: Fix `make:auth --oauth`: the scaffolded `OAuthController` no longer creates an account from an email address the provider has not verified. Google reports `email_verified` and Discord reports `verified` alongside the address, and returning an email is not a claim that it was checked — so an unverified one could previously create an authenticated account holding an address it did not own, and the callback's email-collision check would then permanently turn the real owner away on their first sign-in. The check runs only on the account-creation path, so an already-linked account is not locked out if its provider status changes later.

  This changes the generated `OAuthController.ts` for every `--oauth` variant; the rest of the scaffold is untouched. GitHub was already safe here — its fallback email lookup requires a verified primary address.

- Updated dependencies [88b45c4]
- Updated dependencies [360d1f4]
- Updated dependencies [a2c7b8c]
- Updated dependencies [d5d0c5b]
- Updated dependencies [1a6b738]
  - @guren/core@1.3.0
  - @guren/orm@1.2.0

## 1.4.0

### Minor Changes

- 60e2859: Add a `guren doctor` check that detects missing test infrastructure. When a project's `package.json` has no `@guren/testing` in `dependencies`/`devDependencies` and no `*.test.ts`-style files exist under `tests/`, doctor now emits a warning recommending `bun add -d @guren/testing`, and the same signal appears as an actionable step in `guren doctor --next`. This closes a gap where apps scaffolded with older `create-guren-app` versions (or hand-rolled projects) had zero test infrastructure and no doctor signal about it.

### Patch Changes

- 20e7aa4: Make `guren codegen` overwrite existing `.guren/*.gen.ts` artifacts by default. Previously, plain `bunx guren codegen` failed with "already exists. Use --force to overwrite." on any run after the first, even though create-app template scripts always pass `--force` and the generated CLAUDE.md documents plain `bunx guren codegen` as the way to regenerate manifests. `--force` is still accepted for backward compatibility but is now a no-op for this command.
- 0c01602: Accept dot-notation nested relation paths (`with('comments.author')`) in the type signatures of `with()`, `findWith()`, `findWithOrFail()`, and `withPaginate()` — the runtime already supported them. Add `BelongsToRequiredRecord<T>` for belongsTo relations backed by a NOT NULL foreign key, so `relationTypes` can declare the parent as non-nullable (use the `declare` modifier to skip the runtime placeholder).
- df571cf: Document a local-testing gotcha in the `plugin-authoring` agent skill (`agent:init`/`agent:sync`) and the plugin authoring guide: linking a plugin into a test app via `bun add file:`/`link:`/`workspace:` symlinks back to the plugin's source directory, so a plugin that still has its own `@guren/core` devDependency installed can end up loaded as two separate module copies alongside the app's — surfacing as duplicate-module runtime warnings or a `Property 'bindings' is protected...` TypeScript error. The fix (delete `node_modules` in the plugin package directory before linking) is now documented; published plugins never ship `node_modules`, so this only affects local testing before publishing.
- a10aa54: Document SQLite test-database isolation and DB cleanup helpers in the AI agent harness template (`.claude/rules/testing.md`, shipped by `agent:init`/`agent:sync`): the scaffolded `NODE_ENV=test` branch in `config/database.ts` (default `./data/guren.test.db`, `TEST_DATABASE_URL` override, and the retrofit fix for older scaffolds that still write to the dev DB), plus guidance on `resetDatabase()`/`migrateDatabase()` vs. `useTruncateTables()`/`useDatabaseTransactions()` for cleaning up data between tests — including the explicit `DatabaseConnection` requirement and connection-identity caveat for the latter two, since Guren's SQLite adapter doesn't ship a ready-made adapter for them.
- Updated dependencies [0c01602]
  - @guren/orm@1.1.0
  - @guren/core@1.2.0

## 1.3.0

### Minor Changes

- 8054533: Fix `make:resource --model` generating code that doesn't type-check: it referenced the model's class name (`Resource<Comment>`) instead of its inferred record type, and unconditionally called `.toISOString()` on `createdAt`/`updatedAt` even when the Drizzle schema stores them as `text()` (ISO strings), which throws at runtime. The generated resource now imports and extends `Resource<XRecord>` and leaves timestamp mapping to the developer instead of guessing the column type.

  Fix `make:test` defaulting to a `vitest` import even in projects with no vitest installed (scaffolded apps ship `bun test`, not vitest) — the runner is now auto-detected from `vitest.config.*` / a `vitest` dependency in `package.json`, falling back to `bun:test`; `--runner` still overrides detection when passed explicitly.

  Add the `--controller` flag to `make:test`, which `guren check`'s remediation message already referenced but which didn't exist — it now suffixes the class name with `Controller` and writes to `tests/controllers/${ClassName}.test.ts`, matching `guren check`'s first lookup candidate.

### Patch Changes

- 2f60c3b: Fix and expand the AI agent harness template (`.claude/rules/*.md`, `.claude/skills/guren-api/SKILL.md`, `CLAUDE.md`) shipped by `agent:init`/`agent:sync`:

  - Document the `HttpException`/`ValidationException`/`AuthenticationException`/`AuthorizationException`/`NotFoundHttpException` factory methods in a new "Exceptions" section — previously only findable by grepping `node_modules/@guren/server/dist/*.d.ts`.
  - Note that `this.auth.userOrFail()`'s `<T>` defaults to `Authenticatable`, which has no `.id`, and fix the `userOrFail()` examples across the templates to use `userOrFail<UserRecord>()` so copy-pasted code type-checks.
  - Note that array-typed relations (`hasMany`, etc.) need a `[]` placeholder in `relationTypes`, not `null`.
  - Note that Guren has no global shared Inertia props by default (`shareInertiaProps()` exists but a fresh scaffold never calls it), so `usePage()` for undeclared props silently resolves to `undefined`.
  - Document `TestApp.create()`'s `auth` option and CSRF testing pattern, and add a "Testing (@guren/testing)" section to the `guren-api` skill (previously absent from the subsystem list entirely).
  - Change the `guren-api` skill's frontmatter `description` from a purely reactive framing ("use when user asks...") to also prompt proactive use during implementation, before falling back to grepping dist files.

## 1.2.1

### Patch Changes

- 368df85: Fix `guren plugin` publishes and plugin CLI command discovery for locally installed plugins. Bun materializes `file:`, `link:`, and `workspace:` dependencies as per-file symlinks into the source directory, so the path-escape guard — which canonicalized paths against the node_modules entry only — misclassified every file in such packages as escaping the package directory: `publishes` aborted the install with an error and declared commands were silently dropped from `guren --help`. The guard now also accepts the package's content root (the realpath parent of its `package.json`), which is the node_modules entry itself for regular installs and the source directory for per-file-symlink installs. Malicious symlinks pointing outside both roots are still rejected.

## 1.2.0

### Minor Changes

- d7be76a: `guren audit` now warns when a model's schema table has sensitive-looking columns (password, secret, token, salt, hash) that are not excluded from serialization via `static hidden` or a `static visible` allowlist. Records passed to `serialize()`/`toJSON()` or Inertia props would otherwise expose those values. Models whose sensitive columns are all covered get a pass finding; models without sensitive columns produce no output.
- 6e0efe2: Guard OAuth `redirectTo` against open redirects. State creation and verification both sanitize the value: app-relative paths always pass, absolute URLs only when their host is in the new `stateConfig.allowedRedirectHosts` allowlist (wildcards supported); protocol-relative URLs, backslash variants, and non-http schemes are dropped. New `OAuthManager.handleCallback()` returns the profile together with the sanitized `redirectTo`, and `sanitizeOAuthRedirect()` is exported for custom flows. The `guren add oauth` scaffold now demonstrates the safe round-trip (`?redirectTo=` → `handleCallback`).
- 2f7aae5: Add a `plugin-authoring` skill to the AI agent harness (`bunx guren agent:init` / `agent:sync`). Covers both installing an existing Guren plugin (`bunx guren plugin <pkg>`, including the manifest-driven provider/env/publishes flow and the no-`provider` manual-registration case) and authoring a new plugin package (`definePlugin()`, the `gurenPlugin` manifest fields, contributing CLI commands, and testing with `@guren/testing`).
- 2f7aae5: Plugins can now contribute CLI commands via the `gurenPlugin.commands` manifest field (RFC 0001, Part C): `{ "entry": "./dist/commands.js", "names": ["myplugin:sync"] }`. Discovery reads only package.json files — the entry module (a default-exported record of citty command definitions) is imported lazily when one of the declared commands is invoked, never for `--help` listing. Command names must be `:`-namespaced, built-in command names always win, and a name declared by two plugins is dropped for both with a warning naming the packages.
- 494ac11: Turn `guren plugin <pkg>` into a full plugin installer driven by the declarative `gurenPlugin` package.json manifest (RFC 0001, Part B). The command now installs the dependency with `bun add` when missing (`--no-install` to skip), verifies the plugin's declared Guren `compatibility` range against the installed `@guren/core` (`--ignore-compatibility` to override), registers the manifest-declared `provider` export (falling back to the name heuristic), copies declared `publishes` files into `config/`, `db/migrations/`, or `resources/` (path-traversal guarded, never overwriting without `--force`), and appends declared `env` keys to `.env.example`/`.env`. The manifest is pure data — no plugin code is executed during installation. The command is now also registered at the top level (`bunx guren plugin ...` previously only worked as `guren add plugin ...` despite being documented). `bunx guren doctor` gains a Plugin Compatibility check that flags installed plugins whose `compatibility` range excludes the installed core version. `@guren/plugin-vercel` now declares its `gurenPlugin` manifest.

### Patch Changes

- Updated dependencies [2bbc832]
  - @guren/core@1.1.0

## 1.1.0

### Minor Changes

- a3d1191: Add `agent:init` / `agent:sync` commands and install the AI agent harness by default when scaffolding a new app.

  `agent:init` installs the harness (CLAUDE.md, `.claude/` rules, skills, agents, hooks, `.mcp.json`) into any Guren app; `create-guren-app` now runs it automatically after dependency install for every blueprint. The harness wires a verification loop via `.claude/settings.json`: the `guren context` project map is injected at session start, and `guren check` re-runs after edits to routes, controllers, models, schema, or pages, feeding failures back to the agent. `agent:sync` refreshes framework-managed files without touching user-owned `CLAUDE.md`, `.mcp.json`, or `.claude/settings.json`.

- bc79a6a: Resolve the `@/` alias from the project root instead of `app/`. The Vite plugin alias, scaffolded imports (`make:*`, `add resource`), and docs now use root-relative paths like `@/.guren/pages.gen` and `@/app/Http/Resources/PostResource`, removing deep `../../..` relative imports. `guren doctor` gains a `tsconfig-alias` check with autofix. Apps created before this release should update `tsconfig.json` paths to `"@/*": ["./*"]` so newly scaffolded code resolves.

### Patch Changes

- Updated dependencies [bc79a6a]
  - @guren/orm@1.0.1

## 1.0.0

### Major Changes

- 73d311c: v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Minor Changes

- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- e0136bd: Real-app dogfooding round 3:

  - **`guren schedule:run` actually runs tasks now.** The command previously printed "Would run: ..." and executed nothing (a leftover stub), so cron-driven `guren schedule:run` silently did no work. Due tasks (or all tasks with `--force`) now execute through `ScheduledTask.run()` with per-task success/failure reporting and a non-zero exit code on failure. Task names and cron expressions are also read correctly (previously every task displayed as "unnamed (\* \* \* \* \*)").
  - **`guren audit` recognizes generic call signatures** — `this.auth.userOrFail<{ id: number }>()` and `validateBody<T>(...)` no longer produce false "no authentication check" warnings.

- a835522: Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- ac73182: Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- c2f318d: Align all packages to rc.10.
- e74eab5: fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- 9333048: feat(create-app): add database selection, auto-install, and template version fixes
- dcee3ee: fix(server): use figlet importable-fonts for bundled builds
- b3c9414: feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- 73d311c: Align all packages to rc.9.
- 5fbd7e7: Pinned dependencies to specific versions for consistency across packages
- 38bd637: Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- f9e7441: fix(cli,create-app): fix `add resource` generating pgTable in SQLite projects
- da8707f: The release build runs build:create-app so the CLI binary is bundled.
- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- 08ac277: Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- d8c572a: Fix the project created with the `create-guren-app` command so it can start successfully.
- 3add058: Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- 11e876c: first release
- Updated dependencies [c2f318d]
- Updated dependencies [e74eab5]
- Updated dependencies [dcee3ee]
- Updated dependencies [b3c9414]
- Updated dependencies [73d311c]
- Updated dependencies [7687a0f]
- Updated dependencies [5fbd7e7]
- Updated dependencies [83ca2c2]
- Updated dependencies [38bd637]
- Updated dependencies [d3a0d2c]
- Updated dependencies [379d57e]
- Updated dependencies [c2f318d]
- Updated dependencies [da8707f]
- Updated dependencies [afe4bfd]
- Updated dependencies [57f6f35]
- Updated dependencies [77049eb]
- Updated dependencies [7fbf1de]
- Updated dependencies [08ac277]
- Updated dependencies [c10691c]
- Updated dependencies [a1fc6ec]
- Updated dependencies [f7de890]
- Updated dependencies [4011200]
- Updated dependencies [d8c572a]
- Updated dependencies [8ee89bb]
- Updated dependencies [3add058]
- Updated dependencies [7f52ba4]
- Updated dependencies [bba40d6]
- Updated dependencies [a835522]
- Updated dependencies [42c6053]
- Updated dependencies [ac73182]
- Updated dependencies [11e876c]
- Updated dependencies [73d311c]
  - @guren/core@1.0.0
  - @guren/orm@1.0.0

## 1.0.0-rc.29

### Patch Changes

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- Updated dependencies [f7de890]
  - @guren/orm@1.0.0-rc.27
  - @guren/core@1.0.0-rc.26

## 1.0.0-rc.28

### Minor Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

### Patch Changes

- Updated dependencies [a1fc6ec]
  - @guren/orm@1.0.0-rc.26
  - @guren/core@1.0.0-rc.25

## 1.0.0-rc.27

### Patch Changes

- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- Updated dependencies [c10691c]
  - @guren/orm@1.0.0-rc.25
  - @guren/core@1.0.0-rc.24

## 1.0.0-rc.26

### Patch Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- Updated dependencies [d3a0d2c]
  - @guren/core@1.0.0-rc.23
  - @guren/orm@1.0.0-rc.24

## 1.0.0-rc.25

### Patch Changes

- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- Updated dependencies [afe4bfd]
- Updated dependencies [7fbf1de]
  - @guren/core@1.0.0-rc.22
  - @guren/orm@1.0.0-rc.23

## 1.0.0-rc.24

### Patch Changes

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- Updated dependencies [42c6053]
  - @guren/core@1.0.0-rc.21
  - @guren/orm@1.0.0-rc.22

## 1.0.0-rc.23

### Patch Changes

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- Updated dependencies [379d57e]
  - @guren/core@1.0.0-rc.20
  - @guren/orm@1.0.0-rc.21

## 1.0.0-rc.22

### Minor Changes

- e0136bd: Real-app dogfooding round 3:

  - **`guren schedule:run` actually runs tasks now.** The command previously printed "Would run: ..." and executed nothing (a leftover stub), so cron-driven `guren schedule:run` silently did no work. Due tasks (or all tasks with `--force`) now execute through `ScheduledTask.run()` with per-task success/failure reporting and a non-zero exit code on failure. Task names and cron expressions are also read correctly (previously every task displayed as "unnamed (\* \* \* \* \*)").
  - **`guren audit` recognizes generic call signatures** — `this.auth.userOrFail<{ id: number }>()` and `validateBody<T>(...)` no longer produce false "no authentication check" warnings.

## 1.0.0-rc.21

### Patch Changes

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- Updated dependencies [4011200]
  - @guren/orm@1.0.0-rc.20
  - @guren/core@1.0.0-rc.19

## 1.0.0-rc.20

### Minor Changes

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

### Patch Changes

- Updated dependencies [57f6f35]
  - @guren/orm@1.0.0-rc.19
  - @guren/core@1.0.0-rc.18

## 1.0.0-rc.19

### Minor Changes

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

### Patch Changes

- Updated dependencies [8ee89bb]
  - @guren/orm@1.0.0-rc.17
  - @guren/core@1.0.0-rc.17

## 1.0.0-rc.18

### Minor Changes

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

### Patch Changes

- Updated dependencies [bba40d6]
  - @guren/orm@1.0.0-rc.15
  - @guren/core@1.0.0-rc.16

## 1.0.0-rc.17

### Minor Changes

- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

### Patch Changes

- Updated dependencies [83ca2c2]
  - @guren/orm@1.0.0-rc.14
  - @guren/core@1.0.0-rc.15

## 1.0.0-rc.16

### Minor Changes

- Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

### Patch Changes

- Updated dependencies
  - @guren/core@1.0.0-rc.14
  - @guren/orm@1.0.0-rc.13

## 1.0.0-rc.15

### Patch Changes

- fix(cli,create-app): fix `add resource` generating pgTable in SQLite projects

## 1.0.0-rc.14

### Patch Changes

- feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- Updated dependencies
  - @guren/orm@1.0.0-rc.12
  - @guren/core@1.0.0-rc.13

## 1.0.0-rc.13

### Patch Changes

- fix(server): use figlet importable-fonts for bundled builds
- Updated dependencies
  - @guren/core@1.0.0-rc.12

## 1.0.0-rc.12

### Patch Changes

- feat(create-app): add database selection, auto-install, and template version fixes

## 1.0.0-rc.11

### Patch Changes

- fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- Updated dependencies
  - @guren/orm@1.0.0-rc.11
  - @guren/core@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Align all packages to rc.10.
- Updated dependencies
  - @guren/core@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Align all packages to rc.9.
- Updated dependencies
  - @guren/orm@1.0.0-rc.9
  - @guren/core@1.0.0-rc.9

## 1.0.0-rc.8

### Major Changes

- v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Patch Changes

- Updated dependencies
  - @guren/orm@1.0.0-rc.8
  - @guren/core@1.0.0-rc.8

## 0.2.0-alpha.7

### Patch Changes

- Fix the project created with the `create-guren-app` command so it can start successfully.
- Updated dependencies
  - @guren/orm@0.2.0-alpha.7
  - @guren/server@0.2.0-alpha.7

## 0.2.0-alpha.6

### Minor Changes

- Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- Updated dependencies
  - @guren/orm@0.2.0-alpha.6
  - @guren/server@0.2.0-alpha.6

## 0.1.1-alpha.5

### Patch Changes

- Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- Updated dependencies
  - @guren/orm@0.1.1-alpha.5
  - @guren/server@0.1.1-alpha.5

## 0.1.1-alpha.4

### Patch Changes

- Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- Updated dependencies
  - @guren/orm@0.1.1-alpha.4
  - @guren/server@0.1.1-alpha.4

## 0.1.1-alpha.3

### Patch Changes

- The release build runs build:create-app so the CLI binary is bundled.
- Updated dependencies
  - @guren/orm@0.1.1-alpha.3
  - @guren/server@0.1.1-alpha.3

## 0.1.1-alpha.2

### Patch Changes

- Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- Updated dependencies
  - @guren/orm@0.1.1-alpha.2
  - @guren/server@0.1.1-alpha.2

## 0.1.1-alpha.1

### Patch Changes

- Pinned dependencies to specific versions for consistency across packages
- Updated dependencies
  - @guren/orm@0.1.1-alpha.1
  - @guren/server@0.1.1-alpha.1

## 0.1.1-alpha.0

### Patch Changes

- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- first release
- Updated dependencies [7f52ba4]
- Updated dependencies
  - @guren/server@0.1.1-alpha.0
  - @guren/orm@0.1.1-alpha.0
