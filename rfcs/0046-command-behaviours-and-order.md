# RFC: Behaviours for Console Commands, and an Order a Plan Can State

**Author:** Guren contributors
**Date:** 2026-12-02
**Status:** Accepted (2026-12-04; the deciding maintainer explicitly approved the
proposal and shortened the standard discussion period before implementation.
Open questions 1 and 2 were decided on 2026-12-03 and 3 to 7 with the
acceptance; each decision is recorded under Open Questions.)

## Problem

An approved plan can say that a list is ordered, and nothing Guren runs can
tell an implementation that honours the order from one that reverses it.

Three approved plans were measured on 2026-12-02 with `@guren/cli` 2.42.0 and
Bun 1.4.5. Each was implemented twice from the same base: once by its
reference patch, once by the same patch with one literal or comparison
changed against the plan. A hidden test suite, added only after Guren's
checks had run, is the independent judge
([gurenjs/agents-on-guren#1](https://github.com/gurenjs/agents-on-guren/pull/1),
`harness/verification/`).

| Plan and the one change | Hidden tests, reference → changed | `gate` | Targeted `plan:verify` step |
| --- | --- | --- | --- |
| Tag names of at most 29 characters, where the plan says 30 | 6/6 → 5/6 | passes both | fails both: acceptance cases pending |
| Comments newest first, where the plan says oldest first | 8/8 → 7/8 | passes both | fails both: acceptance cases pending |
| `posts:scheduled` latest first, where the plan says soonest first | 7/7 → 6/7 | passes both | verifies both |

No check separates any pair. The third row is the clearest, and two separate
gaps produce it.

1. **A behaviour cannot be about a console command.** `AcceptanceSchema.route`
   is required and names an element of `routes`
   (`packages/cli/src/plan/schema.ts`, `acceptance.route` in
   `plan/references.ts`). The only trace of the command in the plan is the
   generator call in `commands`
   (`guren make:command ScheduledPosts --command posts:scheduled`), and
   `PLAN_GENERATOR_TARGETS` records that its output is "a console command,
   which no plan section declares" (`plan/command-targets.ts`). The step that
   owns the call verifies with `codegen` and `typecheck`
   (`PLAN_STEP_VERIFY.commands` in `plan/tasks.ts`), and both pass with the
   comparison reversed. Guren does report the limit: the `plan:verify` report
   of both runs leaves `command.postsScheduled` at `unjudged`, since no
   behaviour can reach it. So the order the team approved lives in one
   sentence of `assumptions[]`, which no command reads.
2. **A behaviour cannot expect an order.** `expect` holds `status`, `redirect`,
   `inertia`, `errors`, `database` and `sideEffects`. The comments plan does
   have a behaviour on a route for its list, and "oldest first" appears in
   three places in that plan (`assumptions[]`, an action's `rules[]`, the
   behaviour's `description`), all prose. A test may compare the rows by hand,
   and nothing requires it to: `plan:verify` holds a carrying case to the
   route it requests and to the fakes it asserts
   (`plan/behaviour-requests.ts`), and has no order to hold it to.

There is a third, smaller gap behind the first. `@guren/testing` has no way to
run a console command. The hidden suite spawns `bun run console
posts:scheduled` as a child process, which the reader of test requests
(`scanTestCaseRequests()` in `packages/cli/src/test-requests.ts`) cannot see:
it reads calls on a `TestApp`.

The first row is out of scope. The reference and the changed validator both
read `unknown` for the planned rule ("each name 1 to 30 characters", reason:
"a pipe has a pipe stage"), and `BOUND_RULE` in `plan/field-status.ts` reads
`max 30`, never that sentence. Reading bounds inside a nested pipe or on an
array's elements is a change to the field reader with its own allowlist
questions, and it is left for a later proposal.

## Proposed Solution

A behaviour may name a console command the plan generates where today it
names a route, and a behaviour of either kind may expect an order. A test
asserts the order through `@guren/testing`, `plan:verify` requires the
assertion and reports the two rows that break it, and the behaviour's id is
the one name the approval page, the test title and the verification record
share.

Nothing here adds a section to the plan or a judge that runs without a test.

### 1. Running a console command in a test

`TestApp` gains `console()`:

```ts
import { kernel } from '@/src/console'

const result = await app.console(kernel, 'posts:scheduled')
result.assertExitCode(0)
result.stdout // string[]: one entry per line the command wrote to its output
result.stderr // string[]
```

- It runs `kernel.handle([name, ...args], { helpFlags: false })` in process,
  with the kernel's output replaced for the call (`getOutput()`,
  `setOutput()`) and restored in a `finally`. Calls on one kernel run one at
  a time, since the output is the kernel's.
- The replacement is an `Output` built over two in-memory streams, which its
  constructor takes (`stdout`, `stderr`). `line()`, `table()`, the raw
  `write()` and `stream()` all end in one of the two, so nothing a command
  writes through its output reaches the process. `BufferedOutput` is not
  used: it puts `error()` in the same buffer as `line()`. Nothing in
  `@guren/server` changes, and the `@guren/testing` peer floor (2.36.0)
  already has the constructor and both accessors.
- **It rejects a name the kernel has not registered**, and `help` and `list`,
  which the kernel answers itself (**amended in implementation:** `--help`,
  `-h` and the empty name as well, which `handle()` answers the same way
  whatever is registered under them). `ConsoleKernel.handle()` returns exit 1
  for an unknown name, so without this a behaviour that expects exit 1 would
  pass against a command that does not exist. A result therefore always
  comes from the command.
- The kernel is passed in because nothing binds it: `src/console.ts` builds
  it over `app.container` and exports it. It must be the kernel of the
  application under test, or the fakes a test binds are not the ones the
  command resolves.
- A line the command prints with `console.log` is not in `stdout`. A test
  that reads rows from `stdout` then sees none, which is the right failure
  for a command that bypasses its output.
- It is for commands that ask nothing. `ask()`, `confirm()`, `choice()` and
  `secret()` read the process's stdin, which a test does not supply.
- It does not cover `bin/console.ts` (the boot, `process.exit`), and a
  command that calls `process.exit()` itself ends the test run.

### 2. Asserting an order

`ConsoleResult` and the `TestApp` response both gain `assertOrdered()`, taking
the object a plan states (§3):

```ts
result.assertOrdered({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }],
})

await app
  .json()
  .get('/posts/1')
  .assertInertia('posts/Show')
  .assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] })
```

The rows:

| `rows` | Read from | A row is |
| --- | --- | --- |
| `{ prop: 'comments' }` | the `props` of the page `assertInertia()` reads, by dot path | an object |
| `{ json: 'data' }` | the JSON body, by the dot path `assertJsonPath()` reads; `''` is the body itself | an object |
| `{ lines: { separator, fields } }` | `stdout`, blank lines dropped, each split on `tab`, `comma` or runs of `space` | the fields by name |

`assertInertia()` compares top-level props today; the dot path into `props`
is new and uses the reader `assertJsonPath()` has (`getNestedValue()` in
`packages/testing/src/http.ts`).

The rule, for each adjacent pair of rows: the later row must not sort before
the earlier one under `by`, compared key by key.

- Two numbers compare as numbers and two strings by code unit, so timestamps
  written by `toISOString()` compare in time order.
- A field of a line is a string. `as: 'number'` parses it first, and a value
  that is not a finite number fails the assertion.
  **Amended in implementation:** `as: 'number'` parses a string of a `prop`
  or `json` row the same way (a decimal column a resource serializes as
  `"9.50"`), and a number passes as it is. The grammar is a plain decimal
  with an optional exponent, surrounding whitespace ignored, so `Infinity`
  and a hexadecimal literal fail. An integer past 2^53, parsed or already a
  number, is `unreadable` as well: two such ids can round to one number and
  read as a tie. So is a decimal string of more than 15 significant digits,
  or one too small for a number to hold, for the same reason; a JSON number
  is read as the parser gave it. Two values are of different types as the
  rows hold them, so `1` beside `"2"` is `unreadable` under `as: 'number'`
  too. A key of `by` that is not one of `fields` is `unreadable` as well.
- Every key of `by` is read on every row, whether or not an earlier key
  decided the pair. A missing key, a `null`, two values of different types,
  a line whose field count is not `fields.length`, and a `rows` path that
  holds no array fail the assertion as `unreadable`, naming the row and the
  key. Nothing is coerced.

**An order that could not have failed is a failure.** A key is exercised when
it decides at least one adjacent pair: the rows are equal on every key before
it and differ on it. With fewer than two rows, or with a key of `by` that
decides no pair, an implementation that ignores that key passes the
comparison, so the assertion fails as `unexercised` and names the key. The
example above therefore needs three rows: two days, and two posts on one of
them.

The assertion cannot know the order the rows were inserted in, so one case
stays open: rows inserted in the expected order pass an implementation with
no ordering at all. §3 puts that on the behaviour's `given`. It also asserts
nothing about which rows are present. A command that lists the right rows in
order and a command that lists half of them in order both pass.

A test may call the assertion from a property of a library such as
fast-check, with rows it generates. The `unexercised` rule then fails every
generated input too small to decide a key, so such a test filters those
inputs out with the library's precondition before it asserts.

**The failure names the rows.** The thrown message reads for a person and
ends with one line a tool can parse, the `JSON.stringify()` of the payload:

```
Order violated: publishedAt asc, at rows 1 and 2
  1: 12\tFriday\t2026-12-11T09:00:00.000Z
  2: 14\tThursday, later\t2026-12-10T09:00:00.000Z
guren:order {"outcome":"violated","key":"publishedAt","direction":"asc","at":1,"rows":["12\tFriday\t2026-12-11T09:00:00.000Z","14\tThursday, later\t2026-12-10T09:00:00.000Z"]}
```

**Amended in implementation:** the payload of an `unexercised` or
`unreadable` failure also carries `reason`, the sentence its first line
shows, since neither can be rebuilt from `key` and `at` (a body that is not
JSON has neither). `at` is the 1-based number of the earlier row of a
violated pair, and of the row an `unreadable` failure names. A violated
order's payload also carries `direction`, the direction the broken key was
asserted in, which a reader of the payload alone could not know.

`outcome` is `violated`, `unexercised` or `unreadable`. A row from `lines` is
the line; a row from `prop` or `json` is the values of the `by` keys, since
the rest of the object is not what was compared. Each is cut at 512
characters, and the lines for a person show control characters escaped, so a
newline in a value cannot pass for a second record. The CLI cannot import
`@guren/testing`, so the `guren:order` prefix is restated in
`plan/acceptance-status.ts` beside `SKELETON_BOOT_FAILED`, and a test pins
the two.

Both methods are usable by hand in any test. Nothing about them needs a plan.

### 3. The plan states them

`AcceptanceSchema` changes in three places:

```ts
route: IdSchema.optional(),
/** The `commands` element whose `make:command` call writes the console command this behaviour runs. */
command: IdSchema.optional(),

expect: z.strictObject({
  // …status, redirect, inertia, errors, database, sideEffects as today
  exitCode: z.number().int().min(0).max(255).optional(),
  order: z.strictObject({
    rows: z.union([
      z.strictObject({ prop: NonEmptySchema }),
      z.strictObject({ json: z.string() }),
      z.strictObject({ lines: z.strictObject({ separator: z.enum(['tab', 'comma', 'space']), fields: z.array(NonEmptySchema).min(1) }) }),
    ]),
    by: z.array(z.strictObject({ key: NonEmptySchema, direction: z.enum(['asc', 'desc']), as: z.literal('number').optional() })).min(1),
  }).optional(),
})
```

A behaviour holds exactly one of `route` and `command`. That is checked on
the plan, where `holdsSectionsOfItsVersion()` runs, and not as a refinement
of `AcceptanceSchema`: `plan/revision.ts` builds its `modify` operation with
`AcceptanceSchema.omit({ id: true })`, and zod 4.6.7 refuses `.omit()` on a
refined object. Every new field is absent rather than empty, as
`alreadyHolds` is, so a behaviour that uses none hashes as it does today
(`planHash()` skips an `undefined` member).

The scheduled-posts plan would gain:

```json
{
  "id": "AC-scheduled-publish-14",
  "description": "posts:scheduled prints the scheduled posts soonest first, ties by id.",
  "kind": "success",
  "actor": "ops",
  "command": "command.postsScheduled",
  "given": ["a post scheduled for Friday, then two scheduled for the same time on Thursday, inserted in that order"],
  "expect": {
    "exitCode": 0,
    "order": {
      "rows": { "lines": { "separator": "tab", "fields": ["id", "title", "publishedAt"] } },
      "by": [{ "key": "publishedAt", "direction": "asc" }, { "key": "id", "direction": "asc", "as": "number" }]
    }
  }
}
```

**The reference.** `acceptance.command` joins `PLAN_REFERENCES` with
`expected: ['commands']`. In `REFERENCE_CARRIES_BEHAVIOUR` it is `'named'`,
the value RFC 0044 added for `acceptance.sideEffects`, and for the same
reason: were `commands` a section behaviours can reach in general, every
command of every approved plan would leave `planElementsWithoutBehaviour()`
and stop lifting to `accepted`. A command some behaviour names is reached
(`behaviourCanReach()` walks the plan's own behaviours) and closes on that
behaviour's verified step; every other command is accepted at approval as it
is now. It orders no work (`REFERENCE_ORDERS_WORK`): the placement below does
that.

**Reading the generator call.** `PLAN_GENERATOR_TARGETS['make:command']` is a
sentence today, so `readPlanGeneratorCall()` reads nothing of the call. It
becomes a rule with the value flags `command`, `c` and `module`. The console
name is the name `parseSignature()` gives the flag's value, which is a whole
signature (`posts:scheduled {--days=}`), else the kebab-cased class name
without `Command`. That is the rule inside `makeCommand()`
(`packages/cli/src/make-command.ts`), moved into a function both read.

**`plan:status` reads a command a behaviour names.** `command()` in
`plan/status.ts` returns `unjudged` with no file ("Nothing reads whether a
command has been run"), and `cannotFingerprint()` lets a record with no file
stand on the plan's digest alone. Lifting such an element by a behaviour
would leave a record that survives the command's deletion. So for a named
command the reader looks:

- `present` when `app/Console/Commands/<Name>Command.ts` declares a class
  whose `static signature` is a literal of the planned name;
- `wired` when `src/console.ts` registers it, ~~by the reading
  `registersCommandsOf()` in `console-check.ts` already makes~~
  **Amended in implementation:** by its own reading
  (`readAppConsoleCommands()` in `console-commands.ts`): the entry imports the
  class from that file, by a binding the file exports it under, and reads it
  as a value outside its imports, so a mention in a string or a type is none.
  `registersCommandsOf()` asks whether an entry reaches a module's whole
  `commands` list, which says nothing of one class;
- both files are the element's `files`, so an edit to either expires the
  record that verified it.

A command no behaviour names is read as today, so no approved plan's status
changes.

**Amended in implementation:** a class whose signature registers another name
is `drifted`, and one whose signature is no string literal, or whose file
does not parse, is `blocked`, since neither can be said to hold the planned
name. The signature is an existence match: it lifts the command only together
with a behaviour that reaches it.

**The §2 checks** (`plan/validate.ts`), each a failure unless marked:

| Check | Refuses |
| --- | --- |
| `plan:behaviour-command` | a `command` whose element is not a `make:command` call this reader reads; a call with `--module`; the names ~~`help` and `list`~~ `help`, `--help`, `-h` and `list` (**Amended in implementation:** `ConsoleKernel.handle()` answers the two flags as a first word too, and `TestApp.console()` refuses all four); a name another call of the plan or a command class of the app already has; a behaviour of a kind other than `success` or `state`; an app with no `src/console.ts` |
| `plan:behaviour-command-task` | behaviours of two derived tasks naming one command |
| `plan:command-expect` | `status`, `redirect`, `inertia`, `errors` or `input` beside `command`; `exitCode` beside `route` |
| `plan:order-rows` | `lines` beside `route`; `prop` without `expect.inertia`, or a path whose first segment the view's `props` do not declare; `json` beside `expect.inertia` or `command`; a `by` key outside `fields`; a key or a field named twice |
| `plan:order-given` (advisory) | an `expect.order` with an empty `given` |

A module's command is refused because its kernel registration goes through
`defineModule({ commands })` and the project's entry, which the reader above
does not follow yet.

**Amended in implementation:** the checks land in the order their readers do.
The first part holds what the plan alone decides: the schema, the reference,
`plan:command-expect`, `plan:order-rows`, `plan:order-given` and the plan's
side of `plan:behaviour-command`. The two refusals of that check that read
the application (a command class that already has the name, an app with no
`src/console.ts`) come with the `plan:status` reader above, and
`plan:behaviour-command-task` with the placement below. Until `plan:verify`
reads a `console()` and an `assertOrdered()` call (§4), it fails a behaviour
that names a command or expects an order without a run, so no step holding
one verifies on a test nothing checked, and the planning prompt tells a
producer to leave both out until then. Four refusals join
`plan:behaviour-command`: a call spelled another way than the name followed
by its flags, the one form the reader and the registry's parser read alike
(`canonicalCall()`), with no flag given twice; a second `make:command` call
of the plan that writes the same class, whose file would replace the first's;
a second one the reader cannot read, which may write the same name; and
`alreadyHolds` on a command behaviour, since the plan generates the command
it runs. The allowlist's character set has no
braces, so `--command` carries a name and never a whole signature.

**Amended in implementation:** the name a command class of the app already
has is reported as `plan:app-collision`, not `plan:behaviour-command`. The
console name of a command a behaviour runs is one more application target
(`consoleCommandTargets()` in `plan/app-targets.ts`, read against the names
`readAppConsoleCommands()` finds in every root), so the stamp at approval
covers it and a plan approved again after its own `make:command` ran settles
the collision as built, as it does for a model or a route. A refusal of its
own would have refused that second approval. One name is one command of the
kernel, so the stamp reads the name as the plan's only in the file its call
writes: a declaration in a module or in another class of the project root is
a collision the plan did not build. The names are a lower bound: a
command a package registers, or a class inheriting its signature, is not
seen, and one signature that is no literal makes the section unreadable for
a plan that names a command, while a name a signature that did read
registers still fails. The missing `src/console.ts` stays a
`plan:behaviour-command` failure, once for each command. A revision may come
to run a command the plan has generated already; no stamp covers that name
and a baseline is never restamped, so where the application reads as the plan
leaves it the collision is the warning `plan:app-unjudged`, as it is for a
validator no stamp covers.

**Where the work lands.** A command is placed in Foundation today
(`place(foundation, 'commands', command)`), and a task with behaviours and no
elements gets a `tests` step that must pass at once (`stepsOf()`). A plan
whose only work is a console command would then have no step between its
failing test and its passing one. So a command that behaviours name is placed
in the derived task of those behaviours, which is why they may come from only
one task. The steps follow from rules that exist:

- `tests` runs `tests:fail` first. The generator has not run, so `console()`
  rejects the name and the case fails.
- `commands` runs the generator and leaves its stub. Its verify stays
  `codegen` and `typecheck`: the body may read a column or a scope that the
  task's `data` step has not written yet.
- The behaviours are judged where `stepsOf()` judges a task's behaviours
  today: its last `http` step, else its last step. `handle()` is due there.

A command no behaviour names stays in Foundation, so no version 1 to 3 plan
derives a different step. Three texts that assume Foundation change with it:
the prompt's "The commands run before every other step"
(`plan/prompt.ts`), the `plan:command-target` finding, which names the first
`commands` step it finds where it should name the owner's, and `plan:next`,
which prints `route ${behaviour.route}` and tells the implementer to request
it through a `TestApp`.

**Amended in implementation:** the prompt keeps its sentence for now. It
tells a producer to leave `command` out until `plan:verify` reads a
`console()` call (§4), so a rule about a command a behaviour runs would name
a field the same prompt forbids; both change together. The red-run reader's
route-worded message changes with the reader of `console()` for the same
reason: until then it says of a command behaviour that no reader follows its
test. `plan:next` gains a
line on a `commands` step that holds such a command: run the generator, and
write `handle()` where the task's behaviours must pass. A command that
behaviours of two tasks run stays in Foundation in the derivation, and
`plan:behaviour-command-task` reports it on the command, once. Only a command
whose call reads in the project root moves, the ones `plan:status` reads
(`consoleCommandTargets()`); any other is refused before it could matter.
`plan:next` leaves that line off a step it sends to be re-checked (a drifted
record, or one verified at another plan hash) and off a waived command, and
where the behaviours are judged in a later step of the task it lists the
command there as that step's work (`handleDue`), since the implementing agent
edits only what a step lists. The move needs no plan version of its own: only
a plan with a command behaviour derives differently, and version 4 has not
been released under the earlier placement, so no step record was made by it.

Two limits come with the move. Both are accepted (Open Question 1, decided):

- Every task waits for Foundation, and none waits for another task's
  `commands` step. No plan element can name a command, so a plan has no way
  to say that a task needs one, and Foundation's ordering covered a need
  nobody could state. Later tasks are not made to wait for a moved command.
  That would make its task a second Foundation with unrelated slices in a
  line behind it, and a slice the command's own task waits for could not
  wait for it in turn. What imports a generated class is `src/console.ts`,
  which the generator patches in the same step; a schedule names a command
  by its console name (`schedule.command('posts:scheduled')`). A command
  another task must have early stays in Foundation, as every command no
  behaviour names does.
- The plan cannot say what a command reads. A behaviour in the intent of the
  model its command reads lands in that model's slice, where it is judged
  after the slice's `data` step, and needs nothing more. A behaviour placed
  in an intent of its own makes a story task that waits for Foundation
  alone. Document order puts that task after every model's slice
  (`derivePlanTasks()` drafts Foundation, the models' slices, then the rest)
  and ahead of a cross-entity task, and a slice that is held does not hold
  it. The derivation says so with a note, `command-reads-unstated`, on a
  story task that owns a named command while another task has work. It is a
  note and no refusal, since a command that reads no model is a fair plan.
  A step that runs before the work it reads fails its tests and stops
  there; it does not verify.

  **Amended in implementation:** two cases the text above did not hold in.
  An intent naming a model may find that model's edit in another slice (an
  altered table a second intent covers is that slice's work), which left the
  command's task ahead of the edit with nothing said. Such a task now waits
  for the task that owns its model. And the note names only the tasks with
  work that the story task does not already wait for, once the edges are
  final: a route behaviour beside the command, or the screens task, makes it
  wait for more than Foundation. No command prints a derivation note, so the
  §2 checks carry this one to the page as the warning
  `plan:command-reads-unstated`. Where the command's task and the task that
  owns its model depend on each other, cycle breaking may drop the new wait
  (the task that comes first in the plan loses its edge); the derivation
  notes it as `command-model-unwaited`, and the checks warn with
  `plan:command-model-unwaited`.

No field is added for what a command reads. `covers` cannot carry it:
`coveredOnce()` places an element by the one intent that covers it, so a
second intent covering a model to say its command reads it would move that
model's edit. The reference belongs to a structured `given` (Open Question
3), whose model would order the behaviour's task as a behaviour's route
orders it today.

**Red runs.** `behaviourShape()` (`plan/verification.ts`) decides when a red
run observed under one plan hash still counts under another, and reads a
behaviour's route and page through. It reads a command through too, to the
call, so a revision that changes the generator under one id does not carry a
red run for the other command. `change/red-runs.ts` shares the request judge
and the shape, and needs only its route-worded messages changed.

**The page and the prompt.** `plan:render` shows a command behaviour's target
and exit code, and an order as a sentence ("rows of `comments` ordered by
`id`, ascending"), in `en` and `ja`; `plan-page-drift.test.ts` requires both
fields to be read. `buildPlanPrompt()` gains two rules: an order the request
states becomes `expect.order` on a behaviour, never only prose, and its
`given` inserts the rows in another order than the expected one, with a tie
for every key after the first.

**Plan version 4.** `PLAN_VERSION` becomes 4, `VERSIONED_CONTENT` gains an
entry that holds for a behaviour with `command`, `expect.exitCode` or
`expect.order` (`VersionedPlanContent` gains the three), and
`SUPPORTED_PLAN_VERSIONS` gains 4. A CLI older than this refuses such a plan
by its version, as it does a version 3 plan today.

**Readers of `route`.** About a dozen files read a behaviour's `route`, and
each needs its branch: validation, derivation, the test scaffold, the page,
the close documents and verification. Two would misread the absence and get
an explicit skip: `browser-map.ts`, which files a behaviour with no route
under `unplaced` (typed as holding one), and the behaviour specs of RFC 0033,
which gain a `REASONS` entry. An order on a route behaviour adds no pin to a
browser spec.

### 4. `plan:verify` requires and reports them

`test-requests.ts` reads two more calls, by syntax as it reads the rest:

- `console(<kernel>, '<name>', …)` on a `TestApp`, the name a string literal
  in the second argument. It is kept per case beside the route requests and
  out of Impact's route coverage.
- `assertOrdered(<literal>)` on the result of a request or a `console()`
  call: chained on it, or called on a `const` the awaited call was bound to.
  The argument is an object literal of strings, numbers, arrays and objects.

`judgeBehaviourRequests()` then holds a behaviour to them before any test
runs, for `tests`, `tests:fail` and the static re-check of a drifted step
(`recheckTests()`):

| The carrying cases | The command |
| --- | --- |
| never call `console()` with the planned name | fails: the behaviour's test does not run its command |
| call it with a name that is not a literal | fails, as unreadable |
| call no `assertOrdered()` on the result of the planned request whose literal equals `expect.order` | fails: no test asserts its order |
| call `assertOrdered()` with an argument outside the literal grammar | fails, as unreadable |

Two literals are equal when their objects hold the same keys in any order
and their arrays the same entries in the same order, since the order of `by`
is the tie-break and the order of `fields` is the line. The check binds the
assertion to the planned request because a later `assertOrdered()` on another
response would otherwise satisfy it.

This is the tamper check the route and the fakes already get, and it has the
same limit: a call the file spells passes whether or not it runs. Like
`expect.status`, `expect.exitCode` is written by the scaffold and not held by
syntax. `expect.database` and `expect.sideEffects` read on a command
behaviour as on a route's, the `console()` call standing where the request
does (the `measured()` rule for an absence included).

`test-requests.test.ts` pins `REQUEST_METHODS` to the `TestApp` class, and
`plan-expected-side-effects.test.ts` pins `FAKE_ASSERTIONS` to
`@guren/testing`. `console()` and `assertOrdered()` each get the same pin.

**Amended in implementation:** four readings the text above left open.
The name an assertion is called on is read by block scope: the binding of
the innermost block that holds the assertion, when that is one `const`
declared before it. The rest of the reader matches names across the file,
and here two tests that each bind `const result` would otherwise share one;
any other binding of the name in that block (a parameter, a `let`, a
pattern, a loop variable) is unreadable. A chain is followed only through
an `await` and an `assert*` member, which return the same result: a
`.then()` may hand back another. An assertion is tied to its call by that
call's line and text, since the reader keeps no other identity of a
request, so one on a call the reader could not resolve is unreadable too.
And more cases fail as unreadable beside the table's: a `console()` on a
receiver the file does not type as a `TestApp` (what an imported helper
returns), one whose arguments are spread ahead of the name, and an
`assertOrdered()` whose receiver is none of the above. A function of the
file a test calls is resolved by block scope as well, for a route's requests
too: two suites that each declare a `run` do not lend each other's calls.
`plan:next` names the console name
on the `tests` step, since the behaviour carries the command's id. The
prompt's rules for `command` and `expect.order` land here with the reader,
as the amendment in §3 said they would.

**The report.** After the run, the rows come from the junit report. Measured
on Bun 1.4.0, 1.4.2, 1.4.4 and 1.4.5, a failed case's `<failure message="…">`
holds the whole thrown message, the `guren:order` line included. On 1.3.0,
1.3.11 and 1.3.14 the element carries a `type` and no message, which is what
the comment in `plan/verify.ts` describes. `readCase()` in
`plan/acceptance-status.ts` keeps only the outcome today. The line is read
from the failed case, so it belongs to the behaviours that case's title
names, with no label for a test to pass.

On a Bun that writes no message the behaviour still fails by its id, since
the outcome never rested on the message. The record then holds no rows, and
they stay in the command's output, where the findings already show its tail.
Bun 1.3.x is best-effort in the support matrix and runs in no CI lane, so the
fallback stops there (Open Question 7, decided). A CLI test runs a failing
`assertOrdered()` under `bun test --reporter=junit` and reads the payload
back, so a Bun that stops writing the message fails that test.

The step record gains the payload (`acceptance[n].order` in
`plan/state.ts`), as do `--json` and the text:

```
AC-scheduled-publish-14  failing  order violated: publishedAt asc, at rows 1 and 2
    1: 12\tFriday\t2026-12-11T09:00:00.000Z
    2: 14\tThursday, later\t2026-12-10T09:00:00.000Z
```

**Amended in implementation:** the payload of a violated order carries the
direction the broken key was asserted in (`direction`, see the amendment in
§2), and `plan:verify` records that, never the plan's: a test may assert a
second order the static check does not hold to the plan, and that one may be
the one that failed. `readOrderPayload()` holds the line to the shape
`assertOrdered()` writes for each outcome on the message's last line (no
unknown field, rows of at most 512 characters; a violated order with its key,
direction, row and pair and no reason; an unexercised one with its key and
reason and no rows; an unreadable one with its reason and at most one row),
and anything else is no order failure, so a test that throws its own message
is never misread. `plan:verify` keeps no output tail for a failing behaviour,
so on 1.3.x the rows are in `bun test`'s own output only, not in what
`plan:verify` prints.

A reviewer can then tell five states of one condition apart by its id:

| State | What `plan:verify` shows |
| --- | --- |
| no test carries the id | `pending`, as today |
| a test carries it and does not assert the order | the command fails without a run, naming the id |
| the assertion ran on rows that could not show a violation | `failing`, `unexercised`, with the key |
| the order is broken | `failing`, with the two rows |
| the order holds | `passing` |

`plan:scaffold` for a `tests` step writes both calls from the plan
(`plan/scaffold-tests.ts`): the `console()` call with the derived name and
the plan's `expect.order` as the literal. The prose `given` stays a `given()`
call that throws until written.

**Amended in implementation:** the kernel is imported by a helper that
awaits the application's boot first, never by a static import:
`src/console.ts` imports the application, so a static import would turn a
failed boot into a file that does not load, with no case named, where the
skeleton reports it on each case. It is loaded before any fake is bound, so
what importing `src/console.ts` sends is not counted as the command's. The
call is written only where the task
generates the command after its `tests` step, which §2 holds for an
approved plan, so the case fails first because the kernel has no command of
that name; anywhere else (a module's command, one another task generates,
no `kernel` export) the case is an `unwritten()` call naming why. A command
behaviour is therefore not listed as one whose test may pass before its
implementation; a name a package's command registers is the exception §2
cannot see, which the `tests:fail` run still catches. An order on a route is chained on the planned request, so it
stays on that request when the response is read again for its errors.

### Package boundaries

- `@guren/testing`: `TestApp.console()`, `ConsoleResult`, `assertOrdered()` on
  both result types. It imports `Output` from `@guren/server`, which its peer
  floor already exports.
- `@guren/cli`: the schema, the checks, the task placement, the readers, the
  record, the page, the prompt and the scaffold.
- `@guren/server`: nothing.

### Phasing

1. **M1:** `@guren/testing` alone (§1, §2).
2. **M2:** plan version 4 (§3): schema, reference, the generator and status
   readers, checks, placement, page, prompt.
3. **M3:** `plan:verify` and `plan:scaffold` (§4).
4. **M4:** the measurement below.

### How this is measured

The evaluation that found the gap is the test of the fix, with four changes
to it:

- **The plans.** The scheduled-posts plan gains the behaviour above, and the
  comments plan gains `expect.order` on a behaviour for its list. Each sits
  in an intent of its own. The step that judges a behaviour must pass every
  behaviour of its task, and the references ship no test for the thirteen
  and ten behaviours those plans already have (they are `pending` in the
  baseline), so in the existing intents no reference could verify. The
  scheduled-posts command therefore lands in a story task, the derivation
  prints `command-reads-unstated` for that plan, and the Post slice comes
  first by document order. Both plans are revised with `plan:revise` and
  approved at the new hash.
- **The references.** Each gains the one plan-linked test.
- **The runner.** `run.py` targets `task/foundation/commands` for scheduled
  posts; it targets the new judging step. It makes one feature commit, so it
  shows nothing about red runs, which are measured apart.
- **A second changed version.** The scheduled-posts reference is also run
  with its ordering removed, where the first changed version reverses it.
  The reference's test inserts its rows out of the expected order, as the
  prompt's rule asks, so this version has to fail on the same behaviour. It
  measures whether that rule is enough while `given` is prose (Open Question
  3).

The proposal has worked when:

- the scheduled-posts reference verifies the step and the changed version
  fails it on `AC-scheduled-publish-14` with the two rows, and the comments
  pair does the same through `prop`;
- the scheduled-posts version with no ordering fails the step on the same
  behaviour as `violated`;
- deleting the `assertOrdered()` call from the test fails the step without a
  run, naming the behaviour;
- deleting the command's class after its step verified expires the record;
- the tags plan, which gains nothing, keeps its hash, its approval and its
  derived steps.

### Non-goals

- **Holding the expectation outside the implementation's pull request.** A
  change that edits the plan and the test together is not caught here. That
  is the next proposal, and `acceptance[n].order` is shaped so that
  `change:evidence` can carry it.
- **A general language for conditions.** One expectation, on one shape of
  result.
- **Which rows are listed.** The approved command prints one line for each
  scheduled post and nothing else; the order expectation checks neither.
- **Generated data.** Varying the rows and the insertion order, and reducing
  a failure to its smallest case, needs Guren to seed rows, and `given` is
  prose. No property-testing library is added (Alternatives Considered).
- **Declaring console commands in a plan.** A command the plan does not
  generate, or one in a module, cannot be named. Open Question 2 records the
  direction for both and what would start the work.
- **Arguments, options and prompts.** A command behaviour carries no `input`.
- **The tag bound** of the first row, for the reasons in Problem.

## Alternatives Considered

**An `invariants` section, each with an id and the elements it applies to.**
It reads well: an order is a property of every result, and a behaviour is one
example. It would need its own references, reach, task placement, close rule,
page section and evidence, all of which a behaviour has. An invariant is also
only as strong as the data it is checked on, and the plan cannot supply data
yet. If generated data arrives, a section of invariants that behaviours cite
is the natural second step, and `expect.order` is the shape it would lift.

**Reading the order from the source.** `plan:status` could look for
`orderBy('publishedAt', 'asc')` in the command. The comments reference sorts
with `.sort((a, b) => a.id - b.id)` in a controller, and an order may equally
come from a scope, a relationship or an index. A reader that matches one
spelling passes nothing else, and one that guesses passes too much; the rule
elsewhere in the plan readers is that a mention is not a use.

**Guren runs the check itself, with no test.** `plan:verify` would boot the
app, seed rows and run the command. It cannot seed: `given` is prose, and the
rows a command lists depend on scopes the plan states in prose too.

**Generating the rows with fast-check.** The scaffold would write each order
test as a property: generate rows and an insertion order, seed them, run the
request, assert. It is left out of this proposal for four reasons.

- What shrinking gives is already there. However many rows a failing input
  has, a broken order comes down to one adjacent pair, and the assertion
  reports that pair.
- The inputs that matter are few: the order of insertion and whether keys
  tie. Three or four rows have 6 or 24 insertion orders, which a loop covers
  whole and the same way on every run.
- The missing piece is seeding. Generated rows have to become rows in the
  database, and a prose `given` leaves that to whoever writes the test. A
  library does not change it.
- A test the scaffold writes with it makes it a dev dependency of every
  scaffolded app, with a version for the templates to carry and advisories
  to follow.

Nothing here closes the door. `assertOrdered()` is an assertion like any
other, so an app that uses fast-check can call it from a property today
(§2). The question comes back in two cases. Once `given` is structured (Open
Question 3), the scaffold can first loop over insertion orders with no
dependency, and generation is weighed against that loop. And once a
condition is over a sequence of operations (create, reschedule, list), where
reducing a failure to its shortest sequence is the hard part and the part
such a library does well.

**Leaving the command in Foundation.** The stub would exist before every
task, and no task would lose the ordering Foundation gives. A task with only
command behaviours would still need a step to write the body in, which means
a work step that owns no element. The red run would also rest on the stub's
output: a behaviour that expects exit 0 and no order passes against
`this.info('Done!')` before anything is written.

**Naming the command by its console name, or adding a section that declares
console commands.** A name reaches commands the plan did not generate, and
puts a reference outside `PLAN_REFERENCES`, which every other reference is
held to by `tests/plan-references.test.ts`. A section is the complete answer
and the largest: freshness, the scaffold, Impact and `change:lane`'s
declarations would each learn it. Naming the generator call costs one row in
the reference table and one reader, and covers the measured case.

**Running the command as a child process**, as the hidden suite does. It
covers `bin/console.ts` and a `console.log` that bypasses the output. It
costs a boot per case, needs the database environment handed to the child,
and the request reader would have to read a `Bun.spawn` argument list.

**Expecting the exact output.** `expect.output: ['12\t…', '13\t…']` needs ids
and timestamps the plan cannot know before the rows exist.

## Migration Path

Nothing breaks for an application that changes nothing:

- A version 1, 2 or 3 plan reads, hashes, derives its steps and lifts as
  before. It names no command and expects no order, so no command moves out
  of Foundation, no command is read by `plan:status`, and no check applies.
- An approved plan gains a behaviour only through `plan:revise`, which gives
  it a new hash and asks for its approval, as any revision does.
- `PlanAcceptance.route` becomes optional in the CLI's own types. The plan
  types are not part of a published entry point.
- `@guren/testing` only gains methods.

## Open Questions

1. ~~**What a command needs, and who needs it.** Moving a named command out of
   Foundation drops the one ordering every task had on it, and a behaviour in
   an intent of its own waits for nothing it reads. Is task order enough, or
   should a behaviour name the models its command reads (a structured `given`
   would carry that reference, see 3) and a moved command keep every later
   task waiting?~~
   **Decided 2026-12-03 by the maintainer: task order, and a note.** No field
   is added and no later task waits for a moved command. "Where the work
   lands" in §3 has the rule, the `command-reads-unstated` note and the
   reasons. The reference a command's reads would need is left to a
   structured `given` (3).
2. ~~**A command the plan does not generate.** A plan that changes the order of
   an existing command has no element to name, and a module's command is
   refused. The candidates are a console name resolved against the app's
   command classes, or a plan section for console commands with a `change`.
   Which, and does a real pull request need it before the section's cost is
   paid?~~
   **Decided 2026-12-03 by the maintainer: refused for now, and a section
   once a plan needs one.** Changing an existing command is work, and work
   lands on an element with a `change`, which is what gives it a step, a
   status, a fingerprint and a waiver. A console name resolved against the
   app's classes says which class and leaves the work nowhere to land: a
   task with behaviours and no elements has only a `tests` step that must
   pass at once. So the later answer is a section of console commands judged
   by console name. `acceptance.command` reaches it by gaining a second
   expected section, as `sideEffect.triggeredBy` has two. An `add` there is
   written by `plan:scaffold`, and a `make:command` call for the same name
   is then a `plan:command-target` finding, as a generator call for anything
   the scaffold writes is. The section is built when a plan that changes an
   existing command turns up; the proposal that holds expectations outside
   the implementation's pull request is where one is expected. A module's
   command needs no schema: its refusal lifts once the status reader follows
   `defineModule({ commands })` and the entry's
   `registerMany(<module>.commands)`, with the readers `console-check.ts`
   has for a module's registration.
3. ~~**Insertion order.** `unexercised` catches too few rows and a key no pair
   decides, not rows inserted already sorted. A structured `given` (a table
   and rows, as `expect.database` has) would let the scaffold seed in a
   stated order and later in several. Is that the next step, and does a loop
   over insertion orders then cover what generated data would?~~
   **Decided 2026-12-04 by the maintainer: a proposal of its own, after M4.**
   A structured `given` carries three things this proposal leaves open: the
   model a command reads (1), a seed the scaffold can write in a stated
   order and then in every order, and the point at which generated data is
   weighed again (Alternatives Considered). For an order the loop is enough:
   three or four rows have 6 or 24 insertion orders. This proposal keeps the
   prompt's rule and the `plan:order-given` warning, and M4 runs a version
   with the ordering removed to measure whether the rule holds until then.
4. ~~**Values that do not compare.** A `null` fails the assertion. A list with
   unscheduled rows first or last needs `nulls: 'first' | 'last'`; timestamps
   with offsets need `as: 'time'`. Add them now or on the first plan that
   needs one?~~
   **Decided 2026-12-04 by the maintainer: on the first plan that needs one.**
   A `null` already fails as `unreadable`, so nothing passes by accident. A
   date in a JSON body or an Inertia prop is written by `toISOString()` and
   compares in time order as a string; zoned times mix only where an
   application formats each row itself, a command's lines included. Each
   option is an addition in `@guren/testing` and one more plan version in
   the CLI, so when the first is needed both go into that one version.
5. ~~**What counts as a red run.** Before its generator runs, a command
   behaviour fails because `console()` rejects the name. `tests:fail` counts
   any failing case, as it counts a skeleton's throwing `given()` and an
   unmounted route. Should a command behaviour's red run have to reach the
   command, which would move `tests` after `commands` for it?~~
   **Decided 2026-12-04 by the maintainer: any failing case, as for a
   route.** `tests` stays ahead of `commands`. Once the generator has run,
   its stub answers, and a behaviour that expects exit 0 and no order passes
   against it, so its red run could never be observed. Whether the order
   assertion can fail is held elsewhere: by the call `plan:verify` requires
   and by `unexercised`.
6. ~~**Arguments.** Should `input` name a signature's arguments and options, and
   how does the scaffold tell `{user}` from `{--user=}` before the class
   exists?~~
   **Decided 2026-12-04 by the maintainer: not in this proposal.** A command
   behaviour carries no `input` (Non-goals). The second half has its answer
   for when one is added: the signature is in the plan, in the generator
   call's `--command` value, and `parseSignature()` reads its arguments and
   options as it reads the name, so the scaffold needs no class. A test
   written by hand passes arguments to `console()` today.
7. ~~**A Bun whose junit report has no failure message.** The attribution in §4
   was measured on 1.4.5 only. Is the unattributed fallback enough for the
   1.3.x line, which CI does not run?~~
   **Decided 2026-12-04 by the maintainer: the fallback is enough.** Measured
   since: Bun 1.4.0, 1.4.2, 1.4.4 and 1.4.5 write the message, and 1.3.0,
   1.3.11 and 1.3.14 do not (§4). A behaviour passes or fails by its id on
   both. Only the two rows in the record are lost on 1.3.x, which the
   support matrix lists as best-effort.
