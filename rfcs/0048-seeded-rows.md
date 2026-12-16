# RFC: The Rows a Behaviour Seeds

**Author:** Guren contributors
**Date:** 2026-12-09
**Status:** Accepted (2026-12-09; the deciding maintainer explicitly approved
the proposal and shortened the standard discussion period before
implementation. The five open questions were decided with the acceptance; each
decision is recorded under Open Questions.)

## Problem

A plan behaviour says what the database holds before its request runs only in
prose. `given` is a list of sentences, and the scaffold turns each sentence
into a `given()` call that throws until someone writes the setup by hand.
Three things depend on that setup, and none of them can be checked while it is
prose.

The first is whether an order expectation can fail. RFC 0046 measured it with
`@guren/cli` 2.43.0 on the evaluation repository
([gurenjs/agents-on-guren#3](https://github.com/gurenjs/agents-on-guren/pull/3)).
`AC-scheduled-publish-14` states its rows in a sentence ("a post scheduled for
the day after tomorrow, then two posts scheduled for the same time tomorrow,
inserted in that order"). The test written from it inserts them out of order,
and the version with the sort removed fails as `violated`. `AC-comments-11`
says "a post with two comments, written one after the other". Its test
inserts the comments in id order, which is the expected order, and passes
with the sort removed. The plan's checks did not warn, since `plan:order-given`
asks only that `given` is not empty.

The second is which models a command reads. RFC 0046 moves a command into the
task of its behaviour, and that task waits for nothing the command reads. The
derivation prints the note `command-reads-unstated` because the plan has no
field that names those models. Open Question 1 of RFC 0046 left the reference
to a structured `given`.

The third is whether a row an expectation leaves out ever existed. RFC 0047's
`missing` passes when the row is absent, including when the test never
created it. `plan:rows-missing` pairs it with an `expect.database` row of the
same behaviour, which says the row is in the table after the request. It
cannot say the row was seeded before it.

### What the plans write today

The three approved plans of the evaluation repository hold 37 behaviours, and
30 have a non-empty `given`. Each of the 30 was classified by what a structured
form would need to say its setup:

| What the setup needs | Behaviours |
| --- | --- |
| Nothing to seed ("no tags exist") | 1 |
| Rows of one model with no reference to another row | 0 |
| Rows that reference another seeded row (a post and its author, a comment on a post, a report on a comment, a post's tags) | 29 |
| Of those, a row that is also the signed-in actor ("the author's post", "the user already reported the comment") | 11 |
| A time relative to now ("tomorrow", "an hour ago") | 8 |

Every post has a required author, so even "a post exists" seeds a user and a
post that points at it. A form that lists rows of a table with no way to point
one row at another would hold one of the 30. A form with references
between rows and a way to name the actor holds all 30, with one loss: "an hour
ago" becomes a fixed past instant, which keeps the rule it tests (published
before now) and drops its nearness to now.

### What storage order hides

Measured with Bun 1.4.5's `bun:sqlite` on 2026-12-09: a table with an
`INTEGER PRIMARY KEY`, rows inserted with ids 8, 7, 9, returns 7, 8, 9 from a
`SELECT` with no `ORDER BY`, and the same through an index on another column
(`WHERE post_id = 1`). SQLite stores such a table in rowid order. For an order
whose only deciding key is the primary key ascending, no insertion order and
no explicit id can tell a sorted result from an unsorted one on SQLite.
`AC-comments-11` is that case. A structured seed does not fix it. It lets the
plan's checks say so. Postgres was not measured.

## Proposed Solution

A behaviour gains an optional `seed`: the rows the test inserts before its
request, in order, each naming its model, its values, and the earlier rows it
points at. `given` stays, as prose for what a row cannot say. The scaffold
writes the inserts, the plan's checks read the rows against the order and the
rows the behaviour expects, and the task derivation reads which models a
behaviour's rows belong to.

### 1. The plan states the rows

```json
{
  "id": "AC-scheduled-publish-14",
  "kind": "state",
  "actor": "ops",
  "command": "command.postsScheduled",
  "given": [],
  "seed": [
    { "as": "writer", "model": "model.user", "values": [{ "name": "name", "json": "\"Writer\"" }] },
    {
      "as": "later",
      "model": "model.post",
      "values": [
        { "name": "title", "json": "\"Later\"" },
        { "name": "publishedAt", "json": "\"2099-03-02T09:00:00.000Z\"" }
      ],
      "refs": [{ "name": "userId", "row": "writer" }]
    },
    {
      "as": "soonerA",
      "model": "model.post",
      "values": [
        { "name": "title", "json": "\"Sooner first\"" },
        { "name": "publishedAt", "json": "\"2099-03-01T09:00:00.000Z\"" }
      ],
      "refs": [{ "name": "userId", "row": "writer" }]
    },
    {
      "as": "soonerB",
      "model": "model.post",
      "values": [
        { "name": "title", "json": "\"Sooner second\"" },
        { "name": "publishedAt", "json": "\"2099-03-01T09:00:00.000Z\"" }
      ],
      "refs": [{ "name": "userId", "row": "writer" }]
    }
  ],
  "expect": {
    "exitCode": 0,
    "order": {
      "rows": { "lines": { "separator": "tab", "fields": ["id", "title", "publishedAt"] } },
      "by": [{ "key": "publishedAt", "direction": "asc" }, { "key": "id", "direction": "asc", "as": "number" }]
    }
  }
}
```

- `as` names the row within the behaviour. Names are unique in one behaviour.
- `model` is the id of an element of the plan's `models` section, whatever its
  change. A model the plan does not otherwise touch is listed with
  `"change": { "kind": "existing" }`, as a model a relationship points at is
  today.
- `values` are the model's attributes by the names the plan's model uses for
  its columns, with JSON values in the form `expect.database` takes
  (`PlanJsonValueSchema`). Times are fixed instants, so the printed rows are
  the same on every run.
- `refs` sets an attribute to a column of an earlier row: `row` is that row's
  `as`, and `column` defaults to `id`. A reference to a later row, or to a row
  of another behaviour, is refused.
- The rows are inserted in the order they are listed.
- When the behaviour's `actor` equals the `as` of a row, the test signs in as
  that row. An actor no row names keeps today's `given()` call, and `guest`
  signs in as nobody.

`expect.database` keys its rows by table name, a string. `seed` names a model
element instead, for two reasons. The scaffold writes a seed through the
model, where the values take the model's casts, and the derivation needs a
reference to place the behaviour's task (§4). The cost is that one behaviour
may spell a column two ways: `publishedAt` in its seed and `published_at` in
its `expect.database`. Open Question 1 asks whether that is acceptable.

A plan with `seed` on any behaviour is version 7 (`SEEDED_ROWS_VERSION` in
`VERSIONED_CONTENT`). `seed` is absent, never an empty list, on a behaviour
that seeds nothing, so a plan without seeds keeps its hash, as
`alreadyHolds` does.

### 2. The plan's checks read them

Each check runs at `plan:render` and `plan:approve`. The failures refuse
approval, as the other §2 checks do.

| Key | Status | When |
| --- | --- | --- |
| `plan:seed-model` | fail | ~~`model` names no element of `models`~~ **Amended in implementation:** the row is of a module's model; a `model` naming no element of `models` is the `plan:reference` failure every reference gets |
| `plan:seed-row` | fail | an `as` repeats in one behaviour, or a ref names no earlier row |
| `plan:seed-values` | fail | a value or ref names an attribute the model neither plans nor has in the app's schema, with the attribute's name suggested when the text is its SQL column name; warn when the schema cannot be read |
| `plan:seed-required` | warn | a column the app's schema declares `NOT NULL` with no default is set by no value and no ref; the scaffold leaves it to an `unwritten()` call |
| `plan:seed-actor` | warn | the actor names a row whose model is not the model of the application's auth provider, read from the introspected manifest; nothing when that provider is `custom` or the application is not read |
| `plan:order-given` | warn | (changed) with a seed, the rows of the ordered model are already in the expected order as listed, or no pair ties on a key before the last. **Amended in implementation:** the ordered model is the model of the prop's resource (none for a prop with no resource), or on printed lines and a JSON body the model the task names as its entity, else (a command's story task, found by the M4 measurement) the one seeded model whose every row states each key the order reads besides `id`, and with none such any seed counts as setup; rows whose stated ids give the expected order are warned about too, since SQLite returns a table by id; a seed with no row of that model keeps the prose rule; a key is exercised only by two rows equal on every key before it and different on it, the first key included, as `assertOrdered()` judges it |
| `plan:order-storage` | warn | ~~the last deciding key of an order is the primary key ascending~~ **Amended in implementation:** the first key of an order is `id` ascending, which then decides the order alone: a missing sort returns that order on SQLite (Problem). A tie-break on `id` after another key is left alone, since the order it completes is still observable |
| `plan:rows-missing` | fail | (changed) a `missing` row matches no seeded row, and no `expect.database` row of the behaviour has it after the request. **Amended in implementation:** only a seeded row of the listed model, read as `plan:order-given` reads it, answers for a `missing` row; a ref answers with the value its earlier row states, and a printed field with the value's text |
| `plan:seed-model-unwaited` | warn | a route behaviour's task comes before a task that adds or alters a model the behaviour seeds (§4) |

`plan:seed-required` reads the schema because a plan lists the columns it
adds or changes, not every column a model has. The comments plan lists one
column of `model.user`, while the `users` table requires a name, an email and
a password hash. Guessing a value for a required column would hide what the
plan left out, so the scaffold writes `unwritten()` there and the warning
names the column.

`plan:order-given` can only judge keys that name a seeded attribute. An order
by a key the rows do not carry (a count, a field a resource computes) keeps
today's rule. `plan:order-storage` is advisory: the order is correct, and an
application on Postgres may be able to observe the missing sort. On SQLite,
the suggestion is to order by a column the plan states, such as `createdAt`
with the id after it.

### 3. The scaffold writes the inserts

`plan:scaffold` for a `tests` step writes each row as a `forceCreate()` on the
model the root exports, in the listed order, each bound to its `as`:

```ts
const writer = await User.forceCreate({ name: 'Writer', email: unwritten('users.email has no value in the seed'), passwordHash: unwritten('users.password_hash has no value in the seed') })
const later = await Post.forceCreate({ title: 'Later', publishedAt: new Date('2099-03-02T09:00:00.000Z'), userId: writer.id })
```

A value is written as the literal the column's type takes, the rule the
scaffold already applies to `expect.database`. `forceCreate()` is the write,
since a seed sets keys `fillable` leaves out. Model factories are not used:
the factory `make:factory` writes returns no attributes and persists nothing.

A behaviour whose seed covers all of its setup, and whose actor is a row or
`guest`, has no `given()` call. Its test can then run as written, which
changes two existing rules:

**Amended in implementation:** a request's path parameter is read from a seeded
row (`/posts/${post.id}`) where the plan makes the row certain, and is a
`given()` call otherwise. Certain means that the route's `bind` names the
model for that parameter alone, the behaviour seeds exactly one row of it, and
the insert returns the key the binding looks up (`id` by default) as a number
or a plain path segment. So a route that states no `bind` keeps its `given()`,
as does every route on MySQL: the M4 plans state none, so this rule fills none
of the 22 parameters counted there. The one row of a model is not certain when
it is the actor's: a user seeded to sign in does not say whose profile is
requested, and a test of the wrong one can pass. A `not-found` behaviour follows the same
rule: a scheduled post hidden behind a 404 is seeded and requested by its id.
Where the behaviour meant a record that does not exist instead, the seeded row
answers 200 and the test fails, so the mistake shows.

An actor no row names is a `given()` call on every route. `user` is always the
signed-in user. A role by another name is typed `object | undefined` where the
route needs no user (no `auth` middleware, no policy, no `forbidden` behaviour),
and `undefined` requests as a guest, since a plan may name a signed-out role in
free text (`visitor`). It is asked rather than guessed: requested silently as a
guest, "another signed-in user gets 404" tested a guest and could pass. An `unauthenticated` behaviour requests as
nobody whatever its actor is called.

- `planMayPassNow()` counts a skeleton with no `given()` and no `unwritten()`
  call as one that may pass before its implementation. **Amended in
  implementation:** the `given()` of an actor on a route that needs no user is
  not counted, since choosing who asks sets nothing up and the test may still
  pass at once; a path parameter read from a row leaves no call to count. A
  seeded behaviour on a route that answers already falls under that rule and
  gets the `plan:may-pass-now` warning, as an unseeded one with an empty
  `given` does today.
- The red run of a seeded command behaviour is the command failing, not the
  setup. That is the case RFC 0046 Open Question 5 decided to count as any
  failing case, and it stays so.

**Amended in implementation:** "as written" holds once per database. The
skeleton resets nothing, and no starter resets the test database at boot, so
the rows a case inserts stay. A later case or run that seeds the same value
into a key, a unique column or a unique index (the `tests` run after
`tests:fail` included) fails at its insert, before its request. The scaffold
cannot reset safely: the PostgreSQL and MySQL starters run `bun test` against
`DATABASE_URL`, `resetDatabase()` drops every table, and the truncating
helpers of `@guren/testing` need a connection no starter registers. A value
choice in the plan cannot avoid it either, since one behaviour collides with
its own earlier run. So the scaffold names each row that fixes every column
of such a set, read from the plan for an added model and from `db/schema.ts`
for any other, in its report (`fixedUnique`) and at the top of the file, with
the reset left to the implementer. A composite set counts once every column
has a fixed value; a `null`, a reference to an earlier row and an
`unwritten()` value fix nothing. A key an altered column does not restate
stays a key, and neither a constraint over an expression nor a partial index
(`.where(...)`), which binds only the rows its predicate matches, is read.

### 4. The derivation reads which models a behaviour seeds

`acceptance.seed.model` is a reference in `plan/references.ts`, with these two
consequences:

- **Task placement.** A command behaviour's task waits for every task that
  adds or alters a model it seeds. A command behaviour that seeds
  `model.post` waits for the task that adds `publishedAt`, which is the
  dependency RFC 0046 Open Question 1 left out. The `command-reads-unstated`
  note is then printed only for a command behaviour with no seed. A route
  behaviour's seeds add no wait: its task already waits for its route's task.
  Where it still comes before a task that writes a model it seeds, the
  advisory `plan:seed-model-unwaited` says so (Open Question 5).
- **Reach.** `REFERENCE_CARRIES_BEHAVIOUR['acceptance.seed.model']` is `false`.
  Inserting a row through a model checks nothing about the model, and a
  model that a verified behaviour only seeds must not be lifted to `verified`
  by it.

`plan-references.test.ts` holds the table to the schema, so the new field
fails there until both entries exist.

### Package boundaries

Everything is in `@guren/cli`: the schema, the version, the checks, the
scaffold and the derivation. `@guren/testing` gains nothing, since a seed is
written as ordinary model calls. `plan:verify` does not read the inserts in a
test (Non-goals).

### Phasing

- **M1:** the schema, version 7, the reference, and the checks of §2.
  **Amended in implementation:** `plan:seed-actor` and `plan:seed-model-unwaited` move to M3. The plan's checks do not introspect the application, so the actor check would never fire in M1, and the placement warning belongs with the placement rule. Until M2, the tests skeleton writes each seeded row as a `given()` call that throws.
- **M2:** the scaffold of §3.
  **Amended in implementation:** an attribute the insert needs and the seed leaves out is an `unwritten()` value naming the model's attribute (`Post.slug`), read from the plan for an added model and from `db/schema.ts` for any other, so `unwritten()` now returns `never`. A value is the literal its attribute reads back as, from the plan's column type or from the builder and its `mode` in `db/schema.ts` (`plan/seed-literals.ts`); a value whose type does not read, or that is no literal of it, a `null` for a column not known to take one, and a reference to a column of another type or one that may be null, are `unwritten()` values too, and an existing model's `optionalOnCreate`/`requireOnCreate` reshape what the insert needs. A row whose model has no root file yet, whose table or create options do not read, or that a later row or the sign-in reads on MySQL, where `forceCreate()` returns the driver's result rather than the row, stays a `given()` call, and a row named as a variable the test file declares (`http`, `actor`) is bound under `<as>Row`. An actor named as a row signs in as it whatever the route's middleware, and `guest` signs in as nobody. A field the model's base adds to its create payload is an attribute with the literal that base types it as: `password` on `AuthenticatableModel`, a string, found by the M4 measurement, where every seeded user had been left to an `unwritten()` value.
- **M3:** task placement and the narrowed `command-reads-unstated` note of §4, with `plan:seed-model-unwaited`, and `plan:seed-actor` with the introspection it reads.
  **Amended in implementation:** a command behaviour waits for the task holding the work on a model it seeds, its columns included; a model no task changes adds no wait. `command-reads-unstated` leaves out a command only when every behaviour running it seeds rows. `plan:seed-model-unwaited` reads the final edges, after a dependency cycle drops one, from the task that runs the behaviour's test (the screens task for a behaviour it holds), and covers a command behaviour whose wait the cycle dropped. `plan:render` introspects the application only for a plan with a route behaviour whose actor names a seeded row (a command's test signs in as nobody, and `plan:approve` prints no advisory), and `plan:seed-actor` warns only when every registered user provider is a model provider and none names the row's model; a custom provider, no provider, or an application that does not read gives nothing.
- **M4:** the measurement below.
  **Measured 2026-12-16** with `@guren/cli` 2.46.1 ([gurenjs/agents-on-guren#6](https://github.com/gurenjs/agents-on-guren/pull/6)). All six items hold:
  1. 30 of 30 rewritten, 29 as seeds; "no tags exist" needs no row.
  2. The scaffolded test of `AC-scheduled-publish-14` passes on the reference and is `violated` on the reversed and the unordered versions, with nothing written by hand, for one run on an empty test database. A second run needs the reset §3 leaves to the implementer.
  3. `AC-comments-11` gets `plan:order-storage`. Ordered by `createdAt` and then `id`, its test is `violated` with the sort removed, where the test by `id` passes. Both tests needed their `:id` written by hand.
  4. The tags plan keeps its hash, its approval and its derived steps.
  5. The sweep separates the same versions on the same checks as with hand-written setup (9 of 10 comments versions, 1 of 1 scheduled-posts versions). Of the 29 scaffolded tests, 22 needed their `:id` written by hand, 3 an actor and 4 an expectation.
  6. Postgres 16 returns ids inserted as 8, 7, 9 in that order, from a table scan and through an index, so Open Question 3 stays closed.

  With 2.46.0 the measurement first found that a seeded user's `password` was left unwritten and that `plan:order-given` misread a seeded command behaviour. Both were fixed in 2.46.1 ([#1637](https://github.com/gurenjs/guren/pull/1637)).

### How this is measured

On the evaluation repository with the release that carries M1 to M3:

1. Each of the 30 non-empty `given`s of the three plans is rewritten as a
   seed. The table in Problem predicts 30 of 30. Any setup that cannot be
   rewritten is listed with the reason.
2. The tests of `AC-scheduled-publish-14` written by the scaffold, with no
   setup written by hand, pass on the reference and fail as `violated` on the
   reversed and the unordered versions.
3. `AC-comments-11` with a seed gets `plan:order-storage`. Rewritten to order
   by `createdAt` and then `id`, with the seed's times out of insertion order,
   its scaffolded test fails on the version with the sort removed.
4. The tags plan, which gains no seed, keeps its hash, its approval and its
   derived steps.
5. The sweep with the plan's tests (`sweep.py --plan-tests`) is run again with
   tests whose setup the scaffold wrote from the seeds. The count of versions
   a step separates is reported beside the count with hand-written setup.
6. The storage-order probe of Problem is run on Postgres: rows with ids 8, 7,
   9, selected with no `ORDER BY`, in a table scan and through an index on
   another column. The result is recorded beside the SQLite one, and Open
   Question 3 is opened again if a listed order that differs from the
   expected one still returns the expected order there.

### Non-goals

- **`plan:verify` reading the inserts.** Setup is written through models,
  helpers, factories and shared `beforeEach` blocks. A reader that requires
  one spelling refuses the others, and one that guesses passes too much. The
  seed is held by the plan and the scaffold, and a test that drops it shows
  in the diff.
- **Generated data.** RFC 0046 deferred property-based generation until
  `given` is structured. With a seed, the scaffold could insert the rows in
  every order (6 for three rows, 24 for four). That loop is not added (Open
  Question 3), and neither is a library for generated data.
- **Times relative to now** (Open Question 2).
- **Attribute names in `expect.database`** (Open Question 1).
- **Rows of a module's model.** A seed names a root model, as the scaffold
  writes root models only.

## Alternatives Considered

**Widening `given` into a list of strings and rows.** One field would hold
both. The plan page, the prompt, the revision diff and the scaffold read
`given` as strings, and each would need a branch for rows. A second field
leaves every reader of `given` as it is, and an old plan cannot hold a seed by
accident.

**Rows by table, as `expect.database` has them.** The spelling would match
within a behaviour, and the insert could go through the table. The task
derivation would have to map a table back to a model to place the behaviour,
and an insert through the table skips the model's casts, which the request
under test goes through. §1 has the cost of the choice made.

**Seeding through factories.** A factory could fill required columns the seed
leaves out. The factory `make:factory` writes has an empty `definition()` and
does not persist, and an application without factories would get nothing.
`plan:seed-required` and `unwritten()` say what is missing instead of hiding
it.

**Stating only the insertion order** (a list of `as` names in order, the rows
still prose). It would hold the order case and nothing else: no reference for
placement, no rows for `missing` to match.

## Migration Path

Additive. A plan without `seed` keeps its version and its hash. A plan that
adds one moves to version 7 through `plan:revise`, which gives it a new hash
and asks for its approval, as any revision does. The prompt gains two rules: state the
rows a behaviour needs as `seed`, keeping `given` for what a row cannot say;
and write a time as a fixed instant, far in the future or the past where the
rule only compares it with now.

## Open Questions

1. ~~**Two spellings of a column.** A seed names attributes, `expect.database`
   names SQL columns. Is that acceptable, or should `expect.database` accept
   attribute names in the same version?~~
   **Decided 2026-12-09 by the maintainer: two spellings, and a suggestion.**
   `expect.database` keeps SQL column names. It reads the table after the
   request without the model, which is how it catches a write that goes
   around the model, and a second spelling of an existing field is a change
   of its own. `plan:seed-values` names the attribute when a seed uses a
   column's SQL name (`published_at` suggests `publishedAt`), since copying
   from `expect.database` is the likely mistake.
2. ~~**Times relative to now.** Eight of the 30 say "tomorrow" or "an hour
   ago". Fixed instants keep the runs deterministic and hold each rule tested
   here. A relative form (`{ "name": "publishedAt", "fromNow": "P1D" }`)
   would keep the intent of a boundary near now and make the rows differ per
   run. Add it now, or on the first plan whose rule a fixed instant cannot
   test?~~
   **Decided 2026-12-09 by the maintainer: on the first plan that needs one.**
   Each of the eight rules compares a time with now, and a fixed instant far
   in the future or the past tests it on every run with the same rows. The
   prompt says so (Migration Path). A relative form is added when a plan's
   rule is a distance from now ("within 24 hours"), which no fixed instant can
   test.
3. ~~**Every insertion order.** On SQLite, the listed order already exposes a
   missing sort for a key other than the primary key, and no order exposes it
   for the primary key. Should the scaffold still loop over every insertion
   order, for databases whose storage order is not the rowid?~~
   **Decided 2026-12-09 by the maintainer: not in this proposal.** On SQLite
   the loop catches nothing the listed order and `plan:order-given` do not,
   and it costs 6 to 24 fresh databases per behaviour and a more involved
   skeleton. Postgres has not been measured; M4 runs the probe there
   (How this is measured, item 6), and the question is opened again if a
   listed order fails to expose a missing sort.
4. ~~**Which model is the actor's.** `plan:seed-actor` needs the model the
   application signs in with. The introspected manifest's auth section names
   the user provider, and a plan read without the application cannot know it.
   Is a warning only when the application is read enough?~~
   **Decided 2026-12-09 by the maintainer: only when the manifest says.** The
   auth section lists each provider with `kind` and, for `useModel()`, the
   model's name. The check warns when that model is not the actor row's, and
   says nothing for a `custom` provider or an application it did not read,
   rather than guess from a model's name. The scaffold signs in with the row
   either way, and a wrong model fails the test where it can be seen.
5. ~~**Placement for route behaviours.** A route behaviour already waits for the
   task of its route. Should its seeds add waits too, which can only add
   dependencies, or should only command behaviours read them?~~
   **Decided 2026-12-09 by the maintainer: command behaviours only, and an
   advisory finding.** A route behaviour's task follows its route's task,
   which usually follows the models the route reads. More waits widen the room
   for the cycles RFC 0046 M2 met (`plan:command-model-unwaited`).
   `plan:seed-model-unwaited` reports a route behaviour placed before a task
   that writes a model it seeds, and waits are added if a real plan meets it.
