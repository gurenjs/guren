# Implementation Plan Reference: Approval and Verification

This page collects the rules behind approval and verification, for when a verdict surprises you. The workflow they belong to is in [Implementation Plans](./implementation-plans.md); the terms are defined in its [Terms](./implementation-plans.md#terms) table.

## Impact

For every element the plan alters, renames or drops, the review page `plan:render` writes lists what in the application depends on it: relationships, routes with their `ApiRoutes` entries and agent tools, resources, policies, controller actions, tests, and for a column the places that read or write it. A plan that renames `posts.excerpt` to `summary` in the blog shows, under the column:

```text
PostResource reads it                              app/Http/Resources/PostResource.ts:32
posts/Index reads it through PostResource          resources/js/pages/posts/Index.tsx:80
posts/Show reads it through PostResource           resources/js/pages/posts/Show.tsx:60
PostController.store writes data no static scan can name the columns of
PostController.update writes data no static scan can name the columns of
```

Tests are found two ways. A `TestApp` request (`get`, `post`, `put`, `patch`, `delete`, `query`, and an agent tool call) is matched against the route graph, so a route lists the requests that reach it. A test file named after the controller or model is listed too, marked as matched by name, because a test that calls the action directly makes no request to read. After the implementation of the example, a plan moving the comment delete route shows:

```text
Route comments.destroy
ApiRoutes entry comments.destroy
Request DELETE /comments/${…} reaches comments.destroy    tests/comments.test.ts:38
```

The blog's own tests call their controllers without HTTP, so a plan that moves `posts.show` finds a test by name and no request:

```text
Route posts.show
ApiRoutes entry posts.show
Test tests/controllers/PostController.test.ts, named after it
No TestApp request in the existing tests reaches the routes above.
```

That last note appears only when nothing could have hidden a request. A request whose path the scan cannot read (built from a variable, or on a receiver it does not know as a `TestApp`), a request whose route parameter constraint could not be checked, and a test file that did not parse are noted beside the entry instead.

Impact is a lower bound. The scan is static, so a value passed to another function or file, a reassignment and a column held in a variable are not followed, and an empty list means nothing was found, not that nothing is affected. Dropping a column, changing its shape, renaming or dropping a route, and changing a published agent tool are marked breaking whatever Impact found.

## Approval in detail

A validator is found by its exported schema symbol, read from the files under `app/Http/Validators/` without importing them. A name none of those files declares and exports is a warning rather than a failure, since a schema kept in a controller or re-exported from elsewhere is not seen. If a section cannot be read (a file there that does not parse, or one exporting through `export *`), approval refuses and names the elements that would stay unhashed; `--allow-unstamped` approves without them.

A plan approved before validators were read has no hash for them. Re-approving it after its validator was written reports the name as a `plan:app-unjudged` warning instead of a collision: the baseline cannot show whether the plan wrote it.

Approving an edited plan again records the new hash and leaves the baseline as it was, so its steps verify again under the new hash. The checks and questions are asked again first, against the application as it is at that moment. The plan's own work does not stand in the way: an element the implementation has already built where the plan leaves it is settled, and the approval says which:

```text
Built as the plan leaves them, so their collision or absence is the plan's own work: model.comment, controller.comments, resource.comment, policy.comment, action.comments.store, action.comments.destroy
```

An element is settled only when the application started it where the plan says and now holds what the plan leaves. Anything else still refuses: an `add` a later edit retargets onto a name the application already had, a table the plan adds that another application root declares, an endpoint another route holds, and a model whose class is written while its table is not, which is at neither end. A `rename` or `alter` of a route that also moves its path reads as not built, which errs towards refusing. A draft is unchanged: nothing is settled for it, so a draft whose `add` already exists is still refused.

The rule is as sharp as freshness, and no sharper. A class another commit adds in the plan's own root, and a second route on the endpoint of one the plan built, read as the plan's own work. An `existing` element a revision turns into a `drop` is settled once someone else has deleted it, since the stamp recorded it present and it is gone.

## Readings of an `alter`

An `alter` changes something that existed before the plan, so a planned property that already held proves nothing about the change. For every `alter`, the approval therefore records what each planned property reads at that moment, on its entry in `approvals.json`. `plan:status` counts an `alter`'s property as done only when it read `differ` or `unknown` at approval and matches now. Approve the plan before implementing it, so the readings describe the application before the work. Approving an edited plan keeps the readings recorded under the same baseline. It keeps them only for properties whose planned value and name in code the edit left unchanged.

A property with no reading from approval is not counted, even when it matches. Before the work, `plan:status` names each planned property without a reading that still differs, and the fix:

```text
  planned   alter     Post                       model.post
      differs: relationship comments (planned hasMany, found not declared)
      differs: relationship comments target (planned Comment, found not declared)
      The approval recorded no reading of relationship comments, relationship comments target: run guren plan:approve on the plan before changing them, since a match with no reading from before the work does not count.
```

`plan:approve` on a hash already approved records only the readings the entry lacks:

```text
Already approved at 2026-09-22T10:16:20.673Z; recorded the readings it lacked in docs/plans/comments/approvals.json: model.post, view.posts.show.
```

After the work, a reading would find the property already held, so approving again cannot help. An `alter` whose matches all lack a reading reads `unjudged`, and its note says to verify the change through a behaviour that reaches it; once its step has verified, a second note adds the waiver. An altered column is an element no behaviour can reach, so approving the plan accepts it as complete on its step's verified run, and the note says that (see [When an element counts as complete](#when-an-element-counts-as-complete)).

An `alter` whose readable planned properties all held at approval cannot complete on them. `plan:approve` still approves it, and warns, naming the element and the properties; `--json` lists them under `heldAlters`. The warning is judged on the readings of the approval entry, so approving the same hash again repeats it, and a re-approval after the work, under the same baseline, does not raise it for a property the work changed. For a plan whose `view.posts.show` only restates the `post` prop the page already declares:

```text
Warning, advisory (the approval stands):
  view.posts.show (posts/Show): every readable planned property already held at approval (prop post); none shows the change, so plan:status reports it unjudged. State the change in a property the application does not hold yet and approve the plan again, or expect that it completes only through a verified behaviour that reaches it, or by a waiver.
```

A property that read `unknown` at approval is not counted as held: the warning names it as the only one that can still show the change, which it does only if a reader comes to see it match. An `alter` none of whose properties could be read gets no warning, and `plan:status` reports it `unjudged` as above.

## Revising an implemented plan

Revising a plan that is already implemented brings every step back, since no record of the old hash counts under the new one. `plan:next` marks a step verified against an earlier hash as one to re-check. It names a `scaffold` or `tests` step whose files are already on disk as built under an earlier version of the plan. `plan:scaffold` refuses a step any of whose files exist, so `plan:next` points to `plan:verify --step` and lists what is still missing, to write by hand. `plan:verify` without `--step` re-checks the whole plan in one run. The `tests` step is the one that cannot simply run again: its behaviours pass once the code exists, and `tests:fail` asks them to fail. A verified run of that step therefore records each behaviour as seen failing, keyed on its test as the plan states it (everything but the description, with the route's method and path and the expected page). A later run carries that record for every behaviour whose test the revision left alone, and asks only a changed one to fail again, against the code the old plan was implemented with. A behaviour marked `alreadyHolds` is never asked to fail, so it needs no such record. A `tests` step with no such record (verified by a CLI older than this rule) cannot verify once its behaviours pass. The Stop hook gives up on it at once, and since the step owns no element, `plan:close` does not wait for it.

## How `plan:verify` reads test requests

Before it runs the tests, `plan:verify` reads each behaviour's tests for a `TestApp` request to the route the behaviour names. Some `test`, `it` or `describe` whose title carries the id must request that method and path (or call the route's agent tool), in its own body or in a function of the same file it calls. A path segment filled whole at runtime, `` `/comments/${id}` ``, counts for a parameter, a constrained one included. A test that requests another route, or none, fails the command with what it requests instead, and `bun test` does not run.

A request this reading cannot resolve fails the command too, with its own reason: a path the file does not spell, a request on what an imported helper returns, a request on what a function of the same file returns when nothing annotates it `TestApp` or `Promise<TestApp>`, a `TestApp` handed to a function from another file, or a title built at runtime. The check fails closed because a test rewritten that way would otherwise verify the step, and the finding asks for the request to be spelled in the test (or the helper annotated). It is tamper detection, not proof: a request the file spells passes whether or not it runs.

For a `tests` command, a behaviour that expects a side effect (`expect.sideEffects`) also needs an assertion of it in a test carrying its id that requests its route, on a fake the test binds from a `TestApp` (`fakeEvents()` or `fakeBroadcasts()` for an event, `fakeQueue()` for a job, `fakeNotifications()` for a notification). The assertion names the class through an import of the file the class lives in, such as `import { CommentPosted } from '../app/Events/CommentPosted'` (a class of the same name from another module does not count), and says what the plan expects: that it happens (`assertDispatched`, `assertPushed`, `assertSent`), that it never does (`assertNot…`, or `assertNothing…` for every class), or the exact count the plan's `times` gives (`…Times`). An assertion of the opposite fails the command like a missing one, and so does `assertNothingBroadcast()` for an event that must not happen, since an event can be emitted and not broadcast. One whose class, count or fake the file does not spell fails it with its own reason. An absence is measured only on a fake bound before a request the test's own body makes and asserted after it, since a fake bound after the request has recorded nothing. A `tests:fail` command is not held to the assertions, since the class a test asserts on may not exist until a later step. A side effect is completed only by a verified run that checked its assertion, so a step verified by an earlier version of the CLI is run again before one lifts. This is what lets a verified step complete the side effects its behaviours expect.

A behaviour that names a `command` is read the same way, with the command in place of the route. A test carrying its id must call `console()` on a `TestApp` with the command's name as a string literal in the second argument, as `app.console(kernel, 'posts:scheduled')` does. A test that runs another console command, or none, fails the `tests` or `tests:fail` command of the step, and a name the file does not spell is reported with its own reason.

A behaviour that expects an order (`expect.order`) needs `assertOrdered()` on the result of that request or `console()` call: chained on the call, or called on a `const` the call was bound to. Its argument is the plan's `expect.order` written as a literal of strings, numbers, arrays and objects. Keys may come in any order, and the entries of `by` and `fields` must come in the plan's. An assertion on another response does not count, and an argument built from a variable or a spread is reported as unreadable. `tests:fail` checks the order too, since the assertion imports nothing the step has yet to write.

Each entry of `expect.rows` needs an `assertRows()` whose literal equals it, on the result of that request or `console()` call, bound the same way. Its argument is the entry with `has` and `missing` written as objects from each name to its value, such as `{ rows: { prop: 'comments' }, missing: { body: 'Spam' } }`. The literal may also hold booleans, `null` and negative numbers. A plain `__proto__` key is unreadable, since it sets the prototype; write `['__proto__']` for that key. A missing call fails the step before any test runs, naming the literal it expects.

## Step outcomes in detail

From the example, a `data` step whose model relationship does not typecheck yet:

```text
task/entity/model.comment/data: failed (1254 ms)
  pass     codegen     bun run codegen
  pass     db:migrate  bun run db:migrate
  fail     typecheck   bun run typecheck
      `bun run typecheck` exited 1
      app/Models/Post.ts(26,14): error TS2345: Argument of type '"comments"' is not assignable to parameter of type '"author"'.
```

The same step before the relationships were written:

```text
task/entity/model.comment/data: incomplete (1055 ms)
  pass     codegen     bun run codegen
  pass     db:migrate  bun run db:migrate
  pass     typecheck   bun run typecheck
  not at its completion state: model.post: planned
  not at its completion state: model.comment: drifted
```

And a machine where the TypeScript compiler was not on the path:

```text
task/entity/model.comment/scaffold: blocked (354 ms)
  pass     codegen     bun run codegen
  blocked  typecheck   bun run typecheck
      `bun run typecheck` exited 127: a tool it needs is not installed
```

Before a `data` step runs `db:migrate`, it asks the application's own drizzle-kit whether the migrations cover the schema (`drizzle-kit generate --explain`, a dry run that writes no migration and opens no database). Without that check, a table with no migration would pass, since `db:migrate` then has nothing to apply. From the example, the `data` step with its migration left out:

```text
task/entity/model.comment/data: failed (1383 ms)
  pass     codegen     bun run codegen
  fail     db:migrate  drizzle-kit generate --explain
      the schema has changes no migration covers: generate one with `guren make:migration`
      create_table comments
      create_index comments
      create_index comments
      create_fk
      create_fk
  pass     typecheck   bun run typecheck
```

Generate the migration (`bunx guren make:migration --name create_comments_table`), commit it and verify again. The dry run compares the whole schema with the migrations folder, so a schema change outside the plan fails the step too.

A failed `assertOrdered()` ends its message with a `guren:order` line, which `plan:verify` reads from the junit report into the step's record (`acceptance[n].order`, in `--json` too). The behaviour's line then names the key that broke, with the direction it was asserted in, and the two rows:

```text
  failing  [AC-scheduled-publish-14]  order violated: publishedAt asc, at rows 1 and 2
      1: 12\tFriday\t2026-12-11T09:00:00.000Z
      2: 14\tThursday, later\t2026-12-10T09:00:00.000Z
```

Rows that could not have shown a violation read `order unexercised:` with the reason, and rows the assertion could not read `order unreadable:` with the row it stopped at. Control characters in a row are printed escaped, so a newline in a value cannot pass for a second row. The record holds the rows only where Bun writes the failure message into the report, which 1.4 does and 1.3.x does not. On 1.3.x the behaviour still fails by its id, and `plan:verify` prints no rows: run the test file with `bun test <file>` to see them in Bun's own output.

A failed `assertRows()` ends its message with a `guren:rows` line, read the same way into `acceptance[n].rows`. The behaviour's line names the outcome, then the row it was given and the rows it read:

```text
  failing  [AC-comments-12]  rows violated: holds a row expected missing, at row 2
      missing: {"body":"Spam"}
      2: {"body":"Spam"}
```

## Files and lines per step

Each record also carries the work that implemented the step, printed as its `work:` line: the files touched and the lines added and removed since the commit `HEAD` named when `plan:next` marked the step, commits and uncommitted changes alike. The plan and its records, `.guren/`, lockfiles and drizzle-kit snapshots are left out, and a migration's SQL counts. The first run that verifies the step settles the numbers, so a later re-check keeps them. A step `plan:next` did not mark, such as one a whole-plan `plan:verify` ran, reads `not measured` with the reason, and so does a start commit a rebase took out of the history. `plan:status --json` lists the numbers by step id under `verification.work`. Nothing refuses or waits on them: they are what the default step width will be retuned from.

## When an element counts as complete

A property no scanner reads is never counted as a match, and an element whose planned properties are all unreadable is `unjudged` rather than complete. A kind that has a mount point is the exception: a validator, an action, a route, a page and a side effect complete on being mounted, since the mount is a reading of the element itself. An element that plans no property at all, such as a controller, completes on existing. An `alter` counts only what moved since its readings at approval, whatever it mounts (see [Readings of an `alter`](#readings-of-an-alter)).

A route is mounted but not reached when a route registered before it, with the same method or `ALL`, answers every request its path matches: a planned `GET /comments/new` after `GET /comments/:id` never receives a request. Such a route stays `present`, and so do the action, validator and page only it reaches; so does a route that may be shadowed, where the order or the paths cannot be compared. The note names the earlier route and the routes file or module that registered it; register the planned route first, or change its path.

A side effect is mounted when the application's source, outside tests and the class's own file, uses the class through the framework's API: a job dispatched or scheduled, an event emitted, a listener registered, a mail sent or queued, a notification sent. Its step is `incomplete` until that use exists. Once it does, the step can verify, and the element becomes `accepted` rather than `verified` (below). Which action uses it is not checked against the plan's `trigger`.

A verified step does not by itself complete an element none of whose planned properties matched beyond its existence. (A key a validator or resource declares, and an ability a policy declares, count as such a match: they show only that the name exists.) Such an element becomes `verified` only while a passing behaviour *reaches* it, following the plan's own references:

- a behaviour reaches its route and its expected page;
- a route reaches its action and bound models;
- an action reaches its validators, policy, and response page or resource;
- a page reaches its prop resources;
- a reached resource or policy reaches its model, and a reached action its controller.

A form's validator, the route a form submits to and the routes a page's buttons call do not carry reach, since a request to a route shows nothing of the page that links to it. Only behaviours of steps that must see them pass count; the `tests` step, which verifies by seeing them fail, never carries reach.

So these elements need a behaviour that reaches them, or a waiver, before the plan can close: a validator, resource or policy whose keys or abilities are all that matched, a page none of whose planned props matched, a controller (it plans no property), and an `alter` none of whose matches counts. `--json` records why an element was not completed under `hold`.

No behaviour can reach a column, a command no behaviour runs, a listener, a mail, or a job, event or notification no behaviour names in `expect.sideEffects`. An added or renamed column normally completes on its own properties, but such a command, a side effect the plan adds or alters, and a column it alters have nothing a behaviour or a reader could show. These are the elements `plan:render` lists as **Completes without a behaviour**, and approving the plan accepts them. Where only a behaviour could otherwise lift one, because none of its planned properties matched beyond its existence, it is lifted once its step has a verified run that still holds and it is at its completion state (a side effect `wired`, a command or a held `alter` `unjudged`): `plan:status` reports it `accepted`, and `plan:close` counts it as complete. An altered column whose change its properties do show still reads `verified`. The list is read from the plan alone, so one column case is left to a waiver: an added column whose every property reads `unknown`, such as one built by a helper the schema reader cannot follow, or a renamed one with nothing readable, is `unjudged`, and no behaviour reaches it.

```text
Side effects
  accepted  add       CommentPosted              event.commentPosted
      Verified 2026-09-22T10:18:13.443Z by task/entity/model.comment/http. No behaviour can reach it, and the approval accepted it as complete on that run.
```

`accepted` is not `verified`: no behaviour exercised the element, and the state says so. Everything else holds as for `verified`. A side effect nothing uses stays `present`, a changed file makes the element `drifted` until its step is verified again, and a waiver is not needed. The acceptance is recorded on the approval of the plan's current hash. A plan approved before Guren recorded it has none, and `plan:status` and `plan:close` then name `plan:approve`, which adds it to that approval, before the waiver.

A planned `body`, `params` or `query` validator counts as matched when the action validates with it or a route holds it as a contract schema. An action that validates with something else, a schema built in place (`this.validateBody(PostSchema.partial())`) included, or through a helper, keeps the action at `present` with a note instead of drifting it.

A validator's `fields` are read off the exported zod schema, a resource's from the payload type `guren codegen` reads, and a policy's abilities from its member names. A missing key or ability, a field whose type or `required` differs from the plan, and a bound tighter than the planned one read `differ`, and `plan:verify` reports the step `incomplete`. Whatever the reader cannot be sure of, such as a field behind a transform, a refinement or a union, reads `unknown` rather than a guess, and `--json` gives the reason on the property. The per-construct rules are in the field-reader and policy-ability amendments to §6 of [RFC 0030](https://github.com/gurenjs/guren/blob/main/rfcs/0030-implementation-plans.md).

A route's `bind` is read off the router: each parameter names the model it binds and the column it looks the record up by. The planned `key` is compared with that column. A binding with no `key` looks the record up by `id`, the column `findOrFail()` reads by default, on both sides, so a route that looks the parameter up by another column reads `differ` even when the plan states none. A bound model that no lookup runs, because the route is served by an inline handler or its path does not declare the parameter, reads `differ` too.

The column reads `unknown` where the reading cannot name the one column a request runs:

- a parameter bound to a custom resolver
- one bound both on the route and with `router.bind()` (both lookups run)
- a `router.bind()` that a module sets, or that two registrars set, when the route is not that module's own: one binding serves every route, so which one wins depends on the modules `createApp()` lists and their order
- an application whose `@guren/core` predates the reading

## Freshness

For an approved plan, `plan:status` also compares each referenced element with the hash stamped at approval:

```text
Against the approved baseline: fresh 14, stale 0, unstamped 0, unjudged 0
```

An element is `fresh` while the application holds what was stamped, or what the plan says it will hold (`--json` says which under `basis`). It is `stale` when another change moved it somewhere else. `unstamped` has no hash (its section was unreadable at approval, a revision named it later, or, for a validator, the plan was approved before validators were read), and `unjudged` cannot be read now; each is listed by id under the summary line. A commit elsewhere that did not touch a referenced element leaves the plan fresh.

A stale element holds every step that depends on it. In a copy of the example, another commit registered a `comments.store` route before the implementation started:

```text
Held, since what they depend on changed after the plan was approved:
  task/entity/model.comment/http
    route.comments.store (routes, add), owned by the step; named by AC-comments-1, AC-comments-2, AC-comments-3: What the scanners read for it changed since approval, to neither what was stamped nor what the plan leaves.
      fail  The route name "comments.store" already exists in this application.
```

`plan:next` returns the next step that does not depend on it, exits 0, and ends with the two ways out:

```text
A held step is a person’s decision: undo the change that moved it, or edit the plan so each stale element states what the application holds now (an `existing` action another commit renamed or removed names the one that stands in its place) and approve the edit:
  bunx guren plan:approve docs/plans/comments/plan.json
  Approval keeps the baseline the plan was first stamped with. Commit the edited plan and its approvals file before the next plan:next, which refuses them uncommitted.
```

Freshness counts the edited plan's end state, so the stale element turns fresh once the approval goes through.

## Across plans: `guren check --plan`

```bash
bunx guren check --plan
```

`check --plan` looks at every open plan at once. A plan is found at the application root as `*.plan.json`, and under `docs/plans/` as `plan.json` or `*.plan.json`. Open means approved at its current hash and not closed. It reports an open plan with `drifted` elements or with a command the [commands check](./implementation-plan-format.md#commands) refuses (one approved before that check existed), and two open plans that change the same element, matched by what they change in the application rather than by id. Midway through the example, with a second approved plan renaming `posts.excerpt`:

```text
 WARN  [warn] Approved plan drifted: docs/plans/comments/plan.json has 2 drifted element(s): model.comment, resource.comment.

ℹ        → Run guren plan:status docs/plans/comments/plan.json for what differs, then fix the code or revise the plan.

 WARN  [warn] Open plans overlap: docs/plans/comments/plan.json and docs/plans/post-summary/plan.json are both approved and open, and both change: model class Post (model.post / model.post).

ℹ        → Land or close one plan before implementing the other, or revise one so they stop changing the same element.
```

It also warns about an open plan whose `locale` is another language than the application's default locale (the `fallback` of `createApp({ i18n })`, else the first of its `supported`) and whose views have labels: those labels are written in the default locale, and the warning asks you to check that they are. It also warns when two plan files share a slug, since they would share one state file and one `docs/plans/<slug>.md`, and when a plan file or a plans directory cannot be read. `plan:next`, `plan:verify`, `plan:scaffold` and `plan:close` refuse such a plan until all but one of the files is renamed. Every finding is a warning and the command exits 0. The plan checks run only under `--plan`: plain `guren check`, `check --ci` and `guren gate` never include them, because they import `db/schema.ts` and the validator files. A draft beside an approvals file (a deleted baseline) and an approvals file that will not read are reported too. Drafts and plans edited since approval are otherwise left out, since nobody has agreed to them.
