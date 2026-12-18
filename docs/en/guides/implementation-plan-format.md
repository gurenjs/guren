# Writing an Implementation Plan

This page describes the plan file itself: its sections, element ids and changes, acceptance behaviours, questions and commands. For the workflow that renders, approves and implements it, see [Implementation Plans](./implementation-plans.md); the words this page uses (element, behaviour, step) are defined in its [Terms](./implementation-plans.md#terms) table.

## The document

| Field | Holds |
|---|---|
| `planVersion` | `8`; a plan with no action `noBody` or `authorization.anyUser` may keep `7`, one with no behaviour `seed` either may keep `6`, one with no `expect.rows` or `stamps` either may keep `5`, one with no `screens` either may keep `4`, one with no behaviour `command`, `expect.exitCode` or `expect.order` either may keep `3`, one with no `triggeredBy`, `event` flow node or `expect.sideEffects` either may keep `2`, and one with no `providers`, `config`, `env` or `navigation` either may keep `1` |
| `title`, `summary`, `locale` | What the plan is about, and the language its prose is written in (`en`, `ja`), view labels excepted |
| `scope` | `goals` and `nonGoals` |
| `assumptions`, `questions` | What the plan decided without being told, and what it could not decide |
| `models`, `validators`, `controllers`, `routes`, `views`, `resources`, `policies`, `sideEffects` | The design, one section per kind of element |
| `providers`, `config` | What the change registers in `createApp()` (see [Providers and config](#providers-and-config)) |
| `env` | The environment keys the change declares (see [Environment keys](#environment-keys)) |
| `navigation` | The layout links the change adds, alters or drops (see [Navigation entries](#navigation-entries)) |
| `flows` | How a request moves through what the plan adds, as nodes and edges |
| `screens` | `first` builds the screens the plan adds before their backend (see [Screens first](#screens-first)) |
| `commands` | Commands such as `guren add attachments` the change needs first |
| `tasks` | What each slice must achieve, and its acceptance behaviours |
| `hints` | Ordering advice, such as `task/entity/model.tag before task/entity/model.comment` |
| `baseline` | Written by `plan:approve`, never by hand |
| `stamps` | Written by `plan:revise` on a proposed plan, never by hand (see [Screens first](#screens-first)) |

Every section may be left out. An omitted section and an empty one are the same plan.

## Ids and changes

Every element carries an `id` and a `change`. Ids share one namespace across the whole plan, start with a letter, and may contain letters, digits, `_`, `.`, `:` and `-`; the convention is the section and a name (`model.comment`, `route.comments.store`). Other elements refer to each other by these ids, and a revision later names an element by its id alone, so keep them stable.

| `change.kind` | Meaning |
|---|---|
| `existing` | Referenced and left as it is |
| `add` | New |
| `alter` | Changed in place |
| `rename` | Renamed; `from` is the old name (a model's class, a column's property, a route's name) |
| `drop` | Removed; `reason` says why |

An `alter`, `rename` or `drop` of an existing table or column must say what happens to its rows with `dataMigration`: `{ "kind": "none", "reason": "…" }`, `backfill` or `manual` with a `description`. The plan is refused without one:

```text
  column.post.summary: Column "summary" of "Post" is a "rename" on an existing table and states no dataMigration.
```

A model lists only the columns the plan touches or references. This is the new `Comment` model from the example, cut to two of its five columns:

```json
{
  "id": "model.comment",
  "change": { "kind": "add" },
  "name": "Comment",
  "table": "comments",
  "columns": [
    {
      "id": "column.comment.body",
      "name": "body",
      "change": { "kind": "add" },
      "type": "text",
      "nullable": false,
      "unique": false,
      "index": false
    },
    {
      "id": "column.comment.postId",
      "name": "postId",
      "columnName": "post_id",
      "change": { "kind": "add" },
      "type": "integer",
      "nullable": false,
      "unique": false,
      "index": true,
      "references": { "model": "model.post", "column": "id", "onDelete": "cascade" }
    }
  ],
  "relationships": [
    { "name": "post", "type": "belongsTo", "target": "model.post" },
    { "name": "author", "type": "belongsTo", "target": "model.user" }
  ],
  "fillable": ["body"]
}
```

Column types are an abstract vocabulary rather than Drizzle builders: `string`, `text`, `integer`, `number`, `decimal`, `boolean`, `date`, `datetime`, `json`, `uuid`. `datetime` takes `withTimezone`, and `decimal` takes `precision` and `scale`.

The other sections follow the same pattern. A controller holds its actions, each with the validator its `body`, `params` or `query` uses, its `authorization` (middleware, and a policy ability), its `response` (an Inertia view, a redirect, a resource) and its business `rules` as prose. A redirect's `to` is the path it lands on (`/posts`), an absolute URL, or the name of a `GET` route the plan keeps (`posts.index`); anything else fails the checks. A date or datetime column that defaults to the current time says `"default": "now()"`: the scaffold writes a default into the schema as SQL, where a bare `now` names a column. A route names its method, path, name, action id, middleware and `bind`. A view names its page id, its props, and a form whose fields point at a validator's fields rather than restating their rules. Its form field and action labels are the text the page shows, so they are written in the application's default locale even when the rest of the plan is in another language: the browser specs look for them on a page rendered in that locale. Elements in an application module carry `module`.

Two declarations on an action stop the checks from asking for what the action does not need. An action on a `POST`, `PUT` or `PATCH` route that reads no request body says `"noBody": true` in place of a `body` validator, and the checks then ask for none (`plan:route-body`); beside a `body` validator it fails. An action every signed-in user may run says `"anyUser": true` in its `authorization`. The checks then ask a mutating route that signs in for no policy (`plan:route-authorization`) and the route for no `forbidden` behaviour. Keep the policy ability when the model has a policy, so the action still asks it, and `guren audit` finds the call it looks for on an action that writes that model. On a route that requires no sign-in, `anyUser` is a warning (`plan:any-user`). Both need `planVersion` `8`, and `plan:revise` moves a plan to `8` when it adds one.

`guren change:lane` reads a route's `alter` and `drop` against the security records of both sides. A route the change removes is `low` when one open plan drops it at its name, method and path, and no other route of its method or `ALL` could answer its requests once it is gone: neither a base route registered after it nor a head route that was not answering them before. A route the change alters is `low` when its name, module and action are the same on both sides and its action is the element's, only its method, path, middleware, bindings or `.agent()` changed, and each of those is as the element states (middleware by name, with `auth` requiring a user; a binding to a root model, its `key` held to the lookup column the security record reads). A moved route is held to the overlap rule at both paths, and a change is not declared when another base route of its name or action pairs with the same head route. A change to the action's validation or authorization stays `medium`, and a guard the change removes is `authorization-removed` at `high` beside it.

## Acceptance behaviours

A task intent names an entity, the elements it covers, and the behaviours that prove it works:

```json
{
  "id": "AC-comments-4",
  "description": "A user cannot delete someone else's comment.",
  "kind": "forbidden",
  "actor": "user",
  "route": "route.comments.destroy",
  "given": ["a comment written by another user exists"],
  "expect": { "status": 403 }
}
```

`kind` is one of `success`, `validation`, `unauthenticated`, `forbidden`, `not-found` and `state`. The checks count them on the routes the plan adds or alters: a route with a validator and no `validation` behaviour, or with authentication and no `unauthenticated` one, is reported. `expect` takes `status`, `redirect`, `inertia`, `errors`, `database` and `sideEffects` (see [Side effects and their triggers](#side-effects-and-their-triggers)), `exitCode` and `order` (see [Console commands and an order](#console-commands-and-an-order)), and `rows` (see [Rows a list holds](#rows-a-list-holds)); request `input` and database values are written as `{ "name": "body", "json": "\"Nice post\"" }`, the value as JSON text. `plan:expected-model-unwaited` warns when `database` names the table of a model that a later task adds or alters, since the behaviour's step cannot pass before that work is done: state the behaviour in a task that comes after it.

Each behaviour becomes a test whose title carries its id in brackets. Start acceptance ids with `AC-`: `plan:verify` reports a bracketed `AC-` token that the plan does not declare, which is how a mistyped id gets caught.

```ts
test("[AC-comments-4] a user cannot delete someone else's comment", async () => {
  const comment = await Comment.forceCreate({ body: 'Mine', postId: post.id, userId: author.id })
  await http.actingAs(reader).delete(`/comments/${comment!.id}`).assertStatus(403)
})
```

Guren redirects a non-GET request with 303, so a behaviour that expects the redirect after a form post says `"status": 303`.

A behaviour that holds before the plan's work carries `"alreadyHolds": true`. The usual one is an `unauthenticated` behaviour on a route the plan alters and that is behind authentication today: a guest is sent to sign in already, and the plan must keep it that way.

```json
{
  "id": "AC-comments-6",
  "description": "A guest is sent to sign in before editing a post.",
  "kind": "unauthenticated",
  "actor": "guest",
  "route": "route.posts.edit",
  "given": [],
  "alreadyHolds": true,
  "expect": { "redirect": "/login" }
}
```

The `tests` step asks every behaviour's test to fail before the implementation exists, which a test of what already holds cannot do. A marked behaviour is asked for its test only, and the step that runs the tests still needs it to pass. Leave the mark off when the plan adds the guard itself: that test fails until the work is done. An `existing` route needs no `unauthenticated` behaviour at all.

`plan:render` warns on its page, which the Dev Center review shows, about a behaviour whose test may pass before its implementation exists: one with nothing to set up, on a route that exists already or that an earlier task mounts. On a route that exists, mark it if it guards what already holds, or give it a setup or an expectation that only the planned work meets. On a route an earlier task adds, move it to that task, whose tests step sees it fail. A mark is a warning too where the behaviour cannot hold yet: nothing answers its route, an earlier task of the plan adds the route, or the plan puts authentication on a route the application serves without it today.

## Side effects and their triggers

A side effect is a job, event, listener, mail or notification. Beside the prose `trigger`, it can name what causes it by id in `triggeredBy`:

```json
{
  "id": "event.commentPosted",
  "change": { "kind": "add" },
  "kind": "event",
  "name": "CommentPosted",
  "trigger": "A comment is stored, not when a draft is saved.",
  "triggeredBy": ["action.comments.store"],
  "description": "Announces the new comment."
}
```

| Kind | `triggeredBy` names |
|---|---|
| `event` | the actions, jobs and listeners that emit it |
| `listener` | exactly one event, the one it handles |
| `job`, `mail`, `notification` | the actions, jobs and listeners that dispatch or send it |

`trigger` stays required, since it carries the conditions an id cannot. Leave `triggeredBy` out when nothing in the plan causes the side effect; an empty list is refused. The checks hold every id to the table (`plan:trigger-kind`).

A behaviour can expect a side effect in `expect.sideEffects`, by id: `{ "element": "event.commentPosted" }` means it happens at least once, and `"times"` asks for an exact count, `0` for one that must not happen, such as a job a rejected request must not dispatch. An event, job or notification can be expected. A listener cannot, since it does not run while a test fakes events, and neither can a mail, since the mail fake records the message and not the class that built it. The `tests` step binds the fake each one is asserted on before the request and writes the assertion after it, and `plan:verify` fails a test that does not make that assertion ([How `plan:verify` reads test requests](./implementation-plan-verification.md#how-planverify-reads-test-requests)). A behaviour reaches only the side effects it names as happening: one it expects with `"times": 0` passes before the side effect exists, so like one no behaviour expects it is accepted at approval. When a behaviour expects an event or job and also something sent behind an event or job (by an event's listener, or by a job), a test faking events or the queue runs nothing that sends it, whichever event or job the fake was bound for, so the two go in two tests carrying the behaviour's id; the checks warn about it, and the `tests` step leaves the second as an `unwritten()` call.

A flow can draw an event as an `event` node naming its side effect, which has to be an event.

These three need `planVersion` `3`, and a release that reads only versions 1 and 2 refuses them. `plan:revise` moves a plan to `3` when it adds one. `plan:status` reads each trigger against the code: it matches where the action itself, or the class it names, emits, dispatches or sends the side effect, or, for a listener, where the listener handles its event (its `static event`, or an `on()` handler). A call made from a helper method or a service does not count as the action's. A side effect with `triggeredBy` is `wired` once every trigger matches, and a listener once something also registers it for that event: an `events.listen()` of it, or an `on()` handler for the event running it. An `on()` handler for another event does not count. While a trigger has no such call it stays `present`, with a note naming the trigger (an `alter` whose triggers all lack one reads `planned`). One without `triggeredBy` is `wired` by any use of its class. A call found in the source shows the side effect is wired, never that it runs, so a match alone does not make it `verified`.

## Console commands and an order

A behaviour runs one thing. In place of a `route` it can name a `command`: the `commands` entry whose `make:command` call writes the console command its test runs.

```json
{ "id": "command.postsScheduled", "command": "guren make:command PostsScheduled --command posts:scheduled", "reason": "Ops list what is about to publish." }
```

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

The console name comes from the call: the name in `--command`, else the class name in kebab case without `Command`. The test runs the command through `TestApp.console()` ([Console Commands](./testing.md#console-commands)). The checks refuse a behaviour whose `command`:

- is not a `make:command` call, or writes into a module (`--module`);
- is spelled another way than the name followed by its flags, as in the example above (`-c` for `--command` and `--force` are read too);
- registers a name the kernel answers itself (`help`, `list`, `--help`, `-h`), or one a second command of the plan also writes;
- writes the same class as a second `make:command` call of the plan, or stands beside one whose name cannot be read.

Two more refusals read the application. One is a name a command class of the application already registers: the classes under `app/Console/Commands`, in the project root and in each module, are read from source by their `static signature`, so a command a package registers is not seen. The other is an application with no `src/console.ts`, the file a generated command is registered in. Once the plan's own `make:command` has run, approving the plan again reads the name as built by the plan, as long as the file that call writes is the only one declaring it.

A command behaviour is `success` or `state`, and cannot be marked `alreadyHolds`, since the plan generates the command it runs. It takes no `input` and expects `exitCode`, `order`, `rows`, `database` and `sideEffects`; `status`, `redirect`, `inertia` and `errors` belong to a request, and `exitCode` to a command.

`expect.order` states the order of a list, on a command or on a route. It is the object `assertOrdered()` takes ([Asserting an Order](./testing.md#asserting-an-order)).

| `rows` | The rows are | Allowed on |
| --- | --- | --- |
| `{ "lines": { "separator": "tab", "fields": [...] } }` | The lines the command prints, split on `tab`, `comma` or `space` into the named fields | A command |
| `{ "prop": "comments" }` | A dot path into the props of the page in `expect.inertia`, whose first segment the view declares | A route that renders a page |
| `{ "json": "data" }` | A dot path into the JSON body, `""` for the body itself | A route that renders none |

`by` lists the keys in order, each with a `direction` of `asc` or `desc`; a later key breaks the ties of the ones before it. `"as": "number"` compares a printed number as a number. A key of `by` has to be one of the `fields`, and no key or field is named twice. On a route, the checks refuse an order beside a status whose response has no body (204, 205, 304). They warn about one beside `expect.redirect`, another 3xx status or `expect.errors`: such a response seldom carries rows, though a JSON redirect or a custom validation renderer can return some.

The assertion fails on rows that could not have shown a wrong order, so the `given` decides whether the test can pass: insert the rows in another order than the expected one and, for every key after the first, include two rows equal on the keys before it. The checks warn about an order with an empty `given`, or with a `seed` that leaves this untested ([Rows a behaviour seeds](#rows-a-behaviour-seeds)).

A command a behaviour runs is generated in the task of that behaviour, in a `commands` step after the task's `tests` step. The test fails before the generator has run and passes once `handle()` is written, in the step where the task's behaviours are judged (its last `http` step, else its last step). The behaviours of one command therefore sit in one task, and the checks refuse a command that behaviours of two tasks run. Tasks that name the same model as their `entity` are one task. A command no behaviour runs stays in `task/foundation`.

A plan says what a command reads in two ways. A command behaviour that seeds rows ([Rows a behaviour seeds](#rows-a-behaviour-seeds)) makes its task wait for the tasks that add or alter the models it seeds. A task whose `entity` is the model the command reads waits for that model's edit. A task whose `entity` is no model of the plan waits only for what its other behaviours request and the models its command behaviours seed, so `plan:render` warns about the tasks with work it does not wait for, unless every behaviour running the command seeds its rows. It also warns when a task that names a model and the task editing that model depend on each other and the command's task comes first in the plan, since that task then cannot wait for the edit.

`plan:status` reads a command a behaviour runs. It is `planned` until `app/Console/Commands/<Class>.ts` declares the class, `present` once the class's `static signature` registers the planned name, and `wired` once `src/console.ts` imports the class from that file and uses it, as `kernel.registerMany([PostsScheduledCommand])` does. A signature that registers another name makes it `drifted`, and one that is no string literal makes it `blocked`. A plan revised to run a command it has already generated gets a warning in place of the refusal, since the approval that stamped the plan did not record the name. Both files are fingerprinted, so an edit to either expires the record that verified the command. A command no behaviour runs stays `unjudged`, since nothing reads whether a command has been run.

These three (`command`, `expect.exitCode`, `expect.order`) need `planVersion` `4`, and a release that reads only versions 1 to 3 refuses them. `plan:revise` moves a plan to `4` when it adds one. `plan:scaffold` writes a command behaviour's test with the `console()` call on the `TestApp` and the command's name, the kernel `src/console.ts` exports imported once the application has booted, and `exitCode` and `order` asserted on the result. An order on a route is chained on the planned request. `plan:verify` reads a test before it runs it. A behaviour that names a command needs a test carrying its id that calls `console()` on the `TestApp` with the command's name as a string literal. A behaviour that expects an order needs `assertOrdered()` on the result of that request or command, with the same order written as a literal: chain it on the call, or call it on a `const` the call was bound to. A test missing either fails the step before any test runs.

## Rows a list holds

`expect.rows` states which rows a page, a JSON body or a command's output lists, and which it leaves out, as the test asserts them with `assertRows()` ([Asserting Rows](./testing.md#asserting-rows)). Each entry names a `rows` source from the table above, with `has`, the row the list holds, or `missing`, the row it leaves out, or both. A row is written as named JSON values, as `expect.database` writes one, where the test passes `assertRows()` an object of the same names and values.

```json
{
  "id": "AC-comments-12",
  "description": "A hidden comment is left out of the post page.",
  "kind": "success",
  "actor": "guest",
  "route": "route.posts.show",
  "given": ["a post with the comment \"Still here\" and the hidden comment \"Spam\""],
  "expect": {
    "status": 200,
    "inertia": "view.posts.show",
    "rows": [
      { "rows": { "prop": "comments" }, "has": [{ "name": "body", "json": "\"Still here\"" }] },
      { "rows": { "prop": "comments" }, "missing": [{ "name": "body", "json": "\"Spam\"" }] }
    ],
    "database": [{ "table": "comments", "has": [{ "name": "body", "json": "\"Spam\"" }] }]
  }
}
```

An entry holds one row, as an `expect.database` entry does, so a behaviour that expects two rows listed writes two entries. A row matches when each `name` reads its `json` value, compared as JSON. On a prop or a JSON body a dotted name reads into the row; on printed lines a name is one of the `fields`, read whole, and its value is a string. The checks refuse:

- a source the behaviour's target does not answer with, by the same rules as `expect.order`, and rows beside a status whose response has no body (204, 205, 304);
- an entry with neither `has` nor `missing`, a name given twice in one row, a name with an empty or `__proto__` segment, and a number too large to read;
- on printed lines, a name outside the `fields`, a value that is not a string, and a value holding the separator the line is split on;
- a `missing` row that a `has` of the same source matches, which no response satisfies;
- on a source that names a prop the view types with a resource (`"comments"`, not `"comments.data"`), a name whose first segment is no field of that resource;
- a `missing` that matches no seeded row and has no `expect.database` row stated with `has`, since a test whose row was never created passes it too.

A row is only left out when the test created it, so the checks warn about `expect.rows` with an empty `given` and no `seed`. They also warn about rows beside `expect.redirect`, another 3xx status or `expect.errors`, as they do for an order.

`expect.rows` needs `planVersion` `6`, and a release that reads only versions 1 to 5 refuses it. `plan:revise` moves a plan to `6` when it adds one. `plan:scaffold` writes one `assertRows()` per entry on the planned request or the `console()` result, after `assertInertia()` or `assertExitCode()` and before `assertOrdered()`, with `has` and `missing` written as objects of the names and their values. `plan:verify` reads a test before it runs it: each entry needs an `assertRows()` whose literal equals it on the result of that request or command, chained on the call or on a `const` the call was bound to, and a test missing one fails the step before any test runs. A failed `assertRows()` reports its outcome (`violated`, `unexercised` or `unreadable`), the row it was given and the rows it read, and the step record keeps them.

## Rows a behaviour seeds

`seed` lists the rows a behaviour's test inserts before its request, in the order they are inserted. Each row names a model of the plan, sets its attributes by the names the plan's model gives its columns, and can set an attribute to a column of a row seeded before it. `given` stays for anything a row cannot say.

```json
"seed": [
  { "as": "writer", "model": "model.user", "values": [{ "name": "name", "json": "\"Writer\"" }] },
  {
    "as": "later",
    "model": "model.post",
    "values": [{ "name": "title", "json": "\"Later\"" }, { "name": "publishedAt", "json": "\"2099-03-02T09:00:00.000Z\"" }],
    "refs": [{ "name": "userId", "row": "writer" }]
  }
]
```

`as` names the row within the behaviour. `values` are written as `expect.database` writes a row, though by attribute (`publishedAt`) where `expect.database` names the SQL column (`published_at`). `refs` reads `column` of the earlier row named by `row`, `id` when no column is given. A model the plan does not otherwise change is listed with `"change": { "kind": "existing" }`. Write a time as a fixed instant, far in the future or the past where the rule only compares it with now, so the rows are the same on every run.

The checks refuse two rows of one name, a reference to a row seeded after it or not at all, an attribute set twice in a row, a row of a module's model, and an attribute that neither the plan's model nor the application's table declares. They suggest the attribute when the name is a column's SQL name. An attribute the schema reader may not have seen (a spread column) is a warning, and so are tables that cannot be read. `plan:seed-required` warns about a column the row leaves out that the table declares `NOT NULL` with no default, other than a generated integer key; for a model the plan adds, the plan's own columns decide. A field the model's base class adds to what it is created with is an attribute too: on `AuthenticatableModel`, the `password` it hashes, which the `tests` step writes as a string.

Two more checks are warnings. `plan:seed-actor` warns when the actor names a row of a model your app does not sign in with. `plan:render` then introspects the app to read its user providers, and the check says nothing when a provider is custom, none is registered, or the app could not be read. A command's test signs in as nobody, so a command behaviour is not checked. `plan:seed-model-unwaited` warns when the task that runs a behaviour's test does not wait for the task that adds or alters a model it seeds, so the test may run before the table has the columns the seed sets. Only a command behaviour's seed adds a wait, and a dependency cycle can still drop that wait. For a route behaviour, or a command behaviour whose wait was dropped, state it in a task that comes after the edit. Under `screens: 'first'`, a behaviour the screens task holds runs in that task, before every slice.

A seed changes three other checks, each reading the rows of the listed model: on a prop, the model of the resource the prop is typed with (a prop with no resource names none); on printed lines or a JSON body, the model the task names as its `entity`, or, when it names none (a command's story task), the one seeded model whose every row states each key the order reads besides `id`. `plan:order-given` warns when those rows are seeded already in the expected order, when the ids they state put them in it (SQLite returns a table by id), when fewer than two are seeded, or when some key has no two rows that are equal on every key before it and differ on it; an `id` no row states is read as the order the rows are inserted in. A `missing` row of `expect.rows` that matches a seeded row of that model needs no `expect.database` row; a ref counts as the value its earlier row states, and a field of a printed line as the value's text. Neither `given` warning applies once the behaviour seeds a row of that model, and the rows warning does not apply to a prop with no resource once the behaviour seeds any row. Nor does the order warning apply to printed lines or a JSON body whose rows match no single seeded model. Whatever the setup, `plan:order-storage` warns about an order whose first key is `id` ascending: SQLite returns such a table in id order, so a test of that order passes with the sort removed.

`seed` needs `planVersion` `7`, and a release that reads only versions 1 to 6 refuses it. `plan:revise` moves a plan to `7` when it adds one. A seeded model is not reached by the behaviour, so seeding a model verifies nothing about it. The tests scaffold inserts each seeded row through its model signs in as the row the actor names, and requests the one seeded row of a model the route binds ([Generating Code and Tests from a Plan](./implementation-plan-scaffolding.md)). A behaviour whose setup the seed covers has a test that runs as written once its actor is a row or `guest` and the route's `bind` covers its path parameters.

## Questions

A question is a decision the author could not make alone, with the options, the one the plan assumed, and the elements that change if the answer differs:

```json
{
  "id": "Q-delete",
  "question": "Does deleting a comment remove the row?",
  "options": [
    { "label": "hard delete", "consequence": "The row is removed; no deleted_at column." },
    { "label": "soft delete", "consequence": "A deleted_at column is added and lists filter on it." }
  ],
  "assumed": "hard delete",
  "affects": ["model.comment", "action.comments.destroy"]
}
```

A plan with an open question cannot be approved. Answer it by editing the plan: apply the answer, remove the question, and record the decision under `assumptions`. Before approval, editing `plan.json` by hand is the normal way to change it.

## Providers and config

`providers` and `config` list what the change adds to the `providers` and `config` arrays of `createApp()`. A provider is the default export of `app/Providers/<className>.ts`, and a config definition the default export of `config/<name>.ts`:

```json
{
  "planVersion": 2,
  "providers": [{ "id": "provider.jobs", "change": { "kind": "add" }, "className": "JobsProvider", "purpose": "Registers the queue jobs" }],
  "config": [{ "id": "config.queue", "change": { "kind": "add" }, "name": "queue" }]
}
```

- `change.kind` is `add` or `existing`. Changing or removing a registration is left to the person reviewing it, so the schema refuses the other kinds.
- A plan holding either section declares `planVersion` `2`, and a release that reads only version 1 refuses it. `plan:revise` moves a version 1 plan to `2` when it adds an entry.
- Leave out the provider an added policy needs. `plan:scaffold` writes and registers `<Policy>Provider` with the policy, and a `providers` element of that name fails the check.
- The checks treat each name like a class name: an `add` whose file already exists fails, and so does an `existing` whose file is missing. Two elements of one name fail too.
- From the step that owns an added provider, `plan:scaffold --entries` writes it as an empty class and registers it, unless a command of the task wrote it first. A config definition is written by the command that installs it, never by the scaffold ([Providers and env keys](./implementation-plan-scaffolding.md#providers-and-env-keys-planscaffold-entries)).
- `plan:status` calls an entry `present` once its file exists and `wired` once the entry's `createApp()` lists that file's default export. Nothing a behaviour requests reaches a registration, so `plan:approve` accepts an added entry on its step's verified run alone, as it does a command.
- `guren change:lane` reads an entry added to either list as `provider-added` or `config-added`, and lowers it to `low` when one open plan adds an element of that name and the entry is a default import of its conventional file. The provider or config file itself stays `medium`, since the plan names it but does not determine what it holds.

## Environment keys

`env` lists the keys the change adds to `defineEnv({ … })` in `config/env.ts`, stated the way a plugin manifest states one:

```json
{ "id": "env.queue", "change": { "kind": "add" }, "key": "QUEUE_CONNECTION", "type": "enum", "choices": ["sync", "redis"], "default": "sync", "description": "The queue driver." }
```

- `type` is `string` (the default), `url`, `number`, `port`, `boolean` or `enum` with `choices`. A key with a `default` is never unset; one with neither `default` nor `required` is optional; `secret` keeps its value out of every printed schema; `description` is its `.describe()`.
- The declaration a key means is the one `guren plugin` writes for it. A key that command would refuse, such as a `port` whose `default` is a string, fails the check, as does a `description` with a line break. So do a `secret` key with a `default`, since the plan is committed and rendered, two elements of one key, and an `add` whose key `config/env.ts` already declares.
- `plan:status` reads `config/env.ts` from source and compares the key's builder chain with the planned one, `.describe()` aside, and never prints a chain that calls `.secret()`. A chain counts only when `Env` is the framework's import. For a key stated as `"default": "sync"` with no `type`, `Env.string().default('sync')` matches and `Env.string()` differs. An added key is accepted at approval on its step's verified run, as a command is.
- `guren change:lane` reads a key added to `defineEnv()` as `env-added`, and lowers it to `low` when one open plan adds an element of that key and the chain declares what the element states. A key changed or removed, a comment added or removed with it, or a directive such as `// @ts-expect-error` moved onto other code, keeps the file `source-edited`.
- From the step that owns an added key, `plan:scaffold --entries` declares it in `config/env.ts` and lists it in `.env.example`, unless a command of the task declared it first.
- Like the other two sections, `env` needs `planVersion` `2`.

## Navigation entries

`navigation` lists the entries of `config/navigation.ts` the change adds, alters or drops, one element per route ([Navigation](./navigation.md)):

```json
{ "id": "nav.jobs", "change": { "kind": "add" }, "route": "route.jobs.index", "label": "Jobs", "auth": "required", "can": { "ability": "viewAny", "policy": "policy.job" } }
```

- `route` is the id of a route in the plan or the name of a route the application registers. The plan's route must be a `GET` with no path parameter whose action renders a page, and neither the route, its action nor its page may be dropped. An application's route is checked for the method and the path, and `guren check` judges whether it renders a page. A name the plan drops, renames or adds fails: link a renamed or added route by its id. An id that is also the name of another application route fails too.
- An added entry carries its `label`, written in the plan's locale. `auth` is `required`, `guest` or `any`, `where` lists the `{ "field", "value" }` pairs the user must match, each field once, and `can` names an ability the policy element lists. An entry is known by its route, so `change.kind` is `add`, `existing`, `alter` or `drop`: a link that moves to another route is a drop and an add.
- The checks refuse two elements of one route, an `add` whose route `config/navigation.ts` already lists, and an `alter` or `drop` of a route it does not.
- `plan:status` reads `config/navigation.ts` from source. An added entry is compared by its whole audience: its label, `auth` (`any` when omitted), `where` and `can` (none when omitted). An altered one is compared by the fields it states. `can` matches only the model class imported from that model's file. An entry is wired once `createApp()` lists `config/navigation`, and a dropped entry is done once the file has none for the route. An entry is accepted at approval on its step's verified run, as a command is.
- An entry belongs to the task of the page its route renders, in that task's pages step; an entry for an application's route belongs to Foundation. No scaffold writes it: `guren nav:add` and `nav:remove` do. Once the plan is approved, `plan:next` names the command for each entry its step owns that the file does not show yet, the route written by its name, and says what to write by hand where the commands cannot: an `alter`, a `where`, a `can` on a module's model, or an entry that is there and shows otherwise. A waived entry is left out. With no `config/navigation.ts`, or one the writer cannot read, it names no command and says why.
- `guren change:lane` reads an edit to `config/navigation.ts` that only adds, alters or removes entries, with the import of each `can` model, as `nav-added`, `nav-changed` and `nav-removed`, one per route. Each is `low` when one open plan has an element of that route and that change: an added entry showing what the element states and nothing more, an altered one showing what it states and keeping the rest as it was, a removed one by its route. A `can` model is declared only when the class is imported by name from `app/Models/<Name>`, or `modules/<module>/app/Models/<Name>` for a module's, and the head's file exports it. Entries kept in another order or changed as other code, a key the reader passes over or names twice, any other import or statement, and a comment keep the file `source-edited`.
- `navigation` needs `planVersion` `2` too.

## Screens first

`"screens": "first"` orders the screens the plan adds ahead of their backend, so a person can walk them on prototype fixtures ([Prototype First](./prototype-first.md)) before any action exists. It reaches only what the plan adds. An altered page, route or validator stays in its task, since putting a live route on a fixture would take it out of production.

The task derivation then puts one `task/screens` task after Foundation and ahead of every other task, which all wait for it:

- Its `pages` step writes each added page and registers each added route whose action renders a page or redirects, on the `prototype` handler and without its `bind` and `.agent()`. These are listed under `creates`: the step is done with them once they exist, and the `http` step of their own task completes them, at `wired`. A route that returns JSON is not created there.
- The same step completes the added validators a created route's action names, or a created page's form that submits to a created route, and the added navigation entries with no `can`. An entry with `can` goes to the `http` step of the task that adds its policy, since the screens are built before any policy.
- A behaviour on a created route that its middleware or contract answers with no action behind it, an `unauthenticated` one on a route with the `auth` middleware or a `validation` one expecting `errors` from the request's own schema (`body` for a method that sends one, `query` otherwise) and no `expect.database` or `expect.sideEffects`, moves to the screens task's `tests` step. The other behaviours stay in their task.
- The other tasks complete an added page in their `http` step, in the task of the action that renders it, and have no `pages` step for it.
- Foundation comes before the screens task, so a route or page Foundation completes is built there as without screens first, with its validator and behaviours.

`plan:status` reads an added route on the `prototype` handler as `present`, waiting for promotion to its planned action, and not as drifted. The bindings and agent tool its promotion adds are held the same way.

The screens task's `pages` step also runs `build:prototype` after `guren check`. That script is the static build a person walks, which `guren add prototype` writes into `package.json`, and an application without it is `blocked`. The step's record fingerprints the fixture (`resources/js/prototype/index.ts`), so an edit to the fixture expires it. The test skeleton `plan:scaffold` writes for such a plan takes its `TestApp` with `TestApp.fromApp(app, { prototypeFixtures: false })`. A route still on its fixture then answers 501 once its middleware and contract pass, so a fixture never answers a behaviour that needs the action.

`plan:scaffold` writes the screens task's `pages` step. Each created route whose action an entity's task completes goes into that entity's routes file (`routes/<collection>.ts`) on the `prototype` handler, with its name, method, path, `auth` middleware and contract schemas and without its `bind` or agent tool, and the command calls the file first from the entry registrar. The validators the step completes go into that entity's validator file. The command refuses, with nothing written, an application without the fixture module and the `createApp({ prototype })` loader that `guren add prototype` writes. A created route of another task, of a module or of an existing entity, and a validator of a module, are listed for the step to write by hand. The entity's own scaffold step then writes neither file, so its other routes and validators are written in its `http` step.

The same run writes the pages' data types and the fixture. Each added resource that a created view's prop names gets a data type, `<Model>Data` in `resources/js/types/<Model>.ts`, from its planned fields, which the pages type that prop with in place of `Data.<Name>`, since that exists only once the resource does. The fixture gets a seed of three rows per data type and an entry per route the run registered. A page entry fills a prop of a resource from the seed: the whole list for an array, or one row found by the route's one parameter. A redirect goes to the named `GET` route with the target's shape, among the routes the run registers and those `.guren/routes.gen.ts` lists, and by path where none matches or the target carries a query. A value it cannot write calls `unwritten()` from `resources/js/prototype/unwritten.ts`, which typechecks and throws when the screen opens. A data type file already on disk that exports the type, as `make:feature --prototype` writes it, is kept, and gets only the fields it does not declare. The command refuses a fixture whose `definePrototype()` has no `state` returning an object literal and no `routes` object, and one that answers a route it registers. The entity's scaffold step later writes the resource with the data type as its payload parameter, so a `toArray()` that no longer fits the screens fails the typecheck.

After a revision adds to a `pages` step it already wrote, `plan:scaffold` writes only what the step's files lack, so the walk can go on without writing the additions by hand. A route its routes file registers no route of that name for goes in before the first route the plan lists after it (at the end when there is none, since a route registered after an overlapping one never answers), with the `auth` alias and imports it needs. A validator its validator file does not export is appended to it, a field the data type does not declare is added to it, and the fixture gets an entry for each added route and the seed of each data type its `state` lacks. The rows already in the seed and each row a fixture entry adds get no value for an added field, and the report says so. The typecheck fails on an entry that adds a row without it, but not on the seed rows, which the fixture types with `as`. A file it cannot read is left alone, and what it would have written there is listed to write by hand. A routes file a run wrote before is not mounted again. `plan:next` names this run for such a step, listing what is missing, and a run with nothing left to write is refused.

That `http` step promotes each route: it names the action in place of `prototype`, adds the planned `bind` and `agent` options, and imports what they name. While the file is as the screens task wrote it, `plan:next` prints it as it reads once every route is promoted. Change nothing else in it, since the change lane reads only that edit as a promotion.

A plan with screens first is worked from its proposal (`plan:approve --propose`), so the person walks the screens before approving it. `plan:next`, `plan:scaffold` and `plan:verify` refuse such a plan as a draft, and under the proposal they work its screens task alone: `plan:next` returns its steps and lists every other step as waiting for the approval, a whole-plan `plan:verify` runs only that task, the Stop hook verifies a marked screens step, and a step of another task is refused by name. When Foundation has work, the screens task waits for it, and Foundation waits for the approval, since its work runs in production, so such a plan is walked once it is approved. A screens step does not verify while an added element of another task exists, or while a route it creates is served by anything but the `prototype` handler: its record lists each as built beyond the screens. `plan:waive` (but `--remove`) and `plan:close` refuse a proposed plan as before, and `change:evidence` runs no step of one. After the screens are verified, the Dev Center's walk builds them and saves a comment against the view whose page is open.

`screens` needs `planVersion` `5`, and `plan:revise` moves a plan to `5` when it turns it on. `plan:scaffold` writes the test skeleton of the screens task's `tests` step and everything of its `pages` step but the pages. `guren plan --print-prompt` tells the producer to write `"screens": "first"` when the plan adds a page and the application has the prototype fixture module.

A comment made on the walk reaches the plan through `plan:revise`, which accepts a proposed plan as its parent. The baseline was stamped at the proposal, so it does not cover what the revision adds or renames. The revision stamps each such element in `stamps`, beside the baseline, which is read ahead of the baseline's entry, and the approval then tells the element once built from a collision. It refuses, writing nothing, while an element it would stamp is already built or its name is taken, since a stamp taken then would let the collision through. So under a proposal the order is revise, then build. Run `plan:approve --propose` again afterwards: the proposal names the parent's hash, and a screens step verified at that hash is verified again. A second revision made before that stamps what it renames as the first did. The application is read where `plan:approve` reads it: the directory given by `--app`, else the working directory. A revision keeps a stamp while the element keeps its name, and a revision of an approved plan takes none. `stamps` needs `planVersion` `6`.

## Commands

`plan:next` hands a plan's `commands` to the implementing agent, which runs them as written. Each one therefore has to be a Guren generator:

```json
{ "id": "command.attachments", "command": "guren add attachments", "reason": "Comments take images." }
```

A command passes when it reads `guren <subcommand>` or `bunx guren <subcommand>` and the subcommand is a `make:*` generator other than `make:migration`, `lang:publish`, `nav:add`, `nav:remove`, or `add <blueprint>` other than `add plugin`. Arguments may hold letters, digits and `_-.,:/=@+%`, with single or double quotes around a value that has spaces (`--fields "title:string,body:text?"`). A shell operator, `$`, a backslash or an unclosed quote fails the check, and so does an argument that is an absolute path or climbs out with `..` (`--path /etc`, `--app=../other`). The check bounds shell syntax and where a generator may write; it does not judge each generator's other flags, such as `--force`. Every other command fails too: `bun run db:migrate` runs as the `data` step's verify command, not from the plan. `plan:approve` refuses while this check fails, and `plan:next` hands out no step of a plan that carries such a command, draft or not.

The commands run first, before any step builds what the plan declares, so `commands` are for what the plan does not declare. The one exception is a command a behaviour runs, which is generated in that behaviour's task ([Console commands and an order](#console-commands-and-an-order)). A second check fails a generator for an element the plan adds or renames where running it first breaks a later step:

- In an app that is not API-only, `plan:scaffold` writes each model the plan adds in the project root, with its table, validators, resources, policies, controllers, routes and side effects, and refuses a target that already exists. `guren make:model Comment` beside an added `Comment` model is refused there.
- A blueprint that declares an added model's table in `db/schema.ts` makes a second declaration beside the data step's, and some blueprints generate a migration for it too: `guren add session` beside an added model on the `sessions` table does both.
- Output that imports what no step has written yet fails the commands step's typecheck: `guren make:factory CommentFactory` imports a `Comment` model the plan adds.

A stub that no scaffold writes and nothing imports passes, such as a job the plan adds in a task with no added model: its step edits the stub. The finding names the element and the step that writes it, and `plan:approve` refuses on it too.

`guren change:lane` reads a file such a command writes as declared by the command, for the generators that write one file: `make:model`, `make:controller`, `make:resource`, `make:validator`, `make:policy`, `make:provider`, `make:middleware`, `make:route`, `make:factory`, `make:channel`, and the five side-effect generators. The added file is `low` while it is what the generator writes for the command's name, flags and `--module`, comments included, so an added `// @ts-nocheck` keeps it `medium`. Where an element the plan adds in that module owns the file's class, the element's check applies instead, as for a file `plan:scaffold` writes: a model, resource, validator or side effect exports its name, and a policy or controller holds nothing but the planned abilities or actions. A provider and a routes file are always held to what the generator writes, since one runs at boot and the other registers routes. The call is read in one form only: the name first, then flags the generator takes, a value after `=` or in the next word, and a boolean followed by another flag or by nothing (`guren make:job SendDigest --module billing --force`). Any other spelling, a quote, a path `plan:scaffold` or a second command also writes, and a path a second open plan claims declare nothing. What a blueprint, `make:auth` or `make:feature` writes stays `medium`, and while any open plan carries one of those, no command's file is declared, nor a file of another open plan, since it may write more than its elements name.

A later task of the plan that edits a model or controller file the plan added, by `plan:scaffold` or by such a command, finds it already in its base. `change:lane` reads the edit as the plan's addition and holds it to the same check when two things hold. The newest commit on the merge base's history that added the plan's approvals file (the plan's pull request, squashed or not) did not have the file. And every route's security record was compared with nothing skipped and every action read. What a record holds of an action is its `authorize()`, `can()`, `validateBody/Query/Params()` and `auth.userOrFail()` calls: a check an action makes by hand (a schema parsed directly, an owner compared in an `if`) is not in it, so removing one reads the same, as a body is not read for an addition either. A model edit is reported (`audit-warn-changed`) only where `guren audit`'s model rules warn: the model loses its `fillable`, makes fillable a column that references the users' table, or serializes a column named like a password, secret or token. Any other column made fillable or unhidden, and the model's scopes, relationships and casts, are not read. Other edits stay `medium`: a policy's as `policy-changed`, and a validator's, a resource's or a side effect's, since a route can use a validator in a way no record names (parsing with it by hand).

A source file the change deletes, which no other fact claims, is `source-removed` at `medium`. It is `file-removed` at `low` when one open plan drops the element that owns its path: a model, resource, controller or side effect in the project root, at the path `plan:scaffold` would write it. The base's file must be that class and nothing else (imports, type declarations and the class itself, with no static block, decorator, computed key or static initializer that calls anything, and a heritage that is a name or one package factory call over names such as `defineModel(posts)`), since a second class or a registration would leave with it unread, and it must have been there when the plan's approvals were added. A local module it imports for a value must still be imported by another file, or its top level would stop running. The head must leave no file of the same stem with another extension or a `.d.ts`, nor a directory with an index or a `package.json`, that an importer would resolve to instead. A file the plan's scaffold or one of its commands also writes is not declared. What still imports the deleted file fails the gate, and a route or validation the deletion weakens is a fact of its own. A policy's deletion stays `policy-removed` at `high`.
